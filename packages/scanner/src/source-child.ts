import { once } from "node:events";
import { writeSync } from "node:fs";
import process from "node:process";
import { text } from "node:stream/consumers";
import { Worker } from "node:worker_threads";
import { parseSource, type SourceFile } from "./ast.js";

/**
 * The child process of source-process.ts (T-021b, ADR-028); never imported. It reads a batch of
 * files as JSON on stdin and parses them one by one, writing one line of JSON per file as soon as
 * the file is done: `{ "i": index, "d": diagnostics }`. When the parser ends this process, the
 * parent knows from the lines already written which file it was. A watchdog thread
 * (source-watchdog.ts) ends it too when one file takes longer than the time limit (the first
 * argument) or the process grows past the memory limit in MB (the second).
 */

function isFile(value: unknown): value is SourceFile {
  return (
    typeof value === "object" &&
    value !== null &&
    "path" in value &&
    typeof value.path === "string" &&
    "content" in value &&
    typeof value.content === "string"
  );
}

const batch: unknown = JSON.parse(await text(process.stdin));
if (!Array.isArray(batch) || !batch.every(isFile)) {
  throw new Error("The source child was given something other than a list of files.");
}

const state = new Int32Array(new SharedArrayBuffer(4));
const limitMs = Number(process.argv[2]);
const memoryMb = Number(process.argv[3]);
const watchdog = new Worker(new URL("./source-watchdog.js", import.meta.url), {
  workerData: { state, limitMs, memoryMb },
});
// Parsing starts only when the watchdog says it is running. If its thread can't start, `once`
// rejects and the process ends with an error; if the thread ends without saying so, the await
// never settles and the process exits with code 13. Either way nothing has been answered, so no
// file is ever parsed without a limit.
await once(watchdog, "message");
// Tells the parent the files are being watched; without this line it blames no file for a failure.
writeSync(1, '{"ready":true}\n');

batch.forEach((file, i) => {
  Atomics.store(state, 0, i + 1);
  const { diagnostics } = parseSource(file);
  if (Atomics.compareExchange(state, 0, i + 1, 0) === i + 1) {
    const d = diagnostics.map(({ level, message }) => ({ level, message }));
    writeSync(1, `${JSON.stringify({ i, d })}\n`);
  } else {
    // The watchdog has claimed this file and is ending the process: answer nothing, and wait.
    Atomics.wait(state, 0, -1);
  }
});
process.exit(0);
