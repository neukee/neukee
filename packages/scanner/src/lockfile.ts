import type { Diagnostic } from "@neukee/core";

/**
 * What every lockfile reader returns (T-015 for npm, T-016 for pnpm), so that framework detection
 * (T-019) and the native-addon detector (T-020) read one shape. `hasInstallScript: false` can't
 * say "this format records no install-script flag" (npm lockfileVersion 1, perhaps pnpm 9):
 * T-016 and T-020 add that signal when they need it, as T-020's "Done when" asks for a diagnostic.
 */

export interface LockedPackage {
  name: string;
  /** Normalized by semver: no leading "v", no build metadata. */
  version: string;
  /** Declared by the root project or by a package folder of the repository (a workspace). */
  direct: boolean;
  /** The lockfile flags an install script (npm: preinstall, install or postinstall): often a native build. */
  hasInstallScript: boolean;
  /**
   * 1-based line, in the file as written, of the first entry that installs this name and version.
   * Lines end at "\n", so CRLF and LF files agree. A one-line (minified) file gives 1 throughout.
   */
  line: number;
}

export interface LockfileRead {
  /** One entry per name and version, sorted by name and then version. */
  packages: LockedPackage[];
  diagnostics: Diagnostic[];
  /**
   * Set when the format documents no install-script flag (pnpm lockfile 9): a package's
   * `hasInstallScript` is true only if the file happens to flag it, and false says nothing about its
   * scripts, so T-020 reports that instead of "none found". Absent for npm 2 and 3 and for pnpm 6,
   * which record one (ADR-028).
   */
  noInstallScriptFlag?: true;
}

// npm's rules for names: at most 214 characters including the scope, URL-safe characters, and
// no leading dot or underscore. Linear: each part is one class and one star between literals.
const NAME = /^(?:@[A-Za-z0-9~-][A-Za-z0-9._~-]*\/)?[A-Za-z0-9~-][A-Za-z0-9._~-]*$/;

export function isPackageName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 214 && NAME.test(value);
}

export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
