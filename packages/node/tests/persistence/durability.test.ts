// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Durability tests for AttestiaService persistence mode.
 *
 * These tests prove the HYBRID durable design:
 *   - DEFAULT (no persistence) is byte-identical to the original service:
 *     writes NO files and appends NO domain events.
 *   - PERSISTENT mode survives a full discard-and-rebuild with the SAME dataDir
 *     + ownerId: intent status, payroll run, budget envelope and ledger balances
 *     all restore, and the durable event log hash-chain verifies.
 *   - The durable event log is the AUDIT TRUTH: it contains the expected domain
 *     events in order; in default mode it stays empty (existing behavior).
 *   - A corrupt snapshot fails closed: that subsystem starts empty + a warn is
 *     emitted, with no crash.
 *   - A crash window (event log ahead of the latest snapshot) is detected and a
 *     gap warn is emitted, never silently swallowed.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, rmSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { AttestiaService } from "../../src/services/attestia-service.js";
import type { Telemetry, ObservabilityEvent } from "@attestia/types";
import { FileSnapshotStore } from "@attestia/event-store";
import { tenantPaths } from "../../src/services/persistence-paths.js";

const OWNER = "tenant-durable-1";
const USDC = (amount: string) => ({ amount, currency: "USDC", decimals: 6 });

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "attestia-durable-"));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

/** A telemetry sink that captures every recorded event for assertions. */
function captureSink(): { sink: Telemetry; events: ObservabilityEvent[] } {
  const events: ObservabilityEvent[] = [];
  return {
    events,
    sink: {
      record(e: ObservabilityEvent): void {
        events.push(e);
      },
    },
  };
}

/** Build a persistent service for the shared OWNER + dataDir. */
function makePersistentService(telemetry?: Telemetry): AttestiaService {
  return new AttestiaService({
    ownerId: OWNER,
    defaultCurrency: "USDC",
    defaultDecimals: 6,
    ...(telemetry ? { telemetry } : {}),
    persistence: { dataDir },
  });
}

describe("default config (no persistence) — in-memory path untouched", () => {
  it("writes NO files and behaves identically", async () => {
    const before = readdirSync(dataDir);
    expect(before.length).toBe(0);

    const service = new AttestiaService({
      ownerId: OWNER,
      defaultCurrency: "USDC",
      defaultDecimals: 6,
    });
    await service.initialize();

    // Full intent lifecycle works.
    service.declareIntent("i-1", "transfer", "Send 100 USDC", { toAddress: "0xabc" });
    service.approveIntent("i-1", "ok");
    expect(service.getIntent("i-1")?.status).toBe("approved");

    // No tenant directory is ever created for the default in-memory service.
    expect(existsSync(tenantPaths(dataDir, OWNER).tenantDir)).toBe(false);
    expect(readdirSync(dataDir).length).toBe(0);

    // And the event store stays EMPTY (no domain-event appends in default mode).
    expect(service.readAllEvents().length).toBe(0);
  });
});

describe("explicit event log path", () => {
  it("writes ATTESTIA_EVENTS_FILE and leaves the tenant log unused", async () => {
    const eventsFile = join(dataDir, "events.jsonl");
    const service = new AttestiaService({
      ownerId: OWNER,
      defaultCurrency: "USDC",
      defaultDecimals: 6,
      persistence: { dataDir, eventLogPath: eventsFile },
    });
    await service.initialize();
    service.declareIntent("i-1", "transfer", "Send 100 USDC", { toAddress: "0xabc" });
    expect(existsSync(eventsFile)).toBe(true);
    expect(existsSync(tenantPaths(dataDir, OWNER).eventLogPath)).toBe(false);
    expect(service.readAllEvents().length).toBeGreaterThan(0);
  });
});

