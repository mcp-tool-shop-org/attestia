// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Tests for the AuditLog service.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { createApp } from "../src/app.js";
import { AuditLog } from "../src/services/audit-log.js";
import type { ApiKeyRecord } from "../src/types/auth.js";

describe("AuditLog", () => {
  let log: AuditLog;

  beforeEach(() => {
    log = new AuditLog();
  });

  it("starts empty", () => {
    expect(log.size).toBe(0);
    expect(log.query()).toEqual([]);
  });

  it("appends entries with auto-generated timestamp", () => {
    log.append({
      tenantId: "t1",
      action: "declare",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
    });

    expect(log.size).toBe(1);
    const entries = log.query();
    expect(entries).toHaveLength(1);
    expect(entries[0]!.tenantId).toBe("t1");
    expect(entries[0]!.action).toBe("declare");
    expect(entries[0]!.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("returns entries newest-first", () => {
    log.append({
      tenantId: "t1",
      action: "declare",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
    });
    log.append({
      tenantId: "t1",
      action: "approve",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
    });

    const entries = log.query();
    expect(entries[0]!.action).toBe("approve");
    expect(entries[1]!.action).toBe("declare");
  });

  it("filters by tenantId", () => {
    log.append({
      tenantId: "t1",
      action: "declare",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
    });
    log.append({
      tenantId: "t2",
      action: "declare",
      resourceType: "intent",
      resourceId: "i-2",
      actor: "api",
    });

    const t1Entries = log.query({ tenantId: "t1" });
    expect(t1Entries).toHaveLength(1);
    expect(t1Entries[0]!.resourceId).toBe("i-1");
  });

  it("filters by action", () => {
    log.append({
      tenantId: "t1",
      action: "declare",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
    });
    log.append({
      tenantId: "t1",
      action: "approve",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
    });

    const approvals = log.query({ action: "approve" });
    expect(approvals).toHaveLength(1);
    expect(approvals[0]!.action).toBe("approve");
  });

  it("filters by resourceType", () => {
    log.append({
      tenantId: "t1",
      action: "declare",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
    });
    log.append({
      tenantId: "t1",
      action: "attest",
      resourceType: "attestation",
      resourceId: "a-1",
      actor: "api",
    });

    const attestations = log.query({ resourceType: "attestation" });
    expect(attestations).toHaveLength(1);
    expect(attestations[0]!.resourceId).toBe("a-1");
  });

  it("filters by resourceId", () => {
    log.append({
      tenantId: "t1",
      action: "declare",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
    });
    log.append({
      tenantId: "t1",
      action: "declare",
      resourceType: "intent",
      resourceId: "i-2",
      actor: "api",
    });

    const entries = log.query({ resourceId: "i-2" });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.resourceId).toBe("i-2");
  });

  it("combines multiple filters", () => {
    log.append({
      tenantId: "t1",
      action: "declare",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
    });
    log.append({
      tenantId: "t1",
      action: "approve",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
    });
    log.append({
      tenantId: "t2",
      action: "approve",
      resourceType: "intent",
      resourceId: "i-2",
      actor: "api",
    });

    const entries = log.query({ tenantId: "t1", action: "approve" });
    expect(entries).toHaveLength(1);
    expect(entries[0]!.resourceId).toBe("i-1");
  });

  it("respects limit", () => {
    for (let i = 0; i < 10; i++) {
      log.append({
        tenantId: "t1",
        action: "declare",
        resourceType: "intent",
        resourceId: `i-${i}`,
        actor: "api",
      });
    }

    const entries = log.query({ limit: 3 });
    expect(entries).toHaveLength(3);
  });

  it("includes optional detail field", () => {
    log.append({
      tenantId: "t1",
      action: "reject",
      resourceType: "intent",
      resourceId: "i-1",
      actor: "api",
      detail: "Insufficient funds",
    });

    const entries = log.query();
    expect(entries[0]!.detail).toBe("Insufficient funds");
  });
});

// =============================================================================
// A23: GET /api/v1/audit-logs route coverage + NaN/negative limit guard
// =============================================================================

describe("GET /api/v1/audit-logs route (A23)", () => {
  function makeSecuredAuditApp() {
    const apiKeys = new Map<string, ApiKeyRecord>([
      ["t1-admin-secret", { id: "t1-admin", key: "t1-admin-secret", role: "admin", tenantId: "tenant-1" }],
      ["t1-viewer-secret", { id: "t1-viewer", key: "t1-viewer-secret", role: "viewer", tenantId: "tenant-1" }],
      ["t2-viewer-secret", { id: "t2-viewer", key: "t2-viewer-secret", role: "viewer", tenantId: "tenant-2" }],
    ]);
    const instance = createApp({
      serviceConfig: { ownerId: "tenant-1", defaultCurrency: "USDC", defaultDecimals: 6 },
      auth: { apiKeys },
    });
    for (let i = 0; i < 5; i++) {
      instance.auditLog.append({
        tenantId: "tenant-1",
        action: "declare",
        resourceType: "intent",
        resourceId: `t1-int-${i}`,
        actor: "t1-admin",
      });
    }
    instance.auditLog.append({
      tenantId: "tenant-2",
      action: "declare",
      resourceType: "intent",
      resourceId: "t2-int-0",
      actor: "t2-admin",
    });
    return instance;
  }

  it("returns tenant-scoped entries and respects valid limit", async () => {
    const { app } = makeSecuredAuditApp();

    const defaultRes = await app.request("/api/v1/audit-logs", {
      headers: { "X-Api-Key": "t1-viewer-secret" },
    });
    expect(defaultRes.status).toBe(200);
    const defaultBody = (await defaultRes.json()) as { data: Array<{ tenantId: string }> };
    expect(defaultBody.data).toHaveLength(5);
    expect(defaultBody.data.every((e) => e.tenantId === "tenant-1")).toBe(true);

    const limitedRes = await app.request("/api/v1/audit-logs?limit=2", {
      headers: { "X-Api-Key": "t1-viewer-secret" },
    });
    expect(limitedRes.status).toBe(200);
    const limitedBody = (await limitedRes.json()) as { data: unknown[] };
    expect(limitedBody.data).toHaveLength(2);

    // High limit clamps cleanly to 1000 without error
    const clampedRes = await app.request("/api/v1/audit-logs?limit=5000", {
      headers: { "X-Api-Key": "t1-viewer-secret" },
    });
    expect(clampedRes.status).toBe(200);
    const clampedBody = (await clampedRes.json()) as { data: unknown[] };
    expect(clampedBody.data).toHaveLength(5);

    // Tenant 2 only sees tenant 2 entries
    const t2Res = await app.request("/api/v1/audit-logs", {
      headers: { "X-Api-Key": "t2-viewer-secret" },
    });
    expect(t2Res.status).toBe(200);
    const t2Body = (await t2Res.json()) as { data: Array<{ tenantId: string }> };
    expect(t2Body.data).toHaveLength(1);
    expect(t2Body.data[0]?.tenantId).toBe("tenant-2");
  });

  it("rejects NaN, negative, zero, and non-integer limit query values with 400", async () => {
    const { app } = makeSecuredAuditApp();

    for (const bad of ["abc", "NaN", "-5", "0", "1.5", "", "999999999999999999999999999"]) {
      const res = await app.request(`/api/v1/audit-logs?limit=${encodeURIComponent(bad)}`, {
        headers: { "X-Api-Key": "t1-viewer-secret" },
      });
      expect(res.status, `limit=${bad} should return 400`).toBe(400);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("VALIDATION_ERROR");
    }
  });
});
