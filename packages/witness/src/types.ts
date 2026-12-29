// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * @attestia/witness domain types.
 *
 * XRPL attestation pipeline types for:
 * - Content-addressed attestation payloads
 * - XRPL transaction memo encoding
 * - Witness records (on-chain proof references)
 */

import type { TxHash, ChainId, Telemetry } from "@attestia/types";
import { deriveAddress } from "xrpl";

// =============================================================================
// Attestation Payload
// =============================================================================

/**
 * A content-addressed attestation payload.
 *
 * This is the canonical data structure that gets encoded as an XRPL memo.
 * The hash is SHA-256 of the canonical JSON representation.
 */
export interface AttestationPayload {
  /** SHA-256 hash of the payload content */
  readonly hash: string;

  /** ISO 8601 timestamp when the payload was created */
  readonly timestamp: string;

  /** Source attestation (reconciliation report or registrum state) */
  readonly source: AttestationSource;

  /** Summary data included in the memo for quick verification */
  readonly summary: PayloadSummary;
}

export type AttestationSource =
  | { readonly kind: "reconciliation"; readonly reportId: string; readonly reportHash: string }
  | { readonly kind: "registrum"; readonly stateId: string; readonly orderIndex: number };

export interface PayloadSummary {
  /** Whether the attestation represents a clean state */
  readonly clean: boolean;
  /** Number of matched items */
  readonly matchedCount: number;
  /** Number of mismatched items */
  readonly mismatchCount: number;
  /** Number of missing items */
  readonly missingCount: number;
  /** Attestor identity */
  readonly attestedBy: string;
}

// =============================================================================
// XRPL Memo
// =============================================================================

/**
 * An XRPL transaction memo (pre-hex-encoding).
 *
 * Per XRPL convention:
 * - MemoType: MIME type or identifier
 * - MemoData: the payload content
 * - MemoFormat (optional): encoding hint
 */
export interface XrplMemo {
  /** Memo type identifier (e.g. "attestia/witness/v1") */
  readonly MemoType: string;
  /** Hex-encoded payload data */
  readonly MemoData: string;
  /** Optional format hint (e.g. "application/json") */
  readonly MemoFormat?: string;
}

// =============================================================================
// Witness Record
// =============================================================================

/**
 * A witness record — the proof that an attestation was written on-chain.
 */
export interface WitnessRecord {
  /** Unique witness record ID */
  readonly id: string;

  /** The attestation payload that was witnessed */
  readonly payload: AttestationPayload;

  /** XRPL chain ID (e.g. "xrpl:mainnet", "xrpl:testnet") */
  readonly chainId: ChainId;

  /** XRPL transaction hash */
  readonly txHash: TxHash;

  /** XRPL ledger index where the tx was validated */
  readonly ledgerIndex: number;

  /** ISO 8601 timestamp of the witness */
  readonly witnessedAt: string;

  /** Witness account address */
  readonly witnessAccount: string;
}

// =============================================================================
// Verification
// =============================================================================

/** Result of verifying a witness record against on-chain data. */
export interface VerificationResult {
  /** Whether the on-chain data matches the expected payload */
  readonly verified: boolean;

  /** The witness record being verified */
  readonly witnessRecord: WitnessRecord;

  /** On-chain payload hash (from memo data) */
  readonly onChainHash?: string;

  /** Discrepancies found during verification */
  readonly discrepancies: readonly string[];
}

// =============================================================================
// Secret Provider
// =============================================================================

/**
 * Interface for providing secrets without exposing them in config objects.
 *
 * Production deployments should use a vault-backed implementation
 * (e.g., HashiCorp Vault, AWS Secrets Manager) instead of inline secrets.
 */
export interface SecretProvider {
  /** Retrieve the secret for the given account address. */
  getSecret(address: string): Promise<string>;
}

/**
 * Simple inline secret provider for backward compatibility and testing.
 * Wraps a plain string secret — NOT recommended for production use.
 */
