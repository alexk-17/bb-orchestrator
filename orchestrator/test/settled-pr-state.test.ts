import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine, type DeliverResult, type PrResult } from "../core/engine.ts";
import { prStateKey, prStates } from "../core/work-board.ts";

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
const shown = (s: S, n: number) => ({ lane: s.e.prFor("env-1")?.state, card: s.e.knownPrs().find((p) => p.number === n)?.state, board: s.e.prStates([url(n)]).get(url(n))?.state });
const all = (state: string) => ({ lane: state, card: state, board: state });
const logged = (s: S, n: number) => (s.db.prepare(`SELECT value FROM events WHERE kind = 'pr' AND ref = ? COLLATE NOCASE ORDER BY at, seq`).all(url(n)) as { value: string }[]).map((r) => r.value);
const bbSeenAt = (s: S, n: number) => (s.db.prepare(`SELECT seen_at FROM prs WHERE url = ?`).get(url(n)) as { seen_at: number }).seen_at;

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
  assert.equal(s.e.prSeen(s.t, "env-1", reading(307, "open")), false);
  assert.deepEqual(shown(s, 307), all("merged"));
  assert.deepEqual(logged(s, 307), ["open", "merged"], "the log has no reopen");
  assert.equal(bbSeenAt(s, 307), openedAt, "bb's reading didn't change");
  s.advance(60_000);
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

test("prSeen ignores a non-merged reading with a changed signature once a merge is known", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(311, "open", "passing"));
  const openedAt = bbSeenAt(s, 311);
  s.advance(60_000);
  s.e.waitPrSeen(reading(311, "merged"));
  const boardBefore = (s.db.prepare(`SELECT COUNT(*) AS n FROM board WHERE kind = 'prstate' AND ref = ? COLLATE NOCASE`).get(url(311)) as { n: number }).n;
  const noticesBefore = (s.db.prepare(`SELECT COUNT(*) AS n FROM items WHERE kind = 'notice' AND ref = ? COLLATE NOCASE`).get(url(311)) as { n: number }).n;
  const changesBefore = s.changes();
  s.advance(60_000);

  assert.equal(s.e.prSeen(s.t, "env-1", reading(311, "open", "failing")), false);
  assert.equal(s.e.prSeen(s.t, "env-1", reading(311, "draft", "failing")), false);
  assert.equal((s.db.prepare(`SELECT state FROM pr_readings WHERE url = ? COLLATE NOCASE`).get(url(311)) as { state: string } | undefined)?.state, "merged", "pr_readings row kept");
  assert.equal(bbSeenAt(s, 311), openedAt, "prs row not overwritten");
  assert.equal((s.db.prepare(`SELECT checks FROM prs WHERE url = ?`).get(url(311)) as { checks: string }).checks, "passing");
  assert.deepEqual(logged(s, 311), ["open", "merged"]);
  assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM board WHERE kind = 'prstate' AND ref = ? COLLATE NOCASE`).get(url(311)) as { n: number }).n, boardBefore);
  assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM items WHERE kind = 'notice' AND ref = ? COLLATE NOCASE`).get(url(311)) as { n: number }).n, noticesBefore);
  assert.equal(s.changes(), changesBefore);

  // Also when only a merged prs row exists (no logged merge event and no pr_readings row).
  s.db.prepare(`DELETE FROM pr_readings`).run();
  s.e.prSeen(s.t, "env-1", reading(312, "merged", "passing"), { linking: true });
  s.advance(60_000);
  assert.equal(s.e.prSeen(s.t, "env-1", reading(312, "open", "failing")), false);
  assert.deepEqual(shown(s, 312), all("merged"));
});

