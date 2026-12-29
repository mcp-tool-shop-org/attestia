// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Authentication middleware.
 *
 * Supports three strategies:
 * 1. Asymmetric Ed25519 signed HTTP requests (`attestia-request-v1`)
 * 2. API key via X-Api-Key header → looked up in the configured key registry
 * 3. JWT bearer token via Authorization header → HMAC-SHA256 signature verify
 *
 * When `signedRequests: "enforce"` is set, state-mutating methods
 * (POST/PUT/PATCH/DELETE) require a valid Ed25519 signed request; read-only
 * GET/HEAD requests may still use X-Api-Key or JWT during migration.
 * When `signedRequests: "enforce-all"`, all requests require Ed25519 signing.
 *
 * On success, sets `c.set("auth", authContext)`.
 * On failure, returns 400, 401, or 403.
 */

import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import type { MiddlewareHandler } from "hono";
import type { AppEnv } from "../types/api-contract.js";
import type {
  AuthContext,
  Role,
  Permission,
  ApiKeyRecord,
  Ed25519KeyRecord,
  JwtClaims,
  SignedRequestsMode,
} from "../types/auth.js";
import { hasPermission } from "../types/auth.js";
import { createErrorEnvelope } from "../types/error.js";
import {
  MUTATING_METHODS,
  createReplayStore,
  findBodyActorMismatch,
  verifySignedRequest,
  type ReplayStore,
} from "./signature.js";

// =============================================================================
// API Key Identity Helpers (Non-Secret)
// =============================================================================

const API_KEY_ID_SALT = "attestia-api-key-id-v1";
const API_KEY_ID_CACHE_MAX = 1024;
const apiKeyIdentityCache = new Map<string, string>();

/**
 * Derive a deterministic, non-reversible identifier for an API key secret so
 * raw API keys never enter `auth.identity`, audit logs, or funding-gate records.
 *
 * Uses `scryptSync` (memory-hard KDF) and memoizes the result in a bounded
 * cache so request handling incurs zero per-request KDF overhead.
 */
export function deriveApiKeyIdentity(apiKey: string): string {
  const cached = apiKeyIdentityCache.get(apiKey);
  if (cached !== undefined) {
    return cached;
  }
  const digest = scryptSync(apiKey, API_KEY_ID_SALT, 16, {
    N: 16384,
    r: 8,
    p: 1,
  })
    .toString("hex")
    .slice(0, 16);
  const identity = `apikey:${digest}`;
  if (apiKeyIdentityCache.size >= API_KEY_ID_CACHE_MAX) {
    apiKeyIdentityCache.clear();
  }
  apiKeyIdentityCache.set(apiKey, identity);
  return identity;
}

/**
 * Resolve the non-secret principal identity for an {@link ApiKeyRecord}.
 *
 * Uses the configured public `record.id` when provided and distinct from the
 * raw secret key; otherwise falls back to {@link deriveApiKeyIdentity}.
 */
export function resolveApiKeyIdentity(record: ApiKeyRecord): string {
  const explicitId = record.id?.trim();
  if (explicitId !== undefined && explicitId.length > 0 && explicitId !== record.key) {
    return explicitId;
  }
  return deriveApiKeyIdentity(record.key);
}

// =============================================================================
// Auth Middleware
// =============================================================================

export interface AuthConfig {
  /** Map of API key → record */
  readonly apiKeys: ReadonlyMap<string, ApiKeyRecord>;
  /** JWT HMAC secret (if JWT auth is enabled) */
  readonly jwtSecret?: string | undefined;
  /** Expected JWT issuer */
  readonly jwtIssuer?: string | undefined;
  /**
   * Optional server-side role validator for JWT claims.
   * Called after signature verification to check claims against a
   * server-side registry (e.g., verify tenant membership, check revocation).
   * Return false to reject the token.
   */
  readonly roleValidator?: ((claims: JwtClaims) => boolean) | undefined;
  /** Registered Ed25519 caller public keys indexed by actorId */
  readonly ed25519Keys?: ReadonlyMap<string, Ed25519KeyRecord | readonly Ed25519KeyRecord[]> | undefined;
  /**
   * Signed-request enforcement mode:
   * - `"optional"` (default): accept Ed25519 signed requests alongside API key / JWT
   * - `"enforce"`: require Ed25519 signed requests on state-mutating methods (POST/PUT/PATCH/DELETE)
   * - `"enforce-all"`: require Ed25519 signed requests on all methods
   */
  readonly signedRequests?: SignedRequestsMode | undefined;
  /** Pluggable `(actorId, nonce)` replay store (defaults to in-memory 600 s store) */
  readonly replayStore?: ReplayStore | undefined;
  /** Optional clock source (for deterministic testing) */
  readonly nowFn?: (() => number) | undefined;
}

