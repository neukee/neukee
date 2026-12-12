# The SARIF 2.1.0 JSON Schema, vendored

`sarif-schema-2.1.0.json` is the official schema of SARIF 2.1.0, copied byte for byte. It is test data
only: `packages/scanner/src/sarif-schema.test.ts` validates Neukee's SARIF output against it. It is
not part of any published package.

- **Source:** https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json
- **Fetched:** 2026-12-12
- **SHA-256:** c3b4bb2d6093897483348925aaa73af03b3e3f4bd4ca38cef26dcb4212a2682e
- **Size:** 112,768 bytes, LF line endings, ASCII only
- **Checked against a second official copy:** the OASIS Technical Committee's repository,
  https://github.com/oasis-tcs/sarif-spec/blob/main/sarif-2.1/schema/sarif-schema-2.1.0.json, has the same
  git blob (`0f58372b548f60c84d20fca77687435e71b3b3a3`) on 2026-12-12.
- **License:** OASIS IPR Policy, "RF on RAND Terms" mode (it has no SPDX identifier), as the OASIS
  repository states: https://github.com/oasis-tcs/sarif-spec/blob/main/LICENSE.md. Accepted by Sreeram
  on 2026-12-12 for a test-only fixture.

The test pins the SHA-256 above, so a changed file fails it. To update the copy, fetch it again from the
source URL, change this file and the test's expectation together, and say why in the commit.

## What the test does to it, and what it doesn't check

The schema is JSON Schema **draft-04** (`$schema` and `id` at its root). The test's validator, ajv 8,
reads drafts 06 and later, and refuses the draft-04 `id` keyword. So the test compiles an in-memory
copy without those two root keys; the keywords the schema uses beyond that (`type`, `properties`,
`required`, `additionalProperties`, `enum`, `items`, `minItems`, `uniqueItems`, `minimum`, `pattern`,
`anyOf`, `oneOf`, `$ref`) mean the same in both drafts. The file in this folder is never edited.

`format` keywords (`uri`, `uri-reference`, `date-time`, `guid`) are not asserted: ajv checks formats
only with a second package (`ajv-formats`) that this project doesn't use. The tests that need a
URI to be repo-relative check that themselves.
