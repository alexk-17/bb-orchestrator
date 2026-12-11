// bb's reading of a PR (prs) stops changing once its thread stops or is archived. The lanes, project cards, thread flow
// and Waiting on take each PR's newest state across bb's reading, a PR wait's gh reading (pr_readings) and the PR log,
// so a PR that merged or reopened after its thread's last bb reading shows as it is. A merge is final.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine, type DeliverResult, type PrResult } from "../core/engine.ts";

function setup() {
  let clock = Date.parse("2026-12-10T12:00:00Z");
  let changes = 0;
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, {
    now: () => clock,
    deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }),
    mirror: () => {},
    changed: () => void changes++,
    log: () => {},
  });
  e.register("T-cos", "cos", null);
  e.register("T-lead", "lead", "alpha");
  const t = e.register("T-one", "thread", "alpha", "T-lead");
  e.setEnvironment(t.threadId, "env-1");
  return { e, db, t, advance: (ms: number) => (clock += ms), changes: () => changes };
}

const url = (n: number) => `https://github.com/example/app/pull/${n}`;
const reading = (n: number, state: string, checks = "passing", at = url(n)): PrResult => ({
  outcome: "available",
  pullRequest: { url: at, number: n, state, attention: state, checks: { state: checks }, review: { state: "approved" }, mergeability: { state: "mergeable" } },
});
type S = ReturnType<typeof setup>;
/** The PR's state on the lane, the project card and the work board's merged states. */
const shown = (s: S, n: number) => ({ lane: s.e.prFor("env-1")?.state, card: s.e.knownPrs().find((p) => p.number === n)?.state, board: s.e.prStates([url(n)]).get(url(n))?.state });
const all = (state: string) => ({ lane: state, card: state, board: state });
const logged = (s: S, n: number) => (s.db.prepare(`SELECT value FROM events WHERE kind = 'pr' AND ref = ? COLLATE NOCASE ORDER BY at, seq`).all(url(n)) as { value: string }[]).map((r) => r.value);
const bbSeenAt = (s: S, n: number) => (s.db.prepare(`SELECT seen_at FROM prs WHERE url = ?`).get(url(n)) as { seen_at: number }).seen_at;

test("a PR that merged after its thread's last bb reading shows merged on the lanes and the project cards", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(301, "open", "failing"));
  assert.equal(s.e.prFor("env-1")?.state, "open");
  s.advance(60 * 60_000);
  // the thread is idle; a PR wait's gh reading sees the merge
  s.e.waitPrSeen(reading(301, "merged"));
  assert.deepEqual(shown(s, 301), all("merged"));
  assert.equal(s.e.knownPrs().find((p) => p.number === 301)?.project, "alpha", "the card keeps its project");
});

test("the PR log's merge still wins once the gh reading is pruned", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(302, "open", "failing"));
  s.advance(60 * 60_000);
  s.e.waitPrSeen(reading(302, "merged"));
  s.db.prepare(`DELETE FROM pr_readings`).run();
  assert.deepEqual(shown(s, 302), all("merged"));
});

test("a newer bb reading (reopened) wins over an older gh close", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(303, "draft"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(303, "closed"));
  assert.equal(s.e.prFor("env-1")?.state, "closed");
  s.advance(60_000);
  s.e.prSeen(s.t, "env-1", reading(303, "open"));
  assert.equal(s.e.prFor("env-1")?.state, "open", "bb read it reopened after the close");
});

test("bb's unchanged reading of a PR reopened after a logged close shows it open again, and refreshes the screens", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(304, "open"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(304, "closed"));
  assert.equal(s.e.prFor("env-1")?.state, "closed");
  s.advance(60_000);
  const before = s.changes();
  // reopened with the same checks: bb's signature is the one it read before the close
  assert.equal(s.e.prSeen(s.t, "env-1", reading(304, "open")), false, "no notice: bb's own reading didn't change");
  assert.deepEqual(shown(s, 304), all("open"));
  assert.ok(s.changes() > before, "the open tabs refetch");
  assert.deepEqual(logged(s, 304), ["open", "closed", "open"]);
  const reopenedAt = bbSeenAt(s, 304);
  s.advance(60_000);
  s.e.prSeen(s.t, "env-1", reading(304, "open"));
  assert.equal(bbSeenAt(s, 304), reopenedAt, "a later unchanged reading leaves seen_at at the reopen");
  assert.deepEqual(logged(s, 304), ["open", "closed", "open"], "and logs nothing");
});

