<p align="center">
  <a href="README.md">English</a> | <a href="README.ja.md">日本語</a> | <a href="README.zh.md">中文</a> | <a href="README.es.md">Español</a> | <a href="README.fr.md">Français</a> | <a href="README.hi.md">हिन्दी</a> | <a href="README.it.md">Italiano</a> | <a href="README.pt-BR.md">Português (BR)</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mcp-tool-shop-org/brand/main/logos/Attestia/readme.png" alt="Attestia" width="400">
</p>

<p align="center">
  <a href="https://github.com/mcp-tool-shop-org/Attestia/actions/workflows/ci.yml"><img src="https://github.com/mcp-tool-shop-org/Attestia/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://codecov.io/gh/mcp-tool-shop-org/Attestia"><img src="https://codecov.io/gh/mcp-tool-shop-org/Attestia/graph/badge.svg" alt="codecov"></a>
  <a href="https://mcp-tool-shop-org.github.io/attestia/"><img src="https://img.shields.io/badge/Landing_Page-live-blue" alt="Landing Page"></a>
  <a href="https://opensource.org/license/mit/"><img src="https://img.shields.io/badge/License-MIT-yellow" alt="MIT License"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/mcp-tool-shop-org/attestia"><img src="https://api.scorecard.dev/projects/github.com/mcp-tool-shop-org/attestia/badge" alt="OpenSSF Scorecard"></a>
  <a href="https://www.bestpractices.dev/projects/17810"><img src="https://www.bestpractices.dev/projects/17810/badge" alt="OpenSSF Best Practices"></a>
</p>

<p align="center"><strong>Proof that an event, a transaction, or a state transition happened, bound to a chain.</strong></p>

---

## Mission

We believe that money — wherever it lives, however it moves — deserves the same rigor as the systems that created it. Smart contracts execute. Blockchains record. But no one *attests*.

Attestia ships that layer for money: structural governance, deterministic accounting, and human-approved intent, across chains, organizations, and individuals.

We don't move your money. We prove what happened, constrain what can happen, and make the financial record unbreakable.

### What We Stand For

- **Truth over speed.** Every financial event is append-only, replayable, and reconcilable. If it can't be proven, it didn't happen.
- **Humans approve; machines verify.** AI advises, smart contracts execute, but nothing moves without explicit human authorization. Ever.
- **Structural governance, not political governance.** We don't vote on what's valid. We define invariants that hold unconditionally — identity is explicit, lineage is unbroken, ordering is deterministic.
- **Intent is not execution.** Declaring what you want and doing it are separate acts with separate gates. The gap between them is where trust lives.
- **Chains are witnesses, not authorities.** XRPL attests. Ethereum settles. But authority flows from structural rules, not from any chain's consensus.
- **Boring infrastructure wins.** The world doesn't need another DeFi protocol. It needs the accounting layer underneath — the financial plumbing that makes everything else trustworthy.

## Place in the system

Attestia, Cognate, and RepoMesh are three products.

**Attestia** proves that an event, a transaction, or a state transition happened, and binds that proof to a chain. The domain it ships is financial truth: personal vault, org treasury, and registrum. Its proof primitives are an append-only event store and Merkle proofs.

**Cognate** is the AI governance domain on those primitives: model lineage, policy decisions, agent capabilities, and prompt and output integrity. It does not keep a second event store.

**RepoMesh** is the release network: signed events, node manifests, and an XRPL-anchored trust clock. It keeps its own RFC 6962 ledger. It does not use Attestia's Merkle tree.

Cognate calls Attestia when it needs a proof, and RepoMesh when it needs a release checked.

---

## Architecture

Attestia is three systems, one truth:

```
┌─────────────────────────────────────────────────────────┐
│                      ATTESTIA                           │
│                                                         │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │
│  │   Personal   │  │     Org      │  │              │  │
│  │    Vault     │  │   Treasury   │  │   Registrum  │  │
│  │              │  │              │  │              │  │
│  │  Observe.    │  │  Distribute. │  │  Govern.     │  │
│  │  Budget.     │  │  Account.    │  │  Attest.     │  │
│  │  Allocate.   │  │  Reconcile.  │  │  Constrain.  │  │
│  └──────┬───────┘  └──────┬───────┘  └──────┬───────┘  │
│         │                 │                 │           │
│         └────────────┬────┘                 │           │
│                      │                      │           │
│              ┌───────┴───────┐              │           │
│              │  Cross-System │◀─────────────┘           │
│              │ Reconciliation│                           │
│              └───────┬───────┘                           │
│                      │                                   │
│              ┌───────┴───────┐                           │
│              │ XRPL Witness  │                           │
│              │  (attestation)│                           │
│              └───────────────┘                           │
└─────────────────────────────────────────────────────────┘
```

| System | Role | Origin |
|--------|------|--------|
| **Personal Vault** | Multi-chain portfolio observation, envelope budgeting, intent declaration | Evolved from NextLedger |
| **Org Treasury** | Deterministic payroll, DAO distributions, dual-gate funding, double-entry ledger | Evolved from Payroll Engine |
| **Registrum** | Structural registrar — 11 invariants, dual-witness validation, XRPL attestation | Unchanged — constitutional layer |

