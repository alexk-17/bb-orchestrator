import { test } from "node:test";
import assert from "node:assert/strict";
const adapter = new URL("../skills/bb-lead-progress/scripts/runner.mjs", import.meta.url);
const { runBatch, withRunnerProgress } = await import(adapter.href);

test("the reporter sends absolute counts, never item values, and confirms only successful exits", async () => {
  const sent: string[][] = [];
  const options = { id: "job", unit: "files", publish: (args: string[]) => { sent.push(args); } };
  await runBatch(options, ["private-a", "private-b"], async () => {});
  assert.deepEqual(sent[0], ["start", "job", "2", "files"]);
  assert.deepEqual(sent.at(-1), ["finish", "job", "2"]);
  assert.ok(!JSON.stringify(sent).includes("private"));
  await assert.rejects(runBatch(options, ["a", "b"], async (x: string) => { if (x === "b") throw new Error("work failed"); }), /work failed/);
  assert.deepEqual(sent.at(-1), ["fail", "job", "1"]);
  await withRunnerProgress({ ...options, total: 10 }, async () => {});
  assert.deepEqual(sent.at(-1), ["fail", "job", "0"]);
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(runBatch({ ...options, signal: ctrl.signal }, ["x"], async () => {}));
  assert.deepEqual(sent.at(-1), ["cancel", "job", "0"]);
});

test("an unavailable reporter cannot rerun work or turn success into a failure", async () => {
  let count = 0;
  let calls = 0;
  await runBatch({ id: "offline", publish: () => { calls++; throw Error("unavailable"); } }, [1, 2], async () => { count++; });
  assert.equal(count, 2);
  assert.equal(calls, 1, "a rejected start must not update a pre-existing run");
});
