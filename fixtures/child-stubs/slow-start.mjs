// A child that needs a second to say it is ready, and then answers every file with nothing at once.
await new Promise((resolve) => setTimeout(resolve, 1000));
process.stdout.write('{"ready":true}\n');
let text = "";
for await (const chunk of process.stdin) text += chunk;
JSON.parse(text).forEach((_file, i) => {
  process.stdout.write(`${JSON.stringify({ i, d: [] })}\n`);
});
