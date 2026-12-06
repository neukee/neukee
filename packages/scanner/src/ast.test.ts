import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Diagnostic } from "@neukee/core";
import { afterEach, describe, expect, it } from "vitest";
import { checkSyntax, type ParsedSource, type Position, parseSource, visitSource } from "./ast.js";
import { discoverFiles } from "./discover.js";

// Characters that would trip the repository's hidden-character guard are built from code points.
const BOM = String.fromCharCode(0xfeff);
const ASTRAL = String.fromCodePoint(0x1f600); // two UTF-16 code units
const LONE_SURROGATE = String.fromCharCode(0xd800);
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const BIDI_OVERRIDE = String.fromCharCode(0x202e);
const CONTROL = String.fromCharCode(1);

function parse(path: string, content: string) {
  return parseSource({ path, content });
}

/** Parses a file that must be valid, and returns what a detector gets. */
function parsed(path: string, content: string): ParsedSource {
  const { source, diagnostics } = parse(path, content);
  expect(diagnostics).toEqual([]);
  if (source === undefined) throw new Error(`${path} was not parsed`);
  return source;
}

/** Where the first identifier called `name` starts, as a detector would report it. */
function positionOf(source: ParsedSource, name: string): Position | undefined {
  let found: Position | undefined;
  const diagnostics = visitSource(source, {
    Identifier(node) {
      if (found === undefined && node.name === name) found = source.positionAt(node.start);
    },
  });
  expect(diagnostics).toEqual([]);
  return found;
}

/** The names of the identifiers of a file, in the order the visitor sees them. */
function identifiers(source: ParsedSource): string[] {
  const names: string[] = [];
  expect(
    visitSource(source, {
      Identifier(node) {
        names.push(node.name);
      },
    }),
  ).toEqual([]);
  return names;
}

describe("parseSource: which files, and in which language", () => {
  const valid: Array<[path: string, content: string]> = [
    ["a.ts", "const a: number = 1;\nexport { a };"],
    ["a.tsx", "export const a = <T,>(x: T): JSX.Element => <div>{String(x)}</div>;"],
    ["a.js", "const a = require('a');\nmodule.exports = a;"],
    ["a.js", "const a = <div />;"], // JSX is common in .js files (React, Next.js)
    ["a.jsx", "export default () => <div />;"],
    ["a.mjs", "import a from 'a';\nawait a();\nexport default a;"],
    ["a.cjs", "const a = require('a');\nif (!a) return;\nmodule.exports = a;"],
    ["a.mts", "import a from 'a';\nexport const b: typeof a = a;"],
    ["a.cts", "import a = require('a');\nexport const b: typeof a = a;"],
    ["a.d.ts", "export const a: number;\ndeclare function f(): void;"],
    ["a.d.mts", "export const a: number;"],
    ["a.d.cts", "export const a: number;"],
    ["deep/dir/a.TS", "const a: number = 1;"], // extensions compare without regard to case
    ["a.test.js", "export {};"],
  ];

  it.each(valid)("parses %s", (path, content) => {
    const { source, diagnostics } = parse(path, content);
    expect(diagnostics).toEqual([]);
    expect(source?.program.type).toBe("Program");
  });

  it("applies the module rules of the extension", () => {
    // .cjs and .cts are CommonJS: no import in .cjs, no top-level await in either.
    expect(parse("a.cjs", "import a from 'a';").diagnostics).toHaveLength(1);
    expect(parse("a.cjs", "await 1;").diagnostics).toHaveLength(1);
    expect(parse("a.cts", "await 1;").diagnostics).toHaveLength(1);
    // The other extensions take module code.
    for (const path of ["a.mjs", "a.js", "a.mts", "a.ts"]) {
      expect(parse(path, "import a from 'a'; await a;").diagnostics).toEqual([]);
    }
  });

  it("reads .mjs and .mts as modules even with no import or export to say so", () => {
    // Node loads .mjs as a module whatever it contains, so module-only errors count there. With
    // no import or export, the parser would call the file a script and accept both of these.
    const notModuleCode = ["<!-- an HTML comment\nconst x = 1;", "var await = 1;"];
    for (const path of ["a.mjs", "a.mts"]) {
      for (const content of notModuleCode) {
        expect(parse(path, content).diagnostics, `${path}: ${content}`).toHaveLength(1);
      }
    }
    // Top-level await and JSX are still fine in a .mjs file with nothing to mark it a module.
    expect(parse("a.mjs", "const a = <div />;\nawait a;").diagnostics).toEqual([]);
    // .js and .ts stay ambiguous: the content decides, and plain script code is script code.
    for (const path of ["a.js", "a.ts"]) {
      for (const content of notModuleCode) {
        expect(parse(path, content).diagnostics, `${path}: ${content}`).toEqual([]);
      }
    }
  });

  it("skips any other extension without a diagnostic, whatever the content", () => {
    for (const path of [
      "package.json",
      "notes.txt",
      "App.vue",
      "styles.css",
      "README",
      ".env",
      "a.ts.map",
      "a.d.ts.map",
      "a.tsx.snap",
      "a.jsonc",
      "ts",
      "dir.ts/file",
    ]) {
      expect(parse(path, "const x: number = ;")).toEqual({ source: undefined, diagnostics: [] });
    }
  });
});

