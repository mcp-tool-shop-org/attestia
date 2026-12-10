#!/usr/bin/env node
// Copyright (c) 2026 MCP Tool Shop
// SPDX-License-Identifier: MIT

/**
 * check-spdx — Verifies (or with `--write`, inserts) per-file Copyright and
 * SPDX-License-Identifier: MIT headers across tracked .ts/.mts/.mjs files.
 */

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const WRITE = process.argv.includes("--write");

const COPYRIGHT_LINE = "// Copyright (c) 2026 MCP Tool Shop";
const SPDX_LINE = "// SPDX-License-Identifier: MIT";

const SKIP_RE = /(?:^|\/)(?:dist|coverage|node_modules|\.astro)\/|\.d\.ts$/;

function listTrackedSources() {
  const out = execFileSync("git", ["ls-files", "--", "*.ts", "*.mts", "*.mjs"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !SKIP_RE.test(s));
}

function hasSpdxAndCopyright(text) {
  const head = text.split(/\r?\n/).slice(0, 12).join("\n");
  return /Copyright\s*\(c\)/i.test(head) && /SPDX-License-Identifier:\s*MIT/.test(head);
}

function insertHeader(text) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  let idx = 0;
  while (
    idx < lines.length &&
    (lines[idx].startsWith("#!") ||
      lines[idx].startsWith("// @ts-check") ||
      lines[idx].startsWith("/// <reference"))
  ) {
    idx += 1;
  }
  const headerLines = [COPYRIGHT_LINE, SPDX_LINE];
  const before = lines.slice(0, idx);
  const after = lines.slice(idx);
  return [...before, ...headerLines, ...after].join(eol);
}

const files = listTrackedSources();
const missing = [];
let updated = 0;

for (const rel of files) {
  const abs = join(ROOT, rel);
  const raw = readFileSync(abs, "utf8");
  if (hasSpdxAndCopyright(raw)) continue;
  if (WRITE) {
    writeFileSync(abs, insertHeader(raw), "utf8");
    updated += 1;
  } else {
    missing.push(rel);
  }
}

if (WRITE) {
  console.log(`Updated SPDX headers in ${updated} of ${files.length} tracked source file(s).`);
} else if (missing.length > 0) {
  console.error(`Missing Copyright / SPDX-License-Identifier: MIT header in ${missing.length} file(s):`);
  for (const m of missing) console.error(`  - ${m}`);
  console.error("Run `node scripts/check-spdx.mjs --write` to insert missing headers.");
  process.exit(1);
} else {
  console.log(`SPDX header check OK (${files.length} files).`);
}
