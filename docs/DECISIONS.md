# Decisions

One entry per decision that changes architecture, dependencies, schemas, targets or scope. Newest first. Format: context → decision → consequences. Claude adds an entry whenever a task makes such a change, and never deletes old ones (superseded entries are marked as such).

---

## ADR-041 · CodeRabbit is opt-in and gates nothing (2026-12-21, Sreeram)

- **Context:** waiting on CodeRabbit cost days on #45 and again on #57, where an automatic review left a docs PR in "changes requested" and our own rule (CodeRabbit must have reviewed the head) held it until the review was dismissed. Sreeram (2026-12-21): "we can not wait and waste time so much on CodeRabbit, how about we use CodeRabbit only when it is absolutely necessary and improves the product without affecting its quality for using it less."
- **Decision:** CodeRabbit is a second opinion, requested only when it is worth its cost: parser code and new file readers, security-sensitive changes (Action permissions, CI and workflows, the child process), or a large diff. Not for docs, comments, test-only changes or ordinary dependency bumps (a bump of a parser dependency such as `oxc-parser` counts as parser code); "a large diff" means over about 300 changed source lines, or several packages. It is never waited for and gates no merge. The quality gates are unchanged and carry the weight: green CI, the reviewer agent's PASS on the head (Opus for parser code, hostile-input readers and matching logic), the four-line check, the evidence and mutation notes of ADR-039.
- **Configuration (a review-tool setting, approved by the same message):** `.coderabbit.yaml` sets `reviews.auto_approvals.enabled: false` (the current name of the deprecated `request_changes_workflow`: its reviews stop sitting in "changes requested" until its comments are resolved) and `auto_review.enabled: false` (it runs only when asked). A stale "changes requested" review left by the old setting is dismissed once its findings are fixed or logged, with the reason in the dismissal.
- **Supersedes:** ADR-038's "request on every PR, never wait more than 1 hour" (requesting is now the exception, not the rule). **Approval:** the `CLAUDE.md` and `.claude/` edits here follow Sreeram's messages of 2026-12-21 (the one above, and "run the session with all permissions granted").
- **Consequences:** `CLAUDE.md` "Merging" and step 8, and the `/next` skill's steps 10.3 and 10.4, say so; README, ARCHITECTURE, BRIEF and WORKFLOW no longer claim that CodeRabbit reviews every PR; fewer reviews also means fewer tokens spent and less review noise on small PRs. The reviewer agent is now the only review on every PR, so its findings are not optional.

## ADR-039 · Speed without mistakes: sixteen rules for two sessions building in parallel (2026-12-20, Sreeram)

- **Context:** with two AI sessions building in parallel at full speed (ADR-038), the danger is not slowness but mistakes that compound silently. Sreeram's CTO directive of 2026-12-20 names the known failure modes of fast AI-built code and a rule against each. It applies on top of ADR-038 and was sent as "ADR-037"; that number was taken, so it is ADR-039.
- **Decision:** the sixteen rules are mandatory and live in `CLAUDE.md`, "Speed without mistakes": `main` always green (revert first); the tool must work, not just the tests (session 1 runs a fresh-build end-to-end check after every merge, on the fixture corpus and an answer-key repository, diffed against the last known-good output; an unexplained change blocks the next merge); tests seen failing first, asserting behavior, with a noted hand mutation; no invented facts (official source fetched this session, URL and exact sentence quoted, checked by the reviewer); claims need proof (command and output); no collisions between sessions (claim a task, merge `main` twice a day); small PRs under about 300 source lines; an end-to-end test for every detector, reader or renderer; hostile-input cases for every new reader or rule; leak tests for every new output path; no silent flakes (fix the same day or log with a tracking task); no scope creep; no hidden dependencies or performance regressions (the 100,000-line benchmark, under 60 s and 1 GB, run after parser or detector merges, blocks the next merge on a regression over 20%); context never lost (commit, push, write the next step); determinism and safety rules absolute; honest status.
- **Consequences:** session 1 owns two new pieces of tooling, claimed in PROGRESS: the end-to-end check script with its known-good outputs (rule 2) and the benchmark run (rule 13, T-035). The intermittent Windows failure of T-005e is the known flake that rule 11 applies to: it is logged and has a tracking task (T-005e, session 2); CI re-runs of that one job are noted in the PR, never silent.

## ADR-038 · Full-speed build order: two sessions, standing approvals (2026-12-20, Sreeram)

- **Context:** Sreeram wants a completely built, working v0.1.0 as fast as possible, with the full launch scope in `docs/TASKS.md` (all 51 launch tasks, the ADR-034 quality gate, including T-064 to T-069, T-040, T-040b, the preparation for T-052, T-050 and T-051) and no cuts to scope or quality. His message of 2026-12-20 is his explicit approval of everything below. (It was sent as "ADR-037"; that number was already taken by the CodeRabbit decision, so this is ADR-038.)
- **Decision, work split** (adjust only where `Depends on` forces it, and log the change in PROGRESS; when a queue is empty, take the next unclaimed task from the other list and say so):
  - **Session 1:** the merge queue and all shared docs; T-020, T-019, T-011, T-012; T-064, T-067, T-068, T-069; T-065 (baseline); T-040 and T-040b (the Action and its pull-request comment); the gate checks (T-061 coverage step, T-062 dependency count, T-063 Node 22, 24 and 26 clean `npx` install, with the Node 26 CI leg), T-035, T-036; then T-050 and T-051, including a head-to-head comparison against an AI reviewer.
  - **Session 2:** T-021c, T-022, T-023, T-066, T-005e, T-032b (the `skipped` follow-up) and fixes in the parser area.
  - **Until PR #40 (the `/next` skill) merges, this split overrides `/next`'s own selection:** each session takes tasks from its own list, whatever `/next` would pick first (it would pick T-011 for both).
  - **Forced by dependencies:** T-022, T-023 and T-066 wait for T-019 (session 1), which waits for T-064, so those two go first; session 2 starts with T-021c, T-005e and T-032b.
