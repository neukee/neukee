import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { LockedPackage } from "./lockfile.js";
import { readNpmLockfile } from "./lockfile-npm.js";

// Property tests (ADR-007): whatever the input, the parser returns a well-formed result and
// never throws. fast-check prints the seed of a failing run, so a failure can be replayed.

const VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const NAME = /^(?:@[A-Za-z0-9~-][A-Za-z0-9._~-]*\/)?[A-Za-z0-9~-][A-Za-z0-9._~-]*$/;

function read(content: string) {
  return readNpmLockfile({ path: "package-lock.json", content });
}

/** Reads `content` and checks the result: its packages are valid, unique, in order and on a line of the text. */
function expectWellFormed(content: string): void {
  const result = read(content);
  const lineCount = content.split("\n").length;
  let previous: LockedPackage | undefined;
  for (const p of result.packages) {
    expect(p.name.length).toBeLessThanOrEqual(214);
    expect(p.name).toMatch(NAME);
    expect(p.version).toMatch(VERSION);
    expect(typeof p.direct).toBe("boolean");
    expect(typeof p.hasInstallScript).toBe("boolean");
    expect(Number.isInteger(p.line)).toBe(true);
    expect(p.line).toBeGreaterThanOrEqual(1);
    expect(p.line).toBeLessThanOrEqual(lineCount);
    if (previous !== undefined) {
      const before =
        previous.name < p.name || (previous.name === p.name && previous.version < p.version);
      expect(before).toBe(true);
    }
    previous = p;
  }
  for (const d of result.diagnostics) {
    expect(d.file).toBe("package-lock.json");
    expect(d.message.length).toBeLessThan(400);
  }
}

// Names and paths that npm writes, and the hostile ones around them.
const name = fc.constantFrom(
  "a",
  "b",
  "next",
  "@types/node",
  "constructor",
  "__proto__",
  "bad name",
  "",
  "x".repeat(300),
);
const key = fc.oneof(
  name.map((n) => `node_modules/${n}`),
  fc.tuple(name, name).map(([a, b]) => `node_modules/${a}/node_modules/${b}`),
  fc.constantFrom("", "packages/app", "packages/app/node_modules/a", "../ext", "a/b/c/d/e/f/g/h/i"),
  fc.string(),
);
const version = fc.oneof(
  fc.constantFrom("1.0.0", "2.1.3", "15.0.0-rc.1", "latest", "", "^1"),
  fc.jsonValue(),
);
const dependencies = fc.oneof(fc.dictionary(name, fc.string(), { maxKeys: 4 }), fc.jsonValue());
const entry = fc.oneof(
  fc.jsonValue(),
  fc.record(
    {
      name: fc.oneof(name, fc.jsonValue()),
      version,
      resolved: fc.oneof(key, fc.jsonValue()),
      link: fc.oneof(fc.boolean(), fc.jsonValue()),
      hasInstallScript: fc.oneof(fc.boolean(), fc.jsonValue()),
      dependencies,
      devDependencies: dependencies,
      optionalDependencies: dependencies,
      peerDependencies: dependencies,
    },
    { requiredKeys: [] },
  ),
);
const lockfile = fc.record(
  {
    lockfileVersion: fc.oneof(fc.constantFrom(1, 2, 3), fc.jsonValue()),
    packages: fc.oneof(fc.dictionary(key, entry, { maxKeys: 12 }), fc.jsonValue()),
  },
  { requiredKeys: [] },
);