describe("durable round-trip — survive discard + rebuild", () => {
  it("restores intent, payroll run, envelope and ledger balances; chain verifies", async () => {
    // ── First instance: do real work. ──
    const s1 = makePersistentService();
    await s1.initialize();

    // Intent: declare + approve.
    s1.declareIntent("i-1", "transfer", "Payroll batch", { toAddress: "0xpayroll" });
    s1.approveIntent("i-1", "CFO approved");

    // Payroll: register payee + schedule, create + approve + execute a run.
    s1.registerPayee("p-1", "Alice", "0xAlice");
    s1.setPaySchedule("p-1", [
      { id: "base", name: "Base", type: "base", amount: USDC("5000"), recurring: true, taxable: true },
    ]);
    s1.createPayrollRun("run-1", { start: "2025-01-01", end: "2025-01-31", label: "2025-Jan" });
    s1.approvePayrollRun("run-1");
    const executedRun = s1.executePayrollRun("run-1");
    expect(executedRun.status).toBe("executed");

    // Budget: create + allocate an envelope.
    s1.createEnvelope("env-1", "Operating", "ops");
    s1.allocateToEnvelope("env-1", USDC("1000"));

    // The standalone service ledger (used for export / GlobalStateHash) is the
    // ledger covered by the durable snapshot set. Seed + capture it so we can
    // assert it round-trips. (The Treasury's INTERNAL ledger is a derived
    // side-effect of run execution and is NOT part of the Treasury snapshot
    // contract — see the ceiling note in attestia-service.ts.)
    s1.ledger.registerAccount({ id: "cash", type: "asset", name: "Cash" });
    s1.ledger.registerAccount({ id: "rev", type: "income", name: "Revenue" });
    s1.ledger.append([
      {
        id: "le-1",
        accountId: "cash",
        type: "debit",
        money: USDC("250"),
        timestamp: "2025-01-15T00:00:00Z",
        correlationId: "tx-1",
      },
      {
        id: "le-2",
        accountId: "rev",
        type: "credit",
        money: USDC("250"),
        timestamp: "2025-01-15T00:00:00Z",
        correlationId: "tx-1",
      },
    ]);
    // Capture the standalone ledger snapshot for round-trip comparison.
    const ledgerSnapshotBefore = s1.getStateSnapshot().globalStateHash.subsystems.ledger;

    // Clean shutdown flushes a final snapshot of all subsystems (including the
    // directly-appended standalone ledger entries above).
    await s1.stop();

    // ── Discard s1 (simulate process exit). A new instance with the SAME
    //    dataDir + ownerId must come up with full state. ──
    const s2 = makePersistentService();
    await s2.initialize();

    // Intent restored at the right status.
    expect(s2.getIntent("i-1")?.status).toBe("approved");

    // Payroll run restored and still executed.
    const restoredRun = s2.getPayrollRun("run-1");
    expect(restoredRun.status).toBe("executed");
    expect(restoredRun.entries.length).toBe(1);
    expect(s2.listPayrollRuns().map((r) => r.id)).toContain("run-1");

    // Envelope restored with its allocation.
    const restoredEnvelope = s2.listEnvelopes().find((e) => e.id === "env-1");
    expect(restoredEnvelope).toBeDefined();
    // The budget engine normalizes amounts to the envelope's decimals (USDC = 6).
    expect(restoredEnvelope?.allocated).toBe("1000.000000");

    // Standalone service ledger (export ledger) restored — same subsystem hash.
    const ledgerSnapshotAfter = s2.getStateSnapshot().globalStateHash.subsystems.ledger;
    expect(ledgerSnapshotAfter).toBe(ledgerSnapshotBefore);
    expect(s2.ledger.getEntries().length).toBe(2);

    // Durable event log hash-chain verifies after reload.
    const integrity = s2.checkEventStoreWritable();
    expect(integrity.writable).toBe(true);
    expect(integrity.integrity.valid).toBe(true);
  });
});

