// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Authentication and authorization types.
 *
 * Supports three auth strategies:
 * 1. Asymmetric Ed25519 signed HTTP requests (`attestia-request-v1`)
 * 2. API key via X-Api-Key header
 * 3. JWT bearer token via Authorization header (HMAC-SHA256)
 *
 * Role hierarchy: admin > operator > viewer
 */

// =============================================================================
// Roles & Permissions
// =============================================================================

export type Role = "admin" | "operator" | "viewer";

/** Permission levels for role-based access control */
export type Permission = "read" | "write" | "admin";

/** Which permissions each role grants */
export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  viewer: ["read"],
  operator: ["read", "write"],
  admin: ["read", "write", "admin"],
};

/**
 * Check whether a role has a specific permission.
 */
export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

// =============================================================================
// Auth Context
// =============================================================================

export type SignedRequestsMode = "optional" | "enforce" | "enforce-all";

/**
 * Resolved authentication context, set by the auth middleware.
 */
export interface AuthContext {
  readonly type: "api-key" | "jwt" | "ed25519";
  readonly identity: string;
  readonly role: Role;
  readonly tenantId: string;
  /** SHA-256 hex key ID when authenticated via Ed25519 signed request */
  readonly keyId?: string | undefined;
}

// =============================================================================
// Ed25519 Caller Key Record
// =============================================================================

export interface Ed25519KeyRecord {
  /** Caller actor identifier (must match X-Actor-Id header) */
  readonly actorId: string;
  /** 43-character base64url raw 32-byte Ed25519 public key */
  readonly publicKey: string;
  /** 64-character lowercase hex SHA-256 digest of raw 32-byte public key */
  readonly kid: string;
  readonly role: Role;
  readonly tenantId: string;
  /** When true, signatures from this key are rejected */
  readonly revoked?: boolean | undefined;
}

// =============================================================================
// API Key Record
// =============================================================================

export interface ApiKeyRecord {
  /**
   * Optional non-secret public identifier for audit logs and separation-of-duties.
   * When omitted, authMiddleware derives a deterministic non-reversible SHA-256
   * fingerprint prefix (`apikey:<16-hex>`) so the raw secret never leaks.
   */
  readonly id?: string | undefined;
  readonly key: string;
  readonly role: Role;
  readonly tenantId: string;
}

// =============================================================================
// JWT Claims
// =============================================================================

export interface JwtClaims {
  readonly sub: string;
  readonly role: Role;
  readonly tenantId: string;
  readonly iss: string;
  readonly exp: number;
  readonly iat: number;
}
