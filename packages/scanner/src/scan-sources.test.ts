import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scan } from "./index.js";
import { matchGolden, scanFixture } from "./testing/scan-fixture.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function tempRepo(files: Array<[path: string, content: string]>): string {
  const root = mkdtempSync(join(tmpdir(), "neukee-sources-"));
  roots.push(root);
  for (const [path, content] of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const tool = { name: "neukee", version: "0.0.0-test" };
const scanOptions = { entries: [], scannedAt: "1970-01-01T00:00:00Z" };

describe("scan: source files", () => {
  it("reports a file that doesn't parse, skips only it, and scans the rest of the repository", async () => {
    const report = scanFixture("sources");
    expect(report.diagnostics.map((d) => [d.file, d.level])).toEqual([
      ["crlf/broken.js", "warning"],
      ["src/broken.ts", "warning"],
    ]);
    expect(report.diagnostics[0]?.message).toMatch(/^Syntax error at line 3, column /);
    expect(report.diagnostics[1]?.message).toMatch(/^Syntax error at line 3, column /);
    // Nine files were read: the good sources, the non-source files and the broken ones alike.
    expect(report.stats).toEqual({ filesScanned: 9, filesSkipped: 0 });
    expect(report.detected.node).toEqual([">=18"]);
    await matchGolden("sources", report);
  });

  it("gives the same report for the same repository, whatever order its files were made in", () => {
    const files: Array<[string, string]> = [
      ["b/broken.ts", "const = ;"],
      ["a/broken.js", "function ("],
      ["c/ok.ts", "export const ok = 1;"],
      ["d/also-broken.tsx", "<div"],
    ];
    const forward = scan(tempRepo(files), [], tool, scanOptions);
    const backward = scan(tempRepo([...files].reverse()), [], tool, scanOptions);
    expect(backward).toEqual(forward);
    expect(forward.diagnostics.map((d) => d.file)).toEqual([
      "a/broken.js",
      "b/broken.ts",
      "d/also-broken.tsx",
    ]);
  });

  it("survives a file nested deep enough to crash the parser, and scans the rest", () => {
    const depth = 100_000;
    const report = scan(
      tempRepo([
        ["bomb.js", `${"(".repeat(depth)}1${")".repeat(depth)}`],
        ["nested/bomb.ts", `${"[".repeat(depth)}${"]".repeat(depth)}`],
        ["ok.ts", "export const ok = 1;"],
        ["package.json", JSON.stringify({ engines: { node: ">=20" } })],
      ]),
      [],
      tool,
      scanOptions,
    );
    expect(
      report.diagnostics.map((d) => [
        d.file,
        d.message.startsWith("This file nests code more than 500 levels deep"),
      ]),
    ).toEqual([
      ["bomb.js", true],
      ["nested/bomb.ts", true],
    ]);
    expect(report.detected.node).toEqual([">=20"]);
    expect(report.stats.filesScanned).toBe(4);
  });
});
