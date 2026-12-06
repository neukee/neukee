import { type Diagnostic, isRepoPath } from "@neukee/core";
import { valid } from "semver";
import { compare, isPackageName, type LockedPackage, type LockfileRead } from "./lockfile.js";
import { objectMembers, skipSpace } from "./runtime-sources.js";

/**
 * package-lock.json (T-015, docs/SPEC-SCANNER.md §2.2). The format is npm's, documented at
 * https://docs.npmjs.com/cli/v11/configuring-npm/package-lock-json: lockfileVersion 2 and 3 keep
 * a `packages` map from install locations (`node_modules/next`, `packages/app`) to descriptors.
 * Never throws: anything unreadable becomes a diagnostic that doesn't echo the file's content,
 * because scanned files are hostile (ARCHITECTURE §7). T-019 and T-020 turn packages into
 * findings; lockfileVersion 1 has no `packages` map and no install-script flag, so it isn't read.
 */

type Entry = Record<string, unknown>;

/** Characters, not bytes; discovery caps bytes before the text gets here. Real lockfiles reach about 10 MiB. */
const MAX_CHARS = 16 * 1024 * 1024;
const MODULES = "node_modules/";
/**
 * JSON nesting deeper than this isn't a lockfile: a real one is a few levels deep (a nested
 * `dependencies` tree adds two per level), while 16 MiB of `[` makes JSON.parse peak near 1.3 GB.
 */
const MAX_NESTING = 100;
/**
 * A package folder deeper or longer than this isn't treated as a project. Resolving each declared
 * dependency walks up from its folder, so the cap keeps that work linear in the file size.
 */
const MAX_PROJECT_SEGMENTS = 8;
const MAX_PROJECT_CHARS = 256;
const DECLARATIONS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;

/** Reads the packages a package-lock.json installs. */
export function readNpmLockfile(file: { path: string; content: string }): LockfileRead {
  const fail = (reason: string, hint = ""): LockfileRead => ({
    packages: [],
    diagnostics: [
      {
        level: "warning",
        message: `This lockfile ${reason}, so its packages weren't read.${hint}`,
        file: file.path,
      },
    ],
  });
  if (file.content.length > MAX_CHARS) return fail("is larger than 16 MiB");
  // A byte order mark isn't JSON; it adds no line, so positions below don't need to know of it.
  const text = file.content.charCodeAt(0) === 0xfeff ? file.content.slice(1) : file.content;
  if (nestsDeeperThan(text, MAX_NESTING)) {
    return fail("is nested more deeply than a lockfile is (a merge conflict or a damaged file)");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return fail("isn't valid JSON (a merge conflict or a file cut short is the usual cause)");
  }
  if (!isRecord(parsed)) return fail("isn't a JSON object");
  if (parsed.lockfileVersion === 1) {
    return fail(
      "uses lockfileVersion 1 (npm 6 and older), which the scanner doesn't read",
      " Run npm install with npm 7 or later to write a newer lockfile.",
    );
  }
  if (parsed.lockfileVersion !== 2 && parsed.lockfileVersion !== 3) {
    return fail("has a lockfileVersion the scanner doesn't read (it reads 2 and 3)");
  }
  if (!isRecord(parsed.packages)) return fail("has no packages section");

  let unread = 0;
  const entries = new Map<string, Entry>();
  for (const [key, value] of Object.entries(parsed.packages)) {
    if (isRecord(value)) entries.set(key, value);
    else unread++;
  }
  const projects = projectFolders(entries);
  unread += projects.unread;
  const direct = directInstalls(entries, projects.folders);
  const lines = keyLines(text);

  const found = new Map<string, LockedPackage>();
  for (const [key, entry] of entries) {
    // The root and the repository's own folders have no `node_modules/` folder in their location,
    // and a link points at one of those folders: none of them is an install.
    const at = modulesAt(key);
    if (at === -1 || entry.link === true) continue;
    const install = readInstall(key, at, entry);
    const line = lines.get(key);
    if (install === undefined || line === undefined) {
      unread++;
      continue;
    }
    const identity = `${install.name}@${install.version}`;
    const hasInstallScript = entry.hasInstallScript === true;
    const earlier = found.get(identity);
    if (earlier === undefined) {
      found.set(identity, { ...install, direct: direct.has(key), hasInstallScript, line });
    } else {
      earlier.direct ||= direct.has(key);
      earlier.hasInstallScript ||= hasInstallScript;
      // A duplicate key keeps its first place in the map but its last line, so the map order isn't file order.
      earlier.line = Math.min(earlier.line, line);
    }
  }

  const diagnostics: Diagnostic[] = [];
  if (unread > 0) {
    diagnostics.push({
      level: "warning",
      message: `${unread} ${unread === 1 ? "entry" : "entries"} in this lockfile's packages section use a name, version or form the scanner doesn't read, so the scan may miss packages or direct dependencies. If the lockfile was edited by hand, regenerate it with npm install.`,
      file: file.path,
    });
  }
  const packages = [...found.values()].sort(
    (a, b) => compare(a.name, b.name) || compare(a.version, b.version),
  );
  return { packages, diagnostics };
}

