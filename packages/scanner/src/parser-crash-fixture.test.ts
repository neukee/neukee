import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadCatalog, type ReportTarget, validateReport } from "@neukee/core";
import { describe, expect, it } from "vitest";
import { discoverFiles } from "./discover.js";
import { scan } from "./index.js";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = `${repoRoot}fixtures/repos/parser-crash/`;
const unit = (text: string, times: number, tail = "") => `${text.repeat(times)}${tail}\n`;

/**
 * Source files that end the process when oxc-parser reads them: none is a syntax error that the
 * parser reports, each one is a crash that no catch can stop (T-021, ADR-027). Each was parsed in a
 * child process with oxc-parser 0.160.0 on 2026-12-06 and ended it: SIGSEGV, or SIGABRT for the
 * one that runs out of memory. The repeat counts are at least twice the depth that crashed an 8 MiB
 * stack. T-021b's tests read these files; this table is the record of what each one is.
 */
const PAYLOADS: Record<string, string> = {
  // Caught by the bracket guard (more than 500 unclosed brackets); crashes without it.
  "stack-parens.js": unit("(", 16_000),
  // Closers inside comments cancel the guard's count, so the guard lets it through.
  "stack-parens-hidden-closers.js": unit("(/*)*/", 20_000),
  // Nesting the guard doesn't count at all.
  "stack-ternary.js": unit("a?b:", 16_000, "c"),
  "stack-arrow.js": unit("a=>", 16_000, "a"),
  "stack-unary.js": unit("!", 60_000, "a"),
  "stack-template.js": unit("`${", 8_000),
  "stack-if.js": unit("if(a)", 13_000, ";"),
  "stack-jsx.js": unit("<a>", 30_000),
  // Plain ASCII, no nesting: every recoverable error makes the parser build a codeframe of the line.
  "memory-error-flood.js": unit("x=1_;", 30_000),
};

describe("the parser-crash fixture", () => {
  it("holds exactly the payloads in the table, byte for byte", () => {
    for (const [name, expected] of Object.entries(PAYLOADS)) {
      const actual = readFileSync(`${fixture}src/${name}`, "utf8");
      expect(actual.length, name).toBe(expected.length);
      expect(actual === expected, name).toBe(true);
    }
  });

  it("is found by discovery in full: every payload is a readable file, nothing is skipped", () => {
    const events = Array.from(discoverFiles(fixture));
    const paths = events.flatMap((event) => (event.type === "file" ? [event.file.path] : []));
    expect(paths).toEqual(
      ["package.json", "src/good.ts", ...Object.keys(PAYLOADS).map((name) => `src/${name}`)].sort(),
    );
    expect(events.every((event) => event.type === "file")).toBe(true);
  });

  it("is ASCII only, so no hidden-character check or editor trips on it", () => {
    for (const [name, payload] of Object.entries(PAYLOADS)) {
      expect(/^[\n\x20-\x7e]*$/.test(payload), name).toBe(true);
    }
  });

  // scan() doesn't parse source files until parsing runs in a killable child process (ADR-027).
  // If it did, this test would end the test process. T-021b changes this test to expect one
  // diagnostic per payload and the findings of the readable files.
  it("is scanned today without parsing a source file", () => {
    const { entries } = loadCatalog(`${repoRoot}catalog`);
    const target: ReportTarget = { tool: "node", version: "26", source: "flag" };
    const report = scan(fixture, [target], { name: "neukee", version: "0.0.0" }, { entries });
    expect(validateReport(report).valid).toBe(true);
    expect(report.diagnostics).toEqual([]);
    expect(report.detected.node).toEqual([">=18"]);
  });
});
