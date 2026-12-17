# Contributing to Attestia

Thank you for your interest in contributing to Attestia.

## Development Setup

Prerequisites:
- Node.js `>=22` (tested on Node 22 and 24)
- `pnpm` `10.x` (declared via `packageManager` in `package.json`)

Install dependencies, build all workspace packages, and run the verification suite:

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm typecheck
pnpm test
pnpm lint
```

Note: Build before running tests (`pnpm build && pnpm test`) because cross-package tests resolve `@attestia/*` workspace imports from each package's built `dist/` output.

## Engineering Standards

- **Correctness and determinism first:** Financial arithmetic uses `bigint` (no floating-point operations), event stores are append-only, and discrepancies fail closed.
- **Strict TypeScript:** All packages compile with `strict: true`, `exactOptionalPropertyTypes: true`, and `noUncheckedIndexedAccess: true`.
- **Tests required:** Include unit or property-based tests covering new behavior, edge cases, and failure modes.
- **No secrets or sensitive logging:** Never commit credentials, private keys, or unredacted sensitive configuration in logs.

## Pull Request Process

1. Open an issue or discuss substantial architectural changes before implementing them (look for **`good first issue`** for starter tasks).
2. Create a focused branch from `main` with clear, atomic commits signed off under the Developer Certificate of Origin (`git commit -s`).
3. Ensure `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `node scripts/check-spdx.mjs`, and `node scripts/check-site-version.mjs` pass cleanly.
4. Submit a pull request describing the change, invariants preserved, and verification performed. See [GOVERNANCE.md](GOVERNANCE.md) for the full review checklist.

## Security Issues

Do **not** open a public issue for security vulnerabilities. Please report them privately as described in [SECURITY.md](SECURITY.md).
