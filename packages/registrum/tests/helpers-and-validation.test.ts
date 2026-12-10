// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
import { describe, it, expect } from "vitest";
import { isState, isTransition, toInvariantInput } from "../src/registrar.js";
import {
  createAttestationConfig,
  validateAttestationConfig,
} from "../src/attestation/config.js";
import { validateRehydration } from "../src/persistence/rehydrator.js";
import {
  isLiteralNode,
  isIdentifierNode,
  isBinaryNode,
  isUnaryNode,
  isCallNode,
  literal,
  identifier,
} from "../src/registry/predicate/ast.js";
import {
  evaluatePredicate,
  type EvaluationContext,
} from "../src/registry/predicate/evaluator.js";
import { validatePredicateSafe } from "../src/registry/predicate/validator.js";
import type { State, Transition } from "../src/types.js";
import type { RegistrarSnapshotV1 } from "../src/persistence/snapshot.js";

describe("registrar helpers", () => {
  const sampleState: State = {
    id: "s1",
    structure: { isRoot: true },
    data: {},
  };
  const sampleTransition: Transition = {
    from: "s1",
    to: { id: "s2", structure: { isRoot: false }, data: {} },
  };

  it("distinguishes State from Transition and converts via toInvariantInput", () => {
    expect(isState(sampleState)).toBe(true);
    expect(isTransition(sampleState)).toBe(false);
    expect(isState(sampleTransition)).toBe(false);
    expect(isTransition(sampleTransition)).toBe(true);

    const stateInput = toInvariantInput(sampleState, new Set(["s1"]), 1);
    expect(stateInput).toEqual({ kind: "state", state: sampleState });

    const regIds = new Set(["s1"]);
    const regInput = toInvariantInput(sampleTransition, regIds, 2);
    expect(regInput).toEqual({
      kind: "registration",
      transition: sampleTransition,
      registeredStateIds: regIds,
      currentOrderIndex: 2,
    });
  });
});

describe("attestation config validation", () => {
  it("allows disabled config and valid enabled configs", () => {
    expect(() => validateAttestationConfig(createAttestationConfig())).not.toThrow();
    expect(() =>
      validateAttestationConfig(
        createAttestationConfig({
          xrpl: { enabled: true, outputMode: "file", outputPath: "/tmp/out.json" },
        })
      )
    ).not.toThrow();
    expect(() =>
      validateAttestationConfig(
        createAttestationConfig({
          xrpl: { enabled: true, outputMode: "callback", onAttestation: () => {} },
        })
      )
    ).not.toThrow();
  });

  it("rejects file mode without outputPath and callback mode without callback", () => {
    expect(() =>
      validateAttestationConfig(
        createAttestationConfig({ xrpl: { enabled: true, outputMode: "file" } })
      )
    ).toThrow("outputPath required");
    expect(() =>
      validateAttestationConfig(
        createAttestationConfig({ xrpl: { enabled: true, outputMode: "callback" } })
      )
    ).toThrow("onAttestation callback required");
  });
});

describe("validateRehydration", () => {
  const snapshot: RegistrarSnapshotV1 = {
    version: "1.0",
    state_ids: ["s0", "s1"],
    lineage: { s0: null, s1: "s0" },
    ordering: { max_index: 1, assigned: { s0: 0, s1: 1 } },
    mode: "legacy",
  };

  it("returns true for matching state and false on count, index, missing, parent, or order mismatches", () => {
    const valid = {
      registry: new Map([
        ["s0", { id: "s0", parentId: null, orderIndex: 0 }],
        ["s1", { id: "s1", parentId: "s0", orderIndex: 1 }],
      ]),
      currentOrderIndex: 2,
    };
    expect(validateRehydration(valid, snapshot)).toBe(true);

    // Count mismatch
    expect(
      validateRehydration({ registry: new Map(), currentOrderIndex: 2 }, snapshot)
    ).toBe(false);

    // Order index mismatch
    expect(
      validateRehydration({ registry: valid.registry, currentOrderIndex: 99 }, snapshot)
    ).toBe(false);

    // Missing state id
    expect(
      validateRehydration(
        {
          registry: new Map([
            ["s0", { id: "s0", parentId: null, orderIndex: 0 }],
            ["other", { id: "other", parentId: "s0", orderIndex: 1 }],
          ]),
          currentOrderIndex: 2,
        },
        snapshot
      )
    ).toBe(false);

    // Parent mismatch
    expect(
      validateRehydration(
        {
          registry: new Map([
            ["s0", { id: "s0", parentId: null, orderIndex: 0 }],
            ["s1", { id: "s1", parentId: "wrong", orderIndex: 1 }],
          ]),
          currentOrderIndex: 2,
        },
        snapshot
      )
    ).toBe(false);

    // Order mismatch
    expect(
      validateRehydration(
        {
          registry: new Map([
            ["s0", { id: "s0", parentId: null, orderIndex: 0 }],
            ["s1", { id: "s1", parentId: "s0", orderIndex: 5 }],
          ]),
          currentOrderIndex: 2,
        },
        snapshot
      )
    ).toBe(false);
  });
});

describe("predicate AST guards and factories", () => {
  it("recognizes all AST node kinds", () => {
    const lit = literal(true);
    const id = identifier(["state", "id"]);
    const bin = { kind: "Binary" as const, op: "==" as const, left: id, right: lit };
    const un = { kind: "Unary" as const, op: "!" as const, operand: lit };
    const fn = { kind: "Call" as const, fn: "exists", args: [id] };

    expect(isLiteralNode(lit)).toBe(true);
    expect(isIdentifierNode(id)).toBe(true);
    expect(isBinaryNode(bin)).toBe(true);
    expect(isUnaryNode(un)).toBe(true);
    expect(isCallNode(fn)).toBe(true);
    expect(isUnaryNode(lit)).toBe(false);
    expect(isCallNode(un)).toBe(false);
  });
});

