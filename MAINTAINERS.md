# Maintainers

This document lists the maintainers of **Attestia** (`mcp-tool-shop-org/attestia`) and the roles authorized to access sensitive repository and release resources (OSPS-GV-01.01, OSPS-GV-01.02).

## Active Maintainers

| Maintainer | GitHub Handle | Role | Scope |
| --- | --- | --- | --- |
| Mike Frilot | `@mcp-tool-shop` | Lead Maintainer & Release Manager | Architecture, constitutional invariants, security advisories, npm/GHCR releases |

## Sensitive Resource Access (OSPS-GV-01.01)

| Resource | Authorized Role(s) | Authentication & Safeguards |
| --- | --- | --- |
| GitHub repository `mcp-tool-shop-org/attestia` (Admin / Settings / Branch Protection) | Organization Owners / Lead Maintainer | Mandatory GitHub 2FA (`require_2FA`), protected `main` with CI status checks |
| npm package `@mcptoolshop/attestia` | GitHub Actions OIDC Trusted Publishing (`release.yml`) | Short-lived OIDC tokens with npm provenance; no long-lived npm tokens in repo |
| Container image `ghcr.io/mcp-tool-shop-org/attestia` | GitHub Actions `GITHUB_TOKEN` (`docker.yml`) | Digest-pinned `node:22-slim` base, job-scoped `packages: write`, top-level `permissions: {}` |
| Codecov coverage upload | Isolated `codecov` CI job (`ci.yml`) | OIDC-only in a dedicated job with no package install or user-code execution |
| Security disclosure inbox (`security@attestia.dev` / GitHub Private Vulnerability Reporting) | Lead Maintainer / Security Team | Private triage per [SECURITY.md](SECURITY.md) |

## Two-Factor Authentication Requirement (`require_2FA`)

All maintainers, collaborators with write access, and organization members in `mcp-tool-shop-org` **must** enable Two-Factor Authentication (2FA) on their GitHub accounts (hardware security key or TOTP). Organization-wide 2FA enforcement is enabled.

## Becoming a Maintainer

Contributors with sustained, high-craft contributions across Attestia's financial verification packages are eligible for co-maintainer nomination to raise the bus factor (`bus_factor >= 2`) and establish reciprocal non-author peer reviews. See [GOVERNANCE.md](GOVERNANCE.md).
