import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The scanner parses source files in a child process that runs the built `dist/source-child.js`
// (T-021b, ADR-028), so the tests need a build. This builds core and the scanner once, before any
// test file starts, so the files that run in parallel don't build over each other. `dist` is ignored
// by git.
export default function setup(): void {
  const root = fileURLToPath(new URL(".", import.meta.url));
  // One constant command, run through a shell only so Windows finds `pnpm.cmd`.
  const build = spawnSync("pnpm --filter @neukee/core --filter @neukee/scanner build", {
    cwd: root,
    encoding: "utf8",
    shell: true,
  });
  if (build.status !== 0) {
    throw new Error(
      `Building core and scanner for the tests failed:\n${build.stdout}\n${build.stderr}`,
    );
  }
}
