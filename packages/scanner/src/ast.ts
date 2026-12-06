import type { Diagnostic } from "@neukee/core";
import {
  type ParserOptions,
  type Program,
  parseSync,
  Visitor,
  type VisitorObject,
} from "oxc-parser";

/**
 * Source files as ASTs (T-021, docs/SPEC-SCANNER.md §2.4). The output of the parser is checked here
 * before anything relies on it, and nothing in this file throws: a file that can't be parsed
 * becomes one diagnostic and is skipped.
 *
 * The parser is native code, and hostile input can end the process that runs it: deep nesting
 * overflows its stack, and many recoverable errors, worst on one long line, exhaust memory (`x=1_;`
 * repeated: 60 KB took 2 GB, 125 KB aborted node). Neither can be caught. So the scanner never calls
 * `parseSource` in its own process: `scan()` reaches it only through source-process.ts, which runs
 * it in a child process that can be killed (T-021b, ADR-027).
 */

export interface SourceFile {
  path: string;
  content: string;
}

export interface Position {
  /** 1-based. */
  line: number;
  /** 1-based, in UTF-16 code units (ADR-011). */
  column: number;
}

export interface ParsedSource {
  path: string;
  /**
   * Node offsets (`start`, `end`) are UTF-16 indexes into the file's content. Names, literals and
   * JSX text in the tree are the file's own content: a detector must not copy them into a message.
   */
  program: Program;
  /** Where an offset of the file is; undefined for a number that isn't one. */
  positionAt(offset: number): Position | undefined;
}

export interface SourceParse {
  /** Undefined for a file type that isn't parsed, and for a file that failed. */
  source: ParsedSource | undefined;
  diagnostics: Diagnostic[];
}

/**
 * A guard against accidents, not against an attacker. The parser overflows its native stack on
 * deeply nested input, which ends the whole process. On an 8 MiB stack that takes about 4,000
 * levels of `${`, 3,000 of function and arrow bodies, and 8,000 of `(`. Real code stays far
 * below: the deepest of 8,471 files in a pnpm store, a bundle, had 250. The count includes
 * brackets inside strings, comments and regular expressions, so a closer hidden there cancels a
 * real opener, and other kinds of nesting (JSX tags, `a?b:`, `!!!`) aren't counted at all. On a
 * smaller stack the parser fails at fewer levels.
 */
const MAX_NESTING = 500;

// Parser options by file name. Giving `lang` turns off the parser's own guess from the name, so
// each row says what it needs:
// - .js, .jsx, .mjs and .cjs are parsed as JSX, since React and Next.js projects put JSX in them;
// - declaration files are "dts", where `export const a: number;` is valid and in a .ts file isn't;
// - .mjs and .mts are modules and .cjs and .cts are CommonJS, as Node loads them whatever they
//   contain. Without `sourceType` the parser decides from the content, and a file with no import
//   or export becomes a script, which accepts code that no module does (`<!--`, `var await`);
// - .js, .jsx, .ts and .tsx are left to the parser, since they hold either, depending on the project.
// The `.d.*` rows come first so that they win over `.ts`, `.mts` and `.cts`.
const JSX: ParserOptions = { lang: "jsx" };
const MODULE: ParserOptions = { sourceType: "module" };
const COMMONJS: ParserOptions = { sourceType: "commonjs" };
const LANGUAGES: ReadonlyArray<readonly [suffix: string, options: ParserOptions]> = [
  [".d.ts", { lang: "dts" }],
  [".d.mts", { lang: "dts" }],
  [".d.cts", { lang: "dts" }],
  [".ts", { lang: "ts" }],
  [".tsx", { lang: "tsx" }],
  [".mts", { lang: "ts", ...MODULE }],
  [".cts", { lang: "ts", ...COMMONJS }],
  [".js", JSX],
  [".jsx", JSX],
  [".mjs", { ...JSX, ...MODULE }],
  [".cjs", { ...JSX, ...COMMONJS }],
];

/**
 * Parses a file's content, which discovery has already read and capped. Any extension that isn't
 * a source file is skipped without a diagnostic. The message says where the first error is, and
 * never quotes the parser's own text: it can carry the file's content.
 */
export function parseSource(file: SourceFile): SourceParse {
  const options = languageOf(file.path);
  if (options === undefined) return { source: undefined, diagnostics: [] };
  return parseWith(file, options);
}

/** Whether `parseSource` reads a file of this name, which it decides by the extension. */
export function isSourceFile(path: string): boolean {
  return languageOf(path) !== undefined;
}

function languageOf(path: string): ParserOptions | undefined {
  const lower = path.toLowerCase();
  return LANGUAGES.find(([suffix]) => lower.endsWith(suffix))?.[1];
}

