// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Treasury Routes Tests
 *
 * Covers payroll runs, distributions, and dual-gate funding via HTTP:
 * - 201 / 200 success shapes
 * - 400 validation failure
 * - 404 not-found
 * - cursor pagination
 * - permission denial (a viewer role hitting a write route gets 403)
 *
 * The app is constructed exactly as the rest of the suite does — full createApp,
 * default in-memory AttestiaService — so auth + tenant + the new routes are
 * exercised together. The permission-denial cases use a SECURED app with a
 * viewer API key (the default unsecured app injects synthetic admin auth, so it
 * cannot exercise a 403).
 */

import { describe, it, expect, beforeEach } from "vitest";
import { createApp } from "../../src/app.js";
import type { AppInstance } from "../../src/app.js";
import type { ApiKeyRecord } from "../../src/types/auth.js";

// =============================================================================
// Helpers
// =============================================================================

function createTestApp(): AppInstance {
  return createApp({
    serviceConfig: {
      ownerId: "test-tenant",
      defaultCurrency: "USDC",
      defaultDecimals: 6,
    },
  });
}

/** A secured app whose only key is a VIEWER (read-only) — for 403 cases. */
function createViewerApp(): AppInstance {
  const apiKeys = new Map<string, ApiKeyRecord>([
    ["viewer-key", { key: "viewer-key", role: "viewer", tenantId: "test-tenant" }],
  ]);
  return createApp({
    serviceConfig: {
      ownerId: "test-tenant",
      defaultCurrency: "USDC",
      defaultDecimals: 6,
    },
    auth: { apiKeys },
  });
}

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
  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }
  return new Request(`http://localhost${path}`, init);
}

const PERIOD = { start: "2025-01-01", end: "2025-01-31", label: "2025-Jan" };

// =============================================================================
// Payroll runs
// =============================================================================

describe("POST /api/v1/treasury/payroll-runs", () => {
  let instance: AppInstance;
  beforeEach(() => {
    instance = createTestApp();
  });

  it("creates a payroll run and returns 201", async () => {
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/payroll-runs", "POST", {
        id: "run-1",
        period: PERIOD,
      }),
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { id: string; status: string } };
    expect(body.data.id).toBe("run-1");
    expect(res.headers.get("ETag")).toBeTruthy();
  });

  it("returns 400 for an invalid body", async () => {
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/payroll-runs", "POST", {
        // missing period
        id: "run-bad",
      }),
    );

    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("denies a viewer with 403", async () => {
    const viewer = createViewerApp();
    const res = await viewer.app.request(
      makeRequest(
        "/api/v1/treasury/payroll-runs",
        "POST",
        { id: "run-x", period: PERIOD },
        { "X-Api-Key": "viewer-key" },
      ),
    );

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("FORBIDDEN");
  });
});

describe("payroll-runs approve + execute lifecycle", () => {
  it("creates → approves → executes a run", async () => {
    const instance = createTestApp();

    await instance.app.request(
      makeRequest("/api/v1/treasury/payroll-runs", "POST", {
        id: "run-life",
        period: PERIOD,
      }),
    );

    // Action endpoints take no body fields, but validateBody parses JSON, so
    // send an empty object (the same convention the intents tests use).
    const approveRes = await instance.app.request(
      makeRequest("/api/v1/treasury/payroll-runs/run-life/approve", "POST", {}),
    );
    expect(approveRes.status).toBe(200);
    const approved = (await approveRes.json()) as { data: { status: string } };
    expect(approved.data.status).toBe("approved");

    const executeRes = await instance.app.request(
      makeRequest("/api/v1/treasury/payroll-runs/run-life/execute", "POST", {}),
    );
    expect(executeRes.status).toBe(200);
    const executed = (await executeRes.json()) as { data: { status: string } };
    expect(executed.data.status).toBe("executed");
  });
});

