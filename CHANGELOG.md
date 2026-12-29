# Changelog

All notable changes to Attestia, organized by development phase.

---

## [Unreleased]

## [2.3.0] - 2026-12-29

### Added
- **Node & SDK route parity (`@attestia/node`, `@attestia/sdk`):** Added `GET /api/v1/verify/hash` (documented in OpenAPI) matching `client.verify.stateHash()`, with real-boundary route contract tests across all SDK namespaces against `createApp()` ([#60](https://github.com/mcp-tool-shop-org/attestia/pull/60)).
- **Non-secret API key identities (`@attestia/node`):** Added optional `ApiKeyRecord.id` and `deriveApiKeyIdentity()` / `resolveApiKeyIdentity()` so `auth.identity` records explicit non-secret IDs or deterministic `apikey:<16-hex-sha256>` digests rather than raw API key secrets ([#60](https://github.com/mcp-tool-shop-org/attestia/pull/60)).
- **O(1) readiness integrity & non-blocking persistence (`@attestia/event-store`, `@attestia/node`):** Added `verifyHeadIntegrity()` for O(1) `GET /ready` watermarks, kernel `Atomics.wait` lock backoff + `appendAsync()` on `JsonlEventStore`, `FileSnapshotStore.saveAsync()`, and periodic single-flight async checkpoints with explicit `flush()`/`stop()` on `AttestiaService` ([#60](https://github.com/mcp-tool-shop-org/attestia/pull/60)).
- **Trusted root anchoring & bounded portfolio concurrency (`@attestia/proof`, `@attestia/vault`, `@attestia/witness`):** Added optional `expectedRoot` anchoring to `verifyAttestationProof*`, `ObserveOptions.concurrency` bounded worker pool (default `8`) to `PortfolioObserver.observe()`, and fail-closed `validateXrplTxReceipt` + `XrplReceiptValidationError` ([#59](https://github.com/mcp-tool-shop-org/attestia/pull/59)).
- **GHCR build provenance attestation & CI parity (`docker.yml`, `release.yml`, `pages.yml`):** Emits SLSA build provenance attestations on GHCR tag pushes via `actions/attest-build-provenance`, enforces `check-site-version.mjs`, `check-spdx.mjs`, `pnpm audit --prod --audit-level=high`, and `pnpm typecheck` in `release.yml`, and adds `npm audit --audit-level=high` to `pages.yml` ([#58](https://github.com/mcp-tool-shop-org/attestia/pull/58)).

### Security
- **Replay, idempotency, and consensus hardening (`@attestia/node`, `@attestia/verify`):** Eliminated concurrent Ed25519 replay TOCTOU windows via synchronous single-flight slots + atomic `ReplayStore.tryClaim()`, scoped `idempotencyMiddleware` keys by tenant + principal + method + path + `Idempotency-Key` with in-flight coalescing, bound `POST /public/v1/verify/submit-report` to the authoritative `bundleHash` with optional Ed25519 verifier provenance (`409`/`403`), scoped `/metrics` auth strictly to `/metrics`, and anchored `/proofs/verify` endpoints to historical trusted roots ([#60](https://github.com/mcp-tool-shop-org/attestia/pull/60)).
- **Ledger, Merkle, chain observer, reconciler, and witness invariants (`@attestia/ledger`, `@attestia/proof`, `@attestia/verify`, `@attestia/chain-observer`, `@attestia/reconciler`, `@attestia/witness`):** Rejected mixed per-currency `decimals` with `LedgerError("CURRENCY_MISMATCH")`, hardened RFC 6962 `MerkleTree` level retention (`O(log N)` proofs) and `verifyProof` bounds/direction checks, reconciled `bundle.globalStateHash.subsystems.chains` against recomputed chain hashes, filtered unvalidated/failed XRPL & Solana transactions, indexed reconciler matchers by `(chainId, txHash)` with per-leg consumption, and deduplicated/key-bound witness quorum signers ([#59](https://github.com/mcp-tool-shop-org/attestia/pull/59)).
- **Container & site supply chain (`packages/node/Dockerfile`, `docker-compose.tls.yml`, `site/`):** Switched `@attestia/node` container to non-root `USER node`, digest-pinned `caddy:2.9.1-alpine`, and cleared all 7 Starlight site dependency advisories to `0 vulnerabilities` ([#58](https://github.com/mcp-tool-shop-org/attestia/pull/58)).

### Fixed
- **WCAG 2.2 AA site accessibility (`site/`):** Scoped light/dark contrast tokens, keyboard-scrollable code regions, search override placement, and mobile reflow ([#58](https://github.com/mcp-tool-shop-org/attestia/pull/58)).
- **Deterministic test suites & documentation alignment:** Pinned explicit seeds on all `fast-check` property/fuzz suites, replaced unseeded shuffle and real-timer HTTP retry sleeps with deterministic fake timers, guarded standalone `rippled` integration tests before collection, ratcheted V8 coverage gates (`80%`+ branch across `witness`, `chain-observer`, `node`), and reconciled root guides, RFC-009, package READMEs, and governance docs (`2,814` total tests) ([#57](https://github.com/mcp-tool-shop-org/attestia/pull/57), [#59](https://github.com/mcp-tool-shop-org/attestia/pull/59), [#60](https://github.com/mcp-tool-shop-org/attestia/pull/60)).

## [2.2.0] - 2026-12-16

### Added
- `EventMetadata.source` and `isEventMetadata` accept `"cognate"` as a first-class producer domain alongside `"vault"`, `"treasury"`, `"registrum"`, `"observer"`, and `"external"`, allowing `@attestia/event-store`'s `EventCatalog` to index and query Cognate AI-governance events directly (`catalog.listBySource("cognate")`) without weakening the runtime source guard ([#25](https://github.com/mcp-tool-shop-org/attestia/pull/25)).
- `@attestia/proof` (and `@mcptoolshop/attestia/proof`) exports `hashStoredEventLeaf` and `StoredEventLeafInput` to bind the append-only event store envelope (`globalPosition`, `streamId`, `version`, `appendedAt`, `hash`, `previousHash`) together with `event.type`, `event.metadata`, and `event.payload` into a deterministic RFC 8785 + SHA-256 Merkle leaf. Existing `hashAttestation` exports and hashes stay byte-identical ([#25](https://github.com/mcp-tool-shop-org/attestia/pull/25)).

## [2.1.7] - 2026-12-10

### Security

- **Ed25519 asymmetric request signing (`attestia-request-v1`)** ([#53](https://github.com/mcp-tool-shop-org/attestia/pull/53)):
  - Added `attestia-request-v1` Ed25519 request signing and verification across `@attestia/node` (`ED25519_KEYS`, `SIGNED_REQUESTS_MODE=optional|enforce|enforce-all`, RFC 8785 JCS body verification, ±300 s timestamp window, pluggable 600 s `ReplayStore`, body actor-to-signer binding) and `@attestia/sdk` (`signRequest`, `signingKey` option).
- **Fail-closed production multi-sig witness default** ([#53](https://github.com/mcp-tool-shop-org/attestia/pull/53)):
  - `MultiSigWitness` now throws `MultiSigRequiredError` in production profiles (`NODE_ENV=production` / `production: true`) unless `governance` is configured or `allowSingleSignerFallback: true` is explicitly opted in.
- **Hardened TLS Compose template** ([#53](https://github.com/mcp-tool-shop-org/attestia/pull/53)):
  - Added `docker-compose.tls.yml` and `Caddyfile.tls` terminating TLS 1.2/1.3 with HSTS/CSP/X-Content-Type-Options/X-Frame-Options headers and isolating `@attestia/node` on an `internal: true` Docker network.
- **Per-file SPDX headers & governance documentation** ([#54](https://github.com/mcp-tool-shop-org/attestia/pull/54)):
  - Added `scripts/check-spdx.mjs` enforcing `Copyright (c) 2026 MCP Tool Shop` and `SPDX-License-Identifier: MIT` across all 427 tracked `.ts`/`.mjs` files in CI.
  - Added `MAINTAINERS.md` and `GOVERNANCE.md`, and updated `CONTRIBUTING.md` and `SECURITY.md` for OpenSSF Silver/Gold & OSPS Baseline Level 2 readiness.

### Fixed

- **Dynamic landing-page version binding** ([#52](https://github.com/mcp-tool-shop-org/attestia/pull/52)): bound `site/src/site-config.ts` to root `package.json`, triggered `pages.yml` on `package.json`, and added `scripts/check-site-version.mjs` CI drift guard.
- **Monorepo publish surface hygiene**: marked internal inlined `@attestia/*` workspace packages `"private": true` so `shipcheck pack` Gate H verifies only the published `@mcptoolshop/attestia` bundle tarball.

### Docs

- Synced `README.md`, Starlight handbook (`index.md`, `reference.md`, `whats-new.md`), `site/src/site-config.ts`, and all 7 translated READMEs for `v2.1.7` (`2,696` tests).

## [2.1.6] - 2026-12-08

### Security
- Hardened GitHub Actions workflows (`ci.yml`, `docker.yml`, `pages.yml`, `release.yml`, `scorecard.yml`) with top-level `permissions: {}`, narrowest per-job permissions, `persist-credentials: false`, `--frozen-lockfile`, SHA-pinned actions, and digest-pinned `node:22-slim` in `packages/node/Dockerfile` ([#48](https://github.com/mcp-tool-shop-org/attestia/pull/48), [#49](https://github.com/mcp-tool-shop-org/attestia/pull/49)).
- Fixed CodeQL `js/clear-text-logging` alerts in `packages/node/src/main.ts` by logging boolean configuration flags instead of env-derived connection values ([#49](https://github.com/mcp-tool-shop-org/attestia/pull/49)).
- Added `.github/dependabot.yml`, `CONTRIBUTING.md`, updated `SECURITY.md` with advisory links and SLAs, and added OpenSSF Scorecard & Best Practices Passing badges to `README.md` ([#49](https://github.com/mcp-tool-shop-org/attestia/pull/49), [#50](https://github.com/mcp-tool-shop-org/attestia/pull/50)).

### Fixed
- Expanded `fast-check` fuzz suites across `proof`, `vault`, `reconciler`, `node`, and `ledger`, fixing non-integer/`NaN` bounds handling in `MerkleTree.getProof`, `parseAmount`/`formatAmount`, and whitespace-only `parseApiKeys` fields ([#49](https://github.com/mcp-tool-shop-org/attestia/pull/49)).

## [2.1.5] - 2026-12-06

### Changed
- Upgraded Vitest and `@vitest/coverage-v8` to `^4.1.12` across workspace packages and cleared esbuild advisory ([#46](https://github.com/mcp-tool-shop-org/attestia/pull/46)).
- Upgraded `@hono/node-server` to `^2.1.3`, added glob/minimatch overrides, added `workflow_dispatch` fallback, and pinned Atlas 1.28.0.

## [2.1.4] - 2026-12-01

- fix(deps): resolve 27 pnpm audit advisories incl. critical cross-spawn and hono (#39)
- fix(deps): resolve all 8 npm audit vulnerabilities in site/ (lockfile-only) (#40)

## [2.1.3] - 2026-10-25

### Security

- **Hono and `@hono/node-server` are upgraded in the node server (`@attestia/node` `0.2.4`).** `hono` `^4.13.13` and `@hono/node-server` `^1.19.17` clear 12 moderate and 1 low advisory in the HTTP service and its Docker image. No code change.
- **`@solana/web3.js` is upgraded to 3.x (`@attestia/chain-observer` `0.2.3`, `@mcptoolshop/attestia`).** Version 3 is built on `@solana/kit` and drops `jayson` and the `uuid` and `stream-json` versions it pinned, so the published bundle no longer carries their advisories. `pnpm audit --prod` reports no vulnerabilities at moderate or high.

### Fixed

- **`SolanaObserver` fails closed on integers above 2^53 − 1.** `@solana/web3.js` 3.x returns slots and parsed-instruction numbers as bigint. A value above `Number.MAX_SAFE_INTEGER` used to lose precision silently when narrowed to a number. It now raises an `ObserverError` with code `RPC_ERROR`, the chain id and a hint (`getStatus` reports it as `errorCode: "RPC_ERROR"`). Results are plain numbers and strings, as before.

### Changed

- The node image is built by the release workflow after the npm publish (#32), so the image tagged `latest` follows each release.

## [2.1.2] - 2026-10-25

### Docs

- **Release docs.** The README, HANDBOOK.md, the handbook and the landing page carry the 2.1.2 version, test counts from CI (2,594 tests, plus the bundle's 3 smoke tests, which CI's coverage run doesn't include), the event-type count (34, which three handbook pages gave as 32) and the 57 REST endpoints, with HANDBOOK.md's endpoint table rebuilt from the routes. The README and a new handbook page say what is new in 2.1. Handbook links that pointed at `/Attestia/` (a 404 on the case-sensitive Pages host) now point at `/attestia/`.
- Crash recovery is described in HANDBOOK.md and the handbook's architecture page, and the event-store README now says what holds after a resume from a torn tail. HANDBOOK.md no longer lists a corrupt middle line as recovered: by default (`verifyOnLoad: true`), the store refuses to open when a committed event in the middle of the log is damaged (`INTEGRITY_VIOLATION`).

### Fixed

- **`JsonlEventStore` no longer fuses the first post-crash append onto a torn last line (`@attestia/event-store` `0.2.3`).** When a writer crashed mid-write and left a partial final line without a trailing `\n`, reopening the store skipped the torn fragment on load (`parse_error`), but its first `append()` wrote directly onto that unterminated line. The newly appended event was fused onto the torn fragment, so the next load skipped the fused line as `parse_error` (losing the event) and failed closed with `INTEGRITY_VIOLATION` (`globalPosition` gap and `previousHash` mismatch on the following event). `JsonlEventStore` now detects during load when a non-empty file does not end with `\n` and, under the append lock after the external-advance check, writes and `fsync`s a lone `\n` before the first append and emits an `append.repair_newline` (`code: "TORN_TAIL_NEWLINE_REPAIRED"`) telemetry warning. The torn fragment stays on its own skipped line without truncating or rewriting the file.

## [2.1.1] - 2026-10-24

Not published separately; these changes ship in 2.1.2.

### Changed

- **Built-in Zod 4 validation issue wording in `details.issues[].message` and `ConfigError` text.** Built-in constraint messages use Zod 4's phrasing (`"Required"` → `"Invalid input: expected <type>, received undefined"`, `"String must contain …"` → `"Too small: …"`, and `"Invalid enum value …"` → `"Invalid option: …"`). The HTTP error envelope, error codes, issue paths, and every custom refinement message (`WITNESS_*` boot checks and `boundedRecord` entry/byte limits) are unchanged.
- **Zod 4 reports fewer follow-on issues and rejects non-finite numbers.** After a failed `.int()` check, Zod 4 stops checking that field, so a non-integer `PORT` reports one issue instead of also listing later fields, and a float under `.int().min(1)` gives one issue instead of two. Both still fail with the same code. `z.number()` now rejects `Infinity`; JSON can't carry it, so only direct programmatic calls are affected.

### Security

- **Upgrade `zod` to `^4.6.6` (resolved `4.6.7`) for `GHSA-mrhx-c7xc-m3w5`.** Moves `@attestia/node` and workspace peer resolutions (`viem` / `ox` / `abitype`) off `zod` 3.x to `zod` 4.6.7, adapting `ConfigSchema` (`WITNESS_ENABLED` boolean output default and custom issue code) and `boundedRecord` (`z.record(z.string(), z.unknown())` two-argument signature).

## [2.1.0] - 2026-10-14

### Added
- `ATTESTIA_EVENTS_FILE` opens that file as the configured owner's event log. Snapshots stay in the tenant directory. Other tenants keep their own log under the parent directory. Unset, the service stays in memory. The server image and compose set `/app/data/events.jsonl` on the `attestia-data` volume.

### Security

- **A malformed `API_KEYS` entry no longer puts the key in the startup error.** `parseApiKeys` echoed the raw entry, which holds the key, into its error, and `main.ts` prints that error to the startup log. The error now names the entry by position (`entry 2`) and the problem, and the invalid-role message no longer repeats the role, which holds the secret in an entry written in the wrong order. (CodeQL `js/clear-text-logging`.)

## [2.0.5] - 2026-10-01

### Fixed
- `@mcptoolshop/attestia` depends on `json-canonicalize` 2.0.0 exactly. Version 2.0.1 publishes no bundle, so a fresh install could not load the package.

## [2.0.4] - 2026-10-01

### Changed
- `@mcptoolshop/attestia/proof` and `@mcptoolshop/attestia/event-store` publish bundled declarations. `MerkleTree`, `EventStore`, and `DomainEvent` import from this package. The declarations no longer point at private `@attestia/*` names.
- `EventMetadata.source` accepts `external` for a producer outside vault, treasury, registrum, and observer. Cognate's AI-governance events use it.
- The public description states the proof job, names the financial domain this repository ships, and names Cognate and RepoMesh as the other two products.

## [2.0.3] - 2026-09-28

Docker image fix. No library API changes.

- **Node image builds again.** The builder installs dependencies after the package sources are copied, so workspace links such as `@attestia/types` survive. Package builds call `pnpm exec tsc`. pnpm inside the image is pinned to 10.28.2. The `@mcptoolshop/attestia` workspace package is included in the install set. The image creates `/app/data` for the compose volume.
- **Compose volumes** from the previous commit stay: `attestia-data` at `/app/data`, `rippled-data` for the standalone node.
- **Local compose stays unsecured.** `NODE_ENV` is `development`, which is the path the node accepts with no API key. Pretty logs are used only when `pino-pretty` is installed, so the production image still starts. A raw `docker run` keeps the image default `NODE_ENV=production` and still refuses to boot without `API_KEYS` or `JWT_SECRET`.

## [2.0.2] - 2026-06-21

npm front-door polish for `@mcptoolshop/attestia`. No library code changes.

- **Logo + badges on the npm package README** — the published README now carries
  the centered Attestia brand logo, npm/CI/license badges, and the language nav
  (the v2.0.1 README was bare text).
- **Translations** — the package README is now available in 7 languages
  (`README.{ja,zh,es,fr,hi,it,pt-BR}.md`).

## [2.0.1] - 2026-06-21

First npm release as a single bundled package, plus Node baseline modernization.
No library API changes from 2.0.0.

- **Published to npm as `@mcptoolshop/attestia`** — the whole Attestia library in
  one package (subpath exports per domain; the internal `@attestia/*` packages
  are inlined at build time, so there is no per-package sprawl).
  `npm install @mcptoolshop/attestia`. Published with provenance via GitHub
  Actions OIDC Trusted Publishing — no long-lived tokens.
- **Node baseline → 22 + 24** — dropped the stale Node 20 from CI; `engines.node`
  is now `>=22`.

## [2.0.0] - 2026-06-21

A second full hardening cycle plus the durability and API layers that make the
running service deliver Attestia's headline promise. Every finding below was
generated by parallel audit agents and independently verified by a cross-family
review (different model families from the author) before a fix was written; each
fix shipped with a regression test proven to fail against the old code first.

### Breaking

- **Merkle tree uses RFC 6962 odd-node promotion instead of self-duplication.**
  The previous tree duplicated an unpaired node, so a tree over `[a,b,c]` and one
  over `[a,b,c,c]` produced the **same root** (CVE-2012-2459 class) — letting a
  valid inclusion proof be minted for a phantom leaf against a genuine published
  root. The tree now promotes an unpaired node unchanged, so root values are
  unambiguous. **Merkle root values change**; any attestation proof minted under
  v1.x must be re-generated. This is the only breaking change.

### Security & correctness (cycle-2)

- **Production fails closed.** The node service refused to boot in production
  with no API keys and no JWT secret (previously it silently ran with synthetic
  admin auth and a client-supplied tenant).
- **Reconciliation no longer hides cross-currency outflows.** A debit in a
  different currency than the intent was dropped from the match total *and*
  marked reconciled; it is now flagged `CURRENCY_MISMATCH` and never silently
  swallowed. Decimal-scale mismatches normalize correctly across all three
  matchers; one malformed chain amount no longer aborts the whole batch.
- **Event-store tamper-evidence hardened.** Head-truncation can no longer hide
  behind a prepended unhashed line (genesis anchor enforced once any hashed
  event exists, plus globalPosition contiguity); cross-process stale-cache
  appends fail closed instead of forking the chain; a crashed writer's stale
  lock is now broken by PID-liveness instead of deadlocking all future appends.
- **Witness & consensus.** Multi-sig idempotency checks the combined multisign
  blob hash (lost-but-applied recovery now works); the signing payload + policy
  id bind per-signer weight and public key (closes a quorum-downgrade); public
  verification consensus counts *distinct* verifier identities and requires a
  shared bundle hash (was Sybil-forgeable).
- **Chains.** XRPL partial payments report `delivered_amount`, not the requested
  ceiling; EVM transfer de-duplication keys on `(txHash, logIndex)` so distinct
  transfers in one transaction are no longer dropped.
- **Money on the execution path.** Fixed distributions no longer round-trip
  through a JS number (precision loss above 2^53); distribution and payroll
  execution are atomic (no partial-commit / wedged-plan on a zero/negative
  payout).
- **Attestation binding.** An attestation's `registry_hash` is derived from /
  asserted against the snapshot it attests, and a new `verifyAttestationBinding`
  helper closes the constitution-drift gap for external verifiers.
- **API hardening.** Constant-time JWT comparison; bounded rate-limit and
  idempotency stores; request body-size limits; metrics auth in production;
  the funding dual-control binds approver identity to the authenticated caller.

### Added — Durability

- **The running service is now durable** (opt-in via `persistence.dataDir`).
  A durable hash-chained event log is the append-only audit record; subsystem
  snapshots are the restore path; state rehydrates on restart, per-tenant, with
  a crash-window warning when the log and snapshot diverge. Default remains
  in-memory, so existing embeddings are unaffected.

### Added — API, SDK & docs

- **Treasury, Vault, and Governance are now exposed over REST** (26 new
  authenticated endpoints: payroll, distributions, funding gates, budget
  envelopes, portfolio, multi-sig signer/quorum administration) behind the same
  auth, permission, tenant, idempotency, and body-limit middleware.
- **OpenAPI 3.1** document for the full authenticated `/api/v1` surface, with a
  test that fails if any mounted route is undocumented.
- **SDK** gains `treasury`, `vault`, and `governance` namespaces plus a
  `paginateAll` auto-iterator.

### Proactive & humanization

- Unified retry/backoff across EVM, XRPL, and Solana observers; per-attempt
  submit deadlines; graceful shutdown that drains and disposes resources;
  structured telemetry on the verify/proof/persistence/governance paths;
  operator-facing errors that carry a stable code, a clear message, and an
  actionable recovery hint.

### Known limitations (roadmap)

- Single-writer-per-tenant (multi-instance HA is future work); registrar restore
  rehydrates the current frontier, with deep-lineage replay from the durable log
  on the roadmap; event-log retention/compaction is roadmap; the funding
  gatekeeper allowlist is still a fixed pair pending an admin-managed identity
  set; in persistent mode a rejected mutation may leave a spurious audit event
  (validate-then-append refinement is roadmap).

Tests: 2,220 → **2,564**, all green.

## [1.0.1] - 2026-05-29

A full health-and-hardening pass plus a new observability and error-UX feature layer. No public API was removed; existing behavior is preserved and now better instrumented and explained.

### Security & correctness hardening

Resolved 6 CRITICAL, 14 HIGH, and 19 MEDIUM findings across 14 packages. Highlights:

- **Append-only lineage re-architecture** — lineage tracking reworked so that history is structurally unbroken and tamper-evident, not merely conventionally append-only.
- **Runtime dual-witness enforcement** — dual-witness validation is now enforced at runtime on critical operations, not only asserted at the type level.
- **Attestation-proof leaf binding** — Merkle inclusion proofs are bound to their attestation leaf, closing a proof-substitution gap.
- **Hash-chain genesis anchor** — the event hash chain is anchored to an explicit genesis marker so the first event cannot be silently replaced.
- **Tenant-scoped idempotency** — `Idempotency-Key` handling is scoped per tenant, preventing cross-tenant key collisions.
- **Verify-then-count multi-sig** — multi-sig quorum counts signatures only after verifying each one, preventing inflated quorum via unverified signatures.

### Added — Observability layer

- **Injectable telemetry** — domain packages accept an optional `Telemetry` sink (defaulting to a silent no-op), so verification and accounting run unobserved and free unless a host opts in. Telemetry is defensively guarded: a throwing sink can never break the operation it observes.
- **pino + Prometheus bridge** — the node service wires the telemetry contract to structured `pino` logging and Prometheus counters/histograms, including `attestia_witness_total{status}`.

### Added — Error-UX layer

- **`{ code, message, hint }` error envelope** — API errors carry a stable machine code, a safe human-readable message, and an actionable hint. Internal details never leak in 4xx responses.
- **Structured reconciliation discrepancies** — reconciliation responses now return discrepancies in a structured, machine-readable shape rather than free text.
- **Auditor report formatters** — verifier reports gain human-readable formatters for auditor consumption.
- **SDK typed errors** — the SDK surfaces typed errors with `hint` and `ValidationIssue` details for consumers.

### Fixed — Documentation accuracy

- Test counts updated from 1,928 to **2,220** across README, HANDBOOK, INDEX, the landing-page config, and the docs handbook.
- `VERIFICATION_GUIDE.md`: corrected the Step 4 replay example (auditors are pointed at `runVerification()`, which recomputes the global hash from replayed snapshots plus the bundle's own chain hashes; the prior snippet passed the global hash as `expectedHash` to `verifyByReplay()`, producing a spurious FAIL on any chain-observing node). Stale "1,107 tests" corrected to 2,220.
- Documented Node floor reconciled to **Node 20+** (CI tests Node 20 and 22) across VERIFICATION_GUIDE and HANDBOOK.
- HANDBOOK version corrected to 1.0.1; REST endpoint count stated as 34; event-type count reconciled to 34 (verified against the event-store catalog).
- INDEX workflow inventory corrected (3 workflows: ci, docker, pages).

### Security

- All dependency advisories cleared — **0 high/critical** advisories.

---

## [1.0.0] - 2026-02-27

### Added

- SHIP_GATE.md and SCORECARD.md for product standards
- Security & Data Scope section and scorecard in README
- Verify script in root package.json (build + typecheck + test)
- Standard footer in README

### Changed

- Bumped root version from 0.2.2 to 1.0.0

---

## [0.2.0] - 2026-02-18

### Added
- README.md for all 13 npm-published packages — house style with logo, badges, At a Glance, usage examples, API highlights, ecosystem table
- `files` field in package.json for packages that were missing it (vault, treasury, reconciler, witness, verify, event-store, node)

### Changed
- Bumped all 13 packages from 0.1.0 to 0.2.0

---

## Phase 12 — Institutionalization & Ecosystem Activation

### 12.1 — External Verification Network
- Exportable state bundles with SHA-256 bundle hash integrity verification
- `VerifierNode` class for standalone replay verification from bundle data
- Multi-verifier consensus with majority rule (>50% = PASS)
- 3 new event types: `verification.external.requested`, `verification.external.completed`, `verification.consensus.reached`

### 12.2 — Public Verification API
- Public routes at `/public/v1/verify/*` — no authentication required
- State bundle download, verifier report submission, consensus endpoint
- IP-based token bucket rate limiting (10 req/min per IP)
- CORS headers for browser-based verifiers
- OpenAPI 3.1 schema at `/public/v1/openapi.json`

### 12.3 — Cryptographic Proof Packaging
- `@attestia/proof` — new package for Merkle trees and inclusion proofs
- Binary SHA-256 Merkle tree with proof generation and verification
- Self-contained `AttestationProofPackage` — verifiable without full event store
- Proof API endpoints (authenticated + public)

### 12.4 — Compliance & Regulatory Readiness
- SOC 2 Type II control mappings (CC1–CC9 trust service criteria)
- ISO 27001 Annex A control mappings (A.8, A.12, A.14, A.18)
- Programmatic evidence generator with per-control pass/fail scoring
- Compliance API: framework listing, report generation, public summary
- RFC-008: Compliance Evidence Generation Protocol

### 12.5 — SDK & Integration Layer
- `@attestia/sdk` — new typed HTTP client SDK
- `HttpClient` with exponential backoff retry on 5xx, timeout via AbortController, API key injection
- `AttestiaClient` with namespace grouping: `intents`, `verify`, `proofs`
- Integration tests bridging SDK fetch to Hono `app.request()`

### 12.6 — Economic & Governance Hardening
- SLA policy types with 5 threshold operators (lte, gte, lt, gt, eq)
- `evaluateSla()` — advisory-only, fail-closed (missing metrics = FAIL)
- Tenant governance: create, suspend, reactivate, validate
- `GovernanceStore` extended with `sla_policy_set` events
- 3 new governance event types (34 total in catalog)
- Adversarial governance hardening tests: SLA manipulation, privilege escalation, replay integrity, rollback prevention, concurrent isolation, fail-closed boundaries

### 12.7 — Formal Specifications
- RFC-008: Compliance Evidence Generation Protocol
- RFC-009: External Verification Protocol

**Tests added in Phase 12:** ~302 new tests (1,928 total across 15 packages)

---

## Phase 11 — Multi-Chain Expansion

### 11.1 — Solana Observer
- Solana balance, token account, and transaction observation
- SPL token support with proper decimal handling
- Program log parsing for custom event extraction

### 11.2 — L2 Observers (Arbitrum, Base, Optimism)
- L2-specific EVM observer extensions
- Reorg handling and sequencer finality
- Cross-L2 reconciliation support

### 11.3 — XRPL EVM Sidechain
- XRPL EVM sidechain adapter for dual observation
- Bridge attestation across native XRPL and sidechain

### 11.4 — Multi-Sig Witness Governance
- Event-sourced N-of-M quorum governance (`GovernanceStore`)
- Canonical signing payloads (SHA-256 + RFC 8785)
- Signer add/remove/rotate with weight-based quorum
- Cross-chain invariant checks
- RFC-006: Multi-Chain Observer Protocol
- RFC-007: Multi-Signature Witness Protocol

**Tests added in Phase 11:** ~375 new tests (1,551 total across 13 packages)

---

## Phase 10.5 — Category Standardization & Institutional Adoption

- 5 formal RFCs (RFC-001 through RFC-005)
- Reference architecture (5-layer stack model)
- Integration guide with curl examples
- RFC governance process (Draft → Review → Final → Superseded)
- Institutional readiness checklist

---

## Phase 9 — Production Pilot, Audit Readiness & Reference Deployment

### 9.1 — Pilot Use Case & Export API
- Defined "monthly payroll reconciliation" pilot scope
- Added `GET /api/v1/export/events` (NDJSON stream)
- Added `GET /api/v1/export/state` (snapshot + GlobalStateHash)
- End-to-end payroll lifecycle test (declare → approve → execute → verify → reconcile → attest → export → replay verify)

### 9.2 — Event Store Hash Chaining & Integrity
- SHA-256 hash chain on all appended events (RFC 8785 canonicalization)
- `verifyIntegrity()` on both InMemory and JSONL event stores
- Snapshot `stateHash` computed on save, verified on load
- Backward-compatible: pre-chain events load without hashes

### 9.2 — Witness Retry & Graceful Degradation
- Exponential backoff retry with jitter for XRPL submissions
- Configurable `RetryConfig` (max attempts, base delay, max delay, jitter)
- `WitnessSubmitResult` union: `submitted` | `degraded`
- Permanent XRPL errors skip retry

### 9.3 — Startup Self-Check, Health & Business Metrics
- `initialize()` verifies event store integrity on startup
- `/ready` reports per-subsystem status (503 if critical subsystem down)
- Business metrics: `attestia_intents_total`, `attestia_reconciliation_total`, `attestia_attestation_total`, `attestia_witness_total`
- Append-only audit log with actor + timestamp

### 9.4 — Edge Case Testing
- Hash chain property tests (fast-check): any N events → valid chain; tamper any → break
- JSONL corruption recovery: truncated lines, corrupt middle, empty files
- Concurrent mutation tests: race conditions on approve, duplicate declares
- Idempotency conflict behavior documented
- Witness timeout → retry → degraded result
- Rate limit exhaustion → 429 + Retry-After → recovery
- Event catalog migration roundtrip for all 20 event types

### 9.5 — Performance Baseline & CI Gate
- Benchmarks: event store append/read, hash chain verification, GlobalStateHash, intent lifecycle
- `PERFORMANCE_BASELINE.md` with recorded numbers
- CI benchmark step (Node 22 only)

### 9.6 — Auditor Artifacts & Documentation
- `THREAT_MODEL.md` — STRIDE analysis per component
- `CONTROL_MATRIX.md` — 20 threat → control → file → test mappings
- `VERIFICATION_GUIDE.md` — Auditor step-by-step replay guide
- `UPGRADE_GUIDE.md` — Deploy without losing state
- `ARCHITECTURE.md` — Package graph, data flows, security model
- `SECURITY.md` — Responsible disclosure policy

**Tests added in Phase 9:** ~94 new tests (1,176 total)

---

## Phase 8 — Service Layer, API Surface & Operator Tooling

- `@attestia/node` — Hono REST API with 17 endpoints
- API-key + JWT authentication
- Auth-derived multi-tenancy via `TenantRegistry`
- Token-bucket rate limiting per identity
- Idempotency-Key header with TTL cache
- ETag generation for intent state
- Prometheus metrics (HTTP counters + histograms)
- Structured request logging (pino) with X-Request-Id
- Multi-stage Dockerfile + Docker Compose
- Env-based configuration via Zod schema
- Graceful shutdown on SIGTERM/SIGINT

**Tests at Phase 8 exit:** 1,013

---

## Phase 7 — Persistence & Event Sourcing

- `@attestia/event-store` — append-only event persistence
- `InMemoryEventStore` and `JsonlEventStore` implementations
- `EventStore` interface: `append()`, `read()`, `readAll()`, `subscribe()`
- `SnapshotStore` interface with InMemory and File implementations
- Event catalog: 20 domain event types with schema versioning
- Event migration support via chained upcasters

**Tests at Phase 7 exit:** 947+

---

## Phase 6 — Hardening

- RFC 8785 (JSON Canonicalization Scheme) for deterministic hashing
- `@attestia/verify` — replay verification + GlobalStateHash
- `@attestia/types` runtime tests (type guards, factories)
- Property-based testing (fast-check) for ledger + registrum
- CI pipeline: GitHub Actions, Node 20 + 22 matrix, coverage gates
- Docker-based XRPL integration testing (standalone rippled)

---

## Phase 5 — Cross-System Verification

- `@attestia/reconciler` — 3D cross-system matching (vault ↔ ledger ↔ chain)
- `@attestia/witness` — XRPL on-chain attestation via payment memos
- Reconciliation scoring: match, mismatch, partial per dimension
- Report hashing for tamper detection

---

## Phase 4 — Products

- `@attestia/vault` — Personal vault with envelope budgeting, intent lifecycle, portfolio observation
- `@attestia/treasury` — Org treasury with payroll, distributions, dual-gate funding

---

## Phase 3 — Core Engines

- `@attestia/ledger` — Append-only double-entry engine (ported from Python)
- `@attestia/chain-observer` — Multi-chain read-only observation (EVM + XRPL)

---

## Phase 2 — Foundation

- `@attestia/registrum` — Constitutional governance with 11 invariants, dual-witness, XRPL attestation (ported from standalone repo)
- `@attestia/types` — Shared domain types (zero deps)
- Monorepo scaffold with pnpm workspaces

---

## Phase 1 — Genesis

- Initial mission statement and research
- Architecture decisions documented in `DESIGN.md`
