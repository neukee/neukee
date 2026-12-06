import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { LockedPackage } from "./lockfile.js";
import { readNpmLockfile } from "./lockfile-npm.js";

const fixtures = new URL("../../../fixtures/lockfiles/npm/", import.meta.url);

function fixture(name: string): string {
  return readFileSync(new URL(`${name}/package-lock.json`, fixtures), "utf8");
}

function read(content: string) {
  return readNpmLockfile({ path: "package-lock.json", content });
}

function pkg(
  name: string,
  version: string,
  flags: Partial<Pick<LockedPackage, "direct" | "hasInstallScript" | "line">> = {},
): LockedPackage {
  // Most tests write the lockfile on one line (JSON.stringify), where every line is 1.
  return { name, version, direct: false, hasInstallScript: false, line: 1, ...flags };
}

/** The 1-based line of the first line of `text` that contains `needle`. */
function lineOf(text: string, needle: string): number {
  return text.split("\n").findIndex((line) => line.includes(needle)) + 1;
}

/** The packages map of a lockfile, written as JSON the way npm writes it. */
function lock(packages: Record<string, unknown>, lockfileVersion: unknown = 3): string {
  return JSON.stringify({ lockfileVersion, packages });
}

function readPackages(packages: Record<string, unknown>) {
  return read(lock(packages));
}

/**
 * What `npm install --package-lock-only` produced for the package.json next to each fixture. The
 * lines are where grep finds each entry's key in the fixture file.
 */
function basic(lines: Record<string, number>): LockedPackage[] {
  const at = (name: string) => lines[name] ?? 0;
  return [
    pkg("bufferutil", "4.0.8", { direct: true, hasInstallScript: true, line: at("bufferutil") }),
    pkg("debug", "2.6.9", { direct: true, line: at("debug") }),
    pkg("lru-cache", "6.0.0", { line: at("lru-cache") }),
    pkg("ms", "2.0.0", { line: at("debug/ms") }), // nested under debug: a second version of ms
    pkg("ms", "2.1.3", { direct: true, line: at("ms") }),
    pkg("node-gyp-build", "4.8.4", { line: at("node-gyp-build") }),
    pkg("semver", "7.6.0", { direct: true, line: at("semver") }),
    pkg("yallist", "4.0.0", { line: at("yallist") }),
  ];
}
// v2, v3 and crlf have the same lines; the workspaces file has two more entries before them.
const BASIC = basic({
  bufferutil: 19,
  debug: 32,
  "debug/ms": 41,
  "lru-cache": 47,
  ms: 60,
  "node-gyp-build": 66,
  semver: 77,
  yallist: 93,
});
const WORKSPACES = basic({
  bufferutil: 25,
  debug: 38,
  "debug/ms": 47,
  "lru-cache": 53,
  ms: 66,
  "node-gyp-build": 72,
  semver: 83,
  yallist: 99,
});

describe("fixtures made by real npm install --package-lock-only", () => {
  it("reads a v3 lockfile exactly", () => {
    expect(read(fixture("v3"))).toEqual({ packages: BASIC, diagnostics: [] });
  });

  it("reads a v2 lockfile, ignoring its legacy dependencies section", () => {
    expect(read(fixture("v2"))).toEqual({ packages: BASIC, diagnostics: [] });
  });

  it("reads workspaces: dependencies of a workspace package are direct, its links are not packages", () => {
    // bufferutil and ms come from packages/lib, debug from packages/app, semver from the root.
    expect(read(fixture("workspaces"))).toEqual({ packages: WORKSPACES, diagnostics: [] });
  });

  it("accepts CRLF line endings", () => {
    const crlf = fixture("crlf");
    // Guards the fixture itself: git must have kept every line ending as CRLF.
    expect(crlf).toContain("\r\n");
    expect(crlf.replaceAll("\r\n", "")).not.toContain("\n");
    expect(read(crlf)).toEqual({ packages: BASIC, diagnostics: [] });
  });

  it("accepts a leading byte order mark", () => {
    const BOM = "\uFEFF";
    expect(read(`${BOM}${fixture("v3")}`)).toEqual({ packages: BASIC, diagnostics: [] });
  });

  it("says a v1 lockfile isn't read and what to do, and doesn't guess", () => {
    expect(read(fixture("v1"))).toEqual({
      packages: [],
      diagnostics: [
        {
          level: "warning",
          message:
            "This lockfile uses lockfileVersion 1 (npm 6 and older), which the scanner doesn't read, so its packages weren't read. Run npm install with npm 7 or later to write a newer lockfile.",
          file: "package-lock.json",
        },
      ],
    });
  });
});

