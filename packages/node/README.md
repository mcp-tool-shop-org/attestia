<p align="center"><img src="https://raw.githubusercontent.com/mcp-tool-shop-org/Attestia/main/assets/logo.png" alt="Attestia" width="200"></p>

# @attestia/node

> Part of [Attestia](https://github.com/mcp-tool-shop-org/Attestia) — proves an event, a transaction, or a state transition happened. The domain it ships is financial truth.

**Production-ready HTTP service built on Hono with Ed25519 signed requests, API key/JWT auth, multi-tenancy, rate limiting, and 40+ API endpoints.**

[![npm version](https://img.shields.io/npm/v/@attestia/node)](https://www.npmjs.com/package/@attestia/node)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

---

## At a Glance

- **Hono-based HTTP server** with `createApp()` factory for testability
- **40+ endpoints** across intents, events, verification, reconciliation/attestation, proofs, compliance, export, audit logs, treasury, vault, governance, and OpenAPI
- **Authentication**: asymmetric Ed25519 signed HTTP requests (`attestia-request-v1`), API key (`X-Api-Key`), and JWT (`Authorization: Bearer`) with role-based permissions (`admin`, `operator`, `viewer`)
- **Multi-tenancy**: isolated `AttestiaService` instances per tenant via `TenantRegistry`
- **Rate limiting**: token bucket algorithm with configurable RPM and burst (plus strict per-IP public rate limiting)
- **Idempotency**: automatic deduplication for POST requests via `Idempotency-Key` header
- **Prometheus metrics** endpoint for monitoring (request count, latency, business counters; authenticated when `metricsAuth` is configured)
- **Public endpoints** for third-party verification, proof checking, compliance summaries, and OpenAPI discovery
- Structured logging via Pino, request ID tracking, ETag support, 5 MiB body-size cap, security headers, and fail-closed CORS on `/public/v1/verify/*`
- Zod-validated configuration from environment variables (fails closed in `NODE_ENV=production` without auth credentials)
- Graceful shutdown on SIGTERM/SIGINT
- 376 tests

## Installation

```bash
npm install @attestia/node
```

## Usage

### Quick Start

```typescript
import { createApp } from "@attestia/node";

const { app } = createApp({
  serviceConfig: {
    ownerId: "my-org",
    defaultCurrency: "USDC",
    defaultDecimals: 6,
  },
});

// Use with @hono/node-server, Bun, Deno, or any Hono-compatible runtime
```

### With Authentication and Rate Limiting

```typescript
import { createApp, parseApiKeys, parseEd25519Keys } from "@attestia/node";

const keys = parseApiKeys("sk-live-abc:admin:tenant-1,sk-live-def:viewer:tenant-2");
const ed25519 = parseEd25519Keys("ops-signer:<43-char-base64url-pubkey>:admin:tenant-1");

const { app } = createApp({
  serviceConfig: {
    ownerId: "default",
    defaultCurrency: "USDC",
    defaultDecimals: 6,
  },
  auth: {
    apiKeys: new Map(keys.map((k) => [k.key, k])),
    ed25519Keys: new Map(ed25519.map((k) => [k.actorId, k])),
    signedRequests: "enforce", // "optional" | "enforce" | "enforce-all"
    jwtSecret: process.env.JWT_SECRET,
  },
  rateLimit: { rpm: 100, burst: 20 },
});
```

### Environment Configuration

All configuration is loaded from environment variables via Zod validation (`ConfigSchema`):

```bash
PORT=3000
HOST=0.0.0.0
LOG_LEVEL=info
NODE_ENV=production

# Auth (at least one credential required when NODE_ENV=production)
API_KEYS=sk-live-abc:admin:tenant-1,sk-live-def:operator:tenant-2
ED25519_KEYS=ops-signer:<43-char-base64url-pubkey>:admin:tenant-1
SIGNED_REQUESTS_MODE=optional   # optional | enforce | enforce-all
JWT_SECRET=your-secret
JWT_ISSUER=attestia

# Rate limiting & idempotency
RATE_LIMIT_RPM=100
RATE_LIMIT_BURST=20
IDEMPOTENCY_TTL_MS=86400000

# Domain
DEFAULT_CURRENCY=USDC
DEFAULT_DECIMALS=6

# Optional durable event log (unset stays in memory; Compose sets /app/data/events.jsonl)
ATTESTIA_EVENTS_FILE=/app/data/events.jsonl

# Optional XRPL witness (WITNESS_URL, WITNESS_SECRET, WITNESS_ADDRESS required when true)
WITNESS_ENABLED=false
```

### Programmatic Usage (Testing)

```typescript
import { createApp } from "@attestia/node";

const { app, tenantRegistry, metricsCollector } = createApp({
  serviceConfig: { ownerId: "test", defaultCurrency: "USDC", defaultDecimals: 6 },
});

// Direct request for testing (no HTTP server needed)
const res = await app.request("/api/v1/intents", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    id: "test-001",
    kind: "transfer",
    description: "Test intent",
    params: {},
  }),
});
```

## API Endpoints

### Authenticated (`/api/v1/`)

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/v1/intents` | Declare a new intent |
| `GET` | `/api/v1/intents` | List intents (cursor pagination, optional `status`) |
| `GET` | `/api/v1/intents/:id` | Get intent by ID |
| `POST` | `/api/v1/intents/:id/approve` | Approve an intent |
| `POST` | `/api/v1/intents/:id/reject` | Reject an intent |
| `POST` | `/api/v1/intents/:id/execute` | Mark intent as executed |
| `POST` | `/api/v1/intents/:id/verify` | Verify an intent |
| `GET` | `/api/v1/events` | List all events (cursor pagination, optional `afterPosition`) |
| `GET` | `/api/v1/events/:streamId` | List events for a stream (optional `afterVersion`) |
| `GET` | `/api/v1/verify/hash` | Get current GlobalStateHash |
| `POST` | `/api/v1/verify/hash` | Quick hash comparison against snapshots |
| `POST` | `/api/v1/verify/replay` | Full replay verification |
| `POST` | `/api/v1/reconcile` | Run 3D reconciliation |
| `POST` | `/api/v1/attest` | Reconcile and record an attestation |
| `GET` | `/api/v1/attestations` | List attestation records (cursor pagination) |
| `GET` | `/api/v1/proofs/merkle-root` | Get current attestation Merkle root |
| `GET` | `/api/v1/proofs/attestation/:id` | Get attestation proof package |
| `POST` | `/api/v1/proofs/verify` | Verify an attestation proof package |
| `GET` | `/api/v1/compliance/frameworks` | List available compliance frameworks (`soc2-type2`, `iso27001`) |
| `GET` | `/api/v1/compliance/report/:frameworkId` | Generate compliance report for a framework |
| `GET` | `/api/v1/export/events` | Stream all events as NDJSON (`application/x-ndjson`) |
| `GET` | `/api/v1/export/state` | Export state snapshot + GlobalStateHash |
| `GET` | `/api/v1/audit-logs` | List tenant-scoped audit log entries |
| `POST` / `GET` | `/api/v1/treasury/payroll-runs` | Create or list payroll runs |
| `GET` | `/api/v1/treasury/payroll-runs/:id` | Get a payroll run by ID |
| `POST` | `/api/v1/treasury/payroll-runs/:id/approve` | Approve a payroll run |
| `POST` | `/api/v1/treasury/payroll-runs/:id/execute` | Execute a payroll run |
| `POST` / `GET` | `/api/v1/treasury/distributions` | Create or list distribution plans |
| `GET` | `/api/v1/treasury/distributions/:id` | Get a distribution plan by ID |
| `POST` | `/api/v1/treasury/distributions/:id/approve` | Approve a distribution plan |
| `POST` | `/api/v1/treasury/distributions/:id/compute` | Dry-run compute payouts for a distribution plan |
| `POST` | `/api/v1/treasury/distributions/:id/execute` | Execute a distribution plan |
| `POST` / `GET` | `/api/v1/treasury/funding-gates` | Submit or list dual-gate funding requests |
| `GET` | `/api/v1/treasury/funding-gates/:id` | Get a funding request by ID |
| `POST` | `/api/v1/treasury/funding-gates/:id/approve` | Approve a funding gate |
| `POST` | `/api/v1/treasury/funding-gates/:id/reject` | Reject a funding request |
| `POST` | `/api/v1/treasury/funding-gates/:id/execute` | Execute a fully-approved funding request |
| `POST` / `GET` | `/api/v1/vault/envelopes` | Create or list budget envelopes |
| `POST` | `/api/v1/vault/envelopes/:id/allocate` | Allocate funds into a budget envelope |
| `GET` | `/api/v1/vault/budget` | Get aggregate budget snapshot |
| `GET` | `/api/v1/vault/portfolio` | Observe multi-chain portfolio |
| `POST` | `/api/v1/governance/signers` | Add a multi-sig signer (admin only) |
| `POST` | `/api/v1/governance/signers/remove` | Remove a multi-sig signer (admin only) |
| `POST` | `/api/v1/governance/quorum` | Change quorum threshold (admin only) |
| `GET` | `/api/v1/governance/policy` | Get current governance policy |
| `GET` | `/api/v1/openapi.json` | Authenticated OpenAPI 3.1 schema |

### Public & Operational

| Method | Path | Description |
|---|---|---|
| `GET` | `/public/v1/verify/health` | Public health check (`status`, `timestamp`) |
| `GET` | `/public/v1/verify/state-bundle` | Download current `ExportableStateBundle` |
| `POST` | `/public/v1/verify/submit-report` | Submit an external `VerifierReport` |
| `GET` | `/public/v1/verify/reports` | List submitted verifier reports (paginated) |
| `GET` | `/public/v1/verify/consensus` | Get multi-verifier consensus result |
| `POST` | `/public/v1/proofs/verify` | Verify an attestation proof package |
| `GET` | `/public/v1/compliance/summary` | Public compliance summaries across frameworks |
| `GET` | `/public/v1/openapi.json` | Public OpenAPI 3.1 schema |
| `GET` | `/health` | Liveness probe (`status`, `timestamp`) |
| `GET` | `/ready` | Deep readiness probe (event store integrity + writability) |
| `GET` | `/metrics` | Prometheus metrics (requires auth when `metricsAuth` is configured) |

## Key Exports

| Export | Description |
|---|---|
| `createApp()` | Application factory returning `AppInstance` |
| `AttestiaService` | Core service orchestrating all subsystems |
| `TenantRegistry` | Multi-tenant service registry |
| `loadConfig()` | Load and validate env config via Zod |
| `ConfigSchema` | Zod schema for environment variables |
| `parseApiKeys()` | Parse `key:role:tenant` formatted API key string |
| `parseEd25519Keys()` | Parse `actorId:publicKey:role:tenantId` formatted Ed25519 key string |
| `generateEd25519KeyPair()` | Generate or deterministically derive an Ed25519 key pair + `kid` |
| `deriveKid()` | Derive 64-char hex SHA-256 `kid` from a raw base64url Ed25519 public key |
| `signHttpRequest()` | Sign an HTTP request under `attestia-request-v1` (RFC 8785 JCS body) |
| `createReplayStore()` | Create an in-memory `(actorId, nonce)` replay store (600 s retention) |
| `buildAuthConfig()` | Build `AuthConfig` from validated `AppConfig` (fails closed in production) |

## Ecosystem

This package is part of the Attestia monorepo with 13 sister packages:

`@attestia/types` | `@attestia/ledger` | `@attestia/registrum` | `@attestia/vault` | `@attestia/treasury` | `@attestia/event-store` | `@attestia/verify` | `@attestia/proof` | `@attestia/reconciler` | `@attestia/chain-observer` | `@attestia/witness` | `@attestia/sdk` | `@attestia/demo`

## Docs

| Document | Description |
|---|---|
| [Architecture](../../ARCHITECTURE.md) | System architecture overview |
| [Integration Guide](../../INTEGRATION_GUIDE.md) | API integration guide and examples |
| [Reference Architecture](../../REFERENCE_ARCHITECTURE.md) | Production deployment patterns and observability |

## License

[MIT](../../LICENSE)