- **Standing approvals** (no need to ask): two tasks building at once, in separate worktrees; merging any PR once CI is green, the reviewer's PASS is quoted on the head SHA (Opus for parser code, hostile-input readers and matching logic, Sonnet for everything else) and the PR opens with the four-line check; CodeRabbit requested on every PR but never waited for more than 1 hour, real findings fixed in a follow-up PR if they arrive after the merge, a third round of minor findings logged and merged; core type and schema changes, CLI behavior, CI and workflow changes, Action permissions at least privilege, dev and runtime dependencies (an ADR entry first, an exact pin), snapshot updates (with the reason), and the `CLAUDE.md` and `.claude/` edits that reflect this order. Every decision goes in DECISIONS or PROGRESS with one line of reasoning.
- **Still ask first, and only these:** publishing to npm or creating a release; force-pushing or rewriting `main`; deleting data, branches with unmerged work or repositories; repository visibility or organization settings; anything involving secrets or tokens (the job's own `GITHUB_TOKEN` in T-040b is approved), and `CLAUDE.md` or `.claude/` edits beyond those this ADR approves.
- **Unchanged:** tests first; never weaken, skip or delete a test; no network in product code (one approved exception, ADR-035); never run scanned code; official sources only for catalog entries; deterministic output; detectors never throw.
- **Reporting:** once a day: what merged, what is in progress, the task count out of 51, and the real `neukee scan` output on an answer-key repository, so progress is measured by the tool working. No idling: if blocked on one task, start another; commit every green step; at the usage limit, commit, `/wrap`, resume from "Resume here".
- **Superseded in part by ADR-041 (2026-12-21):** CodeRabbit is requested only when it is worth it, not on every PR.
- **Supersedes:** ADR-037's reading that no merge waits for CodeRabbit (it is requested on every PR and waited for up to 1 hour), ADR-030's exception and ADR-034's parser-PR gate (parser code gets the Opus reviewer instead), ADR-033's up-to-three-PRs waiver and the one-builder rule in `CLAUDE.md` (two builders until v0.1.0 ships), and the earlier "stop and ask" list in `CLAUDE.md`, which now holds only the five items above.
- **Settled by it:** T-020's second signal is `allowBuilds` in `pnpm-workspace.yaml` (Sreeram, 2026-12-12), and the `package.json` location is dropped.
- **Consequences:** `CLAUDE.md` "Merging" and "Rules" and `docs/BRIEF.md` §8 are rewritten to match (this PR); PR #40 (the `/next` skill) and the `/wrap` and `/status` skills follow in `.claude/` edits that this ADR approves; T-032b becomes its own task entry, so T-067 alone waits for the `skipped` flag; T-050's done-when gains the AI head-to-head comparison.

## ADR-037 · CodeRabbit is advisory, and the first check is the MVP on real repositories (2026-12-17, Sreeram)

- **Context:** waiting for CodeRabbit's hourly allowance held up #45 for days, and the tool's cost in time and credits grew. Sreeram (2026-12-17): "if catching up with CodeRabbit is taking a lot of credits, time and costing the tool money and work, then use CodeRabbit whenever it is needed, I need to check if the MVP actually works on real repositories."
- **Decision (Claude's reading of the quote above, for Sreeram to confirm or correct):** no merge waits for CodeRabbit, parser PRs included. This replaces ADR-034's gate for parser PRs and makes ADR-030's exception moot. What gates a merge: green CI, the reviewer's PASS for the head (Opus for hostile-input code, Sonnet otherwise), the four-line check, and resolved review threads. CodeRabbit is requested when it is useful and its allowance is free; its findings are read and real ones are fixed, but its review is not waited for. Superseded by ADR-038 (2026-12-20): CodeRabbit is requested on every PR and waited for at most 1 hour.
- **First check:** an integration build (#45, #50 and T-020 part 1) was run on six, then all 17, repositories of the validation answer key at their pre-upgrade commits: no crash or hang, 55 findings. See PROGRESS, 2026-12-17.

## ADR-036 · JSON and SARIF output (T-032), and a `skipped` flag on diagnostics (2026-12-12, Sreeram)

- **Context:** T-032 (#50, session 2) adds `--format json` and `--format sarif`. Its done-when asks for SARIF that validates against the official schema. The decisions below are from the PR's "For Sreeram" section.
- **Test-only dependency and vendored schema (approved):** `ajv` 8.20.0, exact pin, as a root `devDependency` used only by `sarif-schema.test.ts`. It is in no `packages/*/package.json` and no published tarball, so ADR-004's rule (no JSON Schema library at run time) stands. The official SARIF 2.1.0 schema is vendored under `fixtures/sarif/` with its URL, SHA-256 and licence (OASIS IPR, RF on RAND terms: accepted for a test-only fixture); a test fails if it stops matching the hash. It is draft-04, which ajv 8 can't read, so the test compiles a copy without the root `$schema` and `id` and with `validateFormats: false`: formats are not asserted. `ajv-draft-04` and `ajv-formats` were not taken.
- **SARIF:** every region sends `endLine` equal to `startLine`, plus `endColumn` when known (a report has none). GitHub needs a location on every result, so a finding without a usable one points at `package.json` line 1. URIs are repo-relative with `uriBaseId` `%SRCROOT%`, never absolute, and there is no `originalUriBaseIds`. All text goes through the same cleaning as the other renderers. `renderSarif` takes the catalog entries, one rule per entry.
- **JSON:** `renderJson` writes invisible and reordering characters as `\uXXXX`; the parsed value is unchanged.
- **`executionSuccessful`:** #50 sets it to `false` on any error-level diagnostic. That misses warnings that mean something wasn't checked (a refused or oversized lockfile, a file nested too deeply).
- **Decided (2026-12-12), a follow-up PR after #50 (session 2):** `Diagnostic` and the report schema get a **required `skipped` field** (a core type and schema change, approved). `executionSuccessful` is `false` whenever any file or check was skipped or not completed, whatever the diagnostic's level; warnings that skip nothing don't affect it. Tests for both. A new required field would bump `schemaVersion`; it stays 1 because nothing is published yet (ARCHITECTURE §5, the exception of ADR-022, which ends at the first npm release).
- **Also decided (2026-12-12), in the same follow-up PR:**
  - `executionSuccessful` is also `false` on any error-level diagnostic, so it is `false` when any diagnostic is `skipped` or an error.
  - Symbolic links leave `stats.filesSkipped`, and their diagnostic gets `skipped: false`. That PR updates ADR-015's wording to match.
  - A file a rule would read that is too large gets a diagnostic with `skipped: true` (an oversized source file is only counted today). Images and other files no rule reads stay counted only and don't make the scan incomplete.
- **Consequences:** `--strict` (T-067) uses the same definition of incomplete (`skipped`, or an error), which settles that task's open point.

## ADR-035 · v0.1.0 includes what daily use needs: launch gate item 7 (2026-12-12, Sreeram)

- **Context:** Sreeram wants v0.1.0 to hold everything engineers need for real daily use, built and verified to the same standard, with no date. A check of TASKS.md, SPEC-SCANNER, ARCHITECTURE and the CLI found two areas with no task (baseline and suppression; a pull-request comment), three partly done (the Action and SARIF; monorepos; why, source and next step) and gaps in exit codes, targets and clean-scan output. Claude proposed the tasks; Sreeram approved all of them on 2026-12-12.
- **Decision:** the launch gate of ADR-034 gets **item 7: the daily-use tasks below meet their done-when**: T-064 (every finding says why, its source and the next step), T-065 (baseline), T-066 (monorepos), T-067 (exit codes and `--fail-on`), T-068 (targets), T-069 (quiet output), T-040 (the GitHub Action, moved from post-launch) and T-040b (the pull-request comment). The launch total goes from 42 to 51: those eight, and T-052, which counts now that it is a launch requirement (Sreeram, 2026-12-12).
- **Approved, schema:** `fix` is required in catalog entries; the report gets an optional `stats.findingsSuppressed`; `detected.frameworks` values become lists, not comma-joined strings; `neukee-baseline.json` is a new public file format and carries a format version field from day one. Retyping `detected.frameworks` would bump `schemaVersion`; it stays 1 under the compatibility policy's exception (ARCHITECTURE §5, ADR-022), which holds until the first npm release.
- **Approved, CLI:** `neukee baseline`; `--baseline` and `--no-baseline`; `--fail-on info`; `--strict`; `node@22` as a target; short output for a clean scan, with today's text behind `--verbose` (this shortens ADR-021's coverage note in that case only).
- **Approved, CI, permissions and security model:** the Action asks for `pull-requests: write` only when `comment: true` and `security-events: write` only when `sarif: true`. The comment step is the only network code in the project; it is Action-only, and a guard test proves that the scanner, the CLI and core never call the network. This is the one exception to "no network access in product code". No `pull_request_target` guidance. **A person reviews the Action's security (T-052) before launch**, which replaces "not a launch blocker" (ADR-013).
- **Changes to existing tasks:** T-019 is followed by T-066; T-050's validation set holds at least two monorepos and checks every output format; T-054 documents the baseline, exit codes, targets and `uses: neukee/neukee@v0`, which replaces ADR-013's copy-paste workflow; T-032 may later add SARIF `partialFingerprints` from T-065's fingerprint.
- **Order:** T-064, T-019, T-066, T-022 and T-023, T-032 (session 2, already under way), T-067 to T-069, T-065, T-040, T-040b. One builder at a time. Work already in flight keeps its place ahead of T-064 (#37, then T-020, then T-011 and T-012, per ADR-034).
- **Out of v0.1.0:** the behavioral engine, fleet mode, signed reports, CI systems other than GitHub, other languages.
- **Open:** which diagnostics mean a scan was incomplete for `--strict` (settled the same day by ADR-036's `skipped` flag).

## ADR-034 · Launch gate replaces dates (2026-12-11, Sreeram)

- **Context:** the plan had a launch date, Tuesday Dec 15 (ADR-024), with a Dec 10 decision point and a fallback that turned source parsing off if T-022 and T-023 weren't merged (ADR-026). On 2026-12-08 Sreeram said dates don't drive the work (ADR-033). On 2026-12-11 he changed direction: no launch date.
- **Decision:** v0.1.0 ships when it meets a quality gate, not on a date. This supersedes the Dec 15 date (ADR-024) and the ADR-026 schedule, decision point and fallback. The gate, all of it:
  1. **Every launch target in `docs/SPEC-SCANNER.md` §5 is met** (ten targets: precision, zero crashes, sourced catalog, time and memory, no network, determinism, coverage, platforms, install footprint, docs).
  2. **T-050 and T-051 are done:** the validation set is scanned, and precision and recall are measured and published, misses included (false positives and missed breaking changes both listed).
  3. **Zero crashes or hangs** on the validation corpus and on the crash payloads in `fixtures/repos/parser-crash/`.
  4. **Every catalog entry has an official source URL.**
  5. **No absolute paths, secrets or file contents in any report.**
  6. **A clean `npx` install works on Node 22, 24 and 26.**
- **Thresholds:** target 1's precision of at least 90% stands as written in the spec. No recall threshold, and no other precision or recall figure, is set here. Claude proposes them once T-050 has produced data, and Sreeram decides them in a new ADR.
- **Also decided (2026-12-11):**
  - **No flip of `CHECK_SOURCE_FILES`.** T-022, T-023 and T-021c (the total parse-time budget) are back on the v0.1.0 path. The switch stays in `scan()` as a safety switch, on.
  - **One builder at a time, as `CLAUDE.md` says.** ADR-033 is not amended: up to three PRs may be in review. Session 2 keeps independent tasks in its own worktree.
  - **Superseded by ADR-037 and then ADR-038 (2026-12-20):** CodeRabbit is requested on every PR and waited for at most 1 hour; parser code gets the Opus reviewer.
  - **CodeRabbit is a gate again for parser PRs** (#45, #37, T-022, T-023): merge waits for its review of the head, when the free limit refills. ADR-030's skip rule still covers other PRs.
    Since 2026-12-12 (Sreeram) a parser PR is defined, not listed: "any PR that changes code reading untrusted input: lockfile and manifest readers, the parse child process and its limits, AST code, and source-file rules" (CLAUDE.md "Merging"). T-021c is one.
  - **Order:** #45; the wrap branch with this ADR; #47; then T-020, T-019 (after #37), T-032 (session 2), then T-021c, T-022 and T-023.
- **Approved later the same day (Sreeram, 2026-12-11):**
  - **The four missing gate checks become tasks** (CI change approved): T-061 (a coverage step; the six gitignore timing tests are fixed so they pass under `--coverage`, never skipped), T-062 (a dependency-count check), T-063 (a clean-install check with a Node 26 CI leg), and recall and publication added to T-050's done-when.
  - **T-005e is fixed before v0.1.0**, at minimum by refusing out-of-root paths with a diagnostic. It joins the launch path.
  - **T-020's second pnpm signal:** `onlyBuiltDependencies`, verified against pnpm's official documentation first, with the finding naming which signal fired. The wording guard in TASKS stands.
  - **Dec 15 references** in `README.md`, `CLAUDE.md` line 3, the checkpoint skill, `docs/WORKFLOW.md` and `docs/ARCHITECTURE.md` now point at this gate; the BRIEF rows from Dec 31 to Apr 30 read "launch + N weeks".
  - **Queue:** session 1 finishes #37's fixes and T-020, then T-011 and T-012, with T-019 after #37 merges; session 1 starts nothing new until T-032 (session 2) is in review.
  - **The launch total of 38 is confirmed;** with T-005e, T-061, T-062 and T-063 it is 42.
- **Consequences:**
  - The dated checkpoints in `docs/BRIEF.md` §7 (Dec 14, Dec 15) point at the gate instead, and the later rows count from launch. Dec 15 plus whole weeks: Dec 31 is +2, Jan 31 +7, Feb 28 +11, Mar 31 +15, Apr 30 +19. The "Company goal for April 30, 2027" line is tied to Node 22's end of life, an external date, and is unchanged.
  - The launch total is 42: the 36 counted until now, plus T-035 (time and memory, target 4), T-036 (no network in CI, target 5), T-005e, T-061, T-062 and T-063. `docs/PROGRESS.md` carries the gate checklist.
  - `.claude/skills/checkpoint/SKILL.md` line 14 is also changed by PR #40 (to Dec 15 and Dec 14). This PR changes the same line to the gate wording, so #40 is rebased on `main` after this merges and drops that hunk.

---

## ADR-033 · Up to three PRs in review for now; two waivers; dates don't drive work (2026-12-08, Sreeram)

- **Context:** two PRs sat in review (#37, #45), so `CLAUDE.md`'s limit of one building and one in review left nothing to start.
- **Decision:** for now, up to three PRs may be in review while one task is built, each in its own worktree. `CLAUDE.md` is not edited. #37's size (416 changed source lines) is waived. #45 merges on an Opus PASS, accepting its size and its security-model change; a total parse-time budget becomes T-021c; the `CHECK_SOURCE_FILES` switch stays. Sreeram also said launch dates don't drive the work.
- **Consequences:** the question for #45 gave its size as about 430 lines; the reviewer counts 463 at `ff4b0d7`. Claude reads the approval as covering that figure and has said so. Whether ADR-026's Dec 10 switch still applies is not decided here.

## ADR-032 · Native addons, part 1: the lockfile's install-script flag (T-020, 2026-12-17)

- **Context:** T-020's first signal is the install-script flag a lockfile records for a dependency (npm `hasInstallScript`; pnpm `requiresBuild`, which a version 6 file always records and a version 9 file only happens to, ADR-029). A dependency that runs an install script is often a native addon that has to be rebuilt, and sometimes updated, for a new Node.js major. There is no version table and there are no network lookups (ADR-013). This is also the first time `scan()` reads lockfiles: it picks the reader by file name (`package-lock.json` and `npm-shrinkwrap.json`: npm; `pnpm-lock.yaml`: pnpm) and keeps only each lockfile's findings, since a read can be large.
- **Decisions beyond the spec:**
  - **"May be", not "usually".** The catalog entry (`native/install-script`) says the install script may be a native addon build. Its official source, nodejs.org's "C++ addons" page, says addons may need recompiling for each major and that npm builds them at install, but not how often an install script is an addon build (the first review, 2026-12-07). Real repositories show why: of six scanned on 2026-12-17, four had `esbuild` or `fsevents` flagged, and a flag shows an install script, not what it does.
  - **At most 500 native findings in one scan.** A hostile lockfile can flag hundreds of thousands of packages, and a hostile repository can spread them over thousands of small lockfiles. One budget covers every lockfile; each lockfile that couldn't list all of its flagged packages says how many it left out, in one warning.
  - **The npm reader refuses JSON nested over 100 levels** before it calls `JSON.parse`, with a diagnostic. A real lockfile is a few levels deep, while 16 MiB of `[` makes `JSON.parse` peak near 1.3 GB (T-015b's measurement, confirmed by its Opus review) and running out of heap kills the process instead of giving a diagnostic. The check is one linear pass that ignores brackets inside strings.
  - **A lockfile whose format records no flag gets a warning, not a guess** (`LockfileRead.noInstallScriptFlag`: every pnpm 9 and 10 lockfile). Any package that happens to be flagged is still reported.
  - A catalog without `native/install-script` fails the CLI's catalog check like a catalog without the runtime rules, so a missing rule can't look like a clean repository.
- **Consequences:** part 2 adds pnpm's `allowBuilds` as a second signal for version 9 lockfiles, with its own wording because the setting says a package is allowed to run build scripts, not that it has one. Noise from `esbuild` and `fsevents` is a precision question for T-050, and a baseline (T-065) lets a team accept them.

## ADR-030 · Decisions of 2026-12-06: accepted limits, CI timeouts, the audit rule, merging while CodeRabbit is rate-limited, pnpm signals (Sreeram)

- **Context:** answers to the REVIEW-QUEUE items that waited on Sreeram, and two instructions given while the free CodeRabbit allowance was used up.
- **Decision:**
  - **Residual file-read races accepted for v0.1.0, and documented.** `statSync` then `realpathSync` are two lookups, and Node has no `openat`, so a parent folder swapped between them can let an outside file's content through; it needs write access to the repository during the scan. ARCHITECTURE §7 item 6 now says so. The same limit covers the folder-listing race (outside file names, never contents).
  - **A depth cap for deep folder trees on Windows is post-launch** (REVIEW-QUEUE; nested generators overflow around 8,000 levels, and PATH_MAX stops that on Linux and macOS).
  - **`timeout-minutes` on every CI job is approved** and landed in PR #41 (`df0bdf4`). Sreeram approved the change, not the numbers; Claude chose them from observed run times: verify 15, quality 10, preview 10, scorecard 10, nightly mutation 120. The last is an estimate (a full run is guessed at 25 to 60 minutes, and a run killed by the limit loses its report), so it is tightened to about twice the first green run (T-038).
  - **`pnpm audit`:** advisories in runtime dependencies are fixed before launch; dev-only ones are listed for Sreeram, who decides. `pnpm audit --prod` is clean (2026-12-06). The nine advisories found are all under `@stryker-mutator/core` 10.1.1 (REVIEW-QUEUE).
  - **CodeRabbit's free review allowance is used up, so it doesn't block a merge.** A PR that passes the four-line check, has green CI and carries the reviewer's PASS for its head SHA merges without waiting for CodeRabbit; the PR and PROGRESS say "CodeRabbit skipped: rate limit". At most one `@coderabbitai review` an hour is requested when the allowance refills, parser PRs first (#37, #45). Nothing else in "Merging" changes: `.claude/` changes, CI changes, new dependencies and core type or schema changes still need Sreeram, and `CLAUDE.md` keeps its wording until he approves an edit.
    Superseded by ADR-037 and then ADR-038 (2026-12-20): CodeRabbit is requested on every PR and waited for at most 1 hour.
    He approved the edit on 2026-12-12 (#49): the exception, its pointer in "Merge only when", and the definition of a parser PR.
  - **T-020 and pnpm:** emit the diagnostic when the lockfile records no install-script flag (`noInstallScriptFlag`, ADR-029). Then, after reading pnpm's official documentation, use `onlyBuiltDependencies` (in `package.json` under `pnpm`, and in `pnpm-workspace.yaml`) as a second signal, and say in the finding which signal fired. **Caveat found 2026-12-07:** pnpm's current documentation says `onlyBuiltDependencies` was removed in pnpm 11 in favor of `allowBuilds` in `pnpm-workspace.yaml`, with no `pnpm` field in `package.json`; the 9.x and 10.x pages that would confirm the older setting could not be fetched. The signal waits for Sreeram's decision (REVIEW-QUEUE) and for the pages to be read.
- **Consequences:** In REVIEW-QUEUE the answered rows (the races, the depth cap, the timeouts, the pnpm signal) move to "Reviewed"; the audit row stays under "Waiting" for the dev-only advisories. The pnpm signal is T-020's to build, and its catalog entry still needs an official source read first.

## ADR-031 · Expansion order after v0.1.0 (2026-12-06, Sreeram)

- **Context:** the scanner is built for Node.js and Next.js, but the product is a verification tool for upgrades, and customers run other runtimes and frameworks. The order below is a direction, not launch scope: the Dec 15 date and the launch scope don't change.
- **Decision:**
  - **January 2027:** an MCP server, and an anti-cheat check that flags an agent's change that adds `@ts-ignore` or `eslint-disable`, widens a type to `any`, skips or deletes tests, or downgrades a dependency to get a green build.
  - **January to February:** React 19, Vite, Express 5, Prisma.
  - **February to March:** Bun, Yarn, Nuxt and Remix.
  - **April 22, 2027:** Node 27 on its release day.
  - **Q2 2027:** Python (uv and pip lockfiles, Python version drift, Django and FastAPI).
  - **Later:** Go, Java, Rust.
  - **Each new framework or language ships as a rule pack with a validation run on real repositories before it is announced** (the T-050 method: an answer key of merged upgrades, every row verified first).
- **What in the code is tied to Node and Next today** (checked 2026-12-07; nothing is fixed now, because none of it is tiny and in scope; each item is a REVIEW-QUEUE row for after launch):
  - `Tool` is the closed union `"node" | "next" | "react" | "prisma"`, repeated in the report schema (`Target.tool`, `ReportTarget.tool`, both enums), in `catalog.ts` (the `TOOLS` record) and in the CLI's supported targets and default (`scan-command.ts`). A new tool is one line in each. It is a schema change, so it needs the compatibility policy (ARCHITECTURE §5): the closed enums mean an older validator rejects a report with a new `tool` value.
  - `detected` is `{ node: string[], packageManager?, frameworks: Record<string, string> }`. `frameworks` is open; `node` is a top-level key for one runtime. Python or Go need a sibling `runtimes` map, which is a schema addition; `detected` and the root object forbid extra properties, so an older validator rejects it.
  - `LockedPackage.version` is "normalized by semver" and `isPackageName` is npm's rule. PEP 440 versions (`2.0.0rc1`), PEP 503 names, Go pseudo-versions and Maven coordinates fit neither, so each ecosystem needs its own reader shape or an `ecosystem` field with its own comparison.
  - The catalog's `introducedIn` must match `^\d+\.\d+\.\d+$` (Go's `1.23` fails it) and `OFFICIAL_HOSTS` is a closed list that needs an ADR line per host (python.org, go.dev and each framework's own site).
  - Discovery (`discover.ts`) hard-codes `LOCKFILE_NAMES` (`package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`), `SKIP_DIRECTORIES` (`node_modules`, `.next`, `dist` and others) and a warning that names `engines.node` and `volta.node`. A Python pack adds `uv.lock`, `.venv` and its own wording.
  - The renderers and the CLI say "Detected Node.js" and carry a Node-only disclaimer (`render.ts`; the help text in `run.ts`).
  - `runtime-findings.ts` and `runtime-sources.ts` read the `node` target, `.nvmrc`, `.node-version`, `engines.node` and `volta`; `node-releases.ts` is Node's schedule. A Python pack needs its own sources and schedule module, as a sibling, not a generalisation of these.
  - Source rules run on `oxc-parser`, which reads JavaScript and TypeScript only. Python or Go source rules need another parser, which is a new dependency and an ADR, and a parser for hostile input also needs the killable-process rule (ADR-027).
  - Already neutral: finding `ruleId` (any lowercase `a/b` id), `sourceUrl` (any https URL), `severity`, `locations`, discovery's containment, size caps and `.gitignore` handling, and the `fixtures/` layout.
- **Consequences:** the post-launch tasks are listed in `docs/TASKS.md` under "Post-launch expansion". Their dates are targets, and each ships only after its validation run.

## ADR-029 · pnpm-lock.yaml reader: a line reader, not a YAML parser (T-016, 2026-12-06)

- **Context:** T-016 reads `pnpm-lock.yaml` into the same `LockedPackage` as the npm reader (ADR-025). It was first built on the `yaml` library, walking the syntax tree without ever expanding aliases, as a new scanner dependency. Measured on 16 MiB files (macOS arm64, Node 24), that design fails on hostile input in a way no guard closes:
  - a real-shaped 14.4 MiB lockfile (54,709 packages) took 3.8 to 4.5 s and 850 MB, so the library costs about 60 bytes of memory per byte of lockfile;
  - 16 MiB of `[`, of `[]` or `{}`, of 8 million flow-list items, of a mid-line `- `, `? ` or `: `, or of `*a ` ended node with a V8 out-of-memory error, which no catch can stop; repeated anchors or tags took 22 s and 4.2 GB;
  - a nesting prefilter, plain error messages and a budget of 1,000,000 lines and commas closed the first shapes, but not the rest, and a budget low enough to bound memory would also refuse real lockfiles, since a legitimate file holds that many tokens.
- **Decision:**
  - **A strict reader of the lines pnpm writes, not a YAML parser** (`packages/scanner/src/lockfile-pnpm.ts`). It accepts block mappings with plain or quoted keys, `? key` / `: value` pairs (how pnpm writes a key over 1024 characters), one-line values (plain, quoted, `{...}`, `[...]`), comments, blank lines, `- ` items, the deeper-indented continuation of a value (block scalars, folded strings; not under `{}`, which closes on its own line), and the environment document that pnpm 11 may write before `---` (skipped). It builds no tree: each line is read once, so the scan is linear. What it keeps is one record for each `packages` entry (the ones it counts as unread too) and for each dependency a project declares, and the distinct packages are then sorted, so memory and the sort follow the number of entries, on top of the scan. A line in no such form refuses the whole file with a diagnostic that doesn't echo it: a tab for indentation, a merge conflict, a `---` anywhere but the first line, a list that no key owns, that `packages`, one of its entries, `importers` or a version 6 root project's dependencies would own, or that is written to the left of the key it follows (its lines would be skipped as the list's), a line indented under `{}`, a quoted value that never closes or has text after its quote, a value that starts with an anchor, an alias or a tag, or a plain `<<` merge key (pnpm's own loader resolves them, and pnpm writes none and quotes a `'<<'` key; an anchor or alias inside a flow value is skipped, not refused, and its merge key is what refuses), a double-quoted key with a backslash, or an importer's `version` with a backslash (pnpm's loader decodes an escape in a double-quoted scalar; pnpm writes a key with a backslash plain and double-quotes only one with a tab or another character it can't print; a package entry's key is the exception and is read like any key), `importers`, a project or a dependency field written inline unless it is `{}`, a dependency's `version` that isn't one scalar on its line, a flow mapping as the root, an indented root, a packages section that isn't a list of entries, a dependency of a project written on one line (it would be read as transitive), a dependency block with no `version` (likewise), a `? key` with no `: value`, more than one space, or a tab, after the `:` that starts a compact mapping (the first field's column sets its siblings'; pnpm writes one space), a lockfile of pnpm 7 or older that fails the version check first and so gets its advice, more than 16 levels of keys (pnpm writes 5). Every refusal is one warning that names the lockfile (`file`), gives the reason as a fixed phrase and, where there is one, the line number, never the line itself, and says what to do (regenerate it with pnpm install and scan again, or check its packages by hand); it is never dropped without one and nothing throws (a test over every refusal, Sreeram's condition of 2026-12-12). An explicit `? <<` key is no merge key: pnpm's loader merges only an implicit one and stores this as a literal key, which the reader reads the same way (a test). A top-level `dependencies`, `devDependencies` or `optionalDependencies` block in a version 9 file is not a refusal: pnpm 9 writes no project at the top and its loader ignores one, so the reader ignores it too, takes direct dependencies from `importers` only, and says so in one warning. Escapes in a double-quoted scalar aren't decoded (no name or version has a backslash), a `#` after a space or a tab starts a comment, and a tab after a colon separates the key from its value, as in YAML.
  - **Lockfile versions 6 and 9 only.** pnpm's specification has no 7 or 8. Version 5 and older give a diagnostic that says to run pnpm install with pnpm 8 or later. Any other version gives a diagnostic, never a guess.
  - **What it reads:** each `packages` key (version 6 `/name@version(peers)`, version 9 `name@version(peers)`) with the line it is on, and `requiresBuild: true` as a package's own field; for `direct`, the `version` of each dependency that a project declares in `dependencies`, `devDependencies` or `optionalDependencies`, under `importers` and, for a version 6 root project, at the top. Peer suffixes are dropped and the variants of one version are merged; an alias (`react@18.2.0`, `/react@18.2.0`) counts for the real package; `link:`, `file:` and git forms are no registry install and aren't read. Entries it can't read (names npm refuses, versions that aren't semver, a key of another registry, a git, tarball or file dependency) are counted in one warning and never echoed; the warning doesn't advise regenerating the lockfile, which wouldn't help for the legitimate ones. A version is checked with a linear pattern first, because semver's `valid()` throws and catches on every non-version, 2.5 µs each, and three million of them took 16 s (found in the Opus review). Duplicates give one package, with the earlier line and any flag.
  - **`noInstallScriptFlag`.** `requiresBuild` is a version 6 field. The version 9 specification documents no install-script flag, so a version 9 file's missing flag says nothing, and `LockfileRead.noInstallScriptFlag` is true for it. T-020's done-when ("a format that records no such flag produces a diagnostic, not a guess") then gives a diagnostic for every pnpm 9 and 10 lockfile, so T-020's headline finding can't fire from those lockfiles. This is a product question for Sreeram (REVIEW-QUEUE); the default is the diagnostic.
  - **Cap:** discovery's 16 MiB for `pnpm-lock.yaml` (ADR-025) stays. Measured at that size over 50 hostile shapes: a real-shaped 14.4 MiB file 158 ms and 230 MB; the worst shape 2.6 s and 639 MB (1.29 million distinct packages, which fill the result); 2.1 to 2.4 s for about 600,000 versions too large for semver; no crash in any. The first version of this ADR said 0.5 s and 420 MB: its 23 shapes missed the one where every version made `valid()` throw (16 s).
  - **No new dependency:** `yaml` isn't added to the scanner (the core package already uses it for the catalog).
  - **Fixtures are hand-written** in `fixtures/lockfiles/pnpm/` (`v6`, `v9`, `workspaces`, `crlf`), because running pnpm to generate them was not allowed. They follow pnpm's lockfile specification and this repository's own lockfile, with the integrity values of the npm fixture, so that `v6` and `v9` name the same packages as the npm `v3` one. No real version 6 lockfile was on hand to check against.
- **Verification:** the line reader gives the same result as the first, `yaml`-based reader on this repository's own pnpm 10 lockfile (415 packages) and on about 24,000 generated lockfiles (varied quoting, comments, blank lines, CRLF, block scalars, folded strings, aliases, peers, duplicates, a flag in lookalike places), wherever both accept the file; the generator doesn't write explicit keys or a second document, where the two readers differ, so those are covered by tests only. After the Opus reviews and the CodeRabbit findings of 2026-12-08 and 2026-12-12 (the Opus review of 2026-12-12 found the merge key, escape, tab-comment and tab-after-colon cases): 298 tests in `lockfile-pnpm.test.ts`, and each mutation the reviews found surviving has a test, except two that change only speed. The stricter rules above give the same output on this repository's lockfile and on the four pnpm fixtures.
- **Consequences:** `isPackageName` and `compare` moved to `lockfile.ts` and are shared with the npm reader. T-020 must emit its diagnostic for `noInstallScriptFlag`. T-018 (Yarn Berry, also YAML-like) can use the `yaml` library in core's way or a reader like this one; it decides on its own measurement. A pnpm lockfile 10 would be one more branch and fixtures. Not done: lines indented under other closed one-line values (`deprecated: 'x'`, a flow value such as `resolution: {integrity: x}`) are still skipped as that value's continuation, though they are YAML errors that pnpm couldn't load either; refusing them is a product call (REVIEW-QUEUE). The same goes for `? a` followed by `: {}` under an importer's dependencies, which pnpm reads with no version too. Known false refusal: pnpm double-quotes, with escapes, a key that has a tab, a control character, U+007F to U+00A0 (the non-breaking space too), U+FEFF or U+2028 or U+2029, so outside a package entry such a key (an importer's folder name, an `overrides` key) refuses the whole file, with a warning; it is rare and a product call (REVIEW-QUEUE). Also not done: `trim()` strips non-breaking and other Unicode spaces that YAML keeps, which can only over-report (an install script or a direct dependency the file doesn't have). Also not done: a budget for the total time and memory a scan spends on lockfiles. Several hostile lockfiles in one repository add up (about 2.6 s and 640 MB each at the worst shape here), so T-019 may need a cap on packages per lockfile to hold the 1 GB target (SPEC-SCANNER §5); the npm reader's `valid()` call has the same throw cost at about a sixth per byte (REVIEW-QUEUE).

## ADR-028 · Source files are parsed in a child process that can be killed (T-021b, 2026-12-06)

- **Context:** a hostile source file can end the scanner's process through the parser: a stack overflow (SIGSEGV), a memory blow-up (125 KB of `x=1_;`), or time (ADR-027). None of it can be caught in-process, so `scan()` didn't parse until this task. Sreeram's brief (2026-12-06) asked for `child_process.fork`, a reused child or a small pool, 2 s a file and a 512 MB cap through `--max-old-space-size`. `fork` is asynchronous, so `scan()`, the CLI's `run()` and every caller would become async: about 88 call sites in 14 files, among them the CLI and tests session 1 is editing, and `scan.ts`, where T-019 wires the lockfile reader.
- **Decision (Sreeram, 2026-12-06, asked with those numbers):**
  - **`spawnSync` batches; `scan()` stays synchronous.** As discovery reads files, the source files (by extension) go to `source-child.ts` in batches of up to 1,000 files or 16 MiB, on stdin as JSON. The child parses in order and writes one JSON line per file as soon as it is done. When a child ends, the file after the last answer is the one that did it: it gets one `error` diagnostic, a new child takes the files after it, and the scan goes on. No bisection is needed.
  - **What crosses back is only diagnostics.** The parent takes the next file's answer in order and ignores every other line; the diagnostics must have a known level and a message of 1 to 400 plain ASCII characters, and the file's name is put in by the parent. The diagnostics never carry parser text or file content. A line cut off by a kill is dropped.
  - **Three ways a file ends a child, three messages** (no parser text): it took longer than the limit, it made the parser use more than the memory limit, or the process ended unexpectedly (a crash or a V8 abort). After 25 files have ended a child, the rest aren't tried and one diagnostic says so. That bounds the files that end a child, not the time of files that stay just under a limit (see the residuals). A child that can't start is the same case.
  - **Limits: 2 s a file, 1,024 MB of resident memory.** A watchdog thread in the child (`source-watchdog.ts`) checks both while a file is in progress, because the main thread is stuck in native code. It first claims the file (so a file the main thread has just finished is never blamed, and the main thread never answers a file the watchdog claimed), writes which limit it was, then kills the process. The child starts parsing only after the watchdog says it is running: if the thread can't start, the child ends without answering, so no file is parsed without a limit. The slowest of 9,305 real files took 78 ms (25 times under the limit); a child that checks legitimate files peaks at about 400 MB, with 1,000 files or with the 16 largest. As a last resort the parent kills a child that has not finished its batch after the file limit times the batch size, plus 3 s (a wall-clock limit for the whole batch).
  - **The memory cap in the brief doesn't work and is not used.** With `--max-old-space-size=512`, 125 KB of `x=1_;` still reached 5.25 GB of resident memory before node gave up (1.7 s; 6.6 GB and 4.2 s with no cap). The blow-up isn't confined to V8's heap. The watchdog's check on resident memory stops the same payload at 1.13 GB in 0.36 s (about 60 MB of overshoot in each 20 ms between checks).
  - **Batch size by measurement.** On 9,305 files (51.2 MB) from a pnpm store: 3.9 s in-process, 5.2 s with batches of 1,000 files or 16 MiB (34% more, the same 6 diagnostics), 7.1 s with 200 files or 8 MiB (starting a child, with its watchdog, costs about 50 ms). A child that crashes costs the system 0.13 to 0.25 s on macOS, so 25 of them cost 3 to 6 s. A pool wasn't built: parsing the corpus takes 4 s on one core, so there is nothing for parallelism to win.
  - **Deterministic:** one child at a time, files in discovery order, and `scan()` sorts the diagnostics.
  - **In the build:** the child is `dist/source-child.js` next to `dist/source-process.js`, found by `import.meta.url`. Tests (which run the TypeScript source) use the one in `dist`, built once by `vitest.global-setup.ts` before any test file, as the e2e test already built it. The two child-only files are excluded from coverage (a child process isn't measured; `source-process.test.ts` runs them for real) and are knip entries (they are started by path, never imported).
- **Consequences:**
  - `scan()` now reports a warning for each source file with a syntax error and an error for each file that ends a child, so the golden for the `sources` fixture is new. Until T-022, that is all the AST path produces.
  - T-022 adds its detectors to the child, and the answer line gains findings (serializable, no source text). The AST doesn't cross the process boundary.
  - The Action bundle (T-040) needs both `source-child.js` and `source-watchdog.js` as entry files next to the bundle, since the child starts the watchdog by path (a bundler won't follow `new Worker(new URL(...))`). Without the watchdog the child refuses to parse, so a bundle that forgets it fails loudly instead of running without limits.
  - A repository that makes `node` fail to start children gets 25 diagnostics and then a stop; the rest of the scan is unaffected.
  - **Residuals, found in review:**
    - **No total time budget.** Only files that end a child count toward the 25. Files just under 2 s cost up to 2 s each: 1,000 files of 140,000 `<!--` lines (about 1.8 s each) would hold a scan for about 30 minutes. A budget for all source checking is a product decision (see the PR).
    - **Memory is the size of the whole process, and it isn't always given back after a file.** A file that ends just under 1,024 MB can make the next file in the same child look too big; a fresh child for the next file would fix it (not built: it takes a "restart" line the parent doesn't count as a failure).
    - The 20 ms between memory checks (about 60 MB of overshoot); on Windows timers tick at about 15.6 ms, so the interval and the overshoot are larger.
    - The Windows stack size for the bracket guard (ADR-027).
    - A child that is itself taken over could write plausible diagnostics; the checks above bound their shape, and the child is this package's own code.
  - **This supersedes three notes in ADR-027's consequences:** the memory cap isn't `--max-old-space-size`; a crash isn't found by bisecting; and the limits do not allow a 1 MB `.mjs` of repeated `<!--` lines (3.5 s). That file is stopped at 2 s and reported ("took longer than 2 seconds"): real files take at most 78 ms, so a file 45 times slower is treated as hostile. Sreeram to confirm.

## ADR-027 · `scan()` doesn't parse source files until parsing can be killed; T-021's parser choices (2026-12-06)

- **Context:** T-021 (PR #34, built by session 2, merged as `9c1e8e1`) adds `parseSource` in `packages/scanner/src/ast.ts`: `oxc-parser` 0.160.0 (it supersedes Dependabot #28, now closed), 1-based line and UTF-16 column from offsets, and parser failures as diagnostics. Building it showed that a hostile source file can end the scanner's process and that no in-process guard is complete (oxc-parser 0.159 and 0.160.0, macOS arm64, Node 24):
  - **Stack overflow** (SIGSEGV; a worker thread dies the same way, nothing catches it). On an 8 MiB stack the crash depth is about 8,000 levels of `(`, `[` or `a=>`, 3,900 of `` `${ ``, 6,300 of `if(a)`, 15,000 of `<a>`, 30,000 of `!`, and up to 168,000 of `()`.
  - **Memory:** oxc builds a codeframe of the whole line for each recoverable error. `x=1_;` repeated 25,000 times (125 KB, plain ASCII, no nesting) aborts node with a V8 out-of-memory error. No parser option turns it off, so no pattern guard is robust.
  - **Time:** 200,000 nested parentheses took 38 s even with a 256 MB stack.
  - T-021's guard (more than 500 unclosed `(`, `[` or `{` skips the file, plus a catch for the visitor's stack error) is for accidents only: closers inside strings or comments cancel real openers (`(/*)*/` x 20,000 crashes), and other nesting isn't counted at all.
- **Decision (Sreeram, 2026-12-05, and again on merging #34, 2026-12-06):**
  - **`scan()` does not call the parser** until parsing runs in a killable child process (T-021b). T-021b is a prerequisite of T-022 and T-023 and is pre-launch scope; ADR-026's Dec 10 decision point, as amended on 2026-12-06, asks whether T-022 and T-023 are merged by then; if not, source parsing is turned off for v0.1.0 with T-021b's toggle.
  - **T-021 is done at the level its done-when can be met today:** "a file with a syntax error is reported and skipped; the rest of the fixture scans" holds for `parseSource` over `discoverFiles`, not through `scan()`, until T-021b lands.
  - **The crash payloads are fixtures** in `fixtures/repos/parser-crash/` (PR #35, nine files: eight stack overflows and the memory case, each checked in a child process). The nightly corpus (cloned public repositories) would never meet a deliberately hostile file. They are never parsed in-process.
  - **Diagnostics carry no parser text.** oxc's reasons quote the file (a raw control character, a bidi override, any identifier or JSX tag name), and ARCHITECTURE §7 allows no file contents in reports beyond the locating line. The message is "Syntax error at line L, column C[, plus N more], so this file was skipped and findings in it are missing." Reasons could return through an allow-list mapped from oxc's fixed messages.
  - **Language table:** `.js .jsx .mjs .cjs` are parsed with JSX on (oxc's default for `.js` rejects the JSX that React and Next.js projects keep there); `.d.ts`, `.d.mts` and `.d.cts` use oxc's declaration language; `.mjs` and `.mts` are always modules and `.cjs` and `.cts` are CommonJS, as Node loads them; the rest lets oxc decide module versus script from the content. Extensions compare without regard to case. `checkSyntax` still parses any file name (T-000 behavior); `parseSource` skips non-source files silently. Known oxc limits, found in real files: `export = function f(): T;` in a declaration file is rejected (4 of 8,471 files), Flow-typed files warn, a top-level `return` in a CommonJS `.js` file warns, `foo.d.css.ts` is parsed as `.ts`.
  - **Line breaks** for positions are LF, CRLF and a lone CR, as in editors; U+2028 and U+2029 don't end a line; a byte order mark takes no column on line 1. The lockfile reader (T-015) counts only `\n`, which is right for JSON; whether one rule should serve both is a question in REVIEW-QUEUE.
  - **No parallel parsing:** 8,471 JavaScript and TypeScript files (47.8 MB) parse at about 13 MB/s, 3.6 s on one core, so the task's "parallel only if measurement shows it is needed" resolves to no.
- **Consequences:** T-021b builds the killable parse and records its own design in an ADR. Notes from session 2 for it: the AST can't cross a process boundary cheaply, so detectors would run in the child and return findings; batching with `spawnSync` and bisecting on a crash keeps `scan()` synchronous, while a long-lived child needs an async `scan()`; the memory cap is `--max-old-space-size` (the blow-up is V8 heap) and the time cap `spawnSync`'s `timeout`; it must also work in the Action bundle (a second entry file); its limits must allow a 1 MB `.mjs` of repeated `<!--` lines (200,000 errors, about 3.5 s and 445 MB). T-022 and T-023 must not copy strings from the AST (identifier names, literals, JSX text) into a message. Open points are in REVIEW-QUEUE: the bracket guard's limit on a 1 MiB Windows stack, a byte order mark before `#!`, one line-break rule. The `oxc-parser` range is `^0.160.0`.
- **Partly superseded by ADR-028 (2026-12-06):** three of the notes above for T-021b changed when it was built: the memory cap is not `--max-old-space-size` (it doesn't bound the parser's memory; a watchdog checks resident memory), a crash is not bisected (the file after the last answer is the one that ended the child), and the 1 MB `<!--` file is now stopped at 2 seconds and reported (ADR-028 records why).

## ADR-026 · Keep Dec 15; the Dec 10 decision point (2026-12-05)

- **Superseded by ADR-034 (2026-12-11):** the Dec 15 date, the Dec 10 decision point and the fallback no longer apply. The record below stands as history.

- **Context:** on 2026-12-05, 18 of 35 launch tasks were done with 10 days to launch, at about 1.2 tasks a day against the 1.7 needed. Sreeram was offered two options: run both sessions in parallel and defer T-011 and T-012 if still behind on Dec 8, or move launch to Dec 22. Source files are hostile input, and the AST rules (T-022, T-023) can't ship until the parse can be stopped when it runs away.
- **Decision (Sreeram, 2026-12-05):**
  - **Launch stays Tuesday, Dec 15.** Both sessions work in parallel: session 2 builds T-021, then T-021b (parse in a killable process), then T-022 and T-023; session 1 builds T-015b, T-016, T-020, T-019 and T-032.
  - **Decision point, Dec 10:** if T-021b is not merged, launch on Dec 15 without T-022 and T-023. They ship as v0.2 about a week later. Nothing in the README or the launch post claims them until they exist.
  - **Amended 2026-12-06 (Sreeram): the Dec 10 rule is about T-022 and T-023.** If they are not merged by Dec 10, source parsing is turned off in `scan()` for v0.1.0, with the toggle that T-021b provides, and v0.1.0 ships the runtime, lockfile and native-addon checks. Parsing returns with the Next.js rules (v0.2, about a week later). Sreeram will merge session 2's T-021b PR under the standing approval if it passes the four-line check, and asks otherwise; the size waiver for its isolation code (about 337 lines) was pre-approved. The PR now measures about 426 changed source lines (418 added, 8 deleted; 388 of them under `packages/scanner/src`; session 2 recomputes it at the final head), so the pre-approved figure is exceeded and Sreeram confirms the waiver at the current figure (PROGRESS).
  - **T-011 and T-012 stay in launch scope.** The Dec 8 deferral idea is dropped.
  - **T-005e** (the Windows race flake) is post-launch, unless it turns out to be a skip or crash bug.
  - **An oversized `package.json` gets a warning diagnostic** instead of being skipped silently (it hides `engines.node`). It goes inside T-015b.
- **Consequences:** `docs/PROGRESS.md` carries the Dec 10 row in the dated checkpoints. T-021b is a new launch task, so the launch total stays 35 (T-005e moved to Phase 5; T-052, the security review, sits under Phase 4 but is post-launch by ADR-013, so it is not counted; 18 done is 51%, 17 remain). If the decision point is triggered, T-022 and T-023 move to Phase 5 the same day, T-021b's toggle is set to off, and this ADR is amended.

## ADR-025 · package-lock.json reader: design choices (T-015, 2026-12-05)

- **Context:** T-015 (PR #29, built by session 2, merged as `3446963`) adds `readNpmLockfile` in `packages/scanner/src/lockfile-npm.ts`. It reads a `package-lock.json` (lockfileVersion 2 and 3, the `packages` map) into one `LockedPackage` per name and version. It is a pure function, not yet wired into `scan()` (T-019), and it never throws. These choices are not in the spec; session 2 listed them in the PR and Sreeram asked on 2026-11-29 that they be recorded here when it merged.
- **Decision (session 2's build, reviewed on Opus, merged with Sreeram's approval 2026-12-05):**
  - **Versions:** a `lockfileVersion` other than 2 or 3 gives a diagnostic and no packages, never a guess. Version 1 gets its own message (with advice), because older repositories still have it. A future v4 is one more branch plus fixtures.
  - **One package per name and version.** `direct` and `hasInstallScript` are true if any install of that name and version is. `line` is the 1-based line of the first entry in the file that installs it (Sreeram's decision), found in the raw text and counting `\n` only, so CRLF and LF files agree; a one-line file gives 1. T-020 uses it for "the lockfile line".
  - **Direct** means declared in `dependencies`, `devDependencies`, `optionalDependencies` or `peerDependencies` by the root project or by any repository folder a link entry points to (npm workspaces and `file:` folders), resolved the way Node resolves, nearest `node_modules` first. A link to a folder outside the repository does not count.
  - **Workspace packages and linked folders are not in the output**, so a workspace with its own install script is not flagged. T-020 may want that.
  - **Entries the parser cannot read** (names npm refuses, legacy names with `!'()*`, versions that are not semver, a git dependency whose `package.json` has no version, for which npm 11 writes no `version`) are counted in one warning and never echoed.
  - **Bad input gives a diagnostic and never echoes the file:** not JSON (merge conflict, cut off), not an object, an unsupported `lockfileVersion`, no `packages` section, and larger than 16 MiB. A leading byte order mark, CRLF and tab indentation are accepted.
  - **Hostile-input limits:** project folders capped at 8 levels and 256 characters so resolution stays linear; package names must follow npm's rules (ASCII, at most 214 characters); versions must be valid semver; `__proto__`, `constructor` and the like are plain keys; deep nesting does not overflow the stack.
  - **Shape shared with T-016:** `LockedPackage` and `LockfileRead` are in `lockfile.ts`, so the pnpm reader returns the same type. The JSON position helpers stay in `runtime-sources.ts` (`objectMembers` and `skipSpace` are exported, and `objectMembers` also reports where each key starts); a shared module can wait for a third user.
  - **`hasInstallScript: false` cannot say "this format records no install-script flag"** (npm lockfileVersion 1, perhaps pnpm 9). T-016 and T-020 must add that signal, since T-020's done-when asks for a diagnostic.
  - **Dependency:** `fast-check` 4.10.2 as a dev dependency (ADR-007 intended it for T-015); it adds `pure-rand` 8.4.2, and neither has install scripts. It runs with random seeds and prints the seed of a failure; pin the seed in CI if a surprise red build becomes a problem.
- **Consequences:** T-015b raises discovery's cap to 16 MiB for the known lockfile names (the parser accepts up to 16 MiB; discovery stops at 1 MiB). T-016 returns the same `LockedPackage`. T-019 wires the reader into `scan()`. T-020 reads `line`, `direct` and `hasInstallScript`, and decides on workspace install scripts. Three ideas that touch CI or review configuration are logged in REVIEW-QUEUE, not acted on.

## ADR-024 · Launch moves to Tuesday, Dec 15, with the full scope (2026-11-30)

- **The Dec 15 date is superseded by ADR-034 (2026-12-11):** launch waits for the gate, not a date. The full-scope decision stands.

- **Context:** ADR-013 set launch for Tuesday, Dec 8 and the validation checkpoint for Dec 7. ADR-017 (2026-11-23) made Dec 15 the fallback: if the pace stayed more than 3 days behind, propose moving launch rather than cutting validation. PROGRESS (2026-11-26) recorded the pace at about 1 task a day against the 1.7 needed.
- **Decision (Sreeram, 2026-11-30, confirmed 2026-12-01):** launch moves to Tuesday, Dec 15, 2026 (the ADR-017 fallback). The full scope stays and no quality is cut: the catalog is not trimmed to ten changes, and validation on 10 public repositories still comes first. The validation checkpoint moves from Dec 7 to Dec 14. This supersedes the dates, not the scope decisions, in ADR-013.
- **Consequences:**
  - `docs/BRIEF.md` (line 31 and §7), `docs/SPEC-SCANNER.md`, `docs/TASKS.md`, `docs/ARCHITECTURE.md`, `README.md` and `docs/PROGRESS.md` carry the new dates. The Dec 31 and later checkpoints are unchanged. The packaged Action still follows in the first two weeks after launch.
  - `CLAUDE.md` line 3 says Dec 15 (Sreeram approved the edit on 2026-12-05). `.claude/skills/checkpoint/SKILL.md` line 14 still says Dec 8 and Dec 7 until he approves that edit too (changes under `.claude/` need his explicit approval).
  - The BRIEF §7 "if it isn't" for the Dec 14 checkpoint (cut the catalog to the top 10 changes and ship anyway) stays as the last resort.

## ADR-023 · `engines.node` selects the runtime on hosting platforms (2026-11-27)

- **Context:** on 2026-11-26 Sreeram set a catalog wording rule after a CodeRabbit finding on PR #17: `engines.node` may only be described as allowing or excluding versions, because npm documents it as advisory unless `engine-strict` is set. Claude in the chat, building the validation answer key, found that hosting platforms read `engines.node` to choose the Node.js version (`docs/research/engines-node-selects-runtime.md` on the `research/answer-key` branch). The platform docs were fetched and read on 2026-11-27:
  - **Vercel**, https://vercel.com/docs/functions/runtimes/node-js/node-js-versions: "You can define the major Node.js version in the engines#node section of the package.json to override the one you have selected in the Project Settings". Its table maps `>=22.0.0` to "latest 26.x version".
  - **Heroku**, https://devcenter.heroku.com/articles/nodejs-support: "To specify the version of Node.js to use on Heroku, use the engines section of package.json." Without it, Node.js 26.x is used; wide ranges such as `>= 26.x` are not recommended because they could install a higher version. The page covers "apps using classic buildpacks or Cloud Native Buildpacks"; on the container stack the app "is no longer using a Heroku-curated stack, but instead your own custom container" (https://devcenter.heroku.com/articles/container-registry-and-runtime), so this holds for buildpack deployments.
  - **DigitalOcean App Platform**, https://docs.digitalocean.com/products/app-platform/reference/buildpacks/nodejs/: "You can specify your desired Node.js version in the engines section of package.json." Without it, Node.js 22.x is used. The same page says App Platform "defaults to using a Dockerfile if one is present in the root of the directory or specified in the app spec", so this holds for buildpack deployments.
- **Decision (Sreeram, 2026-11-27):** the 2026-11-26 rule is superseded. A pin selects a runtime. `engines.node` is advisory to npm, but on Vercel and, for buildpack deployments, Heroku and DigitalOcean App Platform it selects the Node.js version for builds and deployments. A catalog entry may say so for a platform whose docs it names and shows (the URLs go in the message, since `sourceUrl` is one URL on the official-host list: CodeRabbit on PR #25, Sreeram's choice), and for anything else says only what npm's docs say; other platforms may also read it. `catalog/README.md` holds the rule.
- **Consequences:** `catalog/README.md`, the messages and header comments of `runtime/below-target` and `runtime/sources-disagree`, SPEC-SCANNER §2.1's first line and one code comment in `runtime-findings.ts` change; the golden reports that embed the catalog text are regenerated. Candidate post-launch rules, logged in REVIEW-QUEUE: a wide `engines.node` range on such a platform, and `.nvmrc` present with `engines.node` absent when a platform is detected (both need platform detection).

## ADR-022 · CLI targets: a default per tool, one target per tool, an incomplete catalog (2026-11-27)

- **Context:** T-033 built `neukee scan`. Three behaviors weren't fixed by the spec: whether a named target removes the Node.js default, whether a tool may have several targets, and what to do with a catalog that loads but lacks a rule the scanner needs. The scanner skips a rule it can't find, so an incomplete catalog would look like a clean repository.
- **Decision (Sreeram, 2026-11-27):**
  - **One target per tool for v0.1.0.** `--target node@24 --target node@26` is a usage error that says to run once per target. (`runtimeFindings` uses one Node.js target; fleet and the audits may want several later.)
  - **A named target replaces the default only for its own tool.** `--target next@16` still checks Node.js against the default `node@26`, with ADR-021's softening, because that Node.js target came from the default.
  - **The report says where each target came from (approved by Sreeram, 2026-11-27: a core type and schema change).** `ScanReport.targets` is a list of `ReportTarget`, a `Target` plus `source`: `"flag"` for a target named with `--target`, `"default"` for one the scanner added. The `Targets` line prints `node@26 (default)` from it, and `runtimeFindings` softens below-target when the Node.js target's source is `"default"`, so there is no separate flag to pass around. `Finding.target` stays a plain `Target`.
  - **`schemaVersion` stays 1.** `source` is a required field, and the compatibility policy would bump the version for that. There is no npm release yet (the pkg.pr.new previews of ADR-019 are per-commit builds, not releases), so no consumer depends on the schema. The exception expires with the first npm release of `@neukee/cli` (ARCHITECTURE §5); after it, a change like this bumps `schemaVersion`.
  - **An incomplete catalog exits 3**, like a missing, broken or empty one, naming the rule ids it lacks (`missingRuleIds` in the scanner).
  - **The catalog ships inside `@neukee/cli`** (task T-033b), so a preview or published install can scan.
- **Consequences:** SPEC-SCANNER §1 and ARCHITECTURE §5 record all of it. ADR-021's "no `--target`" now reads "no Node.js `--target`". The core types, `packages/core/schema/scan-report.v1.json` and the constraint snapshot change in the same PR; the golden reports gain `"source"` in `targets`. T-032's JSON and SARIF output carry the source.

## ADR-021 · Default target node@26 at launch, with a coverage note and a softened below-target (2026-11-25)

- **Context:** Node.js 26 entered Active LTS on 2026-10-28 and Node.js 24 moved to Maintenance LTS on 2026-10-20 (the official release schedule). The scanner's default target was `node@24`. But v0.1.0 has no rules for APIs removed in Node 23 to 26 (T-024 and T-025 are post-launch, ADR-013), and an implicit target would make `runtime/below-target` flag every repository on a supported LTS.
- **Decision (Sreeram, 2026-11-25):**
  - **The default target is `node@26`** (and the latest supported major of each detected framework, as before). SPEC-SCANNER §1.
  - **Coverage note.** Every report says plainly that v0.1.0 checks which Node.js version runs where, not your code for APIs removed in Node 23 to 26, and that those rules come after launch. The renderers and the CLI (T-031, T-033) print it.
  - **Softened below-target, exactly:** when the Node.js target came from the default (no Node.js `--target`), `runtime/below-target` is `info` if the declared line has at least 12 months of support left from the scan date (`scannedAt`), and `warning` if it has less. An explicit `--target` is never softened. Its catalog severity is `warning`. On 2026-11-25 that makes Node 24 `info` and Node 22 a `warning`. Fixtures: 24 (info), 22 (warning), and 22 with `--target node@26` (warning).
  - **T-024 stays where it is.** The `/checkpoint` on Saturday, Nov 28 decides whether it moves up.
- **Consequences:** `runtimeFindings` reads the Node.js target's `source` (`"default"` softens below-target; ADR-022), and T-033 sets it. T-031 and T-033 print the coverage note.

## ADR-020 · Runtime findings: per-package scope, ungated catalog entries, semver (2026-11-25)

- **Context:** T-014 turns T-010's Node.js version declarations into findings. Three questions came up: how monorepos scope `runtime/sources-disagree`, how rules that aren't tied to a release fit a catalog whose entries all need `applies.introducedIn`, and how to check a pin against an `engines.node` range.
- **Decision (Sreeram, 2026-11-25):**
  - **Scope per package, never across packages.** A package is any folder with a `package.json`, the root included. Pins are `.nvmrc`, `.node-version` and `volta.node`; `engines.node` is a range. A package's `.nvmrc` or `.node-version` is its own, else the nearest in a parent folder, the way nvm resolves `.nvmrc`. `volta.node` applies to its own package only (Sreeram, 2026-11-25): Volta's docs say a nested package shares a root pin only through `"extends"`, which isn't followed yet, so such a package gets no Volta pin rather than a wrong one. A package disagrees when two applicable pins name different majors, or an applicable pin is outside its `engines.node`. Majors only; `lts/*` never disagrees. Each declaration says which folders it covers, so Dockerfiles (their own folder) and GitHub Actions (repo-wide unless `node-version-file` says otherwise) plug in later without rework. No special cases for `examples/` or `fixtures/`; T-050 shows whether they're noisy. Details in SPEC-SCANNER §2.1.
  - **`applies.introducedIn` is optional** (amends ADR-014). Without it a rule has no version gate. The three runtime rules are ordinary catalog entries with sources and positive and negative fixtures.
  - **`semver`** joins the scanner for range checks (`intersects`, `gtr`), as ADR-004 allows. Sreeram approved adding it.
  - **`docs.npmjs.com` becomes an official host** (amends ADR-014). `runtime/sources-disagree` cites npm's `engines` documentation, because Node's own docs don't describe the field.
- **Choices in T-014, for review:**
  - severities: all three are `warning`; `runtime/below-target` softens to `info` under the default target (ADR-021);
  - runtime findings need a `node` target;
  - end-of-life is dated by the date in the report's `scannedAt` against the official release schedule (copied into `packages/scanner/src/node-releases.ts` with its source), so a scan is deterministic for its date; `runtime/end-of-life` cites https://nodejs.org/en/about/eol;
  - an `engines.node` range is "below the target" only when every version it allows is.
- **Consequences:** T-011 and T-012 add their sources by extending the declaration's `source` and its coverage; the compiler flags every switch to update. T-030 assembles these findings into the report.

## ADR-019 · Continuous preview packages with pkg.pr.new (2026-11-24)

- **Context:** reviewers and design partners need to try a pull request's build without cloning the repo, and nothing goes to npm before v0.1.0 (ADR-009, T-055). pkg.pr.new publishes npm-compatible preview packages to its own URLs, not to npm.
- **Decision:** `.github/workflows/pkg-pr-new.yml` publishes `@neukee/core`, `@neukee/scanner` and `@neukee/cli` on every pull request from this repository and every push to `main`. The three packages drop `"private": true`, because pkg.pr.new skips private packages; the root stays private. They gain `repository`, `homepage` and `bugs` fields, which `--compact` URLs and npm provenance both need. `pkg-pr-new` is a root dev dependency pinned to an exact version, so the lockfile carries its integrity hash.
- **Safety:** fork pull requests are skipped, so nobody else's code becomes installable under the neukee/neukee name. The workflow's token is read-only; the pkg.pr.new GitHub App posts the comment. Accidental npm publishing stays blocked by 2FA and by having no npm token anywhere (ADR-009).
- **Consequences:** previews install from URLs like `https://pkg.pr.new/neukee/neukee/@neukee/cli@<sha>`; after the packages exist on npm, `--compact` shortens them on its own. One manual step: install the pkg.pr.new GitHub App on neukee/neukee.

## ADR-018 · Lead offer, audit pricing, pitch and market stance (2026-11-23)

- **Context:** the brief priced the audit as an assumption ($300–1,500) and listed competitors without a clear stance on each. NodeSource and the OpenJS Foundation give Node.js-only upgrade assessments for free and sell a paid blueprint from $2,499, so Node.js end-of-life alone is not a strong headline.
- **Decision (Sreeram, 2026-11-23):**
  1. **Lead offer:** a Next.js 16 upgrade audit that includes the Node.js runtime. Node.js end-of-life is supporting urgency, not the headline.
  2. **Audit:**
     - list price $800, and $400 for the first 5 founding audits;
     - payment on delivery, and free if nothing is actionable;
     - delivered from the report the customer generates locally, with no access to their repository.
  3. **Subscription:** per-organization size tiers, never per repository.
  4. **Pitch pillars:**
     - sourced findings, each with a file and line;
     - nothing leaves the customer's machine;
     - we never sell the fix;
     - a dated report the customer can show auditors.
  5. **Proof before claims:**
     - publish measured precision and recall from the answer-key repositories;
     - benchmark NodeSource's CLI on the same repositories before making any comparison.
  6. **Market stance:**
     - NodeSource is the free floor plus paid services (the OpenJS LTS Upgrade program);
     - Speedscale is the engine's competitor (behavioral diffs on PRs);
     - HeroDevs and TuxCare are adjacent (extended support);
     - Codemod is a complement: we link the official fix;
     - staffing firms are a post-launch channel, with per-audit pricing and never referral fees;
     - a later option is to become an OpenJS upgrade-program partner.
- **Consequences:**
  - BRIEF §5 (decisions in force) and §6 (market table) carry these.
  - Public comparisons wait for measured precision and recall, and for the NodeSource benchmark on the same repositories.
  - The thin path's findings feed the answer-key repositories. They are kept outside this public repository until Sreeram decides to publish them.

## ADR-017 · Launch scope trim; Dec 15 fallback (2026-11-23)

- **Context:** at the 2026-11-23 wrap, 26 tasks remained to T-055 with 14 days to the Dec 7 checkpoint: about 1.9 a day needed, against a recent pace of 1–1.5.
- **Decision (Sreeram, 2026-11-23):**
  - **Moved to Phase 5 (post-launch):** T-013 (deployment config runtime sources), T-035 (performance benchmark) and T-036 (network-free CI job). T-014 then depended on T-011 and T-012 only (superseded the same day by the thin path below: T-014 depends on T-010).
  - **T-027 (MergeWarden comparison)** moves to the strategy chat; it is no longer a repo task.
  - **Added:** T-005c, a scan-wide `.gitignore` matching budget (worst case under 10 s, fail open with one diagnostic), right after T-005b.
  - **README (GitHub kit):** the runtime row drops "Vercel, Netlify, Serverless and AWS SAM config". Deployment config joins the post-launch roadmap line.
  - **If the `/checkpoint` after T-005b still shows more than 3 days behind,** propose moving launch to Tuesday, Dec 15, rather than cutting validation.
  - **Added 2026-11-24 (Sreeram):** T-005d, dropped negations fail open, after the thin path. It must not delay T-010.
  - **Thin end-to-end path first (Sreeram, 2026-11-23, later the same day):** after T-005b and T-005c, build T-010 → T-014 → T-030 → T-031 → T-033, each scoped to what the path needs. T-014 works from T-010's sources (T-011 and T-012 plug in later, and T-011 carries the Dockerfile check), T-030 assembles runtime findings without T-019, and T-033 leaves JSON and SARIF to T-032. Goal: by Saturday, Nov 28, `neukee scan` runs on a real public repository and prints a real finding. The remaining detectors follow in their existing order. Same gates on every task. Guardrails: T-014 and T-030 follow ARCHITECTURE's full interfaces, implementing only what the path needs; the date moves if a gate fails; every real-repo finding must be one the maintainer would agree with, with false positives and negatives logged in `docs/VALIDATION.md`; nothing is published before the launch scope is done.
- **Consequences:**
  - Launch targets 4 (speed and memory) and 5 (zero network calls: a CI job in addition to the unit-test guard) are measured after launch. The unit tests still block the network in every test run.
  - 23 tasks remain to launch: T-005b to T-055 less the four above, plus T-005c.

## ADR-016 · Speedrun workflow: standing merge approval, two tasks in flight, docs-sync, model routing (2026-11-23)

- **Context:** each merge waited for Sreeram, tracking docs in every task PR conflicted between PRs, and every review ran on Opus. ADR-010's loop was too slow for the Dec 7 checkpoint.
- **Decision (Sreeram, 2026-11-23):**
  - **Standing merge approval** for every task PR when all of these hold:
    - the 4 verify jobs and the quality job are green;
    - CodeRabbit reviewed the latest commit and every thread is resolved;
    - the reviewer's **PASS** verdict is quoted in the PR, with the SHA it reviewed, and that SHA is the head (a CHANGES REQUIRED verdict blocks the merge until a new review of the head passes): any commit after a PASS gets its own reviewer run on just those commits (Opus for a foundational task or a change to matching logic, Sonnet otherwise; Sreeram, 2026-11-24), and the new verdict is quoted with the new head SHA (Sreeram, 2026-11-23);
    - the four-line check shows no core type or schema change, no new dependency, and no CI, workflow, permission or security-model change.
      Anything else: stop and ask. Squash-merge with the PR title in Conventional Commits form.
  - **At most two tasks in flight:** one building and one in review, in separate worktrees. Never two building at once.
  - **Daily docs-sync PR:** task PRs don't touch `docs/PROGRESS.md`, `docs/TASKS.md` or `docs/REVIEW-QUEUE.md`; ADRs stay in the task PR. Resume-here updates go on the day's `docs-sync/YYYY-MM-DD` branch, pushed after each update and merged at `/wrap` under the docs-only rule.
  - **Model routing:** the reviewer subagent defaults to Sonnet. Foundational reviews (hostile-input parsing: T-005b, T-005c, T-015, T-016, T-021) pass Opus explicitly. The reviewer's scope is the diff, the task and the spec sections it touches.
  - **Rule changes need explicit approval:** changes to `CLAUDE.md` or anything under `.claude/` (agents, skills, hooks, settings) always need Sreeram's explicit approval, even in a docs-only or docs-sync PR. He approved the rule changes in PR #10, all requested on 2026-11-23.
- **Consequences:** CLAUDE.md ("How to work", "Merging") and `.claude/agents/reviewer.md` carry these rules. This amends ADR-010: merges no longer wait for Sreeram when the conditions hold.

## ADR-015 · Our own .gitignore matcher; caps; symlinks never followed (2026-11-23)

- **Context:**
  - T-005 discovery must apply `.gitignore` files from scanned repositories, which are hostile input (ARCHITECTURE §7). ADR-004 allowed the `ignore` package for this, but `ignore` compiles each rule into a backtracking regular expression. A rule like `*a*a*a*a*a*a*a*a*b` can take seconds against a short name.
  - Copilot's first version hand-wrote a matcher without recording why. It was quadratic on `**` chains (a 1 MB rule ≈ 95 s per file), mishandled anchored wildcards, and scored 46% on mutation testing.
- **Decision (Sreeram, 2026-11-23):**
  - **Own matcher** (`packages/scanner/src/gitignore.ts`, T-005a):
    - rules are parsed once into tokens, with no regular expression built from rule text;
    - matching works on UTF-8 bytes, like git;
    - a segment match backtracks only to the last `*`, and a path match is a segment DP that stops once nothing is reachable;
    - rules are tried last to first (the last match decides), and an anchored rule whose depth can't fit the path is rejected at once;
    - repeated `**` segments collapse at parse time, each run keeping the fewest folders it needs;
    - classes are 256-bit sets.
      The semantics are git's (wildmatch), and tests compare the matcher with a table generated once from real git. **ADR-004 is amended:** `ignore` is not used for scanned input.
  - **Caps, fail open:**
    - a rule line over **1 KiB** is dropped;
    - a `.gitignore` over **64 KiB** is skipped;
    - at most **2,000 rules** are in force at once.
      Anything over a cap is skipped with a diagnostic naming the file, and the scan continues. It may then scan a few more files, which is the safe direction.
  - **Work budget per path (added 2026-11-23 after the reviewer measured 3–19 s per path for segment-heavy rules at the caps; confirmed by Sreeram, 2026-11-23):** each path gets **1,000,000 matching steps** (name bytes compared plus path positions tried). If the rules haven't decided by then, the answer is "too-costly": the path stays in the scan and T-005b reports it (fail open). The caps alone don't bound the work, because the cost multiplies rules × rule length × path length.
    - Measured on a development Mac, 2,000 rules at the caps: the worst hostile shapes take about 6–10 ms per path, then answer "too-costly". A heavy real-world `.gitignore` (2,000 varied rules) takes about 1.2 ms per path and never reaches the budget.
    - So a hostile repository costs at most about 10 ms per file and folder: about 100 s for 10,000 paths. T-005c adds a scan-wide budget (below).
  - **Work budget per scan (T-005c; Sreeram asked for a worst case under 10 s, fail open with one diagnostic, 2026-11-23):** a whole scan gets **200,000,000 matching steps**, and each path draws its share (at most the per-path 1,000,000) from it.
    - Every piece of work is charged at about its measured cost: reading the path and resolving each `.gitignore` base (path length plus 16 per segment), each rule tried (4), each DP row allocated (8), and parsing each `.gitignore` (48 per byte, which covers the costliest parse shape measured: long runs of `/`).
    - Measured on a development Mac, every tested matching shape spends the whole budget in 1.2–2.3 s, and every tested parsing shape in under 1.4 s (one-character rules, unsupported classes, slash runs, segments, escaped slashes, class ranges). The shapes are T-005a's hostile ones plus short anchored rules, one `.gitignore` in each of 400 nested folders, and `!*` as the last rule. These are measurements of the tested shapes on one development machine, not a guaranteed bound: an untested shape or a slower machine may take longer. A test scales a slice of each shape up to the full budget and fails above 10 s, so CI checks the bound for every tested shape.
    - Once the budget is spent, the rest of the scan applies no `.gitignore` rules and parses no more `.gitignore` files (fail open), and one diagnostic names the path where it ran out.
    - **A `.gitignore` that can't be applied** (over 64 KiB, unreadable, or past the rules-in-force cap) might have re-included files that a parent rule ignores. So its folder and everything below apply no inherited rules either (fail open; CodeRabbit on PR #10).
    - **A dropped negation (T-005d; Sreeram, 2026-11-24):** a `!` line the parser drops (a POSIX class, an unclosed class, a trailing backslash, over 1 KiB, or a NUL byte) might have re-included files that an earlier rule ignores. So a `.gitignore` with one is treated like one that can't be applied: neither its own rules nor the inherited ones apply in its folder and below (fail open), and a diagnostic names the first such line. A `.gitignore` further down still applies its own rules, which git ranks above these. A line containing a NUL byte counts as dropped (Sreeram, 2026-11-29): git reads a rule only up to its first NUL, so `!1.js<NUL>junk` re-includes `1.js` there, while the scanner would have kept the whole line as a rule that never matches. A dropped line that doesn't start with `!` (an escaped `\!` is a literal `!`) changes nothing beyond its own diagnostic.
    - **The bar (Sreeram, 2026-11-23):** a large real-world `.gitignore` of 300 varied rules never runs out on a 25,000-path repository (measured: it lasts 27,808 paths; the test counts files only, while a real scan also pays for folders and nested bases). In the tested workloads (paths of about 50–60 bytes and 5–6 segments), a typical 15-rule file never runs out on 100,000 paths, and an extreme 2,000-rule file runs out after about 4,400 paths and then fails open. These are measurements of that workload, not guarantees: the charge grows with path length, so a repository of very long paths spends the budget sooner, even with few rules.
  - **Symlinks are never followed**, inside or outside the root. Each one is reported as skipped with a diagnostic. This is simplest and safest for v0.1, and can be revisited after launch.
  - **File size caps: a second cap for known lockfiles (T-015b; Sreeram, 2026-11-29, from session 2's T-015 notes):** discovery's 1 MiB cap per file skipped real lockfiles, while `readNpmLockfile` (ADR-025) accepts up to 16 MiB. The three names `package-lock.json`, `npm-shrinkwrap.json` and `pnpm-lock.yaml` are read up to 16 MiB. The name is the directory entry's own: not its path, its case or its content, so a file only looks like a lockfile by being called one at any depth. Every other file keeps 1 MiB. A lockfile over 16 MiB is skipped, counted, and reported as a warning. So is a `package.json` over 1 MiB, matched on the entry's own name like the lockfiles (Sreeram, 2026-12-05: it hides `engines.node`, `volta.node` and the dependency ranges); any other oversized file is only counted (an oversized `.gitignore` has its own warning). `readFileOnce` checks the size after the identity and containment checks, so a parent folder swapped for a link can never make the size of a file outside the root show up as a warning (found by the Opus review of `e43218b`). A folder or a symlink with a lockfile name behaves as before. Session 2's measurements at the parser's cap: 252,000 realistic installs parse in 0.47 s, an adversarial file (1.38 million short names declared from an 8-level folder) in 5.5 s (0.35 s at 1 MiB), and `JSON.parse` peaks near 380 MB for a realistic 16 MiB lockfile and 1.25 GB for 16 MiB of nested brackets. The scan streams files, so only one lockfile is in memory at a time.
  - **Deliberate differences from git:**
    - POSIX classes (`[[:digit:]]`) aren't supported: any `[:` inside a class drops the rule with a problem (even `[[:x]`, which git reads as a plain class), and the file stays in the scan;
    - a `/` inside a class (`a[!/]b`, `[a/]b`), which git accepts, makes the class read as unclosed, so the rule is dropped with a problem;
    - matching is case-sensitive, while git defaults to case-insensitive on macOS and Windows;
    - unclosed classes and trailing backslashes match nothing, as in git, but are reported as problems.
- **Consequences:**
  - T-005 splits into T-005a (the matcher) and T-005b (the walker, the safe reader and the scan wiring; PR #8 reworked), to stay near the size guideline and to test the matcher alone.
  - The generator script lives in `fixtures/gitignore/`. Rerun it when git's behaviour is in question.

## ADR-014 · Catalog layout and loader rules (2026-11-22)

- **Context:** T-003 builds `loadCatalog`. The task says "id matches file path", and catalog/README.md had suggested `catalog/<tool>/<name>.yaml`. With that layout one id could live in two folders, and `node24/x` and `node26/x` would collide. The reviewer subagent also found that the loader crashed on one bad file and that a runtime check for fixture folders would fail in the npm package.
- **Decision:**
  - **Path = id:** an entry lives at `catalog/<id>.yaml` (`catalog/next16/sync-request-apis.yaml`). Duplicate ids are impossible, and ids with three or more segments map to nested folders.
  - **Official hosts:** `nextjs.org`, `nodejs.org`, `react.dev`, `www.prisma.io`, and `docs.npmjs.com` (added by ADR-020 for npm's `engines` documentation). Adding a host needs a line in this ADR, approved through its PR. The check uses the URL API, no regex (Sreeram, after a CodeQL alert on the old regex):
    - https only, with no username, password or port;
    - the hostname must equal an official host exactly;
    - the URL must already be canonical (`new URL(v).href === v`), because the parser silently strips whitespace, drops an explicit `:443` and lowercases the host. So an uppercase host is rejected, not normalized.
  - **Closed fields:** unknown keys are errors. Required: `id`, `title` (one line), `applies.tool`, `applies.introducedIn` (`x.y.z`), `severity`, `detector`, `message`, `sourceUrl`, `fixtures.positive`, `fixtures.negative`. Optional: `fix`.
  - **Fixtures:** the loader checks that both paths sit under the top-level `fixtures/` folder. The real-catalog test checks that the folders exist, because the npm package ships the catalog without fixtures.
  - **YAML as untrusted input:**
    - The catalog is ours, but the guards cost little: core schema only, and any parser warning is fatal, which rejects custom tags (`!!js/function`, YAML 1.1 `!!binary`) and merge keys.
    - The library caps aliases, which stops alias bombs.
    - Files over 64 KiB are rejected, symlinks are not followed, and the extension must be lowercase `.yaml`.
  - **One bad file never stops the load.** It becomes one error naming the file (the first problem found), and the other entries still load. Entries are sorted by id and errors by file.
  - **Everything under `catalog/` is an entry,** so other data, such as Node release dates for T-014, lives elsewhere.
- **Consequences:**
  - catalog/README.md and ARCHITECTURE §3 and §6 describe the new layout.
  - ARCHITECTURE §6's example is now the real entry, whose text was checked against the Next.js 16 guide.
  - T-014 picks a location outside `catalog/` for release data.
- **Declined (Sreeram, 2026-11-22):** CodeRabbit's file-swap race (TOCTOU) hardening for the catalog: reading from the checked file descriptor and re-checking folders before descending. Catalog files are trusted package content, and exploiting the race needs write access to the package folder, which already allows editing the entries. The same defenses are required where they matter, for scanned files in T-005 (ARCHITECTURE §7).
- **Confirmed by Sreeram (2026-11-22):**
  - The `catalog/<id>.yaml` layout. The loader rejects an entry whose id doesn't match its path; that same rule makes duplicate ids impossible, and a test pins it.
  - The fixture check in a test. Every entry needs a non-empty positive and negative fixture folder; the check runs in CI through `pnpm verify`.
  - 322 source lines for T-003.

## ADR-013 · Launch scope and date: Option A, launch Tuesday Dec 8 (2026-11-22)

- **Context:** at the 2026-11-22 wrap, 33 tasks remained up to the Dec 5 validation checkpoint, with 13 days left. The measured pace was about 1 task per session. The full plan didn't fit.
- **Decision (Sreeram, 2026-11-22): Option A, with three changes.**
  1. **Keep a minimal native-addon detector (T-020).** Flag dependencies that build native code at install time, from the lockfile's install-script flags only, with no version table and no network lookups. It's the headline finding in the outreach pitch.
  2. **Defer the packaged GitHub Action (T-040).** At launch the README ships a copy-paste workflow that runs the CLI and uploads SARIF to GitHub code scanning (T-054).
  3. **Launch moves to Tuesday, Dec 8.** The validation checkpoint moves to Dec 7.
- **Moved to "Phase 5 — Post-launch (first 2 weeks)"**, in this order:
  1. Yarn v1 lockfiles (T-017).
  2. Node 26 rules (T-024, T-025). T-025 also carries the `node24/*` and `node-any/md4-hash` rules, so they move too.
  3. Packaged GitHub Action (T-040).
  4. Yarn Berry (T-018).
  5. Nightly corpus job (T-037).
  6. Fleet mode (T-034).
  7. Change-signature schema (T-006).
  8. Also deferred under Option A, so last: Next 15 fetch caching (T-026) and the mutation-score target (T-038).
     T-056 (UpgradeBench, due Apr 30) moves to its own phase after these, so `/next` doesn't pick it first.
- **Kept before launch, though Option A didn't list them:**
  - T-027 (MergeWarden comparison): the brief says to do it before launch.
  - T-035 (performance benchmark): launch target 4.
  - T-036 (network-free CI check): launch target 5.
- **Security review (T-052):** no longer blocks launch. It reviews the packaged Action too, so it follows T-040, and it's due by Mar 31 (brief §7). It moves; it isn't cut.
- **Consequences:**
  - 27 tasks remain to launch, 23 of them by the Dec 7 checkpoint: about 1.5 tasks a day.
  - A repo with `yarn.lock` gets a diagnostic and falls back to `package.json` ranges until T-017 (noted on T-019).
  - The brief (v1.4), PROGRESS, TASKS, SPEC-SCANNER §4, ARCHITECTURE, README, WORKFLOW and the `/checkpoint` skill carry the new dates.
  - The first `/checkpoint` after T-005 re-measures the pace.

## ADR-012 · Quality bar for every change (2026-11-22)

- **Context:** AI writes both the code and the tests here (ADR-007). T-002 showed how easily scope, size and cleverness grow: a validator, tests that derive from the schema, and edits to eight other tasks. The scanner also reads untrusted repos, so every reader is an attack surface.
- **Decision (Sreeram, 2026-11-22):** CLAUDE.md gets a "Quality bar (non-negotiable)" section:
  - the simplest code that passes the tests, with no abstraction or option before a second real use;
  - one task per PR, under about 300 source lines (tests and fixtures excluded);
  - Node's standard library first;
  - no `any`, no non-null `!`, no unchecked `as` (validate at the boundary), and exhaustive switches. The one narrow exception: a cast is allowed only for a file bundled in our own package and covered by a test that pins its exact shape. Never for scanned input, user config, environment variables or anything read at runtime from outside the package;
  - every scanned file treated as hostile: size cap, no symlinks out of the root, no `eval` or dynamic import, YAML without custom tags, linear-time regexes, and tests for malformed, empty, huge and CRLF input;
  - every bug fix starts with a failing test;
  - tests check behavior, not internals;
  - fixtures live only in the top-level `fixtures/` folder, and the reviewer flags fixtures anywhere else.
- **Enforcement:**
  - Biome makes `suspicious/noExplicitAny` and `style/noNonNullAssertion` errors, so `pnpm verify` and CI fail on them. A probe file containing both was rejected.
  - The rest is checked by the reviewer subagent (`.claude/agents/reviewer.md`, check 9) on every task, before the PR.
- **Existing code:** no Biome violations.
  - The unchecked `as` in `validateWithSchema` was removed; it now takes a typed `SchemaNode`.
  - One cast uses the exception, documented in place: `JSON.parse(...) as SchemaNode` for the bundled `scan-report.v1.json`. It meets both conditions: the file ships in `@neukee/core`, and `validate.test.ts` pins its exact shape (keywords, types, formats, value shapes, and the constraint snapshot). Sreeram chose to keep it (2026-11-22).
  - `value as ScanReport` in `validateReport` follows full validation, which is the allowed boundary pattern.
- **Consequences:**
  - Some tasks will need splitting to stay under about 300 source lines; the reviewer says how.
  - Snapshot and schema rules (ADR-011) are unchanged.

## ADR-011 · Report schema v1: strict validator, deterministic report, compatibility policy (2026-11-22)

- **Context:** T-002 adds the hand-written JSON Schema for `ScanReport` and `validateReport`. ARCHITECTURE §5 gives field types only. The task doesn't say how strict the schema is, what the validator returns, how the schema ships or evolves, or how findings are fully ordered. A schema that accepts anything the types allow would let absolute paths, control characters from untrusted file names, or typos reach reports, terminals and PR comments unnoticed.
- **Decision: the report is deterministic** (Sreeram, 2026-11-22).
  - `stats.durationMs` is removed from the type and the schema. It changed on every run, which broke SPEC-SCANNER target 6 (byte-identical output except `scannedAt`). `stats` now holds counts only.
  - Timing may come back later behind an opt-in flag (T-033).
  - v1 has never been published, so it changes in place. Under the compatibility policy below, the same removal after release would bump `schemaVersion`.
- **Decision: findings have a total order** (Sreeram, 2026-11-22). §4 listed four keys. `compareFindings` now breaks every tie. The sort keys come first, in Sreeram's order: severity, first location's file, line, column (absent sorts first), `ruleId`, `target.tool`, `target.version`, `message`. CodeRabbit showed that findings differing only in `title`, `fix`, `sourceUrl` or a later location still tied on those eight. So the remaining fields follow, in this order: `title`, `fix` (absent first), `sourceUrl`, then every location element by element (a shorter list first). The comparator returns 0 only for findings equal in every field. Text compares by code unit, never by locale. `target.version` compares as text (`"16"` sorts before `"9"`); the order only has to be stable, not semantic. Text comparison is plain code-unit order (`a < b ? -1 : a > b ? 1 : 0`), never `localeCompare` or `Intl.Collator`, which vary by locale and ICU version across Linux, macOS and Windows. A test shuffles 288 findings 100 times with a seeded generator and always gets identical output. 32 of them tie on all eight keys and differ only in the late keys.
- **Decision: what a valid v1 report is.** Everything below goes beyond §5.
  - Every object is closed (`additionalProperties: false`). This is our validator's check on our own output; consumers ignore unknown fields (compatibility policy).
  - Report paths (`Location.file`, `Diagnostic.file`) are canonical repo-relative paths. They never take an absolute, drive-letter, `scheme:`, backslash, `.`/`..`, empty-segment, trailing-slash, control-character (C0, DEL, C1) or bidi-override form. Repos are untrusted, and these characters can disguise a file name in terminal output or PR comments. Directory locations have no trailing slash (`app/@modal`).
  - `line` and `column` are 1-based integers, with columns in UTF-16 code units (JavaScript string indexes, editors).
  - `sourceUrl` is an https URL with a dotted host name, an optional port of 1–65535 with no leading zero, then an optional path, query or fragment. Userinfo and whitespace are rejected.
  - `title` is one line. Required strings are non-empty.
  - `ruleId` follows the catalog id grammar `^[a-z0-9][a-z0-9.-]*(?:/[a-z0-9][a-z0-9.-]*)+$`: lowercase, at least two segments.
  - `scannedAt` is RFC 3339 with a time zone (offsets up to ±14:00), and its date exists.
  - `root` is the literal `"."`. ARCHITECTURE §5 said `string`; the code has said `"."` since T-000, so the doc now matches.
  - `locations` may be empty, for repo-wide findings.
- **Decision: how `validateReport` works.**
  - No dependency (ADR-004). It interprets only the subset of draft 2020-12 the schema uses, with standard semantics: keywords next to `$ref` apply, and object keywords apply to any object.
  - It deviates from JSON Schema in one place, on purpose: it asserts `format: "date-time"` instead of treating it as an annotation, because a report must hold real values. Other formats are ignored. Tests fail if the schema uses a keyword, type or format outside `SUPPORTED_KEYWORDS`, `SUPPORTED_TYPES` or `SUPPORTED_FORMATS`.
  - It returns `{ valid: true, report }` or `{ valid: false, errors }`, and collects every error rather than stopping at the first.
  - Each error is `{ path, message }`. The path looks like `report.findings[0].severity`, and the message is a full sentence naming what was expected and what was found.
  - Errors follow schema order. Unknown keys and `additionalProperties` entries are checked in sorted order, so the output doesn't depend on input key order.
  - Values and keys in messages and paths are cut at 60 code points. Two very long keys that share their first 60 can therefore give the same `path`.
  - Every pattern must run in linear time on hostile input: no nested ambiguous quantifiers. Each was timed on 100k-character input.
- **Decision: how the schema ships and changes.**
  - The schema is published with `@neukee/core` (`files`) and exported as `@neukee/core/schema/scan-report.v1.json`.
  - `validateReport` reads it from disk relative to its own module, lazily, on the first call.
  - **Compatibility policy** (Sreeram, 2026-11-22; replaces "every change means v2"):
    - Within `schemaVersion: 1` we may add optional fields. Consumers must ignore unknown fields.
    - Removing, renaming or retyping a field, changing its meaning, or making an optional field required bumps `schemaVersion`.
    - Our validator stays strict (closed objects). Any addition updates the schema, the types and the tests in the same PR.
    - Every schema change needs an ADR, breaking or not.
  - A snapshot of every constraint (`packages/core/src/__snapshots__/validate.test.ts.snap`) fails until a schema change is made on purpose.
- **Consequences: later tasks were edited in this PR so the rules are where they'll be read.**
  - T-003: the catalog `id` uses the same grammar, shared from core.
  - T-004: normalization replaces `scannedAt` with a fixed value (`1970-01-01T00:00:00Z`) instead of removing it, so normalized reports still validate. `durationMs` no longer exists. This changes T-004's original wording.
  - T-005: a path that fails the `RepoPath` pattern is skipped with a diagnostic that has no `file`.
  - T-021: columns are 1-based UTF-16 code units.
  - T-031: renderers neutralise control and bidi characters and escape markdown in any repo-derived text. Markdown (Sreeram's paste test through GitHub's Markdown API, 2026-11-27): backslash escapes and HTML entities don't stop a mention, an issue link, an emoji or a mailto link, so values (paths, versions, rule ids, targets) are code spans, and prose gets an empty `<span></span>` right after every `@`, `#` and emoji colon (an empty HTML comment fails inside table cells). No zero-width characters, which break copying package names. The output therefore holds raw HTML, which a strict CommonMark viewer shows literally, and `a:b:c` becomes `a:<span></span>b:c` because `:b:` looks like an emoji name.
  - T-032: SARIF sets `columnKind: "utf16CodeUnits"` explicitly, and needs a fallback location for findings with no `locations` if GitHub requires one.
  - T-034: fleet JSON wraps each report as `{ repo, report }`.
  - T-040: if the Action calls `validateReport`, its bundle ships `schema/` beside it.
  - T-033: a timing report, if it returns, sits behind an opt-in flag and stays out of the default JSON.
- **Confirmed by Sreeram (2026-11-22):** columns in UTF-16 code units, https-only sources, and lowercase rule ids (`node26/slowbuffer`, `native/node-rs-bcrypt`).

## ADR-010 · Claude runs the PR loop; Sreeram approves merges (2026-11-22)

- **Context:** after T-001, `main` is protected by a ruleset (PR required, `verify` and `quality` checks required, no force pushes). Having Sreeram push every task branch and open every PR by hand slows each task without adding safety, because nothing reaches `main` without a green PR and his merge.
- **Decision:** at the end of every task Claude runs `pnpm check:all`, pushes the task branch, opens the PR (`gh pr create --fill`), requests CodeRabbit, watches the checks, and fixes CI failures and real review findings. Merging still needs Sreeram's explicit yes every time. (Amended 2026-11-22, see CLAUDE.md "Merging": he may approve a specific PR in advance, and a PR that changes only Markdown docs or code comments merges without asking.) Pushing to `main`, force-pushing, deleting branches and publishing still need it too. The merge question names both actions (merge, then delete the task branch), so one yes covers both. `.claude/settings.json` pre-approves exactly one push command, `git push -u origin HEAD`, with no wildcard. It's used for the first push and every fix push, so it works whatever the local `push.default` is. Every other push form (deleting, mirroring, pruning, clustered flags such as `-qd`) falls back to Claude Code's default prompt. A blocklist on top of `git push *` can always be dodged by spelling flags differently, so it isn't used. Force-push patterns stay on "deny" as a backstop, and the ruleset on `main` is the real guard. The `gh pr`/`gh run` read and comment commands are allowed; `gh pr merge` is on "ask".
- **Consequences:** CLAUDE.md's ask-first rule, the brief §8, the `/next` skill and `docs/WORKFLOW.md` now say the same thing. Task branches are public as soon as they're pushed (the repo is public, ADR-005), so the same rule applies as for any public commit: no secrets, ever.

## ADR-009 · npm trusted publishing, no stored tokens (2026-11-21)

- **Context:** npm is retiring tokens that bypass 2FA. Since early August 2026 they can't manage accounts or packages, and npm is targeting January 2027 to remove their direct publishing. Our launch (Dec 6) falls just before that date and every later release after it. A security tool that ships with a stealable publish token undercuts its own pitch.
- **Decision:** release through npm trusted publishing (OIDC) from GitHub Actions. That gives short-lived, per-run credentials and automatic provenance. Never create a 2FA-bypass or automation token. Trusted publishing can't do a package's first publish, so Sreeram publishes v0.1.0 of each package manually with 2FA (T-055), then configures the trusted publisher and sets the package to "require 2FA and disallow tokens".
- **Consequences:** no npm secret in the repo or in GitHub settings. The release workflow needs `id-token: write`. Fallback if trusted publishing breaks: npm's staged publishing, with a human 2FA approval.

## ADR-008 · Name: Neukee, owned by GOkit4dev (2026-11-21)

- **Context:** the working name "Valore" collides with a live US registration for VALORE in Class 9 (software), owned by Agora E-Commerce LLC, registered September 24, 2024. Renaming costs nothing before the repo, npm scope and domain exist.
- **Decision:** the product is **Neukee** (CLI `neukee`, packages `@neukee/*`, export condition `@neukee/source`). The company is **GOkit4dev**, which will own several B2B developer tools over time. Public surfaces (GitHub org, npm scope, domain, site) use the product name, so the company name can change without touching the product.
- **Checks done (2026-11-21):** npm: `neukee` unscoped name and `@neukee` scope have no packages. Web search: no product or company named Neukee found. Not yet done: USPTO and India trademark search (T-053), GitHub org and domain availability (Sreeram).
- **Consequences:** every `valore` reference was renamed. Older artifacts (spec doc, execution plan, CTO brief) still say "Valore"; the brief and the repo are the source of truth.

## ADR-007 · Extra quality gates for an AI-built codebase (2026-11-19)

- **Context:** Claude writes both the code and the tests, and CodeRabbit is also AI, so their blind spots are correlated. A test that passes without checking anything can get past all of them.
- **Decision:** add tools that follow fixed rules. **Stryker** mutation testing (nightly full run; threshold rises to 80% on core and scanner in T-038). **Knip** for unused files, exports and dependencies. **publint** and **Are the Types Wrong** for package correctness (`pnpm pack:check`). **OpenSSF Scorecard**. **Dependabot** for Actions and npm. Every Action is pinned to a full commit SHA with a version comment. **CodeRabbit** reviews every PR with the rules from `CLAUDE.md` (`.coderabbit.yaml`). The dependency-direction rule stays a custom test (T-004) rather than dependency-cruiser, to avoid relying on the TypeScript compiler API that TypeScript 7 removed.
- **Consequences:** `pnpm check:all` = verify + knip + pack:check. CI runs `quality` next to the matrix. Scaffold mutation baseline: 62.9%. `fast-check` (property-based tests) is added in T-015 when the first parser lands.

## ADR-006 · Crowd signatures are opt-in and explicit (2026-11-19)

- **Context:** a future "Behavior Confidence" signal needs data across repos, but ADR-002 promises no network and no telemetry.
- **Decision:** ADR-002 stands for every scan and verification run. If crowd data ships (v1 at the earliest), it is a separate, explicit command that the user runs on purpose. It uploads only hashed change signatures (package, versions, change category, verdict), never code, paths or test names. The signature format is defined now (T-006) so it never needs a breaking change.
- **Consequences:** no silent telemetry, ever. Contributors get crowd data in return (give-to-get).

## ADR-005 · Public monorepo and licenses (2026-11-19; confirmed by Sreeram 2026-11-22)

- **Context:** the scanner is open source anyway; public repos get CodeRabbit, GitHub Actions minutes, CodeQL and Scorecard for free; the engine is the paid product and must not be taken by record/replay competitors.
- **Decision:** the repository is public from day one. `core`, `scanner`, `cli` and the Action are Apache-2.0 (root `LICENSE`, `NOTICE`). The engine package (`packages/engine`, when created) carries the Functional Source License (FSL-1.1, converting to Apache-2.0 after two years): source visible, no competing use.
- **Consequences:** this supersedes "private repo until launch" in T-001 and WORKFLOW. Sreeram confirmed on 2026-11-22: public from day one. If he chooses a closed engine instead, the engine lives in a separate private repository.

## ADR-004 · Allowed runtime dependencies (2026-11-18)

- **Context:** a security tool's dependency tree is part of what buyers review.
- **Decision:** runtime dependencies allowed without a new decision: `oxc-parser`, `yaml`, `semver`, `ignore` (for `.gitignore` matching; amended by ADR-015: not used for scanned input). Anything else needs its own entry: why, maintenance status, install scripts, transitive count.
- **Consequences:** target 9 (< 40 transitive runtime dependencies) stays reachable.

## ADR-003 · The catalog is YAML with mandatory official sources (2026-11-18)

- **Context:** a wrong catalog entry is the fastest way to lose trust.
- **Decision:** one YAML file per entry; `sourceUrl` must be an official source on an allowed domain list; every entry has positive and negative fixtures; tests enforce both.
- **Consequences:** entries are slower to write and much harder to get wrong.

## ADR-002 · Local-first: no network, no server (2026-11-18)

- **Context:** customers will run this on private code; EU buyers and security teams care most about data leaving their network.
- **Decision:** the scanner and engine make no network calls and run only on the user's machine or CI. No telemetry. Enforced by tests.
- **Consequences:** no usage analytics from the product; adoption is measured through npm downloads, GitHub stars and conversations.

## ADR-001 · Stack (2026-11-18)

- **Decision:** TypeScript (strict, ESM), Node ≥ 22, pnpm workspaces, `tsc` builds, esbuild for the Action bundle, Vitest, Biome, oxc-parser, GitHub Actions, Changesets with npm provenance.
- **Why:** the users' own ecosystem; the fewest tools that cover build, test, lint and release; parsing that does not depend on the TypeScript compiler API.
- **Consequences:** contributors need only Node and pnpm.
