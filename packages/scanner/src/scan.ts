import { statSync } from "node:fs";
import type { CatalogEntry, Diagnostic, Finding, ReportTarget, ScanReport } from "@neukee/core";
import { discoverFiles } from "./discover.js";
import type { LockfileRead } from "./lockfile.js";
import { readNpmLockfile } from "./lockfile-npm.js";
import { readPnpmLockfile } from "./lockfile-pnpm.js";
import { MAX_NATIVE_FINDINGS, nativeFindings } from "./native-findings.js";
import { sortAndDedupe, sortDiagnostics } from "./report.js";
import { declaredValue, runtimeFindings } from "./runtime-findings.js";
import { type NodeVersionDeclaration, readRuntimeSources } from "./runtime-sources.js";

export interface ScanOptions {
  /** The catalog's entries; every finding's knowledge (severity, fix, source) comes from them. */
  entries: readonly CatalogEntry[];
  /** The report's timestamp, which also dates end-of-life; the clock when absent. Tests fix it. */
  scannedAt?: string;
}

/**
 * The scan pipeline (docs/ARCHITECTURE.md §4): discover files, read what each detector needs,
 * turn declarations into findings, and sort everything so the same repo always gives the same
 * report. `tool` comes from the caller (the CLI knows its own version).
 */
export function scan(
  root: string,
  targets: ReportTarget[],
  tool: ScanReport["tool"],
  options: ScanOptions,
): ScanReport {
  if (statSync(root, { throwIfNoEntry: false })?.isDirectory() !== true) {
    throw new Error(`${root} is not a folder. Pass the path of the project to scan.`);
  }
  const scannedAt = options.scannedAt ?? new Date().toISOString();
  const diagnostics: Diagnostic[] = [];
  const declarations: NodeVersionDeclaration[] = [];
  const packageDirs: string[] = [];
  const nativeResults: Finding[] = [];
  let filesScanned = 0;
  let filesSkipped = 0;
  for (const event of discoverFiles(root)) {
    switch (event.type) {
      case "file": {
        filesScanned++;
        const read = readRuntimeSources(event.file);
        declarations.push(...read.declarations);
        diagnostics.push(...read.diagnostics);
        const dir = packageDirOf(event.file.path);
        if (dir !== undefined) packageDirs.push(dir);
        // Each lockfile read can be large, so only its findings are kept.
        const lockfile = readLockfile(event.file);
        if (lockfile !== undefined) {
          diagnostics.push(...lockfile.diagnostics);
          const native = nativeFindings({
            path: event.file.path,
            read: lockfile,
            budget: MAX_NATIVE_FINDINGS - nativeResults.length,
            targets,
            entries: options.entries,
          });
          nativeResults.push(...native.findings);
          diagnostics.push(...native.diagnostics);
        }
        break;
      }
      case "skipped":
        filesSkipped++;
        break;
      case "diagnostic":
        diagnostics.push(event.diagnostic);
        break;
      default:
        assertNever(event);
    }
  }
  return {
    schemaVersion: 1,
    tool,
    scannedAt,
    root: ".",
    targets,
    detected: { node: detectedNode(declarations), frameworks: {} },
    findings: sortAndDedupe([
      ...runtimeFindings({
        declarations,
        packageDirs,
        targets,
        entries: options.entries,
        scannedAt,
      }),
      ...nativeResults,
    ]),
    diagnostics: sortDiagnostics(diagnostics),
    stats: { filesScanned, filesSkipped },
  };
}

/**
 * The distinct declared values, sorted (the default sort compares UTF-16 code units, never by
 * locale). An empty `engines.node` means "any version", so it declares nothing, and the report
 * schema wants non-empty values.
 */
function detectedNode(declarations: readonly NodeVersionDeclaration[]): string[] {
  const values = declarations.map(declaredValue).filter((value) => value !== "");
  return [...new Set(values)].sort();
}

/** The folder of a `package.json` ("" for the root), or undefined for any other file. */
function packageDirOf(path: string): string | undefined {
  if (path === "package.json") return "";
  return path.endsWith("/package.json") ? path.slice(0, -"/package.json".length) : undefined;
}

/** The lockfile readers, picked by the file's own name. Two folders can each have a lockfile. */
function readLockfile(file: { path: string; content: string }): LockfileRead | undefined {
  switch (file.path.split("/").at(-1)) {
    case "package-lock.json":
    case "npm-shrinkwrap.json":
      return readNpmLockfile(file);
    case "pnpm-lock.yaml":
      return readPnpmLockfile(file);
    default:
      return undefined;
  }
}

function assertNever(event: never): never {
  throw new Error(`Unknown file discovery event: ${String(event)}`);
}
