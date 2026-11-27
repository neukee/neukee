# Fixtures

Small, hand-made sample repositories and files used by tests. Never copy real customer code here.

- `repos/<name>/`: whole sample repos for pipeline and snapshot tests (task T-004 onward).
- `expected/<name>.json`: the golden report for `repos/<name>`, compared by `matchGolden`. Change one only on purpose, with the reason in the commit message and PROGRESS.
- `rules/<rule-id>/positive/` — code that must produce the rule's finding.
- `rules/<rule-id>/negative/` — similar code that must not.
- `lockfiles/<manager>/<case>/`: lockfiles with the `package.json` files they were made from, for the lockfile parsers (T-015 onward). The npm ones are real `npm install --package-lock-only` output (npm 11, registry.npmjs.org, empty npm config); `v1`, `v2` and `v3` share one `package.json`, and `workspaces` adds two workspace packages. `crlf/` keeps Windows line endings byte-exact (`.gitattributes`). To remake one, run that command in a copy of the folder and keep the result.

Fixtures are excluded from linting on purpose: some contain deliberately broken or outdated code.