describe("the npm lockfile parser never throws", () => {
  it("on any text", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 2000 }), (text) => {
        expectWellFormed(text);
      }),
      { numRuns: 300 },
    );
  });

  it("on any JSON value", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        expectWellFormed(JSON.stringify(value));
      }),
      { numRuns: 300 },
    );
  });

  it("on lockfiles whose fields have any shape", () => {
    fc.assert(
      fc.property(lockfile, (value) => {
        expectWellFormed(JSON.stringify(value));
      }),
      { numRuns: 500 },
    );
  });

  it("on the same lockfile written with CRLF line endings", () => {
    fc.assert(
      fc.property(lockfile, (value) => {
        const lf = JSON.stringify(value, null, 2);
        expect(read(lf.replaceAll("\n", "\r\n"))).toEqual(read(lf));
      }),
      { numRuns: 200 },
    );
  });

  it("and points each package at a line that holds an install's key", () => {
    fc.assert(
      fc.property(lockfile, (value) => {
        const text = JSON.stringify(value, null, 2);
        const lines = text.split("\n");
        for (const p of read(text).packages) {
          // Keys of `packages` are the only members written four spaces in.
          expect(lines[p.line - 1]).toMatch(/^ {4}".*node_modules\/.*": /);
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe("the npm lockfile parser is deterministic", () => {
  it("gives the same result for the same text, whatever order the entries come in", () => {
    fc.assert(
      fc.property(lockfile, (value) => {
        const text = JSON.stringify(value);
        expect(read(text)).toEqual(read(text));
        const { packages } = value;
        if (typeof packages === "object" && packages !== null && !Array.isArray(packages)) {
          const reversed = {
            ...value,
            packages: Object.fromEntries(Object.entries(packages).reverse()),
          };
          expect(read(JSON.stringify(reversed))).toEqual(read(text));
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe("what the parser reports about a well-formed lockfile", () => {
  const semver = fc
    .tuple(fc.nat({ max: 99 }), fc.nat({ max: 99 }), fc.nat({ max: 99 }))
    .map(([major, minor, patch]) => `${major}.${minor}.${patch}`);
  const field = fc.constantFrom(
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  );

  it("lists every installed package once, with its line, and marks as direct exactly the ones the root declares", () => {
    const installed = fc.uniqueArray(
      fc.record({
        name: fc.stringMatching(/^(?:@[a-z]{1,5}\/)?[a-z][a-z0-9-]{0,10}$/),
        version: semver,
        declared: fc.option(field, { nil: undefined }),
        hasInstallScript: fc.boolean(),
      }),
      { selector: (p) => p.name, maxLength: 20 },
    );
    fc.assert(
      fc.property(installed, (list) => {
        const root: Record<string, Record<string, string>> = {};
        const packages: Record<string, unknown> = { "": root };
        for (const p of list) {
          packages[`node_modules/${p.name}`] = {
            version: p.version,
            ...(p.hasInstallScript ? { hasInstallScript: true } : {}),
          };
          if (p.declared !== undefined) {
            root[p.declared] = { ...root[p.declared], [p.name]: `^${p.version}` };
          }
        }
        const text = JSON.stringify({ lockfileVersion: 3, packages }, null, 2);
        const lines = text.split("\n");
        const expected = list
          .map((p) => ({
            name: p.name,
            version: p.version,
            direct: p.declared !== undefined,
            hasInstallScript: p.hasInstallScript,
            line: lines.indexOf(`    ${JSON.stringify(`node_modules/${p.name}`)}: {`) + 1,
          }))
          .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        const result = { packages: expected, diagnostics: [] };
        expect(read(text)).toEqual(result);
        expect(read(text.replaceAll("\n", "\r\n"))).toEqual(result);
      }),
      { numRuns: 200 },
    );
  });

  it("never copies text from the lockfile into a diagnostic", () => {
    fc.assert(
      fc.property(fc.string({ minLength: 12, maxLength: 60 }), (text) => {
        // A leading space makes the name invalid, and the text is no version, so both are skipped.
        const content = JSON.stringify({
          lockfileVersion: 3,
          packages: {
            [`node_modules/ ${text}`]: { version: "1.0.0" },
            "node_modules/ok": { version: text },
            "node_modules/alias": { name: ` ${text}`, version: "1.0.0" },
          },
        });
        const { diagnostics } = read(content);
        expect(diagnostics).toHaveLength(1);
        expect(diagnostics[0]?.message).toContain("3 entries");
        expect(diagnostics[0]?.message).not.toContain(text);
      }),
      { numRuns: 200 },
    );
  });
});