/**
 * Create authentication middleware.
 *
 * Evaluates Ed25519 signed requests when signature headers are present or
 * required by `signedRequests`, then falls back to X-Api-Key and Bearer JWT
 * when permitted. Returns 401 if no valid credentials are provided.
 */
export function authMiddleware(config: AuthConfig): MiddlewareHandler<AppEnv> {
  const replayStore = config.replayStore ?? createReplayStore();
  const signedMode: SignedRequestsMode = config.signedRequests ?? "optional";
  const ed25519Keys = config.ed25519Keys ?? new Map<string, Ed25519KeyRecord>();
  // Precompute non-secret identities for all configured API keys at startup so
  // hot-path request authentication performs an O(1) lookup with zero KDF cost.
  const precomputedApiKeyIdentities = new Map<ApiKeyRecord, string>();
  for (const record of config.apiKeys.values()) {
    precomputedApiKeyIdentities.set(record, resolveApiKeyIdentity(record));
  }

  return async (c, next) => {
    let auth: AuthContext | undefined;

    const method = c.req.method.toUpperCase();
    const hasSigHeaders =
      c.req.header("X-Signature") !== undefined ||
      c.req.header("X-Actor-Id") !== undefined ||
      c.req.header("X-Key-Id") !== undefined ||
      c.req.header("X-Nonce") !== undefined;

    const requireSigned =
      signedMode === "enforce-all" ||
      (signedMode === "enforce" && MUTATING_METHODS.has(method));

    // Strategy 0: Asymmetric Ed25519 Signed Request (`attestia-request-v1`)
    if (hasSigHeaders || requireSigned) {
      const rawBuf =
        method === "GET" || method === "HEAD"
          ? Buffer.alloc(0)
          : Buffer.from(await c.req.raw.clone().arrayBuffer());

      const reqPath = new URL(c.req.url).pathname;
      const result = await verifySignedRequest({
        method,
        path: reqPath,
        headers: {
          "x-actor-id": c.req.header("X-Actor-Id"),
          "x-timestamp": c.req.header("X-Timestamp"),
          "x-nonce": c.req.header("X-Nonce"),
          "x-key-id": c.req.header("X-Key-Id"),
          "x-signature": c.req.header("X-Signature"),
        },
        rawBody: rawBuf,
        ed25519Keys,
        replayStore,
        nowMs: config.nowFn?.(),
      });

      if (!result.ok) {
        if (result.status === 400) {
          return c.json(
            createErrorEnvelope(
              result.code,
              "Signed request body must be RFC 8785 JCS-canonical JSON",
              "Canonicalize the JSON payload with RFC 8785 (JCS) before computing the Ed25519 signature.",
            ),
            400,
          );
        }
        return c.json(
          createErrorEnvelope(
            "UNAUTHORIZED",
            "Signed request authentication failed",
            "Sign the request with an active Ed25519 key, current UTC timestamp, and fresh nonce.",
          ),
          401,
        );
      }

      // Bind explicit body actor/approver fields to the verified Ed25519 signer
      if (rawBuf.length > 0) {
        const parsed = JSON.parse(rawBuf.toString("utf8")) as unknown;
        const mismatchField = findBodyActorMismatch(parsed, result.principal.actorId);
        if (mismatchField !== null) {
          return c.json(
            createErrorEnvelope(
              "ACTOR_MISMATCH",
              `Body field '${mismatchField}' must match the authenticated Ed25519 signer`,
              "Sign the request with the key belonging to the actor named in the request body.",
            ),
            403,
          );
        }
      }

      auth = {
        type: "ed25519",
        identity: result.principal.actorId,
        role: result.principal.role,
        tenantId: result.principal.tenantId,
        keyId: result.principal.kid,
      };
    }

    // Strategy 1: API Key (only when signed request not already required/verified)
    if (auth === undefined) {
      const apiKey = c.req.header("X-Api-Key");
      if (apiKey !== undefined) {
        const record = config.apiKeys.get(apiKey);
        if (record === undefined) {
          return c.json(
            createErrorEnvelope("UNAUTHORIZED", "Invalid API key"),
            401,
          );
        }
        auth = {
          type: "api-key",
          identity:
            precomputedApiKeyIdentities.get(record) ??
            resolveApiKeyIdentity(record),
          role: record.role,
          tenantId: record.tenantId,
        };
      }
    }

    // Strategy 2: JWT Bearer
    if (auth === undefined) {
      const authHeader = c.req.header("Authorization");
      if (authHeader !== undefined && authHeader.startsWith("Bearer ")) {
        const token = authHeader.slice(7);
        if (config.jwtSecret === undefined) {
          return c.json(
            createErrorEnvelope("UNAUTHORIZED", "JWT authentication not configured"),
            401,
          );
        }
        const claims = verifyJwt(token, config.jwtSecret, config.jwtIssuer);
        if (claims === undefined) {
          return c.json(
            createErrorEnvelope("UNAUTHORIZED", "Invalid or expired JWT"),
            401,
          );
        }
        // Server-side role validation (e.g., check revocation, tenant membership)
        if (config.roleValidator !== undefined && !config.roleValidator(claims)) {
          return c.json(
            createErrorEnvelope("UNAUTHORIZED", "JWT role rejected by server-side validator"),
            401,
          );
        }
        auth = {
          type: "jwt",
          identity: claims.sub,
          role: claims.role,
          tenantId: claims.tenantId,
        };
      }
    }

    // No auth provided
    if (auth === undefined) {
      return c.json(
        createErrorEnvelope("UNAUTHORIZED", "Authentication required"),
        401,
      );
    }

    c.set("auth", auth);
    return next();
  };
}

