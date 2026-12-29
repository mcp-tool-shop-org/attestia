// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * @attestia/ledger — Core Ledger class.
 *
 * Append-only double-entry ledger engine. Once an entry is written,
 * it is permanent. Corrections are new reversing entries.
 *
 * API surface:
 * - registerAccount() — Add an account to the chart
 * - append() — Append a balanced set of entries
 * - getBalance() — Get account balance by ID
 * - getTrialBalance() — Compute the full trial balance
 * - getEntries() — Query entries with optional filters
 * - getEntriesByCorrelation() — Get all entries for a correlation ID
 * - snapshot() — Serialize the entire ledger state
 * - fromSnapshot() — Restore ledger from a snapshot
 *
 * There is NO update(), delete(), or modify(). This is by design.
 */

import type {
  AccountRef,
  LedgerEntry,
  ObservabilityEvent,
  Telemetry,
} from "@attestia/types";
import { NOOP_TELEMETRY } from "@attestia/types";
import { AccountRegistry } from "./accounts.js";
import {
  assertTrialBalanced,
  computeAccountBalance,
  computeTrialBalance,
} from "./balance-calculator.js";
import { validateMoney } from "./money-math.js";
import type {
  AccountBalance,
  AppendOptions,
  AppendResult,
  EntryFilter,
  LedgerAccount,
  LedgerOptions,
  LedgerSnapshot,
  LedgerTransaction,
  TrialBalance,
} from "./types.js";
import { LedgerError } from "./types.js";
import { parseAmount } from "./money-math.js";

/**
 * The single snapshot schema version this build can produce and restore.
 * {@link Ledger.snapshot} stamps it and {@link Ledger.fromSnapshot} asserts it,
 * so a future schema bump becomes a deliberate, versioned migration rather than
 * a silent reinterpretation of an incompatible snapshot (B-LES-003).
 */
export const SUPPORTED_SNAPSHOT_VERSION = 1 as const;

/**
 * Append-only double-entry ledger.
 *
 * Every append must be a balanced set of entries where total debits
 * equal total credits within the same currency. Entries are immutable
 * once appended. The only way to "correct" an entry is to append
 * a reversing entry.
 */
export class Ledger {
  private readonly _accounts: AccountRegistry = new AccountRegistry();
  private readonly _entries: LedgerEntry[] = [];
  private readonly _entryIds: Set<string> = new Set();
  private readonly _transactions: LedgerTransaction[] = [];
  private readonly _currencyDecimals: Map<string, number> = new Map();

  /** Injected telemetry sink (defaults to a no-op; never throws). */
  private readonly _telemetry: Telemetry;

  /**
   * Create a new ledger.
   *
   * @param options - Optional configuration, including an observability sink.
   */
  constructor(options?: LedgerOptions) {
    this._telemetry = options?.telemetry ?? NOOP_TELEMETRY;
  }

  /**
   * Emit a telemetry event tagged with this package. Best-effort and guarded:
   * a misbehaving sink can never break a ledger operation.
   */
  private _emit(event: Omit<ObservabilityEvent, "package">): void {
    try {
      this._telemetry.record({ package: "@attestia/ledger", ...event });
    } catch {
      // Observability must never break the operation it observes.
    }
  }

  // ─── Account Management ──────────────────────────────────────────────

  /**
   * Register a new account in the chart of accounts.
   * Accounts are immutable once registered.
   */
  registerAccount(ref: AccountRef, timestamp?: string): LedgerAccount {
    const ts = timestamp ?? new Date().toISOString();
    return this._accounts.register(ref, ts);
  }

  /**
   * Get an account by ID.
   */
  getAccount(id: string): LedgerAccount | undefined {
    return this._accounts.get(id);
  }

  /**
   * Check if an account exists.
   */
  hasAccount(id: string): boolean {
    return this._accounts.has(id);
  }

  /**
   * Get all registered accounts.
   */
  getAccounts(): readonly LedgerAccount[] {
    return this._accounts.getAll();
  }

  // ─── Core Append (The Only Write Operation) ──────────────────────────

