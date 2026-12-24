import assert from "node:assert/strict";
import { test } from "node:test";
import { project } from "./fixtures/drilldown.ts";
import { projectRuns, runCount } from "../app/run-count.ts";
import { freshFor, type Runner } from "../core/run-progress.ts";

const now = project.status!.updatedAt + 1;
const run: Runner = { id: "batch", at: now, done: 0, total: 50, unit: "files", phase: "running" };
const row = { ...project, runs: [run] };

test("a sleeping lead can have concurrent independent runs", () => {
  const runs = projectRuns({ ...row, runs: [{ ...run, id: "first", at: now + 5, done: 50, phase: "finished" }, run] }, now + 5);
  assert.deepEqual(runs.map(r => [r.runner?.id, r.percent]), [["batch", "0%"], ["first", "100%"]]);
  assert.equal(runCount({ ...row, heldAt: now }, now), null);
  assert.equal(runCount({ ...row, archivedAt: now }, now), null);
  assert.equal(runCount({ ...row, lead: null }, now), null);
  assert.equal(runCount(row, now + freshFor), null);
});
test("processing every unit does not imply a successful exit", () => {
  const labels = (["running", "failed", "cancelled", "finished"] as const).map(phase =>
    runCount({ ...row, runs: [{ ...run, phase, done: 50 }] }, now)?.label);
  assert.deepEqual(labels, ["Finalizing", "Failed", "Cancelled", "Finished"]);
  const next = { ...row, status: { ...project.status!, updatedAt: now + 1 } };
  assert.equal(runCount(next, now + 1)?.label, "Run");
  assert.equal(runCount({ ...next, runs: [{ ...run, phase: "failed" }] }, now + 1), null);
});
