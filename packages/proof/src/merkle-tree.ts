// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * @attestia/proof — Merkle Tree.
 *
 * Binary hash tree for inclusion proofs over event sets.
 *
 * Design:
 * - All hashing uses SHA-256 (caller provides pre-hashed leaves)
 * - Domain separation (RFC 6962): leaves and internal nodes are hashed
 *   with distinct one-byte tags so a leaf digest can NEVER equal an
 *   internal-node digest. This defeats second-preimage attacks (an
 *   internal node masquerading as a single leaf) and tree-shape collisions.
 *     leaf   = SHA-256(0x00 || leafBytes)
 *     parent = SHA-256(0x01 || leftBytes || rightBytes)
 * - Caller-supplied leaves stay UNTAGGED in MerkleProof.leafHash; the tag
 *   is applied internally at build + verify time. This keeps the proof
 *   leafHash equal to the value the caller hashed (e.g. an attestation hash).
 * - Odd node count: the last unpaired node is PROMOTED (carried up to the
 *   next level unchanged), per RFC 6962. It is never hashed with itself.
 *   This makes the tree shape unambiguous and defeats the odd-leaf
 *   duplication forgery (CVE-2012-2459): self-duplication would let
 *   build([a,b,c]) and build([a,b,c,c]) share a root, minting a valid
 *   inclusion proof for a phantom duplicated leaf.
 * - Empty tree: null root
 * - Single leaf: root is H(0x00 || leaf) — NOT the raw leaf (so it cannot
 *   be confused with an internal node)
 * - Deterministic: same leaves → same root
 * - Immutable: build once, query many times
 */

import { createHash } from "node:crypto";
import type { MerkleProof, MerkleProofStep, SiblingDirection } from "./types.js";

// =============================================================================
// Domain Separation Tags (RFC 6962-style)
// =============================================================================

/** Prefix byte for leaf hashing. */
const LEAF_TAG = 0x00;
/** Prefix byte for internal-node hashing. */
const NODE_TAG = 0x01;

// =============================================================================
// Validation
// =============================================================================

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

function assertValidSha256Hex(hash: string, context: string): void {
  if (!SHA256_HEX_RE.test(hash)) {
    throw new Error(
      `Invalid SHA-256 hex hash (${context}): expected 64 lowercase hex chars, got "${hash.length > 80 ? hash.slice(0, 80) + "…" : hash}"`,
    );
  }
}

// =============================================================================
// Internal Helpers
// =============================================================================

/**
 * Hash a caller-supplied leaf into its tagged tree-leaf digest.
 *
 * leaf = SHA-256(0x00 || leafBytes). The 0x00 prefix domain-separates
 * leaves from internal nodes (which use 0x01), so no internal-node digest
 * can ever be presented as a single-leaf hash (second-preimage defense).
 */
