// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Tests for authentication middleware.
 *
 * Verifies:
 * - API key auth (valid, invalid, missing)
 * - JWT bearer auth (valid, invalid, expired)
 * - Permission guard (allowed, denied)
 */

import { describe, it, expect } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/types/api-contract.js";
import type { ApiKeyRecord, AuthContext } from "../../src/types/auth.js";
import {
  authMiddleware,
  deriveApiKeyIdentity,
  requirePermission,
  resolveApiKeyIdentity,
  signJwt,
  verifyJwt,
} from "../../src/middleware/auth.js";
import { createApp } from "../../src/app.js";

const JWT_SECRET = "test-secret-key-for-unit-tests";

function makeApp(apiKeys: ApiKeyRecord[] = []) {
  const keyMap = new Map<string, ApiKeyRecord>();
  for (const k of apiKeys) {
    keyMap.set(k.key, k);
  }

  const app = new Hono<AppEnv>();
  app.use(
    "*",
    authMiddleware({
      apiKeys: keyMap,
      jwtSecret: JWT_SECRET,
      jwtIssuer: "attestia",
    }),
  );
  app.get("/test", (c) => {
    const auth = c.get("auth");
    return c.json({ auth });
  });
  app.get("/admin-only", requirePermission("admin"), (c) => {
    return c.json({ ok: true });
  });
  app.get("/write-only", requirePermission("write"), (c) => {
    return c.json({ ok: true });
  });

  return app;
}

