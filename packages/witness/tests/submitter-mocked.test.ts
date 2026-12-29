// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Tests for XrplSubmitter with mocked XRPL client.
 *
 * Covers: submit() with mocked autofill/sign/submitAndWait,
 * connect/disconnect lifecycle, and isConnected states.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { XrplSubmitter } from "../src/submitter.js";
import { buildReconciliationPayload } from "../src/payload.js";
import type { AttestationPayload, WitnessConfig } from "../src/types.js";
import type { ReconciliationReport, AttestationRecord } from "@attestia/reconciler";

// =============================================================================
// Helpers
// =============================================================================

const testConfig: WitnessConfig = {
  rpcUrl: "wss://dummy",
  chainId: "xrpl:testnet",
  account: "rTestAccount",
  secret: "sEdTM1uX8pu2do5XvTnutH6HsouMaM2",
};

function makePayload(): AttestationPayload {
  return buildReconciliationPayload(
    {
      id: "recon-1",
      scope: {},
      timestamp: "2024-01-01T00:00:00Z",
      intentLedgerMatches: [],
      ledgerChainMatches: [],
      intentChainMatches: [],
      summary: {
        totalIntents: 3,
        totalLedgerEntries: 6,
        totalChainEvents: 2,
        matchedCount: 3,
        mismatchCount: 0,
        missingCount: 0,
        allReconciled: true,
        discrepancies: [],
      },
    },
    {
      id: "att:recon-1",
      reconciliationId: "recon-1",
      allReconciled: true,
      summary: {
        totalIntents: 3,
        totalLedgerEntries: 6,
        totalChainEvents: 2,
        matchedCount: 3,
        mismatchCount: 0,
        missingCount: 0,
        allReconciled: true,
        discrepancies: [],
      },
      attestedBy: "test-attestor",
      attestedAt: "2024-01-01T00:00:01Z",
      reportHash: "abc123",
    },
  );
}

function makeValidReceipt(overrides: Record<string, unknown> = {}) {
  return {
    validated: true,
    hash: "TXHASH_ABC123",
    TransactionType: "Payment",
    Account: "rTestAccount",
    Destination: "rTestAccount",
    meta: { TransactionResult: "tesSUCCESS", ledger_index: 999 },
    ...overrides,
  };
}

function injectMockClientAndWallet(submitter: XrplSubmitter) {
  const mockClient = {
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: vi.fn().mockResolvedValue(undefined),
    isConnected: vi.fn().mockReturnValue(true),
    autofill: vi.fn().mockImplementation((tx: unknown) => tx),
    submitAndWait: vi.fn().mockResolvedValue({
      result: makeValidReceipt(),
    }),
    // Default: tx not found (first submission)
    request: vi.fn().mockRejectedValue(new Error("txnNotFound")),
  };
  const mockWallet = {
    sign: vi.fn().mockReturnValue({
      tx_blob: "SIGNED_BLOB",
      hash: "TXHASH_ABC123",
    }),
  };

  (submitter as unknown as { client: unknown }).client = mockClient;
  (submitter as unknown as { wallet: unknown }).wallet = mockWallet;

  return { mockClient, mockWallet };
}

// =============================================================================
// Tests
// =============================================================================

