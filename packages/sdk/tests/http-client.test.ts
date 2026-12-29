// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * HTTP Client Tests
 *
 * Verifies:
 * - GET and POST requests
 * - API key header injection
 * - Request ID header
 * - Timeout handling
 * - Retry on 5xx
 * - No retry on 4xx
 * - Error normalization
 * - Response body parsing (empty, malformed)
 * - getFullBody (requestRaw) error paths
 * - Network error retry and exhaustion
 * - Data envelope unwrapping fallback
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { HttpClient } from "../src/http-client.js";
import { AttestiaError } from "../src/types.js";

// =============================================================================
// Mock Fetch Helper
// =============================================================================

function createMockFetch(
  responses: Array<{
    status: number;
    body?: unknown;
    headers?: Record<string, string>;
    delay?: number;
    error?: Error;
  }>,
): typeof fetch {
  let callIndex = 0;

  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const config = responses[callIndex];
    callIndex++;

    if (config === undefined) {
      throw new Error(`Mock fetch called more times than expected (call ${callIndex})`);
    }

    if (config.error !== undefined) {
      throw config.error;
    }

    if (config.delay !== undefined) {
      // Honour the AbortSignal the client passes (fetchWithTimeout aborts via an
      // AbortController when its timeout fires). Real fetch rejects promptly with
      // an AbortError when the signal fires mid-flight — mirror that contract so a
      // short client timeout wins the race against this delay instead of the mock
      // sleeping for the full duration and hanging the test.
      const signal = _init?.signal;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, config.delay);

        const onAbort = () => {
          clearTimeout(timer);
          reject(new DOMException("The operation was aborted", "AbortError"));
        };

        if (signal) {
          if (signal.aborted) {
            // Already aborted before we started waiting.
            onAbort();
            return;
          }
          signal.addEventListener("abort", onAbort, { once: true });
        }
      });
    }

    const headers = new Headers(config.headers ?? {});
    const body = config.body !== undefined ? JSON.stringify(config.body) : "";

    return new Response(body, {
      status: config.status,
      headers,
    });
  }) as unknown as typeof fetch;
}

// =============================================================================
// GET Requests
// =============================================================================

describe("HttpClient GET", () => {
  it("makes a GET request and returns data", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: { id: "test-1", name: "Test" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    const result = await client.get<{ id: string; name: string }>("/api/v1/items/1");

    expect(result.data).toEqual({ id: "test-1", name: "Test" });
    expect(result.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledOnce();

    // Verify URL
    const [url] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe("https://api.example.com/api/v1/items/1");
  });

  it("strips trailing slash from base URL", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: {} } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com/",
      fetchFn: mockFetch,
      retries: 0,
    });

    await client.get("/test");

    const [url] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe("https://api.example.com/test");
  });
});

// =============================================================================
// POST Requests
// =============================================================================

describe("HttpClient POST", () => {
  it("makes a POST request with JSON body", async () => {
    const mockFetch = createMockFetch([
      { status: 201, body: { data: { id: "new-1" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    const result = await client.post<{ id: string }>("/api/v1/items", {
      name: "New Item",
    });

    expect(result.data).toEqual({ id: "new-1" });
    expect(result.status).toBe(201);

    // Verify body was sent
    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(init.method).toBe("POST");
    expect(init.body).toBe(JSON.stringify({ name: "New Item" }));
  });
});

// =============================================================================
// Headers
// =============================================================================

describe("HttpClient headers", () => {
  it("injects API key header when configured", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: {} } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      apiKey: "test-api-key-123",
      fetchFn: mockFetch,
      retries: 0,
    });

    await client.get("/test");

    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(init.headers["X-Api-Key"]).toBe("test-api-key-123");
  });

  it("does not inject API key when not configured", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: {} } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    await client.get("/test");

    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(init.headers["X-Api-Key"]).toBeUndefined();
  });

  it("includes request ID header", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: {} } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    await client.get("/test");

    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(init.headers["X-Request-Id"]).toBeTruthy();
    expect(init.headers["X-Request-Id"]).toMatch(/^sdk-/);
  });

  it("includes Content-Type and Accept headers", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: {} } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    await client.get("/test");

    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.headers["Accept"]).toBe("application/json");
  });
});

// =============================================================================
// Error Handling
// =============================================================================

