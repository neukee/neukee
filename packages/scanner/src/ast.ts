import type { Diagnostic } from "@neukee/core";
import {
  type ParserOptions,
  type Program,
  parseSync,
  Visitor,
  type VisitorObject,
} from "oxc-parser";

/**
 * Source files as ASTs (T-021, docs/SPEC-SCANNER.md §2.4). Source files are hostile (ARCHITECTURE
 * §7), and the parser is native code: its output is checked here before anything relies on it, and
 * nothing in this file throws. A file that can't be parsed becomes one diagnostic and is skipped.
 */

export interface Position {
  /** 1-based. */
  line: number;
  /** 1-based, in UTF-16 code units (ADR-011). */
  column: number;
}

export interface ParsedSource {
  path: string;
  /** Node offsets (`start`, `end`) are UTF-16 indexes into the file's content. */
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
 * The parser overflows its native stack on deeply nested input, which ends the whole process;
 * no try/catch can stop that. A guess at where it happens: about 4,000 levels of `(` or `${` on a
 * default 8 MiB stack, so a file this deep is skipped first. Real code stays far below: the
 * deepest of 8,471 files in a pnpm store, a bundle, had 250. The guard counts brackets and nothing
 * else, so deep nesting of other kinds (JSX tags, `a?b:`, `!!!`) still reaches the parser.
 */
const MAX_NESTING = 500;
const MAX_REASON_CHARS = 100;

// Parser options by file name, longest suffix first. Giving `lang` turns off the parser's own guess
// from the name, so each row says what it needs:
// - .js, .mjs and .cjs are parsed as JSX, since React and Next.js projects put JSX in them;
// - declaration files are "dts", where `export const a: number;` is valid and in a .ts file isn't;
// - no source type for .cts, which TypeScript lets use ES module syntax.
const LANGUAGES: ReadonlyArray<readonly [suffix: string, options: ParserOptions]> = [
  [".d.ts", { lang: "dts" }],
  [".d.mts", { lang: "dts", sourceType: "module" }],
  [".d.cts", { lang: "dts" }],
  [".ts", { lang: "ts" }],
  [".tsx", { lang: "tsx" }],
  [".mts", { lang: "ts", sourceType: "module" }],
  [".cts", { lang: "ts" }],
  [".js", { lang: "jsx" }],
  [".jsx", { lang: "jsx" }],
  [".mjs", { lang: "jsx", sourceType: "module" }],
  [".cjs", { lang: "jsx", sourceType: "commonjs" }],
];

/**
 * Parses a file's content, which discovery has already read and capped. Any extension that isn't
 * a source file is skipped without a diagnostic.
 */
export function parseSource(file: { path: string; content: string }): SourceParse {
  const path = file.path.toLowerCase();
  const options = LANGUAGES.find(([suffix]) => path.endsWith(suffix))?.[1];
  if (options === undefined) return { source: undefined, diagnostics: [] };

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
    const program: unknown = result.program;
    if (!Array.isArray(errors)) return failed();
    if (errors.length > 0) {
      const first = readError(errors[0], file.content.length);
      if (first === undefined) return failed();
      const at = first.start === undefined ? undefined : positionAt(first.start);
      const where = at === undefined ? "" : ` at line ${at.line}, column ${at.column}`;
      const more = errors.length > 1 ? `, plus ${errors.length - 1} more` : "";
      return skipped(
        "warning",
        `Syntax error${where} (${first.reason})${more}, so this file was skipped and findings in it are missing.`,
      );
    }
    if (!isProgram(program)) return failed();
    return { source: { path: file.path, program, positionAt }, diagnostics: [] };
  } catch {
    // Not the error's message: it can quote the file.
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
    // A RangeError is the stack running out on a very deep tree: about 1,400 levels of nested
    // objects, and some thousands of operators in a row, which no bracket count can see.
    return error instanceof RangeError
      ? [
          {
            level: "warning",
            message:
              "This file is nested too deeply to walk completely, so some of its code was not checked.",
            file: source.path,
          },
        ]
      : [
          {
            level: "error",
            message: "Checking this file failed, so some of its code was not checked.",
            file: source.path,
          },
        ];
  }
}

export interface SyntaxCheck {
  ok: boolean;
  diagnostics: Diagnostic[];
}

/** Parses one source file without running it (T-000): `ok` unless something is wrong with it. */
export function checkSyntax(file: string, source: string): SyntaxCheck {
  const { diagnostics } = parseSource({ path: file, content: source });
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

/**
 * The first error's reason, safe to put in a report, and the offset of its first label when that
 * is an offset into the file. The reason can quote the file ("Invalid Character `...`"), so only
 * printable ASCII is kept, and it is cut short.
 */
function readError(
  error: unknown,
  length: number,
): { reason: string; start: number | undefined } | undefined {
  if (!isRecord(error) || typeof error.message !== "string") return undefined;
  const text =
    error.message.length > MAX_REASON_CHARS
      ? `${error.message.slice(0, MAX_REASON_CHARS)}...`
      : error.message;
  const label: unknown = Array.isArray(error.labels) ? error.labels[0] : undefined;
  const start = isRecord(label) ? label.start : undefined;
  return {
    reason: text.replace(/[^\x20-\x7e]/g, "?"),
    start:
      typeof start === "number" && Number.isInteger(start) && start >= 0 && start <= length
        ? start
        : undefined,
  };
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
