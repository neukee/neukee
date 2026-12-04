import { execFileSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * "Trojan Source" guard (T-015c). A bidirectional control or an invisible character in a source
 * file can make code read differently from what it does, or hide text from a reviewer. No tracked
 * text file may contain one, none may be invalid UTF-8 (a lone surrogate included), and no tracked
 * file name may hold one or a control character. Anything a file really needs goes in EXCEPTIONS
 * below, with the reason. Tests that need such characters build them from code points
 * (String.fromCodePoint): Biome's fixer and some file tools can rewrite `\u` escapes into the
 * literal character, which this test would then flag.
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
// A file name may not hold those or any C0/C1 control (ESC, NUL, U+0085) either.
const HIDDEN_IN_NAME =
  /[\p{Default_Ignorable_Code_Point}\p{Cc}\u{61C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu;
const BIDIRECTIONAL = /[\u{61C}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/u;
const CONTROL = /\p{Cc}/u;
const REPLACEMENT_CHARACTER = String.fromCodePoint(0xfffd);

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

function kindOf(character: string): string {
  if (BIDIRECTIONAL.test(character)) return "bidirectional control";
  if (CONTROL.test(character)) return "control character";
  return "invisible character";
}

/** A file name for a message: hidden characters and controls shown as escapes, never raw. */
function display(path: string): string {
  return path.replace(
    HIDDEN_IN_NAME,
    (c) => `\\u{${(c.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}}`,
  );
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
  for (const [index, line] of text.split("\n").entries()) {
    for (const match of line.matchAll(HIDDEN)) {
      const codePoint = match[0].codePointAt(0) ?? 0;
      if (codePoint === 0xfeff && index === 0 && match.index === 0) continue; // a leading BOM
      findings.push({
        line: index + 1,
        column: match.index + 1,
        codePoint,
        what: kindOf(match[0]),
      });
    }
    if (valid) continue;
    let previous = -2;
    for (
      let column = line.indexOf(REPLACEMENT_CHARACTER);
      column !== -1;
      column = line.indexOf(REPLACEMENT_CHARACTER, column + 1)
    ) {
      // One finding for a run of replacement characters: a lone surrogate decodes to three.
      if (column !== previous + 1) {
        findings.push({
          line: index + 1,
          column: column + 1,
          codePoint: 0xfffd,
          what: "invalid UTF-8 (a lone surrogate, or bytes that are not text)",
        });
      }
      previous = column;
    }
  }
  return findings;
}

/**
 * The paths in `git ls-files -z` output. A name that is not valid UTF-8 cannot be opened by its
 * decoded form, so it is reported (fail closed) and not silently skipped.
 */
function parseListing(listing: Uint8Array): { paths: string[]; problems: string[] } {
  const paths: string[] = [];
  const problems: string[] = [];
  // ignoreBOM: a name that starts with U+FEFF must keep it, or it would decode to a path that
  // does not exist and the file would be skipped.
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let start = 0;
  for (let end = 0; end <= listing.length; end += 1) {
    if (end < listing.length && listing[end] !== 0) continue;
    if (end > start) {
      const name = listing.subarray(start, end);
      try {
        paths.push(decoder.decode(name));
      } catch {
        const shown = Array.from(name, (b) =>
          b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : `\\x${b.toString(16).padStart(2, "0")}`,
        ).join("");
        problems.push(
          `a tracked file name is not valid UTF-8, so the file was not checked: ${shown}`,
        );
      }
    }
    start = end + 1;
  }
  return { paths, problems };
}

/** Whether a folder on the way to `path` is a symlink, so reading it would leave `root`. */
function hasSymlinkFolder(root: string, path: string): boolean {
  const folders = path.split("/").slice(0, -1);
  return folders.some((_, index) => {
    const folder = folders.slice(0, index + 1).join("/");
    return lstatSync(join(root, folder), { throwIfNoEntry: false })?.isSymbolicLink() === true;
  });
}

/** One message per problem; empty when every file is clean. */
function check(root: string, paths: readonly string[]): string[] {
  const messages: string[] = [];
  const seen = new Map<string, number>(); // "path U+XXXX" -> occurrences
  for (const path of paths) {
    for (const match of path.matchAll(HIDDEN_IN_NAME)) {
      const codePoint = match[0].codePointAt(0) ?? 0;
      messages.push(`${display(path)}: the file name has ${hex(codePoint)} ${kindOf(match[0])}`);
    }
    if (hasSymlinkFolder(root, path)) continue; // a working-tree change: never read outside root
    const stat = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (stat === undefined || !stat.isFile()) continue; // deleted, a symlink or a submodule
    for (const finding of findHiddenCharacters(readFileSync(join(root, path)))) {
      const key = `${path} ${hex(finding.codePoint)}`;
      seen.set(key, (seen.get(key) ?? 0) + 1);
      const excepted = EXCEPTIONS.some((e) => e.path === path && e.codePoint === finding.codePoint);
      if (!excepted) {
        messages.push(
          `${display(path)}:${finding.line}:${finding.column} ${hex(finding.codePoint)} ${finding.what}`,
        );
      }
    }
  }
  for (const e of EXCEPTIONS) {
    if (!paths.includes(e.path)) continue; // a partial list, as in the tests below
    const found = seen.get(`${e.path} ${hex(e.codePoint)}`) ?? 0;
    if (found !== e.count) {
      messages.push(
        `${e.path}: expected ${e.count} of ${hex(e.codePoint)} (${e.reason}), found ${found}; fix the file or update EXCEPTIONS in test/hidden-characters.test.ts`,
      );
    }
  }
  return messages;
}

const at = (...codePoints: number[]) => String.fromCodePoint(...codePoints);

describe("hidden characters", () => {
  it("no tracked file has a hidden character in its name or text, or invalid UTF-8", () => {
    const { paths, problems } = parseListing(
      execFileSync("git", ["ls-files", "-z"], { cwd: repoRoot }),
    );
    expect(
      paths.length,
      "git ls-files returned too few files: run this test inside the git checkout",
    ).toBeGreaterThan(50);
    for (const e of EXCEPTIONS) {
      expect(paths, `EXCEPTIONS lists ${e.path}, which is not tracked: remove the entry`).toContain(
        e.path,
      );
    }
    expect([...problems, ...check(repoRoot, paths)]).toEqual([]);
  });

  describe("the git listing", () => {
    const bytes = (...parts: (string | number[])[]) =>
      Uint8Array.from(
        parts.flatMap((p) => (typeof p === "string" ? Array.from(Buffer.from(p)) : p)),
      );

    it("splits on NUL and keeps names with spaces, dashes and non-ASCII characters", () => {
      const listing = bytes("a b.ts", [0], "-x.ts", [0], "caf", [0xc3, 0xa9], ".ts", [0]);
      expect(parseListing(listing)).toEqual({
        paths: ["a b.ts", "-x.ts", `caf${at(0xe9)}.ts`],
        problems: [],
      });
    });

    it("reports a name that is not UTF-8 instead of skipping it, and still lists the others", () => {
      const listing = bytes("ok.ts", [0], "docs/x", [0xff], ".md", [0], "also-ok.ts", [0]);
      expect(parseListing(listing)).toEqual({
        paths: ["ok.ts", "also-ok.ts"],
        problems: [
          "a tracked file name is not valid UTF-8, so the file was not checked: docs/x\\xff.md",
        ],
      });
    });

    it("keeps a U+FEFF at the start of a name, so the name check sees it", () => {
      const listing = bytes(
        [0xef, 0xbb, 0xbf],
        "a.ts",
        [0],
        "dir/",
        [0xef, 0xbb, 0xbf],
        "b.ts",
        [0],
      );
      expect(parseListing(listing)).toEqual({
        paths: [`${at(0xfeff)}a.ts`, `dir/${at(0xfeff)}b.ts`],
        problems: [],
      });
      expect(check(repoRoot, [`${at(0xfeff)}a.ts`])).toEqual([
        "\\u{FEFF}a.ts: the file name has U+FEFF invisible character",
      ]);
    });

    it("accepts an empty listing", () => {
      expect(parseListing(new Uint8Array())).toEqual({ paths: [], problems: [] });
    });
  });

  describe("on temporary files", () => {
    let folder = "";
    let outside = "";
    let counter = 0;

    beforeAll(() => {
      folder = mkdtempSync(join(tmpdir(), "neukee-hidden-"));
      outside = mkdtempSync(join(tmpdir(), "neukee-hidden-outside-"));
    });
    afterAll(() => {
      rmSync(folder, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    });

    function write(content: string | Uint8Array): string {
      counter += 1;
      const name = `file-${counter}.ts`;
      writeFileSync(join(folder, name), content);
      return name;
    }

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
      expect(check(folder, [path])).toEqual([`${path}:2:13 ${hex(codePoint)} ${what}`]);
    });

    it.each([
      ["a byte order mark that is not first on line 1", `x${at(0xfeff)}\n`, "1:2"],
      ["two byte order marks at the start", `${at(0xfeff, 0xfeff)}a\n`, "1:2"],
      ["a byte order mark at the start of line 2", `a\n${at(0xfeff)}b\n`, "2:1"],
    ])("flags %s", (_, content, position) => {
      const path = write(content);
      expect(check(folder, [path])).toEqual([`${path}:${position} U+FEFF invisible character`]);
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

    it("still finds hidden characters in the valid part of a file with invalid bytes", () => {
      const path = write(Uint8Array.from([0xff, 0x0a, ...Buffer.from(`a${at(0x200b)}\n`)]));
      expect(check(folder, [path])).toEqual([
        `${path}:1:1 U+FFFD invalid UTF-8 (a lone surrogate, or bytes that are not text)`,
        `${path}:2:2 U+200B invisible character`,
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

    it("flags a hidden character or a control in a file name, shown as an escape", () => {
      expect(
        check(folder, [`invoice${at(0x202e)}txt.exe`, `a${at(0x1b)}b.ts`, `x${at(0x200b)}.ts`]),
      ).toEqual([
        "invoice\\u{202E}txt.exe: the file name has U+202E bidirectional control",
        "a\\u{001B}b.ts: the file name has U+001B control character",
        "x\\u{200B}.ts: the file name has U+200B invisible character",
      ]);
    });

    it("skips a path that no longer exists and a folder", () => {
      mkdirSync(join(folder, "sub"), { recursive: true });
      expect(check(folder, ["gone.ts", "sub"])).toEqual([]);
    });

    it("does not follow a symlink out of the checked folder", () => {
      writeFileSync(join(outside, "target.ts"), `x${at(0x200b)}\n`);
      try {
        symlinkSync(join(outside, "target.ts"), join(folder, "link.ts"), "file");
      } catch (error) {
        // Not a skip: a skipped run would check nothing. On Windows a file symlink needs
        // Developer Mode or an elevated shell (the CI runners have it).
        throw new Error(
          "This test needs permission to create a symlink (on Windows: Developer Mode or an administrator shell).",
          { cause: error },
        );
      }
      expect(lstatSync(join(folder, "link.ts")).isSymbolicLink()).toBe(true);
      expect(check(folder, ["link.ts"])).toEqual([]);
    });

    it("does not read through a folder that is a symlink, at any depth", () => {
      mkdirSync(join(outside, "dir", "deeper"), { recursive: true });
      writeFileSync(join(outside, "dir", "inside.ts"), `x${at(0x200b)}\n`);
      writeFileSync(join(outside, "dir", "deeper", "inside.ts"), `x${at(0x200b)}\n`);
      mkdirSync(join(folder, "real"), { recursive: true });
      // A junction needs no privilege on Windows, and lstat still reports it as a symlink.
      symlinkSync(join(outside, "dir"), join(folder, "linked-folder"), "junction");
      symlinkSync(join(outside, "dir"), join(folder, "real", "linked-folder"), "junction");
      expect(lstatSync(join(folder, "linked-folder")).isSymbolicLink()).toBe(true);
      // The link as the first folder, as the second, and a real folder below either.
      expect(
        check(folder, [
          "linked-folder/inside.ts",
          "linked-folder/deeper/inside.ts",
          "real/linked-folder/inside.ts",
          "real/linked-folder/deeper/inside.ts",
        ]),
      ).toEqual([]);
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

    describe.each(EXCEPTIONS)("the exception for $path", (exception) => {
      const character = at(exception.codePoint);
      const other = exception.codePoint === 0x200b ? 0x200c : 0x200b;

      function copy(transform: (source: string) => string): string {
        const source = readFileSync(join(repoRoot, exception.path), "utf8");
        mkdirSync(join(folder, dirname(exception.path)), { recursive: true });
        writeFileSync(join(folder, exception.path), transform(source));
        return exception.path;
      }

      it("passes on the real file", () => {
        expect(check(folder, [copy((s) => s)])).toEqual([]);
      });

      it("fails when the file no longer has the character, so a stale entry is removed", () => {
        const path = copy((s) => s.split(character).join(""));
        expect(check(folder, [path])).toEqual([
          expect.stringContaining(`expected ${exception.count} of ${hex(exception.codePoint)}`),
        ]);
        expect(check(folder, [path])[0]).toContain("found 0");
      });

      it("fails when the file has one more of the character", () => {
        const path = copy((s) => `${s}${character}`);
        expect(check(folder, [path])[0]).toContain(`found ${exception.count + 1}`);
      });

      it("does not hide a different code point in the same file", () => {
        const path = copy((s) => `${s}${at(other)}`);
        expect(check(folder, [path])).toEqual([
          expect.stringContaining(`${hex(other)} invisible character`),
        ]);
      });
    });
  });
});
