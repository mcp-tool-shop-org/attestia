// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Verification routes.
 *
 * GET  /api/v1/verify/hash   — Current global state hash
 * POST /api/v1/verify/replay — Full replay-based verification
 * POST /api/v1/verify/hash   — Quick hash comparison
 */

import { Hono } from "hono";
import type { AppEnv } from "../types/api-contract.js";
import { ReplayVerifySchema, HashVerifySchema } from "../types/dto.js";
import { validateBody } from "../middleware/validate.js";
import { requirePermission } from "../middleware/auth.js";
import type { ReplayVerifyDto, HashVerifyDto } from "../types/dto.js";

export function createVerifyRoutes(): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  // POST /api/v1/verify/replay
  routes.post("/replay", requirePermission("write"), validateBody(ReplayVerifySchema), (c) => {
    const service = c.get("service");
    const body = c.get("validatedBody") as ReplayVerifyDto;

    const result = service.replayVerify({
      ledgerSnapshot: body.ledgerSnapshot as unknown as Parameters<
        typeof service.replayVerify
      >[0]["ledgerSnapshot"],
      registrumSnapshot: body.registrumSnapshot as unknown as Parameters<
        typeof service.replayVerify
      >[0]["registrumSnapshot"],
      ...(body.expectedHash !== undefined
        ? { expectedHash: body.expectedHash }
        : {}),
    });

    return c.json({ data: result });
  });

  // GET /api/v1/verify/hash
  routes.get("/hash", requirePermission("read"), (c) => {
    const service = c.get("service");
    const { globalStateHash } = service.getStateSnapshot();

    return c.json({ data: globalStateHash });
  });

  // POST /api/v1/verify/hash
  routes.post("/hash", requirePermission("write"), validateBody(HashVerifySchema), (c) => {
    const service = c.get("service");
    const body = c.get("validatedBody") as HashVerifyDto;

    const result = service.hashVerify(
      body.ledgerSnapshot,
      body.registrumSnapshot,
      body.expectedHash,
    );

    return c.json({ data: result });
  });

  return routes;
}
