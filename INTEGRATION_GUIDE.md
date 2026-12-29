# Attestia — Integration Guide

How to connect your application to Attestia.

---

## Prerequisites

- A running Attestia node (see `docker-compose.yml` for local dev or `docker-compose.tls.yml` for production TLS ingress)
- Registered credentials with an appropriate role (`admin`, `operator`, or `viewer`): an Ed25519 caller key (`ED25519_KEYS`), an API key (`API_KEYS`), or an HS256 JWT (`JWT_SECRET`)

---

## Authentication

All `/api/v1/*` requests require authentication via one of three strategies:

**Ed25519 Signed HTTP Requests (`attestia-request-v1`)** (recommended for production mutations; enforced when `SIGNED_REQUESTS_MODE=enforce` for `POST`/`PUT`/`PATCH`/`DELETE` or `enforce-all` for all methods):
```typescript
import { AttestiaClient, signHttpRequest } from "@attestia/sdk";

// Option A: via AttestiaClient (signs automatically with JCS body + fresh nonce)
const client = new AttestiaClient({
  baseUrl: "https://attestia.example.com",
  ed25519Auth: {
    actorId: "ops-signer",
    seedHex: process.env.ED25519_SEED_HEX!,
  },
});

// Option B: low-level header generation for custom HTTP clients
const signed = signHttpRequest({
  method: "POST",
  path: "/api/v1/intents",
  actorId: "ops-signer",
  seedHex: process.env.ED25519_SEED_HEX!,
  body: { id: "pay-2026-01", kind: "transfer", description: "Monthly payroll", params: {} },
});
// Sends X-Actor-Id, X-Timestamp, X-Nonce, X-Key-Id, X-Signature with RFC 8785 JCS rawBody
```

**API Key** (when `SIGNED_REQUESTS_MODE=optional`, or for read-only `GET` requests under `enforce`):
```bash
curl -H "X-Api-Key: YOUR_KEY" http://localhost:3000/api/v1/intents
```

**JWT Bearer** (HMAC-SHA256, for user-facing applications when `SIGNED_REQUESTS_MODE` permits):
```bash
curl -H "Authorization: Bearer YOUR_JWT" http://localhost:3000/api/v1/intents
```

### Roles

| Role | Permissions | Capabilities |
|------|-------------|--------------|
| `admin` | `read`, `write`, `admin` | Full access, including admin-only governance mutations (`POST /api/v1/governance/*`) |
| `operator` | `read`, `write` | Read and write: intent lifecycle, reconciliation, attestation, verification, treasury, vault, and exports |
| `viewer` | `read` | Read-only: list/get intents, events, attestations, compliance reports, audit logs, and data exports |

---

## Intent Lifecycle

### 1. Declare an Intent

`id`, `kind`, `description`, and `params` are required (`DeclareIntentSchema`); `params.amount`, when present, uses the `MoneySchema` object (`{ amount, currency, decimals }`):

```bash
curl -X POST http://localhost:3000/api/v1/intents \
  -H "X-Api-Key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "id": "pay-2026-01",
    "kind": "transfer",
    "description": "Monthly payroll distribution",
    "params": {
      "fromChainId": "evm:1",
      "toChainId": "evm:1",
      "fromAddress": "0x1111111111111111111111111111111111111111",
      "toAddress": "0x2222222222222222222222222222222222222222",
      "amount": {
        "amount": "50000.00",
        "currency": "USDC",
        "decimals": 6
      }
    }
  }'
```

Response: `201 Created` with `{ "data": { ... } }` containing the declared intent and an `ETag` header.

### 2. Approve the Intent

```bash
curl -X POST http://localhost:3000/api/v1/intents/{id}/approve \
  -H "X-Api-Key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{ "reason": "Approved per Q1 budget" }'
```

### 3. Record Execution

After executing the transaction on-chain:

```bash
curl -X POST http://localhost:3000/api/v1/intents/{id}/execute \
  -H "X-Api-Key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "chainId": "evm:1",
    "txHash": "0xabc123..."
  }'
```

### 4. Verify the Outcome