describe("checkSyntax", () => {
  // T-000: it parses any file it is handed, whatever the name, unlike parseSource.
  it("finds a syntax error whatever the file's name", () => {
    for (const name of ["stdin", "script", "notes.txt", "a.ts.map", "dir.ts/file"]) {
      const { ok, diagnostics } = checkSyntax(name, "const = ;");
      expect(ok, name).toBe(false);
      expect(diagnostics, name).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({ level: "warning", file: name });
    }
  });

  it("accepts valid code under any name, and still chooses the language by extension", () => {
    expect(checkSyntax("stdin", "const x = 1;\nexport { x };")).toEqual({
      ok: true,
      diagnostics: [],
    });
    expect(checkSyntax("a.tsx", "const a = <div />;").ok).toBe(true);
    expect(checkSyntax("a.cjs", "import a from 'a';").ok).toBe(false);
    // These need the language table: the parser's own guess rejects JSX in .js and reads A.TS as
    // JavaScript.
    expect(checkSyntax("a.js", "const a = <div />;").ok).toBe(true);
    expect(checkSyntax("A.TS", "const a: number = 1;").ok).toBe(true);
  });

  it("leaves a name it doesn't know to the parser's own guess, which reads it as JavaScript", () => {
    expect(checkSyntax("stdin", "const a: number = 1;").ok).toBe(false);
  });
});

describe("parseSource: a file that doesn't parse", () => {
  it("becomes one warning that says where, and the file is skipped", () => {
    expect(parse("src/broken.ts", "const x: number = ;")).toEqual({
      source: undefined,
      diagnostics: [
        {
          level: "warning",
          message:
            "Syntax error at line 1, column 19, so this file was skipped and findings in it are missing.",
          file: "src/broken.ts",
        },
      ],
    });
  });

  it("counts the other problems in the file instead of listing each one", () => {
    const { diagnostics } = parse("a.js", "x = /a/zz;");
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.message).toMatch(
      /^Syntax error at line 1, column \d+, plus 2 more, so this file was skipped/,
    );
  });

  it("locates the error in lines and UTF-16 columns, CRLF or not", () => {
    const where = (content: string) =>
      parse("a.ts", content)
        .diagnostics[0]?.message.match(/line (\d+), column (\d+)/)
        ?.slice(1);
    // The parser points at the `x` of `1x`: the sixth character of the third line.
    expect(where("a;\nb;\nlet 1x;")).toEqual(["3", "6"]);
    expect(where("a;\r\nb;\r\nlet 1x;")).toEqual(["3", "6"]);
    expect(where("a;\rb;\rlet 1x;")).toEqual(["3", "6"]);
    // Columns are UTF-16 indexes in the line plus one: an astral character takes two.
    const astral = `const s = "${ASTRAL}"; let `;
    expect(where(`${astral}1x;`)).toEqual(["1", String(astral.length + 2)]);
    expect(where(`${BOM}let 1x;`)).toEqual(["1", "6"]);
  });

  it("says nothing of the file's content: the parser's own text can quote it", () => {
    // oxc names the character, identifier or JSX tag it chokes on; a report must not carry it.
    // Built from parts: whole, it looks like a live Stripe key to a secret scanner.
    const secret = ["sk", "live", "51HxQabcdefSECRET0123456789"].join("_");
    for (const content of [
      `const x = ${CONTROL};`,
      `const x = ${BIDI_OVERRIDE};`,
      `x = <${secret}></b>;`,
      `x = /a/${secret};`,
      `const ${"a".repeat(5000)} = ;`,
    ]) {
      const { diagnostics } = parse("a.ts", content);
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]?.message).toMatch(
        /^Syntax error at line 1, column \d+(, plus \d+ more)?, so this file was skipped and findings in it are missing\.$/,
      );
    }
  });

  it("does not stop the next file from parsing", () => {
    const broken = parse("broken.ts", "const = ;");
    const good = parse("good.ts", "const a = 1;");
    expect(broken.source).toBeUndefined();
    expect(good.source).toBeDefined();
    expect(good.diagnostics).toEqual([]);
  });
});

