# Scorecard

> Score a repo before remediation. Fill this out first, then use SHIP_GATE.md to fix.

**Repo:** Attestia
**Date:** 2026-02-27
**Type tags:** [npm] [container] [complex]

## Pre-Remediation Assessment

| Category | Score | Notes |
|----------|-------|-------|
| A. Security | 9/10 | SECURITY.md, THREAT_MODEL.md, CONTROL_MATRIX.md all present; no telemetry |
| B. Error Handling | 8/10 | Typed errors across packages |
| C. Operator Docs | 9/10 | Comprehensive docs (HANDBOOK, ROADMAP, DESIGN, ARCHITECTURE, etc.) |
| D. Shipping Hygiene | 7/10 | CI with coverage + Codecov, but no verify script, no dependency scan, pre-1.0 version |
| E. Identity (soft) | 10/10 | Logo, translations, landing page, metadata all present |
| **Overall** | **43/50** | |

## Key Gaps

1. No SHIP_GATE.md or SCORECARD.md for formal standards tracking
2. No verify script in root package.json
3. Version still at 0.2.2 — needs promotion to 1.0.0
4. No Security & Data Scope summary in README (despite having THREAT_MODEL.md)

## Remediation Priority

| Priority | Item | Estimated effort |
|----------|------|-----------------|
| 1 | Add SHIP_GATE.md + SCORECARD.md + verify script | 5 min |
| 2 | Add Security & Data Scope + scorecard to README | 3 min |
| 3 | Bump version to 1.0.0 + update CHANGELOG | 2 min |

## Post-Remediation

| Category | Before | After |
|----------|--------|-------|
| A. Security | 9/10 | 10/10 |
| B. Error Handling | 8/10 | 10/10 |
| C. Operator Docs | 9/10 | 10/10 |
| D. Shipping Hygiene | 7/10 | 10/10 |
| E. Identity (soft) | 10/10 | 10/10 |
| **Overall** | **43/50** | **50/50** |

> **Gate D evidence (reconciled against live CI & release workflows):** Defended by `pnpm verify` (`pnpm build && pnpm typecheck && pnpm test`), `pnpm typecheck` (`pnpm -r exec tsc --noEmit`), `node scripts/check-spdx.mjs`, `node scripts/check-site-version.mjs`, `@dogfood-lab/atlas` check, and a production dependency vulnerability scan in CI (`pnpm audit --prod --audit-level=high`, Node 22 job in `.github/workflows/ci.yml` — fails CI on high/critical production advisories, non-blocking only on registry/network outage). Releases publish `@mcptoolshop/attestia` (`packages/attestia`, v2.2.0) to npm via OIDC Trusted Publishing with Sigstore provenance (`.github/workflows/release.yml`), followed by a GitHub Release and GHCR container image (`.github/workflows/docker.yml`).
>
> **Coverage enforcement posture:** Per-package V8 coverage thresholds are enforced by Vitest during `pnpm test:coverage` in `.github/workflows/ci.yml` (75–95% statement floors by package, e.g., `ledger` and `proof` at 95%, `registrum` at 94%, `chain-observer`/`event-store`/`types`/`verify` at 90%, `node`/`reconciler`/`sdk`/`treasury`/`vault` at 80%, `witness` at 75%). Codecov (`codecov.yml`, uploaded via OIDC in the isolated `codecov` job) runs strictly in **informational** mode (`project.default.informational: true`, `patch.default.informational: true`) with no fixed Codecov blocking target.
>
> **Dependency-advisory posture (2026-06-21, cycle-2):** `pnpm audit --prod --audit-level=high` is **clean (0 high)**. The newly-published `hono` CORS advisory (GHSA-88fw-hqm2-52qc — wildcard-origin reflection with credentials, fixed `>=4.12.25`) is **RESOLVED** — `packages/node` bumped `hono@^4.12.4` → `hono@^4.12.25` (currently `^4.13.23`); the CI dep-scan caught it on the v2.0.0 release PR and the bump cleared it. The earlier Stage A `hono` / `@hono/node-server` authorization-bypass advisories (GHSA-q5qw-h33p-qvwr, GHSA-wc8c-qw6v-h7f6) remain resolved (`@hono/node-server@^2.1.3`). `pnpm audit --prod` (moderate+) now reports **1 moderate**, all transitive in the read-only Solana RPC path under `@attestia/chain-observer` → `@solana/web3.js` (already at latest):
> - **bn.js** (GHSA-378v-28hj-76wf) and **ws** (GHSA-58qx-3vcg-4xpx) were patched via root `overrides` (`bn.js` 5.2.3, `ws` ^8.21.0) — semver-patch / API-identical; resolved versions are recorded in `pnpm-lock.yaml`.
> - **uuid** (<11.1.1, GHSA-w5hq-g745-h8pq) is **accepted, not patched**: the only fix is a risky major jump (10.x → 11.x) across `jayson`, and the affected `buf`-argument code path is not exercised on this read-only RPC route. Re-evaluate if `@solana/web3.js` ships a tree that drops `jayson` or moves to `uuid@11`.
>
> **Dependabot policy (`.github/dependabot.yml`):** `.github/dependabot.yml` is present for `github-actions` (`/`), `npm` (`/` and `/site`), and `docker` (`/packages/node`) and intentionally sets `open-pull-requests-limit: 0` per org-wide Scorecard policy. Routine version-update PRs are not auto-opened; security advisories remain monitored and production high/critical vulnerabilities are gated in CI via `pnpm audit --prod --audit-level=high`.