function hashLeaf(leaf: string): string {
  const buf = Buffer.allocUnsafe(33);
  buf[0] = LEAF_TAG;
  buf.set(Buffer.from(leaf, "hex"), 1);
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Hash two child hashes to produce a parent hash.
 *
 * parent = SHA-256(0x01 || leftBytes || rightBytes) — the 0x01 prefix
 * domain-separates internal nodes from leaves. Because both child inputs
 * are fixed-length (32 bytes each for SHA-256), the boundary is
 * unambiguous and string-concatenation collisions are impossible.
 */
function hashPair(left: string, right: string): string {
  const buf = Buffer.allocUnsafe(65);
  buf[0] = NODE_TAG;
  buf.set(Buffer.from(left, "hex"), 1);
  buf.set(Buffer.from(right, "hex"), 33);
  return createHash("sha256").update(buf).digest("hex");
}

/**
 * Build all Merkle tree levels bottom-up from pre-hashed leaves.
 *
 * `levels[0]` holds the 0x00-tagged leaf digests; each subsequent layer pairs
 * adjacent hashes with the 0x01 internal-node tag, promoting any unpaired
 * trailing node unchanged per RFC 6962 (defeating CVE-2012-2459).
 * `levels[levels.length - 1]` holds `[rootHash]`.
 *
 * Retaining all levels allows {@link MerkleTree.getProof} to extract sibling
 * paths in O(log N) time with zero additional hashing.
 */
function buildLevels(leaves: readonly string[]): readonly (readonly string[])[] {
  if (leaves.length === 0) {
    return [];
  }

  const levels: string[][] = [];

  // Level 0: apply the leaf domain-separation tag so leaf digests can never
  // collide with internal-node digests.
  let currentLevel: string[] = leaves.map(hashLeaf);
  levels.push(currentLevel);

  // Build tree bottom-up
  while (currentLevel.length > 1) {
    const nextLevel: string[] = [];

    for (let i = 0; i < currentLevel.length; i += 2) {
      const left = currentLevel[i]!;

      // RFC 6962 odd-node PROMOTION (defeats CVE-2012-2459): if this is the
      // last node with no right sibling, carry it UP to the next level
      // unchanged rather than hashing it with itself. Self-duplication would
      // make build([a,b,c]) and build([a,b,c,c]) collide on the same root.
      if (i + 1 >= currentLevel.length) {
        nextLevel.push(left);
        continue;
      }

      const right = currentLevel[i + 1]!;
      nextLevel.push(hashPair(left, right));
    }

    levels.push(nextLevel);
    currentLevel = nextLevel;
  }

  return levels;
}

/**
 * Validate that `leafIndex` and `siblings` directions are mutually consistent
 * under RFC 6962 odd-node promotion semantics.
 *
 * Exact characterization (necessary and sufficient for any tree size N > leafIndex):
 * - Every step direction must be strictly `"left"` or `"right"`.
 * - A node is promoted (emitting no sibling step) ONLY when it is the rightmost
 *   node on its level and has an even index (bit 0). Once rightmost, it stays
 *   rightmost on every higher level up to the root and can NEVER have a `"right"`
 *   sibling again.
 * - Therefore, no promotion occurred at any level up to and including the last
 *   `"right"` step (`lastRightIndex`): every step `0..lastRightIndex` must match
 *   bit `i` of `leafIndex` (`1` -> `"left"`, `0` -> `"right"`).
 * - Every step after `lastRightIndex` is `"left"` and must correspond 1-to-1
 *   with the remaining `1`-bits in `leafIndex >> (lastRightIndex + 1)`.
 */
function isValidPathForLeafIndex(
  leafIndex: number,
  siblings: readonly MerkleProofStep[],
): boolean {
  if (
    typeof leafIndex !== "number" ||
    !Number.isSafeInteger(leafIndex) ||
    leafIndex < 0
  ) {
    return false;
  }

  let lastRightIndex = -1;
  for (let i = 0; i < siblings.length; i++) {
    const dir = siblings[i]!.direction;
    if (dir !== "left" && dir !== "right") {
      return false;
    }
    if (dir === "right") {
      lastRightIndex = i;
    }
  }

  let idx = BigInt(leafIndex);
  for (let i = 0; i <= lastRightIndex; i++) {
    const expectedDir: SiblingDirection = (idx & 1n) === 1n ? "left" : "right";
    if (siblings[i]!.direction !== expectedDir) {
      return false;
    }
    idx >>= 1n;
  }

  const remainingLeftSteps = siblings.length - (lastRightIndex + 1);
  let popcount = 0;
  while (idx > 0n) {
    if ((idx & 1n) === 1n) {
      popcount += 1;
    }
    idx >>= 1n;
  }

  return popcount === remainingLeftSteps;
}

// =============================================================================
// Public API
// =============================================================================

/**
 * Immutable Merkle tree built from pre-hashed leaves.
 *
 * Usage:
 * ```ts
 * const tree = MerkleTree.build(["aabb...", "ccdd...", ...]);
 * const root = tree.getRoot();          // root hash or null
 * const proof = tree.getProof(0);       // inclusion proof for leaf 0
 * MerkleTree.verifyProof(proof);        // true/false
 * ```
 */
export class MerkleTree {
  private readonly levels: readonly (readonly string[])[];
  private readonly rootHash: string | null;
  private readonly leaves: readonly string[];

  private constructor(leaves: readonly string[]) {
    this.leaves = [...leaves];
    this.levels = buildLevels(this.leaves);
    const topLevel = this.levels[this.levels.length - 1];
    this.rootHash = topLevel?.[0] ?? null;
  }

  /**
   * Build a Merkle tree from pre-hashed leaf values.
   *
   * Leaves must be SHA-256 hex strings (64 chars). The caller is
   * responsible for hashing their data before passing it here.
   *
   * @param leaves - Array of SHA-256 hex strings
   * @returns Immutable MerkleTree instance
   */
  static build(leaves: readonly string[]): MerkleTree {
    for (let i = 0; i < leaves.length; i++) {
      assertValidSha256Hex(leaves[i]!, `leaf[${i}]`);
    }
    return new MerkleTree(leaves);
  }

  /**
   * Get the root hash of the tree.
   * Returns null for an empty tree.
   */
  getRoot(): string | null {
    return this.rootHash;
  }

  /**
   * Get the number of leaves in the tree.
   */
  getLeafCount(): number {
    return this.leaves.length;
  }

  /**
   * Generate an inclusion proof for the leaf at the given index in O(log N)
   * time using the retained tree levels (zero re-hashing).
   *
   * The returned proof is self-contained: it includes the leaf hash,
   * all sibling hashes along the path to the root, and the root itself.
   *
   * @param leafIndex - 0-based index of the leaf
   * @returns MerkleProof or null if index is out of range or tree is empty
   */
  getProof(leafIndex: number): MerkleProof | null {
    if (
      this.rootHash === null ||
      !Number.isInteger(leafIndex) ||
      leafIndex < 0 ||
      leafIndex >= this.leaves.length
    ) {
      return null;
    }

    const leafHash = this.leaves[leafIndex]!;

    // Single leaf — no siblings needed
    if (this.leaves.length === 1) {
      return {
        leafHash,
        leafIndex,
        siblings: [],
        root: this.rootHash,
      };
    }

    // Walk the retained levels bottom-up in O(log N), collecting siblings.
    // Level 0 holds the TAGGED leaf digests; every sibling emitted is a tagged
    // leaf or internal digest, matching verifyProof. Unpaired trailing nodes
    // are promoted without emitting a sibling step (RFC 6962).
    const siblings: MerkleProofStep[] = [];
    let currentIndex = leafIndex;

    for (let levelIdx = 0; levelIdx < this.levels.length - 1; levelIdx++) {
      const currentLevel = this.levels[levelIdx]!;
      const isLeft = currentIndex % 2 === 0;
      const siblingIndex = isLeft ? currentIndex + 1 : currentIndex - 1;

      if (siblingIndex < currentLevel.length) {
        siblings.push({
          hash: currentLevel[siblingIndex]!,
          direction: isLeft ? "right" : "left",
        });
      }

      currentIndex = Math.floor(currentIndex / 2);
    }

    return {
      leafHash,
      leafIndex,
      siblings,
      root: this.rootHash,
    };
  }

  /**
   * Verify a Merkle inclusion proof.
   *
   * Statically verifiable — does not need the original tree.
   * Enforces strict `leafIndex` bounds, strict `"left" | "right"` sibling
   * direction validation, RFC 6962 positional consistency between `leafIndex`
   * and sibling directions, and checks that folding from the leaf through the
   * sibling path produces `proof.root`.
   *
   * @param proof - The inclusion proof to verify
   * @returns true if the proof is valid
   */
  static verifyProof(proof: MerkleProof): boolean {
    assertValidSha256Hex(proof.leafHash, "proof.leafHash");
    assertValidSha256Hex(proof.root, "proof.root");
    for (let i = 0; i < proof.siblings.length; i++) {
      assertValidSha256Hex(proof.siblings[i]!.hash, `proof.siblings[${i}]`);
    }

    // Enforce strict leafIndex bounds, strict direction literals ("left" | "right"),
    // and RFC 6962 positional consistency between leafIndex bits and directions.
    if (!isValidPathForLeafIndex(proof.leafIndex, proof.siblings)) {
      return false;
    }

    // Apply the leaf domain-separation tag before folding. The caller-supplied
    // proof.leafHash is the UNTAGGED leaf; a single-leaf proof therefore folds
    // to H(0x00 || leaf), which can never equal a (0x01-tagged) internal node.
    let currentHash = hashLeaf(proof.leafHash);

    for (const step of proof.siblings) {
      if (step.direction === "left") {
        // Sibling is on the left
        currentHash = hashPair(step.hash, currentHash);
      } else if (step.direction === "right") {
        // Sibling is on the right
        currentHash = hashPair(currentHash, step.hash);
      } else {
        return false;
      }
    }

    return currentHash === proof.root;
  }
}
