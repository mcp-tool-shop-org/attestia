// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Attestia Signed Requests — `attestia-request-v1`
 *
 * Asymmetric Ed25519 HTTP request signing (modeled on Cognate's
 * `cognate-request-v1` protocol):
 * - 8-line canonical request envelope signed with Ed25519 (`node:crypto`)
 * - Strict ASCII header & path grammar (rejects dot segments, backslashes,
 *   double encoding, and percent-encoded control/path delimiters)
 * - RFC 8785 JCS canonical JSON body verification
 * - ±300 s timestamp skew window + pluggable 600 s `(actorId, nonce)` replay store
 * - Timing-equalized post-grammar refusals via dummy Ed25519 verification
 * - Signer-to-body actor-field binding for mutating approvals & executions
 */

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  verify,
  type KeyObject,
} from "node:crypto";
import { canonicalize } from "json-canonicalize";
import type { Ed25519KeyRecord, Role } from "../types/auth.js";

/** RFC 8410 DER prefix for a raw 32-byte Ed25519 private seed (PKCS#8). */
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/** RFC 8410 DER prefix for a raw 32-byte Ed25519 public key (SPKI). */
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** Allowed timestamp clock skew window (±300 seconds). */
export const TIMESTAMP_WINDOW_MS = 300_000;

/** SHA-256 hex digest of an empty byte string. */
export const EMPTY_BODY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** Protocol version line for the 8-line canonical request envelope. */
export const REQUEST_SIGNATURE_PROTOCOL = "attestia-request-v1";

/** Fixed dummy Ed25519 public key used to equalize verification work on early post-grammar refusals. */
const DUMMY_VERIFY_PUBLIC_KEY_B64URL = "O2onvM62pC1io6jQKm8Nc2UyFXcd4kOmOsBIoYtZ2ik";

const RAW_PUBLIC_KEY_B64URL_RE = /^[A-Za-z0-9_-]{43}$/;
const SIGNATURE_B64URL_RE = /^[A-Za-z0-9_-]{86}$/;
const KID_HEX_RE = /^[0-9a-f]{64}$/;
const METHOD_RE = /^(GET|POST|PUT|PATCH|DELETE|HEAD)$/;
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const NONCE_RE = /^[A-Za-z0-9_-]{22,64}$/;
const ACTOR_ID_RE = /^[A-Za-z0-9._:@-]{1,128}$/;
const PCT_CONTROL_RE = /%(?:0[0-9a-f]|1[0-9a-f]|7f)/i;
const PCT_FORBIDDEN_PATH_CHAR_RE = /%(?:2e|2f|5c)/i;
const PCT_DOUBLE_ENCODING_RE = /%25[0-9a-f]{2}/i;
const DOT_SEGMENT_RE = /(?:^|\/)\.\.?(?:\/|$)/;

/** Mutating HTTP methods subject to `signedRequests: "enforce"`. */
export const MUTATING_METHODS: ReadonlySet<string> = new Set([
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
]);

/** Body fields that, when present as strings, must match the authenticated Ed25519 signer. */
export const ACTOR_BOUND_BODY_FIELDS = [
  "actorId",
  "approverId",
  "approvedBy",
  "requestedBy",
  "declaredBy",
  "executedBy",
  "attestedBy",
] as const;

export interface CanonicalRequestFields {
  readonly method: string;
  readonly path: string;
  readonly bodySha256: string;
  readonly timestamp: string;
  readonly nonce: string;
  readonly actorId: string;
  readonly keyId: string;
}

export interface Ed25519KeyPairMaterial {
  readonly seedHex: string;
  readonly publicKey: string;
  readonly kid: string;
}

export function isValidPublicKeyBase64Url(value: unknown): value is string {
  if (typeof value !== "string" || !RAW_PUBLIC_KEY_B64URL_RE.test(value)) {
    return false;
  }
  const raw = Buffer.from(value, "base64url");
  return raw.length === 32 && raw.toString("base64url") === value;
}

export function tryDeriveKid(publicKeyBase64Url: unknown): string | null {
  if (!isValidPublicKeyBase64Url(publicKeyBase64Url)) {
    return null;
  }
  const raw = Buffer.from(publicKeyBase64Url, "base64url");
  return createHash("sha256").update(raw).digest("hex");
}

export function deriveKid(publicKeyBase64Url: string): string {
  const kid = tryDeriveKid(publicKeyBase64Url);
  if (kid === null) {
    throw new Error("Invalid raw 32-byte base64url Ed25519 public key.");
  }
  return kid;
}

