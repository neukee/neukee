import type { Diagnostic } from "@neukee/core";
import { valid } from "semver";
import { compare, isPackageName, type LockedPackage, type LockfileRead } from "./lockfile.js";

/**
 * pnpm-lock.yaml (T-016, docs/SPEC-SCANNER.md §2.2), lockfile versions 6 and 9. The format is
 * pnpm's, specified at https://github.com/pnpm/spec/tree/master/lockfile: a `packages` map from
 * `name@version` (version 9) or `/name@version(peers)` (version 6) to descriptors, and the
 * dependencies each project declares, in `importers` (and, for a version 6 root project, at the
 * top).
 *
 * This is a reader for the lines pnpm writes, not a YAML parser: block mappings, with plain or
 * quoted keys (and `? key` / `: value` pairs for keys over 1024 characters) and one-line values,
 * comments, and `- ` items. A YAML parser builds a node for every
 * token, which cost up to a kilobyte each, and eight million tokens in 16 MiB ran node out of
 * memory (ADR-029). Here every line is read once, with no tree, and a line that isn't in that form
 * refuses the file. What it keeps is one record for each `packages` entry (also the ones it counts
 * as unread) and for each dependency a project declares, then the distinct packages are sorted:
 * memory and the sort follow the number of entries, on top of the linear scan. Never throws:
 * anything unreadable becomes a diagnostic that doesn't echo the file's content, because scanned
 * files are hostile (ARCHITECTURE §7).
 */

/** Characters, not bytes; discovery caps bytes before the text gets here. */
const MAX_CHARS = 16 * 1024 * 1024;
/** pnpm writes at most 5 levels of keys (a package's `peerDependenciesMeta` is the deepest). */
const MAX_DEPTH = 16;
const DECLARATIONS = ["dependencies", "devDependencies", "optionalDependencies"];
const NOT_A_KEY = "[]{}&*!|>%@`,";
// semver's valid() throws and catches on every string that isn't a version, 2.5 µs each, and a
// hostile file of three million of them took 16 s. This is semver.org's own pattern (linear, and
// capped at semver's 256 characters); valid() is left to refuse numbers too large to count.
const IDENTIFIER = String.raw`(?:0|[1-9]\d*|\d*[A-Za-z-][\dA-Za-z-]*)`;
const SEMVER = new RegExp(
  String.raw`^v?(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-${IDENTIFIER}(?:\.${IDENTIFIER})*)?(?:\+[\dA-Za-z-]+(?:\.[\dA-Za-z-]+)*)?$`,
);
// What a person can do about a lockfile the scanner refuses. Every refusal is one warning that
// names the lockfile (its `file`), the reason and one of these.
const REWRITE =
  " Regenerate it with pnpm install (pnpm 8 or later) and scan again, or check its packages by hand.";
const BY_HAND = " Check its packages by hand.";

/** What follows a key's colon on its line. */
type Inline =
  | { kind: "none" }
  | { kind: "empty-map" }
  | { kind: "scalar"; text: string; quoted: boolean }
  | { kind: "other" } // a flow collection or a block scalar
  | { kind: "invalid" }; // a quote that never closes, text after one, an anchor, an alias or a tag

interface Entry {
  key: string;
  readable: boolean;
  line: number;
  requiresBuild: boolean;
}