describe("predicate evaluator and safe validator coverage", () => {
  const ctx: EvaluationContext = {
    state: {
      id: "s1",
      structure: { isRoot: true, count: 5, label: "ok", empty: "" },
    },
    transition: {
      from: "s0",
      to: { id: "s1", structure: { isRoot: true } },
    },
    registry: {
      contains_state: (id) => id === "s0" || id === "s1",
      max_order_index: () => 3,
      compute_order_index: () => 4,
    },
    ordering: { index: 1 },
  };

  it("evaluates builtin calls, coercion branches, and fail-closed error paths", () => {
    // is_string / is_number / is_boolean / equals
    expect(evaluatePredicate({ kind: "Call", fn: "is_string", args: [literal("abc")] }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Call", fn: "is_number", args: [literal(42)] }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Call", fn: "is_boolean", args: [literal(false)] }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Call", fn: "equals", args: [literal(null), literal(null)] }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Call", fn: "equals", args: [literal(null), literal("x")] }, ctx)).toBe(false);
    expect(evaluatePredicate({ kind: "Call", fn: "equals", args: [literal("x"), literal(null)] }, ctx)).toBe(false);
    expect(evaluatePredicate({ kind: "Call", fn: "equals", args: [literal(1), literal("1")] }, ctx)).toBe(false);
    expect(evaluatePredicate({ kind: "Call", fn: "equals", args: [literal(2), literal(2)] }, ctx)).toBe(true);

    // registry helpers + null/invalid argument fail-closed
    expect(evaluatePredicate({ kind: "Call", fn: "registry.contains_state", args: [literal(null)] }, ctx)).toBe(false);
    expect(evaluatePredicate({ kind: "Call", fn: "registry.contains_state", args: [literal(123)] }, ctx)).toBe(false);
    expect(evaluatePredicate({ kind: "Call", fn: "registry.contains_state", args: [literal("s0")] }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Call", fn: "registry.max_order_index", args: [] }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Call", fn: "registry.compute_order_index", args: [identifier(["transition"])] }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Call", fn: "unknown_fn", args: [] }, ctx)).toBe(false);

    // toBoolean branches (number, string, object) and unknown unary operator fail-closed
    expect(evaluatePredicate(literal(1), ctx)).toBe(true);
    expect(evaluatePredicate(literal(0), ctx)).toBe(false);
    expect(evaluatePredicate(literal("nonempty"), ctx)).toBe(true);
    expect(evaluatePredicate(literal(""), ctx)).toBe(false);
    expect(evaluatePredicate(identifier(["state"]), ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Unary", op: "~" as "!", operand: literal(true) }, ctx)).toBe(false);

    // Binary comparisons (<, <=, >, >=, !=, unknown op) and non-object property access fail-closed
    expect(evaluatePredicate({ kind: "Binary", op: "<", left: literal(1), right: literal(2) }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Binary", op: "<=", left: literal(2), right: literal(2) }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Binary", op: ">", left: literal(3), right: literal(2) }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Binary", op: ">=", left: literal(3), right: literal(3) }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Binary", op: "!=", left: literal(1), right: literal(2) }, ctx)).toBe(true);
    expect(evaluatePredicate({ kind: "Binary", op: "<", left: literal("a"), right: literal(2) }, ctx)).toBe(false);
    expect(evaluatePredicate({ kind: "Binary", op: "+" as "==", left: literal(1), right: literal(2) }, ctx)).toBe(false);
    expect(evaluatePredicate(identifier(["state", "id", "nested"]), ctx)).toBe(false);

    // Identifier roots (true, false, null, ordering, empty, unknown, null-traversal)
    expect(evaluatePredicate(identifier(["true"]), ctx)).toBe(true);
    expect(evaluatePredicate(identifier(["false"]), ctx)).toBe(false);
    expect(evaluatePredicate(identifier(["null"]), ctx)).toBe(false);
    expect(evaluatePredicate(identifier(["ordering", "index"]), ctx)).toBe(true);
    expect(evaluatePredicate(identifier([]), ctx)).toBe(false);
    expect(evaluatePredicate(identifier(["bogus"]), ctx)).toBe(false);
    expect(evaluatePredicate(identifier(["state", "structure", "missing", "deep"]), ctx)).toBe(false);
  });

  it("validates predicate ASTs safely including forbidden functions and arity errors", () => {
    expect(validatePredicateSafe(literal(true))).toEqual({ valid: true, errors: [] });
    expect(validatePredicateSafe({ kind: "Call", fn: "evil", args: [] }).valid).toBe(false);
    expect(validatePredicateSafe({ kind: "Call", fn: "exists", args: [] }).valid).toBe(false);
    expect(validatePredicateSafe({ kind: "Call", fn: "equals", args: [literal(1)] }).valid).toBe(false);
    expect(validatePredicateSafe({ kind: "Call", fn: "registry.contains_state", args: [] }).valid).toBe(false);
    expect(validatePredicateSafe({ kind: "Call", fn: "registry.max_order_index", args: [literal(1)] }).valid).toBe(false);
    expect(validatePredicateSafe({ kind: "Call", fn: "registry.compute_order_index", args: [] }).valid).toBe(false);
  });
});
