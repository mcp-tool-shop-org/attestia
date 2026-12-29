// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Proof generation and verification routes.
 *
 * API routes (auth required):
 *   GET  /api/v1/proofs/attestation/:id — Generate proof package for attestation
 *   GET  /api/v1/proofs/merkle-root     — Current Merkle root of attestation hashes
 *   POST /api/v1/proofs/verify          — Verify a submitted proof package
 *
 * Public routes (no auth):
 *   POST /public/v1/proofs/verify       — Public proof verification
 */

import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../types/api-contract.js";
import { createErrorEnvelope } from "../types/error.js";
import { validateBody } from "../middleware/validate.js";
import { requirePermission } from "../middleware/auth.js";
import {
  packageAttestationProof,
  verifyAttestationProofDetailed,
} from "@attestia/proof";
import type { AttestationProofPackage } from "@attestia/proof";

// =============================================================================
// Zod Schemas
// =============================================================================

const MerkleProofStepSchema = z.object({
  hash: z.string().length(64),
  direction: z.enum(["left", "right"]),
});

const MerkleProofSchema = z.object({
  leafHash: z.string().length(64),
  leafIndex: z.number().int().min(0),
  siblings: z.array(MerkleProofStepSchema),
  root: z.string().length(64),
});

const ProofPackageSchema = z.object({
  version: z.literal(1),
  attestation: z.unknown().optional(),
  attestationHash: z.string().length(64),
  merkleRoot: z.string().length(64),
  inclusionProof: MerkleProofSchema,
  packagedAt: z.string(),
  packageHash: z.string().length(64),
});

// =============================================================================
// Helpers
// =============================================================================

function verifyAnchoredProof(
  pkg: AttestationProofPackage,
  isTrustedRoot: (root: string) => boolean,
): { readonly valid: boolean; readonly reason?: string; readonly verifiedAt: string } {
  const verifiedAt = new Date().toISOString();
  const detailed = verifyAttestationProofDetailed(pkg);
  if (!detailed.valid) {
    const failed = detailed.checks.find((ch) => !ch.passed);
    return {
      valid: false,
      reason: failed?.detail ?? "Proof cryptographic verification failed",
      verifiedAt,
    };
  }

  if (!isTrustedRoot(pkg.merkleRoot)) {
    return {
      valid: false,
      reason:
        "Untrusted Merkle root: proof root is not anchored in this node's historical attestation roots",
      verifiedAt,
    };
  }

  return { valid: true, verifiedAt };
}

// =============================================================================
// API Routes (auth required)
// =============================================================================

export function createProofRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // GET /api/v1/proofs/merkle-root
  routes.get("/merkle-root", (c) => {
    const service = c.get("service");
    const { root, hashes } = service.getAttestationTree();

    return c.json({
      data: {
        merkleRoot: root,
        leafCount: hashes.length,
        computedAt: new Date().toISOString(),
      },
    });
  });

  // GET /api/v1/proofs/attestation/:id
  routes.get("/attestation/:id", (c) => {
    const attestationId = c.req.param("id");
    const service = c.get("service");

    // O(1) ID existence check BEFORE building or querying the cached Merkle tree.
    const index = service.getAttestationIndex(attestationId);
    if (index === -1) {
      return c.json(
        createErrorEnvelope(
          "NOT_FOUND",
          `Attestation '${attestationId}' not found`,
        ),
        404,
      );
    }

    const { tree, attestations, hashes } = service.getAttestationTree();
    const attestation = attestations[index]!;

    const pkg = packageAttestationProof(attestation, hashes, tree, index);

    if (pkg === null) {
      return c.json(
        createErrorEnvelope(
          "INTERNAL_ERROR",
          "Failed to generate proof package",
        ),
        500,
      );
    }

    return c.json({ data: pkg });
  });

  // POST /api/v1/proofs/verify
  routes.post("/verify", requirePermission("write"), validateBody(ProofPackageSchema), (c) => {
    const service = c.get("service");
    const pkg = c.get("validatedBody") as AttestationProofPackage;
    const verification = verifyAnchoredProof(pkg, (root) =>
      service.isTrustedMerkleRoot(root),
    );

    return c.json({ data: verification });
  });

  return routes;
}

// =============================================================================
// Public Routes (no auth required)
// =============================================================================

export function createPublicProofRoutes(
  isTrustedRoot: (root: string) => boolean = () => false,
): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // POST /public/v1/proofs/verify
  routes.post("/verify", validateBody(ProofPackageSchema), (c) => {
    const pkg = c.get("validatedBody") as AttestationProofPackage;
    const verification = verifyAnchoredProof(pkg, isTrustedRoot);

    return c.json({ data: verification });
  });

  return routes;
}
