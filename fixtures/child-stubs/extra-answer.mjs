// Answers every file, then sends one more answer, for a file that isn't in the batch.
process.stdout.write('{"ready":true}\n');
let text = "";
for await (const chunk of process.stdin) text += chunk;
const files = JSON.parse(text);
files.forEach((_file, i) => {
  const d = [{ level: "warning", message: "from the stub" }];
  process.stdout.write(`${JSON.stringify({ i, d })}\n`);
});
process.stdout.write(`${JSON.stringify({ i: files.length, d: [] })}\n`);
