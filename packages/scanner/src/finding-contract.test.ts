import { fileURLToPath } from "node:url";
import {
  type CatalogEntry,
  type Finding,
  loadCatalog,
  type ReportTarget,
  type ScanReport,
} from "@neukee/core";
import { describe, expect, it } from "vitest";
import { renderMarkdown, renderTerminal, scan } from "./index.js";
import { sarifLog } from "./sarif.js";

// T-064 (ADR-035): every finding says why it fired, what to do and where the claim comes from.
// The contract runs over the whole catalog, so a new rule is held to it the day it is added: it
// has to be listed in EVIDENCE (or, until its detector exists, in PENDING), and the test fails
// until it is.

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const catalog = loadCatalog(`${repoRoot}catalog`);
const TOOL = { name: "neukee", version: "0.0.0" };
const SCANNED_AT = "2026-12-20T12:00:00.000Z";

/**
 * For each rule, what its message must say about the positive fixture: the observed value (a pin,
 * a range, a package), not just the rule's general text. Written by hand, one line per rule.
 */
const EVIDENCE: Record<string, RegExp> = {
  "native/install-script": /\S+@\d[\w.-]* is flagged by the lockfile as running an install script/,
  "runtime/below-target":
    /(pins Node\.js \d+|engines\.node allows "[^"]+"), below the target Node\.js 24/,
  "runtime/end-of-life": /pins Node\.js 18, which reached end-of-life on 2025-04-30/,
  "runtime/sources-disagree": /\.nvmrc pins Node\.js 24, but .*engines\.node allows "20\.x"/,
};

/** Rules whose detector isn't built yet. A rule leaves this list when its task lands (T-022). */
const PENDING = ["next16/sync-request-apis"];

/** The target an entry is about: its tool, at the major it was introduced in (24 for Node.js). */
const targetOf = (entry: CatalogEntry): ReportTarget => ({
  tool: entry.applies.tool,
  version: entry.applies.introducedIn?.split(".")[0] ?? "24",
  source: "flag",
});

const reportFor = (entry: CatalogEntry): ScanReport =>
  scan(`${repoRoot}${entry.fixtures.positive}`, [targetOf(entry)], TOOL, {
    entries: catalog.entries,
    scannedAt: SCANNED_AT,
  });

/** Words and digits only, so a text can be found again after a renderer escaped its punctuation. */
// The Markdown renderer writes `@<span></span>` so that GitHub never reads a package name as a mention.
const plain = (text: string) =>
  text
    .replaceAll("<span></span>", "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

describe("the finding contract: every catalog entry is covered", () => {
  it("loads without errors", () => {
    expect(catalog.errors).toEqual([]);
    expect(catalog.entries.length).toBeGreaterThan(0);
  });

  it("lists every entry in EVIDENCE or PENDING, and nothing else", () => {
    const ids = catalog.entries.map((entry) => entry.id);
    const listed = [...Object.keys(EVIDENCE), ...PENDING];
    expect(
      [...ids].sort(),
      "Add the new rule to EVIDENCE with the regexp its message must match, or to PENDING if its detector isn't built yet",
    ).toEqual([...listed].sort());
  });

  it.each(PENDING)("%s still has no detector (move it to EVIDENCE when it gets one)", (id) => {
    const entry = catalog.entries.find((e) => e.id === id);
    if (entry === undefined) throw new Error(`${id} is in PENDING but not in the catalog`);
    expect(
      reportFor(entry).findings.filter((f) => f.ruleId === id),
      `${id} has a detector now: move it from PENDING to EVIDENCE with the regexp its message must match`,
    ).toEqual([]);
  });
});

describe.each(Object.entries(EVIDENCE))("the finding contract for %s", (id, evidence) => {
  const entry = catalog.entries.find((e) => e.id === id);
  if (entry === undefined) throw new Error(`${id} is in EVIDENCE but not in the catalog`);
  const report = reportFor(entry);
  const findings: Finding[] = report.findings.filter((f) => f.ruleId === id);

  it("fires on its positive fixture", () => {
    expect(entry).toBeDefined();
    expect(findings.length).toBeGreaterThan(0);
  });

  it("says why: the message names the observed value, and is more than the rule's own text", () => {
    for (const finding of findings) {
      expect(finding.message).toMatch(evidence);
      expect(finding.message).not.toBe(finding.title);
      expect(finding.message).not.toBe(entry?.message);
    }
  });

  it("says what to do: a non-empty fix, the catalog's", () => {
    for (const finding of findings) {
      expect(finding.fix).toBe(entry?.fix);
      expect((finding.fix ?? "").trim()).not.toBe("");
    }
  });

  it("says where it comes from: the catalog's https source (the loader enforces the official host)", () => {
    for (const finding of findings) {
      expect(finding.sourceUrl).toBe(entry?.sourceUrl);
      expect(new URL(finding.sourceUrl).protocol).toBe("https:");
    }
  });

  it("points at a repo-relative location, and leaks no absolute path", () => {
    for (const finding of findings) {
      expect(finding.locations.length).toBeGreaterThan(0);
      for (const location of finding.locations) {
        expect(location.file.startsWith("/")).toBe(false);
        expect(/^[A-Za-z]:/.test(location.file)).toBe(false);
      }
    }
    // JSON doubles a Windows path's backslashes, so look for both spellings.
    expect(JSON.stringify(report)).not.toContain(repoRoot);
    expect(JSON.stringify(report)).not.toContain(JSON.stringify(repoRoot).slice(1, -1));
  });

  it("shows all three in the terminal, Markdown and SARIF output", () => {
    const finding = findings[0];
    if (finding === undefined) throw new Error(`${id} produced no finding`);
    const terminal = renderTerminal(report, { color: false, failOn: "action-required" });
    expect(terminal).toContain(finding.message);
    expect(terminal).toContain(`Fix: ${finding.fix}`);
    expect(terminal).toContain(`Source: ${finding.sourceUrl}`);

    const markdown = renderMarkdown(report);
    expect(plain(markdown)).toContain(plain(finding.message));
    expect(plain(markdown)).toContain(plain(finding.fix ?? ""));
    expect(markdown).toContain(finding.sourceUrl);

    const sarif = sarifLog(report, catalog.entries);
    const run = sarif.runs[0];
    const rule = run?.tool.driver.rules.find((r) => r.id === id);
    expect(run?.results.some((r) => r.ruleId === id && r.message.text === finding.message)).toBe(
      true,
    );
    expect(rule?.help.text).toContain(`Fix: ${finding.fix}`);
    expect(rule?.helpUri).toBe(finding.sourceUrl);
  });
});
