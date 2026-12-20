import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Diagnostic } from "@neukee/core";
import { afterEach, describe, expect, it } from "vitest";
import { parseSource, type SourceFile } from "./ast.js";
import { type Limits, sourceChecker } from "./source-process.js";

// Source files are hostile input and the parser is native code (T-021b, ADR-028): these tests feed
// it input that ends its process, and check that the scanner lives and goes on to the next file.
// The children run are the built ones in `dist` (vitest.global-setup.ts builds them).

const STUBS = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "fixtures",
  "child-stubs",
);
const stub = (name: string) => join(STUBS, name);

/** Closers hidden in a comment cancel the opener for the bracket guard; the parser overflows its stack. */
const SEGFAULT = "(/*)*/".repeat(20_000);
/** One recoverable error each: the parser builds a code frame for every one and runs out of memory. */
const OUT_OF_MEMORY = "x=1_;".repeat(25_000);
/** 100,000 errors in a module: no crash, but about a second of work. */
const SLOW = "<!--\n".repeat(100_000);

const CRASHED =
  "The parser process ended unexpectedly on this file (usually too much nesting or memory), so it was skipped and findings in it are missing.";

// A child that can't start says nothing about the files, so no file is blamed (T-021b review).
const NOT_STARTED: Diagnostic = {
  level: "error",
  message:
    "Source files were not checked, because the parser process could not be started. If node runs with --permission, it needs --allow-child-process and --allow-worker.",
};

function check(
  files: SourceFile[],
  options: { limits?: Limits; entry?: string; totalMs?: number } = {},
): Diagnostic[] {
  const checker = sourceChecker(options);
  for (const file of files) checker.add(file);
  return checker.finish();
}

const good = (path: string): SourceFile => ({ path, content: "export const a = 1;\n" });
const broken = (path: string): SourceFile => ({ path, content: "const a: number = ;\n" });
const crashed = (path: string): Diagnostic => ({ level: "error", message: CRASHED, file: path });
/** What parsing in this process says about `broken`; the child must say the same. */
const syntaxError = (path: string): Diagnostic => {
  const [diagnostic] = parseSource(broken(path)).diagnostics;
  if (diagnostic?.level !== "warning") throw new Error("A broken file should give a warning.");
  return diagnostic;
};

