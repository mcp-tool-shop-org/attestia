// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Ledger ↔ Chain Matcher
 *
 * Matches ledger entries to on-chain transfer events using txHash.
 *
 * Detects:
 * - Ledger entries with txHash but no matching on-chain event
 * - On-chain events with no matching ledger entry
 * - Amount mismatches between ledger and chain
 */

import { parseAmount, formatAmount } from "@attestia/ledger";
import { preventDoubleCounting } from "./cross-chain-rules.js";
import { makeDiscrepancy } from "./discrepancy.js";
import type { Discrepancy } from "./discrepancy.js";
import type { CrossChainEvent } from "./cross-chain-rules.js";
import type {
  LedgerChainMatch,
  ReconcilableLedgerEntry,
  ReconcilableChainEvent,
} from "./types.js";

interface IndexedChainEvent {
  readonly event: ReconcilableChainEvent;
  readonly index: number;
}

function chainTxKey(chainId: string, txHash: string): string {
  return `${chainId}\0${txHash}`;
}

function doubleEntryPairKey(
  entry: ReconcilableLedgerEntry,
  side: "debit" | "credit",
): string {
  return [
    entry.correlationId,
    entry.chainId ?? "",
    entry.txHash ?? "",
    entry.money.currency,
    entry.money.amount,
    String(entry.money.decimals),
    side,
  ].join("\0");
}

function amountsMatchCrossDecimal(
  expectedRaw: bigint,
  expectedDecimals: number,
  event: ReconcilableChainEvent,
): boolean {
  if (!/^-?\d+$/.test(event.amount)) return false;
  const chainRaw = BigInt(event.amount);
  if (expectedDecimals === event.decimals) {
    return expectedRaw === chainRaw;
  }
  const maxDec = Math.max(expectedDecimals, event.decimals);
  const eNorm = expectedRaw * 10n ** BigInt(maxDec - expectedDecimals);
  const cNorm = chainRaw * 10n ** BigInt(maxDec - event.decimals);
  return eNorm === cNorm;
}