---

## Try it in 2 minutes

The fastest way to understand Attestia is to watch one payment flow all the way through. The interactive demo runs the **full Intent → Approve → Execute → Verify → Attest → Proof** pipeline end to end — every stage computed for real against the actual domain packages (matching, hashing, XRPL-style attestation, Merkle proof), not a mock.

```bash
pnpm install   # Install all dependencies
pnpm build     # Build all packages
pnpm demo      # Walk the full pipeline (~10s, paced for readability)
```

You'll see a single payroll payment become an independently verifiable cryptographic proof, step by step. Add `--fast` to skip the pacing and run instantly: `pnpm demo --fast` (`pnpm demo --help` lists all flags).

---

## Core Pattern

Every interaction follows one flow:

```
Intent → Approve → Execute → Verify
```

1. **Intent** — A user or system declares a desired outcome
2. **Approve** — Registrum validates structurally; a human signs explicitly
3. **Execute** — The on-chain transaction is submitted
4. **Verify** — Reconciliation confirms; XRPL attests the record

No step is optional. No step is automated away.

---

## Principles

| Principle | Implementation |
|-----------|---------------|
| Append-only records | No UPDATE, no DELETE — only new entries |
| Fail-closed | Disagreement halts the system, never heals silently |
| Deterministic replay | Same events produce the same state, always |
| Advisory AI only | AI can analyze, warn, suggest — never approve, sign, or execute |
| Multi-chain observation | Ethereum, XRPL, Solana, L2s — chain-agnostic read layer |
| Structural identity | Explicit, immutable, unique — not biometric, but constitutional |

---

## Status

Version 2.3.0. 15 workspace packages, 2,811 tests across 13 library packages plus 3 bundle smoke tests (2,814 total), 91.0–100% statement coverage per package, all green. Building in public.

| Package | Tests | Purpose |
|---------|-------|---------|
| `@attestia/types` | 75 | Shared domain types (zero deps) |
| `@attestia/registrum` | 423 | Constitutional governance — 11 invariants, dual-witness |
| `@attestia/ledger` | 163 | Append-only double-entry engine |
| `@attestia/chain-observer` | 315 | Multi-chain read-only observation (EVM + XRPL + Solana + L2s) |
| `@attestia/vault` | 94 | Personal vault — portfolios, budgets, intents |
| `@attestia/treasury` | 109 | Org treasury — payroll, distributions, funding gates |
| `@attestia/reconciler` | 110 | 3D cross-system matching + Registrum attestation |
| `@attestia/witness` | 323 | XRPL on-chain attestation, fail-closed multi-sig governance, retry |
| `@attestia/verify` | 277 | Replay verification, compliance evidence, SLA enforcement |
| `@attestia/event-store` | 277 | Append-only event persistence, JSONL, hash chain, 34 event types |
| `@attestia/proof` | 113 | Merkle trees (RFC 6962), inclusion proofs, attestation proof packaging |
| `@attestia/sdk` | 119 | Typed HTTP client SDK with Ed25519 request signing (`attestia-request-v1`) |
| `@attestia/node` | 413 | Hono REST API — durable persistence, Ed25519 signed requests, auth, multi-tenancy, OpenAPI |
| `@mcptoolshop/attestia` | 3 | The published npm package: every library above in one bundle, with subpath exports (smoke tests, run by `pnpm test`) |
| `@attestia/demo` | — | Interactive CLI demo — walk through the full Attestia pipeline (private, no tests) |

### What's new