export class InlineSecretProvider implements SecretProvider {
  constructor(private readonly _secret: string) {}

  async getSecret(_address: string): Promise<string> {
    return this._secret;
  }
}

/**
 * Resolve a secret value from either a plain string or a SecretProvider.
 */
export async function resolveSecret(
  secretOrProvider: string | SecretProvider,
  address: string,
): Promise<string> {
  if (typeof secretOrProvider === "string") {
    return secretOrProvider;
  }
  return secretOrProvider.getSecret(address);
}

// =============================================================================
// Configuration
// =============================================================================

/**
 * Configuration for the XRPL witness.
 */
export interface WitnessConfig {
  /** XRPL WebSocket endpoint (e.g. "wss://s.altnet.rippletest.net:51233") */
  readonly rpcUrl: string;

  /** XRPL chain identifier (e.g. "xrpl:testnet") */
  readonly chainId: ChainId;

  /** Witness account address (r-address) */
  readonly account: string;

  /**
   * Witness account secret/seed (for signing attestation txs).
   * Accepts a plain string (backward compatible) or a SecretProvider
   * for vault-backed secret management.
   */
  readonly secret: string | SecretProvider;

  /** Optional: fee in drops (defaults to 12) */
  readonly feeDrops?: string;

  /** Optional: connection timeout in ms */
  readonly timeoutMs?: number;

  /**
   * Optional: per-attempt deadline (ms) for `submitAndWait` (PB-WCO-002).
   *
   * `timeoutMs` is only the xrpl.js connection/request timeout; `submitAndWait`
   * polls the ledger for validation and can wait far longer — and on a half-open
   * WebSocket (TCP alive, peer gone) the poll can hang past LastLedgerSequence
   * expiry, stalling the whole submit with no error, no retry, no signal. This
   * bounds how long a SINGLE attempt waits: on expiry the attempt is treated as
   * a (possibly-applied) transient, the retry loop fires, and the fixed-hash
   * idempotency check (`_checkExistingTx`) recovers a lost-but-applied tx on the
   * next attempt instead of resubmitting blindly.
   *
   * Defaults to {@link DEFAULT_SUBMIT_TIMEOUT_MS}. Set `<= 0` to disable
   * (restores the prior unbounded wait).
   */
  readonly submitTimeoutMs?: number;

  /** Optional: retry configuration for submit failures */
  readonly retry?: import("./retry.js").RetryConfig | undefined;

  /**
   * Optional telemetry sink for structured observability events.
   *
   * When omitted, the submitter emits nothing (default {@link NOOP_TELEMETRY}),
   * keeping the package dependency-free and silent. When provided, the submitter
   * emits `submit` (attempt + final outcome), `submit.retry`, and
   * `submit.idempotent_hit` events under package `"@attestia/witness"`.
   * Per the contract, txHash/ledgerIndex go in the event `message`, never in the
   * low-cardinality `attributes`. `record` MUST NOT throw.
   */
  readonly telemetry?: Telemetry;
}

// =============================================================================
// Shared XRPL Receipt Validation (A07 / 5e43db5a)
// =============================================================================

/**
 * Expected invariants for a validated XRPL witness transaction receipt.
 */
export interface XrplReceiptExpectations {
  /** Expected witness account (enforces Account === expectedAccount && Destination === expectedAccount). */
  readonly expectedAccount: string;
  /** Optional expected ledger index (must match on-chain ledger_index when supplied). */
  readonly expectedLedgerIndex?: number;
  /** Optional expected transaction hash (must match on-chain hash when present on receipt). */
  readonly expectedTxHash?: string;
  /** Optional allowlist of expected multi-sig signer addresses. */
  readonly expectedSigners?: readonly string[];
}

/**
 * Structured result of validating an XRPL transaction receipt.
 */
