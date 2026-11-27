/**
 * Positions inside JSON text that JSON.parse has already accepted (T-010, T-015). The readers of
 * package.json and package-lock.json parse first, then ask where a member sits so a finding can
 * name its line. The scan is iterative, so deep nesting can't overflow the stack, and it visits
 * each character of a value once. The input must be valid JSON: these helpers don't validate it.
 */

/** Each member of the object opening at `open`: its decoded key, where its key starts, and where its value starts. */
export function* objectMembers(
  text: string,
  open: number,
): Generator<{ key: string; keyOffset: number; value: number }> {
  if (text[open] !== "{") return;
  let i = skipSpace(text, open + 1);
  while (text[i] === '"') {
    const keyOffset = i;
    const end = stringEnd(text, i);
    const key: unknown = JSON.parse(text.slice(i, end));
    i = skipSpace(text, end) + 1; // past ':'
    const value = skipSpace(text, i);
    if (typeof key === "string") yield { key, keyOffset, value };
    i = skipSpace(text, valueEnd(text, value));
    if (text[i] === ",") i = skipSpace(text, i + 1);
  }
}

export function skipSpace(text: string, from: number): number {
  let i = from;
  while (i < text.length && " \t\n\r".includes(text.charAt(i))) i++;
  return i;
}

function stringEnd(text: string, open: number): number {
  let i = open + 1;
  while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
  return i + 1;
}

/** The end of the value starting at `start`: a string, a nested object or array, or a literal. */
function valueEnd(text: string, start: number): number {
  const first = text[start];
  if (first === '"') return stringEnd(text, start);
  if (first !== "{" && first !== "[") {
    let i = start;
    while (i < text.length && !",}] \t\n\r".includes(text.charAt(i))) i++;
    return i;
  }
  let depth = 0;
  let i = start;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      i = stringEnd(text, i);
      continue;
    }
    if (char === "{" || char === "[") depth++;
    else if (char === "}" || char === "]") depth--;
    i++;
    if (depth === 0) return i;
  }
  return i;
}
