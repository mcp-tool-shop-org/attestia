# RFC-009: External Verification Protocol

**Status:** Draft
**Authors:** Attestia Team
**Created:** 2026-02-11
**Phase:** 12 — Institutionalization & Ecosystem Activation

## 1. Abstract

This RFC defines the protocol for external, independent verification of Attestia's operational integrity. It specifies the state bundle format, verifier node behavior, multi-verifier consensus, Merkle inclusion proofs, and the public API surface that enables third parties to verify Attestia's state without trusting the operator.

## 2. Motivation

Trust in a financial control system cannot rest solely on the operator's claims. External verifiers must be able to independently download the system's state, replay it, and confirm that the reported GlobalStateHash matches. This RFC establishes the mechanisms for trustless verification.

## 3. State Bundle Format

### 3.1 ExportableStateBundle

The state bundle is the portable verification artifact. It contains all information needed for independent verification:

```typescript
interface ExportableStateBundle {
  readonly version: 1;
  readonly ledgerSnapshot: LedgerSnapshot;
  readonly registrumSnapshot: RegistrarSnapshotV1;
  readonly globalStateHash: GlobalStateHash;
  readonly eventHashes: readonly string[];
  readonly chainHashes?: Record<string, string>;
  readonly exportedAt: string;
  readonly bundleHash: string;
}
```

Where `GlobalStateHash` is `{ hash: string; computedAt: string; subsystems: { ledger: string; registrum: string; chains?: Record<string, string> } }`. `chainHashes` is optional and omitted when empty or absent.

### 3.2 Bundle Hash Computation

The `bundleHash` is computed over the global hash digest, the ordered `eventHashes`, and (when present and non-empty) `chainHashes`. `exportedAt` is wall-clock metadata and MUST NOT be included in `bundleHash`:

```
// When chainHashes is absent or empty:
bundleHash = SHA-256(canonicalize({
  globalHash: globalStateHash.hash,
  eventHashes
}))

// When chainHashes is present and non-empty:
bundleHash = SHA-256(canonicalize({
  globalHash: globalStateHash.hash,
  eventHashes,
  chainHashes
}))
```

Where `canonicalize` uses RFC 8785 (JSON Canonicalization Scheme) and `SHA-256` outputs a 64-character lowercase hex digest.

### 3.3 Integrity Verification

`verifyBundleIntegrity(bundle)` returns a `BundleVerificationResult` (`{ verdict, bundleHashValid, globalHashValid, discrepancies, verifiedAt }`) and checks:

1. Recompute `bundleHash` from `bundle.globalStateHash.hash`, `bundle.eventHashes`, and optional `bundle.chainHashes` — must match `bundle.bundleHash`.
2. Recompute `globalStateHash` from `bundle.ledgerSnapshot`, `bundle.registrumSnapshot`, and optional `bundle.chainHashes` — must match `bundle.globalStateHash.hash`.
3. Verify subsystem hashes (`bundle.globalStateHash.subsystems.ledger` and `bundle.globalStateHash.subsystems.registrum`) match the recomputed subsystem hashes.

Any discrepancy causes verification to return `verdict: "FAIL"`. (`chainHashes` is optional in `verifyBundleIntegrity`; requiring chain hashes is enforced by `runVerification()` in strict mode.)

## 4. Verifier Node Protocol

### 4.1 Verification Process

A verifier node performs these steps:

1. **Download** the state bundle from `/public/v1/verify/state-bundle`
2. **Verify bundle integrity** — recompute all hashes
3. **Replay from snapshots** — reconstruct state from ledger and registrum snapshots
4. **Compare hashes** — each subsystem's replayed hash must match the bundle
5. **Produce report** — `VerifierReport` with verdict, per-subsystem checks, and discrepancies

### 4.2 VerifierReport

```typescript
interface VerifierReport {
  readonly reportId: string;
  readonly verifierId: string;
  readonly verdict: "PASS" | "FAIL";
  readonly subsystemChecks: readonly SubsystemCheck[];
  readonly discrepancies: readonly string[];
  readonly bundleHash: string;
  readonly verifiedAt: string;
}

interface SubsystemCheck {
  readonly subsystem: string;
  readonly expected: string;
  readonly actual: string;
  readonly matches: boolean;
}
```

### 4.3 Strict Mode

In strict mode (`strictMode: true`), verification fails if:
- `bundle.globalStateHash.subsystems.chains` is missing or empty
- Any bundle integrity, replay, subsystem, or global hash check produces a discrepancy

In non-strict mode, chain hashes are optional; when present, each `chain:<chainId>` entry is recorded in `subsystemChecks`.

## 5. Multi-Verifier Consensus

### 5.1 Consensus Algorithm

Given a set of verifier reports and a `minimumVerifiers` threshold (`aggregateVerifierReports(reports, minimumVerifiers = 1)`):

