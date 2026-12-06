// Answers the first file of a batch with the size of the batch, and the rest with nothing.
let text = "";
for await (const chunk of process.stdin) text += chunk;
const files = JSON.parse(text);
files.forEach((_file, i) => {
  const d = i === 0 ? [{ level: "warning", message: `batch of ${files.length}` }] : [];
  process.stdout.write(`${JSON.stringify({ i, d })}\n`);
});
