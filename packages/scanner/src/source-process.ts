import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Diagnostic } from "@neukee/core";
import { isSourceFile, type SourceFile } from "./ast.js";

/**
 * Checks source files in a child process that can be killed (T-021b, ADR-028). The parser is
 * native code that hostile input can crash, run out of memory or keep busy, and none of that can be
 * caught in this process. So the files go to source-child.ts in batches, and what comes back is
 * only diagnostics, never source text.
 *
 * `spawnSync` keeps `scan()` synchronous. A child says it is ready once its watchdog runs, then
 * works through its batch in order and answers after each file, so when one ends, the file after
 * the last answer is the one that did it: it gets one diagnostic, a new child takes the files after
 * it, and the scan goes on. A child that never says it is ready (node refused to run it, a file of
 * ours is missing) is a problem of the environment, not of any file: one diagnostic, and no more
 * source files are checked.
 */

export interface Limits {
  /** The time one file may take before the child is killed. */
  fileMs: number;
  /**
   * The size the child's process may grow to while it works on one file. It is checked by the
   * child's watchdog, because V8's `--max-old-space-size` doesn't bound the parser's memory. It is
   * the size of the whole process, so a file that ends just under it can make the next file in the
   * same child look too big (ADR-028).
   */
  memoryMb: number;
}

// Measured on 9,305 files (51 MB) from a pnpm store: the slowest took 78 ms in-process. Batches
// of 1,000 files or 16 MiB cost 28% more than parsing in-process (5.1 s against 4.0 s); batches of
// 200 files or 8 MiB cost 78% more, mostly the 40 ms it takes to start a child.
// A child that checks legitimate files, 1,000 or the 16 largest, peaks at about 400 MB.
const DEFAULT_LIMITS: Limits = { fileMs: 2000, memoryMb: 1024 };
const MAX_BATCH_FILES = 1000;
const MAX_BATCH_BYTES = 16 * 1024 * 1024;
/**
 * After this many files have ended a child, the rest aren't tried. Files that stay just under the
 * limits aren't counted, so this bounds the hostile files that end a child, not the time they take.
 */
const MAX_FAILURES = 25;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
/** On top of the limit for each file, for starting the child and loading the parser. */
const START_MS = 3000;

// The built child sits next to this file. From the TypeScript source (the tests) there is none, so
// it is the one in `dist`, which vitest.global-setup.ts builds first.
const CHILD = fileURLToPath(
  new URL(
    import.meta.url.endsWith(".ts") ? "../dist/source-child.js" : "./source-child.js",
    import.meta.url,
  ),
);

export interface SourceChecker {
  /** Takes a file; anything that isn't a source file is ignored. */
  add(file: SourceFile): void;
  /** Checks what is left and gives every diagnostic, in the order the files were added. */
  finish(): Diagnostic[];
}

/** `entry` is the child to run, and is only ever changed by tests. */
export function sourceChecker(options: { limits?: Limits; entry?: string } = {}): SourceChecker {
  const { limits = DEFAULT_LIMITS, entry = CHILD } = options;
  const diagnostics: Diagnostic[] = [];
  let batch: SourceFile[] = [];
  let bytes = 0;
  let failures = 0;
  let stopped = false;

  function flush(): void {
    let rest = batch;
    batch = [];
    bytes = 0;
    while (rest.length > 0) {
      if (failures >= MAX_FAILURES) {
        stopped = true;
        diagnostics.push({
          level: "error",
          message: `Stopped checking source files after ${MAX_FAILURES} files ended the parser process, so the files after them were not checked.`,
        });
        return;
      }
      const run = runChild(rest, limits, entry);
      if (!run.started) {
        stopped = true;
        diagnostics.push(notStarted());
        return;
      }
      diagnostics.push(...run.diagnostics);
      const culprit = rest[run.done];
      if (culprit === undefined) return;
      failures++;
      diagnostics.push(limitDiagnostic(culprit.path, run.stopped, limits) ?? crashed(culprit.path));
      rest = rest.slice(run.done + 1);
    }
  }

  return {
    add(file) {
      if (stopped || !isSourceFile(file.path)) return;
      const size = Buffer.byteLength(file.content, "utf8");
      // Checked before the file joins, so only a file bigger than the limit goes over it, alone.
      if (batch.length > 0 && bytes + size > MAX_BATCH_BYTES) flush();
      batch.push(file);
      bytes += size;
      if (batch.length >= MAX_BATCH_FILES) flush();
    },
    finish() {
      if (!stopped) flush();
      return diagnostics;
    },
  };
}

