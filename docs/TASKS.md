# Tasks

**How this file works.** Tasks run strictly in order unless a task's `Depends on` says otherwise. Each task is small enough to finish in one sitting, ends with the full quality gate passing, and leaves everything built before it still working. Claude picks the first `todo` task whose dependencies are `done` (`/next`). There are no deadlines: v0.1.0 ships when it meets the launch gate (ADR-034), not on a date. `/checkpoint` reports where each gate item stands.

**Status values:** `todo` · `in-progress` · `done` · `blocked` (with a reason) · `needs-human` (waiting for a person).

**Human review:** `yes` means the task's output goes into `docs/REVIEW-QUEUE.md` and is not considered finished until a qualified person has looked at it. Building may continue on the next task meanwhile.

**Verify (every task):** `pnpm verify` must pass. Tasks list extra checks where needed.

---

## Phase 0 — Foundation

### T-000 · Repository scaffold

- Status: done
- Depends on: —
- Human review: no
- Built: pnpm workspace, strict TypeScript, Biome, Vitest with network blocked in tests, `packages/core`, `packages/scanner` (oxc-parser smoke test), `packages/cli` (`--version`), CI workflow, Claude Code setup.
- Done when: `pnpm install && pnpm verify` passes locally. ✔

### T-001 · GitHub repository and protections

- Status: done
- Depends on: T-000
- Human review: yes (you do this; Claude gives instructions)
- Build (follow the workbench setup checklist): confirm ADR-005 first. Create the repo (public per ADR-005), push `main`. Turn on: branch protection for `main` (require a PR, require the `verify` and `quality` checks, no force pushes), secret scanning with push protection, Dependabot alerts, CodeQL default setup, 2FA on your account. Install the CodeRabbit GitHub app on the repo. Replace `@YOUR_GITHUB_USERNAME` in `.github/CODEOWNERS`.
- Done when: a test PR shows `verify` and `quality` running and blocking merge until green, and CodeRabbit reviews it (comment `@coderabbitai review` while the repo has fewer than 10 stars). ✔ PR #1 (2026-11-22): the Windows `verify` jobs failed on CRLF checkouts and blocked merge until `.gitattributes` forced LF; all nine checks then passed, CodeRabbit included, and it was squash-merged.

### T-002 · Core types and JSON Schema

- Status: done
- Depends on: T-000
- Human review: no
- Build: Finalize `ScanReport`, `Finding`, `Target`, `Location`, `Diagnostic`, `Severity` in `packages/core` exactly as in `docs/ARCHITECTURE.md` §5. Export a JSON Schema for `ScanReport` (hand-written, in `packages/core/schema/scan-report.v1.json`). Add `validateReport(json)`.
- Done when:
  - [x] A valid example report passes validation; five deliberately broken ones fail with clear messages. (22 hand-written broken cases with exact messages, plus one generated violation per schema constraint.)
  - [x] Types and schema agree (a test builds a report through the types and validates it against the schema). (Also field sets, required vs optional fields and enums are compared both ways; the constraint inventory is a snapshot.)

### T-003 · Catalog format, loader and validator

- Status: done
- Depends on: T-002
- Human review: no
- Build: `loadCatalog(dir)` in `packages/core` reads `catalog/**/*.yaml`, validates each entry (required fields, `id` matches file path, `sourceUrl` is https and on an allowed official domain list, severity valid, fixture paths exist), returns typed entries. Validate `id` with the same grammar as the report's `ruleId` (ADR-011); share one pattern from core rather than copying it. Add one real entry: `next16/sync-request-apis` (verify its text against the Next.js 16 upgrade guide; paste the exact URL).
- Done when:
  - [x] Invalid entries (missing source, unknown severity, missing fixture) produce clear errors naming the file.
  - [x] A test fails if any entry in `catalog/` lacks a source or fixtures. The real-catalog test checks that sources are official and that fixture folders exist (ADR-014).

### T-004 · Fixture harness, snapshots and dependency rule

- Status: done
- Depends on: T-002
- Human review: no
- Build: Test helper `scanFixture(name, targets)` that runs the scan pipeline on `fixtures/repos/<name>` and returns a normalized report (replaces `scannedAt` with the fixed value `1970-01-01T00:00:00Z`, so the normalized report still passes `validateReport`; it is the only field that varies between runs; ADR-011). Golden snapshot helper. A test that fails if any package imports from a package to its left in the dependency direction (`docs/ARCHITECTURE.md` §3).
- Done when:
  - [x] An empty fixture repo produces a stable snapshot. `fixtures/expected/empty.json`; scanning twice gives identical JSON; an edited or missing golden file fails, and CI never writes one.
  - [x] Introducing a forbidden import (tried in a test) is caught: by package name, by a relative path into another package, through `import()` and through `require()`.
  - [x] Fixture and golden names resolving outside their respective folders are rejected, including traversal and symlinks.

### T-005a · .gitignore matcher