export interface XrplReceiptValidationResult {
  /** True iff every finality, execution, account, signer, and ledger binding check passed. */
  readonly valid: boolean;
  /** Validated ledger index (0 when missing/invalid). */
  readonly ledgerIndex: number;
  /** On-chain `meta.TransactionResult` when present. */
  readonly transactionResult: string | undefined;
  /** Discrepancy descriptions (empty when `valid === true`). */
  readonly discrepancies: readonly string[];
}

/**
 * Permanent error thrown when an XRPL submission returns an unvalidated,
 * failed (`TransactionResult !== "tesSUCCESS"`), or mismatched receipt.
 */
export class XrplReceiptValidationError extends Error {
  constructor(
    public readonly discrepancies: readonly string[],
    public readonly transactionResult?: string,
  ) {
    super(`XRPL receipt validation failed: ${discrepancies.join("; ")}`);
    this.name = "XrplReceiptValidationError";
  }
}

/**
 * Shared fail-closed validator for XRPL transaction receipts used by
 * `XrplVerifier`, `XrplSubmitter`, and `MultiSigSubmitter`.
 *
 * Enforces:
 * 1. Finality (`validated === true`)
 * 2. Execution success (`meta.TransactionResult === "tesSUCCESS"`)
 * 3. Ledger binding (positive integer `ledger_index`, matching `expectedLedgerIndex` if supplied)
 * 4. Transaction hash binding (when `expectedTxHash` and receipt hash are present)
 * 5. Self-send witness Payment binding (`TransactionType === "Payment"`,
 *    `Account === expectedAccount`, `Destination === expectedAccount`)
 * 6. On-chain multi-sig `Signers` public-key-to-address binding (and allowlist if supplied)
 */
