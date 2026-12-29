// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Security tests for the public verification routes (A-NODE-004, A-VERIFY-001).
 *
 * A-NODE-004:
 *  (a) the unauthenticated report store is bounded (FIFO eviction at the cap);
 *  (b) X-Forwarded-For is NOT trusted by default — a client cannot rotate a
 *      forged XFF header to evade the per-IP public rate limit.
 *
 * A-VERIFY-001 (route side):
 *  - one verifierId cannot contribute multiple reports toward quorum (a second
 *    report from the same verifierId REPLACES the first rather than appending);
 *  - a report whose bundleHash disagrees with the established bundle is rejected.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { createApp } from "../../src/app.js";
import type { AppInstance } from "../../src/app.js";
import type { PublicVerifyDeps } from "../../src/routes/public-verify.js";
import { generateEd25519KeyPair, signHttpRequest } from "../../src/middleware/signature.js";
import type { Ed25519KeyRecord } from "../../src/types/auth.js";

function makeRequest(
  path: string,
  method: string = "GET",
  body?: unknown,
  headers?: Record<string, string>,
): Request {
  const init: RequestInit = {
    method,
    headers: { "Content-Type": "application/json", ...headers },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  return new Request(`http://localhost${path}`, init);
}

function createTestApp(publicVerify?: PublicVerifyDeps): AppInstance {
  return createApp({
    serviceConfig: { ownerId: "test-tenant", defaultCurrency: "USDC", defaultDecimals: 6 },
    publicVerify,
  });
}

const BUNDLE = "b".repeat(64);

function report(
  verifierId: string,
  verdict: "PASS" | "FAIL" = "PASS",
  overrides: Partial<{ reportId: string; bundleHash: string }> = {},
) {
  return {
    reportId: overrides.reportId ?? `report-${verifierId}-${Math.random().toString(36).slice(2)}`,
    verifierId,
    verdict,
    subsystemChecks: [
      { subsystem: "ledger", expected: "a".repeat(64), actual: "a".repeat(64), matches: true },
    ],
    discrepancies: verdict === "FAIL" ? ["mismatch"] : [],
    bundleHash: overrides.bundleHash ?? BUNDLE,
    verifiedAt: "2025-06-15T00:00:00Z",
  };
}

async function submit(instance: AppInstance, r: unknown): Promise<Response> {
  return instance.app.request(makeRequest("/public/v1/verify/submit-report", "POST", r));
}

// =============================================================================
// A-VERIFY-001 — distinct verifierId quorum
// =============================================================================

describe("A-VERIFY-001 — one verifierId counts once toward quorum", () => {
  let instance: AppInstance;
  beforeEach(() => {
    // Generous rate limit so submissions are not throttled.
    instance = createTestApp({ rateLimitConfig: { rpm: 1000, burst: 1000 } });
  });

  it("REJECTS an unauthenticated overwrite of an existing verifierId report (A35)", async () => {
    const r1 = await submit(instance, report("alice", "PASS"));
    expect(r1.status).toBe(201);
    const b1 = (await r1.json()) as { data: { totalReports: number; replaced: boolean } };
    expect(b1.data.totalReports).toBe(1);
    expect(b1.data.replaced).toBe(false);

    // An unauthenticated caller trying to overwrite alice's report with FAIL is rejected
    const r2 = await submit(instance, report("alice", "FAIL"));
    expect(r2.status).toBe(409);
    const b2 = (await r2.json()) as { error: { code: string } };
    expect(b2.error.code).toBe("CONFLICT");

    // Alice's original PASS report remains intact and totalReports stays 1
    const listed = await instance.app.request(makeRequest("/public/v1/verify/reports"));
    const listBody = (await listed.json()) as {
      data: Array<{ verifierId: string; verdict: string }>;
      pagination: { total: number };
    };
    expect(listBody.pagination.total).toBe(1);
    expect(listBody.data[0]?.verifierId).toBe("alice");
    expect(listBody.data[0]?.verdict).toBe("PASS");
  });

  it("a single verifier double-submitting does NOT reach the 2-verifier public quorum", async () => {
    await submit(instance, report("solo", "PASS"));
    await submit(instance, report("solo", "PASS"));
    await submit(instance, report("solo", "PASS"));

    const res = await instance.app.request(makeRequest("/public/v1/verify/consensus"));
    const body = (await res.json()) as {
      data: { totalVerifiers: number; quorumReached: boolean; verdict: string };
    };
    expect(body.data.totalVerifiers).toBe(1);
    expect(body.data.quorumReached).toBe(false);
    expect(body.data.verdict).toBe("FAIL");
  });

  it("rejects a report whose bundleHash disagrees with the established bundle", async () => {
    const r1 = await submit(instance, report("alice", "PASS", { bundleHash: BUNDLE }));
    expect(r1.status).toBe(201);

    const r2 = await submit(
      instance,
      report("bob", "PASS", { bundleHash: "c".repeat(64) }),
    );
    expect(r2.status).toBe(409);
    const body = (await r2.json()) as { error: { code: string } };
    expect(body.error.code).toBe("CONFLICT");
  });

  it("accepts reports from distinct verifiers that share the same bundle", async () => {
    await submit(instance, report("alice", "PASS"));
    const r2 = await submit(instance, report("bob", "PASS"));
    expect(r2.status).toBe(201);

    const res = await instance.app.request(makeRequest("/public/v1/verify/consensus"));
    const body = (await res.json()) as {
      data: { totalVerifiers: number; quorumReached: boolean; verdict: string };
    };
    expect(body.data.totalVerifiers).toBe(2);
    expect(body.data.quorumReached).toBe(true);
    expect(body.data.verdict).toBe("PASS");
  });
});

// =============================================================================
// A-NODE-004 — bounded store
// =============================================================================

describe("A-NODE-004 — bounded report store (FIFO eviction)", () => {
  it("never exceeds the configured maxReports cap", async () => {
    const instance = createTestApp({
      rateLimitConfig: { rpm: 100000, burst: 100000 },
      maxReports: 5,
    });

    for (let i = 0; i < 20; i++) {
      const res = await submit(instance, report(`verifier-${i}`, "PASS"));
      expect(res.status).toBe(201);
      const body = (await res.json()) as { data: { totalReports: number } };
      expect(body.data.totalReports).toBeLessThanOrEqual(5);
    }

    const listed = await instance.app.request(makeRequest("/public/v1/verify/reports?limit=100"));
    const lb = (await listed.json()) as { pagination: { total: number } };
    expect(lb.pagination.total).toBe(5);
  });
});

// =============================================================================
// A-NODE-004 — X-Forwarded-For not trusted by default
// =============================================================================

describe("A-NODE-004 — public rate limit does not trust X-Forwarded-For by default", () => {
  it("a forged, rotating XFF header does NOT grant fresh buckets (shared bucket)", async () => {
    // burst of 3; default trustProxy=false. In the in-memory test path the
    // socket address resolves to a single stable key, so all requests share one
    // bucket regardless of the spoofed XFF value.
    const instance = createTestApp({ rateLimitConfig: { rpm: 1, burst: 3 } });

    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await instance.app.request(
        makeRequest("/public/v1/verify/health", "GET", undefined, {
          "X-Forwarded-For": `10.0.0.${i}`, // attacker rotates the header
        }),
      );
      statuses.push(res.status);
    }

    // First 3 allowed, then throttled — the forged header did NOT reset the bucket.
    expect(statuses.filter((s) => s === 200).length).toBe(3);
    expect(statuses).toContain(429);
  });

  it("trustProxy=true DOES segregate buckets by the first XFF hop", async () => {
    const instance = createTestApp({
      rateLimitConfig: { rpm: 1, burst: 1 },
      trustProxy: true,
    });

    // Distinct XFF clients each get their own (burst=1) bucket → both allowed.
    const a = await instance.app.request(
      makeRequest("/public/v1/verify/health", "GET", undefined, {
        "X-Forwarded-For": "203.0.113.10",
      }),
    );
    const b = await instance.app.request(
      makeRequest("/public/v1/verify/health", "GET", undefined, {
        "X-Forwarded-For": "203.0.113.20",
      }),
    );
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    // A second hit from the FIRST client (same XFF) exhausts its burst → 429.
    const aAgain = await instance.app.request(
      makeRequest("/public/v1/verify/health", "GET", undefined, {
        "X-Forwarded-For": "203.0.113.10",
      }),
    );
    expect(aAgain.status).toBe(429);
  });
});

