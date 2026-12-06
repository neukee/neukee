// Says the watchdog stopped the first file, and then goes on to answer it, as if the file had
// finished at the very moment the watchdog stopped it.
process.stdout.write('{"ready":true}\n');
for await (const _ of process.stdin);
process.stdout.write('{"i":0,"stopped":"time"}\n{"i":0,"d":[]}\n');
