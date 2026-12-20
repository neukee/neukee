/**
 * A copy of `text` that points into no other string. V8 makes a slice of 13 or more characters refer
 * to the string it was cut from, so a finding that kept a package name cut out of a 16 MiB lockfile
 * would keep the whole lockfile in memory until the report was done (T-020, Opus review). Anything
 * that outlives the read of a file and was cut from its text goes through here.
 */
export function own(text: string): string {
  // A round trip through JSON allocates a new string and keeps lone surrogates intact.
  const copy: unknown = JSON.parse(JSON.stringify(text));
  return typeof copy === "string" ? copy : text;
}
