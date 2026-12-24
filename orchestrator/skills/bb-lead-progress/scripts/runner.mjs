// Optional Node adapter for finite batches. Other languages use the same
// four CLI arguments. No task inputs or command output are sent to BB.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = args => exec("bb", ["orchestrator", "progress", ...args], { timeout: 10_000 });

// Reporting is best effort. It must never mask a workload error, repeat a
// unit of work, or make an authorized job depend on plugin availability.
export async function withRunnerProgress({ id, total, unit = "units", publish = cli, signal }, work) {
  let done = 0;
  let last = 0;
  let warned = false;
  let disabled = false;
  let pending = Promise.resolve();
  const send = (...args) => {
    if (disabled) return pending;
    pending = pending.then(() => publish(args)).catch(() => {
      if (args[0] === "start") disabled = true;
      if (!warned) console.warn("BB progress unavailable. The runner will continue.");
      warned = true;
    });
    return pending;
  };
  const checkpoint = n => {
    if (!Number.isSafeInteger(n) || n < done || n > total) return;
    done = n;
    if (Date.now() - last < 1000) return;
    last = Date.now();
    return send("update", id, String(n));
  };
  await send("start", id, String(total), unit);
  try {
    const result = await work(checkpoint);
    const op = signal?.aborted ? "cancel" : done === total ? "finish" : "fail";
    await send(op, id, String(done));
    return result;
  } catch (error) {
    await send(signal?.aborted || error?.name === "AbortError" ? "cancel" : "fail", id, String(done));
    throw error;
  }
}

// Sequential items count only after the work promise resolves.
export function runBatch(options, items, execute) {
  return withRunnerProgress({ ...options, total: items.length }, async checkpoint => {
    let n = 0;
    for (const item of items) {
      options.signal?.throwIfAborted();
      await execute(item);
      await checkpoint(++n);
    }
  });
}