- **2.3.0: Security, invariant, durability, WCAG 2.2 AA & supply-chain hardening.** Eliminated plaintext API key leakage (`ApiKeyRecord.id` / hashed identities), concurrent Ed25519 replay TOCTOU windows, and cross-principal idempotency races; added `GET /api/v1/verify/hash` SDK parity, O(1) `verifyHeadIntegrity()` readiness checks, non-blocking `appendAsync()` / periodic checkpoints, cached Merkle trees with historical trusted root anchoring, mixed-decimal ledger guards, validated XRPL/Solana observer & witness receipt verification, non-root Node container + SLSA GHCR build provenance, and WCAG 2.2 AA site contrast with `0` site advisories (`2,814` tests; [#57](https://github.com/mcp-tool-shop-org/attestia/pull/57)–[#60](https://github.com/mcp-tool-shop-org/attestia/pull/60)).
- **2.2.0: Cognate event source & stored-event Merkle leaf hashing.** Added `"cognate"` as a first-class `EventMetadata.source` producer domain for `@attestia/event-store` indexing (`catalog.listBySource("cognate")`) and exported `hashStoredEventLeaf` / `StoredEventLeafInput` from `@attestia/proof` (`@mcptoolshop/attestia/proof`) for deterministic RFC 8785 + SHA-256 Merkle leaves over append-only event store envelopes ([#25](https://github.com/mcp-tool-shop-org/attestia/pull/25)).
- **2.1.7: Ed25519 signed requests, fail-closed multi-sig, TLS Compose, and SPDX governance.** Added asymmetric `attestia-request-v1` Ed25519 request signing across `@attestia/node` (`ED25519_KEYS`, `SIGNED_REQUESTS_MODE`, JCS canonical body verification, replay window, actor binding) and `@attestia/sdk`, made `MultiSigWitness` fail closed with `MultiSigRequiredError` in production unless `governance` is configured, added hardened `docker-compose.tls.yml` + `Caddyfile.tls`, bound `site-config.ts` dynamically to `package.json` (`scripts/check-site-version.mjs`), and added CI-enforced per-file SPDX headers (`scripts/check-spdx.mjs`), `MAINTAINERS.md`, and `GOVERNANCE.md`.
- **2.1.6: OpenSSF Scorecard & fuzzing expansion.** Hardened all GitHub Actions workflows (`permissions: {}`, SHA-pinned actions, digest-pinned `Dockerfile`), expanded `fast-check` fuzz suites across `proof`, `vault`, `reconciler`, `node`, and `ledger`, and added OpenSSF Scorecard + Best Practices (`#17810`) badges.
- **2.1.2: crash recovery for the event log.** If a writer is killed partway through a line, `JsonlEventStore` skips the torn last line on reopen, and its first append writes a newline so new events start on a fresh line. The torn fragment stays in the file and is skipped on every load. Events whose `append()` returned are on disk. A damaged event in the middle of the log still makes the store refuse to open (`INTEGRITY_VIOLATION`, with the default `verifyOnLoad: true`). The event-store README says [what holds after a resume](packages/event-store/README.md).
- **2.1.1: Zod 4.** Validation now runs on Zod 4.6.7. The wording of built-in validation messages in `details.issues[].message` and in `ConfigError` text changed (for example, `"Required"` is now `"Invalid input: expected <type>, received undefined"`). Error codes, issue paths, the HTTP error envelope and Attestia's own refinement messages are unchanged, so match on codes and paths, not message text.
- **2.1.0: a durable event log for the service.** `ATTESTIA_EVENTS_FILE` opens that file as the configured owner's event log. Unset, the service stays in memory. A malformed `API_KEYS` entry no longer puts the key in the startup error.

See [CHANGELOG.md](CHANGELOG.md) for the full list.

### Development

```bash
pnpm install          # Install all dependencies
pnpm build            # Build all packages
pnpm test             # Run all tests (2,814)
pnpm test:coverage    # Run with coverage reporting
pnpm typecheck        # Type-check all packages
pnpm bench            # Run benchmarks
```

### XRPL Integration Testing

A standalone `rippled` node runs in Docker for deterministic on-chain integration tests — no testnet dependency, no faucet, sub-second ledger close.

```bash
docker compose up -d              # Start standalone rippled
pnpm --filter @attestia/witness run test:integration  # Run on-chain round-trip tests
docker compose down               # Stop rippled
```

### Documentation

| Document | Purpose |
|----------|---------|
| [HANDBOOK.md](HANDBOOK.md) | Executive overview and full package reference |
| [ROADMAP.md](ROADMAP.md) | Phase-by-phase project roadmap |
| [DESIGN.md](DESIGN.md) | Architecture decisions |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Package graph, data flows, security model |
| [REFERENCE_ARCHITECTURE.md](REFERENCE_ARCHITECTURE.md) | 5-layer stack, deployment patterns, trust boundaries |
| [INTEGRATION_GUIDE.md](INTEGRATION_GUIDE.md) | API integration with curl examples + SDK usage |
| [VERIFICATION_GUIDE.md](VERIFICATION_GUIDE.md) | Auditor step-by-step replay guide |
| [THREAT_MODEL.md](THREAT_MODEL.md) | STRIDE analysis per component |
| [CONTROL_MATRIX.md](CONTROL_MATRIX.md) | Threat → control → file → test mappings |
| [SECURITY.md](SECURITY.md) | Responsible disclosure policy |
| [INSTITUTIONAL_READINESS.md](INSTITUTIONAL_READINESS.md) | Adoption readiness checklist |
| [PERFORMANCE_BASELINE.md](PERFORMANCE_BASELINE.md) | Recorded benchmarks |

---

## Security & Data Scope

- **Data accessed:** Reads and writes financial ledger entries, attestation records, and cryptographic proofs. The service writes its event log to the file named by `ATTESTIA_EVENTS_FILE` when it is set. Connects to blockchain nodes (XRPL) when witness module is active.
- **Data NOT accessed:** No telemetry. No user credential storage. No third-party analytics.
- **Integrity on disk:** the event log is append-only and hash-chained. A torn last line from a crash is skipped and the log resumes; any damage that breaks the chain makes the store refuse to open by default.
- **Permissions required:** Read/write access to local data directories. Network access for blockchain attestation only. See [THREAT_MODEL.md](THREAT_MODEL.md) for full STRIDE analysis.

## Scorecard

| Gate | Status |
|------|--------|
| A. Security Baseline | PASS |
| B. Error Handling | PASS |
| C. Operator Docs | PASS |
| D. Shipping Hygiene | PASS |
| E. Identity | PASS |

## License

[MIT](LICENSE)

---

Built by <a href="https://mcp-tool-shop.github.io/">MCP Tool Shop</a>
