import { fileURLToPath } from "node:url";
import type { Diagnostic } from "@neukee/core";
import { loadCatalog } from "@neukee/core";
import { describe, expect, it, vi } from "vitest";

// A repository can have any number of source files, and each can give a diagnostic. The source
// checker is replaced here by one that reports 200,000 of them, to check that scan() takes any
// number (it once spread them into one call, which fails above about 125,000).
const MANY = 200_000;
vi.mock("./source-process.js", () => ({
  sourceChecker: () => ({
    add: () => undefined,
    finish: (): Diagnostic[] =>
      Array.from({ length: MANY }, (_, i) => ({
        level: "warning",
        message: "Syntax error, so this file was skipped and findings in it are missing.",
        file: `src/${i}.ts`,
      })),
  }),
}));

import { scan } from "./scan.js";

describe("scan with very many source diagnostics", () => {
  it("reports them all instead of failing", () => {
    const catalog = fileURLToCatalog();
    const report = scan(
      fileURLToRepo(),
      [],
      { name: "neukee", version: "0.0.0-test" },
      { entries: catalog, scannedAt: "2026-12-06T00:00:00.000Z" },
    );
    expect(report.diagnostics).toHaveLength(MANY);
  });
});

function fileURLToRepo(): string {
  return fileURLToPath(new URL("../../../fixtures/repos/empty/", import.meta.url));
}

function fileURLToCatalog() {
  return loadCatalog(fileURLToPath(new URL("../../../catalog", import.meta.url))).entries;
}
