# Fixtures

Small, hand-made sample repositories and files used by tests. Never copy real customer code here.

- `repos/<name>/`: whole sample repos for pipeline and snapshot tests (task T-004 onward).
- `expected/<name>.json`: the golden report for `repos/<name>`, compared by `matchGolden`. Change one only on purpose, with the reason in the commit message and PROGRESS.
- `rules/<rule-id>/positive/` — code that must produce the rule's finding.
- `rules/<rule-id>/negative/` — similar code that must not.
- `lockfiles/<manager>/<case>/`: lockfiles with the `package.json` files they were made from, for the lockfile parsers (T-015 onward). The npm ones are real `npm install --package-lock-only` output (npm 11, registry.npmjs.org, empty npm config); `v1`, `v2` and `v3` share one `package.json` and differ in `--lockfile-version` (1, 2 and 3); `workspaces` adds two workspace packages. `crlf/` is not npm output: it is the `v3` pair with every line ending changed to CRLF, and it stays byte-exact because of `.gitattributes`. To remake an npm one, run `npm install --package-lock-only --ignore-scripts --no-audit --no-fund --registry=https://registry.npmjs.org/ --lockfile-version=N` in a copy of its folder, with an empty `--userconfig` and `--globalconfig` so nothing from the machine leaks in, and keep the result.
- `repos/parser-crash/`: source files that end the process when oxc-parser reads them (stack overflow, out of memory). **Never parse one in-process**; only a killable child process may (T-021b, ADR-027). `parser-crash-fixture.test.ts` lists each payload and why it is there.

- `lockfiles/pnpm/<case>/`: `pnpm-lock.yaml` files with the `package.json` files they stand for (T-016). They are **not pnpm output**: running pnpm to make them was not allowed, so they are written by hand in the format of pnpm's lockfile specification and of this repository's own `pnpm-lock.yaml`, with the integrity values of the npm fixture's packages, so that `v6` and `v9` name the same packages as the npm `v3` one (bufferutil, with its install script, is `requiresBuild: true` in `v6`; version 9 has no such field). `workspaces` has two importers and a `link:` dependency; `crlf` is `v9` with CRLF line endings and stays byte-exact because of `.gitattributes`.

Fixtures are excluded from linting on purpose: some contain deliberately broken or outdated code.