describe("XrplSubmitter (mocked)", () => {
  let submitter: XrplSubmitter;

  beforeEach(() => {
    submitter = new XrplSubmitter(testConfig);
  });

  describe("submit()", () => {
    it("returns a WitnessRecord on successful submission", async () => {
      const payload = makePayload();
      injectMockClientAndWallet(submitter);

      const record = await submitter.submit(payload);

      expect(record.id).toContain("witness:");
      expect(record.txHash).toBe("TXHASH_ABC123");
      expect(record.ledgerIndex).toBe(999);
      expect(record.chainId).toBe("xrpl:testnet");
      expect(record.witnessAccount).toBe("rTestAccount");
      expect(record.payload.hash).toBe(payload.hash);
    });

    it("calls autofill, sign, and submitAndWait in order", async () => {
      const payload = makePayload();
      const { mockClient, mockWallet } = injectMockClientAndWallet(submitter);

      await submitter.submit(payload);

      expect(mockClient.autofill).toHaveBeenCalledOnce();
      expect(mockWallet.sign).toHaveBeenCalledOnce();
      expect(mockClient.submitAndWait).toHaveBeenCalledWith("SIGNED_BLOB");
    });

    it("falls back to result.ledger_index when meta lacks it", async () => {
      const payload = makePayload();
      const { mockClient } = injectMockClientAndWallet(submitter);

      mockClient.submitAndWait.mockResolvedValue({
        result: makeValidReceipt({
          meta: { TransactionResult: "tesSUCCESS" },
          ledger_index: 555,
        }),
      });

      const record = await submitter.submit(payload);
      expect(record.ledgerIndex).toBe(555);
    });

    it("fails closed when neither meta nor result has a valid positive ledger_index (A07)", async () => {
      const payload = makePayload();
      const { mockClient } = injectMockClientAndWallet(submitter);

      mockClient.submitAndWait.mockResolvedValue({
        result: makeValidReceipt({
          meta: { TransactionResult: "tesSUCCESS" },
          ledger_index: undefined,
        }),
      });

      await expect(submitter.submit(payload)).rejects.toThrow(/ledger_index/);
    });

    it("fails closed when submitAndWait returns non-tesSUCCESS or unvalidated receipt (A07)", async () => {
      const payload = makePayload();
      const { mockClient } = injectMockClientAndWallet(submitter);

      mockClient.submitAndWait.mockResolvedValueOnce({
        result: makeValidReceipt({
          meta: { TransactionResult: "tecUNFUNDED_PAYMENT", ledger_index: 999 },
        }),
      });

      await expect(submitter.submit(payload)).rejects.toThrow(/tecUNFUNDED_PAYMENT/);
      // Non-retryable receipt validation failure should not waste retry attempts
      expect(mockClient.submitAndWait).toHaveBeenCalledTimes(1);

      mockClient.submitAndWait.mockResolvedValueOnce({
        result: makeValidReceipt({ validated: false }),
      });

      await expect(submitter.submit(payload)).rejects.toThrow(/not validated/);
    });

    it("skips resubmission when tx is already confirmed with tesSUCCESS on-chain", async () => {
      const payload = makePayload();
      const { mockClient } = injectMockClientAndWallet(submitter);

      // Simulate tx already confirmed
      mockClient.request.mockResolvedValue({
        result: makeValidReceipt({
          ledger_index: 777,
          meta: { TransactionResult: "tesSUCCESS", ledger_index: 777 },
        }),
      });

      const record = await submitter.submit(payload);

      // Should return the existing result without calling submitAndWait
      expect(record.ledgerIndex).toBe(777);
      expect(mockClient.submitAndWait).not.toHaveBeenCalled();
    });

    it("does NOT treat an existing failed on-chain tx as an idempotent success (A07)", async () => {
      const payload = makePayload();
      const { mockClient } = injectMockClientAndWallet(submitter);

      mockClient.request.mockResolvedValue({
        result: makeValidReceipt({
          ledger_index: 777,
          meta: { TransactionResult: "tecUNFUNDED_PAYMENT", ledger_index: 777 },
        }),
      });

      await submitter.submit(payload);
      expect(mockClient.submitAndWait).toHaveBeenCalledTimes(1);
    });

    it("proceeds with submission when tx is not found on-chain", async () => {
      const payload = makePayload();
      const { mockClient } = injectMockClientAndWallet(submitter);

      // tx not found — default mock behavior
      mockClient.request.mockRejectedValue(new Error("txnNotFound"));

      const record = await submitter.submit(payload);

      expect(record.txHash).toBe("TXHASH_ABC123");
      expect(mockClient.submitAndWait).toHaveBeenCalledWith("SIGNED_BLOB");
    });

    it("includes Fee when config has feeDrops", async () => {
      const configWithFee: WitnessConfig = { ...testConfig, feeDrops: "15" };
      const sub = new XrplSubmitter(configWithFee);
      const { mockClient } = injectMockClientAndWallet(sub);

      await sub.submit(makePayload());

      const autofillArg = mockClient.autofill.mock.calls[0]![0] as Record<string, unknown>;
      expect(autofillArg.Fee).toBe("15");
    });
  });

  describe("disconnect()", () => {
    it("disconnects when connected", async () => {
      const { mockClient } = injectMockClientAndWallet(submitter);

      await submitter.disconnect();

      expect(mockClient.disconnect).toHaveBeenCalledOnce();
      expect(submitter.isConnected()).toBe(false);
    });

    it("is safe when not connected", async () => {
      // Should not throw
      await submitter.disconnect();
    });
  });
});
