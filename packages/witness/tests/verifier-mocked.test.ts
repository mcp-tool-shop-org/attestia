// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Tests for XrplVerifier with mocked XRPL client.
 *
 * Covers: verify() success paths, fetchPayload() success paths,
 * connect/disconnect, and error handling.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { generateSeed, deriveKeypair, deriveAddress } from "ripple-keypairs";
import { XrplVerifier } from "../src/verifier.js";
import { validateXrplTxReceipt } from "../src/types.js";
import { encodeMemo } from "../src/memo-encoder.js";
import {
  buildReconciliationPayload,
  buildRegistrumPayload,
} from "../src/payload.js";
import type { AttestationPayload, WitnessRecord, XrplMemo } from "../src/types.js";
import type { ReconciliationReport, AttestationRecord } from "@attestia/reconciler";

// =============================================================================
// Helpers
// =============================================================================

function makeReport(): ReconciliationReport {
  return {
    id: "recon-v1",
    scope: {},
    timestamp: "2024-06-01T10:00:00Z",
    intentLedgerMatches: [],
    ledgerChainMatches: [],
    intentChainMatches: [],
    summary: {
      totalIntents: 5,
      totalLedgerEntries: 10,
      totalChainEvents: 4,
      matchedCount: 5,
      mismatchCount: 0,
      missingCount: 0,
      allReconciled: true,
      discrepancies: [],
    },
  };
}

function makeAttestation(): AttestationRecord {
  return {
    id: "att:recon-v1",
    reconciliationId: "recon-v1",
    allReconciled: true,
    summary: {
      totalIntents: 5,
      totalLedgerEntries: 10,
      totalChainEvents: 4,
      matchedCount: 5,
      mismatchCount: 0,
      missingCount: 0,
      allReconciled: true,
      discrepancies: [],
    },
    attestedBy: "test-attestor",
    attestedAt: "2024-06-01T10:00:01Z",
    reportHash: "h256",
  };
}

function makePayload(): AttestationPayload {
  return buildReconciliationPayload(makeReport(), makeAttestation());
}

function makeRecord(payload: AttestationPayload): WitnessRecord {
  return {
    id: `witness:${payload.hash.slice(0, 16)}`,
    payload,
    chainId: "xrpl:testnet",
    txHash: "ABC123",
    ledgerIndex: 42,
    witnessedAt: new Date().toISOString(),
    witnessAccount: "rTestAccount",
  };
}

function buildMemoArray(memo: XrplMemo) {
  return [{ Memo: { MemoType: memo.MemoType, MemoData: memo.MemoData, MemoFormat: memo.MemoFormat } }];
}

function makeValidTxResult(
  memos: readonly { Memo: XrplMemo }[],
  overrides: Record<string, unknown> = {},
) {
  return {
    validated: true,
    hash: "ABC123",
    ledger_index: 42,
    TransactionType: "Payment",
    Account: "rTestAccount",
    Destination: "rTestAccount",
    meta: { TransactionResult: "tesSUCCESS", ledger_index: 42 },
    Memos: memos,
    ...overrides,
  };
}

// =============================================================================
// Mock XRPL client
// =============================================================================

function injectMockClient(
  verifier: XrplVerifier,
  requestFn: (...args: unknown[]) => unknown,
) {
  const mockClient = {
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    request: vi.fn().mockImplementation(requestFn),
  };
  // Inject the mock client via the private field
  (verifier as unknown as { client: unknown }).client = mockClient;
  return mockClient;
}

// =============================================================================
// Tests
// =============================================================================