describe("the line of each package", () => {
  it.each(["v2", "v3", "workspaces", "crlf"])("is its entry's key in the %s fixture", (name) => {
    const content = fixture(name);
    const lines = content.split("\n");
    const { packages } = read(content);
    expect(packages).toHaveLength(8);
    for (const p of packages) {
      const escaped = p.name.replaceAll(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
      const key = new RegExp(`^\\s*"(?:[^"]*/)?node_modules/${escaped}": \\{\\r?$`);
      expect(lines[p.line - 1]).toMatch(key);
    }
  });

  it("is 1 for every package of a lockfile written on one line", () => {
    const oneLine = JSON.stringify(JSON.parse(fixture("v3")));
    expect(read(oneLine).packages.map((p) => p.line)).toEqual(Array(8).fill(1));
  });

  it("is the first entry in the file when a name and version is installed twice", () => {
    const written = (keys: string[]) =>
      JSON.stringify(
        {
          lockfileVersion: 3,
          packages: {
            "": { dependencies: { x: "1" } },
            ...Object.fromEntries(keys.map((key) => [key, { version: "1.0.0" }])),
          },
        },
        null,
        2,
      );
    for (const keys of [
      ["node_modules/a/node_modules/x", "node_modules/x"],
      ["node_modules/x", "node_modules/a/node_modules/x"],
    ]) {
      const text = written(keys);
      const line = lineOf(text, `"${keys[0]}"`);
      expect(read(text).packages).toEqual([pkg("x", "1.0.0", { direct: true, line })]);
    }
  });

  it("is the first install in the file even when a duplicate key keeps its first place in the map", () => {
    // `node_modules/x` appears at line 4 and again at line 6: JSON.parse keeps one entry, first in
    // map order, with the last value. Another install of the same name and version sits between.
    const text = [
      "{",
      '  "lockfileVersion": 3,',
      '  "packages": {',
      '    "node_modules/x": { "version": "1.0.0" },',
      '    "node_modules/a/node_modules/x": { "version": "1.0.0" },',
      '    "node_modules/x": { "version": "1.0.0" }',
      "  }",
      "}",
    ].join("\n");
    expect(read(text).packages).toEqual([pkg("x", "1.0.0", { line: 5 })]);
  });

  it("reads JSON with tabs and CRLF between every token", () => {
    const tokens = [
      "{",
      '"lockfileVersion"',
      ":",
      "3",
      ",",
      '"packages"',
      ":",
      "{",
      '"node_modules/a"',
      ":",
      "{",
      '"version"',
      ":",
      '"1.0.0"',
      ",",
      '"hasInstallScript"',
      ":",
      "true",
      "}",
      "}",
      "}",
    ];
    const gaps = ["\t", "\r\n", " \r\n\t"];
    const text = tokens.map((token, i) => token + gaps[i % gaps.length]).join("");
    const line = text.slice(0, text.indexOf('"node_modules/a"')).split("\n").length;
    expect(read(text)).toEqual({
      packages: [pkg("a", "1.0.0", { hasInstallScript: true, line })],
      diagnostics: [],
    });
  });

  it("reads a lockfile indented with tabs, as npm keeps the indent of package.json", () => {
    // Re-indenting changes no line breaks, so the lines are the v3 fixture's.
    const tabs = JSON.stringify(JSON.parse(fixture("v3")), null, "\t");
    expect(tabs).toContain("\n\t\t");
    expect(read(tabs)).toEqual({ packages: BASIC, diagnostics: [] });
  });

  it("is the line of the last of duplicate keys, the one JSON.parse keeps", () => {
    const text = [
      "{",
      '  "lockfileVersion": 3,',
      '  "packages": {',
      '    "node_modules/x": { "version": "1.0.0" },',
      '    "node_modules/y": { "version": "1.0.0" },',
      '    "node_modules/x": { "version": "2.0.0" }',
      "  }",
      "}",
    ].join("\n");
    expect(read(text).packages).toEqual([
      pkg("x", "2.0.0", { line: 6 }),
      pkg("y", "1.0.0", { line: 5 }),
    ]);
  });

  it("reads the last of duplicate packages sections", () => {
    const text = [
      '{"lockfileVersion": 3,',
      ' "packages": {"node_modules/a": {"version": "1.0.0"}},',
      ' "packages": {',
      '  "node_modules/b": {"version": "1.0.0"}',
      " }",
      "}",
    ].join("\n");
    expect(read(text)).toEqual({ packages: [pkg("b", "1.0.0", { line: 4 })], diagnostics: [] });
  });

  it("is not thrown off by braces, quotes, escapes and odd keys before it", () => {
    const lone = String.fromCharCode(0xd800);
    const text = JSON.stringify(
      {
        lockfileVersion: 3,
        packages: {
          [`odd " } ] \\ ${lone} key`]: { text: '} { ] [ " \\" \\\\', list: [{ a: "}" }, "]"] },
          "node_modules/good": { version: "1.0.0" },
        },
      },
      null,
      2,
    );
    expect(read(text).packages).toEqual([
      pkg("good", "1.0.0", { line: lineOf(text, '"node_modules/good"') }),
    ]);
  });
});

describe("direct and transitive packages", () => {
  it("counts dependencies, devDependencies, optionalDependencies and peerDependencies", () => {
    const result = readPackages({
      "": {
        dependencies: { a: "1" },
        devDependencies: { b: "1" },
        optionalDependencies: { c: "1" },
        peerDependencies: { d: "1" },
      },
      "node_modules/a": { version: "1.0.0" },
      "node_modules/b": { version: "1.0.0" },
      "node_modules/c": { version: "1.0.0" },
      "node_modules/d": { version: "1.0.0" },
      "node_modules/e": { version: "1.0.0" },
    });
    expect(result.packages).toEqual([
      pkg("a", "1.0.0", { direct: true }),
      pkg("b", "1.0.0", { direct: true }),
      pkg("c", "1.0.0", { direct: true }),
      pkg("d", "1.0.0", { direct: true }),
      pkg("e", "1.0.0"),
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it("ignores a declared dependency that isn't installed, such as an optional one on another platform", () => {
    const result = readPackages({
      "": { optionalDependencies: { fsevents: "*" } },
      "node_modules/a": { version: "1.0.0" },
    });
    expect(result).toEqual({ packages: [pkg("a", "1.0.0")], diagnostics: [] });
  });

  it("names scoped packages with their scope", () => {
    const result = readPackages({
      "": { devDependencies: { "@types/node": "*" } },
      "node_modules/@types/node": { version: "22.0.0" },
    });
    expect(result.packages).toEqual([pkg("@types/node", "22.0.0", { direct: true })]);
  });

  it("resolves a workspace's dependency to the nearest install, as Node does", () => {
    const result = readPackages({
      "": {},
      "node_modules/app": { resolved: "packages/app", link: true },
      "packages/app": { name: "app", version: "1.0.0", dependencies: { x: "2", y: "1" } },
      "packages/app/node_modules/x": { version: "2.0.0" },
      "node_modules/x": { version: "1.0.0" }, // shadowed for app, and nobody else declares x
      "node_modules/y": { version: "1.0.0" }, // hoisted to the root
    });
    expect(result.packages).toEqual([
      pkg("x", "1.0.0"),
      pkg("x", "2.0.0", { direct: true }),
      pkg("y", "1.0.0", { direct: true }),
    ]);
  });

  it("doesn't count the dependencies of a linked folder outside the repository", () => {
    const result = readPackages({
      "": { dependencies: { ext: "file:../ext" } },
      "node_modules/ext": { resolved: "../ext", link: true },
      "../ext": { name: "ext", version: "1.0.0", dependencies: { z: "1" } },
      "node_modules/z": { version: "1.0.0" },
    });
    expect(result).toEqual({ packages: [pkg("z", "1.0.0")], diagnostics: [] });
  });

  it("reports an alias under the real package's name, direct because the alias is declared", () => {
    const result = readPackages({
      "": { dependencies: { next15: "npm:next@15.0.0" } },
      "node_modules/next15": { name: "next", version: "15.0.0" },
    });
    expect(result.packages).toEqual([pkg("next", "15.0.0", { direct: true })]);
  });

  it("lists a name and version once, direct if any install of it is direct", () => {
    const result = readPackages({
      "": { dependencies: { x: "1" } },
      "node_modules/x": { version: "1.0.0" },
      "node_modules/a": { version: "1.0.0" },
      "node_modules/a/node_modules/x": { version: "1.0.0", hasInstallScript: true },
      "node_modules/b/node_modules/y": { version: "1.0.0" },
      "node_modules/c/node_modules/y": { version: "1.0.0" },
    });
    expect(result.packages).toEqual([
      pkg("a", "1.0.0"),
      pkg("x", "1.0.0", { direct: true, hasInstallScript: true }),
      pkg("y", "1.0.0"),
    ]);
  });

  it("marks hasInstallScript only when the lockfile says true", () => {
    const result = readPackages({
      "node_modules/a": { version: "1.0.0", hasInstallScript: true },
      "node_modules/b": { version: "1.0.0", hasInstallScript: "true" },
      "node_modules/c": { version: "1.0.0", hasInstallScript: 1 },
      "node_modules/d": { version: "1.0.0", hasInstallScript: false },
    });
    expect(result.packages.map((p) => [p.name, p.hasInstallScript])).toEqual([
      ["a", true],
      ["b", false],
      ["c", false],
      ["d", false],
    ]);
  });

  it("looks in a parent folder's node_modules before the root's", () => {
    const result = readPackages({
      "": {},
      "node_modules/app": { resolved: "packages/app", link: true },
      "packages/app": { name: "app", version: "1.0.0", dependencies: { z: "1" } },
      "packages/node_modules/z": { version: "2.0.0" },
      "node_modules/z": { version: "1.0.0" },
    });
    expect(result.packages).toEqual([pkg("z", "1.0.0"), pkg("z", "2.0.0", { direct: true })]);
  });

  it("takes a folder as a project only when a link entry points at it", () => {
    // Every registry install has a `resolved`; only a link entry's `resolved` is a folder.
    const result = readPackages({
      "": {},
      "node_modules/x": { version: "1.0.0", resolved: "packages/app" },
      "packages/app": { name: "app", version: "1.0.0", dependencies: { y: "1" } },
      "node_modules/y": { version: "1.0.0" },
    });
    expect(result).toEqual({ packages: [pkg("x", "1.0.0"), pkg("y", "1.0.0")], diagnostics: [] });
  });

  it.each([
    ["an absolute path", "/abs/ext"],
    ["the parent folder", ".."],
    ["a Windows path on another drive", "D:/work/ext"],
    ["a path with a backslash", "..\\ext"],
    ["a path that climbs out of the repository", "packages/../../ext"],
    ["a location that looks like an install", "node_modules/a/b"],
  ])("doesn't take a link to %s for a project", (_name, target) => {
    const result = readPackages({
      "": {},
      "node_modules/link": { resolved: target, link: true },
      [target]: { name: "t", version: "1.0.0", dependencies: { y: "1" } },
      "node_modules/y": { version: "1.0.0" },
    });
    expect(result.packages).toEqual([pkg("y", "1.0.0")]);
  });

  it("walks up one folder at a time, not one character at a time", () => {
    const result = readPackages({
      "": {},
      "node_modules/app": { resolved: "packages/app", link: true },
      "packages/app": { name: "app", version: "1.0.0", dependencies: { z: "1" } },
      "package/node_modules/z": { version: "3.0.0" }, // a decoy: "packages" with its last letter cut
      "node_modules/z": { version: "1.0.0" },
    });
    expect(result.packages).toEqual([pkg("z", "1.0.0", { direct: true }), pkg("z", "3.0.0")]);
  });

  it("takes a folder whose name only contains node_modules for a project", () => {
    const folder = "tools/my_node_modules/w";
    const result = readPackages({
      "": {},
      "node_modules/w": { resolved: folder, link: true },
      [folder]: { name: "w", version: "1.0.0", dependencies: { y: "1" } },
      "node_modules/y": { version: "1.0.0" },
    });
    expect(result).toEqual({ packages: [pkg("y", "1.0.0", { direct: true })], diagnostics: [] });
  });

  it("doesn't let a declared name npm refuses reach a nested install", () => {
    const result = readPackages({
      "": { dependencies: { "debug/node_modules/ms": "1" } },
      "node_modules/debug/node_modules/ms": { version: "2.0.0" },
    });
    expect(result.packages).toEqual([pkg("ms", "2.0.0")]);
  });

  describe("a package folder is a project up to 8 levels and 256 characters", () => {
    const projectAt = (folder: string) =>
      readPackages({
        "": {},
        "node_modules/link": { resolved: folder, link: true },
        "node_modules/second-link": { resolved: folder, link: true },
        [folder]: { name: "deep", version: "1.0.0", dependencies: { x: "1" } },
        "node_modules/x": { version: "1.0.0" },
      });
    const ofLength = (length: number) => `${"a".repeat(length - 129)}/${"b".repeat(128)}`;
    const unread = [
      { level: "warning", message: expect.stringContaining("1 entry"), file: "package-lock.json" },
    ];

    it.each([
      ["8 levels", "a/b/c/d/e/f/g/h"],
      ["256 characters", ofLength(256)],
    ])("reads a folder of %s", (_name, folder) => {
      expect(projectAt(folder)).toEqual({
        packages: [pkg("x", "1.0.0", { direct: true })],
        diagnostics: [],
      });
    });

    it.each([
      ["9 levels", "a/b/c/d/e/f/g/h/i"],
      ["257 characters", ofLength(257)],
    ])(
      "leaves a folder of %s unread, and counts it once however many links point at it",
      (_name, folder) => {
        expect(projectAt(folder)).toEqual({ packages: [pkg("x", "1.0.0")], diagnostics: unread });
      },
    );
  });
});

describe("a lockfile that can't be read gives a diagnostic, never a crash", () => {
  const unreadable = (content: string, message: string) => {
    expect(read(content)).toEqual({
      packages: [],
      diagnostics: [{ level: "warning", message, file: "package-lock.json" }],
    });
  };
  const NOT_JSON =
    "This lockfile isn't valid JSON (a merge conflict or a file cut short is the usual cause), so its packages weren't read.";
  const NOT_OBJECT = "This lockfile isn't a JSON object, so its packages weren't read.";
  const BAD_VERSION =
    "This lockfile has a lockfileVersion the scanner doesn't read (it reads 2 and 3), so its packages weren't read.";
  const NO_PACKAGES = "This lockfile has no packages section, so its packages weren't read.";
  const TOO_LARGE = "This lockfile is larger than 16 MiB, so its packages weren't read.";

  it.each([
    ["empty", ""],
    ["blank", " \r\n\t "],
    ["a merge conflict", `<<<<<<< HEAD\n${fixture("v3")}\n=======\n>>>>>>> main\n`],
    ["plain text", "not a lockfile"],
    ["NUL bytes", "\0\0\0"],
  ])("%s isn't valid JSON", (_name, content) => {
    unreadable(content, NOT_JSON);
  });

  describe("nesting", () => {
    const NESTED =
      "This lockfile is nested more than 100 levels deep, which a lockfile never is, so its packages weren't read.";
    const MIB16 = 16 * 1024 * 1024;

    it("stops 16 MiB of opening brackets before JSON.parse can run out of memory", () => {
      unreadable("[".repeat(MIB16), NESTED);
      unreadable('{"a":'.repeat(Math.floor(MIB16 / 5)), NESTED);
      unreadable('{"a":['.repeat(Math.floor(MIB16 / 6)), NESTED);
    });

    it("allows 100 levels and refuses 101", () => {
      // Valid JSON either way, so only the depth check can tell them apart.
      unreadable(`${"[".repeat(100)}${"]".repeat(100)}`, NOT_OBJECT);
      unreadable(`${"[".repeat(101)}${"]".repeat(101)}`, NESTED);
    });

    it("sees a string end after an escaped backslash, so brackets after it count", () => {
      // The first string ends in one backslash, the second in two: a check that skipped one
      // character too many after a backslash would stay inside the string and miss the brackets.
      const more = ",[".repeat(101);
      unreadable(`${String.raw`["x\\"`}${more}`, NESTED);
      unreadable(`${String.raw`["x\\\\"`}${more}`, NESTED);
    });

    it("counts closing brackets, so a long flat file isn't nested", () => {
      unreadable(`[${"[],".repeat(50_000)}[]]`, NOT_OBJECT);
    });

    it("ignores brackets and escaped quotes inside strings", () => {
      const tricky = `${"[{".repeat(300)}"${"{[".repeat(300)}`;
      const lockfile = lock({ "node_modules/a": { version: "1.0.0", resolved: tricky } });
      expect(read(lockfile).packages).toEqual([pkg("a", "1.0.0", { direct: false })]);
    });
  });

  it("reports a lockfile cut off anywhere as not valid JSON", () => {
    const whole = fixture("v3");
    for (const end of [1, 2, 50, 400, 1500, whole.length - 3, whole.length - 2]) {
      unreadable(whole.slice(0, end), NOT_JSON);
    }
  });

  it.each(["null", "[]", "42", '"text"', "true"])("%s isn't a JSON object", (content) => {
    unreadable(content, NOT_OBJECT);
  });

  it.each([
    ["missing", undefined],
    ["0", 0],
    ["4", 4],
    ["3.5", 3.5],
    ["a string", "3"],
    ["null", null],
    ["an array", [3]],
  ])("a lockfileVersion that is %s isn't read", (_name, version) => {
    unreadable(JSON.stringify({ lockfileVersion: version, packages: { "": {} } }), BAD_VERSION);
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["an array", []],
    ["text", "packages"],
  ])("a packages section that is %s isn't read", (_name, packages) => {
    for (const lockfileVersion of [2, 3]) {
      unreadable(JSON.stringify({ lockfileVersion, packages }), NO_PACKAGES);
    }
  });

  it("reads an empty packages section as a lockfile with no packages", () => {
    expect(readPackages({})).toEqual({ packages: [], diagnostics: [] });
  });

  it("skips entries it can't use, keeps the rest, and reports one count without echoing them", () => {
    const secret = "LEAK-MARKER";
    const result = readPackages({
      "": { dependencies: { good: "1" } },
      "node_modules/good": { version: "1.0.0" },
      "node_modules/also-good": { version: "2.0.0-rc.1+build.5" },
      "node_modules/null-entry": null,
      "node_modules/number-entry": 5,
      "node_modules/array-entry": [],
      "node_modules/text-entry": secret,
      "node_modules/no-version": {},
      "node_modules/number-version": { version: 3 },
      "node_modules/range-version": { version: `^1.0.0 ${secret}` },
      "node_modules/tag-version": { version: "latest" },
      "node_modules/long-version": { version: `1.0.0-${"a".repeat(300)}` },
      [`node_modules/${secret} spaced`]: { version: "1.0.0" },
      "node_modules/": { version: "1.0.0" },
      "node_modules/@scope-only": { version: "1.0.0" },
      "node_modules/../escape": { version: "1.0.0" },
      "node_modules/new\nline": { version: "1.0.0" },
      "node_modules/\u202Eevil": { version: "1.0.0" },
      "node_modules/_underscore": { version: "1.0.0" },
      [`node_modules/${"a".repeat(215)}`]: { version: "1.0.0" },
      [`${secret}node_modules/boundary`]: { version: "1.0.0" },
      "node_modules/bad-alias": { name: `${secret} bad`, version: "1.0.0" },
    });
    // Versions come out normalized by semver: no leading "v", and no build metadata.
    expect(result.packages).toEqual([
      pkg("also-good", "2.0.0-rc.1"),
      pkg("good", "1.0.0", { direct: true }),
    ]);
    expect(result.diagnostics).toEqual([
      {
        level: "warning",
        message: expect.stringContaining("18 entries"),
        file: "package-lock.json",
      },
    ]);
    expect(JSON.stringify(result.diagnostics)).not.toContain(secret);
  });

  it("counts a single unreadable entry in the singular", () => {
    const result = readPackages({ "node_modules/a": {}, "node_modules/b": { version: "1.0.0" } });
    expect(result.diagnostics).toEqual([
      { level: "warning", message: expect.stringContaining("1 entry"), file: "package-lock.json" },
    ]);
  });

  it("counts a git dependency whose package.json has no version, as npm 11 writes it", () => {
    // npm records only `resolved` for it, so there is no version to report.
    const result = readPackages({
      "": { dependencies: { gitdep: "git+ssh://git@example.com/org/gitdep.git", a: "1" } },
      "node_modules/gitdep": {
        resolved:
          "git+ssh://git@example.com/org/gitdep.git#960ffedccf4c17540d55f00d727891786851e854",
      },
      "node_modules/a": { version: "1.0.0" },
    });
    expect(result.packages).toEqual([pkg("a", "1.0.0", { direct: true })]);
    expect(result.diagnostics).toEqual([
      { level: "warning", message: expect.stringContaining("1 entry"), file: "package-lock.json" },
    ]);
  });

  it("accepts a package name of 214 characters", () => {
    const name = "a".repeat(214);
    expect(readPackages({ [`node_modules/${name}`]: { version: "1.0.0" } })).toEqual({
      packages: [pkg(name, "1.0.0")],
      diagnostics: [],
    });
  });

  it("is not fooled by names that are keys of Object.prototype or __proto__", () => {
    const content =
      '{"lockfileVersion":3,"packages":{' +
      '"":{"dependencies":{"__proto__":"1","constructor":"1","toString":"1"}},' +
      '"__proto__":{"version":"9.9.9","polluted":true},' +
      '"node_modules/__proto__":{"version":"1.0.0"},' +
      '"node_modules/constructor":{"version":"2.0.0"},' +
      '"node_modules/toString":{"version":"3.0.0"}}}';
    const result = read(content);
    expect(result.packages).toEqual([
      pkg("constructor", "2.0.0", { direct: true }),
      pkg("toString", "3.0.0", { direct: true }),
    ]);
    expect(result.diagnostics).toHaveLength(1); // node_modules/__proto__: a name npm refuses
    expect(Object.hasOwn(Object.prototype, "polluted")).toBe(false);
    expect(Object.hasOwn(Object.prototype, "version")).toBe(false);
  });

  it("reads past very deep nesting in a field it doesn't use, without overflowing the stack", () => {
    const deep = 100_000;
    const content = `{"lockfileVersion":3,"packages":{"":{"x":${"[".repeat(deep)}${"]".repeat(deep)}}}}`;
    expect(read(content).packages).toEqual([]);
  });

  describe("size", () => {
    const MAX = 16 * 1024 * 1024;

    it("reads a lockfile of exactly 16 MiB of characters", () => {
      const whole = fixture("v3");
      expect(read(whole + " ".repeat(MAX - whole.length))).toEqual({
        packages: BASIC,
        diagnostics: [],
      });
    });

    it("doesn't read one a character longer, and says why", () => {
      const whole = fixture("v3");
      unreadable(whole + " ".repeat(MAX - whole.length + 1), TOO_LARGE);
    });

    it("reads a lockfile with 30,000 packages", () => {
      const packages: Record<string, unknown> = { "": { dependencies: { "pkg-0": "1" } } };
      for (let i = 0; i < 30_000; i++) {
        packages[`node_modules/pkg-${i}`] = { version: "1.0.0" };
      }
      const result = readPackages(packages);
      expect(result.packages).toHaveLength(30_000);
      expect(result.packages.filter((p) => p.direct)).toEqual([
        pkg("pkg-0", "1.0.0", { direct: true }),
      ]);
    }, 20_000);

    it("finds the line of each of 30,000 packages written three lines apiece", () => {
      const packages: Record<string, unknown> = {};
      for (let i = 0; i < 30_000; i++) packages[`node_modules/pkg-${i}`] = { version: "1.0.0" };
      const result = read(JSON.stringify({ lockfileVersion: 3, packages }, null, 2));
      const lines = new Map(result.packages.map((p) => [p.name, p.line]));
      // Line 1 is "{", line 2 the lockfileVersion, line 3 opens packages; each entry takes three.
      expect(lines.size).toBe(30_000);
      expect(lines.get("pkg-0")).toBe(4);
      expect(lines.get("pkg-12345")).toBe(4 + 3 * 12_345);
      expect(lines.get("pkg-29999")).toBe(4 + 3 * 29_999);
    }, 20_000);

    it("looks up 100,000 declared dependencies from the longest allowed folder without slowing down", () => {
      // 8 levels and 255 characters: every lookup walks the whole way up, through long keys.
      const folder = Array.from({ length: 8 }, () => "a".repeat(31)).join("/");
      const dependencies: Record<string, string> = {};
      for (let i = 0; i < 100_000; i++) dependencies[`missing-${i}`] = "1";
      const result = readPackages({
        "": {},
        "node_modules/link": { resolved: folder, link: true },
        [folder]: { name: "deep", version: "1.0.0", dependencies },
        "node_modules/present": { version: "1.0.0" },
      });
      expect(result).toEqual({ packages: [pkg("present", "1.0.0")], diagnostics: [] });
    }, 10_000);
  });
});
