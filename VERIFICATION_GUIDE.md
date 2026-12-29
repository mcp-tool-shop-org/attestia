# Attestia — Auditor Verification Guide

Step-by-step guide for an independent auditor to verify Attestia's state integrity.

---

## Prerequisites

- Node.js 22+
- A running Attestia node (or the exported artifacts)
- `curl` or equivalent HTTP client

---

## Step 1: Export Events

Download the complete event log as NDJSON:

```bash
curl -H "X-Api-Key: YOUR_KEY" \
  http://localhost:3000/api/v1/export/events \
  -o events.ndjson
```

Each line is a JSON object with `{ event, streamId, version, globalPosition, appendedAt, hash, previousHash }`.

---

## Step 2: Export State Snapshot

Download the current state snapshot with GlobalStateHash:

```bash
curl -H "X-Api-Key: YOUR_KEY" \
  http://localhost:3000/api/v1/export/state \
  -o state.json
```

Response contains:
- `data.ledgerSnapshot` — all accounts and entries
- `data.registrumSnapshot` — all structural states and lineage
- `data.globalStateHash` — combined SHA-256 with per-subsystem hashes

---

## Step 3: Verify Hash Chain

Check that no events have been inserted, removed, or modified:

1. Parse each non-empty line of `events.ndjson` in global position order
2. Verify `globalPosition` is contiguous (increases by 1 with no gaps)
3. For each event with `hash` and `previousHash` fields:
   - Compute `SHA-256(canonicalize({ event: { type, metadata, payload }, streamId, version, globalPosition, appendedAt }) + previousHash)`
   - Compare to the stored `hash`
   - The first hashed event's `previousHash` must be `"genesis"`
4. Any mismatch or gap indicates tampering

You can run this check directly with `verifyHashChain(events)` from `@attestia/event-store` (`@mcptoolshop/attestia/event-store`). The node also performs this automatically on startup via `verifyIntegrity()`.

---

## Step 4: Replay Verification

Independently re-derive the state and compare it to what the exported state claims.

The `globalStateHash` folds together up to three subsystems — `ledger`, `registrum`, and optional `chains`. The ledger and registrum hashes are fully reproducible by replaying their snapshots. The **chain hashes are not** — they are derived from on-chain observation data and cannot be recomputed without RPC access. So the global hash must be recomputed from the *replayed* ledger + registrum snapshots **plus any `chainHashes`** — never by comparing a replay-only hash directly against `globalStateHash.hash` (on any chain-observing node that comparison fails spuriously, because replay alone omits the chain component).

> **Important:** `GET /api/v1/export/state` returns `{ data: { ledgerSnapshot, registrumSnapshot, globalStateHash } }` — it is a state snapshot wrapper, **not** an `ExportableStateBundle` (it omits `version`, `eventHashes`, `exportedAt`, and `bundleHash`). Passing raw `state.json` directly into `runVerification()` throws a `TypeError`. Assemble an `ExportableStateBundle` with `createStateBundle()` using the unwrapped snapshot and the event hashes from `events.ndjson`, then verify it and confirm the bundle's `globalStateHash.hash` matches the exported state's claimed hash:

```typescript
import { readFileSync } from "node:fs";
import { verifyHashChain } from "@attestia/event-store";
import type { HashedStoredEvent, StoredEvent } from "@attestia/event-store";
import { createStateBundle, runVerification } from "@attestia/verify";
import type { GlobalStateHash, LedgerSnapshot, RegistrarSnapshotV1 } from "@attestia/verify";

// 1. Parse and verify the exported NDJSON event stream from Step 1
const rawEvents = readFileSync("events.ndjson", "utf8")
  .split("\n")
  .filter((line) => line.trim().length > 0)
  .map((line) => JSON.parse(line) as StoredEvent & Partial<HashedStoredEvent>);

const chainResult = verifyHashChain(rawEvents);
if (!chainResult.valid) {
  throw new Error(`Event hash chain invalid: ${JSON.stringify(chainResult.errors)}`);
}
const eventHashes = rawEvents.map((e) => e.hash ?? String(e.globalPosition));

// 2. Unwrap the state snapshot from Step 2 (GET /api/v1/export/state)
const { data: state } = JSON.parse(readFileSync("state.json", "utf8")) as {
  data: {
    ledgerSnapshot: LedgerSnapshot;
    registrumSnapshot: RegistrarSnapshotV1;
    globalStateHash: GlobalStateHash;
  };
};

// 3. Assemble a valid ExportableStateBundle and cross-check against exported globalStateHash
const bundle = createStateBundle(
  state.ledgerSnapshot,
  state.registrumSnapshot,
  eventHashes,
  state.globalStateHash.subsystems.chains,
);
if (bundle.globalStateHash.hash !== state.globalStateHash.hash) {
  throw new Error(
    `Exported GlobalStateHash mismatch: node claimed ${state.globalStateHash.hash}, computed ${bundle.globalStateHash.hash}`,
  );
}

// 4. Run full replay + per-subsystem verification on the assembled bundle
const report = runVerification(bundle, { verifierId: "auditor-1" });

console.log(report.verdict);          // "PASS" or "FAIL"
console.log(report.subsystemChecks);  // ledger / registrum / global / chain:* breakdown
console.log(report.discrepancies);    // human-readable reasons on FAIL
```