/** Reads the packages a pnpm-lock.yaml installs. */
export function readPnpmLockfile(file: { path: string; content: string }): LockfileRead {
  const fail = (reason: string, hint = REWRITE): LockfileRead => ({
    packages: [],
    diagnostics: [
      {
        level: "warning",
        message: `This lockfile ${reason}, so its packages weren't read.${hint}`,
        file: file.path,
      },
    ],
  });
  if (file.content.length > MAX_CHARS) return fail("is larger than 16 MiB", BY_HAND);
  // A byte order mark adds no line, so positions below don't need to know of it.
  const text = file.content.charCodeAt(0) === 0xfeff ? file.content.slice(1) : file.content;

  const keys: string[] = []; // the keys above the current line
  const indents: number[] = []; // and where each one is written
  const entries: Entry[] = [];
  const declared: { alias: string; version: string; root: boolean }[] = [];
  let versionText: string | undefined;
  let packagesSeen = false;
  let packagesUnreadable = false;
  let oneLineAt = 0; // the first line that writes one inline: refused after the version check, so pnpm 7 gets its advice
  let noVersionAt = 0; // the first dependency that closes with no `version`, likewise
  let rootBlockAt = 0; // the first top-level dependency block, which version 9 doesn't have
  let waiting = 0; // the line of a dependency whose `version` hasn't been seen yet, and its depth
  let waitingDepth = 0;
  let current: Entry | undefined; // the `packages` entry whose lines are being read
  // Lines from this indentation on belong to the value of the previous key (a block scalar, a
  // folded string, the fields of a `- ` item), not to the structure.
  let valueFrom = Number.POSITIVE_INFINITY;
  let expectColon: number | undefined; // the indentation of a `? key` line that awaits its `: value`
  let closedMap: number | undefined; // the indentation of a line that ended in `{}`: nothing may nest under it
  let skipping = false; // inside the environment document pnpm 11 may write first

  let lineNumber = 0;
  // The reason names the line (the Diagnostic has no line field) and never echoes its content.
  const invalid = (what: string) => fail(`isn't in the form pnpm writes (${what})`);
  for (let start = 0; start <= text.length; ) {
    // A line ends at LF, CR LF or a lone CR, as in YAML; counting is the same for all three.
    let end = start;
    while (end < text.length && text.charCodeAt(end) !== 10 && text.charCodeAt(end) !== 13) end++;
    const line = text.slice(start, end);
    lineNumber++;
    start = end + (text.charCodeAt(end) === 13 && text.charCodeAt(end + 1) === 10 ? 2 : 1);

    // pnpm 11 may write an environment document, then `---`, then the lockfile itself.
    if (skipping) {
      skipping = line !== "---";
      continue;
    }
    if (lineNumber === 1 && line === "---") {
      skipping = true;
      continue;
    }

    let indent = 0;
    while (line.charCodeAt(indent) === 32) indent++;
    let s = line.slice(indent);
    if (s.charCodeAt(0) === 9 && s.trim() !== "")
      return invalid(`a tab indents line ${lineNumber}`);
    if (s.trim() === "" || s.charCodeAt(0) === 35) continue; // blank, or a comment
    // `{}` closes on its own line, so a deeper line can't belong to it. Skipping it as the map's
    // value would hide a package or a `requiresBuild` without a word.
    if (closedMap !== undefined && indent > closedMap) {
      return invalid(`line ${lineNumber} is indented under a value that \`{}\` already closed`);
    }
    closedMap = undefined;
    if (indent >= valueFrom) continue;
    valueFrom = Number.POSITIVE_INFINITY;
    if (expectColon !== undefined) {
      // The value of a `? key`: its first entry follows the colon, the rest are two columns in.
      if (indent !== expectColon || !(s === ":" || s.startsWith(": "))) {
        return invalid(`line ${lineNumber} should be the \`: value\` of the \`? key\` above it`);
      }
      expectColon = undefined;
      const after = s.slice(1);
      s = after.trimStart();
      const rest = inlineValue(s).kind;
      if (rest === "empty-map") closedMap = indent;
      if (rest === "none" || rest === "empty-map") continue; // nothing, a comment or `{}`
      // The first field's column sets its siblings'; the reader counts one space (pnpm writes one).
      if (after.length - s.length !== 1) {
        return invalid(
          `line ${lineNumber} has more than one space, or a tab, after the \`:\` that starts a mapping`,
        );
      }
      indent += 2;
    }
    if (s === "-" || s.startsWith("- ")) {
      // A list is refused where pnpm never writes one and a missed line would cost a finding: with
      // no key to own it, as the value of `packages` or of one of its entries, or anywhere under
      // `importers` or a version 6 root project's dependencies (its dependencies would be read as
      // transitive). One written to the left of the key it follows is refused too: its lines
      // would be skipped as the list's.
      const first = keys[0];
      if (
        first === undefined ||
        (first === "packages" && keys.length < 3) ||
        first === "importers" ||
        DECLARATIONS.includes(first) ||
        (indents[indents.length - 1] ?? 0) > indent
      )
        return invalid(
          `a list item on line ${lineNumber} where pnpm writes none, or to the left of its key`,
        );
      valueFrom = indent + 1;
      continue;
    }
    let parsed: { key: string; inline: Inline } | undefined;
    if (s.startsWith("? ")) {
      // pnpm writes a key of more than 1024 characters as `? key`, its value on the lines after.
      const long = inlineValue(s.slice(1));
      parsed = long.kind === "scalar" ? { key: long.text, inline: { kind: "none" } } : undefined;
      expectColon = indent;
    } else {
      parsed = readKeyLine(s);
    }
    // A value read as "no flag" because its quote never closed would hide an install script.
    if (parsed === undefined) return invalid(`line ${lineNumber} isn't \`key:\` or \`key: value\``);
    if (parsed.inline.kind === "invalid") {
      return invalid(
        `line ${lineNumber} has a quote that never closes, text after a quote, or an anchor, alias, tag or merge key`,
      );
    }

    while (indents.length > 0 && (indents[indents.length - 1] ?? 0) >= indent) {
      indents.pop();
      keys.pop();
    }
    if (keys.length === 0 && indent > 0)
      return invalid(`line ${lineNumber} is indented with no key above it`);
    if (keys.length >= MAX_DEPTH) return fail("is nested more deeply than a pnpm lockfile is");
    const { key, inline } = parsed;
    const depth = keys.length + 1;
    const top = keys[0];
    // pnpm's loader decodes the escapes of a double-quoted key, so `"requires\x42uild"` is a key it
    // reads and the scanner would not. pnpm writes a backslash key plain, and double-quotes only a
    // key with a tab or another character it can't print. A package entry's key is the exception:
    // it is read like any key, and one the scanner can't read is counted, with a warning.
    if (
      key.includes("\\") &&
      (s.startsWith("? ") ? s.slice(2).trimStart() : s).startsWith('"') &&
      !(depth === 2 && top === "packages")
    ) {
      return invalid(`line ${lineNumber} has a double-quoted key with a backslash`);
    }

    // A dependency block ends at the next line that isn't deeper than the dependency's own key.
    if (waiting > 0 && depth <= waitingDepth) {
      noVersionAt ||= waiting;
      waiting = 0;
    }
    if (depth === 1 && key === "lockfileVersion") {
      versionText = inline.kind === "scalar" ? inline.text : undefined;
    } else if (depth === 1 && key === "packages") {
      packagesSeen = true;
      packagesUnreadable = inline.kind !== "none" && inline.kind !== "empty-map";
    } else if (depth === 2 && top === "packages") {
      current = {
        key,
        readable: inline.kind === "none" || inline.kind === "empty-map",
        line: lineNumber,
        requiresBuild: false,
      };
      entries.push(current);
    } else if (depth === 3 && top === "packages") {
      // pnpm 6 flags a package with lifecycle scripts or a native build `requiresBuild: true`. The
      // version 9 specification has no such field, so it is read wherever it appears, and a version
      // 9 file's missing flag means nothing (`noInstallScriptFlag`, ADR-029).
      if (key === "requiresBuild" && current !== undefined && isTrue(inline)) {
        current.requiresBuild = true;
      }
    } else {
      // An importer's dependency: `importers > project > field > alias > version`, or, for the
      // root project of a version 6 file, `field > alias > version`.
      const at = top === "importers" ? 2 : 0;
      const field = keys[at];
      const alias = keys[at + 1];
      // pnpm writes `importers`, each project and each dependency field as a block (`{}` when
      // empty). One written inline would have its dependencies read as transitive.
      const written = inline.kind === "none" || inline.kind === "empty-map";
      if (depth === 1 && DECLARATIONS.includes(key)) rootBlockAt ||= lineNumber;
      if (
        !written &&
        ((depth === 1 && key === "importers") ||
          (top === "importers" && depth === 2) ||
          (depth === at + 1 && DECLARATIONS.includes(key)))
      ) {
        oneLineAt ||= lineNumber;
      }
      if (field !== undefined && DECLARATIONS.includes(field)) {
        // pnpm 6 and 9 write each dependency as a block; one on a line (pnpm 7 does) would be
        // read as transitive.
        if (depth === at + 2 && inline.kind !== "none") oneLineAt ||= lineNumber;
        if (depth === at + 2 && inline.kind === "none") {
          waiting = lineNumber; // pnpm writes a `version` for each; one without would read as transitive
          waitingDepth = depth;
        }
        if (depth === at + 3 && key === "version") {
          waiting = 0;
          // A version that isn't one scalar on its line (a block scalar, a flow value), or that has
          // a backslash (pnpm decodes an escape in a double-quoted one), can't be read: the
          // dependency would come out transitive.
          if (inline.kind !== "scalar" || inline.text.includes("\\")) oneLineAt ||= lineNumber;
          else if (alias !== undefined) {
            declared.push({ alias, version: inline.text, root: top !== "importers" });
          }
        }
      }
    }

    if (inline.kind === "none") {
      keys.push(key);
      indents.push(indent);
    } else if (inline.kind === "empty-map") {
      closedMap = indent;
    } else {
      valueFrom = indent + 1;
    }
  }

  if (skipping || expectColon !== undefined) {
    return invalid("the file ends inside the environment document or after a `? key`");
  }
  if (waiting > 0) noVersionAt ||= waiting;

  const version = majorVersion(versionText);
  if (version !== 6 && version !== 9) {
    return fail(
      "has a lockfileVersion the scanner doesn't read (it reads 6 and 9)",
      version !== undefined && version < 6
        ? " Run pnpm install with pnpm 8 or later to write a newer lockfile (pnpm 7 and older write lockfileVersion 5), or check its packages by hand."
        : BY_HAND,
    );
  }
  if (oneLineAt > 0) {
    return invalid(
      `line ${oneLineAt} writes a project or its dependencies on one line, or a version the scanner can't read`,
    );
  }
  if (noVersionAt > 0) return invalid(`line ${noVersionAt} declares a dependency with no version`);
  const signal: Pick<LockfileRead, "noInstallScriptFlag"> =
    version === 9 ? { noInstallScriptFlag: true } : {};
  if (packagesUnreadable) return fail("has a packages section that isn't a list of entries");

  // pnpm 9 writes no project at the top, and its loader ignores one: only importers declare.
  const used = version === 9 ? declared.filter((d) => !d.root) : declared;
  const direct = new Set<string>();
  for (const { alias, version: resolved } of used) {
    const install = importedInstall(alias, resolved);
    if (install !== undefined) direct.add(`${install.name}@${install.version}`);
  }
  // A project with no dependencies has no packages section; one with dependencies must.
  if (!packagesSeen && direct.size > 0)
    return fail("lists dependencies but has no packages section");

  let unread = 0;
  const found = new Map<string, LockedPackage>();
  for (const entry of entries) {
    const identity = readKey(entry.key, version);
    if (identity === undefined || !entry.readable) {
      unread++;
      continue;
    }
    const key = `${identity.name}@${identity.version}`;
    const earlier = found.get(key);
    if (earlier === undefined) {
      found.set(key, {
        ...identity,
        direct: direct.has(key),
        hasInstallScript: entry.requiresBuild,
        line: entry.line,
      });
    } else {
      earlier.hasInstallScript ||= entry.requiresBuild;
    }
  }

  const diagnostics: Diagnostic[] = [];
  if (used.length < declared.length) {
    diagnostics.push({
      level: "warning",
      message: `This lockfile has a top-level dependency block (line ${rootBlockAt}), which the version 9 format doesn't have, so the scanner ignored it and took direct dependencies from importers only.${REWRITE}`,
      file: file.path,
    });
  }
  if (unread > 0) {
    diagnostics.push({
      level: "warning",
      message: `${unread} ${unread === 1 ? "entry" : "entries"} in this lockfile's packages section use a name, version or form the scanner doesn't read (a git, tarball or file dependency, for one), so the scan may miss packages or direct dependencies.`,
      file: file.path,
    });
  }
  const sorted = [...found.values()].sort(
    (a, b) => compare(a.name, b.name) || compare(a.version, b.version),
  );
  return { packages: sorted, diagnostics, ...signal };
}