describe("HttpClient error handling", () => {
  it("throws AttestiaError on 4xx responses", async () => {
    const mockFetch = createMockFetch([
      {
        status: 404,
        body: { error: { code: "NOT_FOUND", message: "Item not found" } },
      },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    await expect(client.get("/api/v1/items/999")).rejects.toThrow(AttestiaError);

    try {
      await client.get("/api/v1/items/999");
    } catch (error) {
      // Second call will fail because mock only has 1 response
    }
  });

  it("4xx errors include code and status", async () => {
    const mockFetch = createMockFetch([
      {
        status: 400,
        body: {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid input",
            details: { field: "name" },
          },
        },
      },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    try {
      await client.post("/api/v1/items", {});
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("VALIDATION_ERROR");
      expect(attError.message).toBe("Invalid input");
      expect(attError.statusCode).toBe(400);
      expect(attError.details).toEqual({ field: "name" });
    }
  });

  it("surfaces the actionable hint and typed validation issues on 4xx (D6-B-014)", async () => {
    const mockFetch = createMockFetch([
      {
        status: 400,
        body: {
          error: {
            code: "VALIDATION_ERROR",
            message: "The request was invalid.",
            hint: "Check the request body against the API schema, then retry.",
            details: { issues: [{ path: "body.amount", message: "Required" }] },
          },
        },
      },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    try {
      await client.post("/api/v1/items", {});
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const e = error as AttestiaError;
      expect(e.hint).toBe(
        "Check the request body against the API schema, then retry.",
      );
      // details.issues is now typed (ValidationIssue[]) — no cast required.
      expect(e.details?.issues?.[0]?.path).toBe("body.amount");
      expect(e.details?.issues?.[0]?.message).toBe("Required");
    }
  });

  it("does not retry on 4xx errors", async () => {
    const mockFetch = createMockFetch([
      { status: 404, body: { error: { code: "NOT_FOUND", message: "Not found" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 3, // retries configured, but should NOT retry on 4xx
    });

    await expect(client.get("/test")).rejects.toThrow(AttestiaError);
    expect(mockFetch).toHaveBeenCalledOnce(); // Only 1 call, no retries
  });
});

// =============================================================================
// Retry Logic
// =============================================================================

describe("HttpClient retry logic", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries on 5xx errors", async () => {
    const mockFetch = createMockFetch([
      { status: 500, body: { error: { code: "SERVER_ERROR", message: "Internal error" } } },
      { status: 200, body: { data: { success: true } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 2,
    });

    const promise = client.get<{ success: boolean }>("/test");
    await vi.runAllTimersAsync();
    const result = await promise;
    expect(result.data).toEqual({ success: true });
    expect(mockFetch).toHaveBeenCalledTimes(2); // First failed, second succeeded
  });

  it("gives up after max retries on persistent 5xx", async () => {
    const mockFetch = createMockFetch([
      { status: 503, body: { error: { code: "UNAVAILABLE", message: "Try again" } } },
      { status: 503, body: { error: { code: "UNAVAILABLE", message: "Try again" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 1,
    });

    const promise = client.get("/test");
    const assertion = expect(promise).rejects.toThrow(AttestiaError);
    await vi.runAllTimersAsync();
    await assertion;
    expect(mockFetch).toHaveBeenCalledTimes(2); // Initial + 1 retry
  });
});

// =============================================================================
// Timeout
// =============================================================================

describe("HttpClient timeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("throws TIMEOUT when the request outlives the timeout (abort honoured)", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: {} }, delay: 5000 },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      timeout: 50,
      retries: 0,
    });

    const promise = client.get("/slow-endpoint");
    const caughtPromise = promise.then(
      () => undefined,
      (err: unknown) => err,
    );
    await vi.advanceTimersByTimeAsync(50);
    const error = await caughtPromise;

    expect(error).toBeInstanceOf(AttestiaError);
    expect((error as AttestiaError).code).toBe("TIMEOUT");
    expect((error as AttestiaError).message).toContain("timed out");
    expect((error as AttestiaError).statusCode).toBe(0);
    expect(mockFetch).toHaveBeenCalledOnce();
  });
});

// =============================================================================
// Response Headers
// =============================================================================

describe("HttpClient response headers", () => {
  it("extracts interesting response headers", async () => {
    const mockFetch = createMockFetch([
      {
        status: 200,
        body: { data: {} },
        headers: {
          "content-type": "application/json",
          "x-request-id": "req-123",
          "x-ratelimit-remaining": "42",
        },
      },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    const result = await client.get("/test");
    expect(result.headers["content-type"]).toBe("application/json");
    expect(result.headers["x-request-id"]).toBe("req-123");
    expect(result.headers["x-ratelimit-remaining"]).toBe("42");
  });
});

// =============================================================================
// Response Body Parsing
// =============================================================================

describe("HttpClient response body parsing", () => {
  it("handles empty response body", async () => {
    // Return a Response with no body content
    const mockFetch = vi.fn(async () => {
      return new Response("", { status: 200 });
    }) as unknown as typeof fetch;

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    const result = await client.get("/empty");
    // parseResponseBody returns {} for empty text
    expect(result.data).toEqual({});
  });

  it("handles non-JSON response body", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response("not valid json {{{", { status: 200 });
    }) as unknown as typeof fetch;

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    const result = await client.get<{ raw: string }>("/text");
    // parseResponseBody wraps unparseable text in { raw: text }
    expect(result.data).toEqual({ raw: "not valid json {{{" });
  });

  it("unwraps data envelope when present", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: { id: "wrapped" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    const result = await client.get<{ id: string }>("/test");
    expect(result.data).toEqual({ id: "wrapped" });
  });

  it("returns full body when no data envelope", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { id: "no-envelope", name: "test" } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    // When body has no .data key, the ?? fallback returns the full body
    const result = await client.get<{ id: string; name: string }>("/test");
    expect(result.data).toEqual({ id: "no-envelope", name: "test" });
  });
});

// =============================================================================
// getFullBody / requestRaw Path
// =============================================================================

describe("HttpClient getFullBody (requestRaw)", () => {
  it("returns full body without unwrapping data envelope", async () => {
    const mockFetch = createMockFetch([
      {
        status: 200,
        body: { data: [{ id: 1 }], pagination: { total: 100, page: 1 } },
      },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    const result = await client.getFullBody<{
      data: Array<{ id: number }>;
      pagination: { total: number; page: number };
    }>("/list");

    // requestRaw returns the body AS-IS (no .data unwrapping)
    expect(result.data.data).toEqual([{ id: 1 }]);
    expect(result.data.pagination).toEqual({ total: 100, page: 1 });
  });

  it("throws CLIENT_ERROR on 4xx in requestRaw", async () => {
    const mockFetch = createMockFetch([
      {
        status: 422,
        body: { error: { code: "INVALID", message: "Bad entity" } },
      },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    try {
      await client.getFullBody("/bad");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("INVALID");
      expect(attError.message).toBe("Bad entity");
      expect(attError.statusCode).toBe(422);
    }
  });

  it("uses default CLIENT_ERROR code when 4xx body has no error.code", async () => {
    const mockFetch = createMockFetch([
      { status: 403, body: { message: "Forbidden" } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    try {
      await client.getFullBody("/forbidden");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("CLIENT_ERROR");
      expect(attError.message).toBe("HTTP 403");
      expect(attError.statusCode).toBe(403);
    }
  });

  it("throws SERVER_ERROR on 5xx in requestRaw", async () => {
    const mockFetch = createMockFetch([
      { status: 502, body: {} },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    try {
      await client.getFullBody("/down");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("SERVER_ERROR");
      expect(attError.statusCode).toBe(502);
    }
  });

  it("injects API key header in requestRaw path", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { items: [] } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      apiKey: "raw-key-456",
      fetchFn: mockFetch,
      retries: 0,
    });

    await client.getFullBody("/list");

    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(init.headers["X-Api-Key"]).toBe("raw-key-456");
  });

  it("omits API key header in requestRaw when not configured", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: {} },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    await client.getFullBody("/list");

    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(init.headers["X-Api-Key"]).toBeUndefined();
  });
});

// =============================================================================
// 4xx Default Error Codes (request path)
// =============================================================================

describe("HttpClient 4xx default error codes", () => {
  it("uses CLIENT_ERROR fallback when error body has no code", async () => {
    const mockFetch = createMockFetch([
      { status: 401, body: { message: "Unauthorized" } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    try {
      await client.get("/secret");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("CLIENT_ERROR");
      expect(attError.message).toBe("HTTP 401");
      expect(attError.statusCode).toBe(401);
    }
  });
});

// =============================================================================
// 5xx Last Attempt (no more retries)
// =============================================================================

describe("HttpClient 5xx last attempt error", () => {
  it("throws with error body code/message on final 5xx attempt", async () => {
    // retries: 0 means only 1 attempt total — the 5xx hits line 254, not 243
    const mockFetch = createMockFetch([
      { status: 500, body: { error: { code: "DB_DOWN", message: "Database unavailable" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    try {
      await client.get("/test");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("DB_DOWN");
      expect(attError.message).toBe("Database unavailable");
      expect(attError.statusCode).toBe(500);
    }
  });

  it("uses default SERVER_ERROR on final 5xx with no error body", async () => {
    const mockFetch = createMockFetch([
      { status: 500, body: {} },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    try {
      await client.get("/test");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("SERVER_ERROR");
      expect(attError.message).toContain("HTTP 500");
      expect(attError.message).toContain("1 attempts");
      expect(attError.statusCode).toBe(500);
    }
  });
});

// =============================================================================
// Network Error Retry and Exhaustion
// =============================================================================

describe("HttpClient network error handling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries on network errors and succeeds", async () => {
    const mockFetch = createMockFetch([
      { status: 0, error: new Error("ECONNREFUSED") },
      { status: 200, body: { data: { ok: true } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 1,
    });

    const promise = client.get<{ ok: boolean }>("/test");
    await vi.runAllTimersAsync();
    const result = await promise;
    expect(result.data).toEqual({ ok: true });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("throws NETWORK_ERROR after exhausting retries on network failures", async () => {
    const mockFetch = createMockFetch([
      { status: 0, error: new Error("ECONNREFUSED") },
      { status: 0, error: new Error("ECONNREFUSED") },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 1,
    });

    const caughtPromise = client.get("/test").then(
      () => undefined,
      (err: unknown) => err,
    );
    await vi.runAllTimersAsync();
    const error = await caughtPromise;

    expect(error).toBeInstanceOf(AttestiaError);
    const attError = error as AttestiaError;
    expect(attError.code).toBe("NETWORK_ERROR");
    expect(attError.message).toContain("ECONNREFUSED");
    expect(attError.statusCode).toBe(0);
  });

  it("handles non-Error throw from fetch (string coercion)", async () => {
    const mockFetch = vi.fn(async () => {
      throw "raw string error"; // eslint-disable-line no-throw-literal
    }) as unknown as typeof fetch;

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    try {
      await client.get("/test");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("NETWORK_ERROR");
      expect(attError.statusCode).toBe(0);
    }
  });

  it("re-throws AttestiaError without wrapping during retry", async () => {
    // First call returns 4xx (throws AttestiaError), should NOT retry
    const mockFetch = createMockFetch([
      { status: 429, body: { error: { code: "RATE_LIMITED", message: "Too many requests" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 3,
    });

    try {
      await client.get("/test");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("RATE_LIMITED");
    }
    // Only called once — 4xx is not retried
    expect(mockFetch).toHaveBeenCalledOnce();
  });
});

// =============================================================================
// Timeout (Deterministic)
// =============================================================================

describe("HttpClient timeout (deterministic)", () => {
  it("converts AbortError to TIMEOUT AttestiaError", async () => {
    const abortError = new Error("The operation was aborted");
    abortError.name = "AbortError";

    // Directly throw AbortError — no timing dependency
    const mockFetch = vi.fn(async () => {
      throw abortError;
    }) as unknown as typeof fetch;

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      timeout: 5000,
      retries: 0,
    });

    try {
      await client.get("/test");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("TIMEOUT");
      expect(attError.message).toContain("timed out");
      expect(attError.statusCode).toBe(0);
    }
  });

  it("passes through non-AbortError from fetch", async () => {
    const networkError = new TypeError("Failed to fetch");

    const mockFetch = vi.fn(async () => {
      throw networkError;
    }) as unknown as typeof fetch;

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      timeout: 5000,
      retries: 0,
    });

    try {
      await client.get("/test");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      // Non-AbortError passes through fetchWithTimeout and gets caught
      // by the catch block in request(), becoming NETWORK_ERROR
      expect(attError.code).toBe("NETWORK_ERROR");
    }
  });
});

// =============================================================================
// D6-A-004 [MEDIUM, correctness]: POST retry safety + idempotency key
// =============================================================================

describe("HttpClient POST retry safety (D6-A-004)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does NOT retry a POST on a network error by default", async () => {
    // A network error after a server-side mutation must not blindly replay
    // the mutation. By default only idempotent methods (GET) retry.
    const mockFetch = createMockFetch([
      { status: 0, error: new Error("ECONNRESET") },
      { status: 201, body: { data: { id: "should-not-reach" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 3,
    });

    await expect(client.post("/api/v1/intents", { id: "x" })).rejects.toThrow(
      AttestiaError,
    );
    // Only one attempt — the POST was not retried.
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("does NOT retry a POST on a 5xx response by default", async () => {
    const mockFetch = createMockFetch([
      { status: 503, body: { error: { code: "UNAVAILABLE", message: "Try again" } } },
      { status: 201, body: { data: { id: "should-not-reach" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 3,
    });

    await expect(client.post("/api/v1/intents", { id: "x" })).rejects.toThrow(
      AttestiaError,
    );
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("still retries a GET on a network error by default", async () => {
    const mockFetch = createMockFetch([
      { status: 0, error: new Error("ECONNREFUSED") },
      { status: 200, body: { data: { ok: true } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 2,
    });

    const promise = client.get<{ ok: boolean }>("/test");
    await vi.runAllTimersAsync();
    const result = await promise;
    expect(result.data).toEqual({ ok: true });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("attaches a stable Idempotency-Key to every POST attempt when retries are enabled", async () => {
    // When the caller opts into POST retries, each attempt must carry the SAME
    // Idempotency-Key so the server dedupes the mutation (tenant/route-scoped).
    const mockFetch = createMockFetch([
      { status: 503, body: { error: { code: "UNAVAILABLE", message: "Try again" } } },
      { status: 201, body: { data: { id: "ok" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 2,
      retryMutations: true,
    });

    const promise = client.post<{ id: string }>("/api/v1/intents", { id: "x" });
    await vi.runAllTimersAsync();
    const result = await promise;
    expect(result.data).toEqual({ id: "ok" });
    expect(mockFetch).toHaveBeenCalledTimes(2);

    const calls = (mockFetch as ReturnType<typeof vi.fn>).mock.calls;
    const key1 = (calls[0]![1] as RequestInit).headers as Record<string, string>;
    const key2 = (calls[1]![1] as RequestInit).headers as Record<string, string>;

    expect(key1["Idempotency-Key"]).toBeTruthy();
    // Stable across retries.
    expect(key2["Idempotency-Key"]).toBe(key1["Idempotency-Key"]);
  });

  it("does not send an Idempotency-Key on GET requests", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: {} } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    await client.get("/test");

    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect((init.headers as Record<string, string>)["Idempotency-Key"]).toBeUndefined();
  });
});

// =============================================================================
// B-SDK-001 [degradation]: honour Retry-After on 429 (and 503)
// =============================================================================

describe("HttpClient Retry-After handling (B-SDK-001)", () => {
  it("retries a GET on 429 when Retry-After is present, then succeeds", async () => {
    const mockFetch = createMockFetch([
      {
        status: 429,
        headers: { "retry-after": "0" }, // 0s → immediate retry
        body: { error: { code: "RATE_LIMITED", message: "Too many requests" } },
      },
      { status: 200, body: { data: { ok: true } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 3,
    });

    const result = await client.get<{ ok: boolean }>("/test");
    expect(result.data).toEqual({ ok: true });
    // The 429 was retried (not surfaced immediately) because the server told us
    // how to recover via Retry-After.
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("does NOT retry a 429 without a Retry-After header (surfaces RATE_LIMITED)", async () => {
    // Preserves the prior behaviour: a bare 429 with no recovery hint is a
    // hard client error, not a silent retry loop.
    const mockFetch = createMockFetch([
      { status: 429, body: { error: { code: "RATE_LIMITED", message: "Too many requests" } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 3,
    });

    await expect(client.get("/test")).rejects.toThrow(AttestiaError);
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("surfaces 429 (does not loop forever) when the deadline cannot fit the wait", async () => {
    const mockFetch = createMockFetch([
      {
        status: 429,
        headers: { "retry-after": "60" }, // 60s wait
        body: { error: { code: "RATE_LIMITED", message: "Too many requests" } },
      },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      timeout: 1000, // deadline far shorter than the 60s Retry-After
      retries: 3,
    });

    // The wait would exceed the deadline, so we surface the 429 instead of
    // sleeping past the budget.
    try {
      await client.get("/test");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      expect((error as AttestiaError).code).toBe("RATE_LIMITED");
    }
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("retries a GET on 429 with an HTTP-date Retry-After in the near past/now", async () => {
    const mockFetch = createMockFetch([
      {
        status: 429,
        headers: { "retry-after": new Date(Date.now() - 1000).toUTCString() },
        body: { error: { code: "RATE_LIMITED", message: "slow down" } },
      },
      { status: 200, body: { data: { recovered: true } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 2,
    });

    const result = await client.get<{ recovered: boolean }>("/test");
    expect(result.data).toEqual({ recovered: true });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("honours Retry-After on a retryable 503", async () => {
    const mockFetch = createMockFetch([
      {
        status: 503,
        headers: { "retry-after": "0" },
        body: { error: { code: "UNAVAILABLE", message: "Try again" } },
      },
      { status: 200, body: { data: { up: true } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 2,
    });

    const result = await client.get<{ up: boolean }>("/test");
    expect(result.data).toEqual({ up: true });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it("retries a 429 on a POST only when retryMutations is enabled", async () => {
    // Default: a POST is NOT retried even on 429 (mutation-retry opt-in).
    const noRetry = createMockFetch([
      { status: 429, headers: { "retry-after": "0" }, body: { error: { code: "RATE_LIMITED", message: "x" } } },
      { status: 201, body: { data: { id: "unreached" } } },
    ]);
    const client1 = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: noRetry,
      retries: 3,
    });
    await expect(client1.post("/api/v1/intents", { id: "x" })).rejects.toThrow(AttestiaError);
    expect(noRetry).toHaveBeenCalledOnce();

    // Opt-in: the POST is retried, carrying a stable Idempotency-Key.
    const withRetry = createMockFetch([
      { status: 429, headers: { "retry-after": "0" }, body: { error: { code: "RATE_LIMITED", message: "x" } } },
      { status: 201, body: { data: { id: "ok" } } },
    ]);
    const client2 = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: withRetry,
      retries: 3,
      retryMutations: true,
    });
    const result = await client2.post<{ id: string }>("/api/v1/intents", { id: "x" });
    expect(result.data).toEqual({ id: "ok" });
    expect(withRetry).toHaveBeenCalledTimes(2);
  });
});

// =============================================================================
// Config Defaults
// =============================================================================

describe("HttpClient config defaults", () => {
  it("uses default timeout and retries when not specified", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: { ok: true } } },
    ]);

    // Only baseUrl and fetchFn — timeout and retries use defaults
    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
    });

    const result = await client.get<{ ok: boolean }>("/test");
    expect(result.data).toEqual({ ok: true });
  });
});

// =============================================================================
// Response Size Limit (H6)
// =============================================================================

describe("HttpClient response size limit", () => {
  it("throws RESPONSE_TOO_LARGE for bodies exceeding 10MB", async () => {
    // Create a response with > 10MB body
    const largeBody = "x".repeat(10_000_001);
    const mockFetch = vi.fn(async () => {
      return new Response(largeBody, {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    try {
      await client.get("/huge");
      expect.fail("Should have thrown");
    } catch (error) {
      expect(error).toBeInstanceOf(AttestiaError);
      const attError = error as AttestiaError;
      expect(attError.code).toBe("RESPONSE_TOO_LARGE");
    }
  });

  it("accepts responses under 10MB", async () => {
    const mockFetch = createMockFetch([
      { status: 200, body: { data: { ok: true } } },
    ]);

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: mockFetch,
      retries: 0,
    });

    const result = await client.get<{ ok: boolean }>("/normal");
    expect(result.data).toEqual({ ok: true });
  });
});

// =============================================================================
// M8: Total request deadline across retries
// =============================================================================

describe("request deadline (M8)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("aborts retries when total deadline would be exceeded", async () => {
    let callCount = 0;
    const slowFetch = async (_url: string, _init?: RequestInit): Promise<Response> => {
      callCount++;
      await new Promise((resolve) => setTimeout(resolve, 100));
      return new Response(JSON.stringify({ error: { code: "SERVER_ERROR" } }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    };

    const client = new HttpClient({
      baseUrl: "https://api.example.com",
      fetchFn: slowFetch,
      timeout: 500,
      retries: 10,
    });

    const start = Date.now();
    const promise = client.get("/slow");
    const assertion = expect(promise).rejects.toThrow();
    await vi.runAllTimersAsync();
    await assertion;
    const elapsed = Date.now() - start;

    // Virtual time stops well before 10 retries × exponential backoff
    expect(elapsed).toBeLessThan(3000);
    expect(callCount).toBeGreaterThanOrEqual(1);
    expect(callCount).toBeLessThan(10);
  });
});
