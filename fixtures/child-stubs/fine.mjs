// Answers every file with one diagnostic that names some other file.
process.stdout.write('{"ready":true}\n');
let text = "";
for await (const chunk of process.stdin) text += chunk;
JSON.parse(text).forEach((_file, i) => {
  const d = [{ level: "warning", message: "from the stub", file: "elsewhere.ts" }];
  process.stdout.write(`${JSON.stringify({ i, d })}\n`);
});