function createEd25519PrivateKeyFromSeedHex(seedHex: string): KeyObject {
  if (!/^[0-9a-fA-F]{64}$/.test(seedHex)) {
    throw new Error("Ed25519 private seed must be 64 hex characters (32 bytes).");
  }
  const seed = Buffer.from(seedHex, "hex");
  return createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, seed]),
    format: "der",
    type: "pkcs8",
  });
}

function createEd25519PublicKeyFromBase64Url(publicKeyBase64Url: string): KeyObject {
  if (!isValidPublicKeyBase64Url(publicKeyBase64Url)) {
    throw new Error("Invalid raw 32-byte base64url Ed25519 public key.");
  }
  const raw = Buffer.from(publicKeyBase64Url, "base64url");
  return createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, raw]),
    format: "der",
    type: "spki",
  });
}

/**
 * Generate an Ed25519 key pair (or derive it deterministically from a 32-byte hex seed).
 */
export function generateEd25519KeyPair(seedHex?: string): Ed25519KeyPairMaterial {
  const resolvedSeedHex = (seedHex ?? randomBytes(32).toString("hex")).toLowerCase();
  const privKey = createEd25519PrivateKeyFromSeedHex(resolvedSeedHex);
  const pubDer = createPublicKey(privKey).export({ format: "der", type: "spki" }) as Buffer;
  const rawPub = pubDer.subarray(ED25519_SPKI_PREFIX.length);
  const publicKey = rawPub.toString("base64url");
  const kid = createHash("sha256").update(rawPub).digest("hex");
  return { seedHex: resolvedSeedHex, publicKey, kid };
}

export function isValidRequestPath(path: string): boolean {
  if (typeof path !== "string" || path.length === 0 || path.length > 2048) {
    return false;
  }
  if (!path.startsWith("/") || path.includes("?") || path.includes("#")) {
    return false;
  }
  if (
    path.includes("//") ||
    path.includes("..") ||
    path.includes("\\") ||
    DOT_SEGMENT_RE.test(path) ||
    PCT_FORBIDDEN_PATH_CHAR_RE.test(path) ||
    PCT_DOUBLE_ENCODING_RE.test(path) ||
    PCT_CONTROL_RE.test(path)
  ) {
    return false;
  }
  for (let i = 0; i < path.length; i++) {
    const code = path.charCodeAt(i);
    if (code <= 0x20 || code >= 0x7f) {
      return false;
    }
  }
  return true;
}

export function isValidRequestMethod(method: string): boolean {
  return METHOD_RE.test(method);
}

export function isValidTimestampHeader(timestamp: string): boolean {
  if (!TIMESTAMP_RE.test(timestamp)) {
    return false;
  }
  return !Number.isNaN(Date.parse(timestamp));
}

export function isValidNonceHeader(nonce: string): boolean {
  return NONCE_RE.test(nonce);
}

export function isValidActorIdHeader(actorId: string): boolean {
  return ACTOR_ID_RE.test(actorId);
}

export function isValidKeyIdHeader(keyId: string): boolean {
  return KID_HEX_RE.test(keyId);
}

export function isValidSignatureHeader(signature: string): boolean {
  if (!SIGNATURE_B64URL_RE.test(signature)) {
    return false;
  }
  const raw = Buffer.from(signature, "base64url");
  return raw.length === 64 && raw.toString("base64url") === signature;
}

/**
 * Build the 8-line `attestia-request-v1` canonical UTF-8 string (`\n`-joined, no trailing newline).
 */
export function buildCanonicalRequestString(fields: CanonicalRequestFields): string {
  return [
    REQUEST_SIGNATURE_PROTOCOL,
    fields.method,
    fields.path,
    fields.bodySha256,
    fields.timestamp,
    fields.nonce,
    fields.actorId,
    fields.keyId,
  ].join("\n");
}

