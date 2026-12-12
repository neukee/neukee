// Says it is ready, takes the batch and ends without answering a file, as a child does when the
// first file it parses ends the process.
process.stdout.write('{"ready":true}\n');
for await (const _ of process.stdin);
process.exit(1);