test("waitPrSeen logs no duplicate merge when a non-merged event exists after an earlier logged merge", () => {
  const s = setup();
  const base = Date.parse("2026-12-10T12:00:00Z");
  const u = url(313);
  s.db.prepare(`INSERT INTO events (at, kind, project, address, thread_id, value, ref, note, backfill) VALUES (?, 'pr', 'alpha', 'thread:alpha:1', 'T-one', 'open', ?, '313', 0)`).run(base, u);
  s.db.prepare(`INSERT INTO events (at, kind, project, address, thread_id, value, ref, note, backfill) VALUES (?, 'pr', 'alpha', 'thread:alpha:1', 'T-one', 'merged', ?, '313', 0)`).run(base + 1_000, u);
  s.db.prepare(`INSERT INTO events (at, kind, project, address, thread_id, value, ref, note, backfill) VALUES (?, 'pr', 'alpha', 'thread:alpha:1', 'T-one', 'open', ?, '313', 0)`).run(base + 2_000, u);
  s.advance(60_000);
  s.e.waitPrSeen(reading(313, "merged"));
  s.e.waitPrSeen(reading(313, "closed"));
  assert.deepEqual(logged(s, 313), ["open", "merged", "open"]);
});

test("projectHistory merges case-variant PR URLs into one entry, stays merged, and adds no mark after pr-merged", () => {
  const s = setup();
  const base = Date.parse("2026-12-10T12:00:00Z");
  const lower = url(309);
  const mixed = `${lower.replace("/example/", "/Example/")}/`;
  s.db.prepare(`INSERT INTO events (at, kind, project, address, thread_id, value, ref, note, backfill) VALUES (?, 'pr', 'alpha', 'thread:alpha:1', 'T-one', 'open', ?, '309', 0)`).run(base, lower);
  s.db.prepare(`INSERT INTO events (at, kind, project, address, thread_id, value, ref, note, backfill) VALUES (?, 'pr', 'alpha', 'thread:alpha:1', 'T-one', 'merged', ?, '309', 0)`).run(base + 1_000, mixed);
  s.db.prepare(`INSERT INTO events (at, kind, project, address, thread_id, value, ref, note, backfill) VALUES (?, 'pr', 'alpha', 'thread:alpha:1', 'T-one', 'open', ?, '309', 0)`).run(base + 2_000, lower);
  s.db.prepare(`INSERT INTO prs (environment_id, thread_id, url, number, state, attention, checks, sig, seen_at) VALUES ('env-1', 'T-one', ?, 309, 'open', 'open', 'passing', 'v2|x', ?)`).run(lower, base + 3_000);

  const row = s.e.projectHistory("alpha").rows.find((r) => r.address === "thread:alpha:1")!;
  const prs309 = row.prs.filter((p) => p.number === 309);
  assert.equal(prs309.length, 1);
  assert.equal(prs309[0]?.state, "merged");
  const prMarks = row.marks.filter((m) => m.kind.startsWith("pr-"));
  assert.deepEqual(prMarks.map((m) => m.kind), ["pr-open", "pr-merged"]);
});

