import { describe, expect, it, vi } from "vitest";

// The parser is native code reading hostile text. These tests replace it with one that fails or
// returns output of the wrong shape, to check that nothing it says is trusted.
const { parseSync } = vi.hoisted(() => ({ parseSync: vi.fn() }));
vi.mock("oxc-parser", async (importOriginal) => ({
  ...(await importOriginal<typeof import("oxc-parser")>()),
  parseSync,
}));

import { parseSource } from "./ast.js";

const BIDI_OVERRIDE = String.fromCharCode(0x202e);
const FAILED = {
  source: undefined,
  diagnostics: [
    {
      level: "error",
      message: "The parser failed on this file, so it was skipped and findings in it are missing.",
      file: "a.ts",
    },
  ],
};
const program = { type: "Program", body: [], start: 0, end: 0 };

function parseWith(result: unknown) {
  parseSync.mockReturnValueOnce(result);
  return parseSource({ path: "a.ts", content: "a;\nb;" });
}

describe("parseSource when the parser misbehaves", () => {
  it("turns a throw into an error diagnostic that doesn't repeat the parser's message", () => {
    parseSync.mockImplementationOnce(() => {
      throw new Error(`secret ${BIDI_OVERRIDE} /Users/someone/code`);
    });
    expect(parseSource({ path: "a.ts", content: "a;" })).toEqual(FAILED);
  });

  it("turns a throw that isn't an Error into the same diagnostic", () => {
    parseSync.mockImplementationOnce(() => {
      throw "a string";
    });
    expect(parseSource({ path: "a.ts", content: "a;" })).toEqual(FAILED);
  });

  it("rejects a result whose program or errors have the wrong shape", () => {
    for (const bad of [
      undefined,
      null,
      42,
      {},
      { errors: [], program: 42 },
      { errors: [], program: null },
      { errors: [], program: { type: "Program" } },
      { errors: [], program: { type: "Other", body: [] } },
      { errors: "none", program },
      { errors: null, program },
      { errors: [null], program },
      { errors: [42], program },
      { errors: [{ message: 7, labels: [] }], program },
    ]) {
      expect(parseWith(bad)).toEqual(FAILED);
    }
  });

  it("rejects a result whose getters throw", () => {
    const result = {
      get errors(): unknown {
        throw new Error("boom");
      },
      program,
    };
    expect(parseWith(result)).toEqual(FAILED);
  });

  it("returns the program when there are no errors", () => {
    const { source, diagnostics } = parseWith({ errors: [], program });
    expect(diagnostics).toEqual([]);
    expect(source?.program).toBe(program);
  });

  it("gives no position when the error has no usable label", () => {
    const message =
      "Syntax error (Unexpected token), so this file was skipped and findings in it are missing.";
    for (const labels of [
      [],
      "none",
      null,
      [{ start: -1 }],
      [{ start: 1.5 }],
      [{ start: 6 }], // the file is 5 characters long
      [{ start: "1" }],
      [null],
    ]) {
      const { source, diagnostics } = parseWith({
        errors: [{ message: "Unexpected token", labels }],
        program,
      });
      expect(source).toBeUndefined();
      expect(diagnostics).toEqual([{ level: "warning", message, file: "a.ts" }]);
    }
  });

  it("reads the position of a label at the end of the file", () => {
    const { diagnostics } = parseWith({
      errors: [{ message: "Unexpected end", labels: [{ start: 5 }] }],
      program,
    });
    expect(diagnostics[0]?.message).toMatch(/^Syntax error at line 2, column 3 \(Unexpected end\)/);
  });

  it("keeps only printable ASCII of a message and cuts it short", () => {
    const { diagnostics } = parseWith({
      errors: [{ message: `bad ${BIDI_OVERRIDE}\n\t${"x".repeat(1000)}`, labels: [] }],
      program,
    });
    const message = diagnostics[0]?.message ?? "";
    expect(message).toMatch(/^Syntax error \(bad \?\?\?x+\.\.\.\), so this file was skipped/);
    expect(message.length).toBeLessThan(250);
  });
});
