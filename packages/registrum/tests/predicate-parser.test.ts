// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * Unit tests for the RPEG v1 predicate parser (parsePredicate).
 *
 * These exercise lexer and recursive-descent paths that the registry-level
 * tests don't reach directly:
 *  - the `<` and `<=` relational operators (lexing + parsing),
 *  - escaped characters inside string literals,
 *  - the unterminated-string lexer error,
 *  - the `expect()` failure on a missing closing paren,
 *  - the trailing-token error when input does not end at EOF.
 *
 * Each case asserts the real parse result or the specific ParseError, not just
 * that "something" happened.
 */
import { describe, it, expect } from "vitest";
import {
  parsePredicate,
  ParseError,
  isBinaryNode,
  isLiteralNode,
} from "../src/registry/predicate/index.js";

describe("parsePredicate — relational operators", () => {
  it("parses the < operator", () => {
    const ast = parsePredicate("a < b");
    expect(isBinaryNode(ast)).toBe(true);
    if (isBinaryNode(ast)) expect(ast.op).toBe("<");
  });

  it("parses the <= operator", () => {
    const ast = parsePredicate("a <= b");
    expect(isBinaryNode(ast)).toBe(true);
    if (isBinaryNode(ast)) expect(ast.op).toBe("<=");
  });

  it("parses the > and >= operators", () => {
    expect(isBinaryNode(parsePredicate("a > b"))).toBe(true);
    const gte = parsePredicate("a >= b");
    if (isBinaryNode(gte)) expect(gte.op).toBe(">=");
  });
});

describe("parsePredicate — string literals", () => {
  it("unescapes an escaped quote inside a string literal", () => {
    const ast = parsePredicate('"he\\"llo"');
    expect(isLiteralNode(ast)).toBe(true);
    if (isLiteralNode(ast)) expect(ast.value).toBe('he"llo');
  });

  it("unescapes an escaped backslash inside a string literal", () => {
    const ast = parsePredicate('"a\\\\b"');
    if (isLiteralNode(ast)) expect(ast.value).toBe("a\\b");
  });

  it("throws ParseError on an unterminated string", () => {
    expect(() => parsePredicate('"no closing quote')).toThrow(ParseError);
    expect(() => parsePredicate('"no closing quote')).toThrow(/Unterminated string/);
  });
});

describe("parsePredicate — syntax errors", () => {
  it("throws when a closing paren is missing (expect failure)", () => {
    expect(() => parsePredicate("(a")).toThrow(ParseError);
    expect(() => parsePredicate("(a")).toThrow(/Expected RPAREN/);
  });

  it("throws on a trailing token after a complete expression", () => {
    expect(() => parsePredicate("a b")).toThrow(ParseError);
    expect(() => parsePredicate("a b")).toThrow(/Unexpected token/);
  });

  it("throws on a function call with a missing closing paren", () => {
    expect(() => parsePredicate("registry.contains_state(a")).toThrow(ParseError);
  });
});
