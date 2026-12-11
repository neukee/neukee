import { fileURLToPath } from "node:url";
import {
  type CatalogEntry,
  type Diagnostic,
  type Finding,
  loadCatalog,
  type ScanReport,
} from "@neukee/core";
import { describe, expect, it } from "vitest";
import { renderSarif, type SarifLog, sarifLog } from "./sarif.js";
import { scanFixture } from "./testing/scan-fixture.js";

const RLO = String.fromCodePoint(0x202e); // right-to-left override

const entries: readonly CatalogEntry[] = loadCatalog(
  fileURLToPath(new URL("../../../catalog", import.meta.url)),
).entries;

const base: ScanReport = {
  schemaVersion: 1,
  tool: { name: "neukee", version: "0.1.0" },
  scannedAt: "2026-12-12T12:00:00.000Z",
  root: ".",
  targets: [{ tool: "node", version: "26", source: "flag" }],
  detected: { node: ["22"], frameworks: {} },
  findings: [],
  diagnostics: [],
  stats: { filesScanned: 3, filesSkipped: 1 },
};

function finding(over: Partial<Finding> = {}): Finding {
  return {
    ruleId: "runtime/below-target",
    severity: "warning",
    title: "Declared Node.js version is below the upgrade target",
    message: ".nvmrc pins Node.js 22, below the target Node.js 26.",
    fix: "Update this declaration to the target's major version.",
    sourceUrl: "https://nodejs.org/en/about/previous-releases",
    locations: [{ file: ".nvmrc", line: 1, column: 1 }],
    target: { tool: "node", version: "26" },
    ...over,
  };
}

const report = (over: Partial<ScanReport> = {}): ScanReport => ({ ...base, ...over });

function run(over: Partial<ScanReport> = {}): SarifLog["runs"][number] {
  return sarifLog(report(over), entries).runs[0];
}

