// A thread's PR stays "open, checks failing" on the project cards after it merged (2026-12-10). The cards and lanes read
// `prs`, bb's reading from the holder's environment, and that row stops changing once the thread stops or is archived.
// A gh reading (pr_readings) or the PR log saw the merge, but the cards never looked there. A later merged or closed
// state from either now wins; an open one never overrides bb's own reading.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine, type DeliverResult, type PrResult } from "../core/engine.ts";

function setup() {
  let clock = Date.parse("2026-12-10T12:00:00Z");
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, {
    now: () => clock,
    deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }),
    mirror: () => {},
    changed: () => {},
    log: () => {},
  });
  e.register("T-cos", "cos", null);
  e.register("T-lead", "lead", "alpha");
  return { e, db, advance: (ms: number) => (clock += ms) };
}

const url = (n: number) => `https://github.com/example/app/pull/${n}`;
const reading = (n: number, state: string, checks = "passing"): PrResult => ({
  outcome: "available",
  pullRequest: { url: url(n), number: n, state, attention: state, checks: { state: checks }, review: { state: "approved" }, mergeability: { state: "mergeable" } },
});

test("a PR that merged after its thread's last bb reading shows merged on the lanes and the project cards", () => {
  const s = setup();
  const t = s.e.register("T-one", "thread", "alpha", "T-lead");
  s.e.setEnvironment(t.threadId, "env-1");
  s.e.prSeen(t, "env-1", reading(301, "open", "failing"));
  assert.equal(s.e.prFor("env-1")?.state, "open");
  s.advance(60 * 60_000);
  // the thread is idle; a PR wait's gh reading sees the merge
  s.e.waitPrSeen(reading(301, "merged"));
  assert.equal(s.e.prFor("env-1")?.state, "merged", "the lane shows the merge");
  const card = s.e.knownPrs().find((p) => p.number === 301);
  assert.equal(card?.state, "merged", "the project card shows the merge");
  assert.equal(card?.project, "alpha", "and keeps its project");
});

test("the PR log's merge still wins once the gh reading is pruned", () => {
  const s = setup();
  const t = s.e.register("T-one", "thread", "alpha", "T-lead");
  s.e.setEnvironment(t.threadId, "env-1");
  s.e.prSeen(t, "env-1", reading(302, "open", "failing"));
  s.advance(60 * 60_000);
  s.e.waitPrSeen(reading(302, "merged"));
  s.db.prepare(`DELETE FROM pr_readings`).run();
  assert.equal(s.e.prFor("env-1")?.state, "merged");
  assert.equal(s.e.knownPrs().find((p) => p.number === 302)?.state, "merged");
});

test("a newer bb reading (reopened) wins over an older close", () => {
  const s = setup();
  const t = s.e.register("T-one", "thread", "alpha", "T-lead");
  s.e.setEnvironment(t.threadId, "env-1");
  s.e.prSeen(t, "env-1", reading(303, "draft"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(303, "closed"));
  assert.equal(s.e.prFor("env-1")?.state, "closed");
  s.advance(60_000);
  s.e.prSeen(t, "env-1", reading(303, "open"));
  assert.equal(s.e.prFor("env-1")?.state, "open", "bb read it reopened after the close");
});

test("bb's unchanged reading of a PR reopened after a logged close shows it open again", () => {
  const s = setup();
  const t = s.e.register("T-one", "thread", "alpha", "T-lead");
  s.e.setEnvironment(t.threadId, "env-1");
  s.e.prSeen(t, "env-1", reading(304, "open"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(304, "closed"));
  assert.equal(s.e.prFor("env-1")?.state, "closed");
  s.advance(60_000);
  // reopened with the same checks: bb's signature is the one it read before the close
  assert.equal(s.e.prSeen(t, "env-1", reading(304, "open")), false, "no notice: bb's own reading didn't change");
  assert.equal(s.e.prFor("env-1")?.state, "open", "the lane shows it open");
  assert.equal(s.e.knownPrs().find((p) => p.number === 304)?.state, "open", "and so does the project card");
});

test("a gh reading of a reopen after a gh close shows the PR open, also once that reading is pruned", () => {
  const s = setup();
  const t = s.e.register("T-one", "thread", "alpha", "T-lead");
  s.e.setEnvironment(t.threadId, "env-1");
  s.e.prSeen(t, "env-1", reading(305, "open"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(305, "closed"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(305, "open"));
  assert.equal(s.e.prFor("env-1")?.state, "open", "the newer open reading wins over the logged close");
  s.db.prepare(`DELETE FROM pr_readings`).run();
  assert.equal(s.e.prFor("env-1")?.state, "open", "the log has the reopen too");
  assert.equal(s.e.knownPrs().find((p) => p.number === 305)?.state, "open");
});

test("the thread flow and Waiting on settle a PR merged after the thread's last bb reading", () => {
  const s = setup();
  const t = s.e.register("T-one", "thread", "alpha", "T-lead");
  s.e.setStatus("T-one", "idle");
  s.e.setEnvironment(t.threadId, "env-1");
  s.e.prSeen(t, "env-1", reading(306, "open", "pending"));
  s.advance(60 * 60_000);
  const flowPr = () => s.e.projectHistory("alpha").rows.flatMap((r) => r.prs).find((p) => p.number === 306);
  assert.equal(flowPr()?.state, "open");
  assert.ok(s.e.projectSummaries().get("alpha")?.waits.some((w) => w.kind === "ci"), "Waiting on: CI");
  s.e.waitPrSeen(reading(306, "merged"));
  assert.equal(flowPr()?.state, "merged", "the thread flow shows the merge");
  assert.ok(!s.e.projectSummaries().get("alpha")?.waits.some((w) => w.kind === "ci"), "and Waiting on drops the CI wait");
  assert.ok(!s.e.projectHistory("alpha").deps.some((d) => d.ref === url(306)), "as does the dependency list");
});
