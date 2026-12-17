import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { LockedPackage } from "./lockfile.js";
import { readNpmLockfile } from "./lockfile-npm.js";
import { readPnpmLockfile } from "./lockfile-pnpm.js";

const fixtures = new URL("../../../fixtures/lockfiles/", import.meta.url);

function fixture(manager: string, name: string, file: string): string {
  return readFileSync(new URL(`${manager}/${name}/${file}`, fixtures), "utf8");
}

function read(content: string) {
  return readPnpmLockfile({ path: "pnpm-lock.yaml", content });
}

function pkg(
  name: string,
  version: string,
  flags: Partial<Pick<LockedPackage, "direct" | "hasInstallScript" | "line">> = {},
): LockedPackage {
  return { name, version, direct: false, hasInstallScript: false, line: 1, ...flags };
}

/** The 1-based line of the first line of `text` that is exactly `  <key>:` (a packages entry). */
function entryLine(text: string, key: string): number {
  return text.split("\n").findIndex((line) => line.trimEnd() === `  ${key}:`) + 1;
}

const WARNING = (message: string) => ({ level: "warning", message, file: "pnpm-lock.yaml" });
const unreadEntries = (count: number) =>
  WARNING(
    `${count} ${count === 1 ? "entry" : "entries"} in this lockfile's packages section use a name, version or form the scanner doesn't read (a git, tarball or file dependency, for one), so the scan may miss packages or direct dependencies.`,
  );

/**
 * The packages of fixtures/lockfiles/*, for the package.json next to each. The lines are where
 * each entry's key is in the file. `script` is the install-script flag a format records.
 */
function basic(text: string, key: (name: string, version: string) => string, script: boolean) {
  const at = (name: string, version: string) => entryLine(text, key(name, version));
  return [
    pkg("bufferutil", "4.0.8", {
      direct: true,
      hasInstallScript: script,
      line: at("bufferutil", "4.0.8"),
    }),
    pkg("debug", "2.6.9", { direct: true, line: at("debug", "2.6.9") }),
    pkg("lru-cache", "6.0.0", { line: at("lru-cache", "6.0.0") }),
    pkg("ms", "2.0.0", { line: at("ms", "2.0.0") }),
    pkg("ms", "2.1.3", { direct: true, line: at("ms", "2.1.3") }),
    pkg("node-gyp-build", "4.8.4", { line: at("node-gyp-build", "4.8.4") }),
    pkg("semver", "7.6.0", { direct: true, line: at("semver", "7.6.0") }),
    pkg("yallist", "4.0.0", { line: at("yallist", "4.0.0") }),
  ];
}
const v9Key = (name: string, version: string) => `${name}@${version}`;
const v6Key = (name: string, version: string) => `/${name}@${version}`;

describe("fixtures written in pnpm's lockfile format from the npm fixture's packages", () => {
  it("reads a lockfile version 9 exactly, and says it records no install-script flag", () => {
    const text = fixture("pnpm", "v9", "pnpm-lock.yaml");
    expect(read(text)).toEqual({
      packages: basic(text, v9Key, false),
      diagnostics: [],
      noInstallScriptFlag: true,
    });
  });

  it("reads a lockfile version 6 exactly, with requiresBuild as the install-script flag", () => {
    const text = fixture("pnpm", "v6", "pnpm-lock.yaml");
    const result = read(text);
    expect(result).toEqual({ packages: basic(text, v6Key, true), diagnostics: [] });
    expect("noInstallScriptFlag" in result).toBe(false);
  });

  it("reads requiresBuild from a version 9 file too, but still says its absence means nothing", () => {
    const text =
      "lockfileVersion: '9.0'\npackages:\n  a@1.0.0:\n    requiresBuild: true\n  b@1.0.0: {}\n";
    expect(read(text)).toEqual({
      packages: [
        pkg("a", "1.0.0", { hasInstallScript: true, line: 3 }),
        pkg("b", "1.0.0", { line: 5 }),
      ],
      diagnostics: [],
      noInstallScriptFlag: true,
    });
  });

  it.each(["v6", "v9"])(
    "lockfile %s names the same packages as npm for the same package.json",
    (name) => {
      const npm = readNpmLockfile({
        path: "package-lock.json",
        content: fixture("npm", "v3", "package-lock.json"),
      });
      const pnpm = read(fixture("pnpm", name, "pnpm-lock.yaml"));
      const normalize = (packages: LockedPackage[]) =>
        packages.map(({ name, version, direct }) => ({ name, version, direct }));
      expect(normalize(pnpm.packages)).toEqual(normalize(npm.packages));
      if (name === "v6") {
        expect(pnpm.packages.map((p) => p.hasInstallScript)).toEqual(
          npm.packages.map((p) => p.hasInstallScript),
        );
      }
    },
  );

  it("counts a package as direct if any workspace importer declares it, and skips link: entries", () => {
    const text = fixture("pnpm", "workspaces", "pnpm-lock.yaml");
    const result = read(text);
    const direct = result.packages.filter((p) => p.direct).map((p) => `${p.name}@${p.version}`);
    expect(direct).toEqual(["bufferutil@4.0.8", "debug@2.6.9", "ms@2.1.3", "semver@7.6.0"]);
    expect(result.packages.map((p) => p.name)).not.toContain("@fixture/lib");
    expect(result.diagnostics).toEqual([]);
  });

  it("reads CRLF line endings the same as LF, with the same lines", () => {
    const lf = fixture("pnpm", "v9", "pnpm-lock.yaml");
    const crlf = fixture("pnpm", "crlf", "pnpm-lock.yaml");
    expect(crlf).toContain("\r\n");
    expect(read(crlf)).toEqual(read(lf));
    expect(read(lf.replaceAll("\n", "\r\n"))).toEqual(read(lf));
  });

  it("accepts a leading byte order mark without moving any line", () => {
    const lf = fixture("pnpm", "v9", "pnpm-lock.yaml");
    expect(read(`${String.fromCodePoint(0xfeff)}${lf}`)).toEqual(read(lf));
  });
});

