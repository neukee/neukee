import type { CatalogEntry, Diagnostic, Finding, ReportTarget } from "@neukee/core";
import type { LockfileRead } from "./lockfile.js";
import { own } from "./own-string.js";

/**
 * Native-addon findings (T-020, docs/SPEC-SCANNER.md §2.3, ADR-013): the lockfile flags a
 * dependency as running an install script, which may be a native addon built for the Node.js
 * that installs it. The flag is the only signal; no version table, no network. Never throws.
 */

/** The catalog entries this detector builds its findings from. */
export const NATIVE_RULE_IDS = ["native/install-script"] as const;

// pnpm lockfile 9 documents no install-script flag. Saying so beats a clean result that isn't one.
const NO_FLAG =
  "This lockfile's format records no install-script flag, so the scan can't tell which dependencies run an install script. A package that happens to be flagged is still reported; for the rest, check your native dependencies by hand before upgrading Node.js.";

// A hostile lockfile can flag every one of hundreds of thousands of packages, and a hostile
// repository can spread them over thousands of small lockfiles. So the whole scan lists at most
// this many; each lockfile counts what it couldn't list in one diagnostic (ADR-032).
export const MAX_NATIVE_FINDINGS = 500;

export function nativeFindings(input: {
  /** The lockfile's repo-relative path, and what its reader returned. */
  path: string;
  read: LockfileRead;
  /** How many more findings the scan may list: MAX_NATIVE_FINDINGS less those already listed. */
  budget: number;
  targets: readonly ReportTarget[];
  entries: readonly CatalogEntry[];
}): { findings: Finding[]; diagnostics: Diagnostic[] } {
  const target = input.targets.find((t) => t.tool === "node");
  const [ruleId] = NATIVE_RULE_IDS;
  const rule = input.entries.find((e) => e.id === ruleId);
  const findings: Finding[] = [];
  const diagnostics: Diagnostic[] = [];
  if (target === undefined || rule === undefined) return { findings, diagnostics };
  const { path, read } = input;
  if (read.noInstallScriptFlag === true) {
    diagnostics.push({ level: "warning", message: NO_FLAG, file: path });
  }
  const flagged = read.packages.filter((locked) => locked.hasInstallScript);
  const listed = flagged.slice(0, Math.max(0, input.budget));
  for (const locked of listed) {
    findings.push({
      ruleId: rule.id,
      severity: rule.severity,
      title: rule.title,
      // The name and version were cut out of the lockfile's text: copy them (own-string.ts).
      message: own(
        `${locked.name}@${locked.version} is flagged by the lockfile as running an install script. ${rule.message}`,
      ),
      ...(rule.fix === undefined ? {} : { fix: rule.fix }),
      sourceUrl: rule.sourceUrl,
      locations: [{ file: path, line: locked.line }],
      target: { tool: target.tool, version: target.version },
    });
  }
  const unlisted = flagged.length - listed.length;
  if (unlisted > 0) {
    diagnostics.push({
      level: "warning",
      message: `Not listed: ${unlisted} of the ${flagged.length} dependencies this lockfile flags as running an install script (the report lists at most ${MAX_NATIVE_FINDINGS} in all). Check your native dependencies by hand before upgrading Node.js.`,
      file: path,
    });
  }
  return { findings, diagnostics };
}
