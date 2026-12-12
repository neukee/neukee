// Prints lines that aren't results, then results and a stop line for the wrong file or with the
// wrong shape, then a good answer for the first file but without the line break that says it was
// finished, and ends cleanly.
process.stdout.write('{"ready":true}\n');
for await (const _ of process.stdin);
process.stdout.write(
  'not json\n{"i":5,"d":[]}\n{"i":5,"stopped":"time"}\n{"i":0,"d":"x"}\n[]\nnull\n{"i":0,"d":[]}',
);
