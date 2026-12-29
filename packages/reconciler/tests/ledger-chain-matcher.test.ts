// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * LedgerChainMatcher tests
 */
import { describe, it, expect } from "vitest";
import { LedgerChainMatcher } from "../src/ledger-chain-matcher.js";
import type {
  ReconcilableLedgerEntry,
  ReconcilableChainEvent,
} from "../src/types.js";

function usdc(amount: string): { amount: string; currency: string; decimals: number } {
  return { amount, currency: "USDC", decimals: 6 };
}

describe("LedgerChainMatcher", () => {
  const matcher = new LedgerChainMatcher();

  describe("matched entries", () => {
    it("matches ledger entry to chain event by txHash", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-1",
          accountId: "acct-1",
          type: "debit",
          money: usdc("100.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xabc123",
          correlationId: "corr-1",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eth:1",
          txHash: "0xabc123",
          from: "0xsender",
          to: "0xreceiver",
          amount: "100000000", // 100 USDC in smallest unit (6 dec)
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const results = matcher.match(entries, events);
      expect(results).toHaveLength(1);
      expect(results[0]!.status).toBe("matched");
      expect(results[0]!.txHash).toBe("0xabc123");
    });

    it("skips ledger entries without txHash", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-notx",
          accountId: "acct-1",
          type: "debit",
          money: usdc("50.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          correlationId: "corr-none",
        },
      ];

      const results = matcher.match(entries, []);
      expect(results).toHaveLength(0);
    });
  });

  describe("amount mismatches", () => {
    it("reports amount mismatch between ledger and chain", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-2",
          accountId: "acct-1",
          type: "debit",
          money: usdc("100.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xdef456",
          correlationId: "corr-2",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eth:1",
          txHash: "0xdef456",
          from: "0xsender",
          to: "0xreceiver",
          amount: "90000000", // 90 USDC — mismatch
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const results = matcher.match(entries, events);
      expect(results).toHaveLength(1);
      expect(results[0]!.status).toBe("amount-mismatch");
      expect(results[0]!.discrepancies).toHaveLength(1);
    });

    it("reports currency mismatch", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-curr",
          accountId: "acct-1",
          type: "debit",
          money: usdc("100.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xmix",
          correlationId: "corr-mix",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eth:1",
          txHash: "0xmix",
          from: "0xsender",
          to: "0xreceiver",
          amount: "100000000000000000000",
          decimals: 18,
          symbol: "ETH",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const results = matcher.match(entries, events);
      expect(results).toHaveLength(1);
      expect(results[0]!.status).toBe("amount-mismatch");
      expect(results[0]!.discrepancies[0]).toMatch(/currency mismatch/i);
    });
  });

  describe("missing records", () => {
    it("reports missing chain event for ledger entry with txHash", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-miss",
          accountId: "acct-1",
          type: "debit",
          money: usdc("50.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xghost",
          correlationId: "corr-ghost",
        },
      ];

      const results = matcher.match(entries, []);
      expect(results).toHaveLength(1);
      expect(results[0]!.status).toBe("missing-chain");
      expect(results[0]!.discrepancies[0]).toMatch(/no on-chain event/i);
    });

    it("reports unmatched on-chain events", () => {
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "xrpl:mainnet",
          txHash: "0xorphan",
          from: "rSender",
          to: "rReceiver",
          amount: "1000000",
          decimals: 6,
          symbol: "XRP",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const results = matcher.match([], events);
      expect(results).toHaveLength(1);
      expect(results[0]!.status).toBe("missing-ledger");
      expect(results[0]!.discrepancies[0]).toMatch(/no matching ledger entry/i);
    });
  });

  describe("malformed chain amounts (A-REC-003)", () => {
    // An untrusted chain event carrying a non-numeric amount must NOT throw
    // out of the whole batch. The bad match is flagged and other entries still
    // reconcile.
    it("does not throw when a chain amount is malformed", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-bad",
          accountId: "acct-1",
          type: "debit",
          money: usdc("100.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xbad",
          correlationId: "corr-bad",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eth:1",
          txHash: "0xbad",
          from: "0xsender",
          to: "0xreceiver",
          amount: "not-a-number", // malformed — BigInt() would throw
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      expect(() => matcher.match(entries, events)).not.toThrow();
      const results = matcher.match(entries, events);
      const bad = results.find((r) => r.txHash === "0xbad")!;
      expect(bad).toBeDefined();
      expect(bad.status).not.toBe("matched");
      expect(bad.structuredDiscrepancies.length).toBeGreaterThan(0);
    });

    it("one malformed event does not abort reconciliation of good entries", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-good",
          accountId: "acct-1",
          type: "debit",
          money: usdc("100.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xgood",
          correlationId: "corr-good",
        },
        {
          id: "entry-bad2",
          accountId: "acct-1",
          type: "debit",
          money: usdc("50.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xbad2",
          correlationId: "corr-bad2",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eth:1",
          txHash: "0xgood",
          from: "0xsender",
          to: "0xreceiver",
          amount: "100000000",
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
        {
          chainId: "eth:1",
          txHash: "0xbad2",
          from: "0xsender",
          to: "0xreceiver",
          amount: "12.5", // not an integer string — BigInt() would throw
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const results = matcher.match(entries, events);
      const good = results.find((r) => r.txHash === "0xgood")!;
      expect(good.status).toBe("matched");
      const bad = results.find((r) => r.txHash === "0xbad2")!;
      expect(bad.status).not.toBe("matched");
      expect(bad.structuredDiscrepancies.length).toBeGreaterThan(0);
    });
  });

  describe("cross-decimal matching", () => {
    it("normalizes amounts across different decimal bases", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-xdec",
          accountId: "acct-1",
          type: "debit",
          money: { amount: "1.000000", currency: "TOKEN", decimals: 6 },
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xdec",
          correlationId: "corr-dec",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eth:1",
          txHash: "0xdec",
          from: "0xsender",
          to: "0xreceiver",
          amount: "1000000000000000000", // 1 TOKEN with 18 decimals
          decimals: 18,
          symbol: "TOKEN",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const results = matcher.match(entries, events);
      expect(results).toHaveLength(1);
      expect(results[0]!.status).toBe("matched");
    });

    it("reports a cross-decimal amount mismatch", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-xdec-bad",
          accountId: "acct-1",
          type: "debit",
          money: { amount: "1.000000", currency: "TOKEN", decimals: 6 },
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xdecbad",
          correlationId: "corr-decbad",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eth:1",
          txHash: "0xdecbad",
          from: "0xsender",
          to: "0xreceiver",
          amount: "2000000000000000000", // 2 TOKEN at 18 dec — ledger holds 1
          decimals: 18,
          symbol: "TOKEN",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const results = matcher.match(entries, events);
      expect(results).toHaveLength(1);
      expect(results[0]!.status).toBe("amount-mismatch");
      expect(results[0]!.discrepancies[0]).toMatch(/cross-decimal/i);
      expect(results[0]!.structuredDiscrepancies[0]!.code).toBe("AMOUNT_MISMATCH");
    });
  });

  describe("matchMultiChain (settlement-artifact dedup)", () => {
    it("removes the L1 settlement artifact and matches the surviving L2 event", () => {
      // The same amount/symbol/addresses appear on an L2 (Arbitrum) and its L1
      // settlement chain (Ethereum). The L1 event is a settlement artifact and
      // must be excluded before matching, leaving a single clean L2 match.
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-l2",
          accountId: "acct-1",
          type: "debit",
          money: usdc("1.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xL2tx",
          correlationId: "corr-l2",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eip155:42161", // Arbitrum One (L2, originating event)
          txHash: "0xL2tx",
          from: "0xsender",
          to: "0xreceiver",
          amount: "1000000",
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
        {
          chainId: "eip155:1", // Ethereum (L1 settlement artifact)
          txHash: "0xL1settlement",
          from: "0xsender",
          to: "0xreceiver",
          amount: "1000000",
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:05Z",
        },
      ];

      const { matches, removedSettlementArtifacts } = matcher.matchMultiChain(
        entries,
        events,
      );

      // The L1 settlement artifact is removed...
      expect(removedSettlementArtifacts).toHaveLength(1);
      expect(removedSettlementArtifacts[0]!.chainId).toBe("eip155:1");
      expect(removedSettlementArtifacts[0]!.txHash).toBe("0xL1settlement");

      // ...and the surviving L2 event matches the ledger entry cleanly, with no
      // spurious "missing-ledger" orphan standing in for the removed artifact.
      expect(matches).toHaveLength(1);
      expect(matches[0]!.status).toBe("matched");
      expect(matches[0]!.txHash).toBe("0xL2tx");
      expect(matches.some((m) => m.status === "missing-ledger")).toBe(false);
    });

    it("keeps every event when no settlement pair is present", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-solo",
          accountId: "acct-1",
          type: "debit",
          money: usdc("2.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          txHash: "0xsolo",
          correlationId: "corr-solo",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eip155:137", // Polygon — not a settlement pair with Ethereum
          txHash: "0xsolo",
          from: "0xsender",
          to: "0xreceiver",
          amount: "2000000",
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const { matches, removedSettlementArtifacts } = matcher.matchMultiChain(
        entries,
        events,
      );

      expect(removedSettlementArtifacts).toHaveLength(0);
      expect(matches).toHaveLength(1);
      expect(matches[0]!.status).toBe("matched");
    });
  });

  describe("cross-chain and multi-transfer leg tracking (A28 / 5ad50f91)", () => {
    it("does NOT match a ledger entry with chainId to a transfer on a different chain", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "entry-eth",
          accountId: "acct-1",
          type: "debit",
          money: usdc("100.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          chainId: "eip155:1",
          txHash: "0xcollision",
          correlationId: "corr-eth",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eip155:8453", // Different chain!
          txHash: "0xcollision",
          from: "0xsender",
          to: "0xreceiver",
          amount: "100000000",
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const results = matcher.match(entries, events);
      expect(results.some((r) => r.status === "missing-chain" && r.chainId === "eip155:1")).toBe(true);
      expect(results.some((r) => r.status === "missing-ledger" && r.chainId === "eip155:8453")).toBe(true);
      expect(results.some((r) => r.status === "matched")).toBe(false);
    });

    it("detects an extra unauthorized leg in a multi-transfer tx even for a double-entry pair", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "e-debit",
          accountId: "expense",
          type: "debit",
          money: usdc("100.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          chainId: "eip155:1",
          txHash: "0xmultileg",
          correlationId: "corr-1",
        },
        {
          id: "e-credit",
          accountId: "cash",
          type: "credit",
          money: usdc("100.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          chainId: "eip155:1",
          txHash: "0xmultileg",
          correlationId: "corr-1",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eip155:1",
          txHash: "0xmultileg",
          from: "0xtreasury",
          to: "0xvendor",
          amount: "100000000", // Authorized leg
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
        {
          chainId: "eip155:1",
          txHash: "0xmultileg",
          from: "0xtreasury",
          to: "0xattacker",
          amount: "100000000", // Unauthorized second leg with identical symbol & amount!
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const results = matcher.match(entries, events);
      const matched = results.filter((r) => r.status === "matched");
      const missingLedger = results.filter((r) => r.status === "missing-ledger");
      expect(matched).toHaveLength(2); // debit + credit paired to leg 0
      expect(missingLedger).toHaveLength(1); // unauthorized leg 1 surfaced!
      expect(missingLedger[0]!.chainAmount).toBe("100000000");
    });

    it("reconciles two distinct double-entry transactions batched in one txHash cleanly", () => {
      const entries: ReconcilableLedgerEntry[] = [
        {
          id: "e1-d",
          accountId: "expense",
          type: "debit",
          money: usdc("100.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          chainId: "eip155:1",
          txHash: "0xbatch2",
          correlationId: "corr-a",
        },
        {
          id: "e1-c",
          accountId: "cash",
          type: "credit",
          money: usdc("100.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          chainId: "eip155:1",
          txHash: "0xbatch2",
          correlationId: "corr-a",
        },
        {
          id: "e2-d",
          accountId: "expense",
          type: "debit",
          money: usdc("250.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          chainId: "eip155:1",
          txHash: "0xbatch2",
          correlationId: "corr-b",
        },
        {
          id: "e2-c",
          accountId: "cash",
          type: "credit",
          money: usdc("250.000000"),
          timestamp: "2024-01-01T00:00:00Z",
          chainId: "eip155:1",
          txHash: "0xbatch2",
          correlationId: "corr-b",
        },
      ];
      const events: ReconcilableChainEvent[] = [
        {
          chainId: "eip155:1",
          txHash: "0xbatch2",
          from: "0xtreasury",
          to: "0xvendor2",
          amount: "250000000", // Intentionally reversed order vs entries
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
        {
          chainId: "eip155:1",
          txHash: "0xbatch2",
          from: "0xtreasury",
          to: "0xvendor1",
          amount: "100000000",
          decimals: 6,
          symbol: "USDC",
          timestamp: "2024-01-01T00:00:00Z",
        },
      ];

      const results = matcher.match(entries, events);
      expect(results).toHaveLength(4);
      expect(results.every((r) => r.status === "matched")).toBe(true);
    });
  });
});