describe("XrplVerifier (mocked)", () => {
  let verifier: XrplVerifier;

  beforeEach(() => {
    verifier = new XrplVerifier({
      rpcUrl: "wss://dummy",
      chainId: "xrpl:testnet",
    });
  });

  describe("verify() success paths", () => {
    it("returns verified=true when on-chain payload matches", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);
      const memo = encodeMemo(payload);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo)),
      }));

      const result = await verifier.verify(record);

      expect(result.verified).toBe(true);
      expect(result.discrepancies).toHaveLength(0);
      expect(result.onChainHash).toBe(payload.hash);
    });

    it("returns verified=true for xrpl v4 tx_json nested response shape", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);
      const memo = encodeMemo(payload);

      injectMockClient(verifier, () => ({
        result: {
          validated: true,
          hash: "ABC123",
          ledger_index: 42,
          meta: { TransactionResult: "tesSUCCESS" },
          tx_json: {
            TransactionType: "Payment",
            Account: "rTestAccount",
            Destination: "rTestAccount",
            Memos: buildMemoArray(memo),
          },
        },
      }));

      const result = await verifier.verify(record);
      expect(result.verified).toBe(true);
      expect(result.discrepancies).toHaveLength(0);
    });

    it("returns verified=false when transaction has no memos", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult([]),
      }));

      const result = await verifier.verify(record);

      expect(result.verified).toBe(false);
      expect(result.discrepancies).toContain("Transaction has no memos");
    });

    it("returns verified=false when no Attestia memo found", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);

      const otherMemo: XrplMemo = {
        MemoType: Buffer.from("other/type").toString("hex"),
        MemoData: Buffer.from("{}").toString("hex"),
      };
      injectMockClient(verifier, () => ({
        result: makeValidTxResult([{ Memo: otherMemo }]),
      }));

      const result = await verifier.verify(record);

      expect(result.verified).toBe(false);
      expect(result.discrepancies[0]).toContain("No Attestia witness memo");
    });

    it("returns verified=false on hash mismatch", async () => {
      const payload = makePayload();
      const record = makeRecord({
        ...payload,
        hash: "0".repeat(64), // tampered expected hash
      });
      const memo = encodeMemo(payload);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo)),
      }));

      const result = await verifier.verify(record);

      expect(result.verified).toBe(false);
      expect(result.discrepancies[0]).toContain("Hash mismatch");
    });

    it("returns verified=false when on-chain payload hash is self-inconsistent", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);

      // Create a memo with tampered content but original hash
      const tampered = { ...payload, timestamp: "tampered" };
      // Encode the tampered payload (its internal hash won't match its content)
      const memo = encodeMemo(tampered);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo)),
      }));

      const result = await verifier.verify(record);

      expect(result.verified).toBe(false);
      // Should have at least one discrepancy
      expect(result.discrepancies.length).toBeGreaterThan(0);
    });

    it("catches network errors and returns verified=false", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);

      injectMockClient(verifier, () => {
        throw new Error("Network timeout");
      });

      const result = await verifier.verify(record);

      expect(result.verified).toBe(false);
      expect(result.discrepancies[0]).toContain("Failed to fetch transaction");
      expect(result.discrepancies[0]).toContain("Network timeout");
    });
  });

  describe("verify() fail-closed XRPL receipt checks (A07 / 5e43db5a)", () => {
    it("rejects unvalidated transactions", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);
      const memo = encodeMemo(payload);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo), { validated: false }),
      }));

      const result = await verifier.verify(record);
      expect(result.verified).toBe(false);
      expect(result.discrepancies.some((d) => d.includes("not validated"))).toBe(true);
    });

    it("rejects failed transactions (TransactionResult !== tesSUCCESS)", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);
      const memo = encodeMemo(payload);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo), {
          meta: { TransactionResult: "tecUNFUNDED_PAYMENT" },
        }),
      }));

      const result = await verifier.verify(record);
      expect(result.verified).toBe(false);
      expect(result.discrepancies.some((d) => d.includes("tecUNFUNDED_PAYMENT"))).toBe(true);
    });

    it("rejects third-party account or non-self-send destination", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);
      const memo = encodeMemo(payload);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo), {
          Account: "rAttackerAccount",
          Destination: "rOtherAccount",
        }),
      }));

      const result = await verifier.verify(record);
      expect(result.verified).toBe(false);
      expect(result.discrepancies.some((d) => d.includes("Witness account mismatch"))).toBe(true);
      expect(result.discrepancies.some((d) => d.includes("Witness destination mismatch"))).toBe(true);
    });

    it("rejects ledger index mismatch and non-Payment transaction types", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);
      const memo = encodeMemo(payload);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo), {
          ledger_index: 99999,
          TransactionType: "AccountSet",
        }),
      }));

      const result = await verifier.verify(record);
      expect(result.verified).toBe(false);
      expect(result.discrepancies.some((d) => d.includes("Ledger index mismatch"))).toBe(true);
      expect(result.discrepancies.some((d) => d.includes("Unexpected TransactionType"))).toBe(true);
    });

    it("rejects on-chain Signers entries with invalid SigningPubKey", async () => {
      const payload = makePayload();
      const record = makeRecord(payload);
      const memo = encodeMemo(payload);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo), {
          Signers: [
            {
              Signer: {
                Account: "rTestAccount",
                SigningPubKey: "NOT_A_VALID_PUBKEY",
              },
            },
          ],
        }),
      }));

      const result = await verifier.verify(record);
      expect(result.verified).toBe(false);
      expect(result.discrepancies.some((d) => d.includes("SigningPubKey"))).toBe(true);
    });
  });

  describe("fetchPayload()", () => {
    it("returns decoded payload for valid attestia memo", async () => {
      const payload = makePayload();
      const memo = encodeMemo(payload);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo)),
      }));

      const result = await verifier.fetchPayload("TXHASH123");

      expect(result).not.toBeNull();
      expect(result!.hash).toBe(payload.hash);
      expect(result!.source.kind).toBe("reconciliation");
    });

    it("returns null for unvalidated or failed transactions (A07)", async () => {
      const payload = makePayload();
      const memo = encodeMemo(payload);

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo), { validated: false }),
      }));
      expect(await verifier.fetchPayload("TXHASH123")).toBeNull();

      injectMockClient(verifier, () => ({
        result: makeValidTxResult(buildMemoArray(memo), {
          meta: { TransactionResult: "tecPATH_DRY" },
        }),
      }));
      expect(await verifier.fetchPayload("TXHASH123")).toBeNull();
    });

    it("returns null when transaction has no memos", async () => {
      injectMockClient(verifier, () => ({
        result: makeValidTxResult([]),
      }));

      const result = await verifier.fetchPayload("TXHASH123");
      expect(result).toBeNull();
    });

    it("returns null when no Attestia memo found", async () => {
      const otherMemo: XrplMemo = {
        MemoType: Buffer.from("other/type").toString("hex"),
        MemoData: Buffer.from("{}").toString("hex"),
      };
      injectMockClient(verifier, () => ({
        result: makeValidTxResult([{ Memo: otherMemo }]),
      }));

      const result = await verifier.fetchPayload("TXHASH123");
      expect(result).toBeNull();
    });
  });

  describe("connect/disconnect", () => {
    it("disconnect is safe when not connected", async () => {
      // Should not throw
      await verifier.disconnect();
    });
  });

  describe("validateXrplTxReceipt edge cases (A07 / A24)", () => {
    function makeKey() {
      const kp = deriveKeypair(generateSeed());
      return { address: deriveAddress(kp.publicKey), publicKey: kp.publicKey };
    }

    it("rejects null/non-object receipts, missing meta, and txHash mismatches", () => {
      expect(validateXrplTxReceipt(null, { expectedAccount: "rAcc" }).valid).toBe(false);

      const noMeta = validateXrplTxReceipt(
        {
          validated: true,
          ledger_index: 10,
          hash: "WRONG_HASH",
          TransactionType: "Payment",
          Account: "rAcc",
          Destination: "rAcc",
        },
        { expectedAccount: "rAcc", expectedTxHash: "EXPECTED_HASH" },
      );
      expect(noMeta.valid).toBe(false);
      expect(noMeta.discrepancies.some((d) => d.includes("metadata is missing"))).toBe(true);
      expect(noMeta.discrepancies.some((d) => d.includes("Transaction hash mismatch"))).toBe(true);
    });

    it("validates on-chain Signers pubkey binding and expectedSigners allowlist", () => {
      const k1 = makeKey();
      const k2 = makeKey();

      const base = {
        validated: true,
        ledger_index: 100,
        TransactionType: "Payment",
        Account: "rMaster",
        Destination: "rMaster",
        meta: { TransactionResult: "tesSUCCESS" },
      };

      // Valid signer entry matching expectedSigners
      const ok = validateXrplTxReceipt(
        {
          ...base,
          Signers: [{ Signer: { Account: k1.address, SigningPubKey: k1.publicKey } }],
        },
        { expectedAccount: "rMaster", expectedSigners: [k1.address, k2.address] },
      );
      expect(ok.valid).toBe(true);

      // Mismatched SigningPubKey (k2's key claimed under k1's address)
      const mismatch = validateXrplTxReceipt(
        {
          ...base,
          Signers: [{ Signer: { Account: k1.address, SigningPubKey: k2.publicKey } }],
        },
        { expectedAccount: "rMaster", expectedSigners: [k1.address] },
      );
      expect(mismatch.valid).toBe(false);
      expect(mismatch.discrepancies.some((d) => d.includes("public key mismatch"))).toBe(true);

      // Unauthorized signer not in expectedSigners
      const unauth = validateXrplTxReceipt(
        {
          ...base,
          Signers: [{ Signer: { Account: k2.address, SigningPubKey: k2.publicKey } }],
        },
        { expectedAccount: "rMaster", expectedSigners: [k1.address] },
      );
      expect(unauth.valid).toBe(false);
      expect(unauth.discrepancies.some((d) => d.includes("Unauthorized on-chain signer"))).toBe(true);

      // Malformed Signers shapes & absent Signers when expected
      expect(
        validateXrplTxReceipt(
          { ...base, Signers: "not-an-array" },
          { expectedAccount: "rMaster" },
        ).valid,
      ).toBe(false);
      expect(
        validateXrplTxReceipt(
          { ...base, Signers: [{ Signer: {} }] },
          { expectedAccount: "rMaster" },
        ).valid,
      ).toBe(false);
      expect(
        validateXrplTxReceipt(base, {
          expectedAccount: "rMaster",
          expectedSigners: [k1.address],
        }).valid,
      ).toBe(false);
    });
  });
});