function parseWith(file: SourceFile, options: ParserOptions): SourceParse {
  const skipped = (level: Diagnostic["level"], message: string): SourceParse => ({
    source: undefined,
    diagnostics: [{ level, message, file: file.path }],
  });
  const failed = () =>
    skipped(
      "error",
      "The parser failed on this file, so it was skipped and findings in it are missing.",
    );
  if (nestsTooDeep(file.content)) {
    return skipped(
      "warning",
      `This file nests code more than ${MAX_NESTING} levels deep, so it was skipped (the parser can crash on input like that) and findings in it are missing.`,
    );
  }

  const positionAt = positionFinder(file.content);
  try {
    const result = parseSync(file.path, file.content, options);
    const errors: unknown = result.errors;
    if (!Array.isArray(errors)) return failed();
    if (errors.length > 0) {
      const first: unknown = errors[0];
      if (!isRecord(first)) return failed();
      const label: unknown = Array.isArray(first.labels) ? first.labels[0] : undefined;
      const start = isRecord(label) && typeof label.start === "number" ? label.start : undefined;
      const at = start === undefined ? undefined : positionAt(start);
      const where = at === undefined ? "" : ` at line ${at.line}, column ${at.column}`;
      const more = errors.length > 1 ? `, plus ${errors.length - 1} more` : "";
      return skipped(
        "warning",
        `Syntax error${where}${more}, so this file was skipped and findings in it are missing.`,
      );
    }
    const program: unknown = result.program;
    if (!isProgram(program)) return failed();
    return { source: { path: file.path, program, positionAt }, diagnostics: [] };
  } catch {
    return failed();
  }
}

/**
 * Walks the AST with an oxc visitor object (`{ Identifier(node) {...}, "Identifier:exit"(node)
 * {...} }`). A tree too deep for the walk, or a visitor that throws, becomes a diagnostic: what
 * the visitor saw before it stopped stays valid, and the rest of the file wasn't checked.
 */
export function visitSource(source: ParsedSource, visitor: VisitorObject): Diagnostic[] {
  try {
    new Visitor(visitor).visit(source.program);
    return [];
  } catch (error) {
    // The JavaScript stack running out on a very deep tree: about 1,400 levels of nested objects,
    // and a few thousand operators in a row, which the bracket count doesn't see.
    const tooDeep = isStackOverflow(error);
    return [
      tooDeep
        ? {
            level: "warning",
            message:
              "This file is nested too deeply to walk completely, so some of its code was not checked.",
            file: source.path,
          }
        : {
            level: "error",
            message: "Checking this file failed, so some of its code was not checked.",
            file: source.path,
          },
    ];
  }
}

/** The error is the visitor's, so even reading its message can throw. */
function isStackOverflow(error: unknown): boolean {
  try {
    return error instanceof RangeError && /call stack/i.test(error.message);
  } catch {
    return false;
  }
}

export interface SyntaxCheck {
  ok: boolean;
  diagnostics: Diagnostic[];
}

/**
 * Parses one source file without running it (T-000): `ok` unless something is wrong with it. Any
 * name is parsed, unlike `parseSource`; one that isn't a source file gets the parser's own guess.
 */
export function checkSyntax(file: string, source: string): SyntaxCheck {
  const { diagnostics } = parseWith({ path: file, content: source }, languageOf(file) ?? {});
  return { ok: diagnostics.length === 0, diagnostics };
}

/** More unclosed `(`, `[` and `{` than MAX_NESTING at any point. Closers never go below zero. */
function nestsTooDeep(content: string): boolean {
  let depth = 0;
  for (let i = 0; i < content.length; i++) {
    const char = content.charAt(i);
    if (char === "(" || char === "[" || char === "{") {
      depth++;
      if (depth > MAX_NESTING) return true;
    } else if ((char === ")" || char === "]" || char === "}") && depth > 0) {
      depth--;
    }
  }
  return false;
}

/** Only what this module relies on is checked: that there is a program with a body. */
function isProgram(value: unknown): value is Program {
  return isRecord(value) && value.type === "Program" && Array.isArray(value.body);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * Lines end at LF, CRLF or a lone CR, as in editors; U+2028 and U+2029 don't end one. A byte
 * order mark is part of the text but not of the first line's columns. The line starts are found
 * on the first lookup, and each lookup after that is a binary search.
 */
function positionFinder(content: string): ParsedSource["positionAt"] {
  let starts: number[] | undefined;
  return (offset) => {
    if (!Number.isInteger(offset) || offset < 0 || offset > content.length) return undefined;
    starts ??= lineStarts(content);
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle] ?? 0) <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: Math.max(offset - (starts[low] ?? 0), 0) + 1 };
  };
}

function lineStarts(content: string): number[] {
  const starts = [content.charCodeAt(0) === 0xfeff ? 1 : 0];
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    if (code === 13 && content.charCodeAt(i + 1) === 10) i++; // CRLF ends one line, not two
    if (code === 10 || code === 13) starts.push(i + 1);
  }
  return starts;
}