describe("API Key auth", () => {
  it("authenticates with a valid API key", async () => {
    const app = makeApp([
      { key: "key-1", role: "operator", tenantId: "tenant-1" },
    ]);

    const res = await app.request("/test", {
      headers: { "X-Api-Key": "key-1" },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { auth: AuthContext };
    expect(body.auth.type).toBe("api-key");
    expect(body.auth.role).toBe("operator");
    expect(body.auth.tenantId).toBe("tenant-1");
  });

  it("returns 401 for an invalid API key", async () => {
    const app = makeApp([
      { key: "key-1", role: "operator", tenantId: "tenant-1" },
    ]);

    const res = await app.request("/test", {
      headers: { "X-Api-Key": "invalid-key" },
    });

    expect(res.status).toBe(401);
  });

  it("returns 401 when no auth is provided", async () => {
    const app = makeApp();
    const res = await app.request("/test");
    expect(res.status).toBe(401);
  });
});

describe("JWT Bearer auth", () => {
  it("authenticates with a valid JWT", async () => {
    const app = makeApp();

    const token = signJwt(
      {
        sub: "user-1",
        role: "admin",
        tenantId: "jwt-tenant",
        iss: "attestia",
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      JWT_SECRET,
    );

    const res = await app.request("/test", {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { auth: AuthContext };
    expect(body.auth.type).toBe("jwt");
    expect(body.auth.identity).toBe("user-1");
    expect(body.auth.role).toBe("admin");
    expect(body.auth.tenantId).toBe("jwt-tenant");
  });

  it("returns 401 for an expired JWT", async () => {
    const app = makeApp();

    const token = signJwt(
      {
        sub: "user-1",
        role: "admin",
        tenantId: "jwt-tenant",
        iss: "attestia",
        exp: Math.floor(Date.now() / 1000) - 100, // expired
      },
      JWT_SECRET,
    );

    const res = await app.request("/test", {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(401);
  });

  it("returns 401 for a tampered JWT", async () => {
    const app = makeApp();

    const token = signJwt(
      {
        sub: "user-1",
        role: "admin",
        tenantId: "jwt-tenant",
        iss: "attestia",
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      JWT_SECRET,
    );

    // Tamper with the signature
    const tampered = token.slice(0, -5) + "XXXXX";

    const res = await app.request("/test", {
      headers: { Authorization: `Bearer ${tampered}` },
    });

    expect(res.status).toBe(401);
  });
});

describe("verifyJwt", () => {
  it("returns undefined for malformed token", () => {
    expect(verifyJwt("not-a-jwt", JWT_SECRET)).toBeUndefined();
  });

  it("returns undefined for wrong issuer", () => {
    const token = signJwt(
      {
        sub: "user-1",
        role: "admin",
        tenantId: "t1",
        iss: "wrong-issuer",
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      JWT_SECRET,
    );

    expect(verifyJwt(token, JWT_SECRET, "attestia")).toBeUndefined();
  });
});

describe("permission guard", () => {
  it("allows admin to access admin-only route", async () => {
    const app = makeApp([
      { key: "admin-key", role: "admin", tenantId: "t1" },
    ]);

    const res = await app.request("/admin-only", {
      headers: { "X-Api-Key": "admin-key" },
    });
    expect(res.status).toBe(200);
  });

  it("denies viewer from admin-only route", async () => {
    const app = makeApp([
      { key: "viewer-key", role: "viewer", tenantId: "t1" },
    ]);

    const res = await app.request("/admin-only", {
      headers: { "X-Api-Key": "viewer-key" },
    });
    expect(res.status).toBe(403);
  });

  it("allows operator to access write routes", async () => {
    const app = makeApp([
      { key: "op-key", role: "operator", tenantId: "t1" },
    ]);

    const res = await app.request("/write-only", {
      headers: { "X-Api-Key": "op-key" },
    });
    expect(res.status).toBe(200);
  });

  it("denies viewer from write routes", async () => {
    const app = makeApp([
      { key: "viewer-key", role: "viewer", tenantId: "t1" },
    ]);

    const res = await app.request("/write-only", {
      headers: { "X-Api-Key": "viewer-key" },
    });
    expect(res.status).toBe(403);
  });
});

// =============================================================================
// Role Validator (H7)
// =============================================================================

describe("JWT roleValidator", () => {
  it("rejects JWT when roleValidator returns false", async () => {
    const keyMap = new Map<string, ApiKeyRecord>();
    const app = new Hono<AppEnv>();
    app.use(
      "*",
      authMiddleware({
        apiKeys: keyMap,
        jwtSecret: JWT_SECRET,
        jwtIssuer: "attestia",
        roleValidator: (_claims) => false, // Always reject
      }),
    );
    app.get("/test", (c) => c.json({ ok: true }));

    const token = signJwt({
      sub: "user-1",
      role: "admin",
      tenantId: "t1",
      iss: "attestia",
      exp: Math.floor(Date.now() / 1000) + 3600,
    }, JWT_SECRET);

    const res = await app.request("/test", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(401);
    const body = await res.json() as { error: { code: string } };
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("accepts JWT when roleValidator returns true", async () => {
    const keyMap = new Map<string, ApiKeyRecord>();
    const app = new Hono<AppEnv>();
    app.use(
      "*",
      authMiddleware({
        apiKeys: keyMap,
        jwtSecret: JWT_SECRET,
        jwtIssuer: "attestia",
        roleValidator: (claims) => claims.tenantId === "t1",
      }),
    );
    app.get("/test", (c) => c.json({ ok: true }));

    const token = signJwt({
      sub: "user-1",
      role: "admin",
      tenantId: "t1",
      iss: "attestia",
      exp: Math.floor(Date.now() / 1000) + 3600,
    }, JWT_SECRET);

    const res = await app.request("/test", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
  });

  it("works without roleValidator (backward compatible)", async () => {
    const keyMap = new Map<string, ApiKeyRecord>();
    const app = new Hono<AppEnv>();
    app.use(
      "*",
      authMiddleware({
        apiKeys: keyMap,
        jwtSecret: JWT_SECRET,
        // No roleValidator
      }),
    );
    app.get("/test", (c) => c.json({ ok: true }));

    const token = signJwt({
      sub: "user-1",
      role: "admin",
      tenantId: "t1",
      exp: Math.floor(Date.now() / 1000) + 3600,
    }, JWT_SECRET);

    const res = await app.request("/test", {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(200);
  });
});

// =============================================================================
// A15: Non-secret API key identities (zero plaintext key leakage)
// =============================================================================

describe("API key identity redaction (A15)", () => {
  it("never exposes raw API key in auth.identity when id is omitted or matches key", async () => {
    const rawSecret = "sk_live_super_secret_admin_token_999";
    const app = makeApp([
      { key: rawSecret, role: "admin", tenantId: "t1" },
      { id: "key-ops-public", key: "sk_live_ops_secret_111", role: "operator", tenantId: "t1" },
      { id: "same-as-secret", key: "same-as-secret", role: "viewer", tenantId: "t1" },
    ]);

    // Omitted id → deterministic SHA-256 prefix
    const res1 = await app.request("/test", { headers: { "X-Api-Key": rawSecret } });
    expect(res1.status).toBe(200);
    const body1 = (await res1.json()) as { auth: AuthContext };
    expect(body1.auth.identity).toBe(deriveApiKeyIdentity(rawSecret));
    expect(body1.auth.identity).toMatch(/^apikey:[0-9a-f]{16}$/);
    expect(body1.auth.identity).not.toContain(rawSecret);

    // Explicit distinct id → uses configured public id
    const res2 = await app.request("/test", { headers: { "X-Api-Key": "sk_live_ops_secret_111" } });
    expect(res2.status).toBe(200);
    const body2 = (await res2.json()) as { auth: AuthContext };
    expect(body2.auth.identity).toBe("key-ops-public");
    expect(body2.auth.identity).not.toContain("sk_live_ops_secret_111");

    // Misconfigured id === key → falls back to hashed fingerprint
    expect(
      resolveApiKeyIdentity({ id: "same-as-secret", key: "same-as-secret", role: "viewer", tenantId: "t1" }),
    ).toBe(deriveApiKeyIdentity("same-as-secret"));

    // Deterministic memoized KDF produces identical identity on repeat calls and distinct IDs for distinct keys
    expect(deriveApiKeyIdentity(rawSecret)).toBe(body1.auth.identity);
    expect(deriveApiKeyIdentity("different-secret-key")).not.toBe(body1.auth.identity);
  });

  it("viewer reading audit-logs and funding-gates never sees admin/operator raw API keys", async () => {
    const adminSecret = "sk_live_admin_do_not_leak_abc123";
    const viewerSecret = "sk_live_viewer_readonly_xyz789";

    const apiKeys = new Map<string, ApiKeyRecord>([
      [adminSecret, { key: adminSecret, role: "admin", tenantId: "tenant-leak" }],
      [viewerSecret, { key: viewerSecret, role: "viewer", tenantId: "tenant-leak" }],
    ]);

    const { app } = createApp({
      serviceConfig: {
        ownerId: "tenant-leak",
        defaultCurrency: "USDC",
        defaultDecimals: 6,
      },
      auth: { apiKeys },
    });

    // Admin declares an intent and submits a funding request
    const intentRes = await app.request("/api/v1/intents", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": adminSecret },
      body: JSON.stringify({
        id: "leak-intent-1",
        kind: "transfer",
        description: "Sensitive transfer",
        params: {},
      }),
    });
    expect(intentRes.status).toBe(201);

    const fundRes = await app.request("/api/v1/treasury/funding-gates", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": adminSecret },
      body: JSON.stringify({
        id: "leak-fund-1",
        description: "Treasury allocation",
        amount: { amount: "100", currency: "USDC", decimals: 6 },
      }),
    });
    expect(fundRes.status).toBe(201);

    // Viewer queries audit logs and funding gates in the same tenant
    const auditRes = await app.request("/api/v1/audit-logs", {
      headers: { "X-Api-Key": viewerSecret },
    });
    expect(auditRes.status).toBe(200);
    const auditRaw = await auditRes.text();
    expect(auditRaw).not.toContain(adminSecret);
    expect(auditRaw).toContain(deriveApiKeyIdentity(adminSecret));

    const fundingListRes = await app.request("/api/v1/treasury/funding-gates", {
      headers: { "X-Api-Key": viewerSecret },
    });
    expect(fundingListRes.status).toBe(200);
    const fundingRaw = await fundingListRes.text();
    expect(fundingRaw).not.toContain(adminSecret);
    expect(fundingRaw).toContain(deriveApiKeyIdentity(adminSecret));
  });
});