describe("GET /api/v1/treasury/payroll-runs", () => {
  let instance: AppInstance;
  beforeEach(() => {
    instance = createTestApp();
  });

  it("returns an empty list when none exist", async () => {
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/payroll-runs"),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: unknown[];
      pagination: { hasMore: boolean };
    };
    expect(body.data).toEqual([]);
    expect(body.pagination.hasMore).toBe(false);
  });

  it("supports pagination with limit", async () => {
    for (const id of ["run-a", "run-b"]) {
      await instance.app.request(
        makeRequest("/api/v1/treasury/payroll-runs", "POST", {
          id,
          period: PERIOD,
        }),
      );
    }

    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/payroll-runs?limit=1"),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { id: string }[];
      pagination: { cursor: string | null; hasMore: boolean };
    };
    expect(body.data.length).toBe(1);
    expect(body.pagination.hasMore).toBe(true);
    expect(body.pagination.cursor).not.toBeNull();
  });

  it("returns 404 for a missing run", async () => {
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/payroll-runs/nope"),
    );
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("gets an existing run by id", async () => {
    await instance.app.request(
      makeRequest("/api/v1/treasury/payroll-runs", "POST", {
        id: "run-get",
        period: PERIOD,
      }),
    );
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/payroll-runs/run-get"),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { id: string } };
    expect(body.data.id).toBe("run-get");
  });
});

// =============================================================================
// Distributions
// =============================================================================

describe("distributions", () => {
  let instance: AppInstance;
  beforeEach(() => {
    instance = createTestApp();
  });

  async function registerPayee(payeeId: string): Promise<void> {
    // Distributions reference payees; the in-memory treasury validates them.
    // Register through the service directly via the tenant registry, since
    // there is no payee REST surface in this pass.
    const service = await instance.tenantRegistry.getOrCreate("test-tenant");
    service.registerPayee(payeeId, payeeId, `0x${payeeId}`);
  }

  it("creates a distribution and returns 201", async () => {
    await registerPayee("p1");
    await registerPayee("p2");

    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/distributions", "POST", {
        id: "dist-1",
        name: "Q1 rewards",
        strategy: "proportional",
        pool: { amount: "1000", currency: "USDC", decimals: 6 },
        recipients: [
          { payeeId: "p1", share: 5000 },
          { payeeId: "p2", share: 5000 },
        ],
      }),
    );

    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { id: string } };
    expect(body.data.id).toBe("dist-1");
  });

  it("returns 400 for an invalid body (empty recipients)", async () => {
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/distributions", "POST", {
        id: "dist-bad",
        name: "bad",
        strategy: "proportional",
        pool: { amount: "1000", currency: "USDC", decimals: 6 },
        recipients: [],
      }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns 404 for a missing distribution", async () => {
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/distributions/missing"),
    );
    expect(res.status).toBe(404);
  });

  it("lists distributions with pagination", async () => {
    await registerPayee("p1");
    for (const id of ["d-a", "d-b"]) {
      await instance.app.request(
        makeRequest("/api/v1/treasury/distributions", "POST", {
          id,
          name: id,
          strategy: "fixed",
          pool: { amount: "100", currency: "USDC", decimals: 6 },
          recipients: [
            { payeeId: "p1", amount: { amount: "100", currency: "USDC", decimals: 6 } },
          ],
        }),
      );
    }
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/distributions?limit=1"),
    );
    const body = (await res.json()) as {
      data: unknown[];
      pagination: { hasMore: boolean };
    };
    expect(body.data.length).toBe(1);
    expect(body.pagination.hasMore).toBe(true);
  });

  it("denies a viewer creating a distribution with 403", async () => {
    const viewer = createViewerApp();
    const res = await viewer.app.request(
      makeRequest(
        "/api/v1/treasury/distributions",
        "POST",
        {
          id: "dist-403",
          name: "x",
          strategy: "proportional",
          pool: { amount: "1", currency: "USDC", decimals: 6 },
          recipients: [{ payeeId: "p1", share: 10000 }],
        },
        { "X-Api-Key": "viewer-key" },
      ),
    );
    expect(res.status).toBe(403);
  });

  it("gets, computes, approves, and executes a distribution plan", async () => {
    await registerPayee("p1");
    await registerPayee("p2");

    const createRes = await instance.app.request(
      makeRequest("/api/v1/treasury/distributions", "POST", {
        id: "dist-full",
        name: "Full lifecycle",
        strategy: "proportional",
        pool: { amount: "1000", currency: "USDC", decimals: 6 },
        recipients: [
          { payeeId: "p1", share: 6000 },
          { payeeId: "p2", share: 4000 },
        ],
      }),
    );
    expect(createRes.status).toBe(201);

    const getRes = await instance.app.request(
      makeRequest("/api/v1/treasury/distributions/dist-full"),
    );
    expect(getRes.status).toBe(200);

    const computeRes = await instance.app.request(
      makeRequest("/api/v1/treasury/distributions/dist-full/compute", "POST", {}),
    );
    expect(computeRes.status).toBe(200);

    const approveRes = await instance.app.request(
      makeRequest("/api/v1/treasury/distributions/dist-full/approve", "POST", {}),
    );
    expect(approveRes.status).toBe(200);
    expect(((await approveRes.json()) as { data: { status: string } }).data.status).toBe("approved");

    const execRes = await instance.app.request(
      makeRequest("/api/v1/treasury/distributions/dist-full/execute", "POST", {}),
    );
    expect(execRes.status).toBe(200);
  });
});

