import { test } from "node:test";
import assert from "node:assert/strict";
import { WRITES } from "../contract.ts";
import { gate, write } from "../app/store.ts";

test("a lost response and a Retry of its committed receipt log only once", async (t) => {
  const samples: unknown[] = [];
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/action-timing")) {
      samples.push(...JSON.parse(String(init.body)));
      return Response.json({ ok: true });
    }
    gate.lock?.timing?.collapsed();
    if (++attempts === 1) throw new TypeError("Connection lost");
    return Response.json({ ok: true, result: 2, replayed: true });
  });
  await write(WRITES.answer, { id: "fixture", rev: 1 }, { kind: "answer", after() {} });
  await gate.error!.retry!();
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal(attempts, 2);
  assert.equal(samples.length, 1);
  assert.deepEqual(Object.keys(samples[0] as object).sort(), ["collapseMs", "kind", "writeMs"]);
});
