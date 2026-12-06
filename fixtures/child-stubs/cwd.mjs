// Answers its first file with whether its working folder is the folder this file is in.
import { realpathSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

process.stdout.write('{"ready":true}\n');
for await (const _ of process.stdin);
const own = realpathSync(dirname(fileURLToPath(import.meta.url)));
const d = [{ level: "warning", message: `cwd is own folder: ${realpathSync(process.cwd()) === own}` }];
process.stdout.write(`${JSON.stringify({ i: 0, d })}\n`);
