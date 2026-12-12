import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadCatalog, type ReportTarget, type ScanReport } from "@neukee/core";
import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import { renderSarif, sarifLog } from "./sarif.js";
import { scanFixture } from "./testing/scan-fixture.js";

// SARIF output is checked against the official SARIF 2.1.0 JSON Schema, vendored in
// fixtures/sarif (SOURCE.md says where it is from and what ajv can and can't check of it).

const sarifDir = fileURLToPath(new URL("../../../fixtures/sarif/", import.meta.url));
const schemaBytes = readFileSync(`${sarifDir}sarif-schema-2.1.0.json`);
const entries = loadCatalog(fileURLToPath(new URL("../../../catalog", import.meta.url))).entries;

// ajv 8 reads drafts 06 and later; this schema is draft-04, whose root `$schema` and `id` it
// refuses. The copy compiled here lacks those two keys; the file on disk is untouched.
const { $schema: _draft, id: _id, ...schema } = JSON.parse(schemaBytes.toString("utf8"));
const validate = new Ajv({ strict: false, validateFormats: false, allErrors: true }).compile(
  schema,
);

const errorsOf = (log: unknown): string[] =>
  validate(log) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);

const valid = {
  version: "2.1.0",
  runs: [
    {
      tool: { driver: { name: "x" } },
      results: [
        {
          message: { text: "m" },
          level: "warning",
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: "a/b.js", uriBaseId: "%SRCROOT%" },
                region: { startLine: 1 },
              },
            },
          ],
        },
      ],
    },
  ],
};

describe("the vendored SARIF 2.1.0 schema", () => {
  it("is the file SOURCE.md describes, byte for byte", () => {
    const source = readFileSync(`${sarifDir}SOURCE.md`, "utf8");
    const stated = /\*\*SHA-256:\*\*\s+([0-9a-f]{64})/.exec(source)?.[1];
    expect(stated).toBeDefined();
    expect(createHash("sha256").update(schemaBytes).digest("hex")).toBe(stated);
    expect(source).toContain("https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/");
  });

  it("accepts a valid log and refuses broken ones, so a pass means something", () => {
    expect(errorsOf(valid)).toEqual([]);
    const result = valid.runs[0]?.results[0];
    const withResult = (change: object) => ({
      ...valid,
      runs: [{ ...valid.runs[0], results: [{ ...result, ...change }] }],
    });
    expect(errorsOf({ runs: valid.runs })).not.toEqual([]);
    expect(errorsOf({ ...valid, version: "2.0.0" })).not.toEqual([]);
    expect(errorsOf(withResult({ level: "fatal" }))).not.toEqual([]);
    expect(errorsOf(withResult({ message: undefined }))).not.toEqual([]);
    expect(errorsOf(withResult({ bogus: 1 }))).not.toEqual([]);
    expect(
      errorsOf(withResult({ locations: [{ physicalLocation: { region: { startLine: 0 } } }] })),
    ).not.toEqual([]);
    expect(errorsOf({ ...valid, runs: [{ ...valid.runs[0], columnKind: "utf32" }] })).not.toEqual(
      [],
    );
    expect(errorsOf({ ...valid, runs: [{ tool: { driver: {} } }] })).not.toEqual([]);
  });
});

const flag = (tool: ReportTarget["tool"], version: string): ReportTarget => ({
  tool,
  version,
  source: "flag",
});

describe("renderSarif against the schema", () => {
  it.each(["empty", "discovery", "render-mixed", "runtime-sources", "sources"])(
    "gives a valid log for the %s fixture",
    (name) => {
      const report = scanFixture(name, [flag("node", "26")]);
      const log = JSON.parse(renderSarif(report, entries));
      expect(errorsOf(log)).toEqual([]);
    },
  );

  it("has results on the fixtures this test uses, so the above isn't an empty log", () => {
    for (const name of ["render-mixed", "runtime-sources"]) {
      const report = scanFixture(name, [flag("node", "26")]);
      expect(sarifLog(report, entries).runs[0].results.length, name).toBeGreaterThan(0);
    }
  });

  it("gives a valid log for a finding with no location, and for every severity and a diagnostic", () => {
    const base = scanFixture("render-mixed", [flag("node", "26")]);
    const [first] = base.findings;
    if (first === undefined) throw new Error("The fixture has no finding.");
    const report: ScanReport = {
      ...base,
      findings: [
        { ...first, locations: [], severity: "action-required" },
        { ...first, severity: "info" },
        { ...first, locations: [{ file: "a b/ü.json", line: 2, column: 5 }] },
      ],
      diagnostics: [
        { level: "error", message: "Not checked." },
        { level: "warning", message: "Skipped.", file: "src/x.ts" },
      ],
    };
    expect(errorsOf(JSON.parse(renderSarif(report, entries)))).toEqual([]);
  });
});
