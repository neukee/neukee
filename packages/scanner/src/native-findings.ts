import type { CatalogEntry, Diagnostic, Finding, ReportTarget } from "@neukee/core";
import type { LockfileRead } from "./lockfile.js";

/**
 * Native-addon findings (T-020, docs/SPEC-SCANNER.md §2.3, ADR-013): the lockfile flags a
 * dependency as running an install script, which is usually a native addon built for the Node.js
 * that installs it. The flag is the only signal; no version table, no network. Never throws.
 */

/** The catalog entries this detector builds its findings from. */
export const NATIVE_RULE_IDS = ["native/install-script"] as const;

// pnpm lockfile 9 documents no install-script flag. Saying so beats a clean result that isn't one.
const NO_FLAG =
  "This lockfile's format records no install-script flag, so the scan can't tell which dependencies build native code. A package that happens to be flagged is still reported; for the rest, check your native dependencies by hand before upgrading Node.js.";

export function nativeFindings(input: {
  /** Each lockfile as read, with its repo-relative path. */
  lockfiles: readonly { path: string; read: LockfileRead }[];
  targets: readonly ReportTarget[];
  entries: readonly CatalogEntry[];
}): { findings: Finding[]; diagnostics: Diagnostic[] } {
  const target = input.targets.find((t) => t.tool === "node");
  const [ruleId] = NATIVE_RULE_IDS;
  const rule = input.entries.find((e) => e.id === ruleId);
  const findings: Finding[] = [];
  const diagnostics: Diagnostic[] = [];
  if (target === undefined || rule === undefined) return { findings, diagnostics };
  for (const { path, read } of input.lockfiles) {
    if (read.noInstallScriptFlag === true) {
      diagnostics.push({ level: "warning", message: NO_FLAG, file: path });
    }
    for (const locked of read.packages) {
      if (!locked.hasInstallScript) continue;
      findings.push({
        ruleId: rule.id,
        severity: rule.severity,
        title: rule.title,
        message: `${locked.name}@${locked.version} is flagged by the lockfile as running an install script. ${rule.message}`,
        ...(rule.fix === undefined ? {} : { fix: rule.fix }),
        sourceUrl: rule.sourceUrl,
        locations: [{ file: path, line: locked.line }],
        target: { tool: target.tool, version: target.version },
      });
    }
  }
  return { findings, diagnostics };
}