// A child that crashes takes the system a while to clean up (about 0.25 s on macOS), so the
// default 5 s is too short for the tests that crash several.
describe("sourceChecker, with the real child", { timeout: 60_000 }, () => {
  it("gives what parsing in this process gives, for ordinary files, in order", () => {
    const files: SourceFile[] = [
      broken("src/a.ts"),
      good("src/b.ts"),
      { path: "src/c.tsx", content: "export default () => <div>;" },
      { path: "notes.txt", content: "const a: number = ;" },
      { path: "src/d.js", content: "<div />;" },
      { path: "src/e.mjs", content: "<!-- no\nconst x = 1;" },
      { path: "package.json", content: "{" },
      // Over the nesting guard: its message has to get through the parent's filter as it is.
      { path: "src/deep.js", content: "(".repeat(600) },
    ];
    expect(check(files)).toEqual(files.flatMap((file) => parseSource(file).diagnostics));
    expect(check(files)).toHaveLength(4);
  });

  it("starts no child when there is no source file", () => {
    // A child that can't run would give a diagnostic for each file it was handed.
    const entry = stub("does-not-exist.mjs");
    expect(check([], { entry })).toEqual([]);
    const others = [
      { path: "package.json", content: "{" },
      { path: "a.txt", content: "(" },
    ];
    expect(check(others, { entry })).toEqual([]);
  });

  it("starts node by its own path, not by looking `node` up", () => {
    // With nothing on PATH a lookup finds no `node`; a PATH with a planted one would run that.
    const empty = mkdtempSync(join(tmpdir(), "neukee-path-"));
    const before = process.env.PATH ?? "";
    process.env.PATH = empty;
    try {
      expect(check([broken("src/a.ts")])).toEqual([syntaxError("src/a.ts")]);
    } finally {
      process.env.PATH = before;
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it("survives a file that overflows the parser's stack, and checks the files around it", () => {
    const diagnostics = check([
      broken("a.ts"),
      { path: "bomb.js", content: SEGFAULT },
      broken("c.ts"),
    ]);
    expect(diagnostics).toEqual([syntaxError("a.ts"), crashed("bomb.js"), syntaxError("c.ts")]);
  });

  // Left alone this reaches 5 GB; V8's own cap (--max-old-space-size) doesn't prevent that. Which
  // limit stops it first depends on the machine: a loaded one can pass 2 seconds before 1,024 MB.
  it("stops a file whose memory runs away, and checks the files around it", () => {
    const stopped = (reason: string): Diagnostic => ({
      level: "error",
      message: `Checking this file ${reason}, so it was stopped and findings in it are missing.`,
      file: "bomb.js",
    });
    const diagnostics = check([
      broken("a.ts"),
      { path: "bomb.js", content: OUT_OF_MEMORY },
      broken("c.ts"),
    ]);
    expect(diagnostics).toHaveLength(3);
    expect(diagnostics[0]).toEqual(syntaxError("a.ts"));
    expect([
      stopped("made the parser use more than 1024 MB of memory"),
      stopped("took longer than 2 seconds"),
    ]).toContainEqual(diagnostics[1]);
    expect(diagnostics[2]).toEqual(syntaxError("c.ts"));
  });

  // The memory limit without the clock: the time limit is out of reach (60 s), so only memory can
  // stop the file. The child may already be over 64 MB when the file starts (66 MB on one machine),
  // and the bomb grows about 60 MB every 20 ms, so it is stopped at once either way. A check about
  // 1,024 times too lax would let the bomb crash the child first, and this test would fail.
  it("stops a file at the memory limit", () => {
    const diagnostics = check([{ path: "bomb.js", content: OUT_OF_MEMORY }], {
      limits: { fileMs: 60_000, memoryMb: 64 },
    });
    expect(diagnostics).toEqual([
      {
        level: "error",
        message:
          "Checking this file made the parser use more than 64 MB of memory, so it was stopped and findings in it are missing.",
        file: "bomb.js",
      },
    ]);
  });

  it("stops a file that takes longer than the limit, and checks the files around it", () => {
    const diagnostics = check(
      [broken("a.ts"), { path: "slow.mjs", content: SLOW }, broken("c.ts")],
      { limits: { fileMs: 300, memoryMb: 512 } },
    );
    expect(diagnostics).toEqual([
      syntaxError("a.ts"),
      {
        level: "error",
        message:
          "Checking this file took longer than 0.3 seconds, so it was stopped and findings in it are missing.",
        file: "slow.mjs",
      },
      syntaxError("c.ts"),
    ]);
  });

  it("lets a file that is slow but within the limit through", () => {
    const [diagnostic, ...others] = check([{ path: "slow.mjs", content: SLOW }], {
      limits: { fileMs: 30_000, memoryMb: 512 },
    });
    expect(others).toEqual([]);
    expect(diagnostic?.message).toMatch(/^Syntax error at line 1, column 1, plus 99999 more, /);
  });

  it("reports each file that ends the process once, with the files between them checked", () => {
    const files: SourceFile[] = [
      { path: "1.js", content: SEGFAULT },
      good("2.ts"),
      { path: "3.js", content: SEGFAULT },
      broken("4.ts"),
      { path: "5.js", content: SEGFAULT },
    ];
    expect(check(files)).toEqual([
      crashed("1.js"),
      crashed("3.js"),
      syntaxError("4.ts"),
      crashed("5.js"),
    ]);
  });

  it("gives the same result for the same files every time", () => {
    const files = [broken("a.ts"), { path: "b.js", content: SEGFAULT }, broken("c.ts")];
    expect(JSON.stringify(check(files))).toBe(JSON.stringify(check(files)));
  });

  it("checks many files in several batches, in input order", () => {
    // More files than one batch holds, with a bad one every 7th.
    const files = Array.from({ length: 2100 }, (_, i) =>
      i % 7 === 0 ? broken(`src/${i}.ts`) : good(`src/${i}.ts`),
    );
    const expected = files.filter((_, i) => i % 7 === 0).map((file) => syntaxError(file.path));
    expect(check(files)).toEqual(expected);
  });

  it("checks files that together are more than a batch holds in bytes", () => {
    // Eighteen files of about 1 MB, which parse in no time (one comment each), and a broken one last.
    const comment = `/*${"x".repeat(1_000_000)}*/`;
    const files = Array.from({ length: 18 }, (_, i) => ({
      path: `src/big${i}.ts`,
      content: comment,
    }));
    files.push(broken("src/z.ts"));
    expect(check(files)).toEqual([syntaxError("src/z.ts")]);
  });

  it("says nothing of the file's content or of where the scanner is installed", () => {
    const text = JSON.stringify(
      check([
        { path: "src/bomb.js", content: SEGFAULT },
        { path: "src/slow.mjs", content: SLOW },
      ]),
    );
    expect(text).not.toContain("(/*");
    expect(text).not.toMatch(/\/Users\/|node_modules|dist|C:\\/);
  });
});

const scannerDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const copies: string[] = [];
afterEach(() => {
  for (const copy of copies.splice(0)) {
    // The link first, so that removing the folder can't follow it into the scanner's node_modules.
    rmSync(join(copy, "node_modules"), { force: true });
    rmSync(copy, { recursive: true, force: true });
  }
});

/**
 * The built child and parser, copied away from the scanner's folder with node_modules linked, so a
 * test can change what is in it. `patch` changes the watchdog's built code, and must change it.
 */
function copyOfChild(patch?: (watchdog: string) => string): string {
  const copy = mkdtempSync(join(tmpdir(), "neukee-child-"));
  copies.push(copy);
  for (const name of ["source-child.js", "ast.js"]) {
    copyFileSync(join(scannerDir, "dist", name), join(copy, name));
  }
  const watchdog = readFileSync(join(scannerDir, "dist", "source-watchdog.js"), "utf8");
  const patched = patch === undefined ? watchdog : patch(watchdog);
  if (patch !== undefined && patched === watchdog) throw new Error("The patch changed nothing.");
  writeFileSync(join(copy, "source-watchdog.js"), patched);
  symlinkSync(join(scannerDir, "node_modules"), join(copy, "node_modules"), "junction");
  return join(copy, "source-child.js");
}

describe("sourceChecker, with a child that has lost its watchdog", { timeout: 60_000 }, () => {
  it("parses nothing, so a file can't run without a limit", () => {
    const entry = copyOfChild();
    const options = { entry, limits: { fileMs: 2000, memoryMb: 1024 } };
    const files = [broken("a.ts"), good("b.ts")];

    // The control: with its watchdog the copy parses, so the copy itself is sound.
    expect(check(files, options)).toEqual([syntaxError("a.ts")]);

    // Without the watchdog's file its thread can't start: the child ends before it says it is
    // ready, parses nothing, and no file is blamed for it.
    rmSync(join(dirname(entry), "source-watchdog.js"));
    expect(check(files, options)).toEqual([NOT_STARTED]);
  });
});

describe("the child's watchdog, when it can't do its job", { timeout: 60_000 }, () => {
  const files = [{ path: "slow.mjs", content: SLOW }, good("b.ts")];
  const limits = { fileMs: 2000, memoryMb: 1024 };

  it.each([
    ["NaN", "1024"],
    ["0", "1024"],
    ["2000", "-1"],
    ["2000", "abc"],
  ])("refuses to start with limits of %s ms and %s MB, rather than watch nothing", (ms, mb) => {
    const result = spawnSync(
      process.execPath,
      [join(scannerDir, "dist", "source-child.js"), ms, mb],
      {
        input: JSON.stringify([good("a.ts")]),
        encoding: "utf8",
        cwd: join(scannerDir, "dist"),
        timeout: 30_000,
      },
    );
    expect(result.stdout).toBe("");
    expect(result.status).not.toBe(0);
  });

  it("ends the child when it fails after it said it was ready, instead of leaving the parser unwatched", () => {
    // Its memory check throws, as it would if the resident size couldn't be read. The slow file
    // takes about a second, within its limit, so only the failure can end the child.
    const entry = copyOfChild((code) =>
      code.replace("process.memoryUsage.rss()", '(() => { throw new Error("no rss"); })()'),
    );
    expect(check(files, { entry, limits })).toEqual([crashed("slow.mjs")]);
  });

  it("ends the child when it can't say a file ran out of time, instead of leaving the file running", () => {
    // Its message can't be written (a closed descriptor); the file is over a limit of 0.3 s.
    const entry = copyOfChild((code) => code.replace("writeSync(1,", "writeSync(99,"));
    expect(check(files, { entry, limits: { fileMs: 300, memoryMb: 1024 } })).toEqual([
      crashed("slow.mjs"),
    ]);
  });
});

describe("sourceChecker, with a child that misbehaves", { timeout: 60_000 }, () => {
  const limits = { fileMs: 400, memoryMb: 512 };

  it("takes the file's path from what it sent, never from the child", () => {
    const diagnostics = check([good("src/a.ts"), good("src/b.ts")], {
      entry: stub("fine.mjs"),
      limits,
    });
    expect(diagnostics).toEqual([
      { level: "warning", message: "from the stub", file: "src/a.ts" },
      { level: "warning", message: "from the stub", file: "src/b.ts" },
    ]);
  });

  it("ignores lines that aren't the next result, and calls the file lost", () => {
    const diagnostics = check([good("src/a.ts"), good("src/b.ts")], {
      entry: stub("garbage.mjs"),
      limits,
    });
    expect(diagnostics).toEqual([crashed("src/a.ts"), crashed("src/b.ts")]);
  });

  it("ignores an answer for a file that isn't in the batch", () => {
    const diagnostics = check([good("src/a.ts"), good("src/b.ts")], {
      entry: stub("extra-answer.mjs"),
      limits,
    });
    expect(diagnostics).toEqual([
      { level: "warning", message: "from the stub", file: "src/a.ts" },
      { level: "warning", message: "from the stub", file: "src/b.ts" },
    ]);
  });

  it("refuses a diagnostic that has a made-up level, is too long, or holds control characters", () => {
    // The fifth, e.ts, gets 21 good diagnostics, one more than a file can have.
    const files = ["a", "b", "c", "d", "e"].map((name) => good(`${name}.ts`));
    expect(check(files, { entry: stub("bad-diagnostics.mjs"), limits })).toEqual(
      files.map((file) => crashed(file.path)),
    );
  });

  it("blames the file a stop line names, and takes nothing after it", () => {
    // The watchdog said file 0 ran out of time, then an answer for it arrives anyway.
    const diagnostics = check([good("src/a.ts"), good("src/b.ts")], {
      entry: stub("stopped-then-answers.mjs"),
      limits,
    });
    const tookLonger = (path: string): Diagnostic => ({
      level: "error",
      message:
        "Checking this file took longer than 0.4 seconds, so it was stopped and findings in it are missing.",
      file: path,
    });
    expect(diagnostics).toEqual([tookLonger("src/a.ts"), tookLonger("src/b.ts")]);
  });

  it("hands the child at most 1,000 files at a time", () => {
    const files = Array.from({ length: 2100 }, (_, i) => good(`src/${i}.ts`));
    const sizes = check(files, { entry: stub("batch-size.mjs"), limits }).map((d) => d.message);
    expect(sizes).toEqual(["batch of 1000", "batch of 1000", "batch of 100"]);
  });

  it("hands the child about 16 MiB at a time, and a file bigger than that alone", () => {
    const comment = `/*${"x".repeat(1_000_000)}*/`;
    const files = Array.from({ length: 19 }, (_, i) => ({ path: `src/${i}.ts`, content: comment }));
    const sizes = check(files, { entry: stub("batch-size.mjs"), limits }).map((d) => d.message);
    expect(sizes).toEqual(["batch of 16", "batch of 3"]);
    const huge = { path: "src/huge.ts", content: `/*${"x".repeat(20 * 1024 * 1024)}*/` };
    const alone = check([huge], { entry: stub("batch-size.mjs"), limits });
    expect(alone.map((d) => d.message)).toEqual(["batch of 1"]);
  });

  it("allows exactly 16 MiB in a batch, and no more", () => {
    // 1,048,576 bytes a file: 16 of them are exactly 16 MiB.
    const file = (i: number) => ({ path: `src/${i}.ts`, content: `/*${"x".repeat(1_048_572)}*/` });
    const sixteen = Array.from({ length: 16 }, (_, i) => file(i));
    const sizes = (files: { path: string; content: string }[]) =>
      check(files, { entry: stub("batch-size.mjs"), limits }).map((d) => d.message);
    expect(sizes(sixteen)).toEqual(["batch of 16"]);
    expect(sizes([...sixteen, file(16)])).toEqual(["batch of 16", "batch of 1"]);
  });

  it("counts the 16 MiB in bytes, not in characters", () => {
    // 300,000 three-byte characters: 900,004 bytes a file, so 18 fit under 16 MiB and 19 don't.
    const comment = `/*${"\u4e2d".repeat(300_000)}*/`;
    const files = Array.from({ length: 32 }, (_, i) => ({ path: `src/${i}.ts`, content: comment }));
    const sizes = check(files, { entry: stub("batch-size.mjs"), limits }).map((d) => d.message);
    expect(sizes).toEqual(["batch of 18", "batch of 14"]);
  });

  it("kills a child that never answers, after the limit for the batch", () => {
    const started = Date.now();
    const diagnostics = check([good("src/a.ts")], { entry: stub("hang.mjs"), limits });
    expect(diagnostics).toEqual([
      {
        level: "error",
        message:
          "Checking this file took longer than 0.4 seconds, so it was stopped and findings in it are missing.",
        file: "src/a.ts",
      },
    ]);
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  it("stops reading a child that writes without end", () => {
    const diagnostics = check([good("src/a.ts")], { entry: stub("flood.mjs"), limits });
    expect(diagnostics).toEqual([crashed("src/a.ts")]);
  });

  it("runs the child from its own folder, not from where the scan was started", () => {
    const diagnostics = check([good("src/a.ts")], { entry: stub("cwd.mjs"), limits });
    expect(diagnostics.map((d) => d.message)).toEqual(["cwd is own folder: true"]);
  });

  it("calls each file that ends the child lost, and stops after 25", () => {
    const files = Array.from({ length: 40 }, (_, i) => good(`src/${i}.ts`));
    const diagnostics = check(files, { entry: stub("crash-after-ready.mjs"), limits });
    expect(diagnostics).toEqual([
      ...files.slice(0, 25).map((file) => crashed(file.path)),
      {
        level: "error",
        message:
          "Stopped checking source files after 25 files ended the parser process, so the files after them were not checked.",
      },
    ]);
  });
});

// The total time for all the files (T-021c): each file and each batch have their own
// limits, but many files that each stay under them can still add up to far too long.
const outOfTime = (seconds: number, notChecked: number): Diagnostic => ({
  level: "error",
  message: `Checking source files used up the total time this scan allows for it (${seconds} s). Source files not checked: ${notChecked}, so findings in them are missing.`,
});

describe("sourceChecker, with a total time budget", { timeout: 60_000 }, () => {
  it("starts no child once there is no time left, and counts the files it didn't check", () => {
    const files = [good("a.ts"), broken("b.ts"), { path: "notes.txt", content: "x" }, good("c.js")];
    // The child named here does not exist: a child that can't be started has a diagnostic of its
    // own, so seeing the budget's means no child was tried.
    const entry = stub("does-not-exist.mjs");
    expect(check(files, { entry, totalMs: 0 })).toEqual([outOfTime(0, 3)]);
  });

  it("says nothing when the time ran out after the child had answered for every file", () => {
    // The kill comes with nothing left to check: "files not checked: 0" would be a false alarm.
    const files = [good("a.ts"), broken("b.ts"), good("c.js")];
    const started = Date.now();
    const diagnostics = check(files, { entry: stub("answered-then-hang.mjs"), totalMs: 1000 });
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(diagnostics).toEqual([]);
  });

  it("counts the file whose arrival filled a batch, when that is what ran the time out", () => {
    // About 500 KB each, so the 34th doesn't fit under 16 MiB and sends the first 33 to a child.
    const comment = `/*${"x".repeat(500_000)}*/`;
    const files = Array.from({ length: 40 }, (_, i) => ({ path: `src/${i}.ts`, content: comment }));
    const entry = stub("does-not-exist.mjs");
    expect(check(files, { entry, totalMs: 0 })).toEqual([outOfTime(0, 40)]);
  });

  it("stops a child that is still working when the time is up, and keeps what it had answered", () => {
    const files = Array.from({ length: 30 }, (_, i) => good(`src/${i}.ts`));
    const started = Date.now();
    const diagnostics = check(files, { entry: stub("slow-answers.mjs"), totalMs: 2000 });
    expect(Date.now() - started).toBeLessThan(10_000);
    // At 200 ms a file it gets through some, and not all, in two seconds.
    const last = diagnostics.at(-1);
    const answered = diagnostics.length - 1;
    expect(answered).toBeGreaterThan(0);
    expect(answered).toBeLessThan(30);
    expect(diagnostics.slice(0, answered).every((d) => d.message === "answered")).toBe(true);
    // Every file is either answered for or counted as not checked.
    expect(last).toEqual(outOfTime(2, 30 - answered));
  });

  it("adds up the time of every batch, and a child that can't be ready in time is out of time, not broken", () => {
    // 1,000 files to a batch; each child takes a second to be ready. The first fits in 1.5 s, the
    // second has about 0.4 s left and can't, so it and the 100 files after it are not checked.
    const files = Array.from({ length: 2100 }, (_, i) => good(`src/${i}.ts`));
    expect(check(files, { entry: stub("slow-start.mjs"), totalMs: 1500 })).toEqual([
      outOfTime(1.5, 1100),
    ]);
  });

  it("stops many slow files at the budget, says how many it left, and tells nothing of them", () => {
    // Each file is about a second of work on an idle machine, and on a busy one it can reach the
    // limit for one file (that file then has its own diagnostic, which the count below allows for).
    // Forty of them take far more than five seconds on any machine, so the budget is what stops.
    const files = Array.from({ length: 40 }, (_, i) => ({
      path: `src/slow${i}.mjs`,
      content: SLOW,
    }));
    const diagnostics = check(files, { totalMs: 5000 });
    const last = diagnostics.at(-1);
    const count = Number(/Source files not checked: (\d+),/.exec(last?.message ?? "")?.[1]);
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(40);
    expect(last).toEqual(outOfTime(5, count));
    // The files that were checked each said what was wrong with them; the rest said nothing.
    expect(diagnostics).toHaveLength(40 - count + 1);
    expect(JSON.stringify(last)).not.toMatch(/<!--|slow|src\//);
  });

  it("leaves an ordinary repository alone, whatever its size", () => {
    const files = Array.from({ length: 2100 }, (_, i) => good(`src/${i}.ts`));
    expect(check(files)).toEqual([]);
  });
});

describe("sourceChecker, when the child can't be started", { timeout: 60_000 }, () => {
  // More than one batch, so that it is also seen to stop after saying so once.
  const files = Array.from({ length: 2100 }, (_, i) => good(`src/${i}.ts`));

  it("says so once, and does not throw, when node can't be run with that file", () => {
    expect(check(files, { entry: "bad\0entry.js" })).toEqual([NOT_STARTED]);
  });

  it("says so once, and blames no file, when the child's file is missing", () => {
    expect(check(files, { entry: stub("does-not-exist.mjs") })).toEqual([NOT_STARTED]);
  });

  it("says so once when the child never says it is ready, whatever it answers", () => {
    expect(check(files, { entry: stub("no-ready.mjs") })).toEqual([NOT_STARTED]);
  });
});
