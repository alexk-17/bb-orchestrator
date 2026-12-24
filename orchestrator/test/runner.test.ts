import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { migrate, type Db } from "../core/db.ts";
import { readRuns, reportRun } from "../core/runner.ts";
import { freshFor } from "../core/run-progress.ts";
import { touches } from "../change-notice.ts";
import { recordWrites } from "../core/write-log.ts";

const scope = { project: "report", lead: "lead-1", writer: "worker-1" };
const now = 1_800_000_000_000;
function store() {
  const raw = new DatabaseSync(":memory:");
  const db = raw as unknown as Db;
  migrate(db);
  return { db, raw };
}

test("duplicate, reordered and late reports cannot undo progress or reopen an attempt", t => {
  const { db, raw } = store();
  t.after(() => raw.close());
  const send = (...args: string[]) => reportRun(db, scope, args, now);
  assert.throws(() => send("start", "../wrong", "10", "units"));
  assert.throws(() => send("start", "a", "0", "units"));
  assert.throws(() => send("start", "a", "10", "accuracy"));
  assert.throws(() => send("update", "missing", "1"));
  assert.equal(send("start", "a", "10", "jobs").run.done, 0);
  assert.equal(send("update", "a", "4").run.done, 4);
  assert.equal(send("start", "a", "10", "jobs").run.done, 4);
  assert.equal(send("update", "a", "4").changed, false);
  for (const bad of ["-1", "1.5", "3", "11", "12x"]) assert.throws(() => send("update", "a", bad));
  assert.throws(() => send("finish", "a", "9"));
  assert.equal(send("update", "a", "10").run.phase, "running");
  assert.equal(send("finish", "a", "10").run.phase, "finished");
  assert.equal(send("finish", "a", "10").changed, false);
  assert.throws(() => send("start", "a", "10", "jobs"));
  assert.throws(() => send("fail", "a", "10"));
  assert.throws(() => send("update", "a", "10"));
  migrate(db);
  assert.equal(readRuns(db, now).get(scope.lead)?.[0]?.phase, "finished");
  assert.equal(readRuns(db, now + freshFor).size, 0);
});

test("workers cannot post to another attempt, and only project reads depend on runner events", t => {
  const { db, raw } = store();
  t.after(() => raw.close());
  const tables = new Set<string>();
  const tracked = recordWrites(db, names => names?.forEach(n => tables.add(n)));
  const start = ["start", "test", "40", "files"];
  reportRun(tracked, scope, start, now);
  for (const s of [{ ...scope, writer: "other" }, { ...scope, lead: "replacement" }]) {
    assert.throws(() => reportRun(tracked, s, ["update", "test", "5"], now));
  }
  const other = { ...scope, project: "two", lead: "two-lead", writer: "second" };
  reportRun(tracked, other, start, now);
  reportRun(tracked, other, ["cancel", "test", "8"], now);
  reportRun(tracked, scope, ["fail", "test", "5"], now);
  const rows = readRuns(tracked, now);
  assert.equal(rows.get(scope.lead)![0]!.phase, "failed");
  assert.equal(rows.get(other.lead)![0]!.phase, "cancelled");
  assert.deepEqual([...tables], ["runner_progress"]);
  assert.ok(touches({ tables: [...tables] }, "projects"));
  assert.ok(!touches({ tables: [...tables] }, "plans"));
});

test("same-count heartbeats renew a silent unit without fabricating advancement", t => {
  const { db, raw } = store();
  t.after(() => raw.close());
  reportRun(db, scope, ["start", "long", "9", "batches"], now);
  const result = reportRun(db, scope, ["update", "long", "0"], now + 60_000);
  assert.equal(result.changed, true);
  assert.equal(readRuns(db, now + freshFor).get(scope.lead)?.[0]?.done, 0);
});