/** A line's key and what follows its colon; undefined if the line isn't `key:` or `key: value`. */
function readKeyLine(s: string): { key: string; inline: Inline } | undefined {
  const first = s.charAt(0);
  if (first === "'" || first === '"') {
    const quoted = readQuoted(s);
    if (quoted === undefined) return undefined;
    const after = s.slice(quoted.end);
    if (!after.startsWith(":") || (after.length > 1 && after.charAt(1) !== " ")) return undefined;
    return { key: quoted.value, inline: inlineValue(after.slice(1)) };
  }
  // Characters that start something other than a plain key: flow collections, anchors, aliases,
  // tags, block scalars, directives and reserved indicators.
  if (NOT_A_KEY.includes(first)) return undefined;
  for (let colon = s.indexOf(":", 1); colon !== -1; colon = s.indexOf(":", colon + 1)) {
    // A tab after the colon separates too, as in YAML; pnpm writes none.
    if (colon + 1 === s.length || s.charAt(colon + 1) === " " || s.charAt(colon + 1) === "\t") {
      const key = s.slice(0, colon).trimEnd();
      // pnpm's loader merges a plain `<<` key's value into the map, which would hide what it holds;
      // pnpm writes the key quoted. A merge key is refused like an alias.
      const inline: Inline = key === "<<" ? { kind: "invalid" } : inlineValue(s.slice(colon + 1));
      return { key, inline };
    }
  }
  return undefined;
}