describe("sarifLog", () => {
  it("names the tool and states columns in UTF-16 code units (ADR-011)", () => {
    const log = sarifLog(report(), entries);
    expect(log.version).toBe("2.1.0");
    expect(log.$schema).toBe(
      "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json",
    );
    expect(log.runs).toHaveLength(1);
    expect(log.runs[0].columnKind).toBe("utf16CodeUnits");
    expect(log.runs[0].tool.driver).toMatchObject({
      name: "neukee",
      version: "0.1.0",
      informationUri: "https://github.com/neukee/neukee",
    });
  });

  it("has one rule per catalog entry, by id, with the source as its help link", () => {
    const { rules } = run().tool.driver;
    expect(rules.map((rule) => rule.id)).toEqual(entries.map((entry) => entry.id).sort());
    for (const entry of entries) {
      expect(rules.find((rule) => rule.id === entry.id)).toMatchObject({
        shortDescription: { text: entry.title },
        helpUri: entry.sourceUrl,
        defaultConfiguration: {
          level: { "action-required": "error", warning: "warning", info: "note" }[entry.severity],
        },
      });
    }
  });

  it("puts the fix in the rule's help, on its own paragraph, and nothing when there is none", () => {
    const withFix = entries.find((entry) => entry.fix !== undefined);
    if (withFix === undefined) throw new Error("The catalog has no entry with a fix.");
    const help = (list: readonly CatalogEntry[]) =>
      sarifLog(report(), list).runs[0].tool.driver.rules[0]?.help.text ?? "";
    expect(help([withFix]).endsWith(`\n\nFix: ${withFix.fix}`)).toBe(true);
    const { fix: _fix, ...bare } = withFix;
    expect(help([bare])).not.toContain("Fix:");
  });

  it("points each result at its rule and takes the level from the finding, not the rule", () => {
    const log = run({
      findings: [
        finding({ severity: "info" }),
        finding({ ruleId: "runtime/end-of-life", severity: "action-required" }),
      ],
    });
    const { rules } = log.tool.driver;
    expect(log.results).toHaveLength(2);
    const [first, second] = log.results;
    expect(rules[first?.ruleIndex ?? -1]?.id).toBe("runtime/below-target");
    expect(first?.ruleId).toBe("runtime/below-target");
    expect(first?.level).toBe("note");
    expect(rules[second?.ruleIndex ?? -1]?.id).toBe("runtime/end-of-life");
    expect(second?.level).toBe("error");
    expect(first?.properties).toEqual({ target: "node@26" });
  });

  it("keeps the findings in the report's order", () => {
    const findings = [
      finding({ message: "b" }),
      finding({ message: "a", ruleId: "runtime/end-of-life" }),
    ];
    expect(run({ findings }).results.map((result) => result.message.text)).toEqual(["b", "a"]);
  });

  it("still describes a rule that is not in the catalog it was given, from the finding", () => {
    const log = sarifLog(report({ findings: [finding({ ruleId: "next16/unknown-rule" })] }), []);
    const { rules } = log.runs[0].tool.driver;
    expect(rules.map((rule) => rule.id)).toEqual(["next16/unknown-rule"]);
    expect(rules[0]).toMatchObject({
      helpUri: "https://nodejs.org/en/about/previous-releases",
      shortDescription: { text: "Declared Node.js version is below the upgrade target" },
    });
    expect(log.runs[0].results[0]?.ruleIndex).toBe(0);
  });

  describe("locations", () => {
    it("are repo-relative with a base id and no absolute path, and give line and column", () => {
      const result = run({
        findings: [
          finding({
            locations: [
              { file: "apps/web/package.json", line: 7, column: 12 },
              { file: ".nvmrc", line: 1 },
              { file: "README.md" },
            ],
          }),
        ],
      }).results[0];
      expect(result?.locations).toEqual([
        {
          physicalLocation: {
            artifactLocation: { uri: "apps/web/package.json", uriBaseId: "%SRCROOT%" },
            region: { startLine: 7, startColumn: 12 },
          },
        },
        {
          physicalLocation: {
            artifactLocation: { uri: ".nvmrc", uriBaseId: "%SRCROOT%" },
            region: { startLine: 1 },
          },
        },
        { physicalLocation: { artifactLocation: { uri: "README.md", uriBaseId: "%SRCROOT%" } } },
      ]);
    });

    // GitHub: "At least one location is required for code scanning to display a result"
    // (https://docs.github.com/en/code-security/code-scanning/integrating-with-code-scanning/sarif-support-for-code-scanning).
    it("fall back to the root package.json, line 1, when a finding has none", () => {
      const result = run({ findings: [finding({ locations: [] })] }).results[0];
      expect(result?.locations).toEqual([
        {
          physicalLocation: {
            artifactLocation: { uri: "package.json", uriBaseId: "%SRCROOT%" },
            region: { startLine: 1 },
          },
        },
      ]);
    });

    it.each([
      "/etc/passwd",
      "C:\\Users\\me\\package.json",
      "c:/Users/me/package.json",
      "file:///etc/passwd",
      "../outside/package.json",
      "a/../../b.js",
      "\\\\server\\share\\x.js",
    ])("never carry the absolute or outside path %s", (file) => {
      const text = renderSarif(
        report({ findings: [finding({ locations: [{ file, line: 3 }] })] }),
        entries,
      );
      expect(text).not.toContain(file.replaceAll("\\", "\\\\"));
      expect(text).not.toContain("etc/passwd");
      expect(text).not.toContain("outside");
      const result = sarifLog(report({ findings: [finding({ locations: [{ file }] })] }), entries)
        .runs[0].results[0];
      expect(result?.locations[0]?.physicalLocation.artifactLocation.uri).toBe("package.json");
    });

    it("percent-encode what a URI can't hold, and survive a lone surrogate", () => {
      const lone = String.fromCharCode(0xd800);
      const uris = ["my docs/ü#1?.js", `bad${lone}.js`].map(
        (file) =>
          run({ findings: [finding({ locations: [{ file }] })] }).results[0]?.locations[0]
            ?.physicalLocation.artifactLocation.uri,
      );
      expect(uris).toEqual(["my%20docs/%C3%BC%231%3F.js", "bad%EF%BF%BD.js"]);
    });
  });

  it("shows a hidden or bidirectional character in a message as a visible escape", () => {
    const text = renderSarif(
      report({ findings: [finding({ message: `pins ${RLO}22\nnext line` })] }),
      entries,
    );
    expect(text).not.toContain(RLO);
    expect(text).toContain("pins \\\\u{202e}22 next line");
  });

  it("reports diagnostics as notifications of the run, with the file when there is one", () => {
    const diagnostics: Diagnostic[] = [
      {
        level: "warning",
        message: "Syntax error at line 3, so this file was skipped.",
        file: "src/a.ts",
      },
      { level: "error", message: "Source files were not checked." },
    ];
    const { invocations } = run({ diagnostics });
    expect(invocations).toEqual([
      {
        executionSuccessful: true,
        toolExecutionNotifications: [
          {
            level: "warning",
            message: { text: "Syntax error at line 3, so this file was skipped." },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: "src/a.ts", uriBaseId: "%SRCROOT%" },
                },
              },
            ],
          },
          { level: "error", message: { text: "Source files were not checked." } },
        ],
      },
    ]);
    expect(run().invocations).toEqual([{ executionSuccessful: true }]);
  });
});

describe("renderSarif", () => {
  it("is the log as JSON, two-space indented, with one trailing newline", () => {
    const input = report({ findings: [finding(), finding({ locations: [] })] });
    const text = renderSarif(input, entries);
    expect(JSON.parse(text)).toEqual(sarifLog(input, entries));
    expect(text).toBe(`${JSON.stringify(sarifLog(input, entries), null, 2)}\n`);
  });

  it("gives the same text for the same report, whatever the scan time (it holds no timestamp)", () => {
    const first = renderSarif(report({ findings: [finding()] }), entries);
    const second = renderSarif(
      report({ findings: [finding()], scannedAt: "2030-01-01T00:00:00.000Z" }),
      entries,
    );
    expect(second).toBe(first);
  });

  it("holds the scanned repository's absolute path for no fixture", () => {
    for (const name of ["empty", "discovery", "render-mixed", "runtime-sources", "sources"]) {
      const scanned = scanFixture(name, [{ tool: "node", version: "26", source: "flag" }]);
      const text = renderSarif(scanned, entries);
      const uris = [...text.matchAll(/"uri": "([^"]*)"/g)].map((match) => match[1] ?? "");
      for (const uri of uris.filter((value) => !value.startsWith("https://"))) {
        expect(uri, `${name}: ${uri}`).toMatch(/^(?![A-Za-z][A-Za-z0-9+.-]*:|\/|\.\.)/);
      }
      expect(text, name).not.toMatch(/\/(Users|home|private|tmp)\//);
    }
  });
});
