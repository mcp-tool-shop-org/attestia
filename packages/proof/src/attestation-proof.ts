// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * @attestia/proof — Attestation Proof Packaging.
 *
 * Wraps an attestation with a Merkle inclusion proof into a
 * self-contained, independently verifiable proof package.
 *
 * Design:
 * - Self-contained: third parties verify with ONLY this package
 * - No access to the full event store needed
 * - packageHash covers all fields for tamper evidence
 * - Uses SHA-256 + RFC 8785 canonical JSON (same as rest of Attestia)
 * - All pure functions, no I/O
 */

import { createHash } from "node:crypto";
import { canonicalize } from "json-canonicalize";
import { NOOP_TELEMETRY, type EventMetadata, type Telemetry } from "@attestia/types";
import { MerkleTree } from "./merkle-tree.js";
import type { AttestationProofPackage, MerkleProof } from "./types.js";

// =============================================================================
// Internal Helpers
// =============================================================================

function sha256(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

// =============================================================================
// Canonical Attestation Hashing (single source of truth)
// =============================================================================

/**
 * Compute the canonical hash of an attestation.
 *
 * SHA-256 over RFC 8785 (JCS) canonical JSON. This is the ONE function that
 * defines what an attestation hashes to in Attestia. The Merkle leaf for an
 * attestation, the `attestationHash` field of a proof package, and the value
 * `verifyAttestationProof` recomputes are ALL this function — there is no
 * second implementation to drift against.
 *
 * Callers building a Merkle tree of attestations MUST use this for the leaves
 * so that `packageAttestationProof` can bind the proof to the attestation.
 *
 * @param attestation - Any JSON-serializable attestation value
 * @returns 64-char lowercase SHA-256 hex digest of the canonical JSON
 */
export function hashAttestation(attestation: unknown): string {
  return sha256(canonicalize(attestation));
}

/**
 * Shape of a hash-chained stored event whose store envelope is bound into a
 * Merkle leaf by {@link hashStoredEventLeaf}.
 *
 * Structurally matches `HashedStoredEvent` from `@attestia/event-store`.
 */
export interface StoredEventLeafInput<TPayload = Record<string, unknown>> {
  readonly event: Readonly<{
    readonly type: string;
    readonly metadata: EventMetadata;
    readonly payload: Readonly<TPayload>;
  }>;
  readonly streamId: string;
  readonly version: number;
  readonly globalPosition: number;
  readonly appendedAt: string;
  readonly hash: string;
  readonly previousHash: string;
}

/**
 * Compute the canonical Merkle leaf hash for a hash-chained stored event,
 * binding the store envelope (`globalPosition`, `streamId`, `version`,
 * `appendedAt`, `hash`, `previousHash`) together with the domain event
 * (`type`, `metadata`, `payload`).
 *
 * Unlike hashing `{ type, metadata, payload }` alone with {@link hashAttestation},
 * this function binds the event's position in the log and its hash-chain link
 * into the leaf digest so that reordering, cross-stream replay, or envelope
 * tampering changes the Merkle leaf and invalidates any inclusion proof.
 *
 * @param stored - A hash-chained stored event (`HashedStoredEvent`)
 * @returns 64-char lowercase SHA-256 hex digest of the canonical stored event
 * @throws Error if any required store-envelope field is missing or invalid
 */
export function hashStoredEventLeaf(stored: StoredEventLeafInput): string {
  if (
    stored === null ||
    typeof stored !== "object" ||
    stored.event === null ||
    typeof stored.event !== "object"
  ) {
    throw new Error("hashStoredEventLeaf: stored event must be an object with an event field");
  }
  if (typeof stored.streamId !== "string" || stored.streamId.length === 0) {
    throw new Error("hashStoredEventLeaf: streamId must be a non-empty string");
  }
  if (
    typeof stored.version !== "number" ||
    !Number.isInteger(stored.version) ||
    stored.version < 1
  ) {
    throw new Error("hashStoredEventLeaf: version must be a positive integer");
  }
  if (
    typeof stored.globalPosition !== "number" ||
    !Number.isInteger(stored.globalPosition) ||
    stored.globalPosition < 1
  ) {
    throw new Error("hashStoredEventLeaf: globalPosition must be a positive integer");
  }
  if (typeof stored.appendedAt !== "string" || stored.appendedAt.length === 0) {
    throw new Error("hashStoredEventLeaf: appendedAt must be a non-empty ISO timestamp string");
  }
  if (typeof stored.hash !== "string" || stored.hash.length === 0) {
    throw new Error("hashStoredEventLeaf: hash must be a non-empty string");
  }
  if (typeof stored.previousHash !== "string" || stored.previousHash.length === 0) {
    throw new Error("hashStoredEventLeaf: previousHash must be a non-empty string");
  }

  return sha256(
    canonicalize({
      event: {
        type: stored.event.type,
        metadata: stored.event.metadata,
        payload: stored.event.payload,
      },
      streamId: stored.streamId,
      version: stored.version,
      globalPosition: stored.globalPosition,
      appendedAt: stored.appendedAt,
      hash: stored.hash,
      previousHash: stored.previousHash,
    }),
  );
}

/**
 * Compute the package hash from all fields except packageHash itself.
 * This provides tamper evidence for the entire proof package.
 */
function computePackageHash(
  attestation: unknown,
  attestationHash: string,
  merkleRoot: string,
  inclusionProof: MerkleProof,
  packagedAt: string,
): string {
  const data = {
    version: 1,
    attestation,
    attestationHash,
    merkleRoot,
    inclusionProof,
    packagedAt,
  };
  return sha256(canonicalize(data));
}

// =============================================================================
// Public API
// =============================================================================

/**
 * Stable reason code for why {@link packageAttestationProofResult} could not
 * mint a package. Each names a DISTINCT, operator-actionable precondition the
 * caller violated — previously all three collapsed into a bare `null`
 * (B-RVP-008), making a batch failure undiagnosable.
 */
export type PackageFailureReason =
  /** The Merkle tree is empty — `tree.getRoot()` is null. */
  | "empty-tree"
  /** `attestationIndex` is out of range / unprovable — `tree.getProof()` is null. */
  | "index-out-of-range"
  /** The index exists in the tree but not in the provided `eventHashes`. */
  | "index-not-in-event-hashes";

/**
 * The structured outcome of {@link packageAttestationProofResult}: either the
 * minted package, or a named reason the precondition failed.
 */
export type PackageAttestationResult =
  | { readonly ok: true; readonly package: AttestationProofPackage }
  | {
      readonly ok: false;
      /** Stable, low-cardinality reason code (safe to branch/alert on). */
      readonly reason: PackageFailureReason;
      /** Human-readable detail naming the offending index and lengths. */
      readonly detail: string;
    };

/**
 * Package an attestation with a Merkle inclusion proof, returning a STRUCTURED
 * result instead of a bare null (B-RVP-008).
 *
 * {@link packageAttestationProof} returns `null` for three operationally
 * distinct failures, so a batch job that drops some packages cannot tell
 * whether the tree was empty, the index was wrong, or `eventHashes` was the
 * wrong length. This variant names the precondition that failed — turning a
 * debugging session into a one-line config fix — while the security-critical
 * leaf-binding mismatch (a forgery indicator) is STILL a thrown Error, exactly
 * as before.
 *
 * @param attestation - The attestation data to prove
 * @param eventHashes - All event hashes in the system (ordered)
 * @param tree - Pre-built Merkle tree over eventHashes
 * @param attestationIndex - Index of this attestation's hash in eventHashes
 * @returns `{ ok: true, package }` or `{ ok: false, reason, detail }`
 * @throws Error when the proven leaf is not the attestation's own hash
 *   (leaf-binding / forgery boundary — never a soft failure)
 */
export function packageAttestationProofResult(
  attestation: unknown,
  eventHashes: readonly string[],
  tree: MerkleTree,
  attestationIndex: number,
): PackageAttestationResult {
  const root = tree.getRoot();
  if (root === null) {
    return {
      ok: false,
      reason: "empty-tree",
      detail:
        `cannot package attestation at index ${attestationIndex}: the Merkle tree is empty ` +
        `(no root). Build the tree over a non-empty eventHashes set first ` +
        `(received ${eventHashes.length} event hash(es)).`,
    };
  }

  const inclusionProof = tree.getProof(attestationIndex);
  if (inclusionProof === null) {
    return {
      ok: false,
      reason: "index-out-of-range",
      detail:
        `cannot package attestation: index ${attestationIndex} is out of range for the tree ` +
        `(${eventHashes.length} event hash(es)). Pass an index in [0, ${eventHashes.length - 1}].`,
    };
  }

  // Hash the attestation data using canonical JSON (single source of truth)
  const attestationHash = hashAttestation(attestation);

  // The leaf the proof proves MUST be this attestation's own hash. If the
  // caller points at an index whose stored hash is some OTHER event, the
  // resulting package would prove inclusion of a leaf that is not this
  // attestation — a forgeable shape. Refuse to mint such a package.
  const expectedHash = eventHashes[attestationIndex];
  if (expectedHash === undefined) {
    return {
      ok: false,
      reason: "index-not-in-event-hashes",
      detail:
        `cannot package attestation: index ${attestationIndex} is provable in the tree but ` +
        `absent from eventHashes (length ${eventHashes.length}). The tree and eventHashes ` +
        `are out of sync — rebuild the tree from the same eventHashes you pass here.`,
    };
  }
  if (expectedHash !== attestationHash) {
    // Security boundary, NOT a soft failure: a mismatch here would mint a proof
    // for a leaf that is not this attestation (a forgery shape). Throw loudly.
    throw new Error(
      `packageAttestationProof: eventHashes[${attestationIndex}] does not match the attestation's hash — ` +
        `the proven leaf must be the attestation's own hash`,
    );
  }
  // The inclusion proof's leaf must also be that same hash (the tree was
  // built over eventHashes, so getProof(index).leafHash === eventHashes[index],
  // but assert it explicitly to keep the binding airtight).
  if (inclusionProof.leafHash !== attestationHash) {
    throw new Error(
      "packageAttestationProof: inclusion proof leafHash does not match the attestation hash",
    );
  }

  const packagedAt = new Date().toISOString();

  const packageHash = computePackageHash(
    attestation,
    attestationHash,
    root,
    inclusionProof,
    packagedAt,
  );

  return {
    ok: true,
    package: {
      version: 1,
      attestation,
      attestationHash,
      merkleRoot: root,
      inclusionProof,
      packagedAt,
      packageHash,
    },
  };
}

/**
 * Package an attestation with a Merkle inclusion proof.
 *
 * Creates a self-contained proof package that a third party can
 * independently verify without access to the full event store.
 *
 * Thin boolean-shaped wrapper over {@link packageAttestationProofResult}:
 * returns the package on success and `null` on any soft precondition failure,
 * preserving the original contract. Use {@link packageAttestationProofResult}
 * when you need to know WHICH precondition failed (e.g. batch packaging).
 *
 * @param attestation - The attestation data to prove
 * @param eventHashes - All event hashes in the system (ordered)
 * @param tree - Pre-built Merkle tree over eventHashes
 * @param attestationIndex - Index of this attestation's hash in eventHashes
 * @returns AttestationProofPackage or null if proof generation fails
 * @throws Error on the leaf-binding / forgery boundary (see the Result variant)
 */
export function packageAttestationProof(
  attestation: unknown,
  eventHashes: readonly string[],
  tree: MerkleTree,
  attestationIndex: number,
): AttestationProofPackage | null {
  const result = packageAttestationProofResult(
    attestation,
    eventHashes,
    tree,
    attestationIndex,
  );
  return result.ok ? result.package : null;
}

/**
 * The result of a single named verification check within
 * {@link verifyAttestationProofDetailed}.
 */
export interface AttestationCheck {
  /** Stable check identifier (see {@link verifyAttestationProofDetailed}). */
  readonly name: string;
  /** Whether this individual check passed. */
  readonly passed: boolean;
  /** Human-readable detail — present whether the check passed or failed. */
  readonly detail?: string;
}

/**
 * Options for {@link verifyAttestationProofDetailed} and
 * {@link verifyAttestationProof}.
 */
export interface VerifyAttestationOptions {
  /** Optional telemetry sink (B-RVP-001). Defaults to a silent no-op sink. */
  readonly telemetry?: Telemetry;
  /**
   * Optional trusted Merkle root to anchor verification against.
   * When provided, verification fails closed if `pkg.merkleRoot` (or
   * `pkg.inclusionProof.root`) does not match `expectedRoot`.
   */
  readonly expectedRoot?: string;
}

function isTelemetrySink(value: unknown): value is Telemetry {
  return (
    typeof value === "object" &&
    value !== null &&
    "record" in value &&
    typeof (value as Telemetry).record === "function"
  );
}

function resolveVerifyArgs(
  telemetryOrOptions?: Telemetry | VerifyAttestationOptions | string,
  expectedRoot?: string,
): { telemetry: Telemetry; expectedRoot: string | undefined } {
  if (typeof telemetryOrOptions === "string") {
    return {
      telemetry: NOOP_TELEMETRY,
      expectedRoot: expectedRoot ?? telemetryOrOptions,
    };
  }
  if (telemetryOrOptions === undefined) {
    return { telemetry: NOOP_TELEMETRY, expectedRoot };
  }
  if (isTelemetrySink(telemetryOrOptions)) {
    return { telemetry: telemetryOrOptions, expectedRoot };
  }
  return {
    telemetry: telemetryOrOptions.telemetry ?? NOOP_TELEMETRY,
    expectedRoot: expectedRoot ?? telemetryOrOptions.expectedRoot,
  };
}

/**
 * The detailed outcome of verifying an attestation proof package: the overall
 * verdict plus the per-check breakdown.
 */
export interface AttestationVerificationResult {
  /** True iff every check passed. */
  readonly valid: boolean;
  /** Each check in evaluation order (5 core checks, plus `trusted-root` when `expectedRoot` is supplied). */
  readonly checks: readonly AttestationCheck[];
}

/**
 * Verify an attestation proof package, returning a per-check breakdown.
 *
 * `verifyAttestationProof` collapses verification to a single boolean, which
 * hides WHICH guarantee a bad package violated — unhelpful when this is the
 * most security-critical call in the stack. This variant runs the SAME five
 * checks (plus an optional 6th `trusted-root` check when `expectedRoot` is
 * supplied) and reports each one, so an external auditor can see exactly where
 * a package broke:
 *
 *  1. `attestation-hash-recompute` — `attestationHash` equals the recomputed
 *     canonical hash of `attestation`.
 *  2. `leaf-binding` — the proven leaf IS this attestation
 *     (`attestationHash === inclusionProof.leafHash`). Without this, a genuine
 *     inclusion proof for a real event can be stapled onto a different forged
 *     attestation and still verify.
 *  3. `merkle-inclusion` — the Merkle inclusion proof folds to its root.
 *  4. `root-consistency` — `merkleRoot` equals `inclusionProof.root`.
 *  5. `package-hash-recompute` — `packageHash` equals the recomputed
 *     tamper-evidence hash over all fields.
 *  6. `trusted-root` (when `expectedRoot` is provided) — `merkleRoot` and
 *     `inclusionProof.root` match the caller-supplied trusted root. Fails
 *     closed when `expectedRoot` is provided and mismatches.
 *
 * All checks are ALWAYS evaluated (no short-circuit), so a failing
 * package reports every check that failed, not just the first.
 *
 * @param pkg - The proof package to verify
 * @param telemetryOrOptions - Optional telemetry sink (B-RVP-001), options
 *   object `{ telemetry?, expectedRoot? }`, or trusted `expectedRoot` string.
 * @param expectedRoot - Optional trusted Merkle root (takes precedence if
 *   provided alongside a telemetry sink).
 * @returns `{ valid, checks }` — `valid` is true iff all checks pass
 */
export function verifyAttestationProofDetailed(
  pkg: AttestationProofPackage,
  telemetryOrOptions: Telemetry | VerifyAttestationOptions | string = NOOP_TELEMETRY,
  expectedRoot?: string,
): AttestationVerificationResult {
  const { telemetry, expectedRoot: trustedRoot } = resolveVerifyArgs(
    telemetryOrOptions,
    expectedRoot,
  );
  const checks: AttestationCheck[] = [];

  // Check 1: Recompute attestation hash.
  const recomputedAttestationHash = hashAttestation(pkg.attestation);
  const hashRecomputed = recomputedAttestationHash === pkg.attestationHash;
  checks.push({
    name: "attestation-hash-recompute",
    passed: hashRecomputed,
    detail: hashRecomputed
      ? "attestationHash matches the recomputed canonical hash of the attestation"
      : `attestationHash mismatch: package claims ${pkg.attestationHash}, recomputed ${recomputedAttestationHash}`,
  });

  // Check 2: Bind the attestation to the proven leaf. The inclusion proof
  // proves that `inclusionProof.leafHash` is in the tree; we must confirm that
  // leaf is THIS attestation's hash, otherwise the proof is for some other
  // event and the attestation is forged.
  const leafBound = pkg.attestationHash === pkg.inclusionProof.leafHash;
  checks.push({
    name: "leaf-binding",
    passed: leafBound,
    detail: leafBound
      ? "the proven Merkle leaf is this attestation's hash"
      : `proven leaf is NOT this attestation: attestationHash ${pkg.attestationHash} != inclusionProof.leafHash ${pkg.inclusionProof.leafHash} (forgery indicator)`,
  });

  // Check 3: Verify the Merkle inclusion proof folds to its root. Guarded so a
  // malformed proof (e.g. non-hex sibling) is reported as a failed check rather
  // than throwing out of the verifier.
  let merkleValid = false;
  let merkleDetail: string;
  try {
    merkleValid = MerkleTree.verifyProof(pkg.inclusionProof);
    merkleDetail = merkleValid
      ? "Merkle inclusion proof folds to its stated root"
      : "Merkle inclusion proof does not fold to its stated root";
  } catch (err) {
    merkleValid = false;
    merkleDetail = `Merkle inclusion proof is malformed: ${err instanceof Error ? err.message : String(err)}`;
  }
  checks.push({
    name: "merkle-inclusion",
    passed: merkleValid,
    detail: merkleDetail,
  });

  // Check 4: merkleRoot consistency.
  const rootConsistent = pkg.merkleRoot === pkg.inclusionProof.root;
  checks.push({
    name: "root-consistency",
    passed: rootConsistent,
    detail: rootConsistent
      ? "package merkleRoot matches the inclusion proof's root"
      : `merkleRoot mismatch: package ${pkg.merkleRoot} != inclusionProof.root ${pkg.inclusionProof.root}`,
  });

  // Check 5: Recompute package hash (tamper evidence over all fields).
  const recomputedPackageHash = computePackageHash(
    pkg.attestation,
    pkg.attestationHash,
    pkg.merkleRoot,
    pkg.inclusionProof,
    pkg.packagedAt,
  );
  const packageHashValid = recomputedPackageHash === pkg.packageHash;
  checks.push({
    name: "package-hash-recompute",
    passed: packageHashValid,
    detail: packageHashValid
      ? "packageHash matches the recomputed tamper-evidence hash"
      : `packageHash mismatch: package claims ${pkg.packageHash}, recomputed ${recomputedPackageHash}`,
  });

  // Check 6 (optional): Trusted root anchoring. When the caller provides an
  // authoritative expectedRoot, fail closed if the package's merkleRoot (or
  // inclusionProof.root) does not match it.
  if (trustedRoot !== undefined) {
    const trustedRootMatches =
      trustedRoot.length > 0 &&
      pkg.merkleRoot === trustedRoot &&
      pkg.inclusionProof.root === trustedRoot;
    checks.push({
      name: "trusted-root",
      passed: trustedRootMatches,
      detail: trustedRootMatches
        ? "package merkleRoot matches the trusted expectedRoot"
        : `trusted root mismatch: package merkleRoot ${pkg.merkleRoot} (proof root ${pkg.inclusionProof.root}) != expectedRoot ${trustedRoot}`,
    });
  }

  const valid = checks.every((c) => c.passed);
  // The first failed check is the most useful low-cardinality label — the check
  // names are a small fixed set. "none" when valid.
  const firstFailedCheck = checks.find((c) => !c.passed)?.name ?? "none";

  // Observability (B-RVP-001): one structured event per verification. A forged
  // or failed proof is the exact moment financial-truth infra must alert.
  // Defensively guarded so a throwing sink can never alter or abort the result.
  try {
    telemetry.record({
      package: "@attestia/proof",
      op: "proof.verify",
      level: valid ? "info" : "warn",
      outcome: valid ? "ok" : "failed",
      attributes: { valid, firstFailedCheck },
      message: valid
        ? `attestation proof package verified: all ${checks.length} checks passed`
        : `attestation proof package FAILED at check "${firstFailedCheck}" ` +
          `(${checks.filter((c) => !c.passed).length}/${checks.length} checks failed) — possible forgery or tampering`,
    });
  } catch {
    /* a sink must not break verification — see NOOP_TELEMETRY contract */
  }

  return {
    valid,
    checks,
  };
}

/**
 * Verify an attestation proof package.
 *
 * Thin boolean wrapper over {@link verifyAttestationProofDetailed} — returns
 * `true` iff all checks pass. Use {@link verifyAttestationProofDetailed}
 * when you need to know WHICH check failed.
 *
 * @param pkg - The proof package to verify
 * @param telemetryOrOptions - Optional telemetry sink, options object, or
 *   trusted `expectedRoot` string, forwarded to
 *   {@link verifyAttestationProofDetailed}.
 * @param expectedRoot - Optional trusted Merkle root.
 * @returns true if all checks pass
 */
export function verifyAttestationProof(
  pkg: AttestationProofPackage,
  telemetryOrOptions: Telemetry | VerifyAttestationOptions | string = NOOP_TELEMETRY,
  expectedRoot?: string,
): boolean {
  return verifyAttestationProofDetailed(pkg, telemetryOrOptions, expectedRoot).valid;
}
