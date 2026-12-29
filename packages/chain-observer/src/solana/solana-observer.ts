// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Solana Observer — Read-only Solana chain observer.
 *
 * Uses @solana/web3.js for all chain interactions.
 * Supports Solana mainnet-beta and devnet.
 *
 * Capabilities:
 * - Native SOL balance (in lamports, 9 decimals)
 * - SPL token balance discovery and querying
 * - Transfer history scanning (native SOL + SPL tokens)
 *
 * Non-capabilities (by design):
 * - No signing
 * - No transaction submission
 * - No account creation
 * - No state modification
 *
 * Solana-specific notes:
 * - SOL amounts are in lamports (1 SOL = 1,000,000,000 lamports)
 * - SPL tokens use associated token accounts
 * - Commitment levels control freshness vs. safety trade-off
 * - Slots are Solana's equivalent of blocks
 */

import {
  Connection,
  PublicKey,
  type Commitment,
  type Finality,
  type ParsedTransactionWithMeta,
} from "@solana/web3.js";
import type { SolanaCommitment, Telemetry } from "@attestia/types";
import { NOOP_TELEMETRY } from "@attestia/types";
import type {
  ChainObserver,
  ObserverConfig,
  BalanceQuery,
  BalanceResult,
  TokenBalanceQuery,
  TokenBalance,
  TransferQuery,
  TransferEvent,
  ConnectionStatus,
} from "../observer.js";
import type { ChainProfile } from "../finality.js";
import type { RpcRetryConfig } from "../observer.js";
import { ObserverError, classifyRpcError, toObserverError } from "../errors.js";
import {
  DEFAULT_SOLANA_RPC_CONFIG,
  type SolanaRpcConfig,
} from "./rpc-config.js";
import { withRetry } from "../retry.js";

// =============================================================================
// Solana Observer
// =============================================================================

/**
 * @solana/web3.js v3 returns slots, balances, block times and the numbers inside
 * jsonParsed instructions (such as tokenAmount.decimals) as bigint, and bigint
 * does not survive JSON.stringify. The observer's public shapes carry slots and
 * decimals as numbers, and a number above Number.MAX_SAFE_INTEGER loses precision
 * silently. Narrow at the boundary and fail closed: a value outside the safe
 * integer range raises an ObserverError with code RPC_ERROR instead of being
 * rounded into an output.
 */
function toSafeNumber(value: bigint | number, chainId: string): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || (typeof value === "bigint" && BigInt(n) !== value)) {
    throw new ObserverError({
      code: "RPC_ERROR",
      chainId,
      message: `Solana RPC returned ${String(value)}, which is outside the safe integer range (2^53 - 1).`,
      hint: "The endpoint returned a value this observer cannot represent exactly. Check the RPC endpoint and the request.",
    });
  }
  return n;
}

export class SolanaObserver implements ChainObserver {
  readonly chainId: string;
  private connection: Connection | null = null;
  private readonly config: ObserverConfig;
  private readonly profile: ChainProfile | undefined;
  private readonly rpcConfig: SolanaRpcConfig;
  private readonly telemetry: Telemetry;
  private readonly retryConfig: RpcRetryConfig;

  constructor(config: ObserverConfig) {
    if (!config.chain.chainId.startsWith("solana:")) {
      throw new Error(
        `SolanaObserver: expected Solana chain ID (solana:*), got '${config.chain.chainId}'`,
      );
    }
    this.chainId = config.chain.chainId;
    this.config = config;
    this.profile = config.profile;
    this.telemetry = config.telemetry ?? NOOP_TELEMETRY;

    // Build RPC config from profile commitment level or defaults
    const commitment: SolanaCommitment =
      config.profile?.finality?.commitmentLevel ?? DEFAULT_SOLANA_RPC_CONFIG.commitment;
    this.rpcConfig = {
      ...DEFAULT_SOLANA_RPC_CONFIG,
      commitment,
      timeoutMs: config.timeoutMs ?? DEFAULT_SOLANA_RPC_CONFIG.timeoutMs,
    };

    // PB-WCO-001: route Solana through the SAME shared retry discipline as EVM
    // and XRPL. An explicit ObserverConfig.retry wins; otherwise honor the
    // existing Solana RPC config (which itself defaults to 3 retries / 1s delay),
    // so behavior is unchanged where no override is supplied.
    this.retryConfig = config.retry ?? {
      maxRetries: this.rpcConfig.maxRetries,
      delayMs: this.rpcConfig.retryDelayMs,
    };
  }