describe("versions", () => {
  const file = (version: string) =>
    `lockfileVersion: ${version}\npackages:\n  a@1.0.0:\n    resolution: {}\n`;

  it.each(["'6.0'", "6.0", "'9.0'", "9.0", "'9.1'"])("reads lockfileVersion %s", (version) => {
    const v6 = version.includes("6");
    const text = v6
      ? `lockfileVersion: ${version}\npackages:\n  /a@1.0.0:\n    resolution: {}\n`
      : file(version);
    expect(read(text).packages.map((p) => p.name)).toEqual(["a"]);
  });

  it.each(["'5.4'", "5.3", "'7.0'", "'8.0'", "'10.0'", "'6'", "[]", "x", "{}", "''"])(
    "refuses lockfileVersion %s with a diagnostic that does not repeat it",
    (version) => {
      const result = read(file(version));
      expect(result.packages).toEqual([]);
      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics[0]).toMatchObject({ level: "warning", file: "pnpm-lock.yaml" });
      expect(result.diagnostics[0]?.message).toMatch(/lockfileVersion the scanner doesn't read/);
    },
  );

  it("advises pnpm 8 or later for a lockfile of pnpm 7 and older", () => {
    const [diagnostic] = read(file("'5.4'")).diagnostics;
    expect(diagnostic?.message).toMatch(/pnpm 7 and older/);
    expect(diagnostic?.message).toMatch(/pnpm install with pnpm 8 or later/);
  });

  it("advises pnpm 8 or later for a real-shaped lockfile 5.4, which writes dependencies on one line", () => {
    const text = [
      "lockfileVersion: 5.4",
      "specifiers:",
      "  debug: ^2.6.9",
      "dependencies:",
      "  debug: 2.6.9",
      "packages:",
      "  /debug/2.6.9:",
      "    resolution: {integrity: sha512-x}",
      "    dev: false",
      "",
    ].join("\n");
    const [diagnostic] = read(text).diagnostics;
    expect(diagnostic?.message).toMatch(/lockfileVersion the scanner doesn't read/);
    expect(diagnostic?.message).toMatch(/pnpm install with pnpm 8 or later/);
  });

  it.each(["'7.0'", "'8.0'", "'10.0'", "'9.0x'", "'9.x'"])(
    "gives no pnpm 7 advice for lockfileVersion %s",
    (version) => {
      const [diagnostic] = read(file(version)).diagnostics;
      expect(diagnostic?.message).toMatch(/lockfileVersion the scanner doesn't read/);
      expect(diagnostic?.message).not.toMatch(/pnpm 7/);
    },
  );

  it("refuses a file with no lockfileVersion", () => {
    expect(read("packages: {}\n").diagnostics[0]?.message).toMatch(/lockfileVersion/);
  });

  it("reads a project without dependencies, which has no packages section, as empty", () => {
    const text = "lockfileVersion: '9.0'\nsettings: {}\nimporters:\n  .: {}\n";
    expect(read(text)).toEqual({ packages: [], diagnostics: [], noInstallScriptFlag: true });
  });

  it("refuses a file that declares dependencies but has no packages section", () => {
    const text =
      "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      a:\n        specifier: 1.0.0\n        version: 1.0.0\n";
    const result = read(text);
    expect(result.packages).toEqual([]);
    expect(result.diagnostics[0]?.message).toMatch(/no packages section/);
    // The same for version 6, whose root project declares dependencies at the top.
    const v6 =
      "lockfileVersion: '6.0'\ndependencies:\n  a:\n    specifier: 1.0.0\n    version: 1.0.0\n";
    expect(read(v6).diagnostics[0]?.message).toMatch(/no packages section/);
  });
});

describe("shapes of keys and versions", () => {
  const lock9 = (importers: string, packages: string) =>
    `lockfileVersion: '9.0'\nimporters:\n  .:\n${importers}\npackages:\n${packages}\n`;

  it("reads scoped names, and strips a peer suffix from the key and the importer's version", () => {
    const text = lock9(
      [
        "    dependencies:",
        "      '@babel/core':",
        "        specifier: ^7.0.0",
        "        version: 7.24.0",
        "      react-dom:",
        "        specifier: ^18.0.0",
        "        version: 18.2.0(react@18.2.0)",
      ].join("\n"),
      [
        "  '@babel/core@7.24.0':",
        "    resolution: {}",
        "  react-dom@18.2.0:",
        "    resolution: {}",
      ].join("\n"),
    );
    expect(read(text).packages).toEqual([
      pkg("@babel/core", "7.24.0", { direct: true, line: entryLine(text, "'@babel/core@7.24.0'") }),
      pkg("react-dom", "18.2.0", { direct: true, line: entryLine(text, "react-dom@18.2.0") }),
    ]);
  });

  it("reads an alias in the importer as a direct dependency of the real package", () => {
    const text = lock9(
      "    dependencies:\n      my-react:\n        specifier: npm:react@^18\n        version: react@18.2.0",
      "  react@18.2.0:\n    resolution: {}",
    );
    expect(read(text).packages).toEqual([
      pkg("react", "18.2.0", { direct: true, line: entryLine(text, "react@18.2.0") }),
    ]);
  });

  it("merges the peer variants of a version 6 key into one package", () => {
    const text = [
      "lockfileVersion: '6.0'",
      "dependencies:",
      "  react-dom:",
      "    specifier: ^18.0.0",
      "    version: 18.2.0(react@18.2.0)",
      "packages:",
      "  /react-dom@18.2.0(react@17.0.2):",
      "    resolution: {}",
      "  /react-dom@18.2.0(react@18.2.0):",
      "    resolution: {}",
      "    requiresBuild: true",
      "",
    ].join("\n");
    expect(read(text).packages).toEqual([
      pkg("react-dom", "18.2.0", { direct: true, hasInstallScript: true, line: 7 }),
    ]);
  });

  it("reads an alias in a version 6 importer", () => {
    const text = [
      "lockfileVersion: '6.0'",
      "dependencies:",
      "  my-react:",
      "    specifier: npm:react@^18",
      "    version: /react@18.2.0",
      "packages:",
      "  /react@18.2.0:",
      "    resolution: {}",
      "",
    ].join("\n");
    expect(read(text).packages).toEqual([pkg("react", "18.2.0", { direct: true, line: 7 })]);
  });

  it("reads the root project of a version 6 file and its importers section together", () => {
    const text = [
      "lockfileVersion: '6.0'",
      "dependencies:",
      "  a:",
      "    specifier: 1.0.0",
      "    version: 1.0.0",
      "importers:",
      "  packages/x:",
      "    devDependencies:",
      "      b:",
      "        specifier: 2.0.0",
      "        version: 2.0.0",
      "packages:",
      "  /a@1.0.0:",
      "    resolution: {}",
      "  /b@2.0.0:",
      "    resolution: {}",
      "  /c@3.0.0:",
      "    resolution: {}",
      "",
    ].join("\n");
    expect(read(text).packages.map((p) => `${p.name} ${p.direct}`)).toEqual([
      "a true",
      "b true",
      "c false",
    ]);
  });

  it("counts a quoted key and a double-quoted key as the key's own line, and reads past comments", () => {
    const text = [
      "lockfileVersion: '9.0'",
      "packages: # all of them",
      `  "a@1.0.0":`,
      "    resolution: {}",
      "  'b@2.0.0': {}",
      "  c@3.0.0: # no flag here",
      "    requiresBuild: true # a native build",
      "",
    ].join("\n");
    expect(read(text).packages).toEqual([
      pkg("a", "1.0.0", { line: 3 }),
      pkg("b", "2.0.0", { line: 5 }),
      pkg("c", "3.0.0", { hasInstallScript: true, line: 6 }),
    ]);
  });

  it("reads on after a list written at its key's indentation, and a bare dash item", () => {
    const text = [
      "lockfileVersion: '9.0'",
      "ignoredOptionalDependencies:",
      "-",
      "- a",
      "packages:",
      "  a@1.0.0: {}",
      "",
    ].join("\n");
    expect(read(text).packages.map((p) => p.name)).toEqual(["a"]);
  });

  it("keeps the flag of the first of two entries for one package", () => {
    const text = [
      "lockfileVersion: '6.0'",
      "packages:",
      "  /a@1.0.0(x@1.0.0):",
      "    requiresBuild: true",
      "  /a@1.0.0(x@2.0.0):",
      "    resolution: {}",
      "",
    ].join("\n");
    expect(read(text).packages).toEqual([pkg("a", "1.0.0", { hasInstallScript: true, line: 3 })]);
  });

  it("counts a quote inside a quoted key, and a version 6 key with no slash, as unread", () => {
    const quote = "lockfileVersion: '9.0'\npackages:\n  'a''b@1.0.0': {}\n  c@1.0.0: {}\n";
    expect(read(quote).packages.map((p) => p.name)).toEqual(["c"]);
    expect(read(quote).diagnostics).toEqual([unreadEntries(1)]);
    const slash = "lockfileVersion: '6.0'\npackages:\n  xa@1.0.0: {}\n  /b@1.0.0: {}\n";
    expect(read(slash).packages.map((p) => p.name)).toEqual(["b"]);
    expect(read(slash).diagnostics).toEqual([unreadEntries(1)]);
  });

  it("takes a hash as a comment after a space or a tab, not glued to the value", () => {
    const text = (version: string) =>
      `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      a:\n        specifier: 1.0.0\n        version: ${version}\npackages:\n  a@1.0.0: {}\n`;
    expect(read(text("1.0.0 # why")).packages[0]?.direct).toBe(true);
    expect(read(text("1.0.0\t# why")).packages[0]?.direct).toBe(true);
    expect(read(text("1.0.0#why")).packages[0]?.direct).toBe(false);
    const flag = (comment: string) =>
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    requiresBuild: true${comment}\n`;
    expect(read(flag("\t# why")).packages[0]?.hasInstallScript).toBe(true);
    expect(read(flag(" # why")).packages[0]?.hasInstallScript).toBe(true);
  });

  it("takes a tab after a colon as the separator, with a colon later in the line", () => {
    const flag = (rest: string) =>
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    requiresBuild:${rest}\n`;
    expect(read(flag("\ttrue # note: x")).packages[0]?.hasInstallScript).toBe(true);
    expect(read(flag(" true # note: x")).packages[0]?.hasInstallScript).toBe(true);
    const importer = `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      a:\n        specifier: 1.0.0\n        version:\t1.0.0 # note: x\npackages:\n  a@1.0.0: {}\n`;
    expect(read(importer).packages[0]?.direct).toBe(true);
  });

  it("reads requiresBuild as a sibling of the first field after a one-space colon", () => {
    const text =
      "lockfileVersion: '6.0'\npackages:\n  ? /a@1.0.0\n  : engines: {node: '>=1'}\n    requiresBuild: true\n";
    const result = read(text);
    expect(result.diagnostics).toEqual([]);
    expect(result.packages.map((p) => [p.name, p.hasInstallScript])).toEqual([["a", true]]);
  });

  // pnpm's loader merges only an implicit `<<` key; an explicit `? <<` is stored as a literal key
  // (checked by the Opus review of 6b549b7 against @zkochan/js-yaml 0.0.9 in pnpm 10.28.0). Its value
  // is then no field of the entry, so it hides nothing from the entry's own `requiresBuild`.
  it("reads an explicit `? <<` key as a literal key, not a merge", () => {
    const text =
      "lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    ? <<\n    : requiresBuild: true\n  /b@1.0.0:\n    requiresBuild: true\n";
    const result = read(text);
    expect(result.diagnostics).toEqual([]);
    expect(result.packages.map((p) => [p.name, p.hasInstallScript])).toEqual([
      ["a", false],
      ["b", true],
    ]);
  });

  // pnpm 9 writes the dependencies of a project under `importers` and none at the top, and its
  // loader ignores a top-level block, so the reader does too, and says so.
  it.each(["dependencies", "devDependencies", "optionalDependencies"])(
    "ignores a top-level %s block in a version 9 file, with one warning",
    (field) => {
      const text = `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      a:\n        specifier: 1.0.0\n        version: 1.0.0\n${field}:\n  b:\n    specifier: 1.0.0\n    version: 1.0.0\npackages:\n  a@1.0.0: {}\n  b@1.0.0: {}\n`;
      const result = read(text);
      expect(result.packages.map((p) => [p.name, p.direct])).toEqual([
        ["a", true],
        ["b", false],
      ]);
      expect(result.diagnostics).toEqual([
        {
          level: "warning",
          file: "pnpm-lock.yaml",
          message: expect.stringMatching(
            /^This lockfile has a top-level dependency block \(line 8\), which the version 9 format doesn't have, so the scanner ignored it and took direct dependencies from importers only\. Regenerate .{12,}$/,
          ),
        },
      ]);
    },
  );

  it("reads a top-level dependencies block of version 6 as the root project's, with no warning", () => {
    const text =
      "lockfileVersion: '6.0'\ndependencies:\n  b:\n    specifier: 1.0.0\n    version: 1.0.0\npackages:\n  /b@1.0.0: {}\n";
    const result = read(text);
    expect(result.diagnostics).toEqual([]);
    expect(result.packages.map((p) => [p.name, p.direct])).toEqual([["b", true]]);
  });

  it("reads a plain or single-quoted key with a backslash: pnpm writes one, and decodes nothing", () => {
    const text =
      "lockfileVersion: '6.0'\noverrides:\n  a\\b: 1\n  'c\\d': 2\npackages:\n  /a@1.0.0:\n    requiresBuild: true\n";
    const result = read(text);
    expect(result.diagnostics).toEqual([]);
    expect(result.packages.map((p) => [p.name, p.hasInstallScript])).toEqual([["a", true]]);
  });

  it("reads a quoted '<<' key and a double-quoted value with an escape, as pnpm writes them", () => {
    const text =
      "lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    '<<': x\n    deprecated: \"Use b\\tinstead\"\n    requiresBuild: true\n";
    const result = read(text);
    expect(result.diagnostics).toEqual([]);
    expect(result.packages.map((p) => [p.name, p.hasInstallScript])).toEqual([["a", true]]);
  });

  it("reads a line of only spaces and a tab as blank", () => {
    const text = "lockfileVersion: '9.0'\n  \t\npackages:\n  a@1.0.0: {}\n";
    expect(read(text).packages.map((p) => p.name)).toEqual(["a"]);
  });

  it("counts a lone carriage return as a line end, like CR LF and LF", () => {
    const lines = ["lockfileVersion: '9.0'", "packages:", "  a@1.0.0: {}", "  b@1.0.0: {}", ""];
    const expected = read(lines.join("\n")).packages;
    expect(expected.map((p) => p.line)).toEqual([3, 4]);
    expect(read(lines.join("\r")).packages).toEqual(expected);
    expect(read(lines.join("\r\n")).packages).toEqual(expected);
  });

  it("reads requiresBuild only as a package's own field, and only as the plain boolean", () => {
    const text = [
      "lockfileVersion: '6.0'",
      "packages:",
      "  /nested@1.0.0:",
      "    dependencies:",
      "      requiresBuild: true",
      "  /scalar@1.0.0:",
      "    deprecated: |-",
      "      requiresBuild: true",
      "  /folded@1.0.0:",
      "    deprecated: some text",
      "      requiresBuild: true",
      "  /barely@1.0.0:",
      "    deprecated: some text",
      "     requiresBuild: true",
      "  /quoted@1.0.0:",
      "    requiresBuild: 'true'",
      "  /false@1.0.0:",
      "    requiresBuild: false",
      "  /plain@1.0.0:",
      "    requiresBuild: true",
      "  /capitalized@1.0.0:",
      "    requiresBuild: TRUE",
      "snapshots:",
      "  /snap@1.0.0:",
      "    requiresBuild: true",
      "",
    ].join("\n");
    const flags = Object.fromEntries(read(text).packages.map((p) => [p.name, p.hasInstallScript]));
    expect(flags).toEqual({
      nested: false,
      scalar: false,
      folded: false,
      barely: false,
      quoted: false,
      false: false,
      plain: true,
      capitalized: true,
    });
  });

  it("does not take the text of a folded or block value for the structure around it", () => {
    const text = [
      "lockfileVersion: '9.0'",
      "importers:",
      "  .:",
      "    dependencies:",
      "      a:",
      "        specifier: >-",
      "          version: 7.0.0",
      "        version: 1.0.0",
      "ignoredOptionalDependencies:",
      "  - b",
      "  - version: 5.0.0",
      "    requiresBuild: true",
      "packages:",
      "  a@1.0.0: {}",
      "  a@7.0.0: {}",
      "",
    ].join("\n");
    expect(read(text).packages.map((p) => `${p.name}@${p.version} ${p.direct}`)).toEqual([
      "a@1.0.0 true",
      "a@7.0.0 false",
    ]);
  });

  it("reads a duplicate key once, with the earlier line, and any of its flags", () => {
    const text = [
      "lockfileVersion: '6.0'",
      "packages:",
      "  /a@1.0.0:",
      "    resolution: {}",
      "  /a@1.0.0:",
      "    requiresBuild: true",
      "",
    ].join("\n");
    expect(read(text).packages).toEqual([pkg("a", "1.0.0", { hasInstallScript: true, line: 3 })]);
  });

  it("sorts by name and then version, whatever the order in the file", () => {
    const text =
      "lockfileVersion: '9.0'\npackages:\n  b@1.0.0: {}\n  a@2.0.0: {}\n  a@10.0.0: {}\n  a@1.0.0: {}\n";
    expect(read(text).packages.map((p) => `${p.name}@${p.version}`)).toEqual([
      "a@1.0.0",
      "a@10.0.0",
      "a@2.0.0",
      "b@1.0.0",
    ]);
  });

  it("counts entries it cannot read in one warning, and never repeats them", () => {
    const text = [
      "lockfileVersion: '9.0'",
      "packages:",
      "  good@1.0.0: {}",
      "  SECRET-name with spaces@1.0.0: {}",
      "  nope@SECRET-not-a-version: {}",
      "  tarball@https://example.com/SECRET.tgz: {}",
      "  noat: {}",
      "  __proto__@1.0.0: {}",
      "  numeric@1.0.0: 7",
      "",
    ].join("\n");
    const result = read(text);
    expect(result.packages.map((p) => p.name)).toEqual(["good"]);
    expect(result.diagnostics).toEqual([unreadEntries(6)]);
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });

  it("is not fooled by names that are also properties of every object", () => {
    const text = [
      "lockfileVersion: '9.0'",
      "importers:",
      "  .:",
      "    dependencies:",
      "      constructor:",
      "        specifier: 1.0.0",
      "        version: 1.0.0",
      "      toString:",
      "        specifier: 1.0.0",
      "        version: 1.0.0",
      "packages:",
      "  constructor@1.0.0: {}",
      "  hasOwnProperty@1.0.0: {}",
      "  toString@1.0.0: {}",
      "  __proto__@1.0.0: {}",
      "",
    ].join("\n");
    const result = read(text);
    expect(result.packages.map((p) => `${p.name} ${p.direct}`)).toEqual([
      "constructor true",
      "hasOwnProperty false",
      "toString true",
    ]);
  });
});

describe("what pnpm writes that a first reader missed or refused", () => {
  const head9 = "lockfileVersion: '9.0'\n";
  const line9 = "lockfileVersion: '9.0'";

  it("reads a key longer than 1024 characters, which pnpm writes as `? key` and `: value`", () => {
    const peers = `(${"p@1.0.0)(".repeat(150)}q@1.0.0)`;
    const text = [
      "lockfileVersion: '6.0'",
      "packages:",
      "  /a@1.0.0:",
      "    resolution: {integrity: sha512-x}",
      `  ? /next@15.0.0${peers}`,
      "  : resolution: {integrity: sha512-y}",
      "    requiresBuild: true",
      "    dev: false",
      "  /z@1.0.0:",
      "    resolution: {integrity: sha512-z}",
      "",
    ].join("\n");
    expect(read(text)).toEqual({
      packages: [
        pkg("a", "1.0.0", { line: 3 }),
        pkg("next", "15.0.0", { hasInstallScript: true, line: 5 }),
        pkg("z", "1.0.0", { line: 9 }),
      ],
      diagnostics: [],
    });
  });

  it("reads past an explicit key of a section it doesn't use, a quoted one, and one with no entries", () => {
    const text = [
      line9,
      "snapshots:",
      "  ? 'a@1.0.0(b@1.0.0)'",
      "  : dependencies:",
      "      b: 1.0.0",
      "  ? c@1.0.0 # a comment",
      "  :",
      "    dependencies: {}",
      "packages:",
      "  ? 'a@1.0.0'",
      "  :",
      "    resolution: {}",
      "",
    ].join("\n");
    expect(read(text).packages).toEqual([pkg("a", "1.0.0", { line: 10 })]);
  });

  it("skips the environment document pnpm 11 writes first, and counts the lines it has", () => {
    const text = [
      "---",
      "lockfileVersion: '9.0'",
      "importers:",
      "  .:",
      "    configDependencies: {}",
      "---",
      "lockfileVersion: '9.0'",
      "packages:",
      "  a@1.0.0: {}",
      "",
    ].join("\n");
    expect(read(text)).toEqual({
      packages: [pkg("a", "1.0.0", { line: 9 })],
      diagnostics: [],
      noInstallScriptFlag: true,
    });
  });

  it("reads an explicit key whose value is an empty map, or has a comment after its colon", () => {
    const text = [
      line9,
      "snapshots:",
      "  ? a@1.0.0",
      "  : {}",
      "  ? b@1.0.0",
      "  : # the dependencies follow",
      "    dependencies: {}",
      "packages:",
      "  a@1.0.0: {}",
      "",
    ].join("\n");
    expect(read(text).packages).toEqual([pkg("a", "1.0.0", { line: 9 })]);
    expect(read(text).diagnostics).toEqual([]);
  });

  it("refuses a line under a closed empty map instead of skipping it as the map's value", () => {
    // `{}` closes on its own line, so a deeper line can't belong to it (YAML calls it an error).
    // Skipping it hid a `requiresBuild` or a package without a word (CodeRabbit, PR #37).
    const explicit = [
      "lockfileVersion: '6.0'",
      "packages:",
      "  ? /a@1.0.0",
      "  : {}",
      "      requiresBuild: true",
      "",
    ];
    const plain = [
      "lockfileVersion: '6.0'",
      "packages:",
      "  /a@1.0.0: {}",
      "      requiresBuild: true",
      "",
    ];
    for (const lines of [explicit, plain]) {
      const result = read(lines.join("\n"));
      expect(result.packages).toEqual([]);
      expect(result.diagnostics).toHaveLength(1);
      expect(result.diagnostics[0]?.message).toMatch(/isn't in the form pnpm writes/);
    }
  });

  it("ends the environment document at a line that is exactly three dashes", () => {
    const text = [
      "---",
      "x: 1",
      "--- not a marker",
      "---",
      line9,
      "packages:",
      "  a@1.0.0: {}",
      "",
    ].join("\n");
    expect(read(text).packages).toEqual([pkg("a", "1.0.0", { line: 7 })]);
  });

  it("counts optionalDependencies of an importer and of a version 6 root as direct", () => {
    const v9 = [
      line9,
      "importers:",
      "  .:",
      "    optionalDependencies:",
      "      fsevents:",
      "        specifier: 2.3.3",
      "        version: 2.3.3",
      "packages:",
      "  fsevents@2.3.3: {}",
      "",
    ].join("\n");
    expect(read(v9).packages).toEqual([pkg("fsevents", "2.3.3", { direct: true, line: 9 })]);
    const v6 = [
      "lockfileVersion: '6.0'",
      "optionalDependencies:",
      "  fsevents:",
      "    specifier: 2.3.3",
      "    version: 2.3.3",
      "packages:",
      "  /fsevents@2.3.3: {}",
      "",
    ].join("\n");
    expect(read(v6).packages).toEqual([pkg("fsevents", "2.3.3", { direct: true, line: 7 })]);
  });

  it("counts a version only where an importer's dependency has it", () => {
    const text = [
      line9,
      "importers:",
      "  .:",
      "    dependenciesMeta:",
      "      b:",
      "        version: 2.0.0",
      "    dependencies:",
      "      a:",
      "        specifier: 1.0.0",
      "        version: 1.0.0",
      "        nested:",
      "          version: 3.0.0",
      "packages:",
      "  a@1.0.0: {}",
      "  a@3.0.0: {}",
      "  b@2.0.0: {}",
      "",
    ].join("\n");
    expect(read(text).packages.map((p) => `${p.name}@${p.version} ${p.direct}`)).toEqual([
      "a@1.0.0 true",
      "a@3.0.0 false",
      "b@2.0.0 false",
    ]);
  });

  it("reads prerelease and build versions, and a v prefix, in keys and in importers", () => {
    const text = [
      line9,
      "importers:",
      "  .:",
      "    dependencies:",
      "      next:",
      "        specifier: canary",
      "        version: 15.0.0-canary.12(react@19.0.0-rc.1)",
      "packages:",
      "  next@15.0.0-canary.12: {}",
      "  react@19.0.0-rc.1: {}",
      "  b@1.2.3+build.5: {}",
      "  v@v2.0.0: {}",
      "",
    ].join("\n");
    expect(read(text).packages.map((p) => `${p.name}@${p.version} ${p.direct}`)).toEqual([
      "b@1.2.3 false",
      "next@15.0.0-canary.12 true",
      "react@19.0.0-rc.1 false",
      "v@2.0.0 false",
    ]);
  });

  it("refuses a version that has text after its closing quote, instead of reading it as transitive", () => {
    const text = [
      line9,
      "importers:",
      "  .:",
      "    dependencies:",
      "      a:",
      "        specifier: 1.0.0",
      "        version: '1.0.0' junk",
      "packages:",
      "  a@1.0.0: {}",
      "",
    ].join("\n");
    const result = read(text);
    expect(result.packages).toEqual([]);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.message).toMatch(/isn't in the form pnpm writes/);
  });

  it("reads requiresBuild only one level below its entry", () => {
    const text = [
      "lockfileVersion: '6.0'",
      "packages:",
      "  /a@1.0.0:",
      "    engines:",
      "      requiresBuild: true",
      "",
    ].join("\n");
    expect(read(text).packages).toEqual([pkg("a", "1.0.0", { line: 3 })]);
  });

  it("reads an empty packages section with a comment after it", () => {
    expect(read(`${head9}packages: {} # none\n`).diagnostics).toEqual([]);
  });

  it("counts a version 9 key that starts with a slash, and a name with an escaped quote, as unread", () => {
    const text = `${head9}packages:\n  /a@1.0.0: {}\n  "b\\"c@1.0.0": {}\n  d@1.0.0: {}\n`;
    const result = read(text);
    expect(result.packages.map((p) => p.name)).toEqual(["d"]);
    expect(result.diagnostics).toEqual([unreadEntries(2)]);
  });
});

describe("bad input gives a diagnostic and never echoes the file", () => {
  const SECRET = "SECRET-TOKEN-1234";
  const bad = (content: string) => {
    const result = read(content);
    expect(result.packages).toEqual([]);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({ level: "warning", file: "pnpm-lock.yaml" });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    return result.diagnostics[0]?.message ?? "";
  };
  const head = "lockfileVersion: '9.0'\n";

  const REFUSED: [string, string][] = [
    [
      "a merge conflict",
      `<<<<<<< HEAD\nlockfileVersion: '9.0'\n=======\n${SECRET}: x\n>>>>>>> branch\n`,
    ],
    ["a tab for indentation", `${head}packages:\n\t${SECRET}@1.0.0: {}\n`],
    ["two documents", `${head}---\n${SECRET}: 1\n`],
    ["a list", `${head}- ${SECRET}\n- 2\n`],
    ["a flow mapping as the root", `{lockfileVersion: '9.0', packages: {${SECRET}@1.0.0: {}}}`],
    ["a scalar", SECRET],
    ["null", "~\n"],
    ["a root that is indented", `  lockfileVersion: '9.0'\n  packages: {}\n`],
    ["a stray line", `${head}packages:\n  a@1.0.0: {}\n  ${SECRET}\n`],
    ["a quote that never closes", `${head}packages:\n  'a@1.0.0: {}\n  ${SECRET}: 1\n`],
    ["an anchor as a key", `${head}&anchor ${SECRET}: 1\n`],
    ["a complex key with a scalar value", `${head}? ${SECRET}\n: 1\n`],
    ["a complex key with no value line", `${head}? ${SECRET}\nb: 1\n`],
    ["a complex key cut off", `${head}? ${SECRET}\n`],
    ["a complex key that is a list", `${head}? [${SECRET}]\n: a: 1\n`],
    ["a complex key that is a map", `${head}? {}\n: ${SECRET}: 1\n`],
    [
      "an importer's dependency written as an empty map",
      `${head}importers:\n  .:\n    dependencies:\n      a: {}\npackages:\n  a@1.0.0: {}\n  '${SECRET}@1.0.0': {}\n`,
    ],
    ["a second document after the first line", `${head}---\nx: 1\n---\n${SECRET}: 1\n`],
    ["a complex key whose value is indented less", `${head}packages:\n  ? ${SECRET}\n: x: 1\n`],
    ["a value with no key", `${head}: ${SECRET}\n`],
    ["a quoted key with a space before the colon", `${head}packages:\n  '${SECRET}@1.0.0' : {}\n`],
    ["a scoped name that is not quoted", `${head}packages:\n  @${SECRET}/a@1.0.0: {}\n`],
    ["a tab in the middle of a block value", `${head}settings: >\n  \t${SECRET}\n`],
    ["a list under packages", `${head}packages:\n  - ${SECRET}@1.0.0\n`],
    [
      "a list at the left edge under a package entry",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    dev: false\n- ${SECRET}\n  /b@1.0.0:\n    requiresBuild: true\n`,
    ],
    [
      "a single quote that never closes, on requiresBuild",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    requiresBuild: '${SECRET}\n`,
    ],
    [
      "a double quote that never closes, on requiresBuild",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    requiresBuild: "${SECRET}\n`,
    ],
    [
      "text after the closing quote of a value",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    requiresBuild: 'true' ${SECRET}\n`,
    ],
    [
      "a quote that never closes before a requiresBuild line",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    resolution: '${SECRET}\n    requiresBuild: true\n`,
    ],
    [
      "a quote that never closes in an importer's version",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        version: '${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a quote that never closes in the value of an explicit key",
      `lockfileVersion: '6.0'\npackages:\n  ? /a@1.0.0\n  : '${SECRET}\n`,
    ],
    [
      "a list under an importer's dependencies",
      `${head}importers:\n  .:\n    dependencies:\n      - ${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a list under an importer's project",
      `${head}importers:\n  .:\n    - ${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a list under the root dependencies of version 6",
      `lockfileVersion: '6.0'\ndependencies:\n  - ${SECRET}\npackages:\n  /a@1.0.0: {}\n`,
    ],
    [
      "a list as the value of a package entry",
      `${head}packages:\n  a@1.0.0:\n  - version: ${SECRET}\n    requiresBuild: true\n`,
    ],
    [
      "an importer's project written on one line",
      `${head}importers:\n  .: {dependencies: {a: {specifier: 1.0.0, version: ${SECRET}}}}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "an importer's dependencies written on one line",
      `${head}importers:\n  .:\n    dependencies: {a: {specifier: 1.0.0, version: ${SECRET}}}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "the importers section written on one line",
      `${head}importers: {.: {dependencies: {a: {version: ${SECRET}}}}}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "an importer's project that is only a word",
      `${head}importers:\n  .: ${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a root project's dependencies of version 6 written on one line",
      `lockfileVersion: '6.0'\ndependencies: {a: {specifier: 1.0.0, version: ${SECRET}}}\npackages:\n  /a@1.0.0: {}\n`,
    ],
    [
      "a list at the left edge after an open field of a package entry",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    os:\n    - darwin\n- ${SECRET}\n  /b@1.0.0:\n    requiresBuild: true\n`,
    ],
    [
      "an alias as an importer's version",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: 1.0.0\n        version: *${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "an anchor on an importer's version",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: 1.0.0\n        version: &${SECRET} 1.0.0\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a tag on an importer's version",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: 1.0.0\n        version: !!str ${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a block scalar as an importer's version",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: 1.0.0\n        version: >-\n          ${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a tag on requiresBuild",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    requiresBuild: !!bool ${SECRET}\n`,
    ],
    [
      "an anchor on requiresBuild",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    requiresBuild: &${SECRET} true\n`,
    ],
    [
      "a merge key in a package entry",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    <<: *${SECRET}\n`,
    ],
    [
      "a merge key in an importer's project",
      `${head}importers:\n  .:\n    <<: *${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    // pnpm's loader merges these keys, so a value they bring in would be missed.
    [
      "a merge key with a flow map, in a package entry",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    <<: {requiresBuild: true, x: ${SECRET}}\n`,
    ],
    [
      "a merge key with a block map, in a package entry",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    <<:\n      requiresBuild: true\n      x: ${SECRET}\n`,
    ],
    [
      "a merge key with a flow map, in an importer's project",
      `${head}importers:\n  .:\n    <<: {dependencies: {a: {specifier: ${SECRET}, version: 1.0.0}}}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a merge key with a block map, in an importer's dependency",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        <<:\n          version: 1.0.0\n          specifier: ${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a merge key under an importer's dependencies",
      `${head}importers:\n  .:\n    dependencies:\n      <<:\n        a:\n          version: 1.0.0\n          specifier: ${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a merge key at the root of version 6",
      `lockfileVersion: '6.0'\n<<: {dependencies: {a: {specifier: ${SECRET}, version: 1.0.0}}}\npackages:\n  /a@1.0.0: {}\n`,
    ],
    [
      "a merge key of an anchor kept inside a flow value",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    x: [&${SECRET} {requiresBuild: true}]\n    <<: [*${SECRET}]\n`,
    ],
    // pnpm's loader decodes the escapes of a double-quoted key; the reader doesn't.
    [
      "a double-quoted requiresBuild with an escape",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    "requires\\x42uild": true\n    x: ${SECRET}\n`,
    ],
    [
      "a double-quoted version key with an escape",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: ${SECRET}\n        "versio\\x6e": 1.0.0\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a double-quoted dependencies key with an escape",
      `${head}importers:\n  .:\n    "dependencie\\x73":\n      a:\n        specifier: ${SECRET}\n        version: 1.0.0\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a double-quoted importers key with an escape",
      `${head}"importer\\x73":\n  .:\n    dependencies:\n      a:\n        specifier: ${SECRET}\n        version: 1.0.0\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a double-quoted packages key with an escape",
      `${head}"package\\x73":\n  a@1.0.0:\n    x: ${SECRET}\n`,
    ],
    [
      "a double-quoted dependency name with an escape",
      `${head}importers:\n  .:\n    dependencies:\n      "\\x61":\n        specifier: ${SECRET}\n        version: 1.0.0\npackages:\n  a@1.0.0: {}\n`,
    ],
    ["an explicit key with an escape", `${head}? "packag\\x65s"\n: ${SECRET}: 1\n`],
    [
      "an explicit key with an escape after two spaces",
      `${head}importers:\n  .:\n    ?  "dependencie\\x73"\n    :\n      a:\n        specifier: ${SECRET}\n        version: 1.0.0\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "an importer's version with an escape",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: ${SECRET}\n        version: "1.0.\\x30"\npackages:\n  a@1.0.0: {}\n`,
    ],
    // YAML, and so pnpm's loader, takes a tab after the colon as the separator too.
    [
      "a packages section written inline after a tab",
      `lockfileVersion: '6.0'\npackages:\t{/a@1.0.0: {requiresBuild: true, x: ${SECRET}}}\n`,
    ],
    [
      "a merge key after a tab",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    <<:\t{requiresBuild: true, x: ${SECRET}}\n`,
    ],
    [
      "an importer's dependencies written inline after a tab",
      `${head}importers:\n  .:\n    dependencies:\t{a: {specifier: ${SECRET}, version: 1.0.0}}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "the importers section written inline after a tab",
      `${head}importers:\t{.: {dependencies: {a: {version: ${SECRET}}}}}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a double-quoted alias with an escape, under the root dependencies of version 6",
      `lockfileVersion: '6.0'\ndependencies:\n  "\\x61":\n    specifier: ${SECRET}\n    version: 1.0.0\npackages:\n  /a@1.0.0: {}\n`,
    ],
    [
      "a line under a closed empty map",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0: {}\n      requiresBuild: ${SECRET}\n`,
    ],
    // The first field of a compact mapping sets the column of its siblings; the reader counts two.
    [
      "a compact mapping after more than one space",
      `lockfileVersion: '6.0'\npackages:\n  ? /a@1.0.0\n  :   engines: {node: ${SECRET}}\n      requiresBuild: true\n`,
    ],
    [
      "a compact mapping after a space and a tab",
      `lockfileVersion: '6.0'\npackages:\n  ? /a@1.0.0\n  : \tengines: {node: ${SECRET}}\n    requiresBuild: true\n`,
    ],
    // pnpm writes both fields of a dependency; one with no version would read as transitive.
    [
      "an importer's dependency with no version",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: ${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "an importer's first dependency with no version",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: ${SECRET}\n      b:\n        specifier: 1.0.0\n        version: 1.0.0\npackages:\n  a@1.0.0: {}\n  b@1.0.0: {}\n`,
    ],
    [
      "a dependency with no version, then the next project",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: ${SECRET}\n  packages/app:\n    dependencies:\n      a:\n        specifier: 1.0.0\n        version: 1.0.0\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a root dependency of version 6 with no version",
      `lockfileVersion: '6.0'\ndependencies:\n  a:\n    specifier: ${SECRET}\npackages:\n  /a@1.0.0: {}\n`,
    ],
    [
      "a dependency with no version at the end of the file",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: ${SECRET}\n`,
    ],
    [
      "a list indented less than the key it follows",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    dev: false\n - ${SECRET}\n  /b@1.0.0:\n    requiresBuild: true\n`,
    ],
    ["a list under importers", `${head}importers:\n  - ${SECRET}\n`],
    [
      "an importer's dependency written on one line",
      `${head}importers:\n  .:\n    dependencies:\n      a: {specifier: 1.0.0, version: ${SECRET}}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "an importer's dependency that is only a version",
      `${head}importers:\n  .:\n    devDependencies:\n      a: ${SECRET}\npackages:\n  a@1.0.0: {}\n`,
    ],
    [
      "a root dependency of version 6 written on one line",
      `lockfileVersion: '6.0'\ndependencies:\n  a: {specifier: 1.0.0, version: ${SECRET}}\npackages:\n  /a@1.0.0: {}\n`,
    ],
    ["an environment document that never ends", `---\n${head}${SECRET}: 1\n`],
    ["a document cut in a flow value", `${head}packages: {${SECRET}: [`],
    ["a quoted key glued to its value", `${head}packages:\n  '${SECRET}@1.0.0':x\n`],
  ];

  it.each(REFUSED)("%s", (_, content) => {
    const message = bad(content);
    expect(message).toMatch(/isn't in the form pnpm writes|packages section that isn't/);
  });

  // Refusals that aren't about the form of a line: size, depth, version and packages.
  const chain = Array.from({ length: 17 }, (_, d) => `${" ".repeat(d)}k${d}:`).join("\n");
  const OTHER_REFUSALS: [string, string][] = [
    ["a lockfileVersion it doesn't read", "lockfileVersion: '5.4'\n"],
    ["a lockfileVersion of pnpm 10 or later", "lockfileVersion: '10.0'\n"],
    ["a file with no lockfileVersion", `# ${SECRET}\n`],
    ["a packages section that is a list", `${head}packages: [${SECRET}, b]\n`],
    [
      "dependencies and no packages section",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: 1.0.0\n        version: 1.0.0\n`,
    ],
    ["a file over 16 MiB", "a".repeat(16 * 1024 * 1024 + 1)],
    ["keys nested too deeply", `${head}${chain}\n`],
  ];

  // The condition for merging T-016 (Sreeram, 2026-12-12): each refusal is a Diagnostic that names
  // the lockfile, the reason and what to do; the lockfile's packages are never dropped without
  // one, and nothing throws.
  it.each([...REFUSED, ...OTHER_REFUSALS])(
    "%s: one warning naming the lockfile, the reason and what to do, and no throw",
    (_, content) => {
      expect(() => read(content)).not.toThrow();
      const result = read(content);
      expect(result.packages).toEqual([]);
      expect(result.diagnostics).toHaveLength(1);
      const [diagnostic] = result.diagnostics;
      expect(diagnostic?.level).toBe("warning");
      expect(diagnostic?.file).toBe("pnpm-lock.yaml"); // the lockfile
      // "This lockfile <reason>, so its packages weren't read. <what to do>"
      const parts =
        /^This lockfile (.{12,}), so its packages weren't read\. (Regenerate|Check|Run) .{12,}$/.exec(
          diagnostic?.message ?? "",
        );
      expect(parts).not.toBeNull();
      expect(JSON.stringify(result)).not.toContain(SECRET);
    },
  );

  it.each([
    ["a tab", `${head}packages:\n\t${SECRET}@1.0.0: {}\n`, /a tab indents line 3/],
    [
      "a line under a closed {}",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0: {}\n      requiresBuild: true\n`,
      /line 4 is indented under a value that `\{\}` already closed/,
    ],
    [
      "a list item with no key to own it",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    dev: false\n- ${SECRET}\n`,
      /a list item on line 5 where pnpm writes none, or to the left of its key/,
    ],
    [
      "an unclosed quote",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    requiresBuild: '${SECRET}\n`,
      /line 4 has a quote that never closes, text after a quote, or an anchor, alias, tag or merge key/,
    ],
    [
      "an alias",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    requiresBuild: *${SECRET}\n`,
      /line 4 has a quote that never closes, text after a quote, or an anchor, alias, tag or merge key/,
    ],
    [
      "a merge key",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    <<: {requiresBuild: true, x: ${SECRET}}\n`,
      /line 4 has a quote that never closes, text after a quote, or an anchor, alias, tag or merge key/,
    ],
    [
      "an escape in a key",
      `lockfileVersion: '6.0'\npackages:\n  /a@1.0.0:\n    "requires\\x42uild": true\n`,
      /line 4 has a double-quoted key with a backslash/,
    ],
    [
      "an escape in an importer's version",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        version: "1.0.\\x30"\npackages:\n  a@1.0.0: {}\n`,
      /line 6 writes a project or its dependencies on one line, or a version the scanner can't read/,
    ],
    [
      "extra space after a colon that starts a mapping",
      `lockfileVersion: '6.0'\npackages:\n  ? /a@1.0.0\n  :   engines: {node: ${SECRET}}\n      requiresBuild: true\n`,
      /line 4 has more than one space, or a tab, after the `:` that starts a mapping/,
    ],
    [
      "a dependency with no version",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n        specifier: ${SECRET}\npackages:\n  a@1.0.0: {}\n`,
      /line 5 declares a dependency with no version/,
    ],
    [
      "a line that is no key",
      `${head}packages:\n  ${SECRET}\n`,
      /line 3 isn't `key:` or `key: value`/,
    ],
    [
      "a project written on one line",
      `${head}importers:\n  .: {dependencies: {a: {version: ${SECRET}}}}\npackages:\n  a@1.0.0: {}\n`,
      /line 3 writes a project or its dependencies on one line, or a version the scanner can't read/,
    ],
    [
      "a file cut short in the environment document",
      `---\n${head}${SECRET}: 1\n`,
      /the file ends inside the environment document or after a `\? key`/,
    ],
  ])("says which refusal, and where: %s", (_, content, reason) => {
    expect(bad(content)).toMatch(reason);
  });

  it("never throws on any prefix of a refused file, and refuses with the same shape", () => {
    for (const [, content] of REFUSED) {
      for (let end = 0; end <= content.length; end++) {
        const result = read(content.slice(0, end));
        expect(result.diagnostics.length).toBeLessThanOrEqual(1);
        if (result.diagnostics.length === 1) {
          expect(result.diagnostics[0]).toMatchObject({ level: "warning", file: "pnpm-lock.yaml" });
        }
      }
    }
  });

  it("refuses an empty file, only blanks and comments, with the version it lacks", () => {
    for (const content of ["", "   \n\n", `# ${SECRET}\n`]) {
      expect(bad(content)).toMatch(/lockfileVersion the scanner doesn't read/);
    }
  });

  it.each([
    ["a list", `packages: [${SECRET}, b]`],
    ["a word", `packages: ${SECRET}`],
    ["a flow mapping with entries", `packages: {${SECRET}@1.0.0: {}}`],
  ])("refuses a packages section that is %s", (_, packages) => {
    expect(bad(`${head}${packages}\n`)).toMatch(/packages section that isn't a list of entries/);
  });

  it("reads a block list inside a package entry, at or past its key's indentation", () => {
    const text = [
      "lockfileVersion: '6.0'",
      "packages:",
      "  /a@1.0.0:",
      "    os:",
      "      - darwin",
      "    cpu:",
      "    - arm64",
      "    requiresBuild: true",
      "  /b@1.0.0: {}",
      "",
    ].join("\n");
    expect(read(text).packages).toEqual([
      pkg("a", "1.0.0", { hasInstallScript: true, line: 3 }),
      pkg("b", "1.0.0", { line: 9 }),
    ]);
  });

  it("reads an importer or a field with nothing in it, written as {}", () => {
    const text = ["lockfileVersion: '9.0'", "importers: {}", "packages:", "  a@1.0.0: {}", ""].join(
      "\n",
    );
    expect(read(text).packages).toEqual([pkg("a", "1.0.0", { line: 4 })]);
    const nested = [
      "lockfileVersion: '9.0'",
      "importers:",
      "  .: {}",
      "  web:",
      "    dependencies: {}",
      "    devDependencies:",
      "      a:",
      "        specifier: 1.0.0",
      "        version: 1.0.0",
      "packages:",
      "  a@1.0.0: {}",
      "",
    ].join("\n");
    expect(read(nested).packages).toEqual([pkg("a", "1.0.0", { direct: true, line: 11 })]);
    expect(read(nested).diagnostics).toEqual([]);
  });

  it("reads an empty packages section, written inline", () => {
    expect(read(`${head}packages: {}\n`)).toEqual({
      packages: [],
      diagnostics: [],
      noInstallScriptFlag: true,
    });
  });

  it("a lockfile over 16 MiB, without reading it", () => {
    expect(bad("a".repeat(16 * 1024 * 1024 + 1))).toMatch(/larger than 16 MiB/);
    // Exactly 16 MiB is read (a single comment, so it has no lockfileVersion).
    expect(bad("#".repeat(16 * 1024 * 1024))).toMatch(/lockfileVersion the scanner doesn't read/);
  });

  it("stops at 16 levels of keys: the deepest a pnpm lockfile has is about 5", () => {
    const chain = (levels: number) =>
      `${head}${Array.from({ length: levels }, (_, d) => `${" ".repeat(d)}k${d}:`).join("\n")}\n`;
    expect(read(chain(16)).diagnostics).toEqual([]);
    expect(bad(chain(17))).toMatch(/nested more deeply than a pnpm lockfile is/);
    // One more space on every line: the keys never close, so the depth limit is reached.
    expect(bad(chain(5_000))).toMatch(/nested more deeply/);
  });

  // Time and memory follow the size of the file, whatever its shape. A YAML parser ran out of memory
  // on several of these (a crash, not a diagnostic): 16 MiB of "[", "[]", "{}", "- " or ": " on one
  // line took 4 GB or more. This reader keeps no tree.
  const MIB = 1024 * 1024;
  const repeat = (unit: string) => unit.repeat(Math.floor((8 * MIB) / unit.length));
  it.each([
    ["brackets on one line", `${head}packages: ${repeat("[")}`],
    ["empty lists on one line", `${head}packages: ${repeat("[]")}`],
    ["empty maps on one line", `${head}packages: ${repeat("{}")}`],
    ["anchors on one line", `${head}packages: ${repeat("&a ")}x`],
    ["tags on one line", `${head}packages: ${repeat("!a ")}x`],
    ["aliases on one line", `${head}packages: ${repeat("*a ")}x`],
    ["list markers in the middle of a line", `${head}packages: ${repeat("- ")}`],
    ["question marks in the middle of a line", `${head}packages: ${repeat("? ")}`],
    ["colons in the middle of a line", `${head}packages: ${repeat(": ")}`],
    ["quotes", `${head}packages: ${repeat("'")}`],
    ["escaped quotes", `${head}packages:\n  ${repeat('"\\')}`],
    ["a key that never ends", `${head}${repeat(":")}`],
    ["a million root keys", `${head}${repeat("k: 1\n")}`],
    ["a million list items", `${head}packages:\n${repeat("- 1\n")}`],
    ["blank lines", `${head}${repeat("\n")}`],
    ["comment lines", `${head}${repeat("# comment\n")}`],
    ["carriage returns", `${head}${repeat("\r")}`],
    ["entries with no value", `${head}packages:\n${repeat("  a@1.0.0:\n")}`],
    ["keys with no version", `${head}packages:\n${repeat(" a@:\n")}`],
    [
      "importer versions that are not versions",
      `${head}importers:\n  .:\n    dependencies:\n      a:\n${repeat("        version: x\n")}packages: {}\n`,
    ],
  ])("%s: 8 MiB is read in a bounded time, with no crash", (_, content) => {
    const started = Date.now();
    const result = read(content);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result.diagnostics.length).toBeLessThanOrEqual(1);
    expect(JSON.stringify(result.diagnostics)).not.toContain("a@1.0.0:");
  });

  it("keys with versions too large for semver: 2 MiB is read in a bounded time", () => {
    // Each one passes the pattern and makes semver's valid() throw, 2 µs a time.
    const unit = " a@99999999999999999999.0.0:\n";
    const started = Date.now();
    const result = read(`${head}packages:\n${unit.repeat(Math.floor((2 * MIB) / unit.length))}`);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result.packages).toEqual([]);
    expect(result.diagnostics).toHaveLength(1);
  });

  it("reads a large lockfile in a bounded time", () => {
    const entries = Array.from(
      { length: 20_000 },
      (_, i) =>
        `  pkg-${i}@1.0.${i % 7}:\n    resolution: {integrity: sha512-x}\n    engines: {node: '>=10'}\n`,
    );
    const started = Date.now();
    const result = read(`${head}packages:\n${entries.join("\n")}`);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result.packages).toHaveLength(20_000);
  });

  it("never expands an anchor or an alias: a file that uses them is refused, quickly", () => {
    const lines = [
      "lockfileVersion: '9.0'",
      'x0: &x0 ["lol", "lol", "lol", "lol", "lol", "lol", "lol", "lol", "lol"]',
    ];
    for (let i = 1; i <= 30; i++) {
      const refs = Array.from({ length: 9 }, () => `*x${i - 1}`).join(", ");
      lines.push(`x${i}: &x${i} [${refs}]`);
    }
    lines.push("packages:", "  a@1.0.0: {}", "");
    const started = Date.now();
    const result = read(lines.join("\n"));
    expect(Date.now() - started).toBeLessThan(2000);
    expect(result.packages).toEqual([]);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.message).toMatch(/isn't in the form pnpm writes/);
  });
});
