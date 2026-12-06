// Answers every file as a working child would, but never says it is ready: as a child does that
// started without its watchdog, or that isn't the parser process at all.
let text = "";
for await (const chunk of process.stdin) text += chunk;
JSON.parse(text).forEach((_file, i) => {
  process.stdout.write(`${JSON.stringify({ i, d: [] })}\n`);
});
