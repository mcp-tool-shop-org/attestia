// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Intent ↔ Chain Matcher
 *
 * Matches vault intent executions to on-chain transfer events.
 * This verifies that what the vault says was executed actually
 * appeared on-chain.
 *
 * Detects:
 * - Executed intents with no matching on-chain event
 * - Amount mismatches between intent and chain
 * - Chain events that don't correspond to any known intent
 */

import { parseAmount, formatAmount } from "@attestia/ledger";
import { makeDiscrepancy } from "./discrepancy.js";
import type { Discrepancy } from "./discrepancy.js";
import type {
  IntentChainMatch,
  ReconcilableIntent,
  ReconcilableChainEvent,
} from "./types.js";

interface IndexedChainEvent {
  readonly event: ReconcilableChainEvent;
  readonly index: number;
}

function chainTxKey(chainId: string, txHash: string): string {
  return `${chainId}\0${txHash}`;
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

export class IntentChainMatcher {
  /**
   * Match intents against on-chain events.
   *
   * Strategy:
   * 1. Index chain events by `(chainId, txHash)` (with `txHash`-only fallback
   *    when an intent omits `chainId`)
   * 2. Track per-leg consumption by event index so multi-transfer transactions
   *    never hide extra unauthorized legs and duplicate intents cannot reuse a
   *    single transfer leg
   * 3. Compare amounts
   * 4. Emit an individual `missing-intent` finding for every unconsumed leg
   */
  match(
    intents: readonly ReconcilableIntent[],
    chainEvents: readonly ReconcilableChainEvent[],
  ): readonly IntentChainMatch[] {
    const results: IntentChainMatch[] = [];

    // Index chain events by (chainId, txHash) and by txHash fallback
    const byChainAndTx = new Map<string, IndexedChainEvent[]>();
    const byTxHash = new Map<string, IndexedChainEvent[]>();
    const consumedIndices = new Set<number>();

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

    // Match executed intents to chain events
    for (const intent of intents) {
      // Only match intents that have been executed and have a txHash
      if (!intent.txHash) continue;

      const candidates =
        intent.chainId !== undefined
          ? byChainAndTx.get(chainTxKey(intent.chainId, intent.txHash))
          : byTxHash.get(intent.txHash);

      const unconsumed = candidates?.filter((c) => !consumedIndices.has(c.index)) ?? [];

      if (unconsumed.length === 0) {
        const chainSuffix =
          intent.chainId !== undefined ? ` on chain ${intent.chainId}` : "";
        const msg =
          `Intent ${intent.id} executed with txHash ${intent.txHash}${chainSuffix} but no on-chain event found`;
        results.push({
          intentId: intent.id,
          txHash: intent.txHash,
          ...(intent.chainId ? { chainId: intent.chainId } : {}),
          status: "missing-chain",
          ...(intent.amount ? { intentAmount: intent.amount } : {}),
          discrepancies: [msg],
          structuredDiscrepancies: [
            makeDiscrepancy("MISSING_CHAIN", "presence", msg),
          ],
        });
        continue;
      }

      // Verify amount if both sides have one
      if (intent.amount) {
        const intentRaw = parseAmount(intent.amount.amount, intent.amount.decimals);
        const sameSymbol = unconsumed.filter(
          (c) => c.event.symbol === intent.amount!.currency,
        );

        if (sameSymbol.length === 0) {
          const chosen = unconsumed[0]!;
          consumedIndices.add(chosen.index);
          const expected = intent.amount.currency;
          const actual = chosen.event.symbol;
          const msg = `Currency mismatch: intent=${expected} chain=${actual}`;
          results.push({
            intentId: intent.id,
            txHash: intent.txHash,
            chainId: chosen.event.chainId,
            status: "amount-mismatch",
            intentAmount: intent.amount,
            chainAmount: chosen.event.amount,
            chainDecimals: chosen.event.decimals,
            discrepancies: [msg],
            structuredDiscrepancies: [
              makeDiscrepancy("CURRENCY_MISMATCH", "currency", msg, { expected, actual }),
            ],
          });
          continue;
        }

        // Prefer an unconsumed same-symbol leg whose amount matches exactly
        // (deterministic leg selection for batched multi-transfer transactions).
        const chosen =
          sameSymbol.find((c) =>
            amountsMatchCrossDecimal(intentRaw, intent.amount!.decimals, c.event),
          ) ?? sameSymbol[0]!;
        consumedIndices.add(chosen.index);
        const matchingEvent = chosen.event;

        // A-REC-003: chain amounts are untrusted strings. A malformed value would
        // make BigInt() throw a SyntaxError that, uncaught, aborts the WHOLE
        // reconciliation batch. Validate before converting; on failure flag this
        // single match and continue so one bad event cannot poison the batch.
        if (!/^-?\d+$/.test(matchingEvent.amount)) {
          const expected = formatAmount(intentRaw, intent.amount.decimals);
          const actual = matchingEvent.amount;
          const msg =
            `Invalid chain amount: intent=${expected} ` +
            `chain="${actual}" (not an integer string)`;
          results.push({
            intentId: intent.id,
            txHash: intent.txHash,
            chainId: matchingEvent.chainId,
            status: "amount-mismatch",
            intentAmount: intent.amount,
            chainAmount: matchingEvent.amount,
            chainDecimals: matchingEvent.decimals,
            discrepancies: [msg],
            structuredDiscrepancies: [
              makeDiscrepancy("AMOUNT_MISMATCH", "amount", msg, { expected, actual }),
            ],
          });
          continue;
        }

        const chainRaw = BigInt(matchingEvent.amount);

        const discrepancies: string[] = [];
        const structuredDiscrepancies: Discrepancy[] = [];
        let amountMatches: boolean;

        if (intent.amount.decimals === matchingEvent.decimals) {
          amountMatches = intentRaw === chainRaw;
          if (!amountMatches) {
            const expected = formatAmount(intentRaw, intent.amount.decimals);
            const actual = formatAmount(chainRaw, matchingEvent.decimals);
            const msg = `Amount mismatch: intent=${expected} chain=${actual}`;
            discrepancies.push(msg);
            structuredDiscrepancies.push(
              makeDiscrepancy("AMOUNT_MISMATCH", "amount", msg, { expected, actual }),
            );
          }
        } else {
          const maxDec = Math.max(intent.amount.decimals, matchingEvent.decimals);
          const iNorm = intentRaw * 10n ** BigInt(maxDec - intent.amount.decimals);
          const cNorm = chainRaw * 10n ** BigInt(maxDec - matchingEvent.decimals);
          amountMatches = iNorm === cNorm;
          if (!amountMatches) {
            const expected = formatAmount(intentRaw, intent.amount.decimals);
            const actual = formatAmount(chainRaw, matchingEvent.decimals);
            const msg = `Amount mismatch (cross-decimal): intent=${expected} chain=${actual}`;
            discrepancies.push(msg);
            structuredDiscrepancies.push(
              makeDiscrepancy("AMOUNT_MISMATCH", "amount", msg, { expected, actual }),
            );
          }
        }

        results.push({
          intentId: intent.id,
          txHash: intent.txHash,
          chainId: matchingEvent.chainId,
          status: amountMatches ? "matched" : "amount-mismatch",
          intentAmount: intent.amount,
          chainAmount: matchingEvent.amount,
          chainDecimals: matchingEvent.decimals,
          discrepancies,
          structuredDiscrepancies,
        });
      } else {
        // Intent has no amount — consume one matching chain event leg
        const chosen = unconsumed[0]!;
        consumedIndices.add(chosen.index);
        results.push({
          intentId: intent.id,
          txHash: intent.txHash,
          chainId: chosen.event.chainId,
          status: "matched",
          chainAmount: chosen.event.amount,
          chainDecimals: chosen.event.decimals,
          discrepancies: [],
          structuredDiscrepancies: [],
        });
      }
    }

    // Flag EVERY unconsumed on-chain transfer leg that corresponds to no
    // declared/approved intent (per-leg tracking catches extra unauthorized
    // transfers hidden inside a multi-transfer transaction).
    for (let i = 0; i < chainEvents.length; i++) {
      if (consumedIndices.has(i)) continue;
      const event = chainEvents[i]!;

      const msg =
        `Chain event ${event.txHash} on ${event.chainId} (${event.amount} ${event.symbol}) has no matching intent`;
      results.push({
        intentId: "", // no intent declared this transfer
        txHash: event.txHash,
        chainId: event.chainId,
        status: "missing-intent",
        chainAmount: event.amount,
        chainDecimals: event.decimals,
        discrepancies: [msg],
        structuredDiscrepancies: [
          makeDiscrepancy("MISSING_INTENT", "presence", msg),
        ],
      });
    }

    return results;
  }
}
