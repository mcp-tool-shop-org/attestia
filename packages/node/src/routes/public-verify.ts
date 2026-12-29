// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Public verification routes — no authentication required.
 *
 * These endpoints allow external verifiers to:
 * 1. Download a state bundle for independent verification
 * 2. Check the system's current health/hash
 * 3. Submit verification reports
 * 4. View consensus from all submitted reports
 * 5. List submitted reports (paginated)
 *
 * Mounted at /public/v1/verify/* BEFORE auth middleware.
 * Rate limited by IP address (stricter than authenticated limits).
 * CORS enabled for browser-based verifiers.
 */

import { Hono } from "hono";
import { cors } from "hono/cors";
import { z } from "zod";
import type { AppEnv } from "../types/api-contract.js";
import { createErrorEnvelope } from "../types/error.js";
import { TokenBucketStore } from "../middleware/rate-limit.js";
import {
  publicRateLimitMiddleware,
  PUBLIC_RATE_LIMIT_DEFAULT,
} from "../middleware/public-rate-limit.js";
import { validateBody } from "../middleware/validate.js";
import {
  createReplayStore,
  verifySignedRequest,
  type ReplayStore,
} from "../middleware/signature.js";
import type { Ed25519KeyRecord } from "../types/auth.js";
import { aggregateVerifierReports } from "@attestia/verify";
import type { VerifierReport } from "@attestia/verify";

// =============================================================================
// Validation Schemas
// =============================================================================

const SubmitReportSchema = z.object({
  reportId: z.string().min(1),
  verifierId: z.string().min(1),
  verdict: z.enum(["PASS", "FAIL"]),
  subsystemChecks: z.array(
    z.object({
      subsystem: z.string().max(256),
      expected: z.string().max(1024),
      actual: z.string().max(1024),
      matches: z.boolean(),
    }),
  ).max(1000),
  discrepancies: z.array(z.string().max(1024)).max(1000),
  bundleHash: z.string().min(1),
  verifiedAt: z.string().min(1),
});

// =============================================================================
// Types
// =============================================================================

/**
 * Maximum number of verifier reports retained in the in-memory store.
 *
 * The /submit-report endpoint is unauthenticated, so an attacker could
 * otherwise grow this array without bound and exhaust memory (A-NODE-004).
 * Once the cap is reached, the oldest report is evicted FIFO to make room for a
 * new one.
 */
export const MAX_REPORTS = 1000;

export interface PublicVerifyDeps {
  /** Override public rate limit config */
  readonly rateLimitConfig?: { rpm: number; burst: number };

  /**
   * Trust the `X-Forwarded-For` header when deriving the rate-limit client IP.
   *
   * Default: false. Only enable when the service runs behind a trusted reverse
   * proxy. When false, the socket remote address is used so a direct client
   * cannot spoof the header to evade the per-IP public rate limit (A-NODE-004).
   */
  readonly trustProxy?: boolean;

  /**
   * Maximum verifier reports to retain in memory. Default: {@link MAX_REPORTS}.
   * When the cap is reached, the oldest report is evicted (FIFO).
   */
  readonly maxReports?: number;

  /** Callback to generate a state bundle on demand */
  readonly getBundleFn?: () => unknown;

  /**
   * Authoritative current state bundle hash (or callback returning it).
   * When set — or when `getBundleFn()` returns an object with a string
   * `bundleHash` — `POST /submit-report` binds submissions strictly to this
   * hash and rejects mismatched/forged `bundleHash` values so a caller cannot
   * lock out a verification round.
   */
  readonly authoritativeBundleHash?: string | (() => string | undefined);

  /**
   * Optional registered Ed25519 verifier public keys indexed by verifierId
   * (`actorId`). When configured (or when `requireSignedReports` is true),
   * `POST /submit-report` requires a valid `attestia-request-v1` Ed25519
   * signature whose authenticated `actorId` matches `body.verifierId`.
   */
  readonly verifierKeys?: ReadonlyMap<string, Ed25519KeyRecord | readonly Ed25519KeyRecord[]>;