// =============================================================================
// Funding gates
// =============================================================================

describe("funding-gates", () => {
  let instance: AppInstance;
  beforeEach(() => {
    instance = createTestApp();
  });

  it("submits a funding request and returns 201", async () => {
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/funding-gates", "POST", {
        id: "fund-1",
        description: "Server costs",
        amount: { amount: "500", currency: "USDC", decimals: 6 },
        requestedBy: "alice",
      }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { data: { id: string; status: string } };
    expect(body.data.id).toBe("fund-1");
    expect(body.data.status).toBe("pending");
  });

  it("returns 400 for an invalid body", async () => {
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/funding-gates", "POST", {
        id: "fund-bad",
        // missing amount + requestedBy
        description: "x",
      }),
    );
    expect(res.status).toBe(400);
  });

  it("approves a funding gate (first leg)", async () => {
    // The approver is bound to the non-secret authenticated identity (`record.id`,
    // never the raw API key secret). Submit as gatekeeper-2, approve as gatekeeper-1.
    const apiKeys = new Map<string, ApiKeyRecord>([
      ["gk1-secret", { id: "gatekeeper-1", key: "gk1-secret", role: "operator", tenantId: "test-tenant" }],
      ["gk2-secret", { id: "gatekeeper-2", key: "gk2-secret", role: "operator", tenantId: "test-tenant" }],
    ]);
    const app = createApp({
      serviceConfig: { ownerId: "test-tenant", defaultCurrency: "USDC", defaultDecimals: 6 },
      auth: { apiKeys },
    }).app;

    await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates",
        "POST",
        { id: "fund-approve", description: "Tooling", amount: { amount: "10", currency: "USDC", decimals: 6 } },
        { "X-Api-Key": "gk2-secret" },
      ),
    );
    const res = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/fund-approve/approve",
        "POST",
        { reason: "ok" },
        { "X-Api-Key": "gk1-secret" },
      ),
    );
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain("gk1-secret");
    expect(raw).not.toContain("gk2-secret");
    const body = JSON.parse(raw) as { data: { status: string } };
    expect(body.data.status).toBe("gate1-approved");
  });

  it("returns 404 for a missing funding request", async () => {
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/funding-gates/none"),
    );
    expect(res.status).toBe(404);
  });

  it("lists funding requests with pagination", async () => {
    for (const id of ["f-a", "f-b"]) {
      await instance.app.request(
        makeRequest("/api/v1/treasury/funding-gates", "POST", {
          id,
          description: id,
          amount: { amount: "1", currency: "USDC", decimals: 6 },
          requestedBy: "alice",
        }),
      );
    }
    const res = await instance.app.request(
      makeRequest("/api/v1/treasury/funding-gates?limit=1"),
    );
    const body = (await res.json()) as {
      data: unknown[];
      pagination: { hasMore: boolean };
    };
    expect(body.data.length).toBe(1);
    expect(body.pagination.hasMore).toBe(true);
  });

  it("denies a viewer submitting funding with 403", async () => {
    const viewer = createViewerApp();
    const res = await viewer.app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates",
        "POST",
        {
          id: "f-403",
          description: "x",
          amount: { amount: "1", currency: "USDC", decimals: 6 },
          requestedBy: "alice",
        },
        { "X-Api-Key": "viewer-key" },
      ),
    );
    expect(res.status).toBe(403);
  });
});

// =============================================================================
// Funding gates — separation-of-duties is bound to the authenticated principal
// (AUTHZ-FUNDING-SOD-BYPASS). The actor (requestedBy / approvedBy / rejectedBy)
// MUST be derived from c.get("auth").identity, NOT from client-supplied body
// fields. Otherwise a single key can forge distinct approver labels and defeat
// dual control, and the audit log records a fabricated approver.
// =============================================================================