// =============================================================================
// A35 — Authoritative bundleHash binding & Ed25519 verifier provenance
// =============================================================================

describe("A35 — authoritative bundleHash binding & Ed25519 verifier auth", () => {
  const AUTHORITATIVE_HASH = "e".repeat(64);
  const FORGED_HASH = "f".repeat(64);

  it("rejects forged bundleHash first-submissions so attackers cannot lock out a round", async () => {
    const instance = createTestApp({
      rateLimitConfig: { rpm: 1000, burst: 1000 },
      getBundleFn: () => ({
        version: 1,
        bundleHash: AUTHORITATIVE_HASH,
        exportedAt: "2026-01-01T00:00:00Z",
      }),
    });

    // Attacker tries to submit a forged bundleHash FIRST to lock out the round
    const forged = await submit(
      instance,
      report("attacker", "PASS", { bundleHash: FORGED_HASH }),
    );
    expect(forged.status).toBe(409);

    // Legitimate verifiers submitting against the authoritative bundleHash still succeed
    const v1 = await submit(
      instance,
      report("verifier-1", "PASS", { bundleHash: AUTHORITATIVE_HASH }),
    );
    const v2 = await submit(
      instance,
      report("verifier-2", "PASS", { bundleHash: AUTHORITATIVE_HASH }),
    );
    expect(v1.status).toBe(201);
    expect(v2.status).toBe(201);

    const consensusRes = await instance.app.request(
      makeRequest("/public/v1/verify/consensus"),
    );
    const consensus = (await consensusRes.json()) as {
      data: { verdict: string; quorumReached: boolean; totalVerifiers: number };
    };
    expect(consensus.data.verdict).toBe("PASS");
    expect(consensus.data.quorumReached).toBe(true);
    expect(consensus.data.totalVerifiers).toBe(2);
  });

  it("enforces Ed25519 verifier provenance, allows authenticated self-update, and blocks spoofing", async () => {
    const aliceKeys = generateEd25519KeyPair(
      "1111111111111111111111111111111111111111111111111111111111111111",
    );
    const bobKeys = generateEd25519KeyPair(
      "2222222222222222222222222222222222222222222222222222222222222222",
    );
    const verifierKeys = new Map<string, Ed25519KeyRecord>([
      [
        "alice",
        {
          actorId: "alice",
          publicKey: aliceKeys.publicKey,
          kid: aliceKeys.kid,
          role: "operator",
          tenantId: "public",
        },
      ],
      [
        "bob",
        {
          actorId: "bob",
          publicKey: bobKeys.publicKey,
          kid: bobKeys.kid,
          role: "operator",
          tenantId: "public",
        },
      ],
    ]);

    const instance = createTestApp({
      rateLimitConfig: { rpm: 1000, burst: 1000 },
      authoritativeBundleHash: AUTHORITATIVE_HASH,
      verifierKeys,
    });

    // Unsigned submission is rejected with 401
    const unsignedRes = await submit(
      instance,
      report("alice", "PASS", { bundleHash: AUTHORITATIVE_HASH }),
    );
    expect(unsignedRes.status).toBe(401);

    // Alice signs her own PASS report -> 201
    const aliceReport1 = report("alice", "PASS", {
      reportId: "rep-alice-1",
      bundleHash: AUTHORITATIVE_HASH,
    });
    const signedAlice1 = signHttpRequest({
      method: "POST",
      path: "/public/v1/verify/submit-report",
      actorId: "alice",
      seedHex: aliceKeys.seedHex,
      body: aliceReport1,
    });
    const res1 = await instance.app.request("/public/v1/verify/submit-report", {
      method: "POST",
      headers: signedAlice1.headers,
      body: signedAlice1.rawBody,
    });
    expect(res1.status).toBe(201);

    // Alice tries to spoof bob's verifierId using Alice's signing key -> 403 VERIFIER_MISMATCH
    const spoofBob = report("bob", "PASS", {
      reportId: "rep-spoof-bob",
      bundleHash: AUTHORITATIVE_HASH,
    });
    const signedSpoof = signHttpRequest({
      method: "POST",
      path: "/public/v1/verify/submit-report",
      actorId: "alice",
      seedHex: aliceKeys.seedHex,
      body: spoofBob,
    });
    const resSpoof = await instance.app.request("/public/v1/verify/submit-report", {
      method: "POST",
      headers: signedSpoof.headers,
      body: signedSpoof.rawBody,
    });
    expect(resSpoof.status).toBe(403);
    const spoofJson = (await resSpoof.json()) as { error: { code: string } };
    expect(spoofJson.error.code).toBe("VERIFIER_MISMATCH");

    // Alice updates her OWN report with a fresh Ed25519 signature -> 201 replaced: true
    const aliceReport2 = report("alice", "FAIL", {
      reportId: "rep-alice-2",
      bundleHash: AUTHORITATIVE_HASH,
    });
    const signedAlice2 = signHttpRequest({
      method: "POST",
      path: "/public/v1/verify/submit-report",
      actorId: "alice",
      seedHex: aliceKeys.seedHex,
      body: aliceReport2,
    });
    const res2 = await instance.app.request("/public/v1/verify/submit-report", {
      method: "POST",
      headers: signedAlice2.headers,
      body: signedAlice2.rawBody,
    });
    expect(res2.status).toBe(201);
    const b2 = (await res2.json()) as { data: { replaced: boolean; totalReports: number } };
    expect(b2.data.replaced).toBe(true);
    expect(b2.data.totalReports).toBe(1);

    // Non-canonical JSON body on signed submission returns 400 BODY_NOT_CANONICAL
    const nonCanonBody = '{ "z": 1, "a": 2 }';
    const signedBadBody = signHttpRequest({
      method: "POST",
      path: "/public/v1/verify/submit-report",
      actorId: "alice",
      seedHex: aliceKeys.seedHex,
      body: { z: 1, a: 2 },
    });
    const resNonCanon = await instance.app.request("/public/v1/verify/submit-report", {
      method: "POST",
      headers: signedBadBody.headers,
      body: nonCanonBody,
    });
    expect(resNonCanon.status).toBe(400);

    // Callback-form authoritativeBundleHash works identically
    const fnApp = createTestApp({
      rateLimitConfig: { rpm: 1000, burst: 1000 },
      authoritativeBundleHash: () => AUTHORITATIVE_HASH,
    });
    expect(
      (await submit(fnApp, report("v-fn", "PASS", { bundleHash: FORGED_HASH }))).status,
    ).toBe(409);
    expect(
      (await submit(fnApp, report("v-fn", "PASS", { bundleHash: AUTHORITATIVE_HASH }))).status,
    ).toBe(201);
  });
});