function notStarted(): Diagnostic {
  return {
    level: "error",
    message:
      "Source files were not checked, because the parser process could not be started. If node runs with --permission, it needs --allow-child-process and --allow-worker.",
  };
}

function crashed(path: string): Diagnostic {
  return {
    level: "error",
    message:
      "The parser process ended unexpectedly on this file (usually too much nesting or memory), so it was skipped and findings in it are missing.",
    file: path,
  };
}

function limitDiagnostic(
  path: string,
  reason: ChildRun["stopped"],
  limits: Limits,
): Diagnostic | undefined {
  if (reason === undefined) return undefined;
  const what =
    reason === "time"
      ? `took longer than ${limits.fileMs / 1000} seconds`
      : `made the parser use more than ${limits.memoryMb} MB of memory`;
  return {
    level: "error",
    message: `Checking this file ${what}, so it was stopped and findings in it are missing.`,
    file: path,
  };
}

interface ChildRun {
  /** Whether the child said it was ready. When it didn't, nothing else here means anything. */
  started: boolean;
  /** The diagnostics of the files that were answered for, in order. */
  diagnostics: Diagnostic[];
  /** How many files were answered for; the file at that number, if any, ended the child. */
  done: number;
  /** Why the child was stopped, when it was stopped on purpose and didn't crash. */
  stopped: "time" | "memory" | undefined;
}

const NOT_STARTED: ChildRun = { started: false, diagnostics: [], done: 0, stopped: undefined };

function runChild(files: readonly SourceFile[], limits: Limits, entry: string): ChildRun {
  let result: SpawnSyncReturns<string>;
  try {
    result = spawnSync(process.execPath, [entry, String(limits.fileMs), String(limits.memoryMb)], {
      input: JSON.stringify(files.map(({ path, content }) => ({ path, content }))),
      encoding: "utf8",
      maxBuffer: MAX_OUTPUT_BYTES,
      // The child's watchdog is what stops a file. This is for one that died after it started, or
      // whose kill failed: a child with no watchdog from the start parses nothing.
      timeout: limits.fileMs * files.length + START_MS,
      killSignal: "SIGKILL",
      stdio: ["pipe", "pipe", "ignore"],
      // Not the scanned repository, which is where the scanner is usually run from.
      cwd: dirname(entry),
      windowsHide: true,
    });
  } catch {
    // node refuses to run it at all: its permission model, or a path it can't take as an argument.
    return NOT_STARTED;
  }
  const run = readAnswers(result.stdout ?? "", files);
  const backstop =
    result.error !== undefined && "code" in result.error && result.error.code === "ETIMEDOUT";
  return backstop ? { ...run, stopped: run.stopped ?? "time" } : run;
}

/**
 * Takes from the child's output what it must contain and nothing else: for the next file, in
 * order, its diagnostics (checked, with the file's name put in by this side) or the watchdog's
 * word that it ran out of time or memory. Any other line is ignored, and the last piece of output
 * is thrown away because the child may have been killed in the middle of it.
 */
function readAnswers(output: string, files: readonly SourceFile[]): ChildRun {
  const diagnostics: Diagnostic[] = [];
  let done = 0;
  let stopped: ChildRun["stopped"];
  const lines = output.split("\n");
  lines.pop();
  const ready = parseJson(lines.shift() ?? "");
  if (!isRecord(ready) || ready.ready !== true) return NOT_STARTED;
  for (const line of lines) {
    const answer = parseJson(line);
    const file = files[done];
    if (file === undefined || !isRecord(answer) || answer.i !== done) continue;
    if (answer.stopped === "time" || answer.stopped === "memory") {
      // The child is killed right after saying so, so whatever follows isn't from a working child.
      stopped = answer.stopped;
      break;
    }
    const checked = checkDiagnostics(answer.d, file.path);
    if (checked === undefined) continue;
    diagnostics.push(...checked);
    done++;
  }
  return { started: true, diagnostics, done, stopped };
}

/** Messages are ours, short and plain ASCII; the file's name is what this side sent. */
function checkDiagnostics(value: unknown, path: string): Diagnostic[] | undefined {
  if (!Array.isArray(value) || value.length > 20) return undefined;
  const checked: Diagnostic[] = [];
  for (const item of value) {
    if (!isRecord(item) || (item.level !== "error" && item.level !== "warning")) return undefined;
    if (typeof item.message !== "string" || !/^[\x20-\x7e]{1,400}$/.test(item.message)) {
      return undefined;
    }
    checked.push({ level: item.level, message: item.message, file: path });
  }
  return checked;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