describe("durable validation before commit", () => {
  it("never logs rejected operations or replays a phantom event on restart", async () => {
    const s = makePersistentService();
    await s.initialize();
    s.declareIntent("kept", "transfer", "original", { toAddress: "0xabc" });
    s.submitFunding("pending", "fixture", USDC("10"), "requester");
    s.snapshotAll();
    const before = s.readAllEvents();
    expect(before).toHaveLength(1);
    expect(() => s.declareIntent("kept", "transfer", "duplicate", {})).toThrow();
    expect(() => s.verifyIntent("kept", true)).toThrow();
    expect(() => s.allocateToEnvelope("missing", USDC("5"))).toThrow();
    expect(() => s.removeSigner("missing")).toThrow();
    expect(() => s.changeQuorum(0)).toThrow();
    expect(() => s.approveFundingGate("pending", "requester")).toThrow();
    expect(() => s.executePayrollRun("missing")).toThrow();
    expect(() => s.executeDistribution("missing")).toThrow();
    expect(s.readAllEvents()).toEqual(before);
    const restarted = makePersistentService();
    await restarted.initialize();
    expect(restarted.readAllEvents()).toEqual(before);
    expect(restarted.getIntent("kept")?.status).toBe("declared");
    expect(restarted.getFundingRequest("pending").status).toBe("pending");
  });

  it("discards candidates and preserves the registrar index on append failure", async () => {
    const s = makePersistentService();
    await s.initialize();
    const report = s.reconcile({ intents: [], ledgerEntries: [], chainEvents: [] });
    const before = s.registrar.snapshot();
    const append = vi.spyOn(s.eventStore, "append").mockImplementation(() => {
      throw new Error("write unavailable");
    });
    try {
      expect(() => s.declareIntent("lost", "transfer", "fixture", {})).toThrow("write unavailable");
      expect(() => s.addSigner("rCrashSignerAAAAAAAAAAAAAAAAAAAA1", "fixture", 2)).toThrow("write unavailable");
      await expect(s.attest(report)).rejects.toThrow("write unavailable");
      expect(s.getIntent("lost")).toBeUndefined();
      expect(s.governanceStore.signerCount).toBe(0);
      expect(s.registrar.snapshot().ordering).toEqual(before.ordering);
      expect(s.listAttestations()).toEqual([]);
      expect(s.readAllEvents()).toEqual([]);
    } finally {
      append.mockRestore();
    }
    await s.attest(report);
    expect(s.listAttestations()).toHaveLength(1);
    expect(s.readAllEvents()).toHaveLength(1);
  });
});

describe("audit log — durable event store is the audit truth", () => {
  it("contains the expected domain events in order (persistent mode)", async () => {
    const s = makePersistentService();
    await s.initialize();

    s.declareIntent("i-1", "transfer", "d", { toAddress: "0xabc" });
    s.approveIntent("i-1", "ok");
    s.createEnvelope("env-1", "Ops");
    s.allocateToEnvelope("env-1", USDC("500"));

    const types = s.readAllEvents().map((e) => e.event.type);
    expect(types).toEqual([
      "vault.intent.declared",
      "vault.intent.approved",
      "vault.budget.allocated",
    ]);
  });

  it("stays EMPTY in default in-memory mode (existing behavior)", async () => {
    const s = new AttestiaService({
      ownerId: OWNER,
      defaultCurrency: "USDC",
      defaultDecimals: 6,
    });
    await s.initialize();

    s.declareIntent("i-1", "transfer", "d", { toAddress: "0xabc" });
    s.approveIntent("i-1", "ok");

    expect(s.readAllEvents().length).toBe(0);
  });
});

