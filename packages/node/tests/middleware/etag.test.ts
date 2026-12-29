// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Tests for ETag middleware utilities.
 *
 * Verifies:
 * - computeETag returns a deterministic hash
 * - setETag sets the ETag header
 * - checkIfMatch returns 412 on mismatch
 * - checkIfMatch passes on match
 */

import { describe, it, expect } from "vitest";
import { Hono } from "hono";
import { checkIfMatch, computeETag, setETag } from "../../src/middleware/etag.js";
import { createTestApp, jsonRequest } from "../../tests/setup.js";

describe("computeETag", () => {
  it("returns a deterministic hash for the same object", () => {
    const obj = { id: "test", status: "declared" };
    const etag1 = computeETag(obj);
    const etag2 = computeETag(obj);

    expect(etag1).toBe(etag2);
  });

  it("returns different hashes for different objects", () => {
    const etag1 = computeETag({ id: "a" });
    const etag2 = computeETag({ id: "b" });

    expect(etag1).not.toBe(etag2);
  });

  it("returns a quoted string", () => {
    const etag = computeETag({ test: true });
    expect(etag).toMatch(/^"[a-f0-9]+"$/);
  });
});

describe("ETag on intent routes", () => {
  // Integration test: verify ETag header is set on intent GET
  it("GET /api/v1/intents/:id returns ETag header", async () => {
    // Use the full app for integration. The app module graph is imported at
    // the top of the file (not lazily inside the test) so its cold-load cost —
    // which grows under v8 coverage instrumentation — is paid during module
    // collection rather than counting against this test's timeout.
    const { app } = createTestApp();

    // Create an intent
    await app.request(
      jsonRequest("/api/v1/intents", "POST", {
        id: "etag-intent",
        kind: "transfer",
        description: "ETag test",
        params: {},
      }),
    );

    // Fetch it
    const res = await app.request("/api/v1/intents/etag-intent");
    expect(res.status).toBe(200);
    expect(res.headers.get("ETag")).toBeDefined();
    expect(res.headers.get("ETag")).toMatch(/^"[a-f0-9]+"$/);
  });
});

// =============================================================================
// A23: checkIfMatch optimistic concurrency guard
// =============================================================================

describe("checkIfMatch (A23)", () => {
  function createETagApp() {
    const entity = { id: "ent-1", version: 1, status: "declared" };
    const app = new Hono();
    app.post("/items/:id", (c) => {
      const mismatch = checkIfMatch(c, entity);
      if (mismatch !== undefined) {
        return mismatch;
      }
      setETag(c, entity);
      return c.json({ data: entity }, 200);
    });
    return { app, entity };
  }

  it("allows request when If-Match header is omitted", async () => {
    const { app } = createETagApp();
    const res = await app.request("/items/ent-1", { method: "POST" });
    expect(res.status).toBe(200);
  });

  it("allows request when If-Match matches current entity ETag", async () => {
    const { app, entity } = createETagApp();
    const currentETag = computeETag(entity);

    const res = await app.request("/items/ent-1", {
      method: "POST",
      headers: { "If-Match": currentETag },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("ETag")).toBe(currentETag);
  });

  it("rejects request with 412 PRECONDITION_FAILED when If-Match does not match", async () => {
    const { app, entity } = createETagApp();
    const currentETag = computeETag(entity);

    const res = await app.request("/items/ent-1", {
      method: "POST",
      headers: { "If-Match": '"stale-etag-0000"' },
    });
    expect(res.status).toBe(412);
    const body = (await res.json()) as {
      error: { code: string; details?: { currentETag?: string } };
    };
    expect(body.error.code).toBe("PRECONDITION_FAILED");
    expect(body.error.details?.currentETag).toBe(currentETag);
  });
});
