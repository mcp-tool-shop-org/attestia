// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Property-Based Fuzz Tests for @attestia/proof
 *
 * Uses fast-check to verify Merkle tree inclusion, non-integer/NaN index bounds,
 * domain separation, tamper resistance, and attestation proof packaging.
 */

import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  MerkleTree,
  hashAttestation,
  packageAttestationProofResult,
  verifyAttestationProofDetailed,
} from "../src/index.js";

const arbHex64 = fc.stringMatching(/^[0-9a-f]{64}$/);

const arbJsonSafeValue: fc.Arbitrary<unknown> = fc.jsonValue().filter(
  (v) => v !== null || v === null,
);

function flipFirstHexChar(hex: string): string {
  const first = hex[0] === "0" ? "1" : "0";
  return first + hex.slice(1);
}

const FC_SEED = 424242;

describe("@attestia/proof fuzz properties", () => {
  it("builds valid inclusion proofs for all indices across arbitrary leaf sets", () => {
    fc.assert(
      fc.property(fc.array(arbHex64, { minLength: 0, maxLength: 24 }), (leaves) => {
        const tree = MerkleTree.build(leaves);
        const root = tree.getRoot();

        expect(tree.getLeafCount()).toBe(leaves.length);
        if (leaves.length === 0) {
          expect(root).toBeNull();
          expect(tree.getProof(0)).toBeNull();
          return;
        }

        expect(root).toMatch(/^[0-9a-f]{64}$/);
        for (let i = 0; i < leaves.length; i++) {
          const proof = tree.getProof(i);
          expect(proof).not.toBeNull();
          expect(proof!.leafHash).toBe(leaves[i]);
          expect(proof!.root).toBe(root);
          expect(MerkleTree.verifyProof(proof!)).toBe(true);
        }
      }),
      { seed: FC_SEED, numRuns: 100 },
    );
  });

  it("returns null for negative, out-of-range, NaN, and non-integer leafIndex", () => {
    fc.assert(
      fc.property(
        fc.array(arbHex64, { minLength: 1, maxLength: 16 }),
        fc.oneof(
          fc.constant(Number.NaN),
          fc.constant(Number.POSITIVE_INFINITY),
          fc.constant(Number.NEGATIVE_INFINITY),
          fc.double({ min: 0.01, max: 15.99, noNaN: true }).filter((n) => !Number.isInteger(n)),
          fc.integer({ min: -100, max: -1 }),
          fc.integer({ min: 16, max: 100 }),
        ),
        (leaves, badIndex) => {
          const tree = MerkleTree.build(leaves);
          expect(tree.getProof(badIndex)).toBeNull();
        },
      ),
      { seed: FC_SEED, numRuns: 100 },
    );
  });

  it("rejects any tampered root or sibling in MerkleTree.verifyProof", () => {
    fc.assert(
      fc.property(
        fc.array(arbHex64, { minLength: 1, maxLength: 16 }),
        fc.nat(),
        (leaves, seed) => {
          const tree = MerkleTree.build(leaves);
          const idx = seed % leaves.length;
          const proof = tree.getProof(idx)!;

          const tamperedRoot = { ...proof, root: flipFirstHexChar(proof.root) };
          expect(MerkleTree.verifyProof(tamperedRoot)).toBe(false);

          const tamperedLeaf = { ...proof, leafHash: flipFirstHexChar(proof.leafHash) };
          expect(MerkleTree.verifyProof(tamperedLeaf)).toBe(false);

          if (proof.siblings.length > 0) {
            const sibIdx = seed % proof.siblings.length;
            const badSiblings = proof.siblings.map((s, i) =>
              i === sibIdx ? { ...s, hash: flipFirstHexChar(s.hash) } : s,
            );
            expect(MerkleTree.verifyProof({ ...proof, siblings: badSiblings })).toBe(false);
          }
        },
      ),
      { seed: FC_SEED, numRuns: 100 },
    );
  });

  it("defeats odd-leaf duplication forgery (CVE-2012-2459)", () => {
    fc.assert(
      fc.property(
        fc.array(arbHex64, { minLength: 1, maxLength: 15 }).filter((a) => a.length % 2 === 1),
        (oddLeaves) => {
          const last = oddLeaves[oddLeaves.length - 1]!;
          const oddTree = MerkleTree.build(oddLeaves);
          const dupTree = MerkleTree.build([...oddLeaves, last]);
          expect(oddTree.getRoot()).not.toBe(dupTree.getRoot());
        },
      ),
      { seed: FC_SEED, numRuns: 100 },
    );
  });

  it("roundtrips packageAttestationProofResult and verifyAttestationProofDetailed across arbitrary JSON payloads", () => {
    fc.assert(
      fc.property(
        fc.array(arbJsonSafeValue, { minLength: 1, maxLength: 10 }),
        fc.nat(),
        (attestations, seed) => {
          const hashes = attestations.map((a) => hashAttestation(a));
          const tree = MerkleTree.build(hashes);
          const idx = seed % attestations.length;
          const packaged = packageAttestationProofResult(attestations[idx], hashes, tree, idx);

          expect(packaged.ok).toBe(true);
          if (!packaged.ok) return;

          const verified = verifyAttestationProofDetailed(packaged.package);
          expect(verified.valid).toBe(true);
          expect(verified.checks.every((c) => c.passed)).toBe(true);

          // Tampering packagedAt must fail package-hash-recompute
          const tampered = {
            ...packaged.package,
            packagedAt: "1999-01-01T00:00:00.000Z",
          };
          const failed = verifyAttestationProofDetailed(tampered);
          expect(failed.valid).toBe(false);
          expect(
            failed.checks.find((c) => c.name === "package-hash-recompute")?.passed,
          ).toBe(false);
        },
      ),
      { seed: FC_SEED, numRuns: 75 },
    );
  });
});