export class LedgerChainMatcher {
  /**
   * Match ledger entries against on-chain events.
   *
   * Strategy:
   * 1. Index chain events by `(chainId, txHash)` (with `txHash`-only fallback
   *    when a ledger entry omits `chainId`)
   * 2. Track per-leg consumption by event index while allowing paired
   *    debit/credit double-entry legs sharing the same correlationId, tx, and
   *    money to reference their single underlying transfer leg without consuming
   *    additional unauthorized transfers in the same transaction
   * 3. Compare amounts (converting chain amounts from raw to same decimal basis)
   * 4. Emit an individual `missing-ledger` finding for every unconsumed leg
   */
  match(
    ledgerEntries: readonly ReconcilableLedgerEntry[],
    chainEvents: readonly ReconcilableChainEvent[],
  ): readonly LedgerChainMatch[] {
    const results: LedgerChainMatch[] = [];

    // Index chain events by (chainId, txHash) and by txHash fallback
    const byChainAndTx = new Map<string, IndexedChainEvent[]>();
    const byTxHash = new Map<string, IndexedChainEvent[]>();
    const consumedIndices = new Set<number>();
    // Maps a double-entry leg signature to event indices already consumed by
    // one side (debit/credit) so the offsetting leg of the same transaction
    // reuses that same transfer leg instead of consuming an extra transfer.
    const pairedLegPool = new Map<string, number[]>();

    for (let i = 0; i < chainEvents.length; i++) {
      const event = chainEvents[i]!;
      const indexed: IndexedChainEvent = { event, index: i };

      const key = chainTxKey(event.chainId, event.txHash);
      const chainList = byChainAndTx.get(key) ?? [];
      chainList.push(indexed);
      byChainAndTx.set(key, chainList);

      const txList = byTxHash.get(event.txHash) ?? [];
      txList.push(indexed);
      byTxHash.set(event.txHash, txList);
    }

    // Match ledger entries to chain events
    for (const entry of ledgerEntries) {
      if (!entry.txHash) continue; // Only match entries that reference a chain tx

      const oppositeSide = entry.type === "debit" ? "credit" : "debit";
      const oppositePool = pairedLegPool.get(doubleEntryPairKey(entry, oppositeSide));
      let chosen: IndexedChainEvent | undefined;
      let pairedWithOpposite = false;

      if (oppositePool && oppositePool.length > 0) {
        const sharedIndex = oppositePool.shift()!;
        chosen = { event: chainEvents[sharedIndex]!, index: sharedIndex };
        pairedWithOpposite = true;
      }

      if (!chosen) {
        const candidates =
          entry.chainId !== undefined
            ? byChainAndTx.get(chainTxKey(entry.chainId, entry.txHash))
            : byTxHash.get(entry.txHash);

        const unconsumed = candidates?.filter((c) => !consumedIndices.has(c.index)) ?? [];

        if (unconsumed.length === 0) {
          const chainSuffix =
            entry.chainId !== undefined ? ` on chain ${entry.chainId}` : "";
          const msg =
            `Ledger entry ${entry.id} references txHash ${entry.txHash}${chainSuffix} but no on-chain event found`;
          results.push({
            correlationId: entry.correlationId,
            txHash: entry.txHash,
            ...(entry.chainId !== undefined ? { chainId: entry.chainId } : {}),
            status: "missing-chain",
            ledgerAmount: entry.money,
            discrepancies: [msg],
            structuredDiscrepancies: [
              makeDiscrepancy("MISSING_CHAIN", "presence", msg),
            ],
          });
          continue;
        }

        const ledgerRaw = parseAmount(entry.money.amount, entry.money.decimals);
        const sameSymbol = unconsumed.filter(
          (c) => c.event.symbol === entry.money.currency,
        );

        if (sameSymbol.length === 0) {
          chosen = unconsumed[0]!;
        } else {
          chosen =
            sameSymbol.find((c) =>
              amountsMatchCrossDecimal(ledgerRaw, entry.money.decimals, c.event),
            ) ?? sameSymbol[0]!;
        }

        consumedIndices.add(chosen.index);
        const ownKey = doubleEntryPairKey(entry, entry.type);
        const ownPool = pairedLegPool.get(ownKey) ?? [];
        ownPool.push(chosen.index);
        pairedLegPool.set(ownKey, ownPool);
      }

      const matchingEvent = chosen.event;

      if (matchingEvent.symbol !== entry.money.currency) {
        const expected = entry.money.currency;
        const actual = matchingEvent.symbol;
        const msg = `Currency mismatch: ledger=${expected} chain=${actual}`;
        results.push({
          correlationId: entry.correlationId,
          txHash: entry.txHash,
          chainId: matchingEvent.chainId,
          status: "amount-mismatch",
          ledgerAmount: entry.money,
          chainAmount: matchingEvent.amount,
          chainDecimals: matchingEvent.decimals,
          discrepancies: [msg],
          structuredDiscrepancies: [
            makeDiscrepancy("CURRENCY_MISMATCH", "currency", msg, { expected, actual }),
          ],
        });
        continue;
      }

      // A-REC-003: chain amounts are untrusted strings. A malformed value would
      // make BigInt() throw a SyntaxError that, uncaught, aborts the WHOLE
      // reconciliation batch. Validate before converting; on failure flag this
      // single match and continue so one bad event cannot poison the batch.
      if (!/^-?\d+$/.test(matchingEvent.amount)) {
        const expected = formatAmount(
          parseAmount(entry.money.amount, entry.money.decimals),
          entry.money.decimals,
        );
        const actual = matchingEvent.amount;
        const msg =
          `Invalid chain amount: ledger=${expected} ` +
          `chain="${actual}" (not an integer string)`;
        results.push({
          correlationId: entry.correlationId,
          txHash: entry.txHash,
          chainId: matchingEvent.chainId,
          status: "amount-mismatch",
          ledgerAmount: entry.money,
          chainAmount: matchingEvent.amount,
          chainDecimals: matchingEvent.decimals,
          discrepancies: [msg],
          structuredDiscrepancies: [
            makeDiscrepancy("AMOUNT_MISMATCH", "amount", msg, { expected, actual }),
          ],
        });
        continue;
      }

      // Compare amounts
      const ledgerRaw = parseAmount(entry.money.amount, entry.money.decimals);
      // Chain amount is already in smallest unit (wei/drops)
      const chainRaw = BigInt(matchingEvent.amount);

      const discrepancies: string[] = [];
      const structuredDiscrepancies: Discrepancy[] = [];
      const sameDecimals = entry.money.decimals === matchingEvent.decimals;

      let amountMatches: boolean;
      if (sameDecimals) {
        amountMatches = ledgerRaw === chainRaw;
        if (!amountMatches) {
          const expected = formatAmount(ledgerRaw, entry.money.decimals);
          const actual = formatAmount(chainRaw, matchingEvent.decimals);
          const msg = `Amount mismatch: ledger=${expected} chain=${actual}`;
          discrepancies.push(msg);
          structuredDiscrepancies.push(
            makeDiscrepancy("AMOUNT_MISMATCH", "amount", msg, { expected, actual }),
          );
        }
      } else {
        // Different decimal bases — normalize to the higher precision
        const maxDec = Math.max(entry.money.decimals, matchingEvent.decimals);
        const lNorm = ledgerRaw * 10n ** BigInt(maxDec - entry.money.decimals);
        const cNorm = chainRaw * 10n ** BigInt(maxDec - matchingEvent.decimals);
        amountMatches = lNorm === cNorm;
        if (!amountMatches) {
          const expected = formatAmount(ledgerRaw, entry.money.decimals);
          const actual = formatAmount(chainRaw, matchingEvent.decimals);
          const msg =
            `Amount mismatch (cross-decimal): ledger=${expected} ` +
            `(${entry.money.decimals} dec) chain=${actual} ` +
            `(${matchingEvent.decimals} dec)`;
          discrepancies.push(msg);
          // Values disagree after decimal normalization → a true amount mismatch.
          // The differing bases are surfaced in the message for context.
          structuredDiscrepancies.push(
            makeDiscrepancy("AMOUNT_MISMATCH", "amount", msg, { expected, actual }),
          );
        }
      }

      void pairedWithOpposite;
      results.push({
        correlationId: entry.correlationId,
        txHash: entry.txHash,
        chainId: matchingEvent.chainId,
        status: amountMatches ? "matched" : "amount-mismatch",
        ledgerAmount: entry.money,
        chainAmount: matchingEvent.amount,
        chainDecimals: matchingEvent.decimals,
        discrepancies,
        structuredDiscrepancies,
      });
    }

    // Find every unconsumed on-chain transfer leg (no ledger entry references it)
    for (let i = 0; i < chainEvents.length; i++) {
      if (consumedIndices.has(i)) continue;
      const event = chainEvents[i]!;
      const msg =
        `On-chain event ${event.txHash} on ${event.chainId} (${event.amount} ${event.symbol}) has no matching ledger entry`;
      results.push({
        correlationId: `unmatched:${event.chainId}:${event.txHash}:${i}`,
        txHash: event.txHash,
        chainId: event.chainId,
        status: "missing-ledger",
        chainAmount: event.amount,
        chainDecimals: event.decimals,
        discrepancies: [msg],
        structuredDiscrepancies: [
          makeDiscrepancy("MISSING_LEDGER", "presence", msg),
        ],
      });
    }

    return results;
  }

