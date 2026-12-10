// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * @attestia/node — Configuration.
 *
 * Loads and validates configuration from environment variables using Zod.
 * Supports optional `.env` file loading when `dotenv` is available.
 */

import { dirname } from "node:path";
import { z } from "zod";
import type { PersistenceConfig } from "./services/attestia-service.js";
import { tryDeriveKid } from "./middleware/signature.js";
import type { Ed25519KeyRecord } from "./types/auth.js";

// =============================================================================
// Schema
// =============================================================================

export const ConfigSchema = z
  .object({
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    HOST: z.string().default("0.0.0.0"),
    LOG_LEVEL: z
      .enum(["fatal", "error", "warn", "info", "debug", "trace"])
      .default("info"),
    NODE_ENV: z
      .enum(["development", "production", "test"])
      .default("development"),

    // Auth
    API_KEYS: z.string().default(""),
    JWT_SECRET: z.string().optional(),
    JWT_ISSUER: z.string().default("attestia"),
    ED25519_KEYS: z.string().default(""),
    SIGNED_REQUESTS_MODE: z
      .enum(["optional", "enforce", "enforce-all"])
      .default("optional"),

    // Domain defaults
    DEFAULT_CURRENCY: z.string().default("USDC"),
    DEFAULT_DECIMALS: z.coerce.number().int().min(0).max(18).default(6),

    // Rate limiting
    RATE_LIMIT_RPM: z.coerce.number().int().min(1).default(100),
    RATE_LIMIT_BURST: z.coerce.number().int().min(1).default(20),

    // XRPL Witness
    WITNESS_ENABLED: z
      .string()
      .transform((v) => v === "true")
      .default(false),
    WITNESS_URL: z.string().optional(),
    WITNESS_SECRET: z.string().optional(),
    WITNESS_ADDRESS: z.string().optional(),

    // Idempotency
    IDEMPOTENCY_TTL_MS: z.coerce.number().int().min(1000).default(86400000),

    // Durable event log. Unset or blank keeps the in-memory service.
    // Compose sets this to /app/data/events.jsonl on the attestia-data volume.
    ATTESTIA_EVENTS_FILE: z.string().optional(),
  })
  // B-NODE-004: when witnessing is turned on, the URL + secret + address MUST be
  // present, so a misconfigured witness fails closed at boot instead of becoming
  // a silent no-op the operator wrongly trusts. (The runtime WARN in main.ts
  // additionally flags that no witness backend is wired in this build.)
  .superRefine((cfg, ctx) => {
    if (!cfg.WITNESS_ENABLED) return;
    for (const key of ["WITNESS_URL", "WITNESS_SECRET", "WITNESS_ADDRESS"] as const) {
      const value = cfg[key];
      if (value === undefined || value.trim() === "") {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `${key} is required when WITNESS_ENABLED=true (set it, or set WITNESS_ENABLED=false)`,
        });
      }
    }
  });

export type AppConfig = z.infer<typeof ConfigSchema>;

/**
 * Persistence for the configured owner when `ATTESTIA_EVENTS_FILE` is set.
 * A blank value stays in memory, which is what the existing tests rely on.
 * `dataDir` is the parent of the log so tenant snapshots sit beside it.
 */
export function persistenceFromConfig(config: AppConfig): PersistenceConfig | undefined {
  const eventsFile = config.ATTESTIA_EVENTS_FILE?.trim();
  if (!eventsFile) return undefined;
  return { dataDir: dirname(eventsFile), eventLogPath: eventsFile };
}

// =============================================================================
// API Key Parsing
// =============================================================================

export interface ParsedApiKey {
  readonly key: string;
  readonly role: "admin" | "operator" | "viewer";
  readonly tenantId: string;
}

const VALID_ROLES = new Set(["admin", "operator", "viewer"]);

/**
 * Parse the API_KEYS env var into structured records.
 *
 * Format: "key1:role1:tenant1,key2:role2:tenant2"
 */