  async connect(): Promise<void> {
    this.connection = new Connection(this.config.rpcUrl, {
      commitment: this.rpcConfig.commitment as Commitment,
      confirmTransactionInitialTimeout: this.rpcConfig.timeoutMs,
    });
  }

  async disconnect(): Promise<void> {
    this.connection = null;
  }

  async getStatus(): Promise<ConnectionStatus> {
    const now = new Date().toISOString();
    if (!this.connection) {
      return {
        chainId: this.chainId,
        connected: false,
        checkedAt: now,
        error: "SolanaObserver: not connected. Call connect() before querying.",
        errorCode: "NOT_CONNECTED",
      };
    }

    let slot: number;
    try {
      slot = toSafeNumber(
        await this.connection.getSlot(this.rpcConfig.commitment as Commitment),
        this.chainId,
      );
    } catch (err) {
      // Core liveness probe failed → genuinely disconnected. Surface the reason
      // and a classified code (D3-B-002). A health probe must not throw.
      return {
        chainId: this.chainId,
        connected: false,
        checkedAt: now,
        error: err instanceof Error ? err.message : String(err),
        errorCode: classifyRpcError(err),
      };
    }

    const status: ConnectionStatus = {
      chainId: this.chainId,
      connected: true,
      latestBlock: slot,
      checkedAt: now,
    };

    // If profile has finality config, also fetch finalized slot. D3-B-009: a
    // finalized-slot failure degrades to "connected, finality unknown" — never
    // "disconnected" (liveness was already proven via getSlot above).
    if (this.profile?.finality) {
      try {
        const finalizedSlot = await this.connection.getSlot("finalized");
        return {
          ...status,
          finalizedBlock: toSafeNumber(finalizedSlot, this.chainId),
        };
      } catch (err) {
        // Finalized slot unavailable — stay connected, report finality unknown.
        return {
          ...status,
          error: `finality unknown: ${err instanceof Error ? err.message : String(err)}`,
          errorCode: classifyRpcError(err),
        };
      }
    }

    return status;
  }

  async getBalance(query: BalanceQuery): Promise<BalanceResult> {
    const connection = this.requireConnection();
    const pubkey = new PublicKey(query.address);

    // Use query-level finality override or default from RPC config
    const commitment: Commitment =
      (query.finality ?? this.rpcConfig.commitment) as Commitment;

    const [balance, slot] = await this.runRpc("getBalance", () =>
      Promise.all([
        connection.getBalance(pubkey, commitment),
        connection.getSlot(commitment),
      ]),
    );

    return {
      chainId: this.chainId,
      address: query.address,
      balance: balance.toString(),
      decimals: 9, // SOL uses lamports (9 decimals)
      symbol: "SOL",
      atBlock: toSafeNumber(slot, this.chainId),
      observedAt: new Date().toISOString(),
    };
  }

  async getTokenBalance(query: TokenBalanceQuery): Promise<TokenBalance> {
    const connection = this.requireConnection();
    const ownerPubkey = new PublicKey(query.address);
    const mintPubkey = new PublicKey(query.token);

    // Find token accounts for this owner + mint combination
    const response = await this.runRpc("getTokenBalance", () =>
      connection.getParsedTokenAccountsByOwner(ownerPubkey, { mint: mintPubkey }),
    );

    if (response.value.length === 0) {
      return {
        chainId: this.chainId,
        address: query.address,
        token: query.token,
        symbol: query.token.slice(0, 8), // Use truncated mint as fallback symbol
        balance: "0",
        decimals: 0,
        observedAt: new Date().toISOString(),
      };
    }

    // Use the first token account (usually the associated token account)
    const tokenAccount = response.value[0]!;
    const parsed = tokenAccount.account.data.parsed as {
      info: {
        tokenAmount: { amount: string; decimals: bigint | number; uiAmountString: string };
      };
    };

    const tokenAmount = parsed.info.tokenAmount;

    return {
      chainId: this.chainId,
      address: query.address,
      token: query.token,
      symbol: `SPL:${query.token}`, // Full mint address — avoids misleading truncated hash
      balance: tokenAmount.amount,
      decimals: toSafeNumber(tokenAmount.decimals, this.chainId),
      observedAt: new Date().toISOString(),
    };
  }

