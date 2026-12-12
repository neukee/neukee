import {
  type CatalogEntry,
  type Diagnostic,
  type Finding,
  isRepoPath,
  type Location,
  type ScanReport,
  type Severity,
} from "@neukee/core";
import { clean } from "./render.js";

/**
 * SARIF 2.1.0 for GitHub code scanning (T-032, SPEC-SCANNER §3): one rule per catalog entry, one
 * result per finding. Pure functions of a report and the catalog. Every string in a report can
 * come from the scanned repository, so text goes through `clean` and a path becomes a percent-
 * encoded, repo-relative URI under `%SRCROOT%`, never an absolute one.
 */

type Level = "error" | "warning" | "note";
// One record keyed by the union: a new severity fails to compile until it is mapped.
const LEVEL: Record<Severity, Level> = {
  "action-required": "error",
  warning: "warning",
  info: "note",
};

const SCHEMA =
  "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json";
const INFORMATION_URI = "https://github.com/neukee/neukee";
const SRCROOT = "%SRCROOT%";
// GitHub shows a result only with a location ("At least one location is required for code scanning
// to display a result",
// https://docs.github.com/en/code-security/code-scanning/integrating-with-code-scanning/sarif-support-for-code-scanning).
// A finding about the repository as a whole, or with a path that isn't repo-relative, gets this one.
const FALLBACK: Location = { file: "package.json", line: 1 };

export interface SarifLog {
  $schema: string;
  version: "2.1.0";
  runs: [SarifRun];
}

interface SarifRun {
  tool: {
    driver: { name: string; version: string; informationUri: string; rules: SarifRule[] };
  };
  /** Columns are UTF-16 code units, as in the report (ADR-011). */
  columnKind: "utf16CodeUnits";
  results: SarifResult[];
  invocations: [{ executionSuccessful: boolean; toolExecutionNotifications?: SarifNotification[] }];
}

interface SarifRule {
  id: string;
  shortDescription: { text: string };
  help: { text: string };
  helpUri?: string;
  defaultConfiguration: { level: Level };
}

interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: Level;
  message: { text: string };
  locations: SarifLocation[];
  properties: { target: string };
}

interface SarifNotification {
  level: "error" | "warning";
  message: { text: string };
  locations?: SarifLocation[];
}

interface SarifLocation {
  physicalLocation: {
    artifactLocation: { uri: string; uriBaseId: typeof SRCROOT };
    region?: { startLine: number; startColumn?: number; endLine: number };
  };
}

export function renderSarif(report: ScanReport, entries: readonly CatalogEntry[]): string {
  return `${JSON.stringify(sarifLog(report, entries), null, 2)}\n`;
}

export function sarifLog(report: ScanReport, entries: readonly CatalogEntry[]): SarifLog {
  const rules: SarifRule[] = [];
  const positions = new Map<string, number>();
  // A rule's position when it is first added is its ruleIndex, so the two can't disagree. The
  // catalog's rules come first, by id; one a finding names that the catalog lacks follows.
  const positionOf = (id: string, make: () => SarifRule): number => {
    const known = positions.get(id);
    if (known !== undefined) return known;
    positions.set(id, rules.length);
    rules.push(make());
    return rules.length - 1;
  };
  for (const e of [...entries].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    positionOf(clean(e.id), () => ruleOf(e.id, e.title, e.message, e.fix, e.severity, e.sourceUrl));
  }
  const results = report.findings.map((f) =>
    resultOf(
      f,
      positionOf(clean(f.ruleId), () =>
        ruleOf(f.ruleId, f.title, f.message, f.fix, f.severity, f.sourceUrl),
      ),
    ),
  );
  const notifications = report.diagnostics.map(notificationOf);
  return {
    $schema: SCHEMA,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: clean(report.tool.name),
            version: clean(report.tool.version),
            informationUri: INFORMATION_URI,
            rules,
          },
        },
        columnKind: "utf16CodeUnits",
        results,
        invocations: [
          {
            // False when the scan was incomplete: an error diagnostic says part wasn't checked.
            executionSuccessful: !report.diagnostics.some((d) => d.level === "error"),
            ...(notifications.length > 0 ? { toolExecutionNotifications: notifications } : {}),
          },
        ],
      },
    ],
  };
}

function ruleOf(
  id: string,
  title: string,
  message: string,
  fix: string | undefined,
  severity: Severity,
  sourceUrl: string,
): SarifRule {
  const help = [clean(message), ...(fix === undefined ? [] : [`Fix: ${clean(fix)}`])];
  return {
    id: clean(id),
    shortDescription: { text: clean(title) },
    help: { text: help.join("\n\n") },
    // Printable ASCII only: the link is one safe token, or there is none.
    ...(/^https:\/\/[\x21-\x7e]+$/.test(sourceUrl) ? { helpUri: sourceUrl } : {}),
    defaultConfiguration: { level: LEVEL[severity] },
  };
}

function resultOf(finding: Finding, ruleIndex: number): SarifResult {
  return {
    ruleId: clean(finding.ruleId),
    ruleIndex,
    level: LEVEL[finding.severity],
    message: { text: clean(finding.message) },
    locations: (finding.locations.length > 0 ? finding.locations : [FALLBACK]).map(locationOf),
    properties: { target: clean(`${finding.target.tool}@${finding.target.version}`) },
  };
}

function notificationOf(diagnostic: Diagnostic): SarifNotification {
  return {
    level: diagnostic.level,
    message: { text: clean(diagnostic.message) },
    // A diagnostic's path that isn't repo-relative is left out, not replaced: the fallback would
    // point at a file that has nothing to do with it.
    ...(diagnostic.file !== undefined && isRepoPath(diagnostic.file)
      ? { locations: [locationOf({ file: diagnostic.file })] }
      : {}),
  };
}

function locationOf(location: Location): SarifLocation {
  const { file, line, column } = isRepoPath(location.file) ? location : FALLBACK;
  return {
    physicalLocation: {
      artifactLocation: { uri: uriOf(file), uriBaseId: SRCROOT },
      // A finding is on one line. No endColumn: a report's Location has no end column.
      ...(line === undefined
        ? {}
        : {
            region: {
              startLine: line,
              ...(column === undefined ? {} : { startColumn: column }),
              endLine: line,
            },
          }),
    },
  };
}

/** Each segment percent-encoded as UTF-8; a lone surrogate (a Windows name can hold one) is U+FFFD. */
function uriOf(file: string): string {
  return file
    .replace(/\p{Cs}/gu, "�")
    .split("/")
    .map(encodeURIComponent)
    .join("/");
}
