import { writeSync } from "node:fs";
import process from "node:process";
import { Worker } from "node:worker_threads";
import { parseSource, type SourceFile } from "./ast.js";

/**
 * The child process of source-process.ts (T-021b, ADR-027); never imported. It reads a batch of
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

const chunks: Buffer[] = [];
for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
const batch: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
if (!Array.isArray(batch) || !batch.every(isFile)) {
  throw new Error("The source child was given something other than a list of files.");
}

const state = new Int32Array(new SharedArrayBuffer(4));
const limitMs = Number(process.argv[2]);
const memoryMb = Number(process.argv[3]);
new Worker(new URL("./source-watchdog.js", import.meta.url), {
  workerData: { state, limitMs, memoryMb },
});

batch.forEach((file, i) => {
  Atomics.store(state, 0, i + 1);
  const { diagnostics } = parseSource(file);
  Atomics.store(state, 0, 0);
  writeSync(1, `${JSON.stringify({ i, d: diagnostics })}\n`);
});
process.exit(0);
