Stand-ins for `source-child.js`, used by `packages/scanner/src/source-process.test.ts` to check
what the scanner does with a child that misbehaves. Each is run as `node <stub> <limit>` with the
batch of files as JSON on stdin, exactly as the real child is.