describe("parseSource: hostile and unusual input", () => {
  it("parses an empty file, whitespace and comments", () => {
    for (const content of [
      "",
      " \n\t\r\n",
      "// only a comment",
      "/* a */\n/* b */",
      "#!/usr/bin/env node",
    ]) {
      const source = parsed("a.js", content);
      expect(source.program.body.length).toBeLessThanOrEqual(1);
    }
  });

  it("parses a file of 1 MiB, valid or not", () => {
    const valid = "const a1 = 1;\n".repeat(75_000);
    expect(valid.length).toBeGreaterThan(1024 * 1024);
    expect(parsed("a.ts", valid).program.body).toHaveLength(75_000);
    for (const garbage of [
      ")".repeat(1024 * 1024),
      "@;".repeat(512 * 1024),
      `/*${"x".repeat(1024 * 1024)}`,
    ]) {
      const { source, diagnostics } = parse("a.ts", garbage);
      expect(source).toBeUndefined();
      expect(diagnostics).toHaveLength(1);
    }
  }, 30_000);

  it("reads a byte order mark and a lone surrogate without error, and counts the units", () => {
    expect(parsed("a.ts", `${BOM}const a = 1;`).program.body).toHaveLength(1);
    expect(parsed("a.ts", `const s = "${LONE_SURROGATE}"; const b = 1;`).program.body).toHaveLength(
      2,
    );
  });

  it("skips a file nested 500 levels deep or less, no further than that", () => {
    const nested = (depth: number) => `${"(".repeat(depth)}1${")".repeat(depth)};`;
    expect(parsed("a.js", nested(500)).program.body).toHaveLength(1);
    const { source, diagnostics } = parse("a.js", nested(501));
    expect(source).toBeUndefined();
    expect(diagnostics).toEqual([
      {
        level: "warning",
        message:
          "This file nests code more than 500 levels deep, so it was skipped (the parser can crash on input like that) and findings in it are missing.",
        file: "a.js",
      },
    ]);
  });

  it("survives brackets nested deep enough to crash the parser process, of every kind", () => {
    // Each of these is a few hundred KB, far under the 1 MiB file cap. Without the guard the
    // parser overflows its stack and the whole process dies, which no try/catch can stop. The
    // guard counts brackets, so it doesn't stop an attacker who hides closers in strings.
    for (const [open, close] of [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
      ["`${", "}`"],
      ["a=(", ")"],
      ["x={a:", "}"],
    ] as const) {
      const content = `${open.repeat(100_000)}1${close.repeat(100_000)}`;
      const { source, diagnostics } = parse("a.js", content);
      expect(source).toBeUndefined();
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]?.message).toMatch(/^This file nests code more than 500 levels deep/);
    }
  });

  it("counts only brackets still open: closers first don't make room for more", () => {
    // 10,000 closers don't bring the count below zero, so 501 open brackets still exceed the limit.
    const deep = `${")".repeat(10_000)}${"(".repeat(501)}1${")".repeat(501)}`;
    expect(parse("a.js", deep).diagnostics[0]?.message).toMatch(/^This file nests code more than/);
    // And closed pairs before them don't count either.
    const closed = `${"(1);".repeat(10_000)}${"(".repeat(500)}1${")".repeat(500)};`;
    expect(parse("a.js", closed).source).toBeDefined();
  });
});