  async getTransfers(query: TransferQuery): Promise<readonly TransferEvent[]> {
    const connection = this.requireConnection();
    const pubkey = new PublicKey(query.address);

    // Use query-level finality override or default from RPC config.
    // getSignaturesForAddress and getParsedTransactions require Finality
    // ('confirmed' | 'finalized'), not Commitment (which also includes 'processed').
    const rawCommitment = query.finality ?? this.rpcConfig.commitment;
    const finality: Finality =
      rawCommitment === "processed" ? "confirmed" : rawCommitment as Finality;

    // Get recent transaction signatures for this address
    const signatures = await this.runRpc("getTransfers", () =>
      connection.getSignaturesForAddress(pubkey, { limit: query.limit ?? 100 }, finality),
    );

    if (signatures.length === 0) {
      return [];
    }

    // Fetch full parsed transactions
    const txHashes = signatures.map((s) => s.signature);
    const transactions = await this.runRpc("getTransfers", () =>
      connection.getParsedTransactions(txHashes, { commitment: finality, maxSupportedTransactionVersion: 0 }),
    );

    const events: TransferEvent[] = [];
    const now = new Date().toISOString();

    for (let i = 0; i < transactions.length; i++) {
      const sig = signatures[i]!;
      // Fail closed: skip failed transactions flagged at the signature level.
      if (sig.err !== undefined && sig.err !== null) continue;

      const tx = transactions[i];
      // Fail closed: only emit transfers from transactions whose execution
      // metadata explicitly reports success (`meta.err === null`).
      if (!tx || !tx.meta || tx.meta.err !== null) continue;

      const transferEvents = this.extractTransfers(tx, sig.signature, query, now);
      events.push(...transferEvents);
    }

    // Sort by slot ascending
    events.sort((a, b) => a.blockNumber - b.blockNumber);

    // Apply limit
    if (query.limit !== undefined && events.length > query.limit) {
      return events.slice(0, query.limit);
    }

    return events;
  }

  // ===========================================================================
  // Private helpers
  // ===========================================================================

  private requireConnection(): Connection {
    if (!this.connection) {
      const err = new ObserverError({
        code: "NOT_CONNECTED",
        chainId: this.chainId,
        message: "SolanaObserver: not connected. Call connect() before querying.",
        hint: "Call connect() and await it before issuing queries.",
      });
      this.emitRpcFailure("NOT_CONNECTED");
      throw err;
    }
    return this.connection;
  }

  /**
   * Emit a structured `rpc` failure telemetry event with low-cardinality
   * attributes (`chainId`, `code`). Never throws.
   */
  private emitRpcFailure(code: string): void {
    try {
      this.telemetry.record({
        package: "@attestia/chain-observer",
        op: "rpc",
        level: "error",
        outcome: "failed",
        attributes: { chainId: this.chainId, code },
      });
    } catch {
      /* observability must never throw into the caller */
    }
  }

  /**
   * Emit a structured `rpc.retry` event (outcome `"degraded"`, level `warn`)
   * when a transient Solana RPC failure is about to be retried (PB-WCO-004).
   * Previously Solana retried silently — this restores the early-warning window
   * for a degrading endpoint (rising retry rate per chain) that EVM/XRPL now
   * also emit. Low-cardinality attributes only (`chainId`, `code`, `attempt`).
   * Never throws.
   */
  private emitRpcRetry(code: string, attempt: number): void {
    try {
      this.telemetry.record({
        package: "@attestia/chain-observer",
        op: "rpc.retry",
        level: "warn",
        outcome: "degraded",
        attributes: { chainId: this.chainId, code, attempt },
        message: `SolanaObserver: retrying transient RPC failure (${code}) on ${this.chainId}, attempt ${attempt}`,
      });
    } catch {
      /* observability must never throw into the caller */
    }
  }

