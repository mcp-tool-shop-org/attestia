// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Tests for deep health check (/ready endpoint).
 */

import { describe, it, expect, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createHealthRoutes, READINESS_FAILURE_COUNTER } from "../src/routes/health.js";
import { TenantRegistry } from "../src/services/tenant-registry.js";
import { createTestApp, jsonRequest } from "./setup.js";

/**
 * App with the opt-in readiness counts enabled (V2-002). The default app
 * exposes only boolean readiness on the unauthenticated probe.
 */
function createCountsApp() {
  return createApp({
    serviceConfig: {
      ownerId: "test-tenant",
      defaultCurrency: "USDC",
      defaultDecimals: 6,
    },
    exposeReadinessCounts: true,
  });
}

describe("deep health check", () => {
  it("GET /health returns 200 always", async () => {
    const { app } = createTestApp();
    const res = await app.request(jsonRequest("/health"));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.timestamp).toBeDefined();
  });

  it("GET /ready returns 200 with no tenants initialized", async () => {
    const { app } = createTestApp();
    const res = await app.request(jsonRequest("/ready"));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("ready");
    // Default probe is boolean-only — no counts (V2-002).
    expect(body.tenants).toBeUndefined();
  });

  it("GET /ready returns 200 after tenant is used", async () => {
    // Counts enabled so we can observe the aggregate readiness numbers.
    const { app } = createCountsApp();

    // Trigger tenant creation by making an API request
    await app.request(jsonRequest("/api/v1/intents"));

    const res = await app.request(jsonRequest("/ready"));
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.status).toBe("ready");
    expect(body.tenants).toBeGreaterThan(0);

    // Aggregate readiness counts are reported (opt-in); no per-tenant
    // breakdown is exposed on this endpoint (D6-A-003).
    expect(body.ready).toBeGreaterThan(0);
    expect(body.notReady).toBe(0);
    expect(body.subsystems).toBeUndefined();
  });

  it("GET /ready returns 503 when service is stopped", async () => {
    const { app, tenantRegistry } = createTestApp();

    // Create a tenant, then stop it
    const service = await tenantRegistry.getOrCreate("test-tenant");
    await service.stop();

    const res = await app.request(jsonRequest("/ready"));
    expect(res.status).toBe(503);

    const body = await res.json();
    expect(body.status).toBe("not_ready");
  });

  it("GET /ready reports an aggregate not-ready count when a tenant is down", async () => {
    // Counts enabled so the aggregate not-ready number is present to assert on.
    const { app, tenantRegistry } = createCountsApp();

    const service = await tenantRegistry.getOrCreate("test-tenant");
    await service.stop();

    const res = await app.request(jsonRequest("/ready"));
    const body = await res.json();

    // Aggregate-only: the down tenant is counted but never named (D6-A-003).
    expect(body.status).toBe("not_ready");
    expect(body.notReady).toBeGreaterThan(0);
    expect(body.subsystems).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("test-tenant");
  });

  it("GET /ready reports timestamp", async () => {
    const { app } = createTestApp();
    const res = await app.request(jsonRequest("/ready"));
    const body = await res.json();

    expect(body.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

// =============================================================================
// B-NODE-007 [observability / HUMANIZATION]: a readiness flip emits a
// structured WARN + metric naming the failing subsystem, even though the
// unauthenticated probe body stays minimal for security.
// =============================================================================

describe("readiness flip observability (B-NODE-007)", () => {
  function makeRegistry(): TenantRegistry {
    return new TenantRegistry({
      ownerId: "test-tenant",
      defaultCurrency: "USDC",
      defaultDecimals: 6,
    });
  }

  it("emits a WARN + counter naming the reason when a tenant is not ready", async () => {
    const warn = vi.fn();
    const incrementCounter = vi.fn();
    const registry = makeRegistry();

    // A stopped service reports not-ready via isReady()=false.
    const service = await registry.getOrCreate("test-tenant");
    await service.stop();

    const routes = createHealthRoutes(registry, {
      logger: { warn },
      metrics: { incrementCounter },
    });

    const res = await routes.request("/ready");
    expect(res.status).toBe(503);

    // A structured WARN fired, naming the failing reason.
    expect(warn).toHaveBeenCalledTimes(1);
    const [fields] = warn.mock.calls[0]!;
    expect(fields.reason).toBe("service_not_ready");

    // The metric fired with a low-cardinality reason label.
    expect(incrementCounter).toHaveBeenCalledWith(
      READINESS_FAILURE_COUNTER,
      expect.objectContaining({ reason: "service_not_ready" }),
    );

    // The probe body stays minimal — no tenant id leaks.
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("test-tenant");
  });

  it("does not warn or count when all tenants are ready", async () => {
    const warn = vi.fn();
    const incrementCounter = vi.fn();
    const registry = makeRegistry();
    await registry.getOrCreate("test-tenant"); // healthy

    const routes = createHealthRoutes(registry, {
      logger: { warn },
      metrics: { incrementCounter },
    });

    const res = await routes.request("/ready");
    expect(res.status).toBe(200);
    expect(warn).not.toHaveBeenCalled();
    expect(incrementCounter).not.toHaveBeenCalled();
  });

  // ===========================================================================
  // A18: O(1) readiness integrity watermark + tamper detection still fails closed
  // ===========================================================================

  it("uses O(1) verifyHeadIntegrity on /ready probes without calling full O(N) verifyIntegrity", async () => {
    const registry = makeRegistry();
    const service = await registry.getOrCreate("test-tenant");
    service.eventStore.append("s1", [
      {
        type: "vault.intent.declared",
        metadata: {
          eventId: "e1",
          timestamp: new Date().toISOString(),
          actor: "test",
          correlationId: "c1",
          source: "vault",
        },
        payload: { intentId: "i1" },
      },
    ]);

    const fullVerifySpy = vi.spyOn(service.eventStore, "verifyIntegrity");
    const routes = createHealthRoutes(registry);

    const res = await routes.request("/ready");
    expect(res.status).toBe(200);
    expect(fullVerifySpy).not.toHaveBeenCalled();
  });

  it("fails closed with 503 and reason=integrity when the event store head is tampered", async () => {
    const warn = vi.fn();
    const incrementCounter = vi.fn();
    const registry = makeRegistry();
    const service = await registry.getOrCreate("test-tenant");
    service.eventStore.append("s1", [
      {
        type: "vault.intent.declared",
        metadata: {
          eventId: "e1",
          timestamp: new Date().toISOString(),
          actor: "test",
          correlationId: "c1",
          source: "vault",
        },
        payload: { intentId: "i1" },
      },
    ]);

    // Tamper the head event payload in memory
    const internal = service.eventStore as unknown as {
      _globalLog: Array<{ event: { payload: Record<string, unknown> } }>;
    };
    internal._globalLog[0]!.event.payload = { intentId: "tampered" };

    const routes = createHealthRoutes(registry, {
      logger: { warn },
      metrics: { incrementCounter },
    });

    const res = await routes.request("/ready");
    expect(res.status).toBe(503);
    expect(incrementCounter).toHaveBeenCalledWith(
      READINESS_FAILURE_COUNTER,
      expect.objectContaining({ reason: "integrity" }),
    );
  });
});