  /** Require Ed25519-signed submissions even if `verifierKeys` is empty (fail closed). */
  readonly requireSignedReports?: boolean;

  /** Optional replay store for signed report submissions. */
  readonly replayStore?: ReplayStore;

  /** Optional clock source for deterministic signature timestamp checks. */
  readonly nowFn?: () => number;

  /**
   * Minimum verifiers required for an authoritative public consensus.
   *
   * Default: 2 (fail-closed). This is the PUBLIC, trust-free endpoint, so a
   * lone — possibly operator-controlled — verifier must not be able to produce
   * an authoritative PASS (V1-003). Callers may pass a higher quorum, but not
   * lower the public floor below 1 verifier's worth of trust.
   */
  readonly minimumVerifiers?: number;

  /**
   * Allowed CORS origins. Default: [] (no cross-origin access).
   * Pass ["*"] to allow all origins (NOT recommended for production).
   */
  readonly corsOrigins?: readonly string[];
}

// =============================================================================
// Route Factory
// =============================================================================

/** What {@link createPublicVerifyRoutes} returns: the Hono sub-app plus the
 * per-IP rate-limit store, so the host can dispose its sweeper on shutdown
 * (B-NODE-001). */
export interface PublicVerifyRoutes {
  readonly routes: Hono<AppEnv>;
  /** The unauthenticated per-IP rate-limit store; dispose() stops its sweeper. */
  readonly rateLimitStore: TokenBucketStore;
}

