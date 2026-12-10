// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Unit tests for the invariant-registry lookups and the engine-agnostic input
 * normalizers (getState / getTransition) reached through invariant predicates.
 *
 * Covered contracts:
 *  - getInvariantById / getInvariantsByScope (the public registry lookups),
 *  - the "not applicable" rule: a state-scope invariant resolves a transition
 *    or registration input to its `.to` state (getState), and a
 *    transition-scope invariant resolves a pure state input to null and is a
 *    vacuous pass (getTransition).
 *
 * These assert real behavior — the scope partitioning and the cross-scope
 * no-op — not just line reach.
 */
import { describe, it, expect } from "vitest";
import {
  INITIAL_INVARIANTS,
  getInvariantsByScope,
  getInvariantById,
  identityExplicitInvariant,
  identityImmutableInvariant,
} from "../src/invariants.js";
import type { State, Transition, InvariantInput } from "../src/types.js";

function createState(id: string, structure: Record<string, unknown> = {}): State {
  return { id, structure, data: null };
}
function createTransition(from: string | null, to: State): Transition {
  return { from, to };
}

describe("invariant registry lookups", () => {
  it("getInvariantById returns the matching invariant", () => {
    const inv = getInvariantById("state.identity.immutable");
    expect(inv).toBeDefined();
    expect(inv!.id).toBe("state.identity.immutable");
    expect(inv!.scope).toBe("transition");
  });

  it("getInvariantById returns undefined for an unknown id", () => {
    expect(getInvariantById("no.such.invariant")).toBeUndefined();
  });

  it("getInvariantsByScope returns only invariants of the requested scope", () => {
    for (const scope of ["state", "transition", "registration"] as const) {
      const invs = getInvariantsByScope(scope);
      expect(invs.length).toBeGreaterThan(0);
      for (const inv of invs) expect(inv.scope).toBe(scope);
    }
  });

  it("partitions every invariant into exactly one scope", () => {
    const total =
      getInvariantsByScope("state").length +
      getInvariantsByScope("transition").length +
      getInvariantsByScope("registration").length;
    expect(total).toBe(INITIAL_INVARIANTS.length);
  });
});

describe("input normalization via predicates (getState / getTransition)", () => {
  const childState = createState("child");
  const transition = createTransition("root", childState);

  it("a state-scope invariant resolves a transition input to its .to state", () => {
    // identityExplicitInvariant (state scope) calls getState(input); a
    // transition input must resolve to transition.to and evaluate normally.
    const ok: InvariantInput = { kind: "transition", transition };
    expect(identityExplicitInvariant.predicate(ok)).toBe(true);

    // An empty-id `.to` must fail the very same invariant via the same path.
    const bad: InvariantInput = {
      kind: "transition",
      transition: createTransition("root", createState("")),
    };
    expect(identityExplicitInvariant.predicate(bad)).toBe(false);
  });

  it("a state-scope invariant resolves a registration input to its .to state", () => {
    const input: InvariantInput = {
      kind: "registration",
      transition,
      registeredStateIds: new Set<string>(),
      currentOrderIndex: 0,
    };
    expect(identityExplicitInvariant.predicate(input)).toBe(true);
  });

  it("a transition-scope invariant is a vacuous pass on a pure state input", () => {
    // identityImmutableInvariant (transition scope) calls getTransition(input);
    // a pure state input resolves to null → not applicable → true.
    const input: InvariantInput = { kind: "state", state: childState };
    expect(identityImmutableInvariant.predicate(input)).toBe(true);
  });
});
