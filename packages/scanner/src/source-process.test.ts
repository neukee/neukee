import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Diagnostic } from "@neukee/core";
import { describe, expect, it } from "vitest";
import { parseSource, type SourceFile } from "./ast.js";
import { type Limits, sourceChecker } from "./source-process.js";

// Source files are hostile input and the parser is native code (T-021b, ADR-027): these tests feed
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

function check(
  files: SourceFile[],
  options: { limits?: Limits; entry?: string } = {},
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
    ];
    expect(check(files)).toEqual(files.flatMap((file) => parseSource(file).diagnostics));
    expect(check(files)).toHaveLength(3);
  });

  it("does nothing when there is no source file", () => {
    expect(check([])).toEqual([]);
    expect(
      check([
        { path: "package.json", content: "{" },
        { path: "a.txt", content: "(" },
      ]),
    ).toEqual([]);
  });

  it("survives a file that overflows the parser's stack, and checks the files around it", () => {
    const diagnostics = check([
      broken("a.ts"),
      { path: "bomb.js", content: SEGFAULT },
      broken("c.ts"),
    ]);
    expect(diagnostics).toEqual([syntaxError("a.ts"), crashed("bomb.js"), syntaxError("c.ts")]);
  });

  it("stops a file that makes the parser use too much memory, and checks the files around it", () => {
    // Left alone this reaches 5 GB; V8's own cap (--max-old-space-size) doesn't prevent that.
    const diagnostics = check([
      broken("a.ts"),
      { path: "bomb.js", content: OUT_OF_MEMORY },
      broken("c.ts"),
    ]);
    expect(diagnostics).toEqual([
      syntaxError("a.ts"),
      {
        level: "error",
        message:
          "Checking this file made the parser use more than 1024 MB of memory, so it was stopped and findings in it are missing.",
        file: "bomb.js",
      },
      syntaxError("c.ts"),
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

  it("refuses a diagnostic that has a made-up level, is too long, or holds control characters", () => {
    const files = [good("a.ts"), good("b.ts"), good("c.ts"), good("d.ts")];
    expect(check(files, { entry: stub("bad-diagnostics.mjs"), limits })).toEqual(
      files.map((file) => crashed(file.path)),
    );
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

  it("calls every file lost when there is no child to run, and stops after 25", () => {
    const files = Array.from({ length: 40 }, (_, i) => good(`src/${i}.ts`));
    const diagnostics = check(files, { entry: stub("does-not-exist.mjs"), limits });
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
