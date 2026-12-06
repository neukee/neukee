// Writes far more than the scanner will read.
for await (const _ of process.stdin);
const line = `${"x".repeat(1023)}\n`;
for (let i = 0; i < 20 * 1024; i++) process.stdout.write(line);