```bash
curl -X POST http://localhost:3000/api/v1/intents/{id}/verify \
  -H "X-Api-Key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "matched": true
  }'
```

If `matched` is `false`, include `discrepancies`:
```json
{
  "matched": false,
  "discrepancies": ["Amount differs: expected 50000.00, actual 49999.50"]
}
```

---

## Reconciliation & Attestation

Both `POST /api/v1/reconcile` and `POST /api/v1/attest` validate their JSON body against `ReconcileSchema`, which requires `intents`, `ledgerEntries`, and `chainEvents` (plus an optional `scope` filter).

### Run Reconciliation

```bash
curl -X POST http://localhost:3000/api/v1/reconcile \
  -H "X-Api-Key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "intents": [
      {
        "id": "pay-2026-01",
        "status": "executed",
        "kind": "transfer",
        "declaredAt": "2026-01-15T00:00:00.000Z",
        "chainId": "evm:1",
        "txHash": "0xabc123..."
      }
    ],
    "ledgerEntries": [
      {
        "id": "le-001",
        "accountId": "treasury-usdc",
        "type": "debit",
        "money": { "amount": "50000.00", "currency": "USDC", "decimals": 6 },
        "timestamp": "2026-01-15T00:00:01.000Z",
        "intentId": "pay-2026-01",
        "txHash": "0xabc123...",
        "correlationId": "corr-pay-2026-01"
      }
    ],
    "chainEvents": [
      {
        "chainId": "evm:1",
        "txHash": "0xabc123...",
        "from": "0x1111111111111111111111111111111111111111",
        "to": "0x2222222222222222222222222222222222222222",
        "amount": "50000000000",
        "decimals": 6,
        "symbol": "USDC",
        "timestamp": "2026-01-15T00:00:02.000Z"
      }
    ]
  }'
```

Returns `200 OK` with `{ "data": ReconciliationReport }` containing match results across all three dimensions (intent ↔ ledger ↔ chain).

### Attest the Result

```bash
curl -X POST http://localhost:3000/api/v1/attest \
  -H "X-Api-Key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "intents": [
      {
        "id": "pay-2026-01",
        "status": "executed",
        "kind": "transfer",
        "declaredAt": "2026-01-15T00:00:00.000Z",
        "chainId": "evm:1",
        "txHash": "0xabc123..."
      }
    ],
    "ledgerEntries": [
      {
        "id": "le-001",
        "accountId": "treasury-usdc",
        "type": "debit",
        "money": { "amount": "50000.00", "currency": "USDC", "decimals": 6 },
        "timestamp": "2026-01-15T00:00:01.000Z",
        "intentId": "pay-2026-01",
        "txHash": "0xabc123...",
        "correlationId": "corr-pay-2026-01"
      }
    ],
    "chainEvents": [
      {
        "chainId": "evm:1",
        "txHash": "0xabc123...",
        "from": "0x1111111111111111111111111111111111111111",
        "to": "0x2222222222222222222222222222222222222222",
        "amount": "50000000000",
        "decimals": 6,
        "symbol": "USDC",
        "timestamp": "2026-01-15T00:00:02.000Z"
      }
    ]
  }'
```

Reconciles the payload and returns `201 Created` with `{ "data": AttestationRecord }`. When a witness backend is wired into the service, this also submits the attestation hash to the XRPL.

### List Attestations

```bash
curl http://localhost:3000/api/v1/attestations \
  -H "X-Api-Key: YOUR_KEY"
```

---

## Event Export (for Auditors)

### Export Event Stream

```bash
curl -H "X-Api-Key: YOUR_KEY" \
  http://localhost:3000/api/v1/export/events \
  -o events.ndjson
```

Returns NDJSON (one JSON object per line). Each line contains the full stored event with hash chain fields.

### Export State Snapshot

```bash
curl -H "X-Api-Key: YOUR_KEY" \
  http://localhost:3000/api/v1/export/state \
  -o state.json
```

