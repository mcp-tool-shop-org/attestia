// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * @attestia/sdk — Ed25519 Signed HTTP Request helpers (`attestia-request-v1`).
 *
 * Mirrors `@attestia/node`'s `attestia-request-v1` canonical request envelope
 * so SDK callers can authenticate mutating treasury, vault, intent, and
 * governance requests with asymmetric caller non-repudiation.
 */

import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  type KeyObject,
} from "node:crypto";
import { canonicalize } from "json-canonicalize";

const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

export const REQUEST_SIGNATURE_PROTOCOL = "attestia-request-v1";
export const EMPTY_BODY_SHA256 =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export interface Ed25519KeyPairMaterial {
  readonly seedHex: string;
  readonly publicKey: string;
  readonly kid: string;
}

export interface SignedRequestHeaders {
  readonly rawBody: string;
  readonly headers: Record<string, string>;
  readonly timestamp: string;
  readonly nonce: string;
  readonly kid: string;
  readonly signature: string;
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

/**
 * Derive the 64-char hex SHA-256 `kid` from a 43-char base64url raw 32-byte Ed25519 public key.
 */
export function deriveKid(publicKeyBase64Url: string): string {
  const raw = Buffer.from(publicKeyBase64Url, "base64url");
  if (raw.length !== 32 || raw.toString("base64url") !== publicKeyBase64Url) {
    throw new Error("Invalid raw 32-byte base64url Ed25519 public key.");
  }
  return createHash("sha256").update(raw).digest("hex");
}

/**
 * Build the 8-line `attestia-request-v1` canonical UTF-8 string (`\n`-joined, no trailing newline).
 */
export function buildCanonicalRequestString(fields: {
  readonly method: string;
  readonly path: string;
  readonly bodySha256: string;
  readonly timestamp: string;
  readonly nonce: string;
  readonly actorId: string;
  readonly keyId: string;
}): string {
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

/**
 * Sign an HTTP request under `attestia-request-v1` with RFC 8785 JCS body canonicalization.
 */
export function signHttpRequest(params: {
  readonly method: string;
  readonly path: string;
  readonly actorId: string;
  readonly seedHex: string;
  readonly kid?: string | undefined;
  readonly body?: unknown;
  readonly timestamp?: string | undefined;
  readonly nonce?: string | undefined;
  readonly nowMs?: number | undefined;
}): SignedRequestHeaders {
  const method = params.method.toUpperCase();
  const pathname = params.path.split(/[?#]/, 1)[0] ?? params.path;
  const keyMaterial = generateEd25519KeyPair(params.seedHex);
  const kid = params.kid ?? keyMaterial.kid;
  const timestamp = params.timestamp ?? new Date(params.nowMs ?? Date.now()).toISOString();
  const nonce = params.nonce ?? randomBytes(16).toString("base64url");
  const rawBody = params.body !== undefined ? canonicalize(params.body) : "";
  const bodyBytes = Buffer.from(rawBody, "utf8");
  const bodySha256 =
    bodyBytes.length === 0
      ? EMPTY_BODY_SHA256
      : createHash("sha256").update(bodyBytes).digest("hex");

  const canonical = buildCanonicalRequestString({
    method,
    path: pathname,
    bodySha256,
    timestamp,
    nonce,
    actorId: params.actorId,
    keyId: kid,
  });
  const privKey = createEd25519PrivateKeyFromSeedHex(params.seedHex);
  const signature = sign(null, Buffer.from(canonical, "utf8"), privKey).toString("base64url");

  return {
    rawBody,
    timestamp,
    nonce,
    kid,
    signature,
    headers: {
      "X-Actor-Id": params.actorId,
      "X-Timestamp": timestamp,
      "X-Nonce": nonce,
      "X-Key-Id": kid,
      "X-Signature": signature,
    },
  };
}