function inlineValue(after: string): Inline {
  const s = after.trim();
  if (s === "" || s.startsWith("#")) return { kind: "none" };
  const first = s.charAt(0);
  if (first === "'" || first === '"') {
    const quoted = readQuoted(s);
    const rest = quoted === undefined ? "x" : s.slice(quoted.end).trim();
    if (quoted === undefined || !(rest === "" || rest.startsWith("#"))) return { kind: "invalid" };
    return { kind: "scalar", text: quoted.value, quoted: true };
  }
  // pnpm writes no anchors, aliases or tags, and a plain scalar can't start with one (a string
  // that does is quoted). Its own YAML loader would resolve them, so skipping the value as
  // "something else" would miss a version or an install script.
  if (first === "&" || first === "*" || first === "!") return { kind: "invalid" };
  const hash = s.search(/[ \t]#/);
  const body = (hash === -1 ? s : s.slice(0, hash)).trimEnd();
  if (body === "{}") return { kind: "empty-map" };
  if (NOT_A_KEY.includes(first)) return { kind: "other" };
  return { kind: "scalar", text: body, quoted: false };
}

/**
 * A quoted scalar at the start of `s`: its value and where it ends. Escapes in a double-quoted one
 * aren't decoded. A backslash is no part of a package name or version, and a key or importer
 * version that has one is refused where it matters (see the check on `key`).
 */
function readQuoted(s: string): { value: string; end: number } | undefined {
  if (s.charAt(0) === "'") {
    let value = "";
    for (let from = 1; ; ) {
      const close = s.indexOf("'", from);
      if (close === -1) return undefined;
      value += s.slice(from, close);
      if (s.charAt(close + 1) !== "'") return { value, end: close + 1 };
      value += "'";
      from = close + 2;
    }
  }
  for (let i = 1; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code === 92)
      i++; // skips an escaped quote
    else if (code === 34) return { value: s.slice(1, i), end: i + 1 };
  }
  return undefined;
}

