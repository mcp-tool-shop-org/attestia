// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Middleware barrel — re-exports all middleware.
 */

export { handleError } from "./error-handler.js";
export { requestIdMiddleware, REQUEST_ID_HEADER } from "./request-id.js";
export { loggerMiddleware } from "./logger.js";
export type { RequestLogEntry } from "./logger.js";
export { validateBody } from "./validate.js";
export {
  idempotencyMiddleware,
  InMemoryIdempotencyStore,
  IDEMPOTENCY_HEADER,
} from "./idempotency.js";
export type { IdempotencyStore, CachedResponse } from "./idempotency.js";
export { computeETag, checkIfMatch, setETag } from "./etag.js";
export {
  authMiddleware,
  requirePermission,
  verifyJwt,
  signJwt,
  deriveApiKeyIdentity,
  resolveApiKeyIdentity,
} from "./auth.js";
export type { AuthConfig } from "./auth.js";
export {
  REQUEST_SIGNATURE_PROTOCOL,
  TIMESTAMP_WINDOW_MS,
  EMPTY_BODY_SHA256,
  MUTATING_METHODS,
  ACTOR_BOUND_BODY_FIELDS,
  generateEd25519KeyPair,
  deriveKid,
  tryDeriveKid,
  isValidPublicKeyBase64Url,
  buildCanonicalRequestString,
  signCanonicalRequest,
  verifyCanonicalRequestSignature,
  canonicalizeJsonBody,
  isJcsCanonicalJsonBytes,
  createReplayStore,
  verifySignedRequest,
  findBodyActorMismatch,
  signHttpRequest,
} from "./signature.js";
export type {
  CanonicalRequestFields,
  Ed25519KeyPairMaterial,
  ReplayStore,
  VerifiedSignedPrincipal,
  SignedRequestVerifyResult,
} from "./signature.js";
export { tenantMiddleware } from "./tenant.js";
export {
  rateLimitMiddleware,
  TokenBucketStore,
} from "./rate-limit.js";
export type { RateLimitConfig } from "./rate-limit.js";
export { metricsMiddleware, MetricsCollector } from "./metrics.js";