  /**
   * Match ledger entries against multi-chain events with cross-chain
   * deduplication applied first.
   *
   * This extends `match()` by first removing settlement artifacts
   * (L1 duplicates of L2 events) via `preventDoubleCounting()`,
   * then running the standard matching logic.
   *
   * @param ledgerEntries Ledger entries to match
   * @param chainEvents On-chain events from multiple chains
   * @returns Match results with settlement artifacts excluded
   */
  matchMultiChain(
    ledgerEntries: readonly ReconcilableLedgerEntry[],
    chainEvents: readonly ReconcilableChainEvent[],
  ): {
    readonly matches: readonly LedgerChainMatch[];
    readonly removedSettlementArtifacts: readonly ReconcilableChainEvent[];
  } {
    // Convert to CrossChainEvent for deduplication
    const crossChainEvents: CrossChainEvent[] = chainEvents.map((e) => ({
      chainId: e.chainId,
      txHash: e.txHash,
      blockNumber: 0, // Not used for deduplication
      amount: e.amount,
      symbol: e.symbol,
      from: e.from,
      to: e.to,
      timestamp: e.timestamp,
    }));

    const { kept, removed } = preventDoubleCounting(crossChainEvents);

    // Map kept events back to ReconcilableChainEvent by txHash lookup
    const keptTxHashes = new Set(kept.map((e) => `${e.chainId}:${e.txHash}`));
    const dedupedEvents = chainEvents.filter(
      (e) => keptTxHashes.has(`${e.chainId}:${e.txHash}`),
    );

    // Map removed events back
    const removedTxHashes = new Set(removed.map((e) => `${e.chainId}:${e.txHash}`));
    const removedEvents = chainEvents.filter(
      (e) => removedTxHashes.has(`${e.chainId}:${e.txHash}`),
    );

    return {
      matches: this.match(ledgerEntries, dedupedEvents),
      removedSettlementArtifacts: removedEvents,
    };
  }
}
