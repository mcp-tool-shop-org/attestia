#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT
/**
 * check-site-version — Drift guard ensuring site & handbook versions match root package.json.
 *
 * Fails closed (exit 1) when:
 * - packages/attestia/package.json version diverges from root package.json
 * - site/src/site-config.ts hardcodes a static vX.Y.Z badge instead of reading package.json
 * - site/src/content/docs/handbook/{index,reference}.md report a stale version
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");

function readJson(relPath) {
  return JSON.parse(readFileSync(join(ROOT, relPath), "utf8"));
}

const errors = [];
const rootVersion = readJson("package.json").version;
const bundleVersion = readJson("packages/attestia/package.json").version;

if (!rootVersion || typeof rootVersion !== "string") {
  errors.push("package.json is missing a valid version string");
}

if (bundleVersion !== rootVersion) {
  errors.push(`packages/attestia/package.json version (${bundleVersion}) !== root package.json (${rootVersion})`);
}

const siteConfig = readFileSync(join(ROOT, "site/src/site-config.ts"), "utf8");
if (!/import\s+rootPkg\s+from\s+['"]\.\.\/\.\.\/package\.json['"]/.test(siteConfig)) {
  errors.push("site/src/site-config.ts must import rootPkg from '../../package.json' so hero.badge stays bound to package.json");
}
if (!/badge:\s*`v\$\{rootPkg\.version\}/.test(siteConfig)) {
  errors.push("site/src/site-config.ts hero.badge must interpolate `v${rootPkg.version}...` rather than hardcoding a version");
}

const handbookIndex = readFileSync(join(ROOT, "site/src/content/docs/handbook/index.md"), "utf8");
const indexMatch = handbookIndex.match(/\|\s*Version\s*\|\s*([0-9]+\.[0-9]+\.[0-9]+[^\s|]*)\s*\|/);
if (!indexMatch) {
  errors.push("site/src/content/docs/handbook/index.md is missing '| Version | X.Y.Z |' row");
} else if (indexMatch[1] !== rootVersion) {
  errors.push(`site/src/content/docs/handbook/index.md reports Version ${indexMatch[1]}, expected ${rootVersion}`);
}

const handbookRef = readFileSync(join(ROOT, "site/src/content/docs/handbook/reference.md"), "utf8");
const refMatch = handbookRef.match(/^Version\s+([0-9]+\.[0-9]+\.[0-9]+[^\s.]*)\./m);
if (!refMatch) {
  errors.push("site/src/content/docs/handbook/reference.md is missing 'Version X.Y.Z.' lead line");
} else if (refMatch[1] !== rootVersion) {
  errors.push(`site/src/content/docs/handbook/reference.md reports Version ${refMatch[1]}, expected ${rootVersion}`);
}

if (errors.length > 0) {
  for (const err of errors) {
    console.error(`ERROR: ${err}`);
  }
  process.exit(1);
}

console.log(`Site version sync OK (v${rootVersion}).`);