  /**
   * Append a balanced set of ledger entries.
   *
   * Validation rules (fail-closed — all must pass):
   * 1. Entries array must not be empty
   * 2. All entries must share the same correlationId
   * 3. All entry IDs must be unique (globally)
   * 4. All referenced accounts must exist
   * 5. All Money values must be valid
   * 6. All entry amounts must be positive
   * 7. Total debits must equal total credits (per currency)
   *
   * Throws LedgerError if any validation fails.
   */
  append(entries: readonly LedgerEntry[], options?: AppendOptions): AppendResult {
    const appendStart = Date.now();

    // Rule 1: Non-empty
    if (entries.length === 0) {
      throw new LedgerError("EMPTY_TRANSACTION", "Cannot append an empty set of entries");
    }

    // Rule 2: Same correlation ID
    const correlationId = entries[0]!.correlationId;
    for (const entry of entries) {
      if (entry.correlationId !== correlationId) {
        throw new LedgerError(
          "MIXED_CORRELATION_ID",
          `All entries must share the same correlationId. Expected "${correlationId}", got "${entry.correlationId}"`,
        );
      }
    }

    // Rule 3: Unique entry IDs (check against existing AND within batch)
    const batchIds = new Set<string>();
    for (const entry of entries) {
      if (this._entryIds.has(entry.id)) {
        throw new LedgerError(
          "DUPLICATE_ENTRY_ID",
          `Entry ID already exists in ledger: "${entry.id}"`,
        );
      }
      if (batchIds.has(entry.id)) {
        throw new LedgerError(
          "DUPLICATE_ENTRY_ID",
          `Duplicate entry ID within batch: "${entry.id}"`,
        );
      }
      batchIds.add(entry.id);
    }

    // Rule 4: All accounts must exist
    for (const entry of entries) {
      this._accounts.assertExists(entry.accountId);
    }

    // Rule 5: All Money values must be valid
    for (const entry of entries) {
      validateMoney(entry.money);
    }

    // Rule 6: All amounts must be positive
    for (const entry of entries) {
      const scaled = parseAmount(entry.money.amount, entry.money.decimals);
      if (scaled <= 0n) {
        throw new LedgerError(
          "INVALID_AMOUNT",
          `Entry amounts must be positive. Entry "${entry.id}" has amount "${entry.money.amount}"`,
        );
      }
    }

    // Rule 7: Balance check per currency
    this._assertBalanced(entries);

    // All validations passed — append (committed atomically)
    const timestamp = entries[0]!.timestamp;

    for (const entry of entries) {
      this._entries.push(entry);
      this._entryIds.add(entry.id);
      if (!this._currencyDecimals.has(entry.money.currency)) {
        this._currencyDecimals.set(entry.money.currency, entry.money.decimals);
      }
    }

    const transaction: LedgerTransaction = {
      correlationId,
      entries: [...entries],
      timestamp,
      description: options?.description,
    };
    this._transactions.push(transaction);

    this._emit({
      op: "append",
      level: "info",
      outcome: "ok",
      durationMs: Date.now() - appendStart,
      attributes: { entryCount: entries.length },
    });

    return {
      correlationId,
      entryCount: entries.length,
      timestamp,
    };
  }

  /**
   * Assert that debits equal credits within a set of entries, per currency,
   * and that every currency uses a single consistent `decimals` precision
   * both within the transaction and across the ledger's history.
   */
  private _assertBalanced(entries: readonly LedgerEntry[]): void {
    // Group by currency while enforcing consistent decimals per currency
    const currencyTotals = new Map<
      string,
      { debits: bigint; credits: bigint; decimals: number }
    >();

    for (const entry of entries) {
      const { currency, decimals } = entry.money;

      const recordedDecimals = this._currencyDecimals.get(currency);
      if (recordedDecimals !== undefined && recordedDecimals !== decimals) {
        throw new LedgerError(
          "CURRENCY_MISMATCH",
          `Decimal mismatch for currency "${currency}": ledger uses ${String(recordedDecimals)}, got ${String(decimals)}`,
        );
      }

      let totals = currencyTotals.get(currency);
      if (totals === undefined) {
        totals = { debits: 0n, credits: 0n, decimals };
        currencyTotals.set(currency, totals);
      } else if (totals.decimals !== decimals) {
        throw new LedgerError(
          "CURRENCY_MISMATCH",
          `Decimal mismatch for currency "${currency}": ${String(totals.decimals)} vs ${String(decimals)}`,
        );
      }

      const amount = parseAmount(entry.money.amount, decimals);

      if (entry.type === "debit") {
        totals.debits += amount;
      } else {
        totals.credits += amount;
      }
    }

    for (const [currency, totals] of currencyTotals) {
      if (totals.debits !== totals.credits) {
        throw new LedgerError(
          "UNBALANCED_TRANSACTION",
          `Transaction is unbalanced for currency "${currency}": debits=${totals.debits.toString()}, credits=${totals.credits.toString()}`,
        );
      }
    }
  }

  // ─── Query Operations ────────────────────────────────────────────────

  /**
   * Get the balance for a specific account.
   */
  getBalance(accountId: string): AccountBalance {
    return computeAccountBalance(accountId, this._entries, this._accounts);
  }