export function sha256HexBytes(bytes: Uint8Array | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function signCanonicalRequest(canonical: string, seedHex: string): string {
  const privKey = createEd25519PrivateKeyFromSeedHex(seedHex);
  return sign(null, Buffer.from(canonical, "utf8"), privKey).toString("base64url");
}

export function verifyCanonicalRequestSignature(
  canonical: string,
  signatureBase64Url: string,
  publicKeyBase64Url: string,
): boolean {
  if (
    !isValidSignatureHeader(signatureBase64Url) ||
    !isValidPublicKeyBase64Url(publicKeyBase64Url)
  ) {
    return false;
  }
  try {
    const pubKey = createEd25519PublicKeyFromBase64Url(publicKeyBase64Url);
    const sigBytes = Buffer.from(signatureBase64Url, "base64url");
    return verify(null, Buffer.from(canonical, "utf8"), pubKey, sigBytes);
  } catch {
    return false;
  }
}

export function canonicalizeJsonBody(value: unknown): string {
  return canonicalize(value);
}

export function isJcsCanonicalJsonBytes(rawBytes: Buffer, parsed: unknown): boolean {
  try {
    const jcs = canonicalize(parsed);
    return rawBytes.equals(Buffer.from(jcs, "utf8"));
  } catch {
    return false;
  }
}

/**
 * Pluggable replay store for `(actorId, nonce)` pairs.
 *
 * Methods may return synchronously or asynchronously (`Promise`) so deployments
 * can supply a shared store (e.g., Redis or SQLite) when running multiple
 * `@attestia/node` replicas behind a load balancer.
 */
export interface ReplayStore {
  hasSeen(actorId: string, nonce: string, nowMs?: number): boolean | Promise<boolean>;
  recordVerified(
    actorId: string,
    nonce: string,
    timestampMs: number,
    nowMs?: number,
  ): void | Promise<void>;
  /**
   * Optional atomic check-and-record claim for single-node or distributed stores.
   * Returns `true` if `(actorId, nonce)` was freshly claimed, `false` if already seen.
   */
  tryClaim?(
    actorId: string,
    nonce: string,
    timestampMs: number,
    nowMs?: number,
  ): boolean | Promise<boolean>;
  size?(): number;
}

/**
 * Per-store single-flight lock table serializing concurrent replay checks for
 * the same `(actorId, nonce)` across async `hasSeen` / `recordVerified` awaits.
 */
const replayLocks = new WeakMap<ReplayStore, Map<string, Promise<void>>>();

function getReplayLockMap(store: ReplayStore): Map<string, Promise<void>> {
  let map = replayLocks.get(store);
  if (map === undefined) {
    map = new Map<string, Promise<void>>();
    replayLocks.set(store, map);
  }
  return map;
}

/**
 * Synchronously claim a slot in the per-(actorId, nonce) serialization queue
 * before any `await`, eliminating TOCTOU replay races on concurrent identical
 * requests while allowing invalid-signature requests to release without
 * poisoning a concurrent valid request.
 */
function acquireReplayKeySlot(
  store: ReplayStore,
  replayKey: string,
): { readonly waitForTurn: Promise<void>; readonly release: () => void } {
  const lockMap = getReplayLockMap(store);
  const previous = lockMap.get(replayKey) ?? Promise.resolve();
  let releaseFn!: () => void;
  const current = new Promise<void>((resolve) => {
    releaseFn = resolve;
  });
  const tail = previous.then(
    () => current,
    () => current,
  );
  lockMap.set(replayKey, tail);

  let released = false;
  const release = (): void => {
    if (released) return;
    released = true;
    if (lockMap.get(replayKey) === tail) {
      lockMap.delete(replayKey);
    }
    releaseFn();
  };

  return { waitForTurn: previous, release };
}

interface ReplayExpiryEntry {
  readonly key: string;
  readonly expiryMs: number;
}

/**
 * In-memory replay store retaining verified nonces until `max(now, timestamp) + windowMs`
 * (covering the full 600 s validity span when `windowMs = 300_000`).
 */
export function createReplayStore(
  windowMs: number = TIMESTAMP_WINDOW_MS,
): ReplayStore & { size(): number } {
  const entries = new Map<string, number>();
  const expiryHeap: ReplayExpiryEntry[] = [];

  function pushExpiry(item: ReplayExpiryEntry): void {
    expiryHeap.push(item);
    let idx = expiryHeap.length - 1;
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1;
      const parent = expiryHeap[parentIdx]!;
      if (parent.expiryMs <= item.expiryMs) {
        break;
      }
      expiryHeap[idx] = parent;
      idx = parentIdx;
    }
    expiryHeap[idx] = item;
  }

  function popOldestExpiry(): ReplayExpiryEntry {
    const oldest = expiryHeap[0]!;
    const last = expiryHeap.pop()!;
    if (expiryHeap.length > 0) {
      let idx = 0;
      const len = expiryHeap.length;
      while ((idx << 1) + 1 < len) {
        const leftIdx = (idx << 1) + 1;
        const rightIdx = leftIdx + 1;
        const smallerIdx =
          rightIdx < len && expiryHeap[rightIdx]!.expiryMs < expiryHeap[leftIdx]!.expiryMs
            ? rightIdx
            : leftIdx;
        if (last.expiryMs <= expiryHeap[smallerIdx]!.expiryMs) {
          break;
        }
        expiryHeap[idx] = expiryHeap[smallerIdx]!;
        idx = smallerIdx;
      }
      expiryHeap[idx] = last;
    }
    return oldest;
  }

  function prune(nowMs: number): void {
    while (expiryHeap.length > 0 && expiryHeap[0]!.expiryMs < nowMs) {
      const oldest = popOldestExpiry();
      if (entries.get(oldest.key) === oldest.expiryMs) {
        entries.delete(oldest.key);
      }
    }
  }

  return {
    hasSeen(actorId: string, nonce: string, nowMs = Date.now()): boolean {
      const key = `${actorId}\0${nonce}`;
      const expiryMs = entries.get(key);
      return expiryMs !== undefined && expiryMs >= nowMs;
    },
    recordVerified(actorId: string, nonce: string, timestampMs: number, nowMs = Date.now()): void {
      prune(nowMs);
      const key = `${actorId}\0${nonce}`;
      const expiryMs = Math.max(nowMs, timestampMs) + windowMs;
      entries.set(key, expiryMs);
      pushExpiry({ key, expiryMs });
    },
    tryClaim(actorId: string, nonce: string, timestampMs: number, nowMs = Date.now()): boolean {
      prune(nowMs);
      const key = `${actorId}\0${nonce}`;
      const existing = entries.get(key);
      if (existing !== undefined && existing >= nowMs) {
        return false;
      }
      const expiryMs = Math.max(nowMs, timestampMs) + windowMs;
      entries.set(key, expiryMs);
      pushExpiry({ key, expiryMs });
      return true;
    },
    size(): number {
      return entries.size;
    },
  };
}