test("a gh reading of a reopen after a gh close shows the PR open, also once that reading is pruned", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(305, "open"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(305, "closed"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(305, "open"));
  assert.equal(s.e.prFor("env-1")?.state, "open", "the newer open reading wins over the logged close");
  s.db.prepare(`DELETE FROM pr_readings`).run();
  assert.deepEqual(shown(s, 305), all("open"), "the log has the reopen too");
});

test("a gh reading of a reopen after bb's own close shows the PR open, also once that reading is pruned", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(306, "closed"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(306, "open"));
  assert.deepEqual(shown(s, 306), all("open"));
  s.db.prepare(`DELETE FROM pr_readings`).run();
  assert.deepEqual(shown(s, 306), all("open"), "the log has the reopen");
  assert.deepEqual(logged(s, 306), ["closed", "open"]);
});

test("a merge stays final when bb's unchanged open reading comes after it", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(307, "open"));
  const openedAt = bbSeenAt(s, 307);
  s.advance(60_000);
  s.e.waitPrSeen(reading(307, "merged"));
  s.advance(60_000);
  // the thread's environment still has its last reading: stale, with the same signature
  assert.equal(s.e.prSeen(s.t, "env-1", reading(307, "open")), false);
  assert.deepEqual(shown(s, 307), all("merged"));
  assert.deepEqual(logged(s, 307), ["open", "merged"], "the log has no reopen");
  assert.equal(bbSeenAt(s, 307), openedAt, "bb's reading didn't change");
  s.advance(60_000);
  // a stale reading with new checks changes bb's reading, but not the state shown
  s.e.prSeen(s.t, "env-1", reading(307, "open", "failing"));
  assert.deepEqual(shown(s, 307), all("merged"));
});

test("a gh open reading after a logged merge leaves the PR merged, also once that reading is pruned", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(308, "open"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(308, "merged"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(308, "open", "failing"));
  assert.deepEqual(shown(s, 308), all("merged"), "the newer open reading doesn't hide the merge");
  assert.deepEqual(logged(s, 308), ["open", "merged"], "the log has no reopen");
  s.db.prepare(`DELETE FROM pr_readings`).run();
  assert.deepEqual(shown(s, 308), all("merged"));
});

test("log entries whose URLs differ only in case are one PR: the newest wins", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(309, "open"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(309, "closed"));
  s.advance(60_000);
  // gh names the repository's owner in another case: the reopen is logged under that URL
  s.e.waitPrSeen(reading(309, "open", "passing", url(309).replace("/example/", "/Example/")));
  s.db.prepare(`DELETE FROM pr_readings`).run();
  assert.deepEqual(shown(s, 309), all("open"));
  assert.equal(s.e.projectHistory("alpha").rows.flatMap((r) => r.prs).find((p) => p.number === 309)?.state, "open", "and on the thread flow");
});

test("the thread flow and Waiting on settle a PR merged after the thread's last bb reading", () => {
  const s = setup();
  s.e.setStatus("T-one", "idle");
  s.e.prSeen(s.t, "env-1", reading(310, "open", "pending"));
  s.advance(60 * 60_000);
  const flowPr = () => s.e.projectHistory("alpha").rows.flatMap((r) => r.prs).find((p) => p.number === 310);
  assert.equal(flowPr()?.state, "open");
  assert.ok(s.e.projectSummaries().get("alpha")?.waits.some((w) => w.kind === "ci"), "Waiting on: CI");
  s.e.waitPrSeen(reading(310, "merged"));
  assert.equal(flowPr()?.state, "merged", "the thread flow shows the merge");
  assert.ok(!s.e.projectSummaries().get("alpha")?.waits.some((w) => w.kind === "ci"), "and Waiting on drops the CI wait");
  assert.ok(!s.e.projectHistory("alpha").deps.some((d) => d.ref === url(310)), "as does the dependency list");
});