  /**
   * Compute the full trial balance.
   *
   * Fails closed: because every appended transaction is balance-validated, a
   * self-consistent ledger can never produce an unbalanced trial balance. If it
   * does, that signals corruption, so this method throws
   * `LedgerError("UNBALANCED_TRANSACTION")` rather than returning a
   * `balanced: false` report that a caller might ignore. Use the standalone
   * `computeTrialBalance` if you need the boolean flag for reporting.
   */
  getTrialBalance(timestamp?: string): TrialBalance {
    const ts = timestamp ?? new Date().toISOString();
    const report = computeTrialBalance(this._entries, this._accounts, ts);
    try {
      return assertTrialBalanced(report);
    } catch (err) {
      // A self-consistent ledger can never produce an unbalanced trial balance,
      // so this signals corruption — surface it on the telemetry channel before
      // failing closed, then rethrow unchanged.
      this._emit({
        op: "trialBalance",
        level: "error",
        outcome: "failed",
        attributes: {
          lineCount: report.lines.length,
          code: err instanceof LedgerError ? err.code : "UNKNOWN",
        },
        message: "trial balance is unbalanced — ledger corruption suspected",
      });
      throw err;
    }
  }

  /**
   * Get all entries, optionally filtered.
   */
  getEntries(filter?: EntryFilter): readonly LedgerEntry[] {
    if (filter === undefined) {
      return [...this._entries];
    }

    return this._entries.filter((entry) => {
      if (filter.accountId !== undefined && entry.accountId !== filter.accountId) {
        return false;
      }
      if (filter.correlationId !== undefined && entry.correlationId !== filter.correlationId) {
        return false;
      }
      if (filter.intentId !== undefined && entry.intentId !== filter.intentId) {
        return false;
      }
      if (filter.txHash !== undefined && entry.txHash !== filter.txHash) {
        return false;
      }
      if (filter.currency !== undefined && entry.money.currency !== filter.currency) {
        return false;
      }
      if (filter.fromTimestamp !== undefined && entry.timestamp < filter.fromTimestamp) {
        return false;
      }
      if (filter.toTimestamp !== undefined && entry.timestamp > filter.toTimestamp) {
        return false;
      }
      return true;
    });
  }

  /**
   * Get all entries for a given correlation ID (a full transaction).
   */
  getEntriesByCorrelation(correlationId: string): readonly LedgerEntry[] {
    return this._entries.filter((e) => e.correlationId === correlationId);
  }

  /**
   * Get all transactions.
   */
  getTransactions(): readonly LedgerTransaction[] {
    return [...this._transactions];
  }

  /**
   * Get the total number of entries in the ledger.
   */
  get entryCount(): number {
    return this._entries.length;
  }

  /**
   * Get the total number of transactions in the ledger.
   */
  get transactionCount(): number {
    return this._transactions.length;
  }

  // ─── Snapshot (Persistence) ──────────────────────────────────────────

  /**
   * Create a serializable snapshot of the ledger.
   * Can be restored with Ledger.fromSnapshot().
   */
  snapshot(): LedgerSnapshot {
    return {
      version: SUPPORTED_SNAPSHOT_VERSION,
      accounts: this._accounts.getAll(),
      entries: [...this._entries],
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Restore a ledger from a snapshot.
   * Replays all accounts and entries, preserving full validation.
   *
   * Fail-closed on snapshot schema version (B-LES-003): a snapshot produced by a
   * future, incompatible schema (different entry shape, new required field,
   * changed semantics) must NOT be silently replayed under current assumptions —
   * that is exactly the schema-drift corruption this package exists to prevent.
   * We assert the version up front, so the upgrade path is a deliberate code
   * change (add a migration) rather than a silent misinterpretation.
   *
   * @throws LedgerError("UNSUPPORTED_SNAPSHOT_VERSION") if the snapshot's
   *   `version` is not the supported version.
   */
  static fromSnapshot(snapshot: LedgerSnapshot): Ledger {
    if (snapshot.version !== SUPPORTED_SNAPSHOT_VERSION) {
      throw new LedgerError(
        "UNSUPPORTED_SNAPSHOT_VERSION",
        `Cannot restore ledger snapshot version ${String(snapshot.version)}: this build supports snapshot version ${SUPPORTED_SNAPSHOT_VERSION} only. Restoring a snapshot from a different schema would risk silently misreading entries. Use a build that supports version ${String(snapshot.version)}, or run an explicit migration to version ${SUPPORTED_SNAPSHOT_VERSION} first.`,
      );
    }

    const ledger = new Ledger();

    // Restore accounts
    for (const account of snapshot.accounts) {
      ledger._accounts.register(account.ref, account.createdAt);
    }

    // Group entries by correlationId and replay
    const groups = new Map<string, LedgerEntry[]>();
    for (const entry of snapshot.entries) {
      let group = groups.get(entry.correlationId);
      if (group === undefined) {
        group = [];
        groups.set(entry.correlationId, group);
      }
      group.push(entry);
    }

    for (const entries of groups.values()) {
      ledger.append(entries);
    }

    return ledger;
  }
}
