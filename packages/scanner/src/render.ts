import type { Diagnostic, Finding, ScanReport, Severity } from "@neukee/core";
import { blockingFindings, type FailOn } from "./fail-on.js";

/**
 * The terminal and markdown renderers (SPEC-SCANNER §3). Pure functions of a report. Every string
 * in a report can come from the scanned repo, so all of it is untrusted: control and bidi
 * characters are shown as visible escapes, and markdown is escaped (ADR-011, T-031).
 */

// One record keyed by the union: a new severity fails to compile until it is listed here, and its
// key order is the order the severities are printed in.
const STYLE: Record<Severity, { heading: string; sgr: string }> = {
  "action-required": { heading: "Action required", sgr: "1;31" },
  warning: { heading: "Warning", sgr: "33" },
  info: { heading: "Info", sgr: "36" },
};
const isSeverity = (key: string): key is Severity => Object.hasOwn(STYLE, key);
const SEVERITIES = Object.keys(STYLE).filter(isSeverity);

/** ADR-021: every report says plainly what this version does not check. */
function coverageNote(report: ScanReport): string {
  return `Neukee v${clean(report.tool.version)} checks which Node.js version runs where, not your code for APIs removed in Node 23 to 26. Rules for those APIs come after launch.`;
}

export function renderTerminal(
  report: ScanReport,
  options: { color: boolean; failOn: FailOn },
): string {
  const paint = (text: string, code: string) =>
    options.color ? `\u001b[${code}m${text}\u001b[0m` : text;
  const lines = [
    paint(`Neukee scan report (scanned ${clean(report.scannedAt)})`, "1"),
    `Targets: ${targetsText(report, clean)}`,
  ];
  if (report.detected.node.length > 0) {
    lines.push(`Detected Node.js: ${report.detected.node.map(clean).join(", ")}`);
  }
  if (report.findings.length === 0) lines.push("", "No findings.");
  for (const severity of SEVERITIES) {
    const group = report.findings.filter((finding) => finding.severity === severity);
    if (group.length === 0) continue;
    lines.push(
      "",
      paint(`${STYLE[severity].heading.toUpperCase()} (${group.length})`, STYLE[severity].sgr),
    );
    for (const finding of group) {
      lines.push("", `  ${clean(finding.ruleId)}: ${clean(finding.title)}`);
      for (const location of finding.locations.length > 0
        ? finding.locations.map(where)
        : ["(no location)"]) {
        lines.push(`    ${clean(location)}`);
      }
      lines.push(`    ${clean(finding.message)}`);
      if (finding.fix !== undefined) lines.push(`    Fix: ${clean(finding.fix)}`);
      lines.push(`    Source: ${clean(finding.sourceUrl)}`);
    }
  }
  if (report.diagnostics.length > 0) {
    lines.push("", `Diagnostics (${report.diagnostics.length})`);
    for (const d of report.diagnostics)
      lines.push(
        `  ${clean(d.level)}${d.file === undefined ? "" : ` ${clean(d.file)}`}: ${clean(d.message)}`,
      );
  }
  const blocking = blockingFindings(report.findings, options.failOn).length;
  lines.push("", coverageNote(report), "", summary(report), exitReason(blocking, options.failOn));
  return `${lines.join("\n")}\n`;
}

/**
 * The report itself (SPEC-SCANNER §3 json). Characters that are invisible or reorder text are
 * written as `\uXXXX` escapes, which read back as the same string, so the text is safe to look at
 * in a terminal and the value is unchanged. (`JSON.stringify` already escapes the C0 controls and
 * lone surrogates; the pretty-printing newlines are not in the set.)
 */
export function renderJson(report: ScanReport): string {
  const text = JSON.stringify(report, null, 2).replace(JSON_HIDDEN, (ch) =>
    Array.from(
      { length: ch.length },
      (_, i) => `\\u${ch.charCodeAt(i).toString(16).padStart(4, "0")}`,
    ).join(""),
  );
  return `${text}\n`;
}

export function renderMarkdown(report: ScanReport): string {
  const lines = [
    "# Neukee scan report",
    "",
    `- **Targets:** ${targetsText(report, codeSpan)}`,
    `- **Scanned:** ${codeSpan(report.scannedAt)}; ${filesText(report)}`,
  ];
  if (report.detected.node.length > 0) {
    lines.push(
      `- **Detected Node.js:** ${report.detected.node.map((v) => codeSpan(v)).join(", ")}`,
    );
  }
  lines.push("", `> **Coverage.** ${escapeMarkdown(coverageNote(report))}`, "", "## Summary", "");
  lines.push("| Severity | Findings |", "| --- | ---: |");
  for (const severity of SEVERITIES) {
    lines.push(
      `| ${STYLE[severity].heading} | ${report.findings.filter((f) => f.severity === severity).length} |`,
    );
  }
  if (report.findings.length === 0) lines.push("", "No findings.");
  for (const severity of SEVERITIES) {
    const group = report.findings.filter((finding) => finding.severity === severity);
    if (group.length === 0) continue;
    lines.push("", `## ${STYLE[severity].heading} (${group.length})`, "");
    lines.push(
      "| Rule | Where | What was found | Fix | Source |",
      "| --- | --- | --- | --- | --- |",
    );
    for (const finding of group) lines.push(markdownRow(finding));
  }
  if (report.diagnostics.length > 0) {
    lines.push("", `## Diagnostics (${report.diagnostics.length})`, "");
    lines.push("| Level | File | Message |", "| --- | --- | --- |");
    for (const d of report.diagnostics) lines.push(diagnosticRow(d));
  }
  return `${lines.join("\n")}\n`;
}

