// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Audit log query routes.
 *
 * GET /api/v1/audit-logs — List audit entries (tenant-scoped, requires read permission)
 */

import { Hono } from "hono";
import type { AppEnv } from "../types/api-contract.js";
import { requirePermission } from "../middleware/auth.js";
import { createErrorEnvelope } from "../types/error.js";
import type { AuditLog } from "../services/audit-log.js";

const DIGITS_ONLY_RE = /^\d+$/;

export function createAuditLogRoutes(auditLog: AuditLog): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get("/", requirePermission("read"), (c) => {
    const auth = c.get("auth");
    const rawLimit = c.req.query("limit");

    let limit = 100;
    if (rawLimit !== undefined) {
      if (!DIGITS_ONLY_RE.test(rawLimit)) {
        return c.json(
          createErrorEnvelope(
            "VALIDATION_ERROR",
            "Invalid 'limit' query parameter: must be a positive integer between 1 and 1000",
          ),
          400,
        );
      }
      const parsed = Number.parseInt(rawLimit, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        return c.json(
          createErrorEnvelope(
            "VALIDATION_ERROR",
            "Invalid 'limit' query parameter: must be a positive integer between 1 and 1000",
          ),
          400,
        );
      }
      limit = Math.min(parsed, 1000);
    }

    const entries = auditLog.query({
      tenantId: auth.tenantId,
      limit,
    });

    return c.json({ data: entries });
  });

  return routes;
}
