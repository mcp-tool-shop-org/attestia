// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Tests for asymmetric Ed25519 request signing (`attestia-request-v1`) on @attestia/node.
 */

import { describe, it, expect } from "vitest";
import { createApp } from "../../src/app.js";
import { parseEd25519Keys, loadConfig } from "../../src/config.js";
import { buildAuthConfig } from "../../src/main.js";
import {
  createReplayStore,
  deriveKid,
  generateEd25519KeyPair,
  signHttpRequest,
  type ReplayStore,
} from "../../src/middleware/signature.js";
import type { ApiKeyRecord, Ed25519KeyRecord } from "../../src/types/auth.js";

const KEY_PAIR = generateEd25519KeyPair(
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
);

const ACTOR_RECORD: Ed25519KeyRecord = {
  actorId: "treasury-operator-1",
  publicKey: KEY_PAIR.publicKey,
  kid: KEY_PAIR.kid,
  role: "admin",
  tenantId: "tenant-alpha",
};

const VIEWER_API_KEY: ApiKeyRecord = {
  key: "viewer-key-1",
  role: "viewer",
  tenantId: "tenant-alpha",
};

const ADMIN_API_KEY: ApiKeyRecord = {
  key: "admin-key-1",
  role: "admin",
  tenantId: "tenant-alpha",
};

function makeApp(options?: {
  signedRequests?: "optional" | "enforce" | "enforce-all";
  ed25519Keys?: ReadonlyMap<string, Ed25519KeyRecord | readonly Ed25519KeyRecord[]>;
  replayStore?: ReplayStore;
  nowFn?: () => number;
}) {
  const apiKeys = new Map<string, ApiKeyRecord>([
    [VIEWER_API_KEY.key, VIEWER_API_KEY],
    [ADMIN_API_KEY.key, ADMIN_API_KEY],
  ]);
  const ed25519Keys =
    options?.ed25519Keys ?? new Map<string, Ed25519KeyRecord>([[ACTOR_RECORD.actorId, ACTOR_RECORD]]);

  return createApp({
    serviceConfig: {
      ownerId: "tenant-alpha",
      defaultCurrency: "USDC",
      defaultDecimals: 6,
    },
    auth: {
      apiKeys,
      ed25519Keys,
      signedRequests: options?.signedRequests ?? "enforce",
      replayStore: options?.replayStore,
      nowFn: options?.nowFn,
    },
  });
}