1. **Sybil resistance (distinct verifiers)** — Reports are collapsed to one vote per distinct `verifierId`. If the same `verifierId` submits conflicting verdicts or reports referencing different `bundleHash` values, that verifier's vote resolves to `FAIL` (reject-on-conflict).
2. **Minimum threshold (quorum)** — `quorumReached` is `true` iff the number of distinct verifiers is `>= minimumVerifiers`. The public HTTP endpoint `GET /public/v1/verify/consensus` enforces a fail-closed floor of `minimumVerifiers >= 2`.
3. **Bundle agreement** — `bundleAgreement` is `true` iff all counted distinct verifiers attested to the same `bundleHash`. Disagreement forces consensus to `FAIL`.
4. **Majority rule** — Consensus is `PASS` iff `quorumReached && bundleAgreement && passCount > totalVerifiers / 2` (an exact 50/50 tie is `FAIL`).
5. **Weak-quorum flagging** — If a `PASS` is reached with `minimumVerifiers <= 1`, `singleVerifierPass` is `true` so fail-closed callers can refuse a lone-verifier approval.
6. **Dissenter tracking** — Distinct `verifierId` values whose vote disagrees with the consensus verdict are listed in `dissenters`.

### 5.2 ConsensusResult

```typescript
interface ConsensusResult {
  readonly verdict: "PASS" | "FAIL";
  readonly totalVerifiers: number;
  readonly passCount: number;
  readonly failCount: number;
  readonly agreementRatio: number;      // 0..1
  readonly quorumReached: boolean;
  readonly singleVerifierPass: boolean;
  readonly bundleAgreement: boolean;
  readonly dissenters: readonly string[];
  readonly reason: string;
  readonly consensusAt: string;
}
```

### 5.3 Quorum Not Reached

If fewer than `minimumVerifiers` distinct verifiers have reported (or zero reports exist), `quorumReached` is `false`, `verdict` is `"FAIL"`, and `reason` states the deficit.

## 6. Merkle Inclusion Proofs

### 6.1 Merkle Tree Construction

Leaves are caller-provided 64-character lowercase SHA-256 hex digests (32 raw bytes each). Tree construction follows RFC 6962 domain separation and odd-node promotion:

- **Leaf digest (domain-separated):** `leaf = SHA-256(0x00 || leafBytes)` (33-byte input)
- **Internal node digest (domain-separated):** `parent = SHA-256(0x01 || leftBytes || rightBytes)` (65-byte input, 32 raw bytes per child)
- **Odd node count at any level:** the last unpaired node is **promoted** unchanged to the next level (never hashed with itself, preventing CVE-2012-2459 odd-leaf duplication collisions)
- **Single leaf:** root is `SHA-256(0x00 || leafBytes)` (tagged, never the raw leaf)
- **Empty tree:** `null` root

For attestation trees, each leaf is `hashAttestation(attestation) = SHA-256(canonicalize(attestation))`. For hash-chained stored event logs, each leaf is `hashStoredEventLeaf(stored) = SHA-256(canonicalize({ event: { type, metadata, payload }, streamId, version, globalPosition, appendedAt, hash, previousHash }))`.

### 6.2 Inclusion Proof

A Merkle inclusion proof demonstrates that a specific untagged leaf hash is part of the tree:

```typescript
interface MerkleProofStep {
  readonly hash: string;
  readonly direction: "left" | "right";
}

interface MerkleProof {
  readonly leafHash: string;
  readonly leafIndex: number;
  readonly siblings: readonly MerkleProofStep[];
  readonly root: string;
}
```

Verification (`MerkleTree.verifyProof(proof)`):
1. Validate that `leafHash`, `root`, and every `siblings[i].hash` are 64-character lowercase hex SHA-256 digests.
2. Compute `currentHash = SHA-256(0x00 || hexToBytes(proof.leafHash))`.
3. For each `{ hash, direction }` in `proof.siblings`:
   - If `direction === "left"`: `currentHash = SHA-256(0x01 || hexToBytes(hash) || hexToBytes(currentHash))`
   - If `direction === "right"`: `currentHash = SHA-256(0x01 || hexToBytes(currentHash) || hexToBytes(hash))`
4. The proof is valid iff `currentHash === proof.root`. (Levels where a node was promoted emit no sibling step.)

### 6.3 Attestation Proof Package

A self-contained proof that a specific attestation was included in the Merkle tree:

```typescript
interface AttestationProofPackage {
  readonly version: 1;
  readonly attestation: unknown;
  readonly attestationHash: string;
  readonly merkleRoot: string;
  readonly inclusionProof: MerkleProof;
  readonly packagedAt: string;
  readonly packageHash: string;
}
```

Where:
- `attestationHash = SHA-256(canonicalize(attestation))`
- `packageHash = SHA-256(canonicalize({ version: 1, attestation, attestationHash, merkleRoot, inclusionProof, packagedAt }))`

