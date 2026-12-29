// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Property-Based Fuzz Tests for @attestia/reconciler
 *
 * Uses fast-check to verify cross-system reconciliation invariants:
 * summary count consistency, decimal-base normalization, and scope filtering.
 */

import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { Reconciler } from "../src/index.js";
import type {
  ReconcilableIntent,
  ReconcilableLedgerEntry,
  ReconcilableChainEvent,
} from "../src/index.js";

const arbCurrency = fc.constantFrom("USDC", "XRP", "ETH");
const arbStatus = fc.constantFrom("declared", "approved", "executed", "verified");
const arbEntryType = fc.constantFrom("debit" as const, "credit" as const);
const arbTimestamp = fc.constantFrom(
  "2026-01-01T00:00:00.000Z",
  "2026-06-01T00:00:00.000Z",
  "2026-12-01T00:00:00.000Z",
);

const arbIntent: fc.Arbitrary<ReconcilableIntent> = fc
  .record({
    idx: fc.integer({ min: 1, max: 5 }),
    status: arbStatus,
    currency: arbCurrency,
    decimals: fc.integer({ min: 0, max: 8 }),
    whole: fc.integer({ min: 1, max: 10_000 }),
    declaredAt: arbTimestamp,
    includeAmount: fc.boolean(),
  })
  .map((r) => ({
    id: `intent-${r.idx}`,
    status: r.status,
    kind: "transfer",
    declaredAt: r.declaredAt,
    correlationId: `corr-${r.idx}`,
    chainId: "eip155:1",
    ...(r.includeAmount
      ? {
          amount: {
            amount: String(r.whole),
            currency: r.currency,
            decimals: r.decimals,
          },
        }
      : {}),
  }));

const arbEntry: fc.Arbitrary<ReconcilableLedgerEntry> = fc
  .record({
    idNum: fc.integer({ min: 1, max: 20 }),
    intentIdx: fc.integer({ min: 1, max: 6 }),
    type: arbEntryType,
    currency: arbCurrency,
    decimals: fc.integer({ min: 0, max: 8 }),
    whole: fc.integer({ min: 1, max: 10_000 }),
    timestamp: arbTimestamp,
    hasIntentId: fc.boolean(),
  })
  .map((r) => ({
    id: `entry-${r.idNum}`,
    accountId: "acct-treasury",
    type: r.type,
    money: {
      amount: String(r.whole),
      currency: r.currency,
      decimals: r.decimals,
    },
    timestamp: r.timestamp,
    correlationId: `corr-${r.intentIdx}`,
    ...(r.hasIntentId ? { intentId: `intent-${r.intentIdx}` } : {}),
  }));

const arbChainEvent: fc.Arbitrary<ReconcilableChainEvent> = fc
  .record({
    txNum: fc.integer({ min: 1, max: 10 }),
    currency: arbCurrency,
    decimals: fc.integer({ min: 0, max: 8 }),
    whole: fc.integer({ min: 1, max: 10_000 }),
    timestamp: arbTimestamp,
  })
  .map((r) => ({
    chainId: "eip155:1",
    txHash: `0x${r.txNum.toString(16).padStart(64, "0")}`,
    from: "0x1111111111111111111111111111111111111111",
    to: "0x2222222222222222222222222222222222222222",
    amount: String(r.whole),
    decimals: r.decimals,
    symbol: r.currency,
    timestamp: r.timestamp,
  }));

// Pinned deterministic fast-check seed (A45 / abc169c6)
const FC_SEED = 424242;

