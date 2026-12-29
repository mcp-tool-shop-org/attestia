# Governance

This document defines the governance model, code review standards, licensing/DCO rules, and reproducible build verification steps for **Attestia** (`mcp-tool-shop-org/attestia`) (OSPS-GV-01.02, OSPS-LE-01.01).

## Constitutional Design Invariants

Every change to Attestia must preserve its six non-negotiable invariants enforced in code:

1. **Intent → Approve → Execute → Verify:** No step is optional; AI remains strictly advisory.
2. **Append-only records:** Event stores and ledgers prohibit `UPDATE` and `DELETE`.
3. **Fail-closed:** Disagreements, malformed configs, missing production credentials, and unconfigured production multi-sig witnessing halt execution instead of silently healing.
4. **Deterministic replay:** `bigint` double-entry arithmetic and RFC 8785 canonical JSON produce identical `GlobalStateHash` values on replay.
5. **Multi-chain read-only observation:** Chain observers hold no signing authority.
6. **Structural identity:** Explicit, immutable, unique identifiers enforced by `@attestia/registrum`'s 11 invariants.

## Decision-Making & Emeritus Process

- **Lead Maintainer:** Holds decision authority on breaking API/schema changes, constitutional invariants, security advisories, and releases.
- **Co-Maintainers (as onboarded):** Share PR review, issue triage, dependency hygiene, and non-author peer review duties.
- **Emeritus Policy:** Maintainers inactive for 12+ months or stepping down move to Emeritus status, with privileged write/release permissions removed promptly.

## Code Review Standards (`code_review_standards`)

All pull requests targeting `main` must satisfy:

- [ ] `pnpm build` (including `@mcptoolshop/attestia` tsup + API Extractor `.d.ts` bundle) passes
- [ ] `pnpm typecheck` passes under strict TypeScript (`exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`)
- [ ] `pnpm test:coverage` passes across all workspace packages (including `fast-check` fuzz suites)
- [ ] `node scripts/check-spdx.mjs` passes (per-file `Copyright` + `SPDX-License-Identifier: MIT` headers)
- [ ] `node scripts/check-site-version.mjs` passes (version sync across manifests, landing site, and handbook)
- [ ] `npx --yes @dogfood-lab/atlas@1.28.0 check` passes
- [ ] `pnpm audit --prod --audit-level=high` reports zero high/critical production advisories
- [ ] Non-author peer review is required once `>= 2` active maintainers are onboarded (targeting `>= 50%` non-author review for OpenSSF Silver/Gold)

## Licensing & Developer Certificate of Origin (OSPS-LE-01.01)

- Attestia is licensed under the [MIT License](LICENSE).
- Every tracked `.ts`/`.mjs` source file begins with `Copyright (c) 2026 MCP Tool Shop` and `SPDX-License-Identifier: MIT`, verified in CI.
- Contributors certify their right to submit changes under the **Developer Certificate of Origin (DCO 1.1)** via `git commit -s` (`Signed-off-by: Name <email>`) (contribution convention; not enforced as a blocking CI check).

## Reproducible Builds & Container Digest Pinning (`build_reproducible`)

- Workspace dependencies are pinned in `pnpm-lock.yaml` and installed with `pnpm install --frozen-lockfile`.
- `packages/node/Dockerfile` pins its base image by immutable SHA-256 digest (`node:22-slim@sha256:...`).
- Production TLS ingress templates (`docker-compose.tls.yml`, `Caddyfile.tls`) pin image versions and isolate `@attestia/node` on an `internal: true` Docker network.
- Releases publish `@mcptoolshop/attestia` via npm OIDC Trusted Publishing with provenance attestations. To verify a deterministic local rebuild from any release tag:

```bash
git checkout v<version>
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @mcptoolshop/attestia pack
sha256sum mcptoolshop-attestia-*.tgz
```
