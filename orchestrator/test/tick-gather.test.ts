// The settle and the stale-task flag read the same board, so the minute's tick gathers it once; what they see must match
// a fresh gather, and the out-of-date status asks keep their once-a-minute check.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine } from "../core/engine.ts";
import { statusParams } from "../core/status.ts";

const T0 = Date.parse("2026-12-09T10:00:00Z");

function setup() {
  const clock = { t: T0 };
  const real = new DatabaseSync(":memory:");
  const reads: string[] = [];
  const db = new Proxy(real, {
    get(t, k) {
      const v = Reflect.get(t, k, t);
      if (k === "prepare") return (sql: string) => (reads.push(sql), (v as (s: string) => unknown).call(t, sql));
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
  const e = new Engine(db as never, { now: () => clock.t, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { owner: "Robin" });
  const cos = e.register("T-cos", "cos", null);
  const lead = e.register("T-lead", "lead", "kite");
  e.setStatus("T-lead", "idle");
  return { e, real, cos, lead, reads, clock };
}

const prStateReads = (reads: string[]) => reads.filter((sql) => /FROM prs p\b/.test(sql)).length;

test("the minute's tick reads the PR states once, for the settle and the stale-task flag together", () => {
  const s = setup();
  s.e.publishStatus(s.lead, statusParams.parse({ goal: "Ship", steps: [{ title: "Build", state: "current" }] }));
  s.reads.length = 0;
  s.e.tick();
  assert.equal(prStateReads(s.reads), 1, "one gather for the board settle and the stale flag");
  s.reads.length = 0;
  s.clock.t += 5_000;
  s.e.tick();
  assert.equal(prStateReads(s.reads), 0, "a tick inside the minute settles nothing");
});

test("an out-of-date status is asked about at the first tick a minute after the last check, as before", async () => {
  const s = setup();
  s.e.tick(); // the minute's check at T0
  const d = s.e.ask(s.lead, { title: "Pick a name?", question: "Pick a name? Go?", options: [{ label: "Go" }, { label: "Wait" }] });
  const card = s.e.triageAskPerson(s.cos, d.id, { question: "Pick a name? Go?", options: [{ label: "Go" }, { label: "Wait" }], allowText: true });
  s.e.publishStatus(s.lead, statusParams.parse({ goal: "g", steps: ["Build"], waiting_on: [{ kind: "owner", ref: card.id, label: "the name" }] }));
  s.clock.t += 10_000;
  s.e.personAnswer(card.id, card.rev, "1", null, "desktop");
  // the answer wakes the lead, which reads its digest: a real turn since the status
  await s.e.flush();
  s.clock.t += 2_000;
  await s.e.flush();
  const r = s.e.batch.read(s.lead);
  if (r.cursor) s.e.batch.ack(s.lead, r.cursor);
  const asked = () => (s.real.prepare(`SELECT COUNT(*) AS n FROM items WHERE send_key LIKE 'status-outdated:%'`).get() as { n: number }).n;
  const askedAt: number[] = [];
  for (s.clock.t = T0 + 5_000; s.clock.t <= T0 + 125_000; s.clock.t += 5_000) {
    const before = asked();
    s.e.tick();
    if (asked() > before) askedAt.push(s.clock.t - T0);
  }
  assert.deepEqual(askedAt, [60_000], "asked once, at the tick 60 s after the previous check");
});