/** The YAML boolean `true`, written plain (a quoted 'true' is a string). */
function isTrue(inline: Inline): boolean {
  return inline.kind === "scalar" && !inline.quoted && /^(?:true|True|TRUE)$/.test(inline.text);
}

/** The major number of a lockfileVersion: `'9.0'` (a string) or `6.0` (read as the number 6). */
function majorVersion(text: string | undefined): number | undefined {
  const match = text === undefined ? null : /^(\d+)\.\d+$/.exec(text);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

/** The name and version a `packages` key installs, without peer suffixes; undefined if not valid. */
function readKey(
  key: string,
  lockfileVersion: 6 | 9,
): { name: string; version: string } | undefined {
  // Version 6 keys start with "/" (a package from another registry doesn't, and isn't read).
  if (lockfileVersion === 6 && !key.startsWith("/")) return undefined;
  return nameAndVersion(lockfileVersion === 6 ? key.slice(1) : key);
}

/** `name@1.2.3(react@18)` or `@scope/name@1.2.3`: the part before any peer suffix, split at the last "@". */
function nameAndVersion(id: string): { name: string; version: string } | undefined {
  const peers = id.indexOf("(");
  const base = peers === -1 ? id : id.slice(0, peers);
  const at = base.lastIndexOf("@");
  if (at <= 0) return undefined;
  const name = base.slice(0, at);
  if (!isPackageName(name)) return undefined;
  const version = versionOf(base.slice(at + 1));
  return version === null ? undefined : { name, version };
}

function versionOf(text: string): string | null {
  return text.length <= 256 && SEMVER.test(text) ? valid(text) : null;
}

/**
 * What an importer's `version` points at: `4.0.8`, `4.0.8(react@18)`, or, when the dependency is
 * an alias of another package, `react@18.2.0` (version 9) or `/react@18.2.0` (version 6).
 */
function importedInstall(
  alias: string,
  resolved: string,
): { name: string; version: string } | undefined {
  const withoutSlash = resolved.startsWith("/") ? resolved.slice(1) : resolved;
  const peers = withoutSlash.indexOf("(");
  const base = peers === -1 ? withoutSlash : withoutSlash.slice(0, peers);
  if (base.lastIndexOf("@") > 0) return nameAndVersion(withoutSlash);
  const version = versionOf(base);
  return version === null ? undefined : { name: alias, version };
}
