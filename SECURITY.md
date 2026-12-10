# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in Attestia, please report it privately so we can assess and remediate it before public disclosure.

**Preferred:** Open a [GitHub Security Advisory](https://github.com/mcp-tool-shop-org/attestia/security/advisories/new) (`https://github.com/mcp-tool-shop-org/attestia/security/advisories/new`).

**Email:** security@attestia.dev

**What to include:**
- Description of the vulnerability
- Steps to reproduce
- Potential impact assessment
- Suggested fix (if any)

**Response timeline (SLAs):**
- Initial acknowledgment within **48 hours**
- Initial assessment within **7 days**
- Fix timeline communicated within **14 days**
- Coordinated disclosure window of up to **90 days** from initial report

We will not take legal action against researchers who follow responsible disclosure.

---

## Security Model Summary

Attestia is designed for financial infrastructure with tamper-evident guarantees.

### Authentication & Authorization

- Asymmetric Ed25519 signed HTTP requests (`attestia-request-v1`: `X-Actor-Id`, `X-Timestamp`, `X-Nonce`, `X-Key-Id`, `X-Signature`) with RFC 8785 JCS body canonicalization, ±300 s timestamp window, pluggable 600 s replay cache, and signer-to-actor binding on mutating routes (`SIGNED_REQUESTS_MODE=enforce` or `enforce-all`)
- API key authentication via `X-Api-Key` header
- JWT bearer authentication via `Authorization: Bearer` header (HMAC-SHA256)
- Role-based access control: `admin > operator > viewer`
- Auth-derived tenant isolation (tenant ID from identity, not request)

### Data Integrity

- **Event log**: SHA-256 hash chain (RFC 8785 canonicalization). Verified on startup.
- **Snapshots**: `stateHash` computed on save, verified on load.
- **Reconciliation reports**: `reportHash` computed at creation, verified at attestation.
- **On-chain witness**: XRPL payment memo with report hash (immutable ledger), supporting N-of-M multi-sig quorum governance via `MultiSigWitness` (production profiles fail closed unless `governance` multi-sig is configured or `allowSingleSignerFallback: true` is explicitly set).
- **Global state**: `GlobalStateHash` — deterministic replay produces identical hash.

### Operational Controls

- TLS 1.2+/1.3 reverse-proxy ingress template (`docker-compose.tls.yml` + `Caddyfile.tls`) binding `@attestia/node` to an internal Docker network so plaintext HTTP is never exposed publicly
- Token-bucket rate limiting per identity
- Idempotency-Key header support (prevents duplicate mutations)
- Pluggable `ReplayStore` interface for Ed25519 request nonces (in-memory 600 s store by default; use a shared store such as Redis/SQLite or sticky single-replica routing when scaling horizontally)
- Structured error envelopes (no internal details leaked)
- Structured logging excludes auth headers
- Graceful shutdown on SIGTERM/SIGINT

### Threat Model

See [THREAT_MODEL.md](THREAT_MODEL.md) for full STRIDE analysis.
See [CONTROL_MATRIX.md](CONTROL_MATRIX.md) for threat-to-control-to-test mapping.

### Known Limitations

- JWT secret rotation requires service restart
- Audit log is in-memory (lost on restart; events persist)
- Single-node deployment by default (horizontal scaling requires externalizing the Ed25519 `ReplayStore`, idempotency store, and durable event log)
- `MultiSigWitness` falls back to single-sig in non-production profiles (`development`/`test`) when `governance` is omitted; production deployments fail closed unless `governance` multi-sig is configured (or `allowSingleSignerFallback: true` is explicitly opted in)

---

## Supported Versions

| Version | Supported |
|---------|-----------|
| Current `main` | Yes |
| Tagged releases | Yes |
| Pre-release branches | Best effort |

---

## Dependencies

Attestia minimizes external dependencies. The critical path (types, registrum, ledger) has zero or one runtime dependency. Chain SDKs (`viem`, `xrpl`) and the HTTP framework (`hono`) are used only at system boundaries.

All dependencies are pinned via `pnpm-lock.yaml` and audited in CI.
