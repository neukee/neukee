import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// The scanner parses source files in a child process that runs the built `dist/source-child.js`
// (T-021b, ADR-028), and the CLI tests run the built CLI, so the tests need a build. This builds
// the whole workspace once, before any test file starts, and no test file builds: files that run in
// parallel would otherwise rewrite `dist` under each other's children. `dist` is ignored by git.
export default function setup(): void {
  const root = fileURLToPath(new URL(".", import.meta.url));
  // One constant command, run through a shell only so Windows finds `pnpm.cmd`.
  const build = spawnSync("pnpm -r build", {
    cwd: root,
    encoding: "utf8",
    shell: true,
  });
  if (build.status !== 0) {
    throw new Error(
      `pnpm -r build failed, and the tests need it:\n${build.stdout}\n${build.stderr}`,
    );
  }
}
