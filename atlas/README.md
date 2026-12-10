# Attestia: how it works

Mapped at 2026-12-10 from commit abafa62 by Atlas 1.28.0.

## What this is

23 parts, mostly TypeScript (424 files), JavaScript (4), CSS (2) and Astro (1). Work enters through 6 doors; CI, Publish to GHCR and Release each reach 16 parts, and CI is followed because a pull request goes through it. It publishes @mcptoolshop/attestia to npm and a container image. It deploys a site to GitHub Pages. People import @mcptoolshop/attestia.

## What changed since 2026-12-05 (e1927a7)

- CI now also runs packages/node/tests/config-fuzz.test.ts, packages/registrum/tests/invariants-helpers.test.ts, packages/registrum/tests/predicate-parser.test.ts and 3 more.
- Deploy site to GitHub Pages's push trigger now also names `package.json`.
- Release now also runs packages/node/tests/config-fuzz.test.ts, packages/registrum/tests/invariants-helpers.test.ts, packages/registrum/tests/predicate-parser.test.ts and 2 more.
- And 1 more change to a door.
- package.json is now also read by scripts/check-site-version.mjs and site/src/site-config.ts.
- packages/attestia/package.json is now also read by scripts/check-site-version.mjs.
- site/src/content/docs/handbook/index.md is now read by scripts/check-site-version.mjs.
- And 2 more new writers and readers of places.
- 18 files added and 57 changed content, across 18 parts.

## What comes in

1. **CI.** On a pull request to main; on a push to main touching 13 paths; or by hand. Runs packages/attestia/bundle-dts.mjs, scripts/check-site-version.mjs, packages/attestia/tests/ and 198 more; builds packages/attestia/src/chain-observer.ts, packages/attestia/src/event-store.ts, packages/attestia/src/index.ts and 195 more.
2. **Publish to GHCR.** When a release is published; on a `workflow_call` event; or by hand. Runs packages/attestia/bundle-dts.mjs and packages/node/src/main.ts; builds packages/attestia/src/chain-observer.ts, packages/attestia/src/event-store.ts, packages/attestia/src/index.ts and 195 more; packs package.json, packages/, packages/attestia/package.json and 17 more into an image.
3. **Release.** When a tag matching `v*` is pushed; or by hand. Runs packages/attestia/bundle-dts.mjs, packages/node/src/main.ts, packages/attestia/tests/ and 198 more; builds packages/attestia/src/chain-observer.ts, packages/attestia/src/event-store.ts, packages/attestia/src/index.ts and 195 more; packs package.json, packages/, packages/attestia/package.json and 17 more into an image.
4. **Deploy site to GitHub Pages.** On a push to main touching 3 paths; or by hand. Runs site/astro.config.mjs and site/src/.
5. **OpenSSF Scorecard.** On a `branch_protection_rule` event; on a schedule (`13 18 * * 1`), Monday at 18:13 UTC; or by hand. Runs no file this map can see.
6. **@mcptoolshop/attestia** (the package people import). Loads packages/attestia/dist/index.d.ts, built from a source this map cannot place.

## What happens through CI

1. The workflow runs packages/attestia/bundle-dts.mjs and packages/attestia/tests/ in attestia, scripts/check-site-version.mjs in scripts, 22 files in chain-observer, 13 files in event-store, packages/ledger/tests/ in ledger, and 157 files in 10 more parts; it builds 13 files in attestia, packages/chain-observer/src/ in chain-observer, packages/demo/src/ in demo, packages/event-store/src/ in event-store, packages/ledger/src/ in ledger, and 148 files in 10 more parts.
2. It writes to packages/attestia/dist/, which is not tracked.
3. It uploads coverage to Codecov.

## Who reads the results

CI writes only to packages/attestia/dist/, which is not tracked.

## The other doors

**Publish to GHCR** runs packages/attestia/bundle-dts.mjs and packages/node/src/main.ts, builds packages/attestia/src/chain-observer.ts, packages/attestia/src/event-store.ts, packages/attestia/src/index.ts and 195 more, packs package.json, packages/, packages/attestia/package.json and 17 more into an image, writes to packages/attestia/dist/, which is not tracked, and publishes a container image on a tag push.

**Release** runs packages/attestia/bundle-dts.mjs, packages/node/src/main.ts, packages/attestia/tests/ and 198 more, builds packages/attestia/src/chain-observer.ts, packages/attestia/src/event-store.ts, packages/attestia/src/index.ts and 195 more, packs package.json, packages/, packages/attestia/package.json and 17 more into an image, writes to packages/attestia/dist/, which is not tracked, publishes @mcptoolshop/attestia to npm, creates a GitHub release, and publishes a container image on a tag push.

**Deploy site to GitHub Pages** runs site/astro.config.mjs and site/src/, and deploys the site.

**OpenSSF Scorecard** runs no file this map can see and uploads a SARIF report to code scanning.

**@mcptoolshop/attestia** (the package people import) loads packages/attestia/dist/index.d.ts, built from a source this map cannot place.

## What breaks what

- **types** is imported by 13 parts (attestia, chain-observer, demo, event-store, ledger, node, proof, reconciler, registrum, treasury, vault, verify, witness) and sits on the path of 3 doors.
- **ledger** is imported by 7 parts (attestia, demo, node, reconciler, treasury, vault, verify) and sits on the path of 3 doors.
- **registrum** is imported by 5 parts (attestia, demo, node, reconciler, verify) and sits on the path of 3 doors.
- **chain-observer** is imported by 4 parts (attestia, demo, node, vault) and sits on the path of 3 doors.
- **reconciler** is imported by 4 parts (attestia, demo, node, witness) and sits on the path of 3 doors.
- **event-store** is imported by 3 parts (attestia, demo, node) and sits on the path of 3 doors.
- **proof** is imported by 3 parts (attestia, demo, node) and sits on the path of 3 doors.
- **vault** is imported by 3 parts (attestia, demo, node) and sits on the path of 3 doors.

## What tends to change together

No two source files changed together often enough to name.

Window: 180 days; a pair counts from 3 shared commits, since 0 source files reach 10 revisions; the floor rises to 10 when 25 do.

## What no test touches

- **demo** is imported by no test.
- **scripts** is imported by no test.

## Written but never read

No place this map can see is written, so none goes unread.

## Helpers that look duplicated

These are candidates from names and call order, not a judgement.

- **withRetry** is exported by packages/chain-observer/src/retry.ts (chain-observer) and packages/witness/src/retry.ts (witness); the two look alike.

## Generated, never hand-edited

Nothing in this repository writes to a tracked place this map can see.

## Hand-authored

People write .github/, docs/, resources/, the repository root, site/ and specs/. The data in assets/ is written by no code this map names; 5 writes with paths built at run time may land here.

## Where to start

.github/workflows/ci.yml → packages/chain-observer/src/index.ts → packages/types/src/chain.ts

Read those in order to follow one pull request end to end.

## What this map cannot see

- 5 writes and 8 reads use paths built at run time and are not named here.
- 1 write goes to places this repository does not track, so it is not listed as generated.
- 6 writes and 67 reads go to a path their caller passes, not to this repository.
- There is a docker-compose.yml that no workflow runs; what deploys from it does so from outside this repository, and is not on this page.
- Statistics confidence is low: fewer than 25 source files reach 10 revisions in the window.

Regenerate with `npx --yes @dogfood-lab/atlas map`.