describe("@attestia/reconciler fuzz properties", () => {
  it("produces internally consistent reconciliation summaries for arbitrary inputs", () => {
    fc.assert(
      fc.property(
        fc.array(arbIntent, { maxLength: 8 }),
        fc.array(arbEntry, { maxLength: 10 }),
        fc.array(arbChainEvent, { maxLength: 8 }),
        (intents, ledgerEntries, chainEvents) => {
          const reconciler = new Reconciler();
          const report = reconciler.reconcile({ intents, ledgerEntries, chainEvents });

          const allMatches = [
            ...report.intentLedgerMatches,
            ...report.ledgerChainMatches,
            ...report.intentChainMatches,
          ];

          expect(report.summary.totalIntents).toBe(intents.length);
          expect(report.summary.totalLedgerEntries).toBe(ledgerEntries.length);
          expect(report.summary.totalChainEvents).toBe(chainEvents.length);

          expect(
            report.summary.matchedCount +
              report.summary.mismatchCount +
              report.summary.missingCount,
          ).toBe(allMatches.length);

          expect(report.summary.allReconciled).toBe(
            report.summary.mismatchCount === 0 && report.summary.missingCount === 0,
          );

          const totalCodeCounts = Object.values(
            report.summary.discrepancyCountsByCode,
          ).reduce((sum, n) => sum + n, 0);
          expect(totalCodeCounts).toBe(report.summary.structuredDiscrepancies.length);
          expect(report.summary.discrepancies.length).toBe(
            report.summary.structuredDiscrepancies.length,
          );
        },
      ),
      { seed: FC_SEED, numRuns: 100 },
    );
  });

  it("normalizes equal amounts across differing decimal precisions without AMOUNT_MISMATCH", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 0, max: 9 }),
        fc.integer({ min: 0, max: 9 }),
        (whole, decA, decB) => {
          const reconciler = new Reconciler();
          const txHash = `0x${"ab".repeat(32)}`;
          const intent: ReconcilableIntent = {
            id: "intent-norm",
            status: "executed",
            kind: "transfer",
            amount: { amount: String(whole), currency: "USDC", decimals: decA },
            chainId: "eip155:1",
            txHash,
            declaredAt: "2026-06-01T00:00:00.000Z",
            correlationId: "corr-norm",
          };
          const entry: ReconcilableLedgerEntry = {
            id: "entry-norm",
            accountId: "acct-1",
            type: "debit",
            money: { amount: String(whole), currency: "USDC", decimals: decB },
            timestamp: "2026-06-01T00:00:00.000Z",
            intentId: "intent-norm",
            txHash,
            correlationId: "corr-norm",
          };
          const event: ReconcilableChainEvent = {
            chainId: "eip155:1",
            txHash,
            from: "0x1",
            to: "0x2",
            amount: (BigInt(whole) * 10n ** BigInt(decB)).toString(),
            decimals: decB,
            symbol: "USDC",
            timestamp: "2026-06-01T00:00:00.000Z",
          };

          const report = reconciler.reconcile({
            intents: [intent],
            ledgerEntries: [entry],
            chainEvents: [event],
          });

          expect(report.summary.discrepancyCountsByCode["AMOUNT_MISMATCH"]).toBeUndefined();
          expect(report.summary.allReconciled).toBe(true);
        },
      ),
      { seed: FC_SEED, numRuns: 75 },
    );
  });

  it("handles malformed untrusted chain event amounts without throwing", () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 30 }).filter((s) => !/^-?\d+$/.test(s)),
        (badChainAmount) => {
          const reconciler = new Reconciler();
          const txHash = `0x${"cd".repeat(32)}`;
          const report = reconciler.reconcile({
            intents: [
              {
                id: "i-1",
                status: "executed",
                kind: "transfer",
                amount: { amount: "10", currency: "USDC", decimals: 6 },
                chainId: "eip155:1",
                txHash,
                declaredAt: "2026-06-01T00:00:00.000Z",
                correlationId: "c-1",
              },
            ],
            ledgerEntries: [
              {
                id: "e-1",
                accountId: "acct-1",
                type: "debit",
                money: { amount: "10", currency: "USDC", decimals: 6 },
                timestamp: "2026-06-01T00:00:00.000Z",
                intentId: "i-1",
                txHash,
                correlationId: "c-1",
              },
            ],
            chainEvents: [
              {
                chainId: "eip155:1",
                txHash,
                from: "0x1",
                to: "0x2",
                amount: badChainAmount,
                decimals: 6,
                symbol: "USDC",
                timestamp: "2026-06-01T00:00:00.000Z",
              },
            ],
          });

          expect(report.summary.allReconciled).toBe(false);
          expect(report.summary.discrepancyCountsByCode["AMOUNT_MISMATCH"]).toBeGreaterThanOrEqual(1);
        },
      ),
      { seed: FC_SEED, numRuns: 50 },
    );
  });
});