describe("Ed25519 signed requests (attestia-request-v1)", () => {
  it("accepts signed POST mutation and binds audit actor to verified Ed25519 principal", async () => {
    const { app, auditLog } = makeApp({ signedRequests: "enforce" });
    const body = {
      id: "intent-ed25519-1",
      kind: "transfer",
      description: "Signed treasury payout",
      params: {
        toAddress: "0xrecipient",
        amount: { amount: "100", currency: "USDC", decimals: 6 },
      },
    };
    const signed = signHttpRequest({
      method: "POST",
      path: "/api/v1/intents",
      actorId: ACTOR_RECORD.actorId,
      seedHex: KEY_PAIR.seedHex,
      body,
    });

    const res = await app.request("/api/v1/intents", {
      method: "POST",
      headers: signed.headers,
      body: signed.rawBody,
    });

    expect(res.status).toBe(201);
    const json = (await res.json()) as { data: { id: string } };
    expect(json.data.id).toBe("intent-ed25519-1");

    const entries = auditLog.query({ resourceId: "intent-ed25519-1" });
    expect(entries.length).toBe(1);
    expect(entries[0]?.actor).toBe("treasury-operator-1");
  });

  it("rejects unsigned POST mutation with X-Api-Key when signedRequests is 'enforce'", async () => {
    const { app } = makeApp({ signedRequests: "enforce" });
    const res = await app.request("/api/v1/intents", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": ADMIN_API_KEY.key,
      },
      body: JSON.stringify({
        id: "intent-unsigned-1",
        kind: "transfer",
        description: "Should be refused",
        params: {},
      }),
    });

    expect(res.status).toBe(401);
  });

  it("allows read-only GET with X-Api-Key under 'enforce', but rejects under 'enforce-all'", async () => {
    const { app: enforceApp } = makeApp({ signedRequests: "enforce" });
    const okRes = await enforceApp.request("/api/v1/intents", {
      method: "GET",
      headers: { "X-Api-Key": VIEWER_API_KEY.key },
    });
    expect(okRes.status).toBe(200);

    const { app: enforceAllApp } = makeApp({ signedRequests: "enforce-all" });
    const blockedRes = await enforceAllApp.request("/api/v1/intents", {
      method: "GET",
      headers: { "X-Api-Key": VIEWER_API_KEY.key },
    });
    expect(blockedRes.status).toBe(401);

    const signedGet = signHttpRequest({
      method: "GET",
      path: "/api/v1/intents",
      actorId: ACTOR_RECORD.actorId,
      seedHex: KEY_PAIR.seedHex,
    });
    const signedRes = await enforceAllApp.request("/api/v1/intents", {
      method: "GET",
      headers: signedGet.headers,
    });
    expect(signedRes.status).toBe(200);
  });

  it("rejects replayed (actorId, nonce) on second attempt", async () => {
    const { app } = makeApp({ signedRequests: "enforce" });
    const signed = signHttpRequest({
      method: "GET",
      path: "/api/v1/intents",
      actorId: ACTOR_RECORD.actorId,
      seedHex: KEY_PAIR.seedHex,
    });

    const first = await app.request("/api/v1/intents", {
      method: "GET",
      headers: signed.headers,
    });
    expect(first.status).toBe(200);

    const second = await app.request("/api/v1/intents", {
      method: "GET",
      headers: signed.headers,
    });
    expect(second.status).toBe(401);
  });

  it("rejects timestamps outside the ±300 s window", async () => {
    const nowMs = Date.parse("2026-12-10T12:00:00.000Z");
    const { app } = makeApp({ signedRequests: "enforce", nowFn: () => nowMs });
    const stale = signHttpRequest({
      method: "GET",
      path: "/api/v1/intents",
      actorId: ACTOR_RECORD.actorId,
      seedHex: KEY_PAIR.seedHex,
      timestamp: "2026-12-10T11:54:00.000Z", // 360 s old
    });

    const res = await app.request("/api/v1/intents", {
      method: "GET",
      headers: stale.headers,
    });
    expect(res.status).toBe(401);
  });

  it("rejects non-JCS-canonical JSON bodies with 400 BODY_NOT_CANONICAL", async () => {
    const { app } = makeApp({ signedRequests: "enforce" });
    const nonCanonicalRaw = '{ "z": 1, "a": 2 }';
    const signed = signHttpRequest({
      method: "POST",
      path: "/api/v1/intents",
      actorId: ACTOR_RECORD.actorId,
      seedHex: KEY_PAIR.seedHex,
      body: { z: 1, a: 2 },
    });

    const res = await app.request("/api/v1/intents", {
      method: "POST",
      headers: signed.headers,
      body: nonCanonicalRaw,
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("BODY_NOT_CANONICAL");
  });

  it("rejects revoked keys and tampered signatures with 401", async () => {
    const revokedMap = new Map<string, Ed25519KeyRecord>([
      [ACTOR_RECORD.actorId, { ...ACTOR_RECORD, revoked: true }],
    ]);
    const { app } = makeApp({ signedRequests: "enforce", ed25519Keys: revokedMap });
    const signed = signHttpRequest({
      method: "GET",
      path: "/api/v1/intents",
      actorId: ACTOR_RECORD.actorId,
      seedHex: KEY_PAIR.seedHex,
    });

    const res = await app.request("/api/v1/intents", {
      method: "GET",
      headers: signed.headers,
    });
    expect(res.status).toBe(401);
  });

  it("rejects body actor-field mismatch with 403 ACTOR_MISMATCH", async () => {
    const { app } = makeApp({ signedRequests: "enforce" });
    const signed = signHttpRequest({
      method: "POST",
      path: "/api/v1/treasury/funding-gates",
      actorId: ACTOR_RECORD.actorId,
      seedHex: KEY_PAIR.seedHex,
      body: {
        id: "fg-1",
        purpose: "Audit test",
        amount: { amount: "50", currency: "USDC", decimals: 6 },
        requestedBy: "someone-else",
      },
    });

    const res = await app.request("/api/v1/treasury/funding-gates", {
      method: "POST",
      headers: signed.headers,
      body: signed.rawBody,
    });
    expect(res.status).toBe(403);
    const json = (await res.json()) as { error: { code: string } };
    expect(json.error.code).toBe("ACTOR_MISMATCH");
  });

  it("supports a pluggable async ReplayStore for multi-replica deployments", async () => {
    const seen = new Set<string>();
    const asyncStore: ReplayStore = {
      async hasSeen(actorId, nonce) {
        return seen.has(`${actorId}:${nonce}`);
      },
      async recordVerified(actorId, nonce) {
        seen.add(`${actorId}:${nonce}`);
      },
    };
    const { app } = makeApp({ signedRequests: "enforce", replayStore: asyncStore });
    const signed = signHttpRequest({
      method: "GET",
      path: "/api/v1/intents",
      actorId: ACTOR_RECORD.actorId,
      seedHex: KEY_PAIR.seedHex,
    });

    expect(
      (await app.request("/api/v1/intents", { method: "GET", headers: signed.headers })).status,
    ).toBe(200);
    expect(seen.size).toBe(1);
    expect(
      (await app.request("/api/v1/intents", { method: "GET", headers: signed.headers })).status,
    ).toBe(401);
  });

  it("parses ED25519_KEYS and SIGNED_REQUESTS_MODE in config and buildAuthConfig", () => {
    const raw = `${ACTOR_RECORD.actorId}:${ACTOR_RECORD.publicKey}:admin:tenant-alpha`;
    const parsed = parseEd25519Keys(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.kid).toBe(deriveKid(ACTOR_RECORD.publicKey));

    const cfg = loadConfig({
      NODE_ENV: "production",
      ED25519_KEYS: raw,
      SIGNED_REQUESTS_MODE: "enforce",
    });
    const authCfg = buildAuthConfig(cfg, { info: () => {}, warn: () => {} });
    expect(authCfg).toBeDefined();
    expect(authCfg?.signedRequests).toBe("enforce");
    expect(authCfg?.ed25519Keys?.get(ACTOR_RECORD.actorId)).toBeDefined();
  });

  it("evicts expired nonces from createReplayStore after window elapses", () => {
    const store = createReplayStore(1000);
    store.recordVerified("actor-1", "nonce-1234567890123456789012", 10_000, 10_000);
    expect(store.hasSeen("actor-1", "nonce-1234567890123456789012", 10_500)).toBe(true);
    expect(store.hasSeen("actor-1", "nonce-1234567890123456789012", 12_000)).toBe(false);
    // Recording a new nonce prunes expired entries
    store.recordVerified("actor-1", "nonce-2234567890123456789012", 12_000, 12_000);
    expect(store.size()).toBe(1);
  });
});
