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
 * child process with oxc-parser 0.160.0 (macOS arm64, Node 24, 8 MiB main-thread stack) and ended
 * it: SIGSEGV, or SIGABRT for the one that runs out of memory. The stack payloads repeat their unit
 * about twice as often as the depth that crashes (measured by bisection: `(`, `a?b:`, `a=>` and
 * the hidden-closer `(` at about 7,800; `` `${ `` at 3,900; `if(a)` 6,200; `<a>` 14,900; `!` 30,700). Other
 * platforms and stack sizes were not measured. CI later showed that on Ubuntu (x64, Node 22 and 24)
 * `stack-if.js` and `stack-unary.js` do not end the parser, so a stack payload is no guarantee of a
 * crash off macOS. T-021b's tests read these files.
 */
const PAYLOADS: Record<string, string> = {
  // The bracket guard (more than 500 unclosed `(`, `[` or `{`) catches these; they crash without it.
  "stack-parens.js": unit("(", 16_000),
  "stack-template.js": unit("`${", 8_000),
  // Closers inside comments cancel the guard's count (its depth stays at 1), so it lets these through.
  "stack-parens-hidden-closers.js": unit("(/*)*/", 20_000),
  // Written in two parts so that Biome does not take the string for a mistaken template literal.
  "stack-template-hidden-closers.js": unit("`$" + "{/*}*/", 8_000),
  // Nesting the guard doesn't count at all.
  "stack-ternary.js": unit("a?b:", 16_000, "c"),
  "stack-arrow.js": unit("a=>", 16_000, "a"),
  "stack-unary.js": unit("!", 64_000, "a"),
  "stack-if.js": unit("if(a)", 13_000, ";"),
  "stack-jsx.js": unit("<a>", 30_000),
  // Plain ASCII, no nesting: every recoverable error makes the parser build a codeframe of the line.
  // Not a depth: 24,000 units parse and 26,000 abort, so 30,000 is a thin margin. It takes about 7 s
  // and 3 GB before it aborts, and the time grows with the square of the count: T-021b must bound it.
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

  // scan() parses source files only in a child process that can be killed (ADR-028), so a payload
  // that ends the parser gives one diagnostic and nothing else is lost. Without that, this test
  // would end the test process.
  it("is scanned with a diagnostic for each payload that ends the parser, and the rest of the repository", {
    timeout: 60_000,
  }, () => {
    const { entries } = loadCatalog(`${repoRoot}catalog`);
    const target: ReportTarget = { tool: "node", version: "26", source: "flag" };
    const report = scan(fixture, [target], { name: "neukee", version: "0.0.0" }, { entries });
    expect(validateReport(report).valid).toBe(true);
    const named = report.diagnostics.map((diagnostic) => diagnostic.file);
    const payloads = Object.keys(PAYLOADS).map((name) => `src/${name}`);
    // Whether a stack payload ends the parser depends on the platform's stack, and which guard or
    // limit stops a payload on how fast the machine is. So this doesn't ask for all ten. It asks
    // that nothing but a payload is named (good.ts is not), that none is named twice, and that the
    // three that don't depend on the platform are: the two the bracket guard stops, and the one
    // that runs out of memory.
    expect(payloads).toEqual(expect.arrayContaining(named));
    expect(new Set(named).size).toBe(named.length);
    expect(named).toEqual(
      expect.arrayContaining([
        "src/memory-error-flood.js",
        "src/stack-parens.js",
        "src/stack-template.js",
      ]),
    );
    expect(report.detected.node).toEqual([">=18"]);
    expect(report.stats.filesScanned).toBe(2 + payloads.length);
  });
});