Returns the current state including:
- `ledgerSnapshot` — all accounts, entries, and balances
- `registrumSnapshot` — all structural states and lineage
- `globalStateHash` — the combined SHA-256 digest

### Verify Independently

See [VERIFICATION_GUIDE.md](VERIFICATION_GUIDE.md) for the complete auditor replay procedure.

---

## Idempotency

For mutation endpoints (POST), include an `Idempotency-Key` header to prevent duplicate operations:

```bash
curl -X POST http://localhost:3000/api/v1/intents \
  -H "X-Api-Key: YOUR_KEY" \
  -H "Idempotency-Key: unique-request-id-123" \
  -H "Content-Type: application/json" \
  -d '{ ... }'
```

If the same key is sent again, the server returns the cached response without re-executing the operation.

---

## Health Monitoring

### Liveness

```bash
curl http://localhost:3000/health
# { "status": "ok", "timestamp": "2026-01-15T00:00:00.000Z" }
```

### Readiness (Deep Check)

```bash
curl http://localhost:3000/ready
# Default (fail-closed, no tenant enumeration):
# { "status": "ready", "timestamp": "2026-01-15T00:00:00.000Z" }
```

Checks event store integrity and writability for every initialized tenant and returns `503` (`{ "status": "not_ready", "timestamp": "..." }`) if any tenant fails readiness. Per-tenant and per-subsystem failure reasons are logged server-side and recorded under `attestia_readiness_failures_total` rather than exposed on the unauthenticated probe body. Aggregate counts (`tenants`, `ready`, `notReady`) are included only when `exposeReadinessCounts: true` is explicitly passed to `createApp()`.

### Prometheus Metrics

```bash
# Unsecured dev mode:
curl http://localhost:3000/metrics

# Secured mode (main.ts enforces auth on /metrics whenever auth is configured):
curl -H "X-Api-Key: YOUR_KEY" http://localhost:3000/metrics
```

Returns Prometheus text format. See [REFERENCE_ARCHITECTURE.md](REFERENCE_ARCHITECTURE.md) for the full metrics catalog.

---

## Error Handling

All errors follow the structured envelope format:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid intent parameters",
    "hint": "Check the request payload against the schema and retry.",
    "details": { ... }
  }
}
```

### Common Error Codes

| Code | HTTP Status | Meaning |
|------|-------------|---------|
| `VALIDATION_ERROR` | 400 | Request body or query failed Zod validation |
| `BODY_NOT_CANONICAL` | 400 | Ed25519 signed request body is not RFC 8785 JCS-canonical JSON |
| `UNAUTHORIZED` | 401 | Missing or invalid authentication (Ed25519 signature, API key, or JWT) |
| `FORBIDDEN` / `ACTOR_MISMATCH` | 403 | Insufficient role permissions, or body actor field disagrees with Ed25519 signer |
| `NOT_FOUND` | 404 | Resource does not exist |
| `CONFLICT` / `IDEMPOTENCY_CONFLICT` | 409 | Concurrency conflict, invalid state transition, or idempotency conflict |
| `PRECONDITION_FAILED` | 412 | `If-Match` ETag mismatch |
| `PAYLOAD_TOO_LARGE` | 413 | Request body exceeds `maxBodyBytes` (default 5 MiB) |
| `RATE_LIMITED` | 429 | Too many requests (check `Retry-After` header) |

---

## Rate Limiting

The API enforces per-identity rate limits using a token-bucket algorithm. When rate-limited:

- Response: `429 Too Many Requests`
- Header: `Retry-After: <seconds>`

Wait the specified duration before retrying.

---

## Pagination

List endpoints use cursor-based pagination:

```bash
curl "http://localhost:3000/api/v1/intents?limit=10" \
  -H "X-Api-Key: YOUR_KEY"
```

Response:
```json
{
  "data": [ ... ],
  "pagination": {
    "cursor": "eyJpZCI6MTB9",
    "hasMore": true
  }
}
```

To get the next page:
```bash
curl "http://localhost:3000/api/v1/intents?limit=10&cursor=eyJpZCI6MTB9" \
  -H "X-Api-Key: YOUR_KEY"
```