export function validateXrplTxReceipt(
  rawResult: unknown,
  expected: XrplReceiptExpectations,
): XrplReceiptValidationResult {
  const discrepancies: string[] = [];

  if (typeof rawResult !== "object" || rawResult === null) {
    return {
      valid: false,
      ledgerIndex: 0,
      transactionResult: undefined,
      discrepancies: ["Invalid XRPL transaction receipt: expected an object"],
    };
  }

  const raw = rawResult as Record<string, unknown>;
  const txFields =
    typeof raw.tx_json === "object" && raw.tx_json !== null
      ? (raw.tx_json as Record<string, unknown>)
      : raw;

  // 1. Finality check
  if (raw.validated !== true) {
    discrepancies.push("Transaction is not validated on-ledger (validated !== true)");
  }

  // 2. Execution result check
  const rawMeta = raw.meta;
  const meta =
    typeof rawMeta === "object" && rawMeta !== null
      ? (rawMeta as Record<string, unknown>)
      : undefined;
  const transactionResult =
    typeof meta?.TransactionResult === "string"
      ? meta.TransactionResult
      : undefined;

  if (!meta) {
    discrepancies.push(
      "Transaction metadata is missing or not an object (cannot verify tesSUCCESS)",
    );
  } else if (transactionResult !== "tesSUCCESS") {
    discrepancies.push(
      `Transaction did not succeed on-ledger: TransactionResult=${String(meta.TransactionResult)}`,
    );
  }

  // 3. Ledger index binding
  const rawLedgerIndex =
    typeof raw.ledger_index === "number"
      ? raw.ledger_index
      : typeof meta?.ledger_index === "number"
        ? meta.ledger_index
        : undefined;

  const ledgerIndex =
    rawLedgerIndex !== undefined &&
    Number.isInteger(rawLedgerIndex) &&
    rawLedgerIndex > 0
      ? rawLedgerIndex
      : 0;

  if (ledgerIndex === 0) {
    discrepancies.push("Transaction receipt is missing a valid positive ledger_index");
  } else if (
    expected.expectedLedgerIndex !== undefined &&
    ledgerIndex !== expected.expectedLedgerIndex
  ) {
    discrepancies.push(
      `Ledger index mismatch: on-chain=${ledgerIndex} expected=${expected.expectedLedgerIndex}`,
    );
  }

  // 4. Transaction hash binding (when present on the receipt)
  const receiptHash =
    typeof raw.hash === "string"
      ? raw.hash
      : typeof txFields.hash === "string"
        ? txFields.hash
        : undefined;
  if (
    expected.expectedTxHash !== undefined &&
    receiptHash !== undefined &&
    receiptHash !== expected.expectedTxHash
  ) {
    discrepancies.push(
      `Transaction hash mismatch: on-chain=${receiptHash} expected=${expected.expectedTxHash}`,
    );
  }

  // 5. Self-send witness Payment & account binding
  if (txFields.TransactionType !== "Payment") {
    discrepancies.push(
      `Unexpected TransactionType: on-chain=${String(txFields.TransactionType)} expected=Payment`,
    );
  }
  if (txFields.Account !== expected.expectedAccount) {
    discrepancies.push(
      `Witness account mismatch: on-chain Account=${String(txFields.Account)} expected=${expected.expectedAccount}`,
    );
  }
  if (txFields.Destination !== expected.expectedAccount) {
    discrepancies.push(
      `Witness destination mismatch: on-chain Destination=${String(txFields.Destination)} expected=${expected.expectedAccount}`,
    );
  }

  // 6. On-chain multi-sig Signers public-key-to-address binding
  const rawSigners = txFields.Signers;
  if (rawSigners !== undefined) {
    if (!Array.isArray(rawSigners)) {
      discrepancies.push("Malformed Signers field in transaction receipt");
    } else {
      const observedSigners = new Set<string>();
      for (const entry of rawSigners) {
        const signerObj =
          typeof entry === "object" && entry !== null && "Signer" in entry
            ? ((entry as { Signer?: unknown }).Signer as Record<string, unknown> | undefined)
            : undefined;
        const signerAccount = signerObj?.Account;
        const signingPubKey = signerObj?.SigningPubKey;
        if (typeof signerAccount !== "string" || signerAccount.length === 0) {
          discrepancies.push("Malformed Signer entry missing Account");
          continue;
        }
        if (typeof signingPubKey === "string" && signingPubKey.length > 0) {
          try {
            const derived = deriveAddress(signingPubKey);
            if (derived !== signerAccount) {
              discrepancies.push(
                `On-chain Signer public key mismatch for ${signerAccount}: derives to ${derived}`,
              );
              continue;
            }
          } catch {
            discrepancies.push(
              `Invalid on-chain SigningPubKey for signer ${signerAccount}`,
            );
            continue;
          }
        }
        observedSigners.add(signerAccount);
      }

      if (expected.expectedSigners !== undefined) {
        const allowed = new Set(expected.expectedSigners);
        if (observedSigners.size === 0) {
          discrepancies.push("Expected on-chain Signers but none were valid");
        }
        for (const addr of observedSigners) {
          if (!allowed.has(addr)) {
            discrepancies.push(`Unauthorized on-chain signer: ${addr}`);
          }
        }
      }
    }
  } else if (expected.expectedSigners !== undefined && expected.expectedSigners.length > 0) {
    discrepancies.push("Expected multi-sig Signers in transaction receipt but field is absent");
  }

  return {
    valid: discrepancies.length === 0,
    ledgerIndex,
    transactionResult,
    discrepancies,
  };
}

// =============================================================================
// Witness Submit Error
// =============================================================================

/**
 * Error thrown when all witness submission retry attempts are exhausted.
 */
export class WitnessSubmitError extends Error {
  constructor(
    /** Number of attempts made */
    public readonly attempts: number,
    /** The last error encountered */
    public readonly lastError: unknown,
    /** The payload that failed to submit */
    public readonly payload: AttestationPayload,
  ) {
    const msg = lastError instanceof Error ? lastError.message : String(lastError);
    super(`Witness submission failed after ${attempts} attempts: ${msg}`);
    this.name = "WitnessSubmitError";
  }
}