/** `node@26 (default)`: a target that came from a default says so; `safe` neutralises each name. */
function targetsText(report: ScanReport, safe: (text: string) => string): string {
  const names = report.targets.map(
    (target) =>
      `${safe(`${target.tool}@${target.version}`)}${target.source === "default" ? " (default)" : ""}`,
  );
  return names.join(", ") || "(none)";
}

function markdownRow(finding: Finding): string {
  const locations =
    finding.locations.length > 0
      ? finding.locations.map((location) => codeSpan(where(location), true))
      : ["(no location)"];
  return `| ${[
    codeSpan(finding.ruleId, true),
    locations.join("<br>"),
    escapeMarkdown(finding.message),
    finding.fix === undefined ? "" : escapeMarkdown(finding.fix),
    sourceLink(finding.sourceUrl),
  ].join(" | ")} |`;
}

function diagnosticRow(d: Diagnostic): string {
  const file = d.file === undefined ? "" : codeSpan(d.file, true);
  return `| ${escapeMarkdown(d.level)} | ${file} | ${escapeMarkdown(d.message)} |`;
}

/**
 * A link for an https URL. Everything that ends a link destination or a table cell, and every
 * non-ASCII character, is percent-encoded, so the destination stays one safe ASCII token.
 */
function sourceLink(url: string): string {
  const safe = clean(url);
  if (!safe.startsWith("https://")) return escapeMarkdown(safe);
  let destination = "";
  for (const ch of safe) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 0x7f) destination += encodeURIComponent(ch);
    else if (code <= 0x20 || code === 0x7f || '()<>\\"|'.includes(ch)) {
      destination += `%${code.toString(16).toUpperCase().padStart(2, "0")}`;
    } else destination += ch;
  }
  return `[Source](${destination})`;
}

function where(location: Finding["locations"][number]): string {
  const { file, line, column } = location;
  if (line === undefined) return file;
  return column === undefined ? `${file}:${line}` : `${file}:${line}:${column}`;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

function filesText(report: ScanReport): string {
  return `${plural(report.stats.filesScanned, "file")} scanned, ${report.stats.filesSkipped} skipped`;
}

function summary(report: ScanReport): string {
  const count = (severity: Severity) =>
    report.findings.filter((f) => f.severity === severity).length;
  const split = SEVERITIES.map((severity) => `${count(severity)} ${severity}`).join(", ");
  return `Summary: ${plural(report.findings.length, "finding")} (${split}); ${filesText(report)}.`;
}

function exitReason(blocking: number, failOn: FailOn): string {
  if (failOn === "never") return "Exit code 0: --fail-on never.";
  if (blocking === 0)
    return `Exit code 0: no findings at or above ${failOn} (--fail-on ${failOn}).`;
  return `Exit code 1: ${plural(blocking, "finding")} at or above ${failOn} (--fail-on ${failOn}).`;
}

// Everything invisible or that reorders text: controls, format characters (soft hyphen, zero-width,
// bidi, invisible operators, tag characters), line and paragraph separators, surrogates,
// private-use and unassigned code points, and the default-ignorable ones the categories miss
// (variation selectors, the combining grapheme joiner, Hangul and Khmer fillers). Linear: one
// character class.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}]/gu;

// HIDDEN, minus the C0 controls that JSON.stringify escapes itself (and the newlines it writes).
const JSON_HIDDEN =
  /[\u007f-\u009f\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}]/gu;

/**
 * One line of safe text: line breaks and tabs become spaces, and every hidden character becomes a
 * visible `\u{…}` escape.
 */
export function clean(text: string): string {
  return text.replace(HIDDEN, (ch) =>
    ch === "\n" || ch === "\r" || ch === "\t"
      ? " "
      : `\\u{${(ch.codePointAt(0) ?? 0).toString(16)}}`,
  );
}

// One pass, so every lookahead sees the original text. The first group is escaped with a backslash:
// markdown punctuation, plus the two ways text becomes a link on its own, `https://…` and `www.…`.
// The second gets an empty `<span></span>` right after it: `@` and `#` (a mention or issue link,
// which GitHub still makes of `\@name` or `\#1`) and the colon of an emoji name (`:+1:`). Unlike an
// empty HTML comment, the span also works inside a table cell, where all prose is. It shows the
// text unchanged and hides no character. Linear: a lookahead starts only at a colon.
const MARKDOWN = /([\\`*_[\]<>|&~!]|:(?=\/\/)|(?<=www)\.)|([@#]|:(?=[\w+-]+:))/gi;

/** Prose from the repo or the catalog (a message, a fix): escaped so it can't format or link. */
function escapeMarkdown(text: string): string {
  return clean(text).replace(MARKDOWN, (match, escaped: string | undefined) =>
    escaped === undefined ? `${match}<span></span>` : `\\${match}`,
  );
}

/**
 * A value (a path, a version, a rule id) as a code span, where nothing formats, links or
 * mentions. The fence is one backtick longer than any run inside. A value that starts or ends with
 * a backtick or a space gets a space on both sides (markdown strips one from each end of a span
 * that has one at both ends, unless it is all spaces). In a table cell a pipe stays escaped.
 */
function codeSpan(value: string, inTable = false): string {
  const text = clean(value);
  if (text === "") return "";
  let longest = 0;
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  const fence = "`".repeat(longest + 1);
  const pad = /^[ `]|[ `]$/.test(text) && !/^ +$/.test(text) ? " " : "";
  return `${fence}${pad}${inTable ? text.replaceAll("|", "\\|") : text}${pad}${fence}`;
}
