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

function firstEntry(): CatalogEntry {
  const first = entries[0];
  if (first === undefined) throw new Error("The catalog has no entries.");
  return first;
}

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
    const entry = firstEntry();
    const help = (list: readonly CatalogEntry[], over: Partial<ScanReport> = {}) =>
      sarifLog(report(over), list).runs[0].tool.driver.rules[0]?.help.text ?? "";
    expect(help([entry]).endsWith(`\n\nFix: ${entry.fix}`)).toBe(true);
    // Every entry has a fix (ADR-035), but a rule built from a finding that has none says nothing.
    const { fix: _fix, ...bare } = finding();
    expect(help([], { findings: [bare] })).not.toContain("Fix:");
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
            region: { startLine: 7, startColumn: 12, endLine: 7 },
          },
        },
        {
          physicalLocation: {
            artifactLocation: { uri: ".nvmrc", uriBaseId: "%SRCROOT%" },
            region: { startLine: 1, endLine: 1 },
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
            region: { startLine: 1, endLine: 1 },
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

  it("shows hostile text as visible escapes in every field it can reach, not only the message", () => {
    const hostile = `${RLO}\u009b\u200b`;
    const entry: CatalogEntry = {
      ...firstEntry(),
      id: `entry${hostile}/id`,
      title: `title${hostile}`,
      message: `message${hostile}`,
      fix: `fix${hostile}`,
    };
    const named = report({
      tool: { name: `neukee${hostile}`, version: `0.1.0${hostile}` },
      findings: [
        finding({
          ruleId: `finding${hostile}/id`,
          title: `title${hostile}`,
          message: `message${hostile}`,
          fix: `fix${hostile}`,
          target: { tool: "node", version: `26${hostile}` },
        }),
      ],
      diagnostics: [{ level: "warning", message: `diagnostic${hostile}` }],
    });
    const text = renderSarif(named, [entry]);
    expect(text).not.toMatch(/[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}]/u);
    expect(text).toContain("diagnostic\\\\u{202e}\\\\u{9b}\\\\u{200b}");
  });

  it("matches a finding to its catalog rule when the rule id holds a hidden character", () => {
    const id = `odd${RLO}/id`;
    const { tool, results } = sarifLog(report({ findings: [finding({ ruleId: id })] }), [
      { ...firstEntry(), id },
    ]).runs[0];
    expect(tool.driver.rules).toHaveLength(1);
    expect(results[0]?.ruleIndex).toBe(0);
    expect(results[0]?.ruleId).toBe(tool.driver.rules[0]?.id);
  });

  it.each([
    "http://example.com/x",
    "javascript:alert(1)",
    "https://example.com/a b",
    "https://example.com/a\nb",
    `https://example.com/a${RLO}b`,
    "https://",
    "",
  ])(
    "gives a rule no help link when its source URL is not one safe https link: %j",
    (sourceUrl) => {
      const rules = run({
        findings: [finding({ ruleId: "other/rule", sourceUrl })],
      }).tool.driver.rules;
      expect(rules.find((rule) => rule.id === "other/rule")?.helpUri).toBeUndefined();
    },
  );

  it("keeps a safe https source URL as the rule's help link", () => {
    const sourceUrl = "https://example.com/docs?a=1#top";
    const rules = run({ findings: [finding({ ruleId: "other/rule", sourceUrl })] }).tool.driver
      .rules;
    expect(rules.find((rule) => rule.id === "other/rule")?.helpUri).toBe(sourceUrl);
  });

  it.each(["/etc/passwd", "C:\\Users\\x\\a.ts", "../outside/a.ts", `src/${RLO}a.ts`])(
    "leaves a diagnostic's path out of its notification, and does not borrow the fallback, when it is %j",
    (file) => {
      const { invocations } = run({ diagnostics: [{ level: "warning", message: "x", file }] });
      expect(invocations[0].toolExecutionNotifications).toEqual([
        { level: "warning", message: { text: "x" } },
      ]);
    },
  );

  // GitHub's page marks the end of a region "Required" in its table; its own example leaves it out.
  // A report holds no end column (a Location is a file, a line and a column), so none is sent.
  it("ends every region on the line it starts on, with no end column", () => {
    const locations = [
      { file: "a.json", line: 4, column: 3 },
      { file: "b.json", line: 9 },
    ];
    const result = run({ findings: [finding({ locations })] }).results[0];
    expect(result?.locations.map((l) => l.physicalLocation.region)).toEqual([
      { startLine: 4, startColumn: 3, endLine: 4 },
      { startLine: 9, endLine: 9 },
    ]);
  });

  it.each<[string, Diagnostic[], boolean]>([
    ["no diagnostics", [], true],
    ["warnings only", [{ level: "warning", message: "x", file: "a.ts" }], true],
    ["an error", [{ level: "error", message: "x" }], false],
    [
      "an error among warnings",
      [
        { level: "warning", message: "x" },
        { level: "error", message: "y" },
      ],
      false,
    ],
  ])("says whether the scan was complete, with %s", (_name, diagnostics, complete) => {
    expect(run({ diagnostics }).invocations[0].executionSuccessful).toBe(complete);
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
        executionSuccessful: false,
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
