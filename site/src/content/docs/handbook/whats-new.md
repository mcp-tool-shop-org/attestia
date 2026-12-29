---
title: What's new
description: What changed in Attestia 2.1, release by release.
sidebar:
  order: 5
---

This page covers the 2.1–2.3 releases through **2.3.0**. The full list is in the repository's [CHANGELOG.md](https://github.com/mcp-tool-shop-org/attestia/blob/main/CHANGELOG.md).

## 2.3.0: Security, invariant, durability, WCAG 2.2 AA & supply-chain hardening

- **Node, event store & SDK hardening (`@attestia/node`, `@attestia/event-store`, `@attestia/sdk`):** Eliminated plaintext API key leakage (`ApiKeyRecord.id` / `apikey:<16-hex-sha256>`), concurrent Ed25519 replay TOCTOU windows, and cross-principal idempotency races; added `GET /api/v1/verify/hash` SDK parity, O(1) `verifyHeadIntegrity()` readiness watermarks, kernel `Atomics.wait` lock backoff + `appendAsync()` / periodic async checkpoints, and cached attestation Merkle trees anchored to historical trusted roots ([#60](https://github.com/mcp-tool-shop-org/attestia/pull/60)).
- **Cryptographic, ledger & chain invariants (`@attestia/ledger`, `@attestia/proof`, `@attestia/verify`, `@attestia/chain-observer`, `@attestia/reconciler`, `@attestia/witness`, `@attestia/vault`):** Rejected mixed per-currency `decimals` (`LedgerError("CURRENCY_MISMATCH")`), added `O(log N)` Merkle level retention and `expectedRoot` anchoring, reconciled nested bundle chain hashes, filtered unvalidated/failed XRPL & Solana transactions, indexed reconciler matchers by `(chainId, txHash)`, added bounded-concurrency `PortfolioObserver.observe()`, and enforced fail-closed `validateXrplTxReceipt` + deduplicated witness quorum signers ([#59](https://github.com/mcp-tool-shop-org/attestia/pull/59)).
- **WCAG 2.2 AA site, non-root container & GHCR provenance (`site/`, `packages/node/Dockerfile`, `.github/workflows/`):** Scoped light/dark contrast tokens, cleared all 7 Starlight site dependency advisories (`0 vulnerabilities`), switched the Node container to `USER node`, digest-pinned Caddy, emitted SLSA build provenance on GHCR tag pushes, and aligned root guides & RFC-009 with live code (`2,814` tests; [#57](https://github.com/mcp-tool-shop-org/attestia/pull/57), [#58](https://github.com/mcp-tool-shop-org/attestia/pull/58)).

## 2.2.0: Cognate event source & stored-event Merkle leaf hashing

- **Cognate producer domain (`@attestia/types`, `@attestia/event-store`):** `EventMetadata.source` and `isEventMetadata` accept `"cognate"` as a first-class producer domain so `EventCatalog` can index and query Cognate AI-governance events directly (`catalog.listBySource("cognate")`).
- **Deterministic stored-event leaf hashing (`@attestia/proof`, `@mcptoolshop/attestia/proof`):** Exported `hashStoredEventLeaf` and `StoredEventLeafInput` to bind the append-only event store envelope and payload into an RFC 8785 + SHA-256 Merkle leaf while keeping `hashAttestation` byte-identical.

## 2.1.7: Ed25519 signed requests, fail-closed multi-sig, TLS Compose, and SPDX governance

- **Asymmetric request signing (`attestia-request-v1`):** `@attestia/node` and `@attestia/sdk` support Ed25519 request signatures (`ED25519_KEYS`, `SIGNED_REQUESTS_MODE=optional|enforce|enforce-all`) with RFC 8785 JCS body digests, a ±300 s timestamp window, a pluggable 600 s `ReplayStore`, and body actor-to-signer binding.
- **Fail-closed production multi-sig witness default:** `MultiSigWitness` now throws `MultiSigRequiredError` in production unless `governance` is configured or `allowSingleSignerFallback: true` is explicitly passed.
- **Hardened TLS Compose template:** `docker-compose.tls.yml` and `Caddyfile.tls` terminate TLS 1.2/1.3 with HSTS/CSP/X-Content-Type-Options/X-Frame-Options headers and isolate `@attestia/node` on an `internal: true` network.
- **Dynamic version binding & SPDX CI gates:** `site-config.ts` reads `package.json` dynamically (`scripts/check-site-version.mjs`), `scripts/check-spdx.mjs` enforces Copyright + `SPDX-License-Identifier: MIT` across all 427 tracked `.ts`/`.mjs` files, and `MAINTAINERS.md` / `GOVERNANCE.md` document roles, 2FA, DCO, and reproducible builds.

## 2.1.6: OpenSSF Scorecard & fuzzing expansion

- Hardened GitHub Actions workflows with top-level `permissions: {}`, SHA-pinned actions, `persist-credentials: false`, and digest-pinned `node:22-slim` in `packages/node/Dockerfile`.
- Expanded `fast-check` property-based fuzzing across `proof`, `vault`, `reconciler`, `node`, and `ledger`, and added OpenSSF Scorecard + Best Practices (`#17810`) badges.

## 2.1.2: crash recovery for the event log

A writer killed partway through a line can leave a torn last line with no trailing newline. Before 2.1.2, the first append after a restart was written onto that line. The next load then skipped the fused line, losing the new event, and refused to open the store.

Now `JsonlEventStore` (`@attestia/event-store` 0.2.3) notices on load that the file doesn't end in a newline. Before its first append, it writes and `fsync`s a lone newline, so the new event starts on a line of its own. It reports this as a `TORN_TAIL_NEWLINE_REPAIRED` telemetry warning.

What holds after a resume:

- Every event whose `append()` returned is on disk. An append that was in flight when the writer died never returned, and any torn fragment at the end of the file isn't recovered.
- A multi-event `append()` goes out in one write, so a crash can leave a prefix of its events committed. To see which landed, check `event.metadata.eventId` on the `StoredEvent` records from `read()` or `readAll()`, or check `streamVersion(streamId)`. The store doesn't index `eventId` or check it for uniqueness.
- The torn fragment stays in the file. The store never truncates or rewrites the log, and it skips the fragment as a `parse_error` line on every load.
- Events appended after the repair load and verify, in order with the events before the tear.
- The repair runs at most once per load. A file that already ends in `\n` or `\r\n`, or an empty file, gets no extra newline.

What is still refused: with the default `verifyOnLoad: true`, any damage that breaks the hash chain, such as a damaged event in the middle of the log, an edited event or a missing head, makes the store refuse to open (`INTEGRITY_VIOLATION`).

## 2.1.1: Zod 4

Validation moved to Zod 4.6.7, which fixes the `GHSA-mrhx-c7xc-m3w5` advisory in Zod 3.

The wording of built-in validation messages changed, both in the API's `details.issues[].message` and in `ConfigError` text:

| Before | Now |
|--------|-----|
| `Required` | `Invalid input: expected <type>, received undefined` |
| `String must contain …` | `Too small: …` |
| `Invalid enum value …` | `Invalid option: …` |

The HTTP error envelope, error codes, issue paths, and Attestia's own messages (the `WITNESS_*` boot checks and the record size limits) are unchanged. If you match on validation errors, match on codes and paths, not on message text.

Zod 4 also stops checking a field after its first failed `.int()` check, so some inputs report one issue where they used to report two. They still fail with the same code. `z.number()` now rejects `Infinity`. JSON can't carry it, so this only affects direct calls from code.

## 2.1.0: a durable event log for the service

`ATTESTIA_EVENTS_FILE` opens that file as the configured owner's event log. Snapshots stay in the tenant directory, and other tenants keep their own log under the parent directory. Unset, the service stays in memory. The server image and compose file set `/app/data/events.jsonl` on the `attestia-data` volume.

A malformed `API_KEYS` entry no longer puts the key in the startup error. The error names the entry by position and the problem.
