// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * End-to-end tests for @attestia/sdk Ed25519 signed requests (`attestia-request-v1`)
 * against a live @attestia/node Hono app in `signedRequests: "enforce"` mode.
 */

import { describe, it, expect } from "vitest";
import { AttestiaClient, generateEd25519KeyPair, deriveKid } from "../src/index.js";
import { createApp } from "@attestia/node";

describe("AttestiaClient Ed25519 signed requests", () => {
  it("declares, approves, and lists intents against @attestia/node in enforce mode", async () => {
    const kp = generateEd25519KeyPair(
      "abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
    );
    expect(kp.kid).toBe(deriveKid(kp.publicKey));

    const { app, auditLog } = createApp({
      serviceConfig: {
        ownerId: "tenant-sdk",
        defaultCurrency: "USDC",
        defaultDecimals: 6,
      },
      auth: {
        apiKeys: new Map(),
        ed25519Keys: new Map([
          [
            "sdk-operator",
            {
              actorId: "sdk-operator",
              publicKey: kp.publicKey,
              kid: kp.kid,
              role: "admin",
              tenantId: "tenant-sdk",
            },
          ],
        ]),
        signedRequests: "enforce-all",
      },
    });

    const client = new AttestiaClient({
      baseUrl: "http://attestia.test",
      ed25519Auth: {
        actorId: "sdk-operator",
        seedHex: kp.seedHex,
      },
      fetchFn: (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        return Promise.resolve(app.request(url, init));
      },
    });

    const declared = await client.intents.declare({
      id: "sdk-signed-intent-1",
      kind: "transfer",
      description: "SDK signed intent",
      params: {
        toAddress: "0xabc",
        amount: { amount: "25", currency: "USDC", decimals: 6 },
      },
    });
    expect(declared.status).toBe(201);
    expect(declared.data.id).toBe("sdk-signed-intent-1");

    const approved = await client.intents.approve("sdk-signed-intent-1", "human verified");
    expect(approved.status).toBe(200);
    expect(approved.data.status).toBe("approved");

    const list = await client.intents.list();
    expect(list.data.data.length).toBe(1);

    // The server supplies the actor even for callers using the old SDK signature.
    const funding = await client.treasury.fundingGates.submit({
      id: "fixture-funding",
      description: "SDK fixture",
      amount: { amount: "1", currency: "USDC", decimals: 6 },
      requestedBy: "legacy-label",
    });
    expect(funding.status).toBe(201);
    expect(funding.data.requestedBy).toBe("sdk-operator");

    const entries = auditLog.query({ resourceId: "sdk-signed-intent-1" });
    expect(entries.length).toBe(2);
    expect(entries.every((e) => e.actor === "sdk-operator")).toBe(true);
  });
});