export interface VerifiedSignedPrincipal {
  readonly actorId: string;
  readonly role: Role;
  readonly tenantId: string;
  readonly kid: string;
}

export type SignedRequestVerifyResult =
  | { readonly ok: true; readonly principal: VerifiedSignedPrincipal }
  | { readonly ok: false; readonly status: 400 | 401; readonly code: string; readonly reason: string };

/**
 * Verify an `attestia-request-v1` Ed25519 signed HTTP request.
 */
export async function verifySignedRequest(params: {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly rawBody: Buffer;
  readonly ed25519Keys: ReadonlyMap<string, Ed25519KeyRecord | readonly Ed25519KeyRecord[]>;
  readonly replayStore: ReplayStore;
  readonly nowMs?: number | undefined;
}): Promise<SignedRequestVerifyResult> {
  const nowMs = params.nowMs ?? Date.now();
  const { method, path, headers, rawBody, ed25519Keys, replayStore } = params;

  if (!isValidRequestMethod(method)) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", reason: "invalid-method" };
  }
  if (!isValidRequestPath(path)) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", reason: "invalid-path" };
  }
  if ((method === "GET" || method === "HEAD") && rawBody.length > 0) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", reason: "get-with-body" };
  }

  const actorId = headers["x-actor-id"];
  const timestamp = headers["x-timestamp"];
  const nonce = headers["x-nonce"];
  const keyId = headers["x-key-id"];
  const signature = headers["x-signature"];

  if (
    typeof actorId !== "string" ||
    !isValidActorIdHeader(actorId) ||
    typeof timestamp !== "string" ||
    !isValidTimestampHeader(timestamp) ||
    typeof nonce !== "string" ||
    !isValidNonceHeader(nonce) ||
    typeof keyId !== "string" ||
    !isValidKeyIdHeader(keyId) ||
    typeof signature !== "string" ||
    !isValidSignatureHeader(signature)
  ) {
    return { ok: false, status: 401, code: "UNAUTHORIZED", reason: "malformed-signature-headers" };
  }

  // Enforce RFC 8785 JCS canonicalization on non-empty JSON bodies
  if (rawBody.length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return { ok: false, status: 400, code: "BODY_NOT_CANONICAL", reason: "invalid-json-body" };
    }
    if (!isJcsCanonicalJsonBytes(rawBody, parsed)) {
      return { ok: false, status: 400, code: "BODY_NOT_CANONICAL", reason: "body-not-jcs-canonical" };
    }
  }

  const bodySha256 = rawBody.length === 0 ? EMPTY_BODY_SHA256 : sha256HexBytes(rawBody);
  const canonical = buildCanonicalRequestString({
    method,
    path,
    bodySha256,
    timestamp,
    nonce,
    actorId,
    keyId,
  });

  const refuseEqualized = async (reason: string, replayChecked = false): Promise<SignedRequestVerifyResult> => {
    if (!replayChecked) {
      await replayStore.hasSeen(actorId, nonce, nowMs);
    }
    verifyCanonicalRequestSignature(canonical, signature, DUMMY_VERIFY_PUBLIC_KEY_B64URL);
    return { ok: false, status: 401, code: "UNAUTHORIZED", reason };
  };

  // Look up active key record for (actorId, keyId)
  const rawEntry = ed25519Keys.get(actorId);
  const candidates: readonly Ed25519KeyRecord[] =
    rawEntry === undefined ? [] : Array.isArray(rawEntry) ? rawEntry : [rawEntry];
  const matched = candidates.find(
    (rec) =>
      rec.actorId === actorId &&
      rec.kid === keyId &&
      rec.revoked !== true &&
      tryDeriveKid(rec.publicKey) === keyId,
  );

  if (!matched) {
    return refuseEqualized("unknown-or-revoked-key");
  }

  const timestampMs = Date.parse(timestamp);
  if (Math.abs(nowMs - timestampMs) > TIMESTAMP_WINDOW_MS) {
    return refuseEqualized("stale-timestamp");
  }

  // Acquire per-(actorId, nonce) single-flight slot synchronously BEFORE any
  // await so concurrent identical signed requests cannot race past hasSeen()
  // before recordVerified() commits.
  const replayKey = `${actorId}\0${nonce}`;
  const slot = acquireReplayKeySlot(replayStore, replayKey);
  try {
    await slot.waitForTurn;

    if (await replayStore.hasSeen(actorId, nonce, nowMs)) {
      return refuseEqualized("replay-detected", true);
    }

    if (!verifyCanonicalRequestSignature(canonical, signature, matched.publicKey)) {
      return { ok: false, status: 401, code: "UNAUTHORIZED", reason: "invalid-signature" };
    }

    if (typeof replayStore.tryClaim === "function") {
      const claimed = await replayStore.tryClaim(actorId, nonce, timestampMs, nowMs);
      if (!claimed) {
        return refuseEqualized("replay-detected", true);
      }
    } else {
      await replayStore.recordVerified(actorId, nonce, timestampMs, nowMs);
    }
  } finally {
    slot.release();
  }

  return {
    ok: true,
    principal: {
      actorId: matched.actorId,
      role: matched.role,
      tenantId: matched.tenantId,
      kid: matched.kid,
    },
  };
}