- Status: done (PR #9, `0a4fa24`)
- Depends on: T-004
- Human review: no
- Build: `packages/scanner/src/gitignore.ts`. It parses a `.gitignore` into rules once and matches repo-relative paths, with git's semantics for wildcards, classes, escapes, negation, directory-only, anchored and `**` rules, and nesting. It builds no regular expressions from rule text, and its work per path is capped by a step budget (past it: "too-costly", fail open). Lines over 1 KiB, POSIX classes, unclosed classes and trailing backslashes are dropped as problems (fail open). ADR-015.
- Done when:
  - [x] It agrees with real git on every case of a table generated once with `git check-ignore` (`fixtures/gitignore/cases.json`, generated by `fixtures/gitignore/generate.mjs`; git is never run by tests or the scanner).
  - [x] Hostile rules within the caps (2,000 rules of 1 KiB) get an answer or "too-costly" within a generous time bound per path, one test per shape from the T-005 review and the T-005a review (segment-heavy rules, 1,100-segment paths, 255-byte names). A heavy real-world `.gitignore` never reaches the budget.
  - [x] Empty, CRLF, BOM, over-long and malformed input is tested.

### T-005b · File discovery

- Status: done (PR #8, `43767f3`)
- Depends on: T-005a
- Human review: no
- Build: walk the repo:
  - apply `.gitignore` files with the T-005a matcher (nested too), within ADR-015's caps: 64 KiB per `.gitignore` and 2,000 rules in force. Over a cap, skip with a diagnostic naming the file and keep scanning (fail open);
  - always skip `node_modules`, `.git`, `.next`, `dist`, `build`, `coverage`;
  - skip files over 1 MB (record as skipped);
  - never follow any symlink, inside or outside the root: report it as skipped with a diagnostic (ADR-015);
  - return repo-relative paths with forward slashes on all OSes. A path that fails the report schema's `RepoPath` pattern (ADR-011; test it with `isRepoPath` from core, not by restating the rules) is skipped with a diagnostic that has no `file`.
  - This is PR #8, reworked from the original T-005 to use T-005a.
- Done when:
  - [ ] Fixture with nested `.gitignore`, a symlink pointing outside, a 2 MB file and a `node_modules` folder gives exactly the expected file list.
  - [ ] Test passes on Windows in CI (paths use `/`).
  - [ ] Each scanned file is read through a single handle: open it, `fstat` that handle, and read at most the size cap from it. Anything that isn't a regular file is skipped. Use no-follow where the platform supports it (`O_NOFOLLOW`); otherwise `lstat` plus `realpath` containment inside the scan root. Tests run in Linux and Windows CI. (Scanned repos are hostile; ARCHITECTURE §7.)
  - [x] Mutation score of `discover.ts` at least 80%. (89.0%.)

### T-005c · Scan-wide matching budget

- Status: done (PR #11, `d149e9f`)
- Depends on: T-005b
- Human review: no
- Build: foundational (Opus). On top of ADR-015's budget of 1,000,000 steps per path, cap the `.gitignore` matching work for the whole scan. Once it is spent, the rest of the scan applies no `.gitignore` rules (fail open), with one diagnostic. Sreeram, 2026-11-23.
- Done when:
  - [x] `.gitignore` matching for a whole scan takes under 10 s in the worst case, whatever the repository: tests run T-005a's hostile shapes across many paths.
  - [x] Running out of the scan budget keeps the rest of the files in the scan and reports exactly one diagnostic.
  - [x] A large real-world `.gitignore` (300 varied rules) never runs out of the scan budget on a 25,000-path repository (Sreeram, 2026-11-23).
  - [x] A `.gitignore` that can't be applied (over a cap, unreadable, or past the rules-in-force limit) makes its folder's subtree apply no inherited rules either, so a parent rule can't exclude a file the skipped file would have re-included (fail open; CodeRabbit on PR #10, folded in by Sreeram, 2026-11-24).

## Phase 1a — Thin end-to-end path (Sreeram, 2026-11-23)

After T-005b and T-005c: one runtime finding all the way to the terminal. Goal: by **Saturday, Nov 28**, `neukee scan` runs on a real public repository and prints a real finding. Each task is scoped to what the path needs; the remaining detectors (Phase 1), then JSON and SARIF (T-032), follow in their existing order. Same gates on every task.

Guardrails (Sreeram, 2026-11-23):

- T-014 and T-030 are built to their full interfaces in `docs/ARCHITECTURE.md`, implementing only what this path needs. Nothing a later task has to undo.
- Saturday is a target, not a deadline. If a gate fails, the date moves.
- Every finding on a real repository must be one its maintainer would agree with. Each false positive and false negative goes in `docs/VALIDATION.md`, with the repository and commit.
- The thin path's output is internal. Nothing is published until the launch scope is done.

### T-010 · Runtime sources: version files and package.json

- Status: done (PR #15, `f983a69`)
- Depends on: T-005b
- Human review: no
- Review: on Opus (Sreeram, 2026-11-24). The first detector sets the pattern later runtime sources copy; routine detectors after it use Sonnet.
- Build: Read `.nvmrc`, `.node-version`, `package.json` `engines.node` and `volta.node`. Normalize (`v22` → `22`, ranges kept as ranges, `lts/*` → unpinned).
- Done when:
  - [x] Fixtures cover each source and each odd format; every declared version comes back with its file and line.

### T-014 · Runtime findings

- Status: done (PR #17, `26b53eb`; wording follow-up PR #19)
- Depends on: T-010
- Human review: no
- Build: Node release data (not under `catalog/`, where every `*.yaml` is an entry, ADR-014; for example `packages/core/data/node-releases.yaml`) with each Node major's end-of-life date (source: the official Node.js release schedule). Findings: `runtime/below-target`, `runtime/sources-disagree`, `runtime/end-of-life`.
- Scope (thin path, 2026-11-23): works from T-010's sources. Dockerfile (T-011) and GitHub Actions (T-012) sources plug in later.
- Done when: a fixture where `.nvmrc` says 24 but `package.json` `engines.node` says 20 produces `sources-disagree` pointing at both lines.

### T-030 · Report assembly

- Status: done (PR #20, `2a04356`)
- Depends on: T-014
- Human review: no
- Build: run the detectors that exist, deduplicate, sort deterministically, compute stats, attach diagnostics. Scope (thin path, 2026-11-23): runtime findings first; framework-rule findings join when T-019 lands.
- Done when: scanning the same fixture twice gives byte-identical JSON (except `scannedAt`).

### T-031 · Terminal and markdown renderers

- Status: done (PR #21, `e4e09ea`)
- Depends on: T-030
- Human review: no
- Note: any text that came from the scanned repo (paths in diagnostics, version strings, package names) is untrusted. Neutralise control and bidi-override characters and escape markdown before rendering.
- Done when: snapshot tests for both formats on three fixture repos; markdown renders correctly on GitHub (paste into a test PR once).

### T-033 · CLI

- Status: done (PR #22 `29a0717`, the CLI; PR #23 `1a9cfe7`, Sreeram's decisions and the `targets[].source` schema change, ADR-022)
- Depends on: T-031
- Human review: no
- Build: `neukee scan` with the options in `docs/SPEC-SCANNER.md` §1 except the JSON and SARIF formats, which T-032 adds (thin path, 2026-11-23), exit codes, `--help` text, friendly errors. Remove the temporary `ignoreDependencies` for `packages/cli` from `knip.json`.
- Note: the report has no timing (ADR-011: only `scannedAt` varies). Timing can return later behind an opt-in flag (for example `--timing`, printed to stderr or as a separate field added under the compatibility policy). It is never part of the default output.
- Done when: e2e tests run the built CLI as a child process on fixtures and check output and exit codes.

### T-033b · Ship the catalog in @neukee/cli

- Status: done (PR #24, `175caec`). Manual check still open for Sreeram: `npx https://pkg.pr.new/neukee/neukee/@neukee/cli@24 scan <a repository>` (the URL from the bot's comment on #24, or the newest one for `main`); I couldn't run it, because executing or downloading from pkg.pr.new was denied in this session.
- Depends on: T-033
- Human review: no
- Why (Sreeram, 2026-11-27): `neukee scan` exits 3 when no `catalog/` folder sits beside `dist`, so a previewed or published `@neukee/cli` fails for everyone. Not waiting for T-053. The pkg.pr.new preview must work by Saturday, Nov 28.
- Build: `pnpm build` copies the catalog's `*.yaml` entries (not the README) into `packages/cli/catalog`, which is git-ignored and listed in the package's `files`. No workflow change: the pkg.pr.new workflow already runs `pnpm build` before it publishes `./packages/*` (ADR-019). A test packs the CLI with `pnpm pack` and checks the tarball holds `catalog/` and `dist/`.
- Done when: a test packs `@neukee/core`, `@neukee/scanner` and `@neukee/cli`, unpacks the tarballs into a temp `node_modules` (their dependencies resolve from the repository's install, so the test needs no network), runs `neukee scan` on a fixture, and gets the same exit code and findings as in the repository; it fails if the tarball lacks `catalog/`. Manual check, noted in PROGRESS: `npx https://pkg.pr.new/neukee/neukee/@neukee/cli@<sha> scan <a fixture or repo>` from a pull request's preview works.
- Note: T-053 keeps the release pipeline; this task covers only what the package contains.

### T-033c · Catalog wording: `engines.node` selects the runtime on deployment platforms

- Status: done (PR #25, `fe5894e`). Two catalog-text follow-ups from CodeRabbit are in REVIEW-QUEUE (name the `heroku/nodejs` buildpack; a range above the target keeps no old runtime), to land before v0.1.0 launches.
- Depends on: T-033b
- Human review: no
- Why (Sreeram, 2026-11-27): the 2026-11-26 wording rule ("`engines.node` may only be described as allowing or excluding versions", `catalog/README.md`) followed npm's docs, which are right about npm but incomplete. Hosting platforms read `engines.node` to choose the runtime. Sources, fetched and read on 2026-11-27 (also in `docs/research/engines-node-selects-runtime.md` on the `research/answer-key` branch, written by Claude in the chat): Vercel, https://vercel.com/docs/functions/runtimes/node-js/node-js-versions ("You can define the major Node.js version in the `engines#node` section of the `package.json` to override the one you have selected in the Project Settings"; its table maps `>=22.0.0` to "latest 26.x version"); Heroku, https://devcenter.heroku.com/articles/nodejs-support ("To specify the version of Node.js to use on Heroku, use the `engines` section of `package.json`"; without it "Node.js 26.x is used automatically"); DigitalOcean App Platform, https://docs.digitalocean.com/products/app-platform/languages-frameworks/nodejs/ ("App Platform uses Node.js 22.x by default if you do not specify a Node.js version in the `engines` section").
- Build: change the wording rule in `catalog/README.md` to: npm treats `engines.node` as advisory unless `engine-strict` is set, but on Vercel, Heroku and DigitalOcean App Platform it selects the Node.js version for builds and deployments, so entries may say so for those platforms, citing their docs. Update the messages and header comments of `below-target.yaml` and `sources-disagree.yaml` to match (a pin selects the runtime for tools that read it; a range selects it on those platforms and is otherwise advisory). New ADR (023) that supersedes the 2026-11-26 rule. Text only; no code, fixture or schema change beyond the goldens that embed the catalog prose.
- Not in this task (candidate post-launch rules, logged in REVIEW-QUEUE): a wide `engines.node` range with no upper bound on such a platform; `.nvmrc` present, `engines.node` absent and a platform detected.
- Done when: the catalog text agrees with the three sources; the ADR is recorded; Sonnet review.

### T-033d · Mutation run: the CLI test that calls `process.chdir`

- Status: done (PR #38, `146a95e`, 2026-12-06; CodeRabbit skipped: rate limit). The nightly mutation run still fails for a second reason: see T-038.
- Depends on: T-033
- Human review: no
- Why (session 2's finding, recorded 2026-11-29): the one test that calls `process.chdir` (`packages/cli/src/run.test.ts`, "scans the folder it is run in when no path is given") can't run in a worker thread, where Node doesn't allow `chdir`. Vitest runs it in a forked process, so `pnpm test` passes, but Stryker's vitest runner fails on it, which breaks the nightly mutation run and the incremental runs on pull requests.
- Build: test the no-path case without `chdir`: run the built CLI in a child process with `cwd` set to the fixture (the e2e file already builds it), and drop the `process.chdir` test from `run.test.ts`; or, if the child process shows the same behavior, keep a unit test of `run()` that doesn't need the working folder to change. Check with `pnpm mutation` on `packages/cli` (the full run is slow: one file is enough).
- Done when: `pnpm mutation` gets past its initial test run on the CLI package, and the no-path case is still tested (a test fails if `scan` stops defaulting to `.`).

## Phase 1 — Detectors

### T-005d · Dropped negations fail open

- Status: done (PR #30, `f61ddf8`). Residual items for a human are in REVIEW-QUEUE.
- Depends on: T-005c, T-033 (after the thin path; it must not delay T-010)
- Human review: no
- Build: foundational (Opus). A `.gitignore` line that `parseIgnoreFile` drops (a POSIX class, over 1 KiB, an unclosed `[`, a trailing backslash) might be a negation that re-includes files. Treat a `.gitignore` with a dropped `!` line like one that can't be applied: rules from parent folders stop applying in its folder and below (fail open), with a diagnostic that says so. Sreeram, 2026-11-24.
- Done when:
  - [ ] A regression test: a root `.gitignore` of `*.js`, and `src/.gitignore` holding `!*[[:digit:]].js` (dropped as a POSIX class). `src/1.js` is scanned; `dropped.js` at the root stays ignored.
  - [ ] A same-file regression test: a root `.gitignore` holding both `*.js` and `!*[[:digit:]].js`. The file's own rules stop too, so root `1.js` is scanned.
  - [ ] A dropped line that isn't a negation changes nothing beyond today's diagnostic.
  - [ ] ADR-015 records the rule.

### T-011 · Runtime sources: Dockerfiles

- Status: todo
- Depends on: T-010
- Human review: no
- Build: All `Dockerfile*` files; `FROM node:<tag>` incl. `--platform=…`, `AS stage`, digests (`node:22@sha256:…`), `ARG`-based tags (report as unresolved).
- Done when: its sources join T-014's findings: a fixture where `.nvmrc` says 24 but the Dockerfile says 20 produces `sources-disagree` pointing at both lines. Also: fixtures for multi-stage, platform flag, digest and ARG cases pass.

### T-012 · Runtime sources: GitHub Actions

- Status: todo
- Depends on: T-010
- Human review: no
- Build: `.github/workflows/*.yml`: `actions/setup-node` steps' `node-version` (incl. matrix references) and `node-version-file`.
- Done when: its sources join T-014's findings: a fixture where `.nvmrc` says 24 but a workflow's `node-version` says 20 produces `sources-disagree` pointing at both lines. Also: fixtures with a matrix `[20, 22]`, a literal and a version file pass.

### T-015 · Lockfile: package-lock.json

- Status: done (PR #29, `3446963`; design choices in ADR-025)
- Depends on: T-005b
- Human review: no
- Build: v2/v3 `packages` map → resolved versions, direct vs transitive, `hasInstallScript`. Add `fast-check` (ADR-007) and property-based tests: the parser never throws on arbitrary input.
- Done when: fixtures from real `npm install` output (small) parse exactly; a corrupt lockfile gives a diagnostic, not a crash; lockfile parsers accept CRLF input; a CRLF fixture lives under `fixtures/**/crlf/` (`.gitattributes` keeps those files byte-exact).

### T-015b · Discovery: known lockfiles up to 16 MiB

- Status: done (PR #33, `ce9e949`, 2026-12-06)
- Depends on: T-015
- Human review: no
- Build: foundational (Opus), hostile-input sizes (Sreeram, from session 2's T-015 notes, 2026-11-29). Discovery caps every file at 1 MiB (ARCHITECTURE §4), but real lockfiles are larger and T-015's parser accepts up to 16 MiB. Let the known lockfile names (`package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`) through up to 16 MiB, matching the parser's cap; every other file keeps 1 MiB. The name is matched on the file's own name, never on its path or content.
- Also (Sreeram, 2026-12-05): a `package.json` over the 1 MiB cap is skipped with a warning diagnostic instead of silently, because it hides `engines.node` and the dependency ranges. Other oversized files stay silent.
- Done when: a 2 MiB `package-lock.json` is read in full and a 2 MiB file whose name is not one of those three lockfile names is skipped (with a warning only for a `package.json`); a lockfile over 16 MiB is skipped with a diagnostic; a folder called `package-lock.json` or a symlink with that name behaves as before; ARCHITECTURE §4 and the limits in SPEC-SCANNER say so; an ADR line records the second cap.

### T-015c · Guard test: no bidi or zero-width characters in any source file

- Status: done (PR #31, `fb4214d`, 2026-12-05)
- Depends on: none
- Human review: no
- Build: a test that fails when any tracked text file (`git ls-files`: source, tests, YAML, JSON, Markdown, fixtures that aren't deliberately hostile) contains a bidirectional control (U+202A to U+202E, U+2066 to U+2069, U+200E, U+200F, U+061C), a zero-width or invisible character (U+200B to U+200D, U+2060, U+FEFF outside a file's first position, the other default-ignorable code points) or a lone surrogate: the "Trojan Source" attack (Sreeram, from session 2's notes, 2026-11-29). Session 2 found that Biome and the file tool turn `\u` escapes into literal invisible characters, so tests that need such characters build them from code points (as `render.test.ts` does).
- Done when: the test passes on the repository and fails on a temp file holding each class; a short list of deliberate exceptions (a fixture that must contain one) is explicit and each entry says why; the failure message names the file, line and code point.

### T-016 · Lockfile: pnpm-lock.yaml

- Status: done (PR #37, `aad4bf5`, 2026-12-12; ADR-029; two Minor CodeRabbit follow-ups are in REVIEW-QUEUE)
- Depends on: T-015
- Human review: no
- Build: lockfile versions 6, 7 (if present), 9; importers for workspaces.
- Done when: fixtures for v6 and v9 parse to the same normalized structure as the npm fixture of the same dependencies; time and memory for a 16 MiB `pnpm-lock.yaml` (aliases capped) are measured and noted in the ADR, or the reader's cap is lowered and discovery's cap for that name matches it (T-015b made discovery pass `pnpm-lock.yaml` up to 16 MiB before any pnpm parser exists).

### T-064 · Every finding says why, its source and the next step

- Status: done (PR #58, `b48976f`, 2026-12-21; Sonnet `PASS (reviewed ff93ce04a3acef438a301e3469e921932f4893b9)`; 22 tests, three hand mutations caught). The contract test lists every catalog entry in EVIDENCE or PENDING: the next rule must add its row.
- Depends on: T-003, T-033
- Human review: no
- Build: routine (Sonnet). The catalog loader requires `fix`. Every renderer (terminal, markdown, and SARIF's rule `help`) shows the message, the fix and the source for every finding.
- Done when: every positive fixture of every catalog entry gives findings with a message that names the observed value and is not just the title, a non-empty `fix`, a `sourceUrl` on an official host, and a location or a message that says why there is none.
- Tests: the loader rejects an entry without `fix` (fails before the change); one contract test runs over the whole catalog, so every later rule is held to it; render snapshots in every format.

### T-019 · Framework detection and rule matching

- Status: todo
- Depends on: T-016, T-003, T-064
- Human review: no
- Build: Detect installed `next`, `react`, `react-dom`, `prisma`, `@prisma/client`, `express` versions (lockfile first, `package.json` fallback marked as "range only"). Implement matching from `docs/SPEC-SCANNER.md` §2.5. Yarn lockfiles are post-launch (ADR-013). A repo with `yarn.lock` gets a diagnostic saying Yarn lockfiles aren't supported yet, and its versions come from `package.json` as "range only".
- **Done in T-020** (`nestsDeeperThan`, limit 100, on `t-020-native-addons`; it wires `readNpmLockfile` into `scan()`). Before wiring `readNpmLockfile` into `scan()`: add a linear nesting-depth check ahead of `JSON.parse`. A 16 MiB lockfile of nested brackets peaks near 1.25 GB in `JSON.parse` (session 2's measurement, confirmed by the T-015b Opus review); running out of heap kills the process instead of giving a Diagnostic. Real lockfiles are a few levels deep.
- **T-066 follows this task** (ADR-035): versions become per package and `detected.frameworks` becomes lists, so don't build anything T-066 would have to undo.
- Done when: a rule for Next 16 fires for a Next 15 project, not for a Next 16 project, and says "current version unknown" when undetectable.

### T-066 · Monorepo: framework versions and rules per package

- Status: todo (launch gate item 7; ADR-035)
- Depends on: T-019
- Human review: no
- Build: foundational (Opus), matching logic. Each package gets its own framework versions; source rules apply only to files under a package whose version crosses the rule; the middleware rule looks at each Next.js app's root, not only the repository's. `detected.frameworks` values become lists of the distinct versions, like `detected.node` (a core type and schema change, approved). Scanning a subfolder reads no lockfile above it (the security model doesn't change): the report says so and advises scanning the workspace root.
- Done when: in a pnpm workspace fixture with `apps/web` on Next 15, `apps/admin` on Next 16 and `packages/ui` with React only, a Next 16 rule fires for `apps/web` only, and the report lists every detected version.
- Tests: an npm workspaces fixture and a `file:` link fixture; per-package `.nvmrc` files give no cross-package disagreement; each package's `next lint` script is read; a subfolder scan says why versions come from `package.json`.

### T-020 · Native addons: install-time builds (minimal)

- Status: in progress (session 1): part 1 is PR #55 (Sonnet `PASS (reviewed 28e13d7)`, ADR-032); part 2, the `allowBuilds` signal, is next. pnpm's own documentation was read on 2026-12-17: https://pnpm.io/settings/build ("A map of package matchers to explicitly allow (`true`) or disallow (`false`) script execution."; the current page says it is read from `pnpm-workspace.yaml`) and https://pnpm.io/10.x/settings ("Added in: v10.26.0"; "This field replaces `onlyBuiltDependencies` and `ignoredBuiltDependencies`"). No page says a listed package has an install script, so the wording guard stands: the finding says "allowed to run install scripts", not "has one".
- Depends on: T-015, T-016
- Human review: no
- Build: from the lockfile's install-script flags (npm `hasInstallScript`; pnpm `requiresBuild`, which a version 6 file always records and a version 9 file records only when the file happens to flag it: its absence says nothing, ADR-029), flag each dependency that runs an install script, typically a native build. Such a package has to be rebuilt, and often updated, for a new Node major. No version table, no network lookups (ADR-013). One catalog entry with an official source explaining why native addons depend on the Node version, fetched and quoted, never from memory. The finding names the package and the lockfile line. It says the flag shows an install script, which may be a native build ("may be", not "usually": nodejs.org's addon page doesn't say how often an install script is an addon build; Sonnet's first review, 2026-12-07).
- Done when: a fixture lockfile with an install-script dependency produces the finding at the right line; a lockfile without one produces none; a lockfile in a format that records no such flag (`LockfileRead.noInstallScriptFlag`: every pnpm 9 and 10 lockfile, ADR-029) produces a diagnostic, not a guess. This is the headline finding of the outreach pitch.
- Second signal for pnpm (Sreeram, 2026-12-06, ADR-030): after the diagnostic, read pnpm's official documentation first (record the URL and the sentence), then use `onlyBuiltDependencies` (`pnpm.onlyBuiltDependencies` in `package.json`, and `pnpm-workspace.yaml`) as a second signal. The finding states which signal fired (lockfile flag, or `onlyBuiltDependencies`). The documentation is read before any code is written. **Checked 2026-12-11 (Sreeram approved `onlyBuiltDependencies`, verified first):** pnpm's own 10.x settings page (`https://pnpm.io/10.x/settings`, same text in `github.com/pnpm/pnpm.io`, `versioned_docs/version-10.x/settings.md`, titled "Settings (pnpm-workspace.yaml)") says `onlyBuiltDependencies` is "A list of package names that are allowed to execute" install scripts and "Only the packages listed in this array will be able to run those lifecycle scripts." It is an allowlist, so it doesn't show that a package has a script (the wording guard below stands). The same page says `allowBuilds` (added in v10.26.0) "replaces `onlyBuiltDependencies` and `ignoredBuiltDependencies`". **Not verified:** the `pnpm` field of `package.json` as a location: no readable official page documents it (the 10.x `package_json` page doesn't mention the setting, and the pages for 9.x are gone: the docs repo has no `version-9.x` folder and `pnpm.io/9.x` serves pnpm 12 text, which says pnpm "does not read settings from the `pnpm` field of `package.json`"). So the signal is read from `pnpm-workspace.yaml` only until a source for the older location is found; Sreeram decides whether to add `allowBuilds` (its replacement) and whether to drop `package.json`. **Open (2026-12-07):** pnpm's current docs say `onlyBuiltDependencies` was removed in pnpm 11 for `allowBuilds` in `pnpm-workspace.yaml`, and the 9.x and 10.x pages could not be fetched; **Settled (Sreeram, 2026-12-12; ADR-038): `allowBuilds` in `pnpm-workspace.yaml` is the second signal, and the `package.json` location is dropped.** Part 1 (the lockfile flag and the diagnostic) is built without it. **Wording guard (CodeRabbit, 2026-12-07):** `onlyBuiltDependencies` (or `allowBuilds`) says a package is _allowed_ to run install scripts, not that it has one. A finding from this signal alone needs its own tentative wording ("allowed to run install scripts by `onlyBuiltDependencies`; this doesn't show that it has one"), or independent script evidence, and never the lockfile-flag wording.

### T-021 · AST infrastructure

- Status: done (session 2, PR #34, `9c1e8e1`, 2026-12-06; the `oxc-parser` 0.160.0 bump went with it and closed Dependabot #28)
- Note: the done-when is met at `parseSource` level over `discoverFiles`, not through `scan()`. `scan()` does not parse source files until T-021b lands (ADR-027). The crash payloads are fixtures in `fixtures/repos/parser-crash/` (PR #35).
- Depends on: T-005b
- Human review: no
- Build: Bump `oxc-parser` to 0.160.0 first (this supersedes Dependabot #28, held for this task); parse each source file with `oxc-parser`; a small visitor helper; line/column from offsets (1-based, columns in UTF-16 code units; ADR-011); parse errors become diagnostics; parse files in parallel only if measurement shows it is needed.
- Done when: a file with a syntax error is reported and skipped; the rest of the fixture scans.

### T-021b · Parse source files in a killable process

- Status: done (PR #45, `9d34572`, 2026-12-17; ADR-028). Opus: `PASS (reviewed ff4b0d7)` and `PASS (reviewed 8a56187)`; Sonnet on the merges from main and the comment-only head.
- Depends on: T-021
- Notes: the design points from T-021's build are in ADR-027; the crash payloads to test against are in `fixtures/repos/parser-crash/` (PR #35, merged). The PR provides a toggle for parsing source files in `scan()`. It stays as a safety switch, on; there is no flip for v0.1.0 (Sreeram, 2026-12-11, ADR-034, which supersedes the ADR-026 fallback). Its ADR is ADR-028; its size waiver (about 337 lines for the isolation code) was pre-approved, and the PR now exceeds it (about 426 changed source lines: 418 added, 8 deleted, 388 of them under `packages/scanner/src`; session 2 recomputes it at the final head), so Sreeram confirms it at the current figure.
- Human review: no
- Build: foundational (Opus), hostile input. Sreeram named the task "killable-process parsing"; the scope here is Claude's reading and session 2's T-021 notes decide the details. A parse that runs away on a hostile source file must be stoppable: run the parse in a child process that the scanner kills after a time limit (a worker thread dies with the process on a stack overflow, ADR-027), and turn a killed or crashed parse into a Diagnostic that names the file and never echoes content. The scan goes on. Measure the cost of the process and batch files if it matters; record the choice in an ADR.
- Done when: a file that makes the parser exceed the limit is killed and reported, and the rest of the fixture scans; ordinary files parse with the same results as in T-021. It is a prerequisite of T-022 and T-023; both are back on the v0.1.0 path (ADR-034); the toggle stays as a safety switch.

### T-021c · A total time budget for parsing source files

- Status: todo (on the v0.1.0 path, ADR-034)
- Depends on: T-021b
- Human review: no
- Build: foundational (Opus), hostile input. T-021b limits each file and each batch, not the whole scan: 140,000 `<!--` lines (700 KB, under the file cap) take 1.9 s and are not stopped, and many such files add up (Sreeram, 2026-12-08: the next small task).
- Done when: a fixture of many slow files stops at the total budget with one diagnostic that says how many files weren't checked, without echoing content; ordinary repositories are unaffected; an ADR records the figure and how it was measured.

### T-022 · Next.js 16: synchronous request APIs

- Status: todo
- Depends on: T-021, T-021b, T-019, T-066
- Human review: no
- Build: detect `cookies()`, `headers()`, `draftMode()` from `next/headers` used without `await` or `use()`; `params`/`searchParams` props read without `await` in pages, layouts and route handlers.
- Done when: positive fixture (6 cases) and negative fixture (awaited, `use()`, aliased import, unrelated `cookies` function) all behave correctly.

### T-023 · Next.js 16: config and file rules

- Status: todo
- Depends on: T-022
- Human review: no
- Build: `next16/middleware-to-proxy`, `next16/webpack-config`, `next16/removed-config`, `next16/next-lint-script`, `next16/parallel-route-default`, `next16/segment-config-cache-components`. Each with a catalog entry, source URL and fixtures.
- Done when: all six have passing positive and negative fixtures.

### T-027 · Research: compare MergeWarden

- Status: moved to the strategy chat (Sreeram, 2026-11-23). Not a repo task.

## Phase 2 — Output and CLI

### T-032 · JSON and SARIF

- Status: in progress: PR #50 merged (`89c15db`, 2026-12-17; ADR-036); T-032 is done when T-032b merges
- Depends on: T-030, T-033 (adds `--format json` and `--format sarif` to the CLI)
- Human review: no
- Note: findings may have no `locations` (repo-wide). Check whether GitHub code scanning needs a location on every SARIF result; if it does, use a documented fallback (for example the manifest that declared the version). Set `run.columnKind: "utf16CodeUnits"` explicitly, to match the report's columns (ADR-011).
- Follow-up PR after #50 (session 2, ADR-036): required `skipped` field on `Diagnostic` and in the report schema; `executionSuccessful` is `false` whenever any file or check was skipped or not completed, whatever the level, and on any error-level diagnostic; warnings that skip nothing don't affect it; tests for both. A file a rule would read that is skipped without a diagnostic today (an oversized source file) gets one; unread files such as images stay counted only. Symbolic links leave `stats.filesSkipped` and get `skipped: false`, and the PR updates ADR-015's wording.
- Later, additive (ADR-035): SARIF `partialFingerprints` from T-065's fingerprint.
- Done when (T-032 is done only when both PRs have merged: #50 and the `skipped` follow-up, ADR-036): JSON output validates against the schema; SARIF validates against the SARIF 2.1.0 schema (vendored copy) and uploads cleanly in a test repo (manual check, note it in PROGRESS).

### T-032b · The `skipped` flag on diagnostics (part of T-032)

- Status: todo (session 2; ADR-036, ADR-038)
- Depends on: T-030, T-033 (and PR #50, merged `89c15db`)
- Human review: no
- Build: foundational (Opus), a parser PR. `Diagnostic` in `packages/core` and the report schema get a required boolean `skipped` (a core type and schema change, approved; `schemaVersion` stays 1 until the first npm release, ARCHITECTURE §5). Every diagnostic producer sets it: true when a file or a check was skipped or not completed, whatever the level; false for warnings that skip nothing. SARIF `executionSuccessful` is false when any diagnostic has `skipped: true` or is an error. A file a rule would read that is skipped without a diagnostic today (an oversized source file) gets one; files no rule reads (images) stay counted only. Symbolic links leave `stats.filesSkipped` and get `skipped: false`; the PR updates ADR-015's wording to match.
- Done when: a test per producer pins its `skipped` value; a warning with `skipped: true` makes `executionSuccessful` false and one with `skipped: false` leaves it true; the oversized source file gives its diagnostic; goldens regenerated with the reason said.

### T-067 · Exit codes and `--fail-on`, complete and pinned

- Status: todo (launch gate item 7; ADR-035)
- Depends on: T-032b (the `skipped` flag)
- Human review: no
- Build: routine (Sonnet). Add `--fail-on info`, and `--strict`, which exits 1 when the scan was incomplete. Without `--strict` the summary says "Scan incomplete: N problems may hide findings". Exit codes are listed in `--help` and the README.
- "Incomplete" means a diagnostic with `skipped` set, whatever its level, or an error-level diagnostic (ADR-036, the T-032 follow-up).
- Done when: a table test covers each severity × `--fail-on` level × format × `--output`.
- Tests: each class of usage error exits 2; a forced internal error exits 3; an incomplete scan exits 0 without `--strict` and 1 with it; a test checks that the README's exit-code table matches `--help`.

### T-068 · Targets: one supported list, and the default explained

- Status: todo (launch gate item 7; ADR-035)
- Depends on: T-033 (and PR #50, merged `89c15db`: the formats)
- Human review: no
- Build: routine (Sonnet). One exported list, `node@22`, `node@24`, `node@26`, `next@15`, `next@16` (`node@22` is new), used by the CLI, `--help`, the README table, the error message and the report. The output says what each target checks, derived from the catalog (for example "next@15: no rules yet", "node@22: version declarations only").
- Done when: every supported target runs end to end and appears in `Targets:`, and the default is marked.
- Tests: `--target next@15` on a project without Next.js says so; the help text and the README equal the list; the per-target line changes when a rule is added to a fixture catalog.

### T-069 · Quiet output when nothing is wrong

- Status: todo (launch gate item 7; ADR-035)
- Depends on: T-033 (and PR #50, merged `89c15db`: the formats)
- Human review: no
- Build: routine (Sonnet). A clean terminal scan prints at most three lines: no findings, the targets, and a short clause on what isn't checked, so that a clean report never reads as "all clear for Node 26" (ADR-021, shortened for this case only). Today's full text moves behind `--verbose`. A clean markdown report is one line.
- Done when: a clean scan is quiet in the terminal and markdown formats and exit codes are unchanged.
- Tests: a clean-scan snapshot (say why it changed); a scan with a warning diagnostic still prints it; `--verbose` equals today's text; no colour with `--output`.

### T-065 · Baseline: record known findings, fail only on new ones

- Status: todo (launch gate item 7; ADR-035)
- Depends on: T-033 (and PR #50, merged `89c15db`: the formats), T-064, T-069
- Human review: no
- Build: foundational (Opus): the baseline file is hostile input. `neukee baseline` writes `neukee-baseline.json` (a **format version field from day one**, sorted, LF); `neukee scan` applies it automatically or from `--baseline <file>`, and `--no-baseline` turns it off. A fingerprint is a SHA-256 of rule id, target, repo-relative file and the matched value or name, never the line number or file contents; the nth identical finding in a file counts separately. An entry may carry a `reason`. Hidden findings are counted (`stats.findingsSuppressed`, optional) and never affect the exit code; entries that no longer match are listed as removable.
- Done when: after recording a baseline, a new finding exits 1 while the known ones are hidden and counted; fixing a known one reports a stale entry; a bad baseline never hides a finding.
- Tests: a fingerprint survives line shifts and unrelated edits and changes when the file or rule differs; malformed, empty, huge (size cap), CRLF and unknown-version baselines each give one warning and apply nothing; absolute and traversal paths are ignored; output is byte-identical across runs and holds no file contents.

## Phase 3 — GitHub Action (launch scope, ADR-035)

### T-040 · GitHub Action: job summary, SARIF upload, `fail-on`

- Status: todo (launch gate item 7; moved from post-launch by ADR-035)
- Depends on: T-033 (and PR #50, merged `89c15db`: JSON and SARIF), T-065, T-067, T-068, T-069
- Human review: yes (permissions and supply chain; T-052 before launch)
- Build: foundational (Opus). `packages/action` with `action.yml`: a composite action that runs the bundled CLI (esbuild, committed under `dist/`), writes the markdown report to the job summary and uploads SARIF with GitHub's `upload-sarif` action pinned to a commit SHA. Inputs `targets`, `fail-on`, `path`, `sarif`, `baseline`, `comment`. Permissions: `contents: read`; `security-events: write` only when `sarif: true`. No `pull_request_target` guidance. `validateReport` reads `schema/scan-report.v1.json` relative to its module, so if the bundle calls it, ship `schema/` next to the bundle and test that path.
- Done when: on a test repository the job summary appears, SARIF shows in code scanning and the job fails only per `fail-on`. Before the first tag it runs with `uses: ./`.
- Tests: a bundle test; a guard test that no scanner, CLI or core file calls the network; a manual run noted in PROGRESS.

### T-040b · Pull-request summary comment

- Status: todo (launch gate item 7; ADR-035)
- Depends on: T-040
- Human review: yes (permissions; T-052 before launch)
- Build: foundational (Opus). The comment step is the only code in the project that calls the network (the GitHub API with the job's own token), it lives only in the Action, and `pull-requests: write` is needed only when `comment: true`. One sticky comment per pull request, found by a hidden marker and updated in place; capped under 65,536 characters with "N more" pointing to the job summary; skipped with a notice, never a failure, on fork pull requests or when the token can't write; a clean scan posts nothing but updates an existing Neukee comment to "No findings".
- Done when: on a test repository a pull request gets one comment and a second push updates it.
- Tests (with an injected `fetch`, the network stays blocked): create and update; truncation; fork skip; a 403 gives a notice; hostile text stays neutralised; a 1,000-finding report fits.

## Phase 4 — Validation and launch

### T-050 · Validation on 10 public repos

- Status: todo
- Depends on: T-033, T-020, T-022, T-023 (it measures recall against the rules they build)
- Human review: yes (every finding is checked by hand)
- Build: choose 10 public Next.js/Node repos of different sizes and package managers (criteria and list in `docs/VALIDATION.md`); run `/validate-repo` on each; mark every finding `confirmed`, `false-positive` or `unsure`.
- Done when: precision and recall are computed against the verified answer key (`docs/validation/answer-key.md`; recall is the share of the key's breaking changes the scanner reports) and recorded against target 1. The result is published in `docs/validation/` with every false positive and every miss listed. Every report from the run is checked for absolute paths, the home directory and file contents (launch gate item 5), and no run crashes or hangs (gate item 3). The set holds at least two monorepos, and every output format (terminal, markdown, JSON, SARIF) is checked for absolute paths and file contents (ADR-035). **AI head-to-head (ADR-038):** for each repository, an AI reviewer (Claude, given the repository at the same commit and the target versions, but not the scanner's output) lists what blocks the upgrade; the two lists are compared with each other and with the answer key (agreed, scanner only, AI only), and the comparison is published next to the precision and recall figures. The recall threshold is proposed from this data and decided by Sreeram in an ADR (ADR-034); none is set before.

### T-051 · Fix what validation found

- Status: todo
- Depends on: T-050
- Human review: no
- Done when: every false positive has a fix and a regression fixture; precision re-measured.

### T-052 · Security review

- Status: todo
- Depends on: T-040b
- Human review: yes (a qualified person, not Claude alone)
- Note: **before launch** (Sreeram, 2026-12-12, ADR-035; it was post-launch under ADR-013): the Action holds write permissions and has the project's only network call, so a person reviews it before v0.1.0.
- Build: checklist in `docs/SECURITY-REVIEW.md` (network, file writes, path traversal, symlinks, YAML and regex denial of service, dependency list, Action permissions, release signing, OpenSSF Scorecard results); external reviewer signs off. Actions are already SHA-pinned (ADR-007); confirm Dependabot keeps them current.
- Done when: all items checked and the reviewer's notes are resolved.

### T-053 · Name, packages and release pipeline

- Status: todo
- Depends on: T-033
- Human review: yes (you own the npm and GitHub accounts)
- Build: trademark search for Neukee (USPTO, EUIPO, India; ADR-008), Changesets, and a release workflow that publishes through **npm trusted publishing (OIDC)** from GitHub Actions, which adds provenance automatically. No npm token is ever stored in GitHub (ADR-009). Action version tags.
- Done when: a dry-run release produces correct packages; nothing is published yet.
- Note: the catalog ships in `@neukee/cli` from T-033b.

### T-054 · Documentation

- Status: todo
- Depends on: T-033, T-040b, T-065, T-067, T-068
- Human review: no
- Build: README quickstart, with the baseline, the exit codes, the targets and a workflow that uses `uses: neukee/neukee@v0` (ADR-035, which replaces ADR-013's copy-paste workflow), with each write permission only on the job that needs it.
- Done when: README quickstart works from a clean machine in 60 seconds; the Action workflow runs once in a test repo and the findings appear in code scanning (manual check, noted in PROGRESS); every rule has a docs page generated from its catalog entry.

### T-061 · Coverage step in CI, and the timing tests that pass under it

- Status: todo (launch gate, target 7; ADR-034)
- Depends on: T-033
- Human review: no
- Build: a CI step that runs `vitest --coverage` with a threshold of 85% lines on `packages/core` and `packages/scanner` (SPEC-SCANNER target 7), and fails below it. First, the six hostile-rule timing tests in `packages/scanner/src/gitignore.test.ts` that fail under `--coverage` (11 to 13 s against a 10 s bound, one at 5 s; REVIEW-QUEUE, 2026-12-11) are fixed so they pass with coverage on: bound the work in steps rather than seconds, or scale the bound when instrumented. They are never skipped, weakened or deleted (CLAUDE.md). Same family as T-038's Stryker finding; solving it once may serve both.
- Done when: `pnpm exec vitest run --coverage` passes locally with the same tests; the CI step fails on a deliberately uncovered change and passes on `main`; the measured percentage is recorded in PROGRESS against target 7.

### T-062 · Dependency-count check in CI

- Status: todo (launch gate, target 9; ADR-034)
- Depends on: T-033
- Human review: no
- Build: a CI step that counts the runtime packages a `@neukee/cli` install pulls in (`pnpm list --prod --depth Infinity`, deduplicated, without the workspace packages themselves) and fails at 40 or more (SPEC-SCANNER target 9). About 25 on 2026-12-11, counting the workspace packages.
- Done when: the step passes on `main`, fails when a test branch adds enough dependencies, and PROGRESS records the count.

### T-063 · Clean-install check on Node 22, 24 and 26

- Status: todo (launch gate item 6; ADR-034; the CI change, including a Node 26 leg, is approved)
- Depends on: T-033, T-033b
- Human review: no
- Build: a CI job that packs the packages, installs the CLI into an empty folder outside the workspace and runs it with `npx` on Node 22, 24 and 26 (on Linux and Windows, as the other legs do): `--version`, then a scan of a small fixture that must exit as documented and produce valid JSON. The install step may reach the registry in CI; the product code still never does (T-036 covers the scan). Actions stay pinned to commit SHAs (ADR-007).
- Done when: the job passes on all legs from a clean checkout, and fails when a file the CLI needs at run time (for example the catalog, T-033b) is left out of the package.

### T-055 · Launch

- Status: todo
- Depends on: every launch task above it and in Phase 5 (T-005e, T-035, T-036): the launch gate of ADR-034 and ADR-035. By number: T-011, T-012, T-019, T-020, T-021c, T-022, T-023, T-032 (with T-032b), T-040, T-040b, T-050, T-051, T-052, T-053, T-054, T-061 to T-069 (T-064 and T-066 included)
- Human review: yes (you press publish)
- Build: trusted publishing can't do a package's first publish. Sreeram publishes v0.1.0 of each package once from his laptop with 2FA, then sets each package's trusted publisher (repo `neukee/neukee`, the release workflow) on npmjs.com and turns on "require 2FA and disallow tokens". Every later release goes through GitHub Actions.
- Done when: the launch gate of ADR-034 and ADR-035 is met and its status table in `docs/PROGRESS.md` shows it; v0.1.0 on npm with provenance, trusted publishing configured for every package, README live with the Action workflow, launch post drafted (Show HN, LinkedIn, blog).

## Phase 5 — Post-launch (first 2 weeks)

Deferred from launch by ADR-013 (Option A, 2026-11-22; ADR-035 moved T-040 back into launch scope). The order is Sreeram's. T-013, T-035 and T-036 moved here on 2026-11-23 (ADR-017). T-026 and T-038 were deferred too and come last. Nothing here blocks T-055 except T-005e, T-035 and T-036, which the launch gate needs (ADR-034).

### T-005e · Windows: the opened-file check can return a file outside the root

- Status: todo, **on the v0.1.0 path** (Sreeram, 2026-12-11, ADR-034; it was post-launch under ADR-026). At minimum, refuse an out-of-root path with a diagnostic
- Depends on: T-005b
- Human review: yes (security)
- Build: foundational (Opus), security. `discovery-race.test.ts > does not return a file opened through an external directory symlink` failed on `verify (windows-latest, Node 24)` in three CI runs on 2026-12-04 (image `windows-2025-vs2026` 20261129.326.1, Node v24.22.3): `discoverFiles` returned the content of a file outside the root (`expected true to be false`). It passed on a rerun on another runner, on every Node 22 run, and on 2026-12-01 (image 20261123.321.1). Hypothesis, not confirmed: `readFileOnce` trusts `dev` and `ino` equality between the opened handle and `statSync(path)`, and on Windows two different files can compare equal; the race test reverts its swap before `realpathSync` runs. First step: a diagnostic run on a branch that prints `dev`, `ino`, size, `mtimeMs` and `birthtimeMs` of the inside and outside files on the Windows runner. Then make the check stronger than inode equality (more fields on Windows, or another way to know which file the handle is), keeping every existing race test.
- Done when: the cause is recorded in an ADR-015 bullet; a new test fails on the old check; the race test passes repeatedly (a loop of at least 50 runs) on `windows-latest` with Node 24 in CI.

### T-017 · Lockfile: yarn.lock v1

- Status: todo
- Depends on: T-015
- Human review: no
- Build: small hand-written parser (no new dependency unless justified in DECISIONS.md).
- Done when: fixture with multiple ranges resolving to one version parses correctly.

### T-024 · Research: Node.js 26 removals

- Status: todo
- Depends on: —
- Human review: yes (a person checks the list against the release notes)
- Build: Read the official Node.js 26 release notes and migration guidance; write `docs/research/node26.md` listing each removed or runtime-deprecated API, its source link, and whether it can be detected statically.
- Done when: every row has a link to the official source; no row is from memory.

### T-025 · Node.js rules

- Status: todo
- Depends on: T-021, T-024
- Human review: no
- Note: besides the Node 26 rules, this task also carries `node24/url-parse`, `node24/child-process-shell-args`, `node24/openssl-security-level` and `node-any/md4-hash`. All of them are post-launch with it (ADR-013, Option A).
- Build: `node24/url-parse`, `node24/child-process-shell-args`, `node24/openssl-security-level` (info), `node-any/md4-hash`, plus the statically detectable rules from T-024.
- Done when: each rule has fixtures and a sourced catalog entry.

### T-018 · Lockfile: Yarn Berry

- Status: todo
- Depends on: T-017
- Human review: no
- Done when: Berry fixture parses; `__metadata` handled; PnP noted as unsupported in the report.

### T-037 · Corpus job (nightly)

- Status: todo
- Depends on: T-033
- Note (2026-12-06): cloned public repositories won't contain a deliberately hostile file. The parser crash payloads are in `fixtures/repos/parser-crash/` (ADR-027); once T-021b lands, the job should also scan that fixture and expect diagnostics, never a crash.
- Human review: no
- Build: `corpus/repos.yaml` lists 100+ public Node.js and Next.js repos, each pinned to a commit SHA (mixed sizes and package managers). A script clones them shallowly in CI only (never in tests), runs the CLI, and compares the JSON output with stored expectations. The nightly workflow fails on any crash, timeout (over 60 s), or unexpected output change.
- Done when: the job runs green nightly; a deliberately broken detector in a branch makes it fail.

### T-034 · Fleet mode

- Status: todo
- Depends on: T-033
- Human review: no
- Note: fleet JSON wraps each report as `{ repo, report }`; each report keeps `root: "."` and stays valid on its own (ADR-011).
- Done when: three fixture repos produce one combined markdown report with a summary table.

### T-006 · Change-signature schema

- Status: todo
- Depends on: T-002
- Human review: yes (Sreeram confirms nothing identifying can leak)
- Build: `ChangeSignature` type and JSON Schema in `packages/core` per ADR-006: package name, from and to versions, change category, verdict, catalog entry id (if any), and a SHA-256 hash of the normalized change shape. No code, paths, test names, hostnames or values. Nothing uses it yet; it exists so the format never needs a breaking change.
- Done when:
  - [ ] Schema and type agree (test).
  - [ ] A test feeds a change containing a path, a hostname and a secret-looking value and proves none of them appear in the signature.

### T-013 · Runtime sources: deployment config

- Status: todo
- Depends on: T-010
- Human review: no
- Build: `netlify.toml` `NODE_VERSION`; `serverless.yml` `provider.runtime` and per-function `runtime`; AWS SAM `template.yaml` `Runtime: nodejsXX.x`; `vercel.json` (document that Vercel's Node version is usually a project setting, so report "not declared in repo").
- Done when: one fixture per source passes.

### T-035 · Performance benchmark

- Status: todo (needed by the launch gate, target 4: ADR-034)
- Depends on: T-033
- Human review: no
- Build: a generated 100,000-line fixture (script, not committed output); measure time and peak memory.
- Done when: the result is recorded in PROGRESS against target 4; if it misses, open a decision.

### T-036 · Network-free end-to-end check in CI

- Status: todo (needed by the launch gate, target 5: ADR-034)
- Depends on: T-033
- Human review: no
- Build: a CI job that runs the CLI e2e tests with networking disabled (e.g. `unshare -n` on Linux).
- Done when: the job passes, and a deliberately added `fetch` in a branch makes it fail.

### T-026 · Next.js 15: fetch caching default (info)

- Status: todo
- Depends on: T-022
- Human review: no
- Done when: a server-side `fetch` without explicit cache options in a Next 14 project produces an info finding for target `next@15`.

### T-038 · Mutation score target

- Status: todo
- Depends on: T-033
- Human review: no
- Build: raise the Stryker `break` threshold to 80% for `packages/core` and `packages/scanner` by strengthening tests (never by excluding files without an ADR).
- Why this is not just a threshold (found 2026-12-06): the nightly mutation job has failed 13 of its last 14 runs, always in Stryker's initial test run. The first cause was T-033d (done). The second, reproduced locally with `pnpm exec stryker run --dryRunOnly`: once Stryker instruments `packages/scanner/src/gitignore.ts`, the hostile-rule matching tests run far slower and time out ("2,000 rules of many question marks", 5 s default, locally; the 60 s `reports once when the scan's matching budget runs out` test in `discovery.test.ts`, on CI). Stryker's own log recommends `ignoreStatic: true`, which would likely cut the run time sharply (a first full run is guessed at 25 to 60 minutes). Fix first, by tests and not by excluding the file: a per-test timeout that scales when Stryker runs them, or the same bounds measured in steps rather than seconds. A third (found by T-021b's Opus review, on a copy): Stryker's default type-check removal puts `// @ts-nocheck` at the top of fixture source files, which shifts line numbers (it fails `ast.test.ts` lines 485 and 491 on `main`); `disableTypeChecks: "packages/**/*.{js,ts}"` fixed it there (462 tests in 12 s, the mutation run in 1 min 6 s). Later causes may follow.
- Done when: the nightly mutation job passes at 80%.

### T-060 · Post-launch architecture review (3 passes)

- Status: not started (after launch; not counted in the launch total)
- Depends on: T-055
- Human review: yes (Sreeram decides each item that changes core types, the schema, CI, permissions, dependencies, public CLI behavior, release scope or architecture)
- Build: run the prompt in `docs/research/architecture-review-prompt.md`, in three passes. Cap each pass at the top 15 items; list the rest as one-line "later" entries. The output is a plan, not code: no implementation, no branches and no edits to other documents during a pass.
- Done when: three plans exist, each ranked by the prompt's priority model, with exact acceptance criteria and compatibility constraints per item, and Sreeram has decided the items that need him.

## Phase 6 — Benchmark (by launch + 19 weeks)

### T-056 · UpgradeBench

- Status: todo
- Depends on: T-033 (collection can start earlier)
- Human review: yes (each regression is checked against its GitHub issue)
- Build: `bench/` with 50 real upgrade regressions from public GitHub issues (Node.js and Next.js majors, pg, Prisma, undici, ioredis): the repo and commit, the upgrade, the issue link, and a reproduction test. A runner reports catch rates for: tests alone, the scanner, record/replay tools where runnable, and the engine once it exists.
- Done when: 50 cases reproduce; results table published in `bench/README.md` (target: public by launch + 19 weeks).

## Phase 7 — Post-launch expansion (ADR-031; not launch scope)

Not counted in the launch total. Dates are targets and launch has none (ADR-034). Each framework or language ships as a rule pack, and is announced only after a validation run on real repositories (the T-050 method). Everything here is `todo`, and none of it starts before T-055.

### P-000 · Make the schemas and the scanner ready for a second ecosystem

- Status: todo (target: January 2027)
- Depends on: T-055
- Human review: yes (a report schema change)
- Build: the items in ADR-031 "What in the code is tied to Node and Next today": an open `tool` (or a catalog of tools) in the report schema, the catalog and the CLI targets instead of the closed union; a `runtimes` map next to `detected.node`; `introducedIn` and `LockedPackage.version` for versions that aren't semver; `OFFICIAL_HOSTS` per pack. Follows the `schemaVersion` compatibility policy.
- Done when: a second tool is added by a catalog pack and one line of configuration, with no change to the schema, and `pnpm check:all` passes.

### P-001 · MCP server

- Status: todo (target: January 2027)
- Depends on: T-055
- Human review: yes
- Build: an MCP server that lets an agent run the scanner on a repository and read the report. Read-only, local, no network.
- Done when: an agent session can ask "what breaks if I move this repository to Node 24?" and get the report's findings.

### P-002 · Anti-cheat check for agent changes

- Status: todo (target: January 2027)
- Depends on: T-055
- Human review: yes
- Build: flag a change that adds `@ts-ignore` or `eslint-disable`, widens a type to `any`, skips or deletes tests, or downgrades a dependency, which an agent can do to get a green build.
- Done when: fixtures for each of the four behaviors produce the finding, and the clean versions produce none.

### P-003 · Rule packs: React 19, Vite, Express 5, Prisma

- Status: todo (target: January to February 2027)
- Depends on: P-000
- Human review: yes (each catalog entry has an official source, read first)
- Build: one pack per tool, a validation run on real repositories before each is announced.
- Done when: per pack, the validation run's answer key is met and published.

### P-004 · Bun, Yarn, Nuxt and Remix

- Status: todo (target: February to March 2027)
- Depends on: P-000; T-017 and T-018 for the Yarn lockfiles
- Human review: yes
- Build: lockfile and package-manager support for Bun and Yarn; rule packs for Nuxt and Remix.
- Done when: as P-003.

### P-005 · Node 27 on its release day

- Status: todo (target: April 22, 2027)
- Depends on: T-055
- Human review: yes
- Build: the Node 27 release schedule entry and the catalog entries for what it removes, from nodejs.org's release notes, ready before the release and published the day it ships.
- Done when: `--target node@27` works on the release day.

### P-006 · Python

- Status: todo (target: Q2 2027)
- Depends on: P-000
- Human review: yes
- Build: uv and pip lockfiles, Python version drift (`.python-version`, `pyproject.toml`), Django and FastAPI packs; needs a source parser and its own ADR, with the killable-process rule of ADR-027.
- Done when: a validation run on real Python repositories meets its answer key.

### P-007 · Go, Java and Rust

- Status: todo (later; no date)
- Depends on: P-006
- Human review: yes
- Build: as P-006, one language at a time.
- Done when: per language, as P-006.

## Phase E — Engine (after launch; detailed later)

- **E-001 Competitive spike (first):** in a small demo app, upgrade `pg` or `ioredis` by one major version and change behavior the tests don't assert. Run Tusk Drift's demo replay, Keploy and the Neukee approach (real database containers, no mock of the upgraded library). Record which tools catch the change. Due by launch + 2 weeks.
- E-002 Recorder spike · E-003 Noise spike · E-004 Replay spike — see `docs/SPEC-ENGINE.md` §3. All: human review yes.
