import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

/**
 * "Trojan Source" guard (T-015c). A bidirectional control or an invisible character in a source
 * file can make code read differently from what it does, or hide text from a reviewer. No tracked
 * text file may contain one, and none may be invalid UTF-8 (a lone surrogate included). Anything
 * a file really needs goes in EXCEPTIONS below, with the reason. Tests that need such characters
 * build them from code points (String.fromCodePoint): Biome and the file tools turn `\u` escapes
 * into literal characters, which this test would then flag.
 */

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** A deliberate occurrence: exactly `count` of `codePoint` in `path`, and why. */
const EXCEPTIONS: readonly { path: string; codePoint: number; count: number; reason: string }[] = [
  {
    path: "fixtures/gitignore/cases.json",
    codePoint: 0xfeff,
    count: 1,
    reason:
      "the byte-order-mark case: generate.mjs writes it literally, because JSON.stringify does not escape U+FEFF",
  },
];

// Every default-ignorable code point (soft hyphen, zero-width characters, variation selectors,
// tag characters, fillers), plus the bidirectional controls listed explicitly. Linear time.
const HIDDEN =
  /[\p{Default_Ignorable_Code_Point}\u{61C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
const BIDIRECTIONAL = /[\u{61C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/u;
const REPLACEMENT = 0xfffd;

interface Finding {
  line: number;
  /** 1-based, in UTF-16 code units (ADR-011). */
  column: number;
  codePoint: number;
  what: string;
}

function hex(codePoint: number): string {
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;
}

function findHiddenCharacters(bytes: Uint8Array): Finding[] {
  let text: string;
  let valid = true;
  try {
    // ignoreBOM keeps a leading U+FEFF in the text, so that one is seen and allowed explicitly.
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    valid = false;
    text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  }
  const findings: Finding[] = [];
  const lines = text.split("\n");
  for (const [index, line] of lines.entries()) {
    let previousReplacement = -2;
    for (const match of line.matchAll(HIDDEN)) {
      const codePoint = match[0].codePointAt(0) ?? 0;
      if (codePoint === 0xfeff && index === 0 && match.index === 0) continue; // a leading BOM
      findings.push({
        line: index + 1,
        column: match.index + 1,
        codePoint,
        what: BIDIRECTIONAL.test(match[0]) ? "bidirectional control" : "invisible character",
      });
    }
    if (valid) continue;
    for (let column = line.indexOf("�"); column !== -1; column = line.indexOf("�", column + 1)) {
      // One finding for a run of replacement characters: a lone surrogate decodes to three.
      if (column !== previousReplacement + 1) {
        findings.push({
          line: index + 1,
          column: column + 1,
          codePoint: REPLACEMENT,
          what: "invalid UTF-8 (a lone surrogate, or bytes that are not text)",
        });
      }
      previousReplacement = column;
    }
  }
  return findings;
}

/** One message per problem; empty when every file is clean. */
function check(root: string, paths: readonly string[]): string[] {
  const messages: string[] = [];
  const seen = new Map<string, number>(); // "path U+XXXX" -> occurrences
  for (const path of paths) {
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (stat === undefined || !stat.isFile()) continue; // deleted, a symlink or a submodule
    for (const finding of findHiddenCharacters(readFileSync(join(root, path)))) {
      const key = `${path} ${hex(finding.codePoint)}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
      const excepted = EXCEPTIONS.some((e) => e.path === path && e.codePoint === finding.codePoint);
      if (!excepted) {
        messages.push(
          `${path}:${finding.line}:${finding.column} ${hex(finding.codePoint)} ${finding.what}`,
        );
      }
    }
  }
  for (const e of EXCEPTIONS) {
    if (!paths.includes(e.path)) continue;
    const found = seen.get(`${e.path} ${hex(e.codePoint)}`) ?? 0;
    if (found !== e.count) {
      messages.push(
        `${e.path}: expected ${e.count} of ${hex(e.codePoint)} (${e.reason}), found ${found}; fix the file or update EXCEPTIONS in test/hidden-characters.test.ts`,
      );
    }
  }
  return messages;
}

describe("hidden characters", () => {
  it("no tracked text file has a bidirectional control, an invisible character or invalid UTF-8", () => {
    const listing = execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot, encoding: "utf8" });
    const tracked = listing.split("\0").filter((path) => path !== "");
    expect(tracked.length).toBeGreaterThan(50);
    expect(check(repoRoot, tracked)).toEqual([]);
  });

  describe("on a temporary file", () => {
    const folder = mkdtempSync(join(tmpdir(), "neukee-hidden-"));
    afterAll(() => rmSync(folder, { recursive: true, force: true }));
    let counter = 0;

    function write(content: string | Uint8Array): string {
      counter += 1;
      const name = `file-${counter}.ts`;
      writeFileSync(join(folder, name), content);
      return name;
    }

    const at = (...codePoints: number[]) => String.fromCodePoint(...codePoints);

    it.each([
      ["a right-to-left override", 0x202e, "bidirectional control"],
      ["a left-to-right embedding", 0x202a, "bidirectional control"],
      ["a left-to-right override", 0x202d, "bidirectional control"],
      ["a left-to-right isolate", 0x2066, "bidirectional control"],
      ["a pop directional isolate", 0x2069, "bidirectional control"],
      ["a left-to-right mark", 0x200e, "bidirectional control"],
      ["a right-to-left mark", 0x200f, "bidirectional control"],
      ["an Arabic letter mark", 0x61c, "bidirectional control"],
      ["a zero-width space", 0x200b, "invisible character"],
      ["a zero-width non-joiner", 0x200c, "invisible character"],
      ["a zero-width joiner", 0x200d, "invisible character"],
      ["a word joiner", 0x2060, "invisible character"],
      ["a byte order mark that is not first", 0xfeff, "invisible character"],
      ["a soft hyphen", 0xad, "invisible character"],
      ["a combining grapheme joiner", 0x34f, "invisible character"],
      ["a variation selector", 0xfe0f, "invisible character"],
      ["a Hangul filler", 0x3164, "invisible character"],
      ["a tag character", 0xe0041, "invisible character"],
    ])("flags %s, naming the file, line, column and code point", (_, codePoint, what) => {
      const path = write(`const a = 1;\nconst b = ${at(0x22)}x${at(codePoint)}y${at(0x22)};\n`);
      expect(check(folder, [path])).toEqual([
        `${path}:2:13 U+${codePoint.toString(16).toUpperCase().padStart(4, "0")} ${what}`,
      ]);
    });

    it("counts columns in UTF-16 code units and lines on LF only, so CRLF files agree", () => {
      const path = write(`a\r\nb ${at(0x1f600)}${at(0x200b)}\r\n`);
      expect(check(folder, [path])).toEqual([`${path}:2:5 U+200B invisible character`]);
    });

    it.each([
      ["a lone high surrogate", [0xed, 0xa0, 0x80]],
      ["a lone low surrogate", [0xed, 0xb0, 0x80]],
      ["a byte that is never UTF-8", [0xff]],
      ["a cut-off multi-byte sequence", [0xe2, 0x82]],
    ])("flags %s as invalid UTF-8, with its line", (_, bytes) => {
      const path = write(Uint8Array.from([0x61, 0x0a, 0x62, ...bytes, 0x63, 0x0a]));
      expect(check(folder, [path])).toEqual([
        `${path}:2:2 U+FFFD invalid UTF-8 (a lone surrogate, or bytes that are not text)`,
      ]);
    });

    it("accepts a leading byte order mark, CRLF, empty files and ordinary non-ASCII text", () => {
      const clean = [
        write(`${at(0xfeff)}const a = 1;\n`),
        write("a\r\nb\r\n"),
        write(""),
        write("café 日本語 — 😀 ✓\n"),
      ];
      expect(check(folder, clean)).toEqual([]);
    });

    it("skips a path that no longer exists, a folder and a symlink", () => {
      mkdirSync(join(folder, "sub"), { recursive: true });
      expect(check(folder, ["gone.ts", "sub"])).toEqual([]);
    });

    it("reports every occurrence, in file and line order", () => {
      const first = write(`${at(0x200b)}\n`);
      const second = write(`x${at(0x202e)}${at(0x2066)}\n`);
      expect(check(folder, [first, second])).toEqual([
        `${first}:1:1 U+200B invisible character`,
        `${second}:1:2 U+202E bidirectional control`,
        `${second}:1:3 U+2066 bidirectional control`,
      ]);
    });
  });

  it("holds each exception to an exact count, so it cannot hide more", () => {
    // The exception's file is the real fixture; copy it and add a second BOM to see it flagged.
    const source = readFileSync(join(repoRoot, "fixtures/gitignore/cases.json"), "utf8");
    const folder = mkdtempSync(join(tmpdir(), "neukee-hidden-"));
    try {
      mkdirSync(join(folder, "fixtures/gitignore"), { recursive: true });
      const path = "fixtures/gitignore/cases.json";
      writeFileSync(join(folder, path), source);
      expect(check(folder, [path])).toEqual([]);
      writeFileSync(join(folder, path), `${source}${String.fromCodePoint(0xfeff)}`);
      expect(check(folder, [path])).toEqual([
        expect.stringContaining(`${path}: expected 1 of U+FEFF`),
      ]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});