// =============================================================================
// Permission Guard
// =============================================================================

/**
 * Create a permission guard middleware.
 *
 * Must run AFTER authMiddleware. Returns 403 if the authenticated
 * role lacks the required permission.
 */
export function requirePermission(
  permission: Permission,
): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const auth = c.get("auth");
    if (!hasPermission(auth.role, permission)) {
      return c.json(
        createErrorEnvelope(
          "FORBIDDEN",
          `Role '${auth.role}' lacks '${permission}' permission`,
        ),
        403,
      );
    }
    return next();
  };
}

// =============================================================================
// JWT Helpers
// =============================================================================

/**
 * Verify a JWT token using HMAC-SHA256.
 *
 * This is a minimal JWT verifier — no external dependencies.
 * Only supports HS256 (alg: "HS256").
 *
 * @returns Decoded claims, or undefined if invalid/expired.
 */
export function verifyJwt(
  token: string,
  secret: string,
  expectedIssuer?: string,
): JwtClaims | undefined {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return undefined;
  }

  const [headerB64, payloadB64, signatureB64] = parts as [
    string,
    string,
    string,
  ];

  // Verify signature using a constant-time comparison (CWE-208). A naive
  // `expectedSig !== signatureB64` short-circuits on the first differing byte,
  // leaking signature bytes via timing. Length is non-secret, so an early
  // length-mismatch reject is safe; equal-length buffers go through
  // timingSafeEqual.
  const expectedSig = createHmac("sha256", secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest("base64url");

  const expectedBuf = Buffer.from(expectedSig, "utf-8");
  const providedBuf = Buffer.from(signatureB64, "utf-8");
  if (
    expectedBuf.length !== providedBuf.length ||
    !timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return undefined;
  }

  // Decode header
  try {
    const header = JSON.parse(
      Buffer.from(headerB64, "base64url").toString("utf-8"),
    ) as Record<string, unknown>;
    if (header["alg"] !== "HS256") {
      return undefined;
    }
  } catch {
    return undefined;
  }

  // Decode payload
  try {
    const payload = JSON.parse(
      Buffer.from(payloadB64, "base64url").toString("utf-8"),
    ) as Record<string, unknown>;

    // Validate required fields
    if (
      typeof payload["sub"] !== "string" ||
      typeof payload["role"] !== "string" ||
      typeof payload["tenantId"] !== "string" ||
      typeof payload["exp"] !== "number" ||
      typeof payload["iat"] !== "number"
    ) {
      return undefined;
    }

    // Check expiration
    if (payload["exp"] < Math.floor(Date.now() / 1000)) {
      return undefined;
    }

    // Check issuer
    if (
      expectedIssuer !== undefined &&
      payload["iss"] !== expectedIssuer
    ) {
      return undefined;
    }

    // Validate role
    const role = payload["role"] as string;
    if (role !== "admin" && role !== "operator" && role !== "viewer") {
      return undefined;
    }

    return {
      sub: payload["sub"] as string,
      role: role as Role,
      tenantId: payload["tenantId"] as string,
      iss: (payload["iss"] as string) ?? "",
      exp: payload["exp"] as number,
      iat: payload["iat"] as number,
    };
  } catch {
    return undefined;
  }
}

/**
 * Create a signed JWT for testing/bootstrapping.
 *
 * @param claims - The JWT claims
 * @param secret - HMAC-SHA256 secret
 * @returns Signed JWT string
 */
export function signJwt(
  claims: Omit<JwtClaims, "iat"> & { iat?: number },
  secret: string,
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
  ).toString("base64url");

  const payload = Buffer.from(
    JSON.stringify({
      ...claims,
      iat: claims.iat ?? Math.floor(Date.now() / 1000),
    }),
  ).toString("base64url");

  const signature = createHmac("sha256", secret)
    .update(`${header}.${payload}`)
    .digest("base64url");

  return `${header}.${payload}.${signature}`;
}
