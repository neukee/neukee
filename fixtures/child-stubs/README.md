Stand-ins for `source-child.js`, used by `packages/scanner/src/source-process.test.ts` to check
what the scanner does with a child that misbehaves. Each is run as `node <stub> <time limit in ms> <memory limit in MB>` with the
batch of files as JSON on stdin, exactly as the real child is.
