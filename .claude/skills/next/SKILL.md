---

name: next
description: Pick the next task from docs/TASKS.md and build it end to end, test-first, with review and the full quality gate.
disable-model-invocation: true
allowed-tools: Bash(pnpm *) Bash(git status) Bash(git diff *) Bash(git log *) Bash(git add *) Bash(git commit *) Bash(git switch *) Bash(git checkout -b *) Bash(git push -u origin HEAD) Bash(gh pr create *) Bash(gh pr comment *) Bash(gh pr checks *) Bash(gh pr view *) Bash(gh run list *) Bash(gh run view *)
---

Build exactly one task from `docs/TASKS.md`, completely. The rules are in `CLAUDE.md` ("How to work" and "Merging", ADR-010, ADR-016); this list follows them.

1. **Orient.** Read `docs/BRIEF.md` first, then `CLAUDE.md`, `docs/PROGRESS.md` and `docs/TASKS.md`. Run `git status`; if the working tree has uncommitted changes from earlier work, stop and tell the person instead of continuing.
2. **Select.** Take the first task with `Status: todo` whose `Depends on` tasks are all `done`. If it is a task for the person (T-001, decisions about accounts, publishing), give them clear step-by-step instructions and stop. If every remaining task is blocked, say why and stop. Say in one line whether the task is foundational (the person uses Opus) or routine (Sonnet).
3. **Branch and worktree.** At most two tasks are in flight, one building and one in review, each in its own worktree; never two building at once. From an up-to-date `main`: `git worktree add ../neukee-wt/t-XXX-short-name -b t-XXX-short-name main`, then work there. Never commit to `main`.
4. **Plan.** Restate the task's "Done when" criteria in your own words. List the files you expect to touch. Read the relevant sections of `docs/ARCHITECTURE.md` and `docs/SPEC-SCANNER.md`. If the task needs an official source (catalog entries, version data), fetch and read it now; never work from memory.
5. **Tests first.** Write the tests and fixtures (positive and negative for rules). Run them; confirm they fail for the right reason.
6. **Build.** Implement the smallest change that passes them. Stay inside the task. Commit on the task branch every time the tests pass, even mid-task, as `T-XXX: <what changed>`.
7. **Gate.** Run `pnpm verify` until it passes. Fix causes, not symptoms. Never weaken, skip or delete a test.
8. **Independent review.** Commit first, so the SHA you quote is exactly what was reviewed. Delegate to the `reviewer` subagent with the task text, the commit, and the relevant spec sections. It runs on Sonnet; pass Opus only for foundational reviews (hostile-input parsing: T-005b, T-005c, T-015, T-016, T-021) or when the person asks. Fix every must-fix in a new commit, re-run `pnpm verify`, and have the reviewer check the new commit, until it returns PASS. Quote its verdict with the SHA it reviewed in the PR (`PASS (reviewed <SHA>)`).
9. **Record.** Put `docs/DECISIONS.md` changes (architecture, schema, dependencies, targets) in the task's PR. Updates to `docs/TASKS.md`, `docs/PROGRESS.md` and `docs/REVIEW-QUEUE.md` go on the day's `docs-sync/YYYY-MM-DD` branch, pushed after each update and merged at `/wrap`; a task PR never touches those three files. Add to the review queue if the task says `Human review: yes` or anything is uncertain.
10. **Pull request.** Run `pnpm check:all`, then:
    1. `git push -u origin HEAD` from the task branch, exactly as written (it is the only pre-approved push; any other form asks the person). Never force-push; never push to `main`.
    2. `gh pr create --fill`, with a title in Conventional Commits form. The body opens with the four-line check: tests added for this task (yes/no, how many); files changed outside the task's area; decisions beyond the spec (with ADR numbers); new dependencies, core type or schema, CI, workflow, permission or security-model changes.
    3. `gh pr comment <number> --body "@coderabbitai review"`.
    4. `gh pr checks <number> --watch`.
    5. If a check fails, read the log (`gh run view <run-id> --log-failed`), fix the cause, commit, push and watch again. Read CodeRabbit's comments; fix each real finding, and for one you disagree with, reply with the reason. Never weaken a test to turn a check green.
    6. After each fix push, confirm CodeRabbit is reviewing the new commit. If it hasn't started within a few minutes, comment `@coderabbitai review` again. Repeat 4 to 6 until nothing is left to fix.
11. **Merge.** Task PRs have standing approval (ADR-016): merge without asking when the 4 verify jobs and the quality job are green, CodeRabbit reviewed the latest commit and every thread is resolved, the reviewer's PASS for the PR's head SHA is quoted in the PR, and the four-line check shows no core type or schema change, no new dependency, and no CI, workflow, permission or security-model change. Anything else needs the person's approval. Squash-merge with `gh pr merge <number> --squash --delete-branch` **from the main checkout only, never inside a worktree** (`--delete-branch` removes the worktree), then `git switch main` and `git pull`. Fix minor CodeRabbit findings in docs, comments, tests or tooling and continue; after a third round of minor findings, log the rest in `docs/REVIEW-QUEUE.md` and merge. Stop and ask for findings that touch product code behavior, core types or the report schema, security, CI or dependencies, or when you disagree.
12. **Report** in five lines or fewer: what was built, the verify result, what the reviewer and CodeRabbit flagged, the PR link and its check status, anything waiting for a person, and the next task.