describe("funding-gates — actor bound to authenticated principal (AUTHZ-FUNDING-SOD-BYPASS)", () => {
  /**
   * A secured app whose API-key identities ARE the two configured gatekeepers
   * (auth.identity === record.key). This lets us exercise a SUCCESSFUL dual-gate
   * flow under real authenticated identities and assert the recorded approver
   * equals the caller — and that ONE caller cannot satisfy both gates.
   *
   * NOTE (known follow-up): the per-tenant gatekeeper set is currently the fixed
   * literal ['gatekeeper-1','gatekeeper-2'] in attestia-service.ts (services/).
   * Binding the approver to auth.identity is the security fix; making the
   * gatekeeper allowlist the authenticated admin identities is a separate
   * services/ follow-up. Here we name the keys to match that literal so the
   * end-to-end approval path is exercisable today.
   */
  function createGatekeeperApp(): AppInstance {
    const apiKeys = new Map<string, ApiKeyRecord>([
      ["gk1-secret", { id: "gatekeeper-1", key: "gk1-secret", role: "operator", tenantId: "test-tenant" }],
      ["gk2-secret", { id: "gatekeeper-2", key: "gk2-secret", role: "operator", tenantId: "test-tenant" }],
      ["requester-secret", { id: "requester-1", key: "requester-secret", role: "operator", tenantId: "test-tenant" }],
      ["viewer-secret", { id: "viewer-1", key: "viewer-secret", role: "viewer", tenantId: "test-tenant" }],
    ]);
    return createApp({
      serviceConfig: {
        ownerId: "test-tenant",
        defaultCurrency: "USDC",
        defaultDecimals: 6,
      },
      auth: { apiKeys },
    });
  }

  it("records the SUBMITTER as the authenticated identity, ignoring body.requestedBy", async () => {
    const app = createGatekeeperApp().app;
    const res = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates",
        "POST",
        {
          id: "sod-1",
          description: "Server costs",
          amount: { amount: "500", currency: "USDC", decimals: 6 },
          // Forged label — must be ignored in favor of auth.identity.
          requestedBy: "someone-else",
        },
        { "X-Api-Key": "gk1-secret" },
      ),
    );
    expect(res.status).toBe(201);
    const raw = await res.text();
    expect(raw).not.toContain("gk1-secret");
    const body = JSON.parse(raw) as { data: { requestedBy: string } };
    // The recorded requester is the authenticated public id, NOT the forged label or raw secret.
    expect(body.data.requestedBy).toBe("gatekeeper-1");
  });

  it("records the APPROVER as the authenticated identity, ignoring body.approvedBy", async () => {
    const app = createGatekeeperApp().app;
    // Submit as gatekeeper-1 (so gatekeeper-1 is the requester).
    await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates",
        "POST",
        { id: "sod-2", description: "x", amount: { amount: "10", currency: "USDC", decimals: 6 } },
        { "X-Api-Key": "gk1-secret" },
      ),
    );
    // Approve as gatekeeper-2; body claims a different approver — must be ignored.
    const res = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/sod-2/approve",
        "POST",
        { approvedBy: "i-am-whoever-i-say", reason: "ok" },
        { "X-Api-Key": "gk2-secret" },
      ),
    );
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain("gk2-secret");
    const body = JSON.parse(raw) as {
      data: { status: string; gate1: { approvedBy: string } };
    };
    expect(body.data.status).toBe("gate1-approved");
    // Approver in the result == the authenticated caller's public id, not the body label or secret.
    expect(body.data.gate1.approvedBy).toBe("gatekeeper-2");
  });

  it("a SINGLE caller cannot self-satisfy both funding gates", async () => {
    const app = createGatekeeperApp().app;
    // gatekeeper-2 submits the request (so gatekeeper-2 is the requester).
    await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates",
        "POST",
        { id: "sod-3", description: "x", amount: { amount: "10", currency: "USDC", decimals: 6 } },
        { "X-Api-Key": "gk2-secret" },
      ),
    );
    // gatekeeper-1 approves gate1 (a distinct, valid approver).
    const g1 = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/sod-3/approve",
        "POST",
        {},
        { "X-Api-Key": "gk1-secret" },
      ),
    );
    expect(g1.status).toBe(200);

    // gatekeeper-1 attempts to ALSO approve gate2 (forging body.approvedBy is
    // useless now — the actor is auth.identity). A single caller cannot satisfy
    // both gates: the second approval by the same identity is rejected.
    const g2 = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/sod-3/approve",
        "POST",
        { approvedBy: "gatekeeper-2" }, // forged — ignored
        { "X-Api-Key": "gk1-secret" },
      ),
    );
    // ALREADY_APPROVED → 409 (the same gatekeeper cannot fill both gates).
    expect(g2.status).toBe(409);

    // The request is NOT fully approved — dual control held.
    const get = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/sod-3",
        "GET",
        undefined,
        { "X-Api-Key": "gk1-secret" },
      ),
    );
    const body = (await get.json()) as { data: { status: string } };
    expect(body.data.status).toBe("gate1-approved");
    expect(body.data.status).not.toBe("approved");
  });

  // ===========================================================================
  // A23: Funding-gate reject & execute handler coverage
  // ===========================================================================

  it("rejects a pending funding request and records non-secret actor in audit log", async () => {
    const { app, auditLog } = createGatekeeperApp();

    await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates",
        "POST",
        { id: "fund-rej-1", description: "Too expensive", amount: { amount: "999", currency: "USDC", decimals: 6 } },
        { "X-Api-Key": "requester-secret" },
      ),
    );

    // Viewer cannot reject -> 403
    const viewerRes = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/fund-rej-1/reject",
        "POST",
        { reason: "unauthorized" },
        { "X-Api-Key": "viewer-secret" },
      ),
    );
    expect(viewerRes.status).toBe(403);

    // Gatekeeper-1 rejects -> 200 rejected
    const rejectRes = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/fund-rej-1/reject",
        "POST",
        { reason: "Exceeds quarterly budget" },
        { "X-Api-Key": "gk1-secret" },
      ),
    );
    expect(rejectRes.status).toBe(200);
    const raw = await rejectRes.text();
    expect(raw).not.toContain("gk1-secret");
    const body = JSON.parse(raw) as { data: { status: string } };
    expect(body.data.status).toBe("rejected");

    const entries = auditLog.query({ resourceId: "fund-rej-1", action: "reject" });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.actor).toBe("gatekeeper-1");
  });

  it("executes a dual-approved funding request and rejects unapproved execution", async () => {
    const { app, auditLog } = createGatekeeperApp();

    await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates",
        "POST",
        { id: "fund-exec-1", description: "Vendor invoice", amount: { amount: "250", currency: "USDC", decimals: 6 } },
        { "X-Api-Key": "requester-secret" },
      ),
    );

    // Execute before dual approval -> rejected (4xx)
    const earlyExec = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/fund-exec-1/execute",
        "POST",
        {},
        { "X-Api-Key": "gk1-secret" },
      ),
    );
    expect(earlyExec.status).toBeGreaterThanOrEqual(400);

    // Gate 1 approval by gatekeeper-1
    const g1 = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/fund-exec-1/approve",
        "POST",
        { reason: "gate 1 ok" },
        { "X-Api-Key": "gk1-secret" },
      ),
    );
    expect(g1.status).toBe(200);

    // Gate 2 approval by gatekeeper-2
    const g2 = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/fund-exec-1/approve",
        "POST",
        { reason: "gate 2 ok" },
        { "X-Api-Key": "gk2-secret" },
      ),
    );
    expect(g2.status).toBe(200);
    expect(((await g2.json()) as { data: { status: string } }).data.status).toBe("approved");

    // Viewer cannot execute -> 403
    const viewerExec = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/fund-exec-1/execute",
        "POST",
        {},
        { "X-Api-Key": "viewer-secret" },
      ),
    );
    expect(viewerExec.status).toBe(403);

    // Operator executes -> 200 executed
    const execRes = await app.request(
      makeRequest(
        "/api/v1/treasury/funding-gates/fund-exec-1/execute",
        "POST",
        {},
        { "X-Api-Key": "gk1-secret" },
      ),
    );
    expect(execRes.status).toBe(200);
    const execBody = (await execRes.json()) as { data: { status: string } };
    expect(execBody.data.status).toBe("executed");

    const entries = auditLog.query({ resourceId: "fund-exec-1", action: "execute" });
    expect(entries).toHaveLength(1);
  });
});
