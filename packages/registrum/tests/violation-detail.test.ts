// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Unit tests for enrichViolation (D1-B-001).
 *
 * enrichViolation is the engine-agnostic enricher that turns a violated
 * invariant id + its operands into a value-interpolated message and a
 * structured `details` object. It is a pure function, so every branch is
 * exercised directly here:
 *  - each recognized invariant id produces the enriched message + details,
 *  - a recognized id with missing operands falls back to the stable rule text,
 *  - an unrecognized id falls back,
 *  - the describeValue helper formats strings / null / undefined / non-strings.
 *
 * These are real behavioral assertions on the public contract, not coverage
 * filler: the message text and the field/expected/actual triple are the
 * product other layers switch on.
 */
import { describe, it, expect } from "vitest";
import { enrichViolation } from "../src/violation-detail.js";

describe("enrichViolation", () => {
  const RULE = "the stable rule text";
  const fallbackMessage = `Invariant violation: ${RULE}`;

  describe("state.identity.immutable", () => {
    it("interpolates to.id vs from and emits details", () => {
      const result = enrichViolation("state.identity.immutable", RULE, {
        from: "A",
        toId: "B",
      });
      expect(result.message).toBe(
        "state.identity.immutable: to.id 'B' must equal from 'A'",
      );
      expect(result.details).toEqual({
        field: "to.id",
        expected: "A",
        actual: "B",
      });
    });

    it("falls back when toId is missing", () => {
      const result = enrichViolation("state.identity.immutable", RULE, {
        from: "A",
      });
      expect(result).toEqual({ message: fallbackMessage });
    });

    it("falls back when from is missing", () => {
      const result = enrichViolation("state.identity.immutable", RULE, {
        toId: "B",
      });
      expect(result).toEqual({ message: fallbackMessage });
    });
  });

  describe("state.identity.explicit", () => {
    it("quotes a present string id via describeValue", () => {
      const result = enrichViolation("state.identity.explicit", RULE, {
        toId: "",
      });
      // Empty string id is the real violation; describeValue quotes it.
      expect(result.message).toBe(
        "state.identity.explicit: id must be a non-empty string, got ''",
      );
      expect(result.details).toEqual({
        field: "id",
        expected: "non-empty string",
        actual: "",
      });
    });

    it("names an undefined id via describeValue", () => {
      const result = enrichViolation("state.identity.explicit", RULE, {});
      expect(result.message).toBe(
        "state.identity.explicit: id must be a non-empty string, got undefined",
      );
      expect(result.details).toEqual({
        field: "id",
        expected: "non-empty string",
        actual: undefined,
      });
    });

    it("names a null id via describeValue (defensive, non-declared input)", () => {
      const result = enrichViolation("state.identity.explicit", RULE, {
        toId: null as unknown as string,
      });
      expect(result.message).toBe(
        "state.identity.explicit: id must be a non-empty string, got null",
      );
    });

    it("stringifies a non-string id via describeValue (defensive)", () => {
      const result = enrichViolation("state.identity.explicit", RULE, {
        toId: 42 as unknown as string,
      });
      expect(result.message).toBe(
        "state.identity.explicit: id must be a non-empty string, got 42",
      );
    });
  });

  describe("state.identity.unique", () => {
    it("names the already-registered id", () => {
      const result = enrichViolation("state.identity.unique", RULE, {
        toId: "dup",
      });
      expect(result.message).toBe(
        "state.identity.unique: id 'dup' is already registered",
      );
      expect(result.details).toEqual({
        field: "to.id",
        expected: "unregistered id",
        actual: "dup",
      });
    });

    it("falls back when toId is missing", () => {
      const result = enrichViolation("state.identity.unique", RULE, {});
      expect(result).toEqual({ message: fallbackMessage });
    });
  });

  describe("state.lineage.explicit", () => {
    it("rejects a non-root transition that declares isRoot=true", () => {
      const result = enrichViolation("state.lineage.explicit", RULE, {
        from: "A",
        isRoot: true,
      });
      expect(result.message).toBe(
        "state.lineage.explicit: non-root transition (from 'A') must not declare isRoot=true",
      );
      expect(result.details).toEqual({
        field: "structure.isRoot",
        expected: false,
        actual: true,
      });
    });

    it("rejects a root transition that does not declare isRoot=true", () => {
      const result = enrichViolation("state.lineage.explicit", RULE, {
        from: null,
        isRoot: false,
      });
      expect(result.message).toBe(
        "state.lineage.explicit: root transition (from=null) must declare isRoot=true",
      );
      expect(result.details).toEqual({
        field: "structure.isRoot",
        expected: true,
        actual: false,
      });
    });

    it("falls back when from is missing", () => {
      const result = enrichViolation("state.lineage.explicit", RULE, {
        isRoot: true,
      });
      expect(result).toEqual({ message: fallbackMessage });
    });

    it("falls back when isRoot is missing", () => {
      const result = enrichViolation("state.lineage.explicit", RULE, {
        from: "A",
      });
      expect(result).toEqual({ message: fallbackMessage });
    });
  });

  describe("state.lineage.parent_exists", () => {
    it("names the unregistered parent", () => {
      const result = enrichViolation("state.lineage.parent_exists", RULE, {
        from: "missing-parent",
      });
      expect(result.message).toBe(
        "state.lineage.parent_exists: parent 'missing-parent' is not registered",
      );
      expect(result.details).toEqual({
        field: "from",
        expected: "registered parent id",
        actual: "missing-parent",
      });
    });

    it("falls back for a root transition (from=null)", () => {
      const result = enrichViolation("state.lineage.parent_exists", RULE, {
        from: null,
      });
      expect(result).toEqual({ message: fallbackMessage });
    });

    it("falls back when from is missing", () => {
      const result = enrichViolation("state.lineage.parent_exists", RULE, {});
      expect(result).toEqual({ message: fallbackMessage });
    });
  });

  describe("state.lineage.continuous", () => {
    it("names the parent that broke the lineage", () => {
      const result = enrichViolation("state.lineage.continuous", RULE, {
        from: "gap",
      });
      expect(result.message).toBe(
        "state.lineage.continuous: lineage broken — parent 'gap' is not registered",
      );
      expect(result.details).toEqual({
        field: "from",
        expected: "registered parent id (unbroken lineage)",
        actual: "gap",
      });
    });

    it("falls back for a root transition (from=null)", () => {
      const result = enrichViolation("state.lineage.continuous", RULE, {
        from: null,
      });
      expect(result).toEqual({ message: fallbackMessage });
    });
  });

  describe("ordering invariants", () => {
    it("enriches ordering.monotonic with the offending order index", () => {
      const result = enrichViolation("ordering.monotonic", RULE, {
        orderIndex: -3,
      });
      expect(result.message).toBe(
        "ordering.monotonic: order index -3 is not a valid monotonic index",
      );
      expect(result.details).toEqual({
        field: "orderIndex",
        expected: ">= 0",
        actual: -3,
      });
    });

    it("enriches ordering.total through the shared case", () => {
      const result = enrichViolation("ordering.total", RULE, {
        orderIndex: -1,
      });
      expect(result.message).toBe(
        "ordering.total: order index -1 is not a valid monotonic index",
      );
      expect(result.details?.field).toBe("orderIndex");
    });

    it("falls back when orderIndex is missing", () => {
      const result = enrichViolation("ordering.monotonic", RULE, {});
      expect(result).toEqual({ message: fallbackMessage });
    });
  });

  describe("unrecognized invariant id", () => {
    it("falls back to the stable rule text", () => {
      const result = enrichViolation("some.future.invariant", RULE, {
        from: "A",
        toId: "B",
      });
      expect(result).toEqual({ message: fallbackMessage });
      expect(result.details).toBeUndefined();
    });
  });
});
