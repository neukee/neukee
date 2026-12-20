import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// T-020, Opus review of 019f48f: V8 makes a slice of 13 or more characters point into the string it
// was cut from. A finding's text built from a package name that the pnpm reader cut out of a 16 MiB
// lockfile therefore kept the whole lockfile alive until the report was done, and the 500-finding
// budget allowed 500 such lockfiles: about 8 GiB from a small push. This runs the scan in a child
// with `--expose-gc` and measures what is still held once the findings exist.

const scannerDir = join(dirname(fileURLToPath(import.meta.url)), "..");

const CHILD = `
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { loadCatalog } = await import("@neukee/core");
const { scan } = await import("./dist/index.js");
const root = mkdtempSync(join(tmpdir(), "neukee-mem-"));
const head = "lockfileVersion: '6.0'\\n\\npackages:\\n\\n  /@hostile-scope/a-package-name-longer-than-thirteen@4.0.8:\\n    resolution: {integrity: sha512-x}\\n    requiresBuild: true\\n\\n";
let filler = "";
for (let i = 0; i < 25000; i++) filler += "  /filler-" + i + "@1.0.0:\\n    resolution: {integrity: sha512-x}\\n\\n";
for (let i = 0; i < 20; i++) {
  mkdirSync(join(root, "app-" + i));
  writeFileSync(join(root, "app-" + i, "pnpm-lock.yaml"), head + filler);
}
const entries = loadCatalog(join(process.cwd(), "..", "..", "catalog")).entries;
const report = scan(root, [{ tool: "node", version: "24", source: "flag" }], { name: "neukee", version: "0.0.0" }, { entries });
globalThis.gc(); globalThis.gc();
const native = report.findings.filter((f) => f.ruleId === "native/install-script").length;
process.stdout.write(JSON.stringify({ native, external: process.memoryUsage().external }));
`;

describe("findings from large pnpm lockfiles", () => {
  it("don't keep the lockfiles alive (20 lockfiles of 3 MiB leave under 20 MiB held)", () => {
    const out = execFileSync(
      process.execPath,
      ["--expose-gc", "--input-type=module", "-e", CHILD],
      {
        cwd: scannerDir,
        encoding: "utf8",
        maxBuffer: 1024 * 1024,
      },
    );
    const result: unknown = JSON.parse(out);
    expect(result).toMatchObject({ native: 20 });
    const external =
      typeof result === "object" && result !== null && "external" in result ? result.external : -1;
    expect(external).toBeGreaterThanOrEqual(0);
    expect(external).toBeLessThan(20 * 1024 * 1024);
  }, 120_000);
});