*(If you instead downloaded a pre-assembled `ExportableStateBundle` from `GET /public/v1/verify/state-bundle`, unwrap `{ data: bundle }` and pass `bundle` directly to `runVerification(bundle, { verifierId: "auditor-1" })`.)*

Internally, `runVerification`:

1. Verifies bundle integrity (`verifyBundleIntegrity`) — recomputing `bundleHash`, `globalStateHash`, and subsystem hashes.
2. Replays the ledger and registrum from their snapshots via `verifyByReplay()` — **without** passing `expectedHash`, since the per-subsystem and global comparisons are done explicitly in the following steps.
3. Recomputes each subsystem hash (`ledger`, `registrum`) and compares it to the bundle's claim.
4. Recomputes the GlobalStateHash from the replayed snapshots **plus `bundle.chainHashes`** (RFC 8785 + SHA-256) and compares it to `globalStateHash.hash`.

If the verdict is `PASS`, the state is proven lossless and deterministic.

If you only need to confirm the **ledger + registrum** replay in isolation (e.g. a node with no chain observers), call `verifyByReplay()` directly — but do **not** pass a chain-inclusive global hash as `expectedHash`, because replay alone cannot reproduce chain hashes:

```typescript
import { verifyByReplay } from "@attestia/verify";

const result = verifyByReplay({
  ledgerSnapshot: state.ledgerSnapshot,
  registrumSnapshot: state.registrumSnapshot,
  // no expectedHash — global comparison belongs to runVerification() (Step 4 above)
});

console.log(result.verdict); // "PASS" or "FAIL"
```

---

## Step 5: Cross-Reference Audit Log & Attestations

Query the tenant-scoped audit log and recorded attestations:

```bash
curl -H "X-Api-Key: YOUR_KEY" \
  http://localhost:3000/api/v1/audit-logs

curl -H "X-Api-Key: YOUR_KEY" \
  http://localhost:3000/api/v1/attestations
```

Each attestation record contains:
- `reportHash` — SHA-256 of the reconciliation report
- `attestedAt` — timestamp of attestation
- `witnessRecord` — XRPL transaction details (if witness was available)

---

## Step 6: Verify On-Chain Witness Records

For each attestation with a `witnessRecord`:

1. Look up the XRPL transaction hash on the XRPL ledger
2. Decode the memo field (hex → UTF-8 JSON)
3. Compare the `reportHash` in the memo to the attestation's `reportHash`
4. Verify the transaction was signed by the expected witness account

---

## Verification Checklist

- [ ] Event hash chain is valid (no breaks, no gaps)
- [ ] GlobalStateHash matches after replay
- [ ] Ledger subsystem hash matches independently
- [ ] Registrum subsystem hash matches independently
- [ ] Attestation report hashes are consistent
- [ ] XRPL witness records match attestation records
- [ ] Audit log entries correspond to API actions
- [ ] No events exist after the snapshot timestamp (state is current)

---

## Automated Verification

Run the full test suite to verify all invariants programmatically:

```bash
pnpm test        # 2,696 tests (2,693 CI + 3 bundle smoke tests)
pnpm bench       # Performance within baselines
```

The `packages/node/tests/pilot/payroll-lifecycle.test.ts` suite performs an end-to-end verification of the complete flow.