/**
 * Whether brackets nest deeper than `limit`, in one linear pass that stops at the first excess.
 * Brackets inside strings don't count; an unterminated string just ends the scan, and JSON.parse
 * then reports the damage.
 */
function nestsDeeperThan(text: string, limit: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (inString) {
      if (code === 0x5c)
        i++; // a backslash escapes the next character
      else if (code === 0x22) inString = false;
    } else if (code === 0x22) {
      inString = true;
    } else if (code === 0x5b || code === 0x7b) {
      if (++depth > limit) return true;
    } else if ((code === 0x5d || code === 0x7d) && depth > 0) {
      depth--;
    }
  }
  return false;
}

/** Where the last `node_modules/` folder of a location starts, if it is a whole path segment; else -1. */
function modulesAt(location: string): number {
  const inside = location.lastIndexOf(`/${MODULES}`);
  if (inside !== -1) return inside + 1;
  return location.startsWith(MODULES) ? 0 : -1;
}

/** The name and version an entry installs, or undefined if either is missing or not valid. */
function readInstall(
  key: string,
  modulesStart: number,
  entry: Entry,
): { name: string; version: string } | undefined {
  const keyName = key.slice(modulesStart + MODULES.length);
  // An alias (`"next15": "npm:next@15"`) installs under one name and records the real one.
  const name = entry.name === undefined ? keyName : entry.name;
  const version = typeof entry.version === "string" ? valid(entry.version) : null;
  if (!isPackageName(keyName) || !isPackageName(name) || version === null) return undefined;
  return { name, version };
}

/**
 * The line of each key of the top-level `packages` object, found in the text itself. The last of
 * duplicate keys wins, as in JSON.parse. Lines count "\n" only, so CRLF files read the same.
 */
function keyLines(text: string): Map<string, number> {
  let packages: number | undefined;
  for (const member of objectMembers(text, skipSpace(text, 0))) {
    if (member.key === "packages") packages = member.value;
  }
  const lines = new Map<string, number>();
  if (packages === undefined) return lines; // unreachable once `packages` has been parsed
  let line = 1;
  // Each search resumes after the last line end it found, so even a one-line file costs one pass.
  let lineEnd = text.indexOf("\n");
  for (const member of objectMembers(text, packages)) {
    while (lineEnd !== -1 && lineEnd < member.keyOffset) {
      line++;
      lineEnd = text.indexOf("\n", lineEnd + 1);
    }
    lines.set(member.key, line);
  }
  return lines;
}

/**
 * The folders whose own package.json declares dependencies: the root, and every folder of the
 * repository that a link entry points to (npm workspaces and `file:` folders). A link to a folder
 * outside the repository isn't one: its dependencies are the repository's transitive ones.
 */
function projectFolders(entries: Map<string, Entry>): { folders: string[]; unread: number } {
  const folders = [""]; // the root, even if its entry is missing: a lookup then finds nothing
  const seen = new Set(folders);
  let unread = 0;
  for (const entry of entries.values()) {
    const target = entry.link === true ? entry.resolved : undefined;
    if (typeof target !== "string" || seen.has(target)) continue;
    seen.add(target);
    // `isRepoPath` refuses absolute and drive paths, backslashes and any `.` or `..` segment.
    const inRepo = isRepoPath(target) && modulesAt(target) === -1;
    if (!inRepo || !entries.has(target)) continue;
    if (target.length > MAX_PROJECT_CHARS || target.split("/").length > MAX_PROJECT_SEGMENTS) {
      unread++;
    } else {
      folders.push(target);
    }
  }
  return { folders, unread };
}

/** The keys of the installs that some project declares and Node would resolve to. */
function directInstalls(entries: Map<string, Entry>, folders: string[]): Set<string> {
  const direct = new Set<string>();
  for (const folder of folders) {
    for (const field of DECLARATIONS) {
      const declared = entries.get(folder)?.[field];
      if (!isRecord(declared)) continue;
      for (const name of Object.keys(declared)) {
        if (!isPackageName(name)) continue; // a name npm refuses can't be an install's name
        const key = nearestInstall(entries, folder, name);
        if (key !== undefined) direct.add(key);
      }
    }
  }
  return direct;
}

/** Where Node finds `name` from `folder`: its own node_modules, then each parent folder's. */
function nearestInstall(entries: Map<string, Entry>, folder: string, name: string) {
  for (let dir = folder; ; dir = dir.slice(0, Math.max(dir.lastIndexOf("/"), 0))) {
    const key = dir === "" ? `${MODULES}${name}` : `${dir}/${MODULES}${name}`;
    if (entries.has(key)) return key;
    if (dir === "") return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
