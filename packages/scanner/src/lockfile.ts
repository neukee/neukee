import type { Diagnostic } from "@neukee/core";

/**
 * What every lockfile reader returns (T-015 for npm, T-016 for pnpm), so that framework detection
 * (T-019) and the native-addon detector (T-020) read one shape. `hasInstallScript: false` can't
 * say "this format records no install-script flag" (pnpm 9 is one); `noInstallScriptFlag` says it,
 * and T-020 turns it into a diagnostic (ADR-029).
 */

export interface LockedPackage {
  name: string;
  /** Normalized by semver: no leading "v", no build metadata. */
  version: string;
  /** Declared by the root project or by a package folder of the repository (a workspace). */
  direct: boolean;
  /**
   * The lockfile flags an install script or a build. npm: `hasInstallScript` (preinstall, install
   * or postinstall). pnpm 6: `requiresBuild` (lifecycle scripts, or a native module to build).
   * Often a native addon.
   */
  hasInstallScript: boolean;
  /**
   * 1-based line, in the file as written, of the first entry that installs this name and version.
   * Lines end at LF or CR LF, so CRLF and LF files agree (the pnpm reader also ends one at a lone
   * CR, as YAML does). A one-line (minified) file gives 1 throughout.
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
   * which record one (ADR-029).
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