describe("positionAt", () => {
  it("gives 1-based lines and columns", () => {
    const source = parsed("a.ts", "const a = 1;\n\n  const bb = a;\n");
    expect(positionOf(source, "a")).toEqual({ line: 1, column: 7 });
    expect(positionOf(source, "bb")).toEqual({ line: 3, column: 9 });
  });

  it("agrees across LF, CRLF and CR line endings", () => {
    const text = "const a = 1;\nconst bb = 2;\nconst ccc = 3;";
    for (const eol of ["\n", "\r\n", "\r"]) {
      const source = parsed("a.ts", text.replaceAll("\n", eol));
      expect(positionOf(source, "bb")).toEqual({ line: 2, column: 7 });
      expect(positionOf(source, "ccc")).toEqual({ line: 3, column: 7 });
    }
  });

  it("ends a line at LF, CRLF or CR only: other separators stay inside the line", () => {
    const before = `const a = "${LINE_SEPARATOR}"; const `;
    const source = parsed("a.ts", `${before}bb = 1;`);
    expect(positionOf(source, "bb")).toEqual({ line: 1, column: before.length + 1 });
  });

  it("counts an astral character as two columns, as editors and JavaScript indexes do", () => {
    expect(ASTRAL).toHaveLength(2);
    const first = `const s = "${ASTRAL}${ASTRAL}"; const `;
    const second = `const cc = "${ASTRAL}"; `;
    const source = parsed("a.ts", `${first}bb = 1;\n${second}dd;`);
    expect(positionOf(source, "bb")).toEqual({ line: 1, column: first.length + 1 });
    expect(positionOf(source, "dd")).toEqual({ line: 2, column: second.length + 1 });
  });

  it("counts a lone surrogate as one column", () => {
    const before = `const s = "${LONE_SURROGATE}"; const `;
    const source = parsed("a.ts", `${before}bb = 1;`);
    expect(positionOf(source, "bb")).toEqual({ line: 1, column: before.length + 1 });
  });

  it("leaves a byte order mark out of the first line's columns, as editors do", () => {
    const source = parsed("a.ts", `${BOM}const a = 1;\nconst bb = 2;`);
    expect(positionOf(source, "a")).toEqual({ line: 1, column: 7 });
    expect(positionOf(source, "bb")).toEqual({ line: 2, column: 7 });
    expect(source.positionAt(0)).toEqual({ line: 1, column: 1 });
  });

  it("answers for the end of the file, and for nothing outside it", () => {
    const content = "a;\nb;";
    const source = parsed("a.ts", content);
    expect(source.positionAt(content.length)).toEqual({ line: 2, column: 3 });
    for (const bad of [-1, content.length + 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(source.positionAt(bad)).toBeUndefined();
    }
  });

  it("works on a file of 1 MiB", () => {
    const source = parsed("a.ts", `${"const a1 = 1;\n".repeat(75_000)}const last = 1;`);
    expect(positionOf(source, "last")).toEqual({ line: 75_001, column: 7 });
  }, 30_000);
});

describe("visitSource", () => {
  it("visits the nodes of the file in source order", () => {
    const source = parsed("a.ts", "const a: number = b + c;\nfunction d(e: string) { return e; }");
    expect(identifiers(source)).toEqual(["a", "b", "c", "d", "e", "e"]);
  });

  it("finds JSX element names", () => {
    const source = parsed("a.jsx", "const x = <Foo bar={baz} />;");
    const names: string[] = [];
    expect(
      visitSource(source, {
        JSXIdentifier(node) {
          names.push(node.name);
        },
      }),
    ).toEqual([]);
    expect(names).toEqual(["Foo", "bar"]);
  });

  it("turns an AST too deep to walk into a diagnostic instead of throwing", () => {
    // No brackets, so the nesting guard doesn't apply and the parser copes; the walk can't.
    const source = parsed("deep.js", `x = a${".b".repeat(8000)};`);
    expect(visitSource(source, { Identifier: () => undefined })).toEqual([
      {
        level: "warning",
        message:
          "This file is nested too deeply to walk completely, so some of its code was not checked.",
        file: "deep.js",
      },
    ]);
  });

  it("calls a RangeError that isn't a stack overflow a failure, not a deep tree", () => {
    const source = parsed("a.js", "a;");
    const [diagnostic] = visitSource(source, {
      Identifier() {
        throw new RangeError("Invalid array length");
      },
    });
    expect(diagnostic?.level).toBe("error");
  });

  it("turns a RangeError whose message can't be read into a failure, not a throw", () => {
    const source = parsed("a.js", "a;");
    const unreadable = new RangeError("Maximum call stack size exceeded");
    Object.defineProperty(unreadable, "message", {
      get() {
        throw new Error("no message for you");
      },
    });
    expect(
      visitSource(source, {
        Identifier() {
          throw unreadable;
        },
      }),
    ).toEqual([
      {
        level: "error",
        message: "Checking this file failed, so some of its code was not checked.",
        file: "a.js",
      },
    ]);
  });

  it("turns a failing visitor into a diagnostic, without its message", () => {
    const source = parsed("a.js", "a; b;");
    const diagnostics = visitSource(source, {
      Identifier() {
        throw new Error(`secret ${BIDI_OVERRIDE}`);
      },
    });
    expect(diagnostics).toEqual([
      {
        level: "error",
        message: "Checking this file failed, so some of its code was not checked.",
        file: "a.js",
      },
    ]);
  });
});

describe("a repository's source files", () => {
  const fixture = fileURLToPath(new URL("../../../fixtures/repos/sources/", import.meta.url));
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function tempRepo(files: Array<[path: string, content: string]>): string {
    const root = mkdtempSync(join(tmpdir(), "neukee-ast-"));
    roots.push(root);
    for (const [path, content] of files) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    return root;
  }

  /** What a scan will do with every file discovery hands over: which parse, which are reported. */
  function parseRepo(root: string): { parsed: string[]; diagnostics: Diagnostic[] } {
    const parsed: string[] = [];
    const diagnostics: Diagnostic[] = [];
    for (const event of discoverFiles(root)) {
      if (event.type !== "file") continue;
      const result = parseSource(event.file);
      if (result.source !== undefined) parsed.push(event.file.path);
      diagnostics.push(...result.diagnostics);
    }
    return { parsed, diagnostics };
  }

  it("reports a file with a syntax error, skips only it, and parses the rest", () => {
    // Fixture bytes: src/broken.ts has its error on line 3 at the `;` (column 23), and
    // crlf/broken.js, written with CRLF line endings, on line 3 at the `(` (column 10).
    expect(parseRepo(fixture)).toEqual({
      parsed: ["src/Page.tsx", "src/good.ts", "src/legacy.js", "types/globals.d.ts"],
      diagnostics: [
        {
          level: "warning",
          message:
            "Syntax error at line 3, column 10, plus 1 more, so this file was skipped and findings in it are missing.",
          file: "crlf/broken.js",
        },
        {
          level: "warning",
          message:
            "Syntax error at line 3, column 23, so this file was skipped and findings in it are missing.",
          file: "src/broken.ts",
        },
      ],
    });
  });

  it("gives the same result whatever order the files were made in", () => {
    const files: Array<[string, string]> = [
      ["b/broken.ts", "const = ;"],
      ["a/broken.js", "function ("],
      ["c/ok.ts", "export const ok = 1;"],
      ["d/also-broken.tsx", "<div"],
      ["e/notes.txt", "not code"],
    ];
    const forward = parseRepo(tempRepo(files));
    expect(parseRepo(tempRepo([...files].reverse()))).toEqual(forward);
    expect(forward.parsed).toEqual(["c/ok.ts"]);
    expect(forward.diagnostics.map((d) => d.file)).toEqual([
      "a/broken.js",
      "b/broken.ts",
      "d/also-broken.tsx",
    ]);
  });
});
