# Neukee — project memory for Claude

Working name **Neukee** (trademark check pending; rename in T-053). A local-first verification tool for Node.js and Next.js upgrades. First product: the **scanner** (static analysis, launches when the quality gate of ADR-034 is met; no date). Later: the **engine** (behavioral comparison on the customer's tests).

## Read before working

- `docs/BRIEF.md` — **first, every session.** Who we are (Sreeram + Claude, nobody else), the goal, principles, decisions, dates, and when to stop and ask.
- `docs/ARCHITECTURE.md` — the source of truth for structure, types, security model and quality gate.
- `docs/SPEC-SCANNER.md` — exact scanner behavior and the launch targets.
- `docs/TASKS.md` — the ordered task list. Work only on the task `/next` selects, except that ADR-038's work split overrides `/next` until PR #40 merges: each session takes tasks from its own list.
- `docs/PROGRESS.md`, `docs/DECISIONS.md`, `docs/REVIEW-QUEUE.md` — where things stand, why, and what needs a person.

## Sessions

- **Start:** `/status` (where we stopped, the exact next step, the next date). **Work:** `/next`, repeated. **End:** `/wrap` (updates "Resume here" and the velocity log so any later session resumes exactly here). **Sunday:** `/checkpoint`.
- A date in `docs/BRIEF.md` §7 at risk by more than 3 days: tell Sreeram the same day, with options.
- **Commit on the task branch every time the tests pass,** even mid-task, so no green step is ever lost.
- **When Sreeram says usage is above 80%,** don't start a new task. Commit the current step on its branch and run `/wrap`.
- **Report once a day** (ADR-038): what merged, what is in progress, the launch task count out of 51, and the real `neukee scan` output on an answer-key repository. **Never idle:** if blocked on one task, start another; commit every green step.
- **Speed without mistakes (ADR-039):** the sixteen rules in the section of that name below are not optional.

## Commands

- `pnpm install` · `pnpm verify` (typecheck + lint + tests; must pass before any task is done)
- `pnpm check:all` (verify + `knip` unused code + `pack:check` package correctness; run before opening a PR) · `pnpm mutation` (Stryker; slow, nightly in CI)
- `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm lint:fix`, `pnpm build`
- Tests for one package or file: `pnpm test packages/scanner` (Vitest filters by path)

## How to work (every task)

1. Restate the task's "Done when" criteria in your own words before writing code.
2. Write or extend tests first (fixtures for scanner rules: positive and negative). Run them and see them fail.
3. Implement the smallest change that makes them pass. Stay inside the task's scope.
4. Run `pnpm verify`. Read failures; fix causes, not symptoms.
5. Commit on a branch named `t-XXX-short-name` with message `T-XXX: <what changed>`. Never commit to `main` directly. Commit before the review, so the SHA you quote is exactly what was reviewed.
6. Ask the `reviewer` subagent to review that commit: the diff, the task and the spec sections it touches. It runs on Sonnet; pass Opus for parser code (any code reading untrusted input: lockfile and manifest readers, the parse child process and its limits, AST code, source-file rules), hostile-input readers and matching logic, or when Sreeram asks. Fix what it finds in a new commit, re-run `pnpm verify`, have the reviewer check the new commit, and quote its verdict with the SHA it reviewed in the PR (ADR-016).
7. Put `docs/DECISIONS.md` changes (architecture, schema, dependencies or targets) in the task PR. Updates to `docs/TASKS.md`, `docs/PROGRESS.md` and `docs/REVIEW-QUEUE.md` go on the day's `docs-sync/YYYY-MM-DD` branch, pushed after each update and merged at `/wrap` (ADR-016). Task PRs never touch those three files.
8. Run `pnpm check:all`, push the task branch, `gh pr create --fill`, `gh pr checks --required --watch`; comment `@coderabbitai review` only where "Merging" says CodeRabbit is worth it. Fix CI failures and real findings. Then merge as described in "Merging" (ADR-010, ADR-038).

## Merging

- **Standing approval for task PRs (ADR-016, ADR-038).** Merge without asking when all of these hold:
  - the 4 verify jobs and the quality job are green (a red job that is the known Windows race of T-005e is re-run, never ignored);
  - the reviewer's **PASS** verdict is quoted in the PR with the SHA it reviewed, and that SHA is the PR's head: Opus for parser code (code reading untrusted input: lockfile and manifest readers, the parse child process and its limits, AST code, source-file rules), hostile-input readers and matching logic, Sonnet for everything else. A CHANGES REQUIRED verdict blocks the merge until a new review of the head passes. If any commit lands after a PASS, re-run the reviewer on just those commits and quote the new verdict with the new head SHA;
  - the PR opens with the four-line check below.
    Squash-merge with the PR title in Conventional Commits form. Core type and schema changes, CLI behavior, CI and workflow changes, Action permissions at least privilege, dependencies (an ADR entry first, an exact pin) and snapshot updates (with the reason) are approved in advance by ADR-038; list each in the four-line check.
- **CodeRabbit is opt-in (ADR-041) and gates nothing.** Request `@coderabbitai review` only when a second, independent review is worth its cost: parser code and new file readers, security-sensitive changes (Action permissions, CI and workflows, the child process), or a large diff (over about 300 changed source lines, or several packages). A bump of a parser dependency (`oxc-parser`) counts as parser code; other dependency bumps, docs, comments and test-only changes don't. Never wait for it; a review that arrives is read, and real findings are fixed in the PR, or in a follow-up PR if it has already merged. Its reviews don't block a merge (`.coderabbit.yaml` has `auto_approvals` and `auto_review` off). After a third round of minor findings, log the rest in `docs/REVIEW-QUEUE.md`.
- **A PR that changes only Markdown docs or code comments** (including the daily docs-sync PR) merges under these rules without asking.
- **Changes to `CLAUDE.md` or anything under `.claude/`** (agents, skills, hooks, settings) need Sreeram's explicit approval, even in a docs-only or docs-sync PR. ADR-038 approves in advance the edits that reflect the full-speed build order.
- **Two tasks may build at once** (one per session, ADR-038, until v0.1.0 ships), each in its own worktree; never two builders on the same task.
- **Every task PR's merge request opens with this four-line check:**
  - Tests added for this task: yes/no, how many
  - Files changed outside the task's area: list, or "none"
  - Decisions beyond the spec: list with ADR number, or "none"
  - New dependencies, core type/schema, CI, workflow, permission or security-model changes: list, or "none"
- **Merge only when** the 4 verify jobs and the quality job are green and the reviewer's PASS is quoted on the PR's head SHA (CodeRabbit: see above). Squash-merge and delete the branch (`gh pr merge <n> --squash --delete-branch`), then `git switch main` and `git pull`. Run `gh pr merge` only from the main checkout, never from inside a worktree: `--delete-branch` also removes the merged branch's worktree and its folder.
- **Minor CodeRabbit findings** in docs, comments, tests or tooling: fix them, reply on the thread, and continue under the existing approval. List each one in the merge summary.
- **Findings from CodeRabbit or the reviewer are fixed, tests first** (also product code, core types, security, CI or dependencies), then re-reviewed; only the list in "Rules" below needs Sreeram, and `CLAUDE.md` or `.claude/` edits beyond ADR-038. If you disagree with a finding, reply with the reason.

## Rules (non-negotiable)

- **Never weaken, skip or delete a test to make something pass.** If a test is wrong, fix it in a separate commit and explain why.
- **Never update a snapshot without saying why** in the commit message and PROGRESS.
- **No network access in product code or tests.** No `fetch`, sockets or DNS. Tests block the network on purpose. The one exception is the Action's pull-request comment step (T-040b, ADR-035), which calls the GitHub API with the job's own token, lives only in the Action, and is proven by a guard test to be unreachable from the scanner, the CLI and core.
- **Never run the scanned project's code, scripts or package manager.** The scanner only reads files.
- **No absolute paths, secrets or file contents in reports** beyond the single line that locates a finding.
- **Catalog entries come from official sources only.** Fetch and read the source before writing an entry; paste the exact URL. Never write an entry from memory.
- **New runtime dependencies need a decision** in `docs/DECISIONS.md` first (see ADR-004 for the allowed list).
- **Workspace packages resolve to source through the `@neukee/source` export condition** (tests and typecheck). Never use the `development` condition: bundlers enable it for consumers.
- **Respect the dependency direction:** `action → cli → scanner → core`; `core` imports nothing internal.
- **Deterministic output:** sort findings; no timestamps except `scannedAt`; no `Math.random`.
- **Detectors never throw.** Errors become `Diagnostic` entries; one bad file never stops a scan.
- **Stop and ask the person** only before: publishing to npm or creating a release; force-pushing or rewriting `main`; deleting data, branches with unmerged work or repositories; changing repository visibility or organization settings; anything involving secrets or tokens (the job's own `GITHUB_TOKEN` in T-040b is approved); and `CLAUDE.md` or `.claude/` edits beyond ADR-038. ADR-038 approves everything else in advance. Pushing a task branch and opening, commenting on and watching its PR are routine (ADR-010).

## Quality bar (non-negotiable)

The reviewer subagent checks every item below (ADR-012).

- **Simplest code that passes the tests.** No abstractions, options or extension points until a second real use exists.
- **Small PRs.** One task per PR. Source changes stay under about 300 lines; tests and fixtures don't count.
- **Prefer Node's standard library** to a dependency or hand-rolled helper (and see ADR-004 for runtime dependencies).
- **Types that don't lie:**
  - no `any` (Biome `noExplicitAny`: error);
  - no non-null `!` (Biome `noNonNullAssertion`: error);
  - no unchecked `as`: validate data at the boundary, then let the types follow. A cast is allowed only for a file bundled in our own package and covered by a test that pins its exact shape. Never for scanned input, user config, environment variables or anything read at runtime from outside the package;
  - every `switch` over a union is exhaustive.
- **Treat every scanned file as hostile:**
  - cap file size;
  - follow no symlinks outside the root;
  - no `eval`, `new Function` or dynamic `import()` of anything from the repo;
  - parse YAML without custom tags;
  - write only linear-time regexes (no nested ambiguous quantifiers);
  - test malformed, empty, huge and CRLF input.
- **Every bug fix starts with a failing test** that reproduces it.
- **Tests check behavior, not internals.** Assert on outputs and observable effects, never on private helpers or call counts.
- **Fixtures live only in the top-level `fixtures/` folder;** the reviewer flags fixtures anywhere else.

## Speed without mistakes (ADR-039)

Two AI sessions build in parallel, so mistakes compound silently unless these hold. They are not optional.

1. **`main` is always green.** If it breaks, revert first (a revert PR, never a force-push) and investigate second; nobody builds on a red `main`.
2. **The tool must work, not just the tests.** After every merge to `main`, session 1 runs the end-to-end check: a fresh build, `neukee scan` on the fixture corpus and on at least one answer-key repository, diffed against the last known-good output. An unexplained change in findings blocks the next merge. Until the check script exists, run `neukee scan` by hand on the same repositories and record the output in PROGRESS.
3. **Tests that can fail.** Every new test is seen failing first, asserts observable behavior (report output, exit code, diagnostics), and for new logic a hand mutation (break the line, see the test fail) is noted in the PR.
4. **No invented facts.** Every catalog fact, version, date and API behavior comes from an official source fetched in this session, with the URL and the exact supporting sentence quoted in the PR. "I recall" is never evidence.
5. **Claims need proof.** Never write "done", "passes" or "fixed" without the command and its output in the PR or report.
6. **No collisions between sessions.** Claim a task before starting it (a one-line PROGRESS entry for session 1; session 2 opens a draft PR titled with the task id after its first push); stay inside the task's own files and say so if you touch the other session's; merge `main` into your branch at least twice a day and before opening a PR.
7. **Small PRs.** Source changes under about 300 lines; larger tasks split into stacked PRs that each work.
8. **Integration, not just units.** Every detector, reader or renderer PR has at least one end-to-end test through `scan()` or the CLI.
9. **Hostile input, always.** Every new reader or rule gets malformed, empty, huge, CRLF, symlink and non-ASCII cases.
10. **No leaks.** Every new output path is tested for absolute paths, file contents and secrets.
11. **No silent flakes.** A test that fails intermittently is never re-run until green and ignored: fix it the same day, or log it in `docs/REVIEW-QUEUE.md` with the cause and a tracking task.
12. **No scope creep.** Build exactly the task's done-when; ideas beyond it go to REVIEW-QUEUE as one line.
13. **No hidden dependencies or performance regressions.** A new dependency needs an ADR and an exact pin (prefer Node's standard library). Session 1 keeps the 100,000-line benchmark (under 60 s and 1 GB) and runs it after parser or detector merges; a regression over 20% blocks the next merge until explained (the first run sets the baseline).
14. **Context is never lost.** Commit every green step; before a session ends, push the branch and write the exact next step (task, file, failing test) in PROGRESS "Resume here" or the PR.
15. **Determinism and safety rules are absolute:** no network in product code, never run scanned code, sorted deterministic output, detectors never throw, never weaken a test.
16. **Honest status.** Reports state what works when you run it; never report a feature as working until it runs end to end.

## When you are unsure

Say so. Add the question to `docs/REVIEW-QUEUE.md` with the file and the risk, and continue with what is certain. A wrong guess in a security tool costs more than a pause.

## Style

TypeScript strict, ESM, named exports, small pure functions, no classes unless they earn it. Comments explain why, not what. Error messages say what happened and what to do.
