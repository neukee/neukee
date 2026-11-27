import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type LockedPackage, readNpmLockfile } from "./lockfile-npm.js";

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
  flags: Partial<Pick<LockedPackage, "direct" | "hasInstallScript">> = {},
): LockedPackage {
  return { name, version, direct: false, hasInstallScript: false, ...flags };
}

/** The packages map of a lockfile, written as JSON the way npm writes it. */
function lock(packages: Record<string, unknown>, lockfileVersion: unknown = 3): string {
  return JSON.stringify({ lockfileVersion, packages });
}

function readPackages(packages: Record<string, unknown>) {
  return read(lock(packages));
}

/** What `npm install --package-lock-only` produced for the package.json next to each fixture. */
const BASIC: LockedPackage[] = [
  pkg("bufferutil", "4.0.8", { direct: true, hasInstallScript: true }),
  pkg("debug", "2.6.9", { direct: true }),
  pkg("lru-cache", "6.0.0"),
  pkg("ms", "2.0.0"), // nested under debug: a second version of ms
  pkg("ms", "2.1.3", { direct: true }),
  pkg("node-gyp-build", "4.8.4"),
  pkg("semver", "7.6.0", { direct: true }),
  pkg("yallist", "4.0.0"),
];

describe("fixtures made by real npm install --package-lock-only", () => {
  it("reads a v3 lockfile exactly", () => {
    expect(read(fixture("v3"))).toEqual({ packages: BASIC, diagnostics: [] });
  });

  it("reads a v2 lockfile, ignoring its legacy dependencies section", () => {
    expect(read(fixture("v2"))).toEqual({ packages: BASIC, diagnostics: [] });
  });

  it("reads workspaces: dependencies of a workspace package are direct, its links are not packages", () => {
    // bufferutil and ms come from packages/lib, debug from packages/app, semver from the root.
    expect(read(fixture("workspaces"))).toEqual({ packages: BASIC, diagnostics: [] });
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
        message: expect.stringContaining("19 entries"),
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

    it("looks up 100,000 declared dependencies from the deepest allowed folder without slowing down", () => {
      const folder = "a/b/c/d/e/f/g/h";
      const dependencies: Record<string, string> = {};
      for (let i = 0; i < 100_000; i++) dependencies[`missing-${i}`] = "1";
      const result = readPackages({
        "": {},
        "node_modules/link": { resolved: folder, link: true },
        [folder]: { name: "deep", version: "1.0.0", dependencies },
        "node_modules/present": { version: "1.0.0" },
      });
      expect(result).toEqual({ packages: [pkg("present", "1.0.0")], diagnostics: [] });
    }, 20_000);
  });
});
