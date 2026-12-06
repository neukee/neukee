// Takes the batch and never answers, and has no watchdog of its own.
for await (const _ of process.stdin);
setInterval(() => {}, 1000);
