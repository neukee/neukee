import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseSource, visitSource } from "./ast.js";

// Property tests (ADR-007). fast-check prints the seed of a failing run, so it can be replayed.

const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".d.ts", ".txt"];

describe("parseSource never throws", () => {
  it("on any text in any file type, and returns well-formed diagnostics", () => {
    fc.assert(
      fc.property(
        fc.string({ unit: "binary", maxLength: 2000 }),
        fc.constantFrom(...EXTENSIONS),
        (content, extension) => {
          const path = `src/file${extension}`;
          const { source, diagnostics } = parseSource({ path, content });
          // A file is parsed, or skipped with exactly one diagnostic; other file types just aren't read.
          if (extension === ".txt") {
            expect({ source, diagnostics }).toEqual({ source: undefined, diagnostics: [] });
          } else {
            expect(source === undefined).toBe(diagnostics.length === 1);
          }
          for (const diagnostic of diagnostics) {
            expect(diagnostic.file).toBe(path);
            expect(["error", "warning"]).toContain(diagnostic.level);
            expect(diagnostic.message).toMatch(/^[\x20-\x7e]{1,400}$/);
          }
          // Whatever parsed can be walked, and the walk never throws either.
          if (source !== undefined) {
            expect(visitSource(source, { Identifier: () => undefined })).toBeInstanceOf(Array);
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  it("on source-like text, with its brackets, operators and quotes", () => {
    const token = fc.constantFrom(
      "(",
      ")",
      "[",
      "]",
      "{",
      "}",
      "<",
      ">",
      "</",
      "/>",
      "`",
      "${",
      "'",
      '"',
      "/",
      "*",
      "=>",
      "?",
      ":",
      ";",
      ",",
      ".",
      "...",
      "!",
      "-",
      "+",
      "a",
      "b",
      "1",
      "if",
      "for",
      "const",
      "let",
      "class",
      "function",
      "async",
      "await",
      "import",
      "export",
      "return",
      "\n",
      "\r\n",
      " ",
      "//",
      "/*",
      "*/",
    );
    fc.assert(
      fc.property(
        fc.array(token, { maxLength: 300 }),
        fc.constantFrom(".ts", ".tsx", ".js"),
        (tokens, extension) => {
          const { source, diagnostics } = parseSource({
            path: `a${extension}`,
            content: tokens.join(" "),
          });
          expect(source === undefined).toBe(diagnostics.length > 0);
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe("positionAt", () => {
  // Line ends are LF, CRLF and CR; columns are UTF-16 code units; a byte order mark takes none.
  const piece = fc.constantFrom(
    "a",
    "bc",
    " ",
    "\t",
    "\n",
    "\r\n",
    "\r",
    String.fromCodePoint(0x1f600),
    String.fromCharCode(0xe9),
    String.fromCharCode(0x2028),
    String.fromCharCode(0xd800),
  );

  it("agrees with a reference that splits the text itself, wherever the marker is", () => {
    fc.assert(
      fc.property(
        fc.array(piece, { maxLength: 40 }),
        fc.array(piece, { maxLength: 40 }),
        fc.boolean(),
        (before, after, bom) => {
          // The text sits inside a block comment, so any of it is valid JavaScript.
          const head = `${bom ? String.fromCharCode(0xfeff) : ""}/*${before.join("")}`;
          const content = `${head}*/\nlet marker;\n/*${after.join("")}*/`;
          const { source, diagnostics } = parseSource({ path: "a.js", content });
          expect(diagnostics).toEqual([]);
          if (source === undefined) throw new Error("The file should have parsed.");

          const markerLine = content.slice(bom ? 1 : 0).split(/\r\n|\n|\r/);
          const expectedLine = markerLine.findIndex((line) => line.includes("let marker;")) + 1;
          // "let marker;" is on its own line after "*/\n", so its column is 5 ("marker" after "let ").
          let found: { line: number; column: number } | undefined;
          visitSource(source, {
            Identifier(node) {
              if (node.name === "marker") found = source.positionAt(node.start);
            },
          });
          expect(found).toEqual({ line: expectedLine, column: 5 });

          // And the end of the text: the last line's length in UTF-16 units, plus one.
          const lines = content.slice(bom ? 1 : 0).split(/\r\n|\n|\r/);
          const last = lines.at(-1) ?? "";
          expect(source.positionAt(content.length)).toEqual({
            line: lines.length,
            column: last.length + 1,
          });
        },
      ),
      { numRuns: 300 },
    );
  });
});