A third party verifies this package offline (`verifyAttestationProof` / `verifyAttestationProofDetailed`) across 5 checks:
1. `attestation-hash-recompute`: `SHA-256(canonicalize(attestation)) === attestationHash`
2. `leaf-binding`: `attestationHash === inclusionProof.leafHash`
3. `merkle-inclusion`: `MerkleTree.verifyProof(inclusionProof) === true`
4. `root-consistency`: `merkleRoot === inclusionProof.root`
5. `package-hash-recompute`: recomputed `packageHash === pkg.packageHash`

## 7. Event Types

Three domain events in `@attestia/event-store` (`ATTESTIA_EVENTS`) support external verification:

| Event Type | Payload | Trigger |
|------------|---------|---------|
| `verification.external.requested` | `{ bundleHash, requestedBy, requestedAt }` | State bundle requested |
| `verification.external.completed` | `{ reportId, verifierId, bundleHash, verdict, discrepancyCount, completedAt }` | Verifier report completed |
| `verification.consensus.reached` | `{ bundleHash, verdict, totalVerifiers, agreementRatio, consensusAt }` | Multi-verifier consensus computed |

## 8. Public API

All public endpoints require no authentication and are rate-limited per IP (on `/public/v1/verify/*`).

| Method | Path | Description |
|--------|------|-------------|
| GET | `/public/v1/verify/state-bundle` | Download current `ExportableStateBundle` |
| GET | `/public/v1/verify/health` | Health status + timestamp (`{ data: { status: "ok", timestamp } }`) |
| POST | `/public/v1/verify/submit-report` | Submit a `VerifierReport` |
| GET | `/public/v1/verify/consensus` | Current consensus status (public floor `minimumVerifiers >= 2`) |
| GET | `/public/v1/verify/reports` | List submitted reports (paginated) |
| POST | `/public/v1/proofs/verify` | Verify an `AttestationProofPackage` |
| GET | `/public/v1/compliance/summary` | Public compliance summaries across frameworks |
| GET | `/public/v1/openapi.json` | OpenAPI 3.1 schema for public verification endpoints |

### 8.1 Rate Limiting

Public verification endpoints (`/public/v1/verify/*`) use IP-based token bucket rate limiting (`PUBLIC_RATE_LIMIT_DEFAULT`):
- 10 requests per minute, burst of 5 per IP (`trustProxy: false` by default — uses socket remote address rather than spoofable `X-Forwarded-For`)
- `X-RateLimit-Remaining` header on responses; `429 Too Many Requests` with `Retry-After` header on exhaustion

### 8.2 CORS

Public verification endpoints (`/public/v1/verify/*`) are **fail-closed for cross-origin access by default**:
- `corsOrigins` defaults to `[]` (all cross-origin requests denied; `Access-Control-Allow-Origin` is empty)
- Operators enabling browser-based verifiers MUST configure an explicit origin allowlist via `corsOrigins` (`["*"]` is supported only by explicit opt-in and is not recommended for production)
- `Access-Control-Allow-Methods: GET, POST, OPTIONS`
- `Access-Control-Allow-Headers: Content-Type`
- `Access-Control-Max-Age: 3600`

## 9. Security Considerations

### 9.1 Verifier Collusion

Multiple verifiers may collude to produce false PASS verdicts. Mitigations:
- Require minimum verifier count from diverse parties
- Track verifier identity and history
- Cross-reference with on-chain attestations (XRPL witness records)

### 9.2 State Bundle Manipulation

The operator could serve a manipulated bundle. Mitigations:
- Bundle hash is deterministic — any change produces a different hash
- Cross-reference with previously published hashes (on-chain anchoring)
- Verifiers can compare bundles from different time periods

### 9.3 Proof Forgery

Merkle proofs are cryptographically bound to the tree root. Forging a proof requires:
- Finding a SHA-256 collision (computationally infeasible)
- Controlling the Merkle root (requires controlling the event store)

### 9.4 Replay Attacks

Old verifier reports cannot be replayed because:
- Reports include `bundleHash` which changes with every state update
- Reports include `verifiedAt` timestamp
- Consensus computation considers only reports for the current bundle

## 10. Implementation

| Component | Location |
|-----------|----------|
| State bundle | `packages/verify/src/state-bundle.ts` |
| Verifier node | `packages/verify/src/verifier-node.ts` |
| Consensus | `packages/verify/src/verification-consensus.ts` |
| Merkle tree | `packages/proof/src/merkle-tree.ts` |
| Attestation proofs | `packages/proof/src/attestation-proof.ts` |
| Public API | `packages/node/src/routes/public-verify.ts` |
| Proof API | `packages/node/src/routes/proofs.ts` |
| OpenAPI schema | `packages/node/src/routes/public-openapi.ts` |

## 11. References

- RFC-001: Deterministic Event Model
- RFC-004: Global State Hash
- RFC-005: Witness Protocol
- RFC-007: Multi-Signature Witness Protocol
- [RFC 8785: JSON Canonicalization Scheme](https://www.rfc-editor.org/rfc/rfc8785)
- [RFC 6962: Certificate Transparency (Merkle Hash Tree domain separation and odd-node promotion)](https://www.rfc-editor.org/rfc/rfc6962)
