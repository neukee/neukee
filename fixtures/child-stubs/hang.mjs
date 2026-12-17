// Takes the batch and never answers, and has no watchdog of its own.
process.stdout.write('{"ready":true}\n');
for await (const _ of process.stdin);
setInterval(() => {}, 1000);
