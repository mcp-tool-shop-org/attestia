<p align="center"><img src="https://raw.githubusercontent.com/mcp-tool-shop-org/Attestia/main/assets/logo.png" alt="Attestia" width="200"></p>

# @attestia/sdk

> Part of [Attestia](https://github.com/mcp-tool-shop-org/Attestia) — proves an event, a transaction, or a state transition happened. The domain it ships is financial truth.

**Typed HTTP client SDK for the Attestia API with Ed25519 request signing, retry logic, timeout handling, auto-pagination, and namespace-grouped operations.**

[![npm version](https://img.shields.io/npm/v/@attestia/sdk)](https://www.npmjs.com/package/@attestia/sdk)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](../../LICENSE)

---

## At a Glance

- **Lightweight HTTP transport** using native `fetch()` (only `json-canonicalize` for RFC 8785 JCS request signing)
- Namespace-grouped API across 6 namespaces: `client.intents`, `client.verify`, `client.proofs`, `client.treasury` (`payrollRuns`, `distributions`, `fundingGates`), `client.vault`, and `client.governance`
- **Asymmetric Ed25519 request signing (`attestia-request-v1`)** via `ed25519Auth` config or standalone `signHttpRequest()` / `generateEd25519KeyPair()` helpers (RFC 8785 JCS body canonicalization + fresh timestamp/nonce per attempt)
- Full **intent lifecycle**: declare, approve, reject, execute, verify
- **Treasury, Vault, and Governance** operations with cursor pagination and `iterate()` / `paginateAll()` async generators
- **Replay verification** and global state hash retrieval
- **Merkle proof** operations: get Merkle root, get attestation proofs, verify proof packages
- Automatic **retry with exponential backoff and `Retry-After` support** for 429/5xx on idempotent methods (opt-in `retryMutations: true` for POST retries with stable `Idempotency-Key`)
- **Timeout handling** via `AbortController` (default: 30s)
- API key injection via `X-Api-Key` header
- Structured `AttestiaError` with `code`, `statusCode`, optional `hint`, and typed `details`
- 116 tests

## Installation

```bash
npm install @attestia/sdk
```

## Usage

### Create a Client

```typescript
import { AttestiaClient, generateEd25519KeyPair } from "@attestia/sdk";

// API key authentication
const client = new AttestiaClient({
  baseUrl: "https://api.attestia.io",
  apiKey: "your-api-key",
  timeout: 30000,         // optional, default 30s
  retries: 3,             // optional, default 3
  retryMutations: false,  // optional, default false (only GET/HEAD/OPTIONS retry)
});

// Ed25519 signed-request authentication (`attestia-request-v1`)
const keyPair = generateEd25519KeyPair(process.env.ED25519_SEED_HEX);
const signedClient = new AttestiaClient({
  baseUrl: "https://api.attestia.io",
  ed25519Auth: {
    actorId: "ops-signer",
    seedHex: keyPair.seedHex,
    kid: keyPair.kid, // optional — derived from seedHex if omitted
  },
});
```

### Intent Lifecycle

```typescript
// Declare an intent
const { data: intent } = await client.intents.declare({
  id: "pay-001",
  kind: "transfer",
  description: "Payroll batch",
  params: {
    toAddress: "0xabc...",
    amount: { amount: "1000", currency: "USDC", decimals: 6 },
  },
});

// Approve
await client.intents.approve("pay-001", "Approved by CFO");

// Execute
await client.intents.execute("pay-001", "ethereum", "0xtxhash...");

// Verify
await client.intents.verify("pay-001", true);

// Get a single intent
const { data } = await client.intents.get("pay-001");

// List with pagination
const { data: page } = await client.intents.list({ limit: 20, status: "declared" });
console.log(page.data);              // Intent[]
console.log(page.pagination.hasMore); // boolean
```

### Verification

```typescript
// Get the current global state hash
const { data: stateHash } = await client.verify.stateHash();
console.log(stateHash.hash);        // SHA-256 hex string
console.log(stateHash.computedAt);  // ISO timestamp

// Full replay verification
const { data: replay } = await client.verify.replay({
  ledgerSnapshot: { /* ... */ },
  registrumSnapshot: { /* ... */ },
  expectedHash: "abc123...",
});
console.log(replay.match); // true if hashes match
```

### Proof Operations

```typescript
// Get the current Merkle root
const { data: root } = await client.proofs.merkleRoot();
console.log(root.merkleRoot);  // hex hash
console.log(root.leafCount);   // number of leaves

// Get an attestation proof package
const { data: pkg } = await client.proofs.getAttestation("attestation-id");

// Verify a proof package
const { data: result } = await client.proofs.verifyProof(pkg);
console.log(result.valid); // true
```

### Treasury, Vault, and Governance

```typescript
// Treasury: payroll runs, distributions, and dual-gate funding
const { data: run } = await client.treasury.payrollRuns.create({
  id: "pr-2026-01",
  period: { start: "2026-01-01", end: "2026-01-31", label: "2026-Jan" },
});
await client.treasury.payrollRuns.approve(run.id);
await client.treasury.payrollRuns.execute(run.id);

// Auto-paginate across all payroll runs
for await (const item of client.treasury.payrollRuns.iterate({ limit: 50 })) {
  console.log(item.id, item.status);
}

// Vault: budget envelopes and portfolio observation
const { data: env } = await client.vault.createEnvelope({
  id: "env-ops",
  name: "Operations",
});
await client.vault.allocate(env.id, { amount: "10000", currency: "USDC", decimals: 6 });
const { data: budget } = await client.vault.budget();
const { data: portfolio } = await client.vault.portfolio();

// Governance: multi-sig policy administration (mutations require admin role)
const { data: policy } = await client.governance.getPolicy();
await client.governance.addSigner({
  address: "rSignerAddress...",
  label: "Treasury Signer 1",
  weight: 1,
});
await client.governance.changeQuorum(2);
```

### Error Handling

```typescript
import { AttestiaError } from "@attestia/sdk";

try {
  await client.intents.get("nonexistent");
} catch (err) {
  if (err instanceof AttestiaError) {
    console.log(err.code);       // "NOT_FOUND"
    console.log(err.statusCode); // 404
    console.log(err.hint);       // actionable next step (when provided)
    console.log(err.details);    // structured details (e.g. validation issues)
  }
}
```

## API

### `AttestiaClient`

| Property | Description |
|---|---|
| `intents` | Intent lifecycle operations (`declare`, `get`, `list`, `approve`, `reject`, `execute`, `verify`) |
| `verify` | Verification operations (`stateHash`, `replay`) |
| `proofs` | Proof operations (`merkleRoot`, `getAttestation`, `verifyProof`) |
| `treasury` | Treasury operations via `payrollRuns`, `distributions`, and `fundingGates` sub-namespaces (each with `list` and `iterate`) |
| `vault` | Vault operations (`createEnvelope`, `allocate`, `budget`, `listEnvelopes`, `iterateEnvelopes`, `portfolio`) |
| `governance` | Multi-sig governance administration (`addSigner`, `removeSigner`, `changeQuorum`, `getPolicy`) |

### Configuration

| Option | Type | Default | Description |
|---|---|---|---|
| `baseUrl` | `string` | required | Base URL of the Attestia API |
| `apiKey` | `string` | `undefined` | API key for `X-Api-Key` authentication |
| `ed25519Auth` | `Ed25519AuthConfig` | `undefined` | Asymmetric Ed25519 request signing (`actorId`, `seedHex`, optional `kid`) |
| `timeout` | `number` | `30000` | Request timeout in milliseconds |
| `retries` | `number` | `3` | Max retry attempts for 429/5xx/network errors |
| `retryMutations` | `boolean` | `false` | Opt in to retrying POST requests using a stable auto-generated `Idempotency-Key` |
| `fetchFn` | `typeof fetch` | `globalThis.fetch` | Custom fetch function (testing/polyfills) |

### Signing & Pagination Helpers

| Export | Description |
|---|---|
| `generateEd25519KeyPair(seedHex?)` | Generate or deterministically derive `{ seedHex, publicKey, kid }` |
| `deriveKid(publicKeyBase64Url)` | Derive 64-char hex SHA-256 `kid` from a raw 32-byte base64url public key |
| `buildCanonicalRequestString(fields)` | Build the 8-line `attestia-request-v1` canonical request string |
| `signHttpRequest(params)` | Sign a request and return `{ rawBody, headers, timestamp, nonce, kid, signature }` |
| `paginateAll(fetchPage)` | Async generator helper walking cursor-paginated endpoints |

### Types

| Type | Description |
|---|---|
| `AttestiaClientConfig` | Client configuration options |
| `Ed25519AuthConfig` | Asymmetric Ed25519 signing credentials (`actorId`, `seedHex`, `kid?`) |
| `SignedRequestHeaders` | Output of `signHttpRequest()` |
| `AttestiaResponse<T>` | Standard response envelope with `data`, `status`, `headers` |
| `PaginatedList<T>` | Paginated response with `data[]` and `pagination` metadata |
| `AttestiaError` | Structured error with `code`, `statusCode`, `hint`, and `details` |
| `Intent` | Intent object with full lifecycle state |
| `AttestationProofPackage` | Self-contained attestation proof |
| `PayrollRun`, `DistributionPlan`, `FundingRequest` | Treasury domain types |
| `Envelope`, `BudgetSnapshot`, `Portfolio` | Vault domain types |
| `GovernancePolicy`, `SignerEntry` | Governance domain types |

## Ecosystem

This package is part of the Attestia monorepo with 13 sister packages:

`@attestia/types` | `@attestia/ledger` | `@attestia/registrum` | `@attestia/vault` | `@attestia/treasury` | `@attestia/event-store` | `@attestia/verify` | `@attestia/proof` | `@attestia/reconciler` | `@attestia/chain-observer` | `@attestia/witness` | `@attestia/node` | `@attestia/demo`

## Docs

| Document | Description |
|---|---|
| [Architecture](../../ARCHITECTURE.md) | System architecture overview |
| [Integration Guide](../../INTEGRATION_GUIDE.md) | API integration guide and examples |

## License

[MIT](../../LICENSE)
