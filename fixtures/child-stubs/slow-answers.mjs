// A child that works, slowly: it answers each file with the word "answered", 200 ms after the one before.
process.stdout.write('{"ready":true}\n');
let text = "";
for await (const chunk of process.stdin) text += chunk;
const files = JSON.parse(text);
for (let i = 0; i < files.length; i++) {
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.stdout.write(`${JSON.stringify({ i, d: [{ level: "warning", message: "answered" }] })}\n`);
}
