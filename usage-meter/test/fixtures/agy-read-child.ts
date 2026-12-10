import { readAntigravity } from "../../lib/antigravity.ts";

const agyPath = process.env.AGY_BIN ?? "";
const result = await readAntigravity({ agyPath, signal: new AbortController().signal });
process.stdout.write(`${JSON.stringify(result)}\n`);
