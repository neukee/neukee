// TEMPORARY diagnostic for T-005e. Prints facts about file identity on this runner; asserts nothing.
// Removed before the task's PR is final.
import { execFileSync } from "node:child_process";
import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  realpathSync,
  renameSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "vitest";

describe("T-005e diagnostic", () => {
  it("prints identity facts", () => {
    const lines: string[] = [];
    const say = (text: string): void => {
      lines.push(text);
    };
    say(`platform=${process.platform} node=${process.version} tmpdir=${tmpdir()}`);
    if (process.platform === "win32") {
      try {
        const out = execFileSync(
          "powershell",
          [
            "-NoProfile",
            "-Command",
            "Get-Volume | Select-Object DriveLetter,FileSystem,FileSystemType,DriveType | Format-Table -AutoSize | Out-String",
          ],
          { encoding: "utf8", timeout: 30_000 },
        );
        say(`volumes:\n${out}`);
      } catch (error) {
        say(`volumes: failed ${String(error).slice(0, 200)}`);
      }
    }
    const base = mkdtempSync(join(tmpdir(), "neukee-diag-"));
    const inside = join(base, "inside");
    const outside = join(base, "outside");
    mkdirSync(inside);
    mkdirSync(outside);
    writeFileSync(join(inside, "secret.txt"), "inside");
    writeFileSync(join(outside, "secret.txt"), "outside");
    for (const [name, path] of [
      ["inside", join(inside, "secret.txt")],
      ["outside", join(outside, "secret.txt")],
    ] as const) {
      const number = statSync(path);
      const big = statSync(path, { bigint: true });
      const fd = openSync(path, "r");
      const handle = fstatSync(fd);
      const handleBig = fstatSync(fd, { bigint: true });
      closeSync(fd);
      say(
        `${name}: stat dev=${number.dev} ino=${number.ino} size=${number.size} mtimeMs=${number.mtimeMs} birthtimeMs=${number.birthtimeMs}` +
          ` | bigint dev=${big.dev} ino=${big.ino} mtimeNs=${big.mtimeNs} birthtimeNs=${big.birthtimeNs}` +
          ` | fstat ino=${handle.ino} bigint ino=${handleBig.ino}`,
      );
    }
    // How many different files get the same Number inode? Create many and count.
    const many = join(base, "many");
    mkdirSync(many);
    const seenNumber = new Map<number, bigint>();
    const seenBig = new Set<bigint>();
    let collisions = 0;
    let beyondSafe = 0;
    const COUNT = 4000;
    for (let i = 0; i < COUNT; i++) {
      const path = join(many, `f${i}.txt`);
      writeFileSync(path, String(i));
      const big = statSync(path, { bigint: true });
      const number = Number(big.ino);
      if (big.ino > BigInt(Number.MAX_SAFE_INTEGER)) beyondSafe++;
      seenBig.add(big.ino);
      const earlier = seenNumber.get(number);
      if (earlier !== undefined && earlier !== big.ino) collisions++;
      seenNumber.set(number, big.ino);
    }
    say(
      `many: files=${COUNT} distinctBigintIno=${seenBig.size} distinctNumberIno=${seenNumber.size} numberCollisions=${collisions} inoAbove2^53=${beyondSafe}`,
    );
    // The race test's own steps, many times: open the outside file, fstat the handle, then stat the
    // inside path, as readFileOnce does. Count when the Number comparison says "same file" for two files.
    let numberEqual = 0;
    let bigintEqual = 0;
    const PAIRS = 1500;
    for (let i = 0; i < PAIRS; i++) {
      const a = join(base, `pair-in-${i}.txt`);
      const b = join(base, `pair-out-${i}.txt`);
      writeFileSync(a, "a");
      writeFileSync(b, "b");
      const fd = openSync(b, "r");
      const opened = fstatSync(fd);
      const openedBig = fstatSync(fd, { bigint: true });
      closeSync(fd);
      const current = statSync(a);
      const currentBig = statSync(a, { bigint: true });
      if (opened.dev === current.dev && opened.ino === current.ino) numberEqual++;
      if (openedBig.dev === currentBig.dev && openedBig.ino === currentBig.ino) bigintEqual++;
    }
    say(
      `pairs: ${PAIRS} different file pairs; judged the same file by Number dev/ino: ${numberEqual}; by bigint dev/ino: ${bigintEqual}`,
    );
    // The exact creation order of discovery-race.test.ts setupRace(), many times.
    let replayNumberEqual = 0;
    let replayBigintEqual = 0;
    let replayAboveSafe = 0;
    const samples: string[] = [];
    const REPLAYS = 600;
    for (let i = 0; i < REPLAYS; i++) {
      const dir = mkdtempSync(join(tmpdir(), "neukee-replay-"));
      const nested = join(dir, "repo", "nested");
      const out = join(dir, "outside");
      mkdirSync(nested, { recursive: true });
      mkdirSync(out);
      const insideFile = join(nested, "secret.txt");
      const outsideFile = join(out, "secret.txt");
      writeFileSync(insideFile, "inside");
      writeFileSync(outsideFile, "outside");
      const fd = openSync(outsideFile, "r");
      const opened = fstatSync(fd);
      const openedBig = fstatSync(fd, { bigint: true });
      closeSync(fd);
      const current = statSync(insideFile);
      const currentBig = statSync(insideFile, { bigint: true });
      const same = opened.dev === current.dev && opened.ino === current.ino;
      if (same) replayNumberEqual++;
      if (openedBig.dev === currentBig.dev && openedBig.ino === currentBig.ino) replayBigintEqual++;
      if (openedBig.ino > BigInt(Number.MAX_SAFE_INTEGER)) replayAboveSafe++;
      if (same || samples.length < 3) {
        samples.push(
          `${same ? "COLLISION" : "sample"} insideIno=${currentBig.ino} outsideIno=${openedBig.ino} asNumbers ${current.ino} vs ${opened.ino}`,
        );
      }
    }
    say(
      `replay: ${REPLAYS} runs of the race test's file setup; outside file ino above 2^53: ${replayAboveSafe}; judged the same file by Number dev/ino: ${replayNumberEqual}; by bigint dev/ino: ${replayBigintEqual}\n${samples.slice(0, 8).join("\n")}`,
    );
    // The race test's "open" mode, step by step, with every value readFileOnce looks at.
    const steps: string[] = [];
    for (let i = 0; i < 6; i++) {
      const dir = mkdtempSync(join(tmpdir(), "neukee-open-"));
      mkdirSync(join(dir, "repo"), { recursive: true });
      const root = realpathSync(join(dir, "repo"));
      const nested = join(root, "nested");
      const out = join(dir, "outside");
      const moved = join(dir, "original");
      mkdirSync(nested);
      mkdirSync(out);
      const target = join(nested, "secret.txt");
      writeFileSync(target, "inside");
      writeFileSync(join(out, "secret.txt"), "outside");
      const before = lstatSync(target);
      renameSync(nested, moved);
      symlinkSync(realpathSync(out), nested, "junction");
      const fd = openSync(target, "r");
      unlinkSync(nested);
      renameSync(moved, nested);
      const opened = fstatSync(fd, { bigint: true });
      const current = statSync(target, { bigint: true });
      const real = realpathSync(target);
      const buffer = Buffer.alloc(16);
      const count = readSync(fd, buffer, 0, 16, 0);
      closeSync(fd);
      steps.push(
        `open#${i}: lstat link=${before.isSymbolicLink()} file=${before.isFile()} | fstat dev=${opened.dev} ino=${opened.ino} size=${opened.size} | stat dev=${current.dev} ino=${current.ino} size=${current.size} | same=${opened.dev === current.dev && opened.ino === current.ino} | realpathInRoot=${real.startsWith(root)} | readFromHandle="${buffer.subarray(0, count).toString()}" | nestedNow=${lstatSync(nested).isDirectory() ? "dir" : "other"}`,
      );
    }
    say(steps.join("\n"));
    const report = `T005E-DIAG\n${lines.join("\n")}`;
    // vitest hides the output of a passing test, so on Windows the report goes in a failure message.
    if (process.platform === "win32") throw new Error(report);
    console.log(report);
  });
});