/**
 * Verify that any explicit actor/approver identity field in a parsed JSON body
 * matches the authenticated Ed25519 signer (`actorId`). Returns the offending
 * field name on mismatch, or `null` when bound.
 */
export function findBodyActorMismatch(parsedBody: unknown, authenticatedActorId: string): string | null {
  if (parsedBody === null || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
    return null;
  }
  const obj = parsedBody as Record<string, unknown>;
  for (const field of ACTOR_BOUND_BODY_FIELDS) {
    const val = obj[field];
    if (typeof val === "string" && val.length > 0 && val !== authenticatedActorId) {
      return field;
    }
  }
  return null;
}

/**
 * Construct signed `attestia-request-v1` headers and JCS-canonical body for HTTP requests.
 */
export function signHttpRequest(params: {
  readonly method: string;
  readonly path: string;
  readonly actorId: string;
  readonly seedHex: string;
  readonly kid?: string;
  readonly body?: unknown;
  readonly timestamp?: string;
  readonly nonce?: string;
  readonly nowMs?: number;
}): {
  readonly rawBody: string;
  readonly headers: Record<string, string>;
  readonly timestamp: string;
  readonly nonce: string;
  readonly kid: string;
  readonly signature: string;
} {
  const method = params.method.toUpperCase();
  const keyMaterial = generateEd25519KeyPair(params.seedHex);
  const kid = params.kid ?? keyMaterial.kid;
  const timestamp = params.timestamp ?? new Date(params.nowMs ?? Date.now()).toISOString();
  const nonce = params.nonce ?? randomBytes(16).toString("base64url");
  const rawBody = params.body !== undefined ? canonicalizeJsonBody(params.body) : "";
  const bodyBytes = Buffer.from(rawBody, "utf8");
  const bodySha256 = bodyBytes.length === 0 ? EMPTY_BODY_SHA256 : sha256HexBytes(bodyBytes);

  const canonical = buildCanonicalRequestString({
    method,
    path: params.path,
    bodySha256,
    timestamp,
    nonce,
    actorId: params.actorId,
    keyId: kid,
  });
  const signature = signCanonicalRequest(canonical, params.seedHex);

  const headers: Record<string, string> = {
    "X-Actor-Id": params.actorId,
    "X-Timestamp": timestamp,
    "X-Nonce": nonce,
    "X-Key-Id": kid,
    "X-Signature": signature,
    ...(rawBody.length > 0 ? { "Content-Type": "application/json" } : {}),
  };

  return { rawBody, headers, timestamp, nonce, kid, signature };
}