export function createPublicVerifyRoutes(
  deps?: PublicVerifyDeps,
  /**
   * Sweep interval (ms) for the per-IP rate-limit store. 0 disables the timer
   * (cap-only eviction) — the default for tests; `main.ts` enables it via
   * createApp's `enableStoreSweepers`.
   */
  sweepIntervalMs?: number,
): PublicVerifyRoutes {
  const routes = new Hono<AppEnv>();

  // ─── CORS ──────────────────────────────────────────────────────
  const allowedOrigins = deps?.corsOrigins ?? [];
  routes.use(
    "*",
    cors({
      origin: allowedOrigins.length === 0
        ? () => ""  // Deny all cross-origin by default
        : allowedOrigins.includes("*")
          ? "*"
          : (origin) => allowedOrigins.includes(origin) ? origin : "",
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: [
        "Content-Type",
        "X-Actor-Id",
        "X-Timestamp",
        "X-Nonce",
        "X-Key-Id",
        "X-Signature",
      ],
      maxAge: 3600,
    }),
  );

  // ─── Public Rate Limit ────────────────────────────────────────
  const rateLimitStore = new TokenBucketStore({
    ...(deps?.rateLimitConfig ?? PUBLIC_RATE_LIMIT_DEFAULT),
    sweepIntervalMs: sweepIntervalMs ?? 0,
  });
  routes.use(
    "*",
    publicRateLimitMiddleware(rateLimitStore, {
      trustProxy: deps?.trustProxy ?? false,
    }),
  );

  // ─── GET /health ──────────────────────────────────────────────
  routes.get("/health", (c) => {
    return c.json({
      data: {
        status: "ok",
        timestamp: new Date().toISOString(),
      },
    });
  });

  // ─── GET /state-bundle ────────────────────────────────────────
  routes.get("/state-bundle", (c) => {
    if (deps?.getBundleFn) {
      const bundle = deps.getBundleFn();
      return c.json({ data: bundle });
    }

    // When no bundle generator is configured, return a minimal placeholder.
    // In production, this would be wired to the actual subsystem snapshots.
    return c.json({
      data: {
        version: 1,
        message: "State bundle endpoint active. Configure getBundleFn for production data.",
        timestamp: new Date().toISOString(),
      },
    });
  });

  // ─── In-Memory Report Store ──────────────────────────────────
  // Bounded FIFO store. Unauthenticated writes must not grow without limit
  // (A-NODE-004).
  const reports: VerifierReport[] = [];
  const maxReports = deps?.maxReports ?? MAX_REPORTS;
  const requireSignedReports =
    deps?.requireSignedReports === true || deps?.verifierKeys !== undefined;
  const verifierKeys = deps?.verifierKeys ?? new Map<string, Ed25519KeyRecord>();
  const replayStore = deps?.replayStore ?? createReplayStore();

  function resolveAuthoritativeBundleHash(): string | undefined {
    if (typeof deps?.authoritativeBundleHash === "string") {
      return deps.authoritativeBundleHash;
    }
    if (typeof deps?.authoritativeBundleHash === "function") {
      return deps.authoritativeBundleHash();
    }
    if (deps?.getBundleFn !== undefined) {
      const bundle = deps.getBundleFn();
      if (
        bundle !== null &&
        typeof bundle === "object" &&
        typeof (bundle as { bundleHash?: unknown }).bundleHash === "string" &&
        ((bundle as { bundleHash: string }).bundleHash).length > 0
      ) {
        return (bundle as { bundleHash: string }).bundleHash;
      }
    }
    return undefined;
  }

  // ─── POST /submit-report ───────────────────────────────────────
  routes.post(
    "/submit-report",
    async (c, next) => {
      if (!requireSignedReports) {
        return next();
      }
      const rawBuf = Buffer.from(await c.req.raw.clone().arrayBuffer());
      const reqPath = new URL(c.req.url).pathname;
      const result = await verifySignedRequest({
        method: c.req.method.toUpperCase(),
        path: reqPath,
        headers: {
          "x-actor-id": c.req.header("X-Actor-Id"),
          "x-timestamp": c.req.header("X-Timestamp"),
          "x-nonce": c.req.header("X-Nonce"),
          "x-key-id": c.req.header("X-Key-Id"),
          "x-signature": c.req.header("X-Signature"),
        },
        rawBody: rawBuf,
        ed25519Keys: verifierKeys,
        replayStore,
        nowMs: deps?.nowFn?.(),
      });

      if (!result.ok) {
        if (result.status === 400) {
          return c.json(
            createErrorEnvelope(
              result.code,
              "Signed verifier report body must be RFC 8785 JCS-canonical JSON",
              "Canonicalize the JSON payload with RFC 8785 (JCS) before computing the Ed25519 signature.",
            ),
            400,
          );
        }
        return c.json(
          createErrorEnvelope(
            "UNAUTHORIZED",
            "Signed verifier report authentication failed",
            "Sign the report submission with a registered Ed25519 verifier key.",
          ),
          401,
        );
      }

      c.set("auth", {
        type: "ed25519",
        identity: result.principal.actorId,
        role: result.principal.role,
        tenantId: result.principal.tenantId,
        keyId: result.principal.kid,
      });
      return next();
    },
    validateBody(SubmitReportSchema),
    (c) => {
      const body = c.get("validatedBody") as VerifierReport;
      const authenticatedVerifierId = requireSignedReports
        ? c.get("auth")?.identity
        : undefined;

      // When Ed25519 verifier auth is enabled, bind body.verifierId strictly to
      // the cryptographically verified signer so one verifier cannot spoof or
      // overwrite another verifier's identity.
      if (
        authenticatedVerifierId !== undefined &&
        body.verifierId !== authenticatedVerifierId
      ) {
        return c.json(
          createErrorEnvelope(
            "VERIFIER_MISMATCH",
            "Report verifierId must match the authenticated Ed25519 signer",
            "Submit reports using the verifierId registered for your signing key.",
          ),
          403,
        );
      }

      // Check for duplicate report ID (idempotency / replay).
      if (reports.some((r) => r.reportId === body.reportId)) {
        return c.json(
          createErrorEnvelope(
            "CONFLICT",
            `Report ${body.reportId} already submitted`,
          ),
          409,
        );
      }

      // Bind bundleHash strictly to the node's authoritative current state bundle
      // when available (prevents round lockout via a forged first submission).
      // Otherwise fall back to the established round bundleHash (A-VERIFY-001).
      const authoritativeBundleHash = resolveAuthoritativeBundleHash();
      if (authoritativeBundleHash !== undefined) {
        if (body.bundleHash !== authoritativeBundleHash) {
          return c.json(
            createErrorEnvelope(
              "CONFLICT",
              "Report bundleHash does not match the node's authoritative current state bundle",
              "Fetch the current state bundle from GET /public/v1/verify/state-bundle and submit a report for its bundleHash.",
            ),
            409,
          );
        }
      } else {
        const established = reports[0]?.bundleHash;
        if (established !== undefined && body.bundleHash !== established) {
          return c.json(
            createErrorEnvelope(
              "CONFLICT",
              "Report bundleHash disagrees with the established bundle for this verification",
              "Submit a report for the current bundle hash, or wait for a new verification round.",
            ),
            409,
          );
        }
      }

      // A-VERIFY-001 / A35: consensus counts DISTINCT verifierIds, and
      // unauthenticated callers must NEVER be able to overwrite another
      // verifier's existing report in place. Only an authenticated verifier
      // whose Ed25519 key matches `body.verifierId` may update its own report.
      const existingIdx = reports.findIndex(
        (r) => r.verifierId === body.verifierId && r.bundleHash === body.bundleHash,
      );
      let replaced = false;
      if (existingIdx >= 0) {
        if (authenticatedVerifierId === body.verifierId) {
          reports[existingIdx] = body;
          replaced = true;
        } else {
          return c.json(
            createErrorEnvelope(
              "CONFLICT",
              `Verifier '${body.verifierId}' has already submitted a report for this bundle`,
              "Unauthenticated overwriting of an existing verifier report is rejected; authenticate with the verifier's Ed25519 key to update.",
            ),
            409,
          );
        }
      } else {
        reports.push(body);
        // FIFO eviction once the cap is exceeded.
        while (reports.length > maxReports) {
          reports.shift();
        }
      }

      return c.json(
        {
          data: {
            reportId: body.reportId,
            accepted: true,
            replaced,
            totalReports: reports.length,
          },
        },
        201,
      );
    },
  );

  // ─── GET /reports ─────────────────────────────────────────────
  routes.get("/reports", (c) => {
    const cursor = c.req.query("cursor");
    const limitStr = c.req.query("limit");
    const limit = limitStr ? Math.min(Number(limitStr), 100) : 20;

    let startIndex = 0;
    if (cursor) {
      const idx = reports.findIndex((r) => r.reportId === cursor);
      if (idx >= 0) startIndex = idx + 1;
    }

    const page = reports.slice(startIndex, startIndex + limit);
    const nextCursor =
      startIndex + limit < reports.length
        ? reports[startIndex + limit - 1]?.reportId
        : undefined;

    return c.json({
      data: page,
      pagination: {
        total: reports.length,
        limit,
        hasMore: startIndex + limit < reports.length,
        ...(nextCursor ? { nextCursor } : {}),
      },
    });
  });

  // ─── GET /consensus ───────────────────────────────────────────
  // Fail-closed on the public endpoint: a single (possibly operator-controlled)
  // verifier must NOT yield an authoritative PASS. Default the quorum to 2 so a
  // lone verifier reports quorumReached=false / verdict=FAIL (V1-003). Callers
  // may raise the threshold but the public floor stays at 2. The
  // `singleVerifierPass` weak-quorum flag is still surfaced in the response.
  const PUBLIC_MIN_VERIFIERS = 2;
  routes.get("/consensus", (c) => {
    const minVerifiers = Math.max(
      deps?.minimumVerifiers ?? PUBLIC_MIN_VERIFIERS,
      PUBLIC_MIN_VERIFIERS,
    );
    // Filter to the authoritative current bundle hash when known, and enforce
    // distinct verifierId deduplication defensively before consensus evaluation.
    const authoritativeHash = resolveAuthoritativeBundleHash();
    const scopedReports =
      authoritativeHash !== undefined
        ? reports.filter((r) => r.bundleHash === authoritativeHash)
        : reports;
    const byVerifier = new Map<string, VerifierReport>();
    for (const rep of scopedReports) {
      byVerifier.set(rep.verifierId, rep);
    }
    const result = aggregateVerifierReports([...byVerifier.values()], minVerifiers);

    return c.json({ data: result });
  });

  return { routes, rateLimitStore };
}
