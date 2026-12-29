<p align="center"><img src="https://raw.githubusercontent.com/mcp-tool-shop-org/Attestia/main/assets/logo.png" alt="Attestia" width="200"></p>

# @attestia/proof

> Part of [Attestia](https://github.com/mcp-tool-shop-org/Attestia) — proves an event, a transaction, or a state transition happened. The domain it ships is financial truth.

**Binary SHA-256 Merkle trees, inclusion proofs, and self-contained attestation proof packages.**

[![npm version](https://img.shields.io/npm/v/@attestia/proof)](https://www.npmjs.com/package/@attestia/proof)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

---

## At a Glance

- **Binary Merkle tree** built from pre-hashed SHA-256 leaves with RFC 6962 domain separation (`0x00` leaf tag, `0x01` internal-node tag) and odd-node promotion (prevents CVE-2012-2459)
- Generate **inclusion proofs** for any leaf
- **Static proof verification** without access to the original tree
- Canonical hashing helpers: `hashAttestation()` for attestations and `hashStoredEventLeaf()` for hash-chained event store envelopes
- Self-contained **attestation proof packages** verifiable offline across 5 checks (including leaf-to-attestation binding)
- Tamper-evident `packageHash` covers all fields using RFC 8785 canonical JSON
- Immutable tree: build once, query many times
- Deterministic: same leaves always produce the same root
- 99 tests

## Installation

```bash
npm install @attestia/proof
```

## Usage

### Build a Merkle Tree and Generate Proofs

```typescript
import { MerkleTree } from "@attestia/proof";
import { createHash } from "node:crypto";

// Hash your data into SHA-256 leaf values
const leaves = ["event-1", "event-2", "event-3"].map((data) =>
  createHash("sha256").update(data).digest("hex"),
);

// Build the tree
const tree = MerkleTree.build(leaves);
console.log(tree.getRoot());       // root hash (hex string)
console.log(tree.getLeafCount());  // 3

// Generate an inclusion proof for leaf at index 0
const proof = tree.getProof(0);
// proof.leafHash, proof.siblings, proof.root
```

### Verify an Inclusion Proof

```typescript
import { MerkleTree } from "@attestia/proof";

// Verification is static -- no tree needed
const isValid = MerkleTree.verifyProof(proof);
console.log(isValid); // true
```

### Package an Attestation Proof

```typescript
import { MerkleTree, packageAttestationProof, verifyAttestationProof } from "@attestia/proof";

// Build tree from all event hashes in the system
const tree = MerkleTree.build(eventHashes);

// Package a specific attestation with its inclusion proof
const pkg = packageAttestationProof(
  attestationData,  // the attestation object
  eventHashes,      // all event hashes (ordered)
  tree,             // pre-built Merkle tree
  attestationIndex, // index of this attestation's hash
);

// The package is self-contained and portable
console.log(pkg.version);        // 1
console.log(pkg.merkleRoot);     // root hash
console.log(pkg.packageHash);    // tamper-evident hash of the entire package
```

### Verify an Attestation Proof Package

```typescript
import { verifyAttestationProof, verifyAttestationProofDetailed } from "@attestia/proof";

// Third parties verify with ONLY the package -- no event store needed
const isValid = verifyAttestationProof(pkg);
// Detailed per-check breakdown across all 5 checks:
// attestation-hash-recompute, leaf-binding, merkle-inclusion, root-consistency, package-hash-recompute
const detailed = verifyAttestationProofDetailed(pkg);
```

## API

| Export | Description |
|---|---|
| `MerkleTree` | Immutable RFC 6962 binary Merkle tree with `build()`, `getRoot()`, `getLeafCount()`, `getProof()`, `verifyProof()` |
| `hashAttestation()` | Canonical SHA-256 hash of an attestation (RFC 8785 JCS) |
| `hashStoredEventLeaf()` | Canonical SHA-256 Merkle leaf binding a hash-chained `HashedStoredEvent` envelope |
| `packageAttestationProof()` | Wrap an attestation + Merkle proof into a portable proof package (or `null` on soft precondition failure) |
| `packageAttestationProofResult()` | Structured result variant returning `{ ok: true, package }` or `{ ok: false, reason, detail }` |
| `verifyAttestationProof()` | Verify a self-contained proof package (5-step check, boolean result) |
| `verifyAttestationProofDetailed()` | Verify a proof package with per-check results across all 5 checks |

### Types

| Type | Description |
|---|---|
| `SiblingDirection` | `"left" \| "right"` sibling position in a Merkle proof path |
| `MerkleProof` | Inclusion proof: `leafHash` (untagged), `leafIndex`, `siblings`, `root` |
| `MerkleProofStep` | Single sibling step: `hash` + `direction` (`"left"` or `"right"`) |
| `MerkleNode` | Internal tree node: `hash`, optional `left`/`right` children |
| `AttestationProofPackage` | Self-contained proof: `version: 1`, `attestation`, `attestationHash`, `merkleRoot`, `inclusionProof`, `packagedAt`, `packageHash` |
| `StoredEventLeafInput` | Structural input shape for `hashStoredEventLeaf()` (matches `HashedStoredEvent`) |
| `AttestationCheck`, `AttestationVerificationResult` | Per-check and aggregate results from `verifyAttestationProofDetailed()` |
| `PackageFailureReason`, `PackageAttestationResult` | Structured outcome types for `packageAttestationProofResult()` |

## How It Works

1. **Build**: Caller-supplied 32-byte (64-char lowercase hex) SHA-256 leaves are domain-separated per RFC 6962: each leaf digest is `SHA-256(0x00 || leafBytes)` and each internal node is `SHA-256(0x01 || leftBytes || rightBytes)`. Unpaired odd nodes at any level are **promoted** unchanged to the next level (never hashed with themselves, defeating CVE-2012-2459). A single-leaf tree has root `SHA-256(0x00 || leafBytes)`; an empty tree has a `null` root.
2. **Prove**: Walk bottom-up from a leaf to the root, collecting sibling hashes and directions (`"left"` / `"right"`), emitting no sibling step at levels where the node is promoted. `proof.leafHash` keeps the untagged leaf hash.
3. **Verify**: Compute `SHA-256(0x00 || hexToBytes(proof.leafHash))`, fold each sibling using `SHA-256(0x01 || leftBytes || rightBytes)`, and confirm the final digest equals `proof.root`.
4. **Package**: An attestation proof package bundles `version: 1`, `attestation`, `attestationHash`, `merkleRoot`, `inclusionProof`, `packagedAt`, and `packageHash` computed via RFC 8785 JCS + SHA-256, verified across 5 checks including leaf-to-attestation binding (`attestationHash === inclusionProof.leafHash`).

## Ecosystem

This package is part of the Attestia monorepo with 13 sister packages:

`@attestia/types` | `@attestia/ledger` | `@attestia/registrum` | `@attestia/vault` | `@attestia/treasury` | `@attestia/event-store` | `@attestia/verify` | `@attestia/reconciler` | `@attestia/chain-observer` | `@attestia/witness` | `@attestia/sdk` | `@attestia/node` | `@attestia/demo`

## Docs

| Document | Description |
|---|---|
| [Architecture](../../ARCHITECTURE.md) | System architecture overview |
| [External Verification Spec (RFC-009)](../../specs/RFC-009-EXTERNAL-VERIFICATION.md) | Normative Merkle tree and proof package specification |
| [Integration Guide](../../INTEGRATION_GUIDE.md) | API integration guide and examples |

## License

[MIT](../../LICENSE)