describe("corrupt-snapshot — fail closed, start empty, warn, no crash", () => {
  it("tampering a snapshot file makes that subsystem restore empty + emit a warn", async () => {
    // Seed real state so a vault snapshot exists.
    const s1 = makePersistentService();
    await s1.initialize();
    s1.declareIntent("i-1", "transfer", "d", { toAddress: "0xabc" });
    s1.approveIntent("i-1", "ok");
    await s1.stop(); // flush final snapshots

    // Tamper the latest vault snapshot file: break its stateHash integrity.
    // FileSnapshotStore stores each stream under a dir named sha256(streamId)
    // sliced to 32 hex chars (see snapshot-store.ts _streamDir), so we recompute
    // that to locate the vault stream's directory.
    const { snapshotBaseDir } = tenantPaths(dataDir, OWNER);
    const vaultStreamDirName = createHash("sha256").update("vault").digest("hex").slice(0, 32);
    const vaultDir = join(snapshotBaseDir, vaultStreamDirName);
    const files = readdirSync(vaultDir).filter((f) => /^\d+\.json$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    // Highest-version file is the one restore loads.
    const latest = files.map((f) => Number(f.replace(".json", ""))).sort((a, b) => a - b).pop()!;
    const target = join(vaultDir, `${latest}.json`);
    // Append garbage so the persisted state no longer matches its stateHash.
    writeFileSync(target, JSON.stringify({ tampered: true, garbage: "x".repeat(8) }), "utf8");

    // Reload: the vault snapshot fails closed → vault starts empty + a warn.
    const { sink, events } = captureSink();
    const s2 = makePersistentService(sink);
    await s2.initialize(); // must NOT throw

    // Vault started empty — the tampered intent is gone.
    expect(s2.getIntent("i-1")).toBeUndefined();

    // A corrupt/restore warn naming the vault stream was emitted.
    const warned = events.some(
      (e) =>
        e.level === "warn" &&
        (e.op === "restore.corrupt" || e.op === "restore.failed") &&
        e.attributes?.stream === "vault",
    );
    expect(warned).toBe(true);
  });
});

describe("crash-window — event log ahead of snapshot emits a gap warn", () => {
  it("an extra event appended after the last snapshot is detected on restore", async () => {
    // onShutdown cadence so snapshots only happen in stop(): this lets us append
    // an event AFTER the last snapshot without auto-snapshotting it.
    const s1 = new AttestiaService({
      ownerId: OWNER,
      defaultCurrency: "USDC",
      defaultDecimals: 6,
      persistence: { dataDir, snapshotCadence: "onShutdown" },
    });
    await s1.initialize();
    s1.declareIntent("i-1", "transfer", "d", { toAddress: "0xabc" });
    s1.snapshotAll(); // snapshot set stamped at the current log position

    // Append one more event AFTER the snapshot — the documented crash window.
    s1.approveIntent("i-1", "ok");
    // NOTE: no further snapshotAll(), and we do NOT call stop() (which would snapshot).

    // Reload: live log is ahead of the manifest → gap warn.
    const { sink, events } = captureSink();
    const s2 = new AttestiaService({
      ownerId: OWNER,
      defaultCurrency: "USDC",
      defaultDecimals: 6,
      telemetry: sink,
      persistence: { dataDir, snapshotCadence: "onShutdown" },
    });
    await s2.initialize();

    const gapWarn = events.find(
      (e) => e.op === "restore.crashWindow" && e.level === "warn",
    );
    expect(gapWarn).toBeDefined();
    expect(Number(gapWarn?.attributes?.gap)).toBeGreaterThanOrEqual(1);
  });
});

describe("governance mutations route through the durability gate (SEAM-2)", () => {
  const SIGNER = "rGovSignerAAAAAAAAAAAAAAAAAAAAAAA1";

  it("appends a GOVERNANCE_* event to the durable log and restores after restart", async () => {
    // ── First instance: add a signer through the service delegator. ──
    const s1 = makePersistentService();
    await s1.initialize();
    s1.addSigner(SIGNER, "Treasury lead", 2);

    // The mutation appended a governance domain event to the AUDIT TRUTH (the
    // durable event log) — exactly like every treasury/vault mutation. Before
    // SEAM-2, governance routes mutated the store directly and appended NOTHING.
    const govTypes = s1
      .readAllEvents()
      .map((e) => e.event.type)
      .filter((t) => t.startsWith("governance."));
    expect(govTypes).toContain("governance.signer.added");

    // The current policy reflects the signer.
    expect(s1.getCurrentPolicy().signers.some((sg) => sg.address === SIGNER)).toBe(true);

    await s1.stop();

    // ── Discard s1 → a new instance over the same dataDir restores governance. ──
    const s2 = makePersistentService();
    await s2.initialize();
    expect(s2.getCurrentPolicy().signers.some((sg) => sg.address === SIGNER)).toBe(true);
  });
});

describe("snapshot-ahead-of-log — fail closed, never silently adopt (DUR-COMPOSED-002)", () => {
  /**
   * Stamp the manifest AHEAD of the durable event log so restore sees a snapshot
   * the log cannot back. We seed real state + a real snapshot, then save a NEW
   * manifest snapshot (higher version) whose eventPosition exceeds the live log
   * position — exactly the shape of a log that was truncated/rolled back under a
   * newer snapshot. We use the public FileSnapshotStore.save (which recomputes a
   * valid stateHash) so the manifest itself passes integrity verification — the
   * only anomaly is that it is stamped ahead of the log.
   */
  function stampManifestAhead(eventPosition: number): void {
    const { snapshotBaseDir } = tenantPaths(dataDir, OWNER);
    const store = new FileSnapshotStore(snapshotBaseDir);
    store.save({
      streamId: "_manifest",
      version: eventPosition,
      state: { eventPosition, ts: new Date().toISOString() },
    });
  }

  it("restore warns AND fails closed when a snapshot is stamped ahead of the log", async () => {
    // Seed a small amount of durable state: log advances to position 1, and a
    // snapshot set (including a manifest@1) is written on shutdown.
    const s1 = makePersistentService();
    await s1.initialize();
    s1.declareIntent("i-1", "transfer", "d", { toAddress: "0xabc" });
    await s1.stop();

    // Forge a manifest stamped FAR ahead of the log (log is at position 1).
    stampManifestAhead(999);

    // Reload: the latest manifest (@999) is ahead of the live log (@1).
    const { sink, events } = captureSink();
    const s2 = makePersistentService(sink);

    // FAIL CLOSED: initialize() (→ restoreAll) refuses to adopt and throws.
    await expect(s2.initialize()).rejects.toThrow();

    // A crash-window-class WARN naming the snapshot-ahead direction fired.
    const aheadWarn = events.find(
      (e) =>
        e.op === "restore.crashWindow" &&
        e.level === "warn" &&
        e.attributes?.direction === "snapshotAheadOfLog",
    );
    expect(aheadWarn).toBeDefined();
    expect(Number(aheadWarn?.attributes?.gap)).toBeGreaterThanOrEqual(1);
  });

  it("proceeds (with a warn) when the explicit recovery override is set", async () => {
    const s1 = makePersistentService();
    await s1.initialize();
    s1.declareIntent("i-1", "transfer", "d", { toAddress: "0xabc" });
    await s1.stop();

    stampManifestAhead(999);

    const { sink, events } = captureSink();
    const s2 = new AttestiaService({
      ownerId: OWNER,
      defaultCurrency: "USDC",
      defaultDecimals: 6,
      telemetry: sink,
      persistence: { dataDir, allowSnapshotAheadOfLog: true },
    });

    // Override set → restore proceeds without throwing, but still warns.
    await expect(s2.initialize()).resolves.toBeUndefined();
    const aheadWarn = events.find(
      (e) =>
        e.op === "restore.crashWindow" &&
        e.attributes?.direction === "snapshotAheadOfLog",
    );
    expect(aheadWarn).toBeDefined();
  });
});

describe("per-tenant isolation — no cross-tenant leakage", () => {
  it("two tenants under the same dataDir get distinct full-hash directories", async () => {
    const a = new AttestiaService({
      ownerId: "tenant-a",
      defaultCurrency: "USDC",
      defaultDecimals: 6,
      persistence: { dataDir },
    });
    const b = new AttestiaService({
      ownerId: "tenant-b",
      defaultCurrency: "USDC",
      defaultDecimals: 6,
      persistence: { dataDir },
    });
    await a.initialize();
    await b.initialize();

    a.declareIntent("only-a", "transfer", "d", { toAddress: "0xa" });
    b.declareIntent("only-b", "transfer", "d", { toAddress: "0xb" });

    const dirA = tenantPaths(dataDir, "tenant-a").tenantDir;
    const dirB = tenantPaths(dataDir, "tenant-b").tenantDir;
    expect(dirA).not.toBe(dirB);

    // Each tenant only sees its own intent.
    expect(a.getIntent("only-a")).toBeDefined();
    expect(a.getIntent("only-b")).toBeUndefined();
    expect(b.getIntent("only-b")).toBeDefined();
    expect(b.getIntent("only-a")).toBeUndefined();

    // The directory name is the FULL 64-char sha256 hex, not a slice.
    const name = dirA.split(/[\\/]/).pop()!;
    expect(name).toMatch(/^[0-9a-f]{64}$/);
  });
});

// =============================================================================
// A16: Periodic checkpointing, dirty-subsystem flush & JSONL tail replay
// =============================================================================

describe("periodic checkpointing & JSONL tail replay (A16)", () => {
  it("skips per-mutation 6-stream snapshot writes below the checkpoint interval and recovers via tail replay on hard crash", async () => {
    const s1 = makePersistentService();
    await s1.initialize();

    // Perform audited mutations without calling stop() or snapshotAll()
    s1.declareIntent("crash-i1", "transfer", "Crash-safe transfer", { toAddress: "0xcrash" });
    s1.approveIntent("crash-i1", "approved before crash");
    s1.createEnvelope("crash-env", "Ops");
    s1.allocateToEnvelope("crash-env", USDC("750"));
    s1.addSigner("rCrashSignerAAAAAAAAAAAAAAAAAAAA1", "Crash Lead", 2);

    // Default periodic cadence (interval=50) did NOT write all 6 snapshots on every write
    const { snapshotBaseDir } = tenantPaths(dataDir, OWNER);
    const snapStore = new FileSnapshotStore(snapshotBaseDir);
    expect(snapStore.hasSnapshot("_manifest")).toBe(false);
    // Audit log IS durable immediately
    expect(s1.readAllEvents().length).toBe(4);

    // Simulate hard crash (discard s1 WITHOUT calling stop()).
    // New instance restores audited state via deterministic JSONL tail replay!
    const { sink, events } = captureSink();
    const s2 = makePersistentService(sink);
    await s2.initialize();

    expect(s2.getIntent("crash-i1")?.status).toBe("approved");
    expect(s2.listEnvelopes().find((e) => e.id === "crash-env")?.allocated).toBe("750.000000");
    expect(
      s2.getCurrentPolicy().signers.some((sg) => sg.address === "rCrashSignerAAAAAAAAAAAAAAAAAAAA1"),
    ).toBe(true);

    const crashWarn = events.find((e) => e.op === "restore.crashWindow");
    expect(crashWarn).toBeDefined();
    expect(Number(crashWarn?.attributes?.replayedEvents)).toBe(4);
  });

  it("flushes only dirty subsystems on periodic checkpoint and explicit flush()", async () => {
    const s1 = new AttestiaService({
      ownerId: OWNER,
      defaultCurrency: "USDC",
      defaultDecimals: 6,
      persistence: { dataDir, snapshotCadence: "periodic", snapshotIntervalEvents: 2 },
    });
    await s1.initialize();

    // Two vault mutations hit snapshotIntervalEvents = 2
    s1.declareIntent("p-i1", "transfer", "Batch 1", { toAddress: "0x1" });
    s1.approveIntent("p-i1", "ok");

    // Wait for async periodic checkpoint to complete via flush()
    await s1.flush();

    const { snapshotBaseDir } = tenantPaths(dataDir, OWNER);
    const snapStore = new FileSnapshotStore(snapshotBaseDir);
    expect(snapStore.hasSnapshot("vault")).toBe(true);
    expect(snapStore.hasSnapshot("_manifest")).toBe(true);
    // Unmodified subsystems were NOT unnecessarily serialized & fsynced!
    expect(snapStore.hasSnapshot("treasury")).toBe(false);
    expect(snapStore.hasSnapshot("governance")).toBe(false);
    expect(snapStore.hasSnapshot("registrar")).toBe(false);
  });

  it("replays full intent reject/execute/verify and governance remove/quorum tails on hard crash and supports afterEachMutation dirty flush", async () => {
    const s1 = makePersistentService();
    await s1.initialize();

    // Intent 1: declare -> reject
    s1.declareIntent("tail-rej", "transfer", "Reject tail", { toAddress: "0x1" });
    s1.rejectIntent("tail-rej", "policy denied");

    // Intent 2: declare -> approve -> execute -> verify
    s1.declareIntent("tail-ver", "transfer", "Verify tail", { toAddress: "0x2" });
    s1.approveIntent("tail-ver", "ok");
    s1.executeIntent("tail-ver", "eip155:1", "0xtxhash");
    s1.verifyIntent("tail-ver", true);

    // Governance: add two signers -> change quorum -> remove one signer
    const addr1 = "rTailSignerAAAAAAAAAAAAAAAAAAAAA1";
    const addr2 = "rTailSignerAAAAAAAAAAAAAAAAAAAAA2";
    s1.addSigner(addr1, "S1", 2);
    s1.addSigner(addr2, "S2", 1);
    s1.changeQuorum(2);
    s1.removeSigner(addr2);

    // Hard crash without stop() -> recover all via JSONL tail replay
    const s2 = makePersistentService();
    await s2.initialize();

    expect(s2.getIntent("tail-rej")?.status).toBe("rejected");
    expect(s2.getIntent("tail-ver")?.status).toBe("verified");
    expect(s2.getCurrentPolicy().quorum).toBe(2);
    expect(s2.getCurrentPolicy().signers.map((s) => s.address)).toEqual([addr1]);

    // Explicit afterEachMutation cadence flushes only dirty subsystem + manifest synchronously
    const s3 = new AttestiaService({
      ownerId: "tenant-after-each",
      defaultCurrency: "USDC",
      defaultDecimals: 6,
      persistence: { dataDir, snapshotCadence: "afterEachMutation" },
    });
    await s3.initialize();
    s3.declareIntent("sync-i1", "transfer", "Sync dirty", { toAddress: "0x3" });
    const { snapshotBaseDir } = tenantPaths(dataDir, "tenant-after-each");
    const store = new FileSnapshotStore(snapshotBaseDir);
    expect(store.hasSnapshot("vault")).toBe(true);
    expect(store.hasSnapshot("_manifest")).toBe(true);
    expect(store.hasSnapshot("treasury")).toBe(false);
  });

  it("replays treasury execution/funding-gate tails after snapshot, supports persistent attest + dirty ledger/gov/treasury snapshots, and awaits in-flight flushes on flush/stop", async () => {
    const s1 = makePersistentService();
    await s1.initialize();

    // Seed treasury payroll run (approved), distribution (approved), funding request (pending)
    s1.registerPayee("tp-1", "Alice", "0xAlice");
    s1.setPaySchedule("tp-1", [
      { id: "base", name: "Base", type: "base", amount: USDC("1000"), recurring: true, taxable: true },
    ]);
    s1.createPayrollRun("tail-run", { start: "2026-01-01", end: "2026-01-31", label: "2026-Jan" });
    s1.approvePayrollRun("tail-run");
    s1.createDistribution("tail-dist", "Bonus", "fixed", USDC("100"), [
      { payeeId: "tp-1", amount: USDC("100") },
    ]);
    s1.approveDistribution("tail-dist");
    s1.submitFunding("tail-fund", "Server", USDC("50"), "requester-1");

    // Take baseline snapshot so pre-execution treasury entities exist on disk
    s1.snapshotAll();

    // Now perform audited treasury executions + funding approval + persistent attest WITHOUT stop()
    s1.executePayrollRun("tail-run");
    const transactions = s1.treasury.getLedger().getTransactions();
    expect(transactions.length).toBeGreaterThan(0);
    s1.executeDistribution("tail-dist");
    s1.approveFundingGate("tail-fund", "gatekeeper-1", "approved");
    expect(s1.treasury.getLedger().getTransactions().slice(0, transactions.length)).toEqual(transactions);
    const report = s1.reconcile({
      intents: [],
      ledgerEntries: [],
      chainEvents: [],
    });
    await s1.attest(report);
    // listTrustedMerkleRoots materializes the dirty tree cleanly
    expect(s1.listTrustedMerkleRoots()).toHaveLength(1);

    // Hard crash -> s2 replays PAYROLL_EXECUTED, DISTRIBUTION_EXECUTED, FUNDING_GATE_APPROVED
    const s2 = makePersistentService();
    await s2.initialize();
    expect(s2.getPayrollRun("tail-run").status).toBe("executed");
    expect(s2.getDistribution("tail-dist")?.status).toBe("executed");
    expect(s2.getFundingRequest("tail-fund").status).toBe("gate1-approved");

    // Exercise _captureStreamState for ledger, treasury, governance, registrar + in-flight flush await on flush() and stop()
    const s3 = new AttestiaService({
      ownerId: "tenant-all-streams",
      defaultCurrency: "USDC",
      defaultDecimals: 6,
      persistence: { dataDir, snapshotCadence: "periodic", snapshotIntervalEvents: 1 },
    });
    await s3.initialize();
    s3.ledger.registerAccount({ id: "cash", type: "asset", name: "Cash" });
    s3.ledger.registerAccount({ id: "rev", type: "income", name: "Revenue" });
    s3.ledger.append([
      { id: "l1", accountId: "cash", type: "debit", money: USDC("10"), timestamp: "2026-01-01T00:00:00Z", correlationId: "c1" },
      { id: "l2", accountId: "rev", type: "credit", money: USDC("10"), timestamp: "2026-01-01T00:00:00Z", correlationId: "c1" },
    ]);
    s3.addSigner("rStreamSignerAAAAAAAAAAAAAAAAAAA1", "Lead", 1);
    // Immediately call flush() while periodic async flush is in flight
    await s3.flush();

    s3.registerPayee("p2", "Bob", "0xBob");
    s3.createPayrollRun("r2", { start: "2026-01-01", end: "2026-01-31", label: "Jan" });
    s3.approvePayrollRun("r2");
    s3.executePayrollRun("r2");
    const rep2 = s3.reconcile({ intents: [], ledgerEntries: [], chainEvents: [] });
    await s3.attest(rep2);
    // Immediately call stop() while periodic async flush is in flight
    await s3.stop();

    const { snapshotBaseDir } = tenantPaths(dataDir, "tenant-all-streams");
    const snapStore = new FileSnapshotStore(snapshotBaseDir);
    expect(snapStore.hasSnapshot("ledger")).toBe(true);
    expect(snapStore.hasSnapshot("governance")).toBe(true);
    expect(snapStore.hasSnapshot("treasury")).toBe(true);
    expect(snapStore.hasSnapshot("registrar")).toBe(true);
  });
});
