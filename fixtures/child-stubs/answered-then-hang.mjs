// A child that answers every file at once and then does not exit, so only the parent's clock ends it.
process.stdout.write('{"ready":true}\n');
let text = "";
for await (const chunk of process.stdin) text += chunk;
JSON.parse(text).forEach((_file, i) => {
  process.stdout.write(`${JSON.stringify({ i, d: [] })}\n`);
});
setInterval(() => {}, 1000);
