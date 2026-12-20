import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCatalog, type ReportTarget, validateReport } from "@neukee/core";
import { afterEach, describe, expect, it } from "vitest";
import { missingRuleIds, scan } from "./index.js";

// T-020 (docs/SPEC-SCANNER.md §2.3): a dependency the lockfile flags as running an install script
// may be a native addon, which may need an update and a rebuild for a new Node.js major.

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const { entries } = loadCatalog(`${repoRoot}catalog`);
const tool = { name: "neukee", version: "1.2.3" };
const options = { entries, scannedAt: "2026-12-07T12:00:00.000Z" };
const NODE_24: ReportTarget = { tool: "node", version: "24", source: "flag" };
const NEXT_16: ReportTarget = { tool: "next", version: "16", source: "flag" };

const read = (...path: string[]) => readFileSync(join(repoRoot, "fixtures", ...path), "utf8");
const lineOf = (text: string, needle: string) =>
  text.split("\n").findIndex((line) => line.includes(needle)) + 1;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function repo(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "neukee-native-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}
function nativeFindings(root: string, targets: ReportTarget[] = [NODE_24]) {
  const report = scan(root, targets, tool, options);
  expect(validateReport(report).valid).toBe(true);
  return { report, native: report.findings.filter((f) => f.ruleId.startsWith("native/")) };
}

const NO_FLAG =
  "This lockfile's format records no install-script flag, so the scan can't tell which dependencies run an install script. A package that happens to be flagged is still reported; for the rest, check your native dependencies by hand before upgrading Node.js.";
const pnpm9WithFlag = [
  "lockfileVersion: '9.0'",
  "importers:",
  "  .:",
  "    dependencies:",
  "      a:",
  "        specifier: 1.0.0",
  "        version: 1.0.0",
  "packages:",
  "  a@1.0.0:",
  "    resolution: {integrity: sha512-x}",
  "    requiresBuild: true",
  "",
].join("\n");

describe("native/install-script from an npm lockfile", () => {
  const positive = {
    "package.json": read("rules", "native-install-script", "positive", "package.json"),
    "package-lock.json": read("rules", "native-install-script", "positive", "package-lock.json"),
  };

  it("flags the dependency whose entry has hasInstallScript, at the line of its entry", () => {
    const { native } = nativeFindings(repo(positive));
    const rule = entries.find((e) => e.id === "native/install-script");
    expect(rule).toBeDefined();
    expect(native).toEqual([
      {
        ruleId: "native/install-script",
        severity: rule?.severity,
        title: rule?.title,
        message: `bufferutil@4.0.8 is flagged by the lockfile as running an install script. ${rule?.message}`,
        fix: rule?.fix,
        sourceUrl: rule?.sourceUrl,
        locations: [
          {
            file: "package-lock.json",
            line: lineOf(positive["package-lock.json"], '"node_modules/bufferutil"'),
          },
        ],
        target: { tool: "node", version: "24" },
      },
    ]);
  });

  it("flags nothing in a lockfile with no install-script flag, and says nothing about it", () => {
    const negative = repo({
      "package.json": read("rules", "native-install-script", "negative", "package.json"),
      "package-lock.json": read("rules", "native-install-script", "negative", "package-lock.json"),
    });
    const { report, native } = nativeFindings(negative);
    expect(native).toEqual([]);
    expect(report.diagnostics).toEqual([]);
  });

  it("names the lockfile's own folder in a monorepo, one finding per lockfile", () => {
    const lock = positive["package-lock.json"];
    const { native } = nativeFindings(
      repo({ "package-lock.json": lock, "apps/web/package-lock.json": lock }),
    );
    expect(native.map((f) => f.locations[0]?.file)).toEqual([
      "apps/web/package-lock.json",
      "package-lock.json",
    ]);
  });

  it("reads npm-shrinkwrap.json too", () => {
    const { native } = nativeFindings(
      repo({ "npm-shrinkwrap.json": positive["package-lock.json"] }),
    );
    expect(native.map((f) => f.locations[0]?.file)).toEqual(["npm-shrinkwrap.json"]);
  });
});

describe("native/install-script from a pnpm lockfile", () => {
  it("flags requiresBuild in a version 6 lockfile, at the line of the entry, with no diagnostic", () => {
    const text = read("lockfiles", "pnpm", "v6", "pnpm-lock.yaml");
    const { report, native } = nativeFindings(repo({ "pnpm-lock.yaml": text }));
    expect(native.map((f) => [f.message.split(" is flagged")[0], f.locations])).toEqual([
      ["bufferutil@4.0.8", [{ file: "pnpm-lock.yaml", line: lineOf(text, "/bufferutil@4.0.8:") }]],
    ]);
    expect(report.diagnostics).toEqual([]);
  });

  it("says a version 9 lockfile records no install-script flag, and doesn't guess", () => {
    const { report, native } = nativeFindings(
      repo({ "pnpm-lock.yaml": read("lockfiles", "pnpm", "v9", "pnpm-lock.yaml") }),
    );
    expect(native).toEqual([]);
    expect(report.diagnostics).toEqual([
      { level: "warning", message: NO_FLAG, file: "pnpm-lock.yaml" },
    ]);
  });

  it("still reports a package a version 9 lockfile happens to flag, next to the diagnostic", () => {
    const { report, native } = nativeFindings(repo({ "pnpm-lock.yaml": pnpm9WithFlag }));
    expect(native.map((f) => f.message.split(" is flagged")[0])).toEqual(["a@1.0.0"]);
    expect(report.diagnostics).toEqual([
      { level: "warning", message: NO_FLAG, file: "pnpm-lock.yaml" },
    ]);
  });
});

describe("native/install-script edge cases", () => {
  it("reports nothing about native addons without a node target", () => {
    const root = repo({ "pnpm-lock.yaml": pnpm9WithFlag });
    for (const targets of [[], [NEXT_16]]) {
      const { report, native } = nativeFindings(root, targets);
      expect(native).toEqual([]);
      expect(report.diagnostics).toEqual([]);
    }
  });

  it("passes on a lockfile it can't read, with that reader's diagnostic and no finding", () => {
    const { report, native } = nativeFindings(repo({ "package-lock.json": "{ not json" }));
    expect(native).toEqual([]);
    expect(report.diagnostics).toHaveLength(1);
    expect(report.diagnostics[0]).toMatchObject({ level: "warning", file: "package-lock.json" });
  });

  it("gives the same report every time", () => {
    const root = repo({ "pnpm-lock.yaml": pnpm9WithFlag, "package-lock.json": "{}" });
    expect(scan(root, [NODE_24], tool, options)).toEqual(scan(root, [NODE_24], tool, options));
  });

  it("is a rule the CLI needs from the catalog: a catalog without it is reported missing", () => {
    expect(missingRuleIds(entries)).toEqual([]);
    expect(missingRuleIds(entries.filter((e) => e.id !== "native/install-script"))).toEqual([
      "native/install-script",
    ]);
    const without = entries.filter((e) => e.id !== "native/install-script");
    const report = scan(repo({ "pnpm-lock.yaml": pnpm9WithFlag }), [NODE_24], tool, {
      ...options,
      entries: without,
    });
    expect(report.findings.filter((f) => f.ruleId.startsWith("native/"))).toEqual([]);
    // Nothing is said about a rule that isn't there, not even the missing-flag warning.
    expect(report.diagnostics).toEqual([]);
  });

  it("reads a lockfile by its own file name only", () => {
    const lock = read("rules", "native-install-script", "positive", "package-lock.json");
    const { report, native } = nativeFindings(
      repo({
        "package-lock.json.bak": lock,
        "my-package-lock.json": lock,
        "pnpm-lock.yaml.txt": pnpm9WithFlag,
        "npm-shrinkwrap.json5": lock,
      }),
    );
    expect(native).toEqual([]);
    expect(report.diagnostics).toEqual([]);
  });

  it("reports a lockfile's own problems even when the targets have no node", () => {
    const { report } = nativeFindings(repo({ "package-lock.json": "{ not json" }), [NEXT_16]);
    expect(report.diagnostics).toHaveLength(1);
    expect(report.diagnostics[0]).toMatchObject({ level: "warning", file: "package-lock.json" });
  });
});

describe("a scan that finds thousands of flagged packages", () => {
  const flagged = (count: number) =>
    JSON.stringify({
      lockfileVersion: 3,
      packages: Object.fromEntries(
        Array.from({ length: count }, (_, i) => [
          `node_modules/pkg-${String(i).padStart(5, "0")}`,
          { version: "1.0.0", hasInstallScript: true },
        ]),
      ),
    });

  it("lists the first 500 in name order and counts the rest in one diagnostic", () => {
    const { report, native } = nativeFindings(repo({ "package-lock.json": flagged(2500) }));
    expect(native).toHaveLength(500);
    expect(native[0]?.message).toMatch(/^pkg-00000@1\.0\.0 is flagged/);
    expect(native[499]?.message).toMatch(/^pkg-00499@1\.0\.0 is flagged/);
    expect(report.diagnostics).toEqual([
      {
        level: "warning",
        message:
          "Not listed: 2000 of the 2500 dependencies this lockfile flags as running an install script (the report lists at most 500 in all). Check your native dependencies by hand before upgrading Node.js.",
        file: "package-lock.json",
      },
    ]);
  });

  it("says nothing extra at exactly 500", () => {
    const { report, native } = nativeFindings(repo({ "package-lock.json": flagged(500) }));
    expect(native).toHaveLength(500);
    expect(report.diagnostics).toEqual([]);
  });

  it("spends one budget over all the lockfiles, in the order they are found", () => {
    const lock = flagged(300);
    const { report, native } = nativeFindings(
      repo({
        "a/package-lock.json": lock,
        "b/package-lock.json": lock,
        "c/package-lock.json": lock,
      }),
    );
    const listed = (folder: string) =>
      native.filter((f) => f.locations[0]?.file.startsWith(`${folder}/`)).length;
    expect([listed("a"), listed("b"), listed("c")]).toEqual([300, 200, 0]);
    expect(report.diagnostics.map((d) => [d.file, d.message.slice(0, 39)])).toEqual([
      ["b/package-lock.json", "Not listed: 100 of the 300 dependencies"],
      ["c/package-lock.json", "Not listed: 300 of the 300 dependencies"],
    ]);
  });

  // Writing 1,000 files to disk took 2.6 s to 6.9 s on the Windows runners, past the 5 s default
  // (CI, 2026-12-17). The work is the file system, not the scanner, so the test gets 60 s.
  it("stops at the cap across thousands of small lockfiles", () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 1000; i++) files[`apps/app-${i}/package-lock.json`] = flagged(5);
    const { native } = nativeFindings(repo(files));
    expect(native).toHaveLength(500);
  }, 60_000);
});

describe("a lockfile nested far deeper than any real one", () => {
  it.each([
    ["opening brackets", "[".repeat(16 * 1024 * 1024)],
    ["nested objects", '{"a":'.repeat(3 * 1024 * 1024)],
  ])("gives one diagnostic and no finding for 16 MiB of %s", (_name, content) => {
    const { report, native } = nativeFindings(repo({ "package-lock.json": content }));
    expect(native).toEqual([]);
    expect(report.diagnostics).toHaveLength(1);
    expect(report.diagnostics[0]).toMatchObject({ level: "warning", file: "package-lock.json" });
  });
});

describe("the catalog entry native/install-script", () => {
  const entry = entries.find((e) => e.id === "native/install-script");

  it("rests on Node.js's addon documentation and says an install script may, not must, be a native build", () => {
    expect(entry?.sourceUrl).toBe("https://nodejs.org/api/addons.html");
    expect(entry?.applies).toEqual({ tool: "node" });
    expect(entry?.message).toMatch(/may be/);
    expect(entry?.message).toMatch(/or something else|doesn't show/);
    expect(entry?.message).not.toMatch(/usually/);
    expect(entry?.message).toMatch(/updated and recompiled/);
  });
});
