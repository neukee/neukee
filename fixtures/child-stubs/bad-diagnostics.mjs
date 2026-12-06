// Right index, wrong diagnostics: a made-up level, a message that is too long, a message with a
// control character, no message at all, and 21 good ones. Each is for a different file, picked by
// its name.
process.stdout.write('{"ready":true}\n');
let text = "";
for await (const chunk of process.stdin) text += chunk;
const escape = String.fromCharCode(27);
const bad = [
  [{ level: "fatal", message: "x" }],
  [{ level: "error", message: "x".repeat(401) }],
  [{ level: "error", message: `colored ${escape}[31mtext` }],
  [{ level: "error" }],
  Array.from({ length: 21 }, () => ({ level: "error", message: "x" })),
];
// The kind comes from the file's name (a, b, c, d), because the indexes start again after a respawn.
JSON.parse(text).forEach((file, i) => {
  const d = bad[(file.path.charCodeAt(0) - 97) % bad.length];
  process.stdout.write(`${JSON.stringify({ i, d })}\n`);
});
