// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Property-Based Fuzz Tests for @attestia/node config/parser entrypoints
 *
 * Uses fast-check to verify parseApiKeys and loadConfig fail closed without
 * leaking secret material into thrown errors.
 */

import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { parseApiKeys, loadConfig, ConfigError } from "../src/config.js";

const VALID_ROLES = ["admin", "operator", "viewer"] as const;

const arbSafeToken = fc.stringMatching(/^[A-Za-z0-9_-]{4,24}$/);
const arbRole = fc.constantFrom(...VALID_ROLES);

describe("@attestia/node config parser fuzz properties", () => {
  it("roundtrips arbitrary valid API_KEYS triples", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(arbSafeToken, arbRole, arbSafeToken), { maxLength: 10 }),
        (entries) => {
          const raw = entries.map(([k, r, t]) => `${k}:${r}:${t}`).join(",");
          const parsed = parseApiKeys(raw);

          expect(parsed).toHaveLength(entries.length);
          for (let i = 0; i < entries.length; i++) {
            const [key, role, tenantId] = entries[i]!;
            expect(parsed[i]).toEqual({ key, role, tenantId });
          }
        },
      ),
      { seed: 20260501, numRuns: 100 },
    );
  });

  it("never leaks secret tokens in error messages on arbitrary malformed API_KEYS", () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^sk_test_[A-Za-z0-9]{12,24}$/),
        fc.string({ maxLength: 60 }),
        (secret, noise) => {
          const inputs = [
            `${secret}:invalidrole:tenant-1`,
            `${secret}:admin`,
            `admin:${secret}:tenant-1`,
            `${secret}:${noise}`,
          ];

          for (const input of inputs) {
            let caught: unknown;
            try {
              parseApiKeys(input);
            } catch (err) {
              caught = err;
            }
            if (caught !== undefined) {
              expect(caught).toBeInstanceOf(Error);
              expect((caught as Error).message).not.toContain(secret);
            }
          }
        },
      ),
      { seed: 20260502, numRuns: 100 },
    );
  });

  it("fails closed with ConfigError and never leaks secret env values on invalid config", () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 40 }),
        fc.stringMatching(/^secret_[A-Za-z0-9]{10,20}$/),
        (badPort, secret) => {
          fc.pre(!/^\d+$/.test(badPort.trim()) || Number(badPort) < 1 || Number(badPort) > 65535);
          let caught: unknown;
          try {
            loadConfig({
              PORT: badPort,
              JWT_SECRET: secret,
              API_KEYS: `${secret}:admin:t1`,
              WITNESS_ENABLED: "true",
              WITNESS_SECRET: secret,
            });
          } catch (err) {
            caught = err;
          }
          expect(caught).toBeInstanceOf(ConfigError);
          const configErr = caught as ConfigError;
          expect(configErr.message).not.toContain(secret);
          for (const issue of configErr.issues) {
            expect(issue).not.toContain(secret);
          }
        },
      ),
      { seed: 20260503, numRuns: 75 },
    );
  });
});
