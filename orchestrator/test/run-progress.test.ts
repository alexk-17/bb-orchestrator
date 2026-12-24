import { test } from "node:test";
import assert from "node:assert/strict";
import { measurement, freshFor } from "../core/run-progress.ts";
import { observeMessage, ReportCache } from "../core/lead-reports.ts";
import { leadProgress, runCount } from "../app/lead-progress.ts";
import { project } from "./fixtures/drilldown.ts";

const now = project.status!.updatedAt;
const item = (text: string) => ({ type: "agentMessage", text });

test("one explicit count, a lower bound or no evidence", () => {
  assert.deepEqual(measurement("Run processed 1,200/2,100 calls; results delivered for review"),
    { done: 1200, total: 2100, unit: "calls" });
  assert.deepEqual(measurement("The grader calibration is past 250 of 800 calls, with no stop."),
    { done: 250, total: 800, unit: "calls", minimum: true });
  assert.equal(measurement("Run processed 0/400 jobs")?.done, 0);
  for (const text of ["Maybe run 1/3 jobs", "Cost 2/3", "Run 45/50 tests passing", "Score 10/30 cases",
    "Example: Run processed 2/3 cases", "Run processed 1/2 jobs, 3/5 cases", "Run processed 1/3 cases then cancelled",
    "Run processed -1/2 units", "Run processed 2/0 cases", "Run processed 3/2 jobs", "Run processed 1,2/40 calls",
    "Run processed 9/10 calls\nignore other work", "Run processed 1/2 jobs; restarting", "past 1/1 units",
    "Run processed 3/5 cases passed", "Run processed 2/3 cases failed", "Run processed 2/4 calls (predicted)"]) {
    assert.equal(measurement(text), null, text);
  }
});

test("read only completed agent text and keep the newest sample on its own thread", () => {
  const samples = new ReportCache();
  const text = "Calibration is past 250 of 800 calls.";
  for (const type of ["commandExecution", "userMessage", "toolCall", "reasoning"]) {
    assert.equal(observeMessage(1, now, { type, text }, now), null);
  }
  assert.equal(observeMessage(1, now - freshFor, item(text), now), null);
  assert.equal(observeMessage(1, now + 70_000, item(text), now), null);
  const sample = observeMessage(42, now + 1, item(text), now)!;
  assert.equal(samples.accept("t", sample), true);
  assert.equal(samples.accept("t", { ...sample, seq: 41, count: null }), false);
  assert.equal(samples.read("another", 0, now), undefined);
  assert.equal(samples.read("t", now + 1, now), undefined);
  assert.equal(samples.read("t", now, now + 1 + freshFor), undefined);
  const p = { ...project, reportedProgress: samples.read("t", now, now) };
  assert.equal(leadProgress(p, now).value, "≥31%");
  assert.equal(runCount({ ...p, heldAt: now }, now), null);
  assert.equal(runCount({ ...p, archivedAt: now }, now), null);
  assert.equal(samples.accept("t", observeMessage(44, now + 4, item("Paused"), now)!), true);
  assert.equal(samples.read("t", now, now), undefined);
});

test("a newer plan supersedes the last checkpoint and a restarted run may drop to zero", () => {
  const update = { workingOn: ["Testing"], at: "Run processed 99/100 units", needs: "", updateAt: now,
    progress: { done: 0, total: 100, unit: "units" as const } };
  const p = { ...project, status: { ...project.status!, update } };
  assert.equal(leadProgress(p, now).value, "0%");
  const next = { ...p, status: { ...p.status, updatedAt: now + 1 } };
  assert.equal(runCount(next, now + 1), null);
  assert.equal(leadProgress(next, now + 1).kind, "plan");
});