export function parseApiKeys(raw: string): readonly ParsedApiKey[] {
  if (raw.trim() === "") {
    return [];
  }

  const keys: ParsedApiKey[] = [];

  // Errors name an entry by position only: an entry begins with the secret key, and a
  // misordered one can put it in the role slot, so no entry text may reach a message
  // (main.ts prints startup errors to the log).
  for (const [index, entry] of raw.split(",").entries()) {
    const position = index + 1;
    const parts = entry.trim().split(":");
    if (parts.length !== 3) {
      throw new Error(
        `Invalid API_KEYS entry ${position}: expected 3 ":"-separated fields (key:role:tenantId), found ${parts.length}`,
      );
    }

    const [key, role, tenantId] = parts as [string, string, string];

    if (key.trim() === "") {
      throw new Error("API key cannot be empty");
    }
    if (!VALID_ROLES.has(role)) {
      throw new Error(
        `Invalid role in API_KEYS entry ${position}. Must be: admin, operator, or viewer`,
      );
    }
    if (tenantId.trim() === "") {
      throw new Error("Tenant ID cannot be empty in API_KEYS");
    }

    keys.push({ key, role: role as ParsedApiKey["role"], tenantId });
  }

  return keys;
}

// =============================================================================
// Ed25519 Caller Key Parsing
// =============================================================================

/**
 * Parse the ED25519_KEYS env var into structured caller key records.
 *
 * Format: "actorId:publicKeyBase64Url:role:tenantId,..."
 */
export function parseEd25519Keys(raw: string): readonly Ed25519KeyRecord[] {
  if (raw.trim() === "") {
    return [];
  }

  const records: Ed25519KeyRecord[] = [];
  for (const [index, entry] of raw.split(",").entries()) {
    const position = index + 1;
    const parts = entry.trim().split(":");
    if (parts.length !== 4) {
      throw new Error(
        `Invalid ED25519_KEYS entry ${position}: expected 4 ":"-separated fields (actorId:publicKey:role:tenantId), found ${parts.length}`,
      );
    }

    const [actorId, publicKey, role, tenantId] = parts as [string, string, string, string];
    if (actorId.trim() === "") {
      throw new Error(`Invalid ED25519_KEYS entry ${position}: actorId cannot be empty`);
    }
    const kid = tryDeriveKid(publicKey);
    if (kid === null) {
      throw new Error(
        `Invalid ED25519_KEYS entry ${position}: publicKey must be a 43-character base64url raw 32-byte Ed25519 key`,
      );
    }
    if (!VALID_ROLES.has(role)) {
      throw new Error(
        `Invalid role in ED25519_KEYS entry ${position}. Must be: admin, operator, or viewer`,
      );
    }
    if (tenantId.trim() === "") {
      throw new Error(`Invalid ED25519_KEYS entry ${position}: tenantId cannot be empty`);
    }

    records.push({
      actorId,
      publicKey,
      kid,
      role: role as Ed25519KeyRecord["role"],
      tenantId,
    });
  }

  return records;
}

// =============================================================================
// Loader
// =============================================================================

/**
 * Error thrown when environment configuration fails validation (B-NODE-004 /
 * B-NODE-009). Unlike a raw {@link z.ZodError} dump, its message is a per-
 * variable, operator-actionable list — e.g. `PORT: expected an integer 1–65535`
 * — so a first-deploy misconfig is fixed from the crash log alone, mirroring the
 * care taken for {@link InsecureProductionConfigError}.
 */
export class ConfigError extends Error {
  override readonly name = "ConfigError";
  /** The per-variable problem lines, also embedded in {@link message}. */
  readonly issues: readonly string[];
  constructor(issues: readonly string[]) {
    super(
      "Invalid configuration — fix the following environment variable(s):\n" +
        issues.map((i) => `  - ${i}`).join("\n"),
    );
    this.issues = issues;
  }
}

/**
 * Load and validate configuration from process.env.
 *
 * @throws {ConfigError} with a per-variable, actionable message if any env var
 *   is missing or invalid.
 */
export function loadConfig(
  env: Record<string, string | undefined> = process.env,
): AppConfig {
  const result = ConfigSchema.safeParse(env);
  if (result.success) {
    return result.data;
  }

  // Format each Zod issue as `ENV_VAR: problem` so the operator sees exactly
  // which variable to fix and how — never a raw issues-array dump.
  const issues = result.error.issues.map((issue) => {
    const varName = issue.path.length > 0 ? String(issue.path[0]) : "(config)";
    return `${varName}: ${issue.message}`;
  });
  throw new ConfigError(issues);
}
