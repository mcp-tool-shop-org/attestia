// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Unit tests for the predicate safety validator (validatePredicate /
 * validatePredicateSafe).
 *
 * The validator is the sandbox gate for the predicate DSL: it bounds recursion
 * depth, rejects unsafe literals, forbids empty/foreign identifier paths, and
 * enforces per-function arity. These paths are safety-critical and were only
 * reached indirectly, so they are asserted here against the concrete
 * ValidationError each guard raises.
 */
import { describe, it, expect } from "vitest";
import {
  validatePredicate,
  validatePredicateSafe,
  ValidationError,
  literal,
  identifier,
  unary,
  call,
} from "../src/registry/predicate/index.js";
import type { ASTNode } from "../src/registry/predicate/index.js";

describe("validatePredicate — safety limits", () => {
  it("rejects an AST deeper than the maximum depth", () => {
    // 20 nested unary "!" nodes blows past MAX_DEPTH (16).
    let node: ASTNode = literal(true);
    for (let i = 0; i < 20; i++) node = unary("!", node);
    expect(() => validatePredicate(node)).toThrow(ValidationError);
    expect(() => validatePredicate(node)).toThrow(/maximum depth/);
  });

  it("rejects a non-integer number literal", () => {
    expect(() => validatePredicate(literal(1.5))).toThrow(
      /Non-integer number literal/,
    );
  });

  it("rejects a number literal outside the safe-integer range", () => {
    expect(() => validatePredicate(literal(1e20))).toThrow(
      /out of safe bounds/,
    );
  });

  it("accepts null, boolean, and string literals", () => {
    expect(() => validatePredicate(literal(null))).not.toThrow();
    expect(() => validatePredicate(literal(false))).not.toThrow();
    expect(() => validatePredicate(literal("ok"))).not.toThrow();
  });
});

describe("validatePredicate — identifier paths", () => {
  it("rejects an empty identifier path", () => {
    expect(() => validatePredicate(identifier([]))).toThrow(
      /Empty identifier path/,
    );
  });

  it("rejects a forbidden root identifier", () => {
    expect(() => validatePredicate(identifier(["process", "env"]))).toThrow(
      /Forbidden root identifier/,
    );
  });
});

describe("validatePredicate — function calls", () => {
  it("rejects a function that is not allow-listed", () => {
    expect(() => validatePredicate(call("danger", []))).toThrow(
      /Forbidden function/,
    );
  });

  it("rejects an allow-listed function called with the wrong arity", () => {
    // `equals` requires exactly 2 arguments.
    expect(() => validatePredicate(call("equals", [literal(true)]))).toThrow(
      /equals requires exactly 2 arguments/,
    );
  });
});

describe("validatePredicateSafe", () => {
  it("returns { valid: true } for a well-formed predicate", () => {
    expect(validatePredicateSafe(literal(true))).toEqual({
      valid: true,
      errors: [],
    });
  });

  it("returns { valid: false } with the error message for an invalid predicate", () => {
    const result = validatePredicateSafe(identifier([]));
    expect(result.valid).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toMatch(/Empty identifier path/);
  });
});