test("case-insensitive PR log lookup uses the events_pr_ref_nocase_at partial index", () => {
  const s = setup();
  const latestPlan = (
    s.db
      .prepare(`EXPLAIN QUERY PLAN SELECT value, at, address, project, thread_id FROM events WHERE kind = 'pr' AND ref = ? COLLATE NOCASE ORDER BY at DESC, seq DESC LIMIT 1`)
      .all(url(309)) as { detail: string }[]
  )
    .map((r) => r.detail)
    .join("; ");
  assert.match(latestPlan, /events_pr_ref_nocase_at/, latestPlan);
  assert.doesNotMatch(latestPlan, /SCAN events(?! USING)/, latestPlan);

  const mergedPlan = (
    s.db
      .prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM events WHERE kind = 'pr' AND ref = ? COLLATE NOCASE AND value = 'merged' LIMIT 1`)
      .all(url(309)) as { detail: string }[]
  )
    .map((r) => r.detail)
    .join("; ");
  assert.match(mergedPlan, /events_pr_ref_nocase_at/, mergedPlan);
  assert.doesNotMatch(mergedPlan, /SCAN events(?! USING)/, mergedPlan);
});

test("waitPr sees a logged merge over a stale open gh reading so a merge wait closes", () => {
  const s = setup();
  const u = url(314);
  const base = Date.parse("2026-12-10T12:00:00Z");
  s.db.prepare(`INSERT INTO events (at, kind, project, address, thread_id, value, ref, note, backfill) VALUES (?, 'pr', 'alpha', 'thread:alpha:1', 'T-one', 'merged', ?, '314', 0)`).run(base, u);
  s.db.prepare(`INSERT INTO pr_readings (url, number, state, attention, checks, sig, seen_at, read_at) VALUES (?, 314, 'open', 'open', 'passing', 'v2|x', ?, ?)`).run(u, base + 60_000, base + 60_000);
  assert.equal(s.e.waitPr(u)?.state, "merged");
  s.e.watchAdd(null, { to: "lead:alpha", pr: u, when: "merged", note: "Ship follow-up" });
  assert.equal(s.e.openWaitUrls().length, 0);
});

test("waitPrSeen ignores non-merged readings once a PR is merged without overwriting or notifying", () => {
  const s = setup();
  const u = url(315);
  s.e.waitPrSeen(reading(315, "merged"));
  const before = s.changes();
  s.advance(60_000);
  assert.deepEqual(s.e.waitPrSeen(reading(315, "open", "failing")), []);
  assert.deepEqual(s.e.waitPrSeen(reading(315, "closed")), []);
  assert.equal((s.db.prepare(`SELECT state FROM pr_readings WHERE url = ? COLLATE NOCASE`).get(u) as { state: string }).state, "merged");
  assert.equal(s.changes(), before);
});

test("linkedPrsToRead skips PRs merged under a case-variant URL or with a newer stale open row", () => {
  const s = setup();
  const lower = url(316);
  const mixed = lower.replace("/example/", "/Example/");
  const base = Date.parse("2026-12-10T12:00:00Z");
  s.db.prepare(`INSERT INTO pr_read_requests (url, at) VALUES (?, ?)`).run(lower, base);
  assert.deepEqual(s.e.linkedPrsToRead(), [lower]);
  s.db.prepare(`INSERT INTO events (at, kind, project, address, thread_id, value, ref, note, backfill) VALUES (?, 'pr', 'alpha', 'thread:alpha:1', 'T-one', 'merged', ?, '316', 0)`).run(base + 1_000, mixed);
  s.db.prepare(`INSERT INTO prs (environment_id, thread_id, url, number, state, attention, checks, sig, seen_at) VALUES ('env-1', 'T-one', ?, 316, 'open', 'open', 'passing', 'v2|x', ?)`).run(lower, base + 2_000);
  assert.deepEqual(s.e.linkedPrsToRead(), []);
});

test("prSeen logs a reopen when checks change after a logged close even with the same open state", () => {
  const s = setup();
  s.e.prSeen(s.t, "env-1", reading(317, "open", "passing"));
  s.advance(60_000);
  s.e.waitPrSeen(reading(317, "closed"));
  s.advance(60_000);
  assert.equal(s.e.prSeen(s.t, "env-1", reading(317, "open", "failing")), true);
  assert.deepEqual(logged(s, 317), ["open", "closed", "open"]);
  const refs = (s.db.prepare(`SELECT ref FROM events WHERE kind = 'pr' AND ref = ? COLLATE NOCASE ORDER BY at, seq`).all(url(317)) as { ref: string }[]).map((r) => r.ref);
  assert.deepEqual(refs, [url(317), url(317), url(317)]);
  assert.deepEqual(shown(s, 317), all("open"));
});

test("prStates preserves note and holder address from a losing case-variant log row when the winning row omits them", () => {
  const s = setup();
  const base = Date.parse("2026-12-10T12:00:00Z");
  const lower = url(318);
  const mixed = lower.replace("/example/", "/Example/");
  s.db.prepare(`INSERT INTO events (at, kind, project, address, thread_id, value, ref, note, backfill) VALUES (?, 'pr', 'alpha', 'thread:alpha:1', 'T-one', 'open', ?, '318', 0)`).run(base, lower);
  s.db.prepare(`INSERT INTO events (at, kind, project, address, thread_id, value, ref, note, backfill) VALUES (?, 'pr', 'alpha', NULL, NULL, 'merged', ?, NULL, 0)`).run(base + 1_000, mixed);
  const state = prStates(s.db as never, new Map(), [lower]).get(prStateKey(lower));
  assert.equal(state?.state, "merged");
  assert.equal(state?.number, 318);
  assert.equal(state?.thread, "thread:alpha:1");
});
