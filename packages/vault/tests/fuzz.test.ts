// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Property-Based Fuzz Tests for @attestia/vault
 *
 * Uses fast-check to verify BudgetEngine accounting invariants, fail-closed
 * boundary guards, and snapshot/restore determinism across arbitrary sequences.
 */

import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { parseAmount } from "@attestia/ledger";
import { BudgetEngine, BudgetError } from "../src/index.js";

const DECIMALS = 6;
const CURRENCY = "USDC";

type BudgetOp =
  | { readonly kind: "allocate"; readonly micro: number }
  | { readonly kind: "deallocate"; readonly micro: number }
  | { readonly kind: "spend"; readonly micro: number }
  | { readonly kind: "reverseSpend"; readonly micro: number };

const arbMicro = fc.integer({ min: 1, max: 1_000_000_000 });

const arbOp: fc.Arbitrary<BudgetOp> = fc.oneof(
  arbMicro.map((micro) => ({ kind: "allocate" as const, micro })),
  arbMicro.map((micro) => ({ kind: "deallocate" as const, micro })),
  arbMicro.map((micro) => ({ kind: "spend" as const, micro })),
  arbMicro.map((micro) => ({ kind: "reverseSpend" as const, micro })),
);

function formatMicro(micro: number): string {
  const whole = Math.floor(micro / 1_000_000);
  const frac = (micro % 1_000_000).toString().padStart(6, "0");
  return `${whole}.${frac}`;
}

// Pinned deterministic fast-check seed (A45 / abc169c6)
const FC_SEED = 424242;

describe("@attestia/vault fuzz properties", () => {
  it("preserves allocated === spent + available and fails closed on invalid operations", () => {
    fc.assert(
      fc.property(fc.array(arbOp, { minLength: 1, maxLength: 40 }), (ops) => {
        const engine = new BudgetEngine("owner-1", CURRENCY, DECIMALS);
        engine.createEnvelope("env-1", "Operations", "infra");

        for (const op of ops) {
          const before = engine.getEnvelope("env-1");
          const money = {
            amount: formatMicro(op.micro),
            currency: CURRENCY,
            decimals: DECIMALS,
          };

          try {
            switch (op.kind) {
              case "allocate":
                engine.allocate("env-1", money);
                break;
              case "deallocate":
                engine.deallocate("env-1", money);
                break;
              case "spend":
                engine.spend("env-1", money);
                break;
              case "reverseSpend":
                engine.reverseSpend("env-1", money);
                break;
            }
          } catch (err) {
            expect(err).toBeInstanceOf(BudgetError);
            // Failed operations must leave envelope state completely unchanged
            expect(engine.getEnvelope("env-1")).toEqual(before);
          }

          const after = engine.getEnvelope("env-1");
          const allocated = parseAmount(after.allocated, DECIMALS);
          const spent = parseAmount(after.spent, DECIMALS);
          const available = parseAmount(after.available, DECIMALS);

          expect(allocated).toBeGreaterThanOrEqual(0n);
          expect(spent).toBeGreaterThanOrEqual(0n);
          expect(available).toBeGreaterThanOrEqual(0n);
          expect(allocated).toBe(spent + available);
        }

        // Snapshot roundtrip preserves all envelope invariants
        const snap = engine.snapshot();
        const restored = BudgetEngine.fromSnapshot(snap);
        expect(restored.getEnvelope("env-1")).toEqual(engine.getEnvelope("env-1"));
        expect(restored.snapshot().totalAllocated).toBe(snap.totalAllocated);
        expect(restored.snapshot().totalSpent).toBe(snap.totalSpent);
        expect(restored.snapshot().totalAvailable).toBe(snap.totalAvailable);
      }),
      { seed: FC_SEED, numRuns: 100 },
    );
  });

  it("rejects inconsistent envelope restoration (negative or spent > allocated)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500_000 }),
        fc.integer({ min: 1, max: 500_000 }),
        (allocatedMicro, extraMicro) => {
          const engine = new BudgetEngine("owner-1", CURRENCY, DECIMALS);
          const spentMicro = allocatedMicro + extraMicro;

          expect(() =>
            engine.restoreEnvelope({
              id: "bad-env",
              name: "Bad",
              currency: CURRENCY,
              decimals: DECIMALS,
              allocated: formatMicro(allocatedMicro),
              spent: formatMicro(spentMicro),
              available: "0",
              createdAt: "2026-01-01T00:00:00.000Z",
            }),
          ).toThrow(BudgetError);

          expect(engine.hasEnvelope("bad-env")).toBe(false);
        },
      ),
      { seed: FC_SEED, numRuns: 50 },
    );
  });
});