  /**
   * Run a Solana RPC operation under the shared retry-with-backoff discipline
   * (PB-WCO-001): transient classified failures (RATE_LIMITED / RPC_TIMEOUT /
   * RPC_UNREACHABLE) are retried, all other classes fail closed immediately. The
   * FINAL failure (after retries are exhausted) is classified and re-thrown as a
   * structured {@link ObserverError} with a `rpc` failure event (D3-B-003); each
   * retry emits an `rpc.retry` event (PB-WCO-004).
   *
   * @param context Operation name for the error message (e.g. "getBalance").
   * @param fn The raw RPC call (web3.js) to execute — retry is applied here.
   */
  private async runRpc<T>(context: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await withRetry(fn, {
        maxRetries: this.retryConfig.maxRetries,
        delayMs: this.retryConfig.delayMs,
        onRetry: ({ attempt, code }) => this.emitRpcRetry(code, attempt),
      });
    } catch (err) {
      const observerError = toObserverError(err, `SolanaObserver.${context}`, this.chainId);
      this.emitRpcFailure(observerError.code);
      throw observerError;
    }
  }

  /**
   * Extract transfer events from a parsed Solana transaction.
   * Handles both native SOL transfers and SPL token transfers.
   */
  private extractTransfers(
    tx: ParsedTransactionWithMeta,
    signature: string,
    query: TransferQuery,
    observedAt: string,
  ): TransferEvent[] {
    const events: TransferEvent[] = [];
    const slot = toSafeNumber(tx.slot, this.chainId);
    const timestamp = tx.blockTime
      ? new Date(Number(tx.blockTime) * 1000).toISOString()
      : observedAt;

    // Extract instructions
    const instructions = tx.transaction.message.instructions;
    for (const ix of instructions) {
      // Parsed instructions have a "parsed" field
      if (!("parsed" in ix) || typeof ix.parsed !== "object" || ix.parsed === null) continue;

      const parsed = ix.parsed as Record<string, unknown>;
      const program = ix.program as string | undefined;
      const type = parsed.type as string | undefined;
      const info = parsed.info as Record<string, unknown> | undefined;

      if (!info) continue;

      if (program === "system" && type === "transfer") {
        // Native SOL transfer
        const from = info.source as string;
        const to = info.destination as string;
        const amount = String(info.lamports ?? "0");

        if (!this.matchesDirection(from, to, query.address, query.direction)) continue;
        if (query.token) continue; // Token filter set but this is native

        events.push({
          chainId: this.chainId,
          txHash: signature,
          blockNumber: slot,
          from,
          to,
          amount,
          decimals: 9,
          symbol: "SOL",
          timestamp,
          observedAt,
        });
      } else if (
        (program === "spl-token" || program === "spl-token-2022") &&
        (type === "transfer" || type === "transferChecked")
      ) {
        // SPL token transfer
        const from = (info.authority ?? info.source) as string;
        const to = info.destination as string;
        const amount = type === "transferChecked"
          ? String((info.tokenAmount as { amount: string })?.amount ?? "0")
          : String(info.amount ?? "0");
        const decimals = type === "transferChecked"
          ? toSafeNumber((info.tokenAmount as { decimals: bigint | number })?.decimals ?? 0, this.chainId)
          : 0;
        const mint = info.mint as string | undefined;

        if (!this.matchesDirection(from, to, query.address, query.direction)) continue;
        if (query.token && mint !== query.token) continue;

        events.push({
          chainId: this.chainId,
          txHash: signature,
          blockNumber: slot,
          from,
          to,
          amount,
          decimals,
          symbol: mint !== undefined ? `SPL:${mint}` : "SPL",
          ...(mint !== undefined ? { token: mint } : {}),
          timestamp,
          observedAt,
        });
      }
    }

    return events;
  }

  /**
   * Check if a transfer matches the direction filter.
   */
  private matchesDirection(
    from: string,
    to: string,
    address: string,
    direction?: "incoming" | "outgoing" | "both",
  ): boolean {
    if (!direction || direction === "both") return true;
    if (direction === "incoming") return to === address;
    if (direction === "outgoing") return from === address;
    return true;
  }
}
