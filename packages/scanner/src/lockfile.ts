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
}
