import { writeSync } from "node:fs";
import process from "node:process";
import { parentPort, workerData } from "node:worker_threads";

/**
 * Runs in a thread of the child (source-child.ts), because the main thread is stuck inside the
 * parser, in native code, when a file takes too long or uses too much memory. It watches which
 * file the main thread is on and, when one has taken more than the time limit or the process has
 * grown past the memory limit, says so on stdout and kills the whole process. The parent reads the
 * message and knows it was a limit, not a crash. It first claims the file, so that a file the main
 * thread has just finished is never blamed, and the main thread never answers a file the watchdog
 * has claimed.
 *
 * The memory limit is on the resident size of the process because V8's own cap
 * (`--max-old-space-size`) doesn't hold it: with the cap at 512 MB, 125 KB of `x=1_;` still reached
 * 5 GB before node gave up.
 */

interface WatchdogData {
  /**
   * The main thread stores the number of the file it is on, counting from 1, and 0 between files.
   * The watchdog stores -1 for a file it has claimed.
   */
  state: Int32Array;
  limitMs: number;
  memoryMb: number;
}

// A limit that is NaN, zero or negative would switch a check off or fire at once.
function isLimit(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isWatchdogData(value: unknown): value is WatchdogData {
  return (
    typeof value === "object" &&
    value !== null &&
    "state" in value &&
    value.state instanceof Int32Array &&
    "limitMs" in value &&
    isLimit(value.limitMs) &&
    "memoryMb" in value &&
    isLimit(value.memoryMb)
  );
}

const data: unknown = workerData;
if (!isWatchdogData(data) || parentPort === null) {
  throw new Error("The watchdog was started without its state.");
}
const { state, limitMs, memoryMb } = data;
const memoryLimit = memoryMb * 1024 * 1024;

let seen = 0;
let since = performance.now();
setInterval(() => {
  try {
    const current = Atomics.load(state, 0);
    const now = performance.now();
    if (current !== seen) {
      seen = current;
      since = now;
    } else if (current > 0 && now - since > limitMs) {
      stop(current, "time");
    } else if (current > 0 && process.memoryUsage.rss() > memoryLimit) {
      stop(current, "memory");
    }
  } catch {
    // A watchdog that can't check, or can't say why it stopped a file, must not leave the parser
    // running unwatched: the whole child ends, and the parent blames the file it was on.
    process.kill(process.pid, "SIGKILL");
  }
}, 20);
// Said last: the child starts parsing only when it knows the limits are being watched.
parentPort.postMessage("ready");

/** Claims the file, which fails if the main thread has moved on, and then ends the process. */
function stop(current: number, reason: "time" | "memory"): void {
  if (Atomics.compareExchange(state, 0, current, -1) !== current) return;
  writeSync(1, `${JSON.stringify({ i: current - 1, stopped: reason })}\n`);
  process.kill(process.pid, "SIGKILL");
}
