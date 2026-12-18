// The opt-in PR feedback in the engine: which pull requests it covers, which live thread owns each (and the fallback to
// the lead after the claim hour), one digest per recipient however many ways the orchestrator knows a pull request, and
// a restart that neither loses nor repeats one. The rules themselves are in pr-feedback.test.ts; this is the wiring:
// ownership and claims, the durable inbox as the event's identity, the pass's bounds, and the off/stop switches.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine, type DeliverResult } from "../core/engine.ts";
import { prFeedbackPass } from "../core/pr-feedback-pass.ts";
import { linkPr } from "../core/tasks.ts";
import { CLAIM_GRACE_MS, FEEDBACK_SOURCE, freshRecord } from "../core/pr-feedback.ts";
import { createGhPause } from "../core/gh-pause.ts";
import type { FbRead } from "../core/pr-feedback-read.ts";
import type { Item } from "../core/model.ts";
import { UNTRUSTED_CLOSE, UNTRUSTED_LABEL } from "../core/integration.ts";

const URL7 = "https://github.com/o/r/pull/7";
const URL8 = "https://github.com/o/r/pull/8";
const HEAD = "a".repeat(40);
const T0 = Date.parse("2026-01-10T10:00:00Z");

function setup() {
  let clock = T0;
  const db = new DatabaseSync(":memory:");
  const delivered: Item[] = [];
  const e = new Engine(db as never, {
    now: () => clock,
    async deliver(_threadId, _text, item): Promise<DeliverResult> {
      delivered.push(item);
      return { delivery: "sent" };
    },
    mirror: () => {},
    changed: () => {},
    log: () => {},
  });
  const cos = e.register("T-cos", "cos", null);
  const alpha = e.register("T-la", "lead", "alpha");
  const beta = e.register("T-lb", "lead", "beta");
  const worker = e.register("T-w1", "thread", "alpha", "T-la");
  const notices = (to?: string) =>
    (to === undefined
      ? db.prepare(`SELECT * FROM items WHERE sender = ? AND kind = 'notice' AND send_key LIKE 'prfb:%' ORDER BY created_at, rowid`).all(`external:${FEEDBACK_SOURCE}`)
      : db.prepare(`SELECT * FROM items WHERE recipient = ? AND sender = ? AND kind = 'notice' AND send_key LIKE 'prfb:%' ORDER BY created_at, rowid`).all(to, `external:${FEEDBACK_SOURCE}`)) as { id: string; body: string; ref: string | null; send_key: string; state: string; needs_ack: number }[];
  return { e, db, cos, alpha, beta, worker, delivered, notices, advance: (ms: number) => (clock += ms), setStatus: (threadId: string, status: string) => db.prepare(`UPDATE agents SET status = ? WHERE thread_id = ?`).run(status, threadId) };
}

/** A pull request as the feedback read gives it: one change request on this head. */
const reading = (p: Partial<FbRead> = {}): FbRead => ({
  url: URL7,
  number: 7,
  title: "Add the thing",
  repo: "o/r",
  state: "OPEN",
  draft: false,
  head: HEAD,
  base: "main",
  author: "pr-author",
  requiredApprovals: 1,
  reviewDecision: "CHANGES_REQUESTED",
  mergeState: "BLOCKED",
  mergeable: "MERGEABLE",
  headCommittedAt: T0 - 600_000,
  reviews: [{ id: "r1", login: "reviewer-one", watched: false, bot: false, state: "CHANGES_REQUESTED", at: T0 - 60_000, commit: HEAD, url: "", body: "Please fix it.", inline: [{ path: "src/a.ts", line: 3, body: "rename", url: null }] }],
  threads: { open: 0, links: [] },
  checks: { head: HEAD, complete: true, required: ["Test"], missing: [], list: [{ name: "Test", required: true, state: "pass", link: null }] },
  incomplete: [],
  ...p,
});

const io = (read: (url: string) => FbRead) => ({ read: async (url: string) => ({ outcome: "available" as const, read: read(url) }) });

/** A board row that makes a live thread the pull request's holder (the recorded claim). */
const hold = (e: Engine, worker: ReturnType<typeof setup>["worker"], url = URL7, env = "env-1") =>
  e.prSeen(worker, env, { outcome: "available", pullRequest: { url, number: Number(url.split("/").pop()), state: "open", attention: "blocked", checks: { state: "passing" }, review: { state: "changes_requested" } } });

test("a wait on the PR names the wait's project lead, and no worker is invented", () => {
  const s = setup();
  s.e.watchAdd(s.cos, { to: "lead:alpha", pr: URL7, when: "merged", note: "merge it" });
  assert.deepEqual(
    s.e.feedbackTargets().map((t) => [t.url, t.project, t.lead, t.worker, t.active]),
    [[URL7, "alpha", "lead:alpha", null, false]],
  );
});

test("a live thread holding the PR is the target's worker; its project's task link names the fallback lead", () => {
  const s = setup();
  hold(s.e, s.worker);
  const holder = s.e.feedbackTargets();
  assert.deepEqual(holder.map((t) => [t.url, t.worker, t.lead]), [[URL7, "thread:alpha:1", "lead:alpha"]]);
  s.db.prepare(`INSERT INTO tasks (id, project, title, norm, state, created_at) VALUES ('t-beta', 'beta', 'Ship it', 'ship it', 'open', ?)`).run(T0);
  linkPr(s.db as never, URL8, "t-beta", "report", "lead:beta", T0);
  assert.equal(s.e.feedbackTargets().find((t) => t.url === URL8)?.lead, "lead:beta");
});

test("one PR reachable by a wait and by the board is one target for one worker, not two", () => {
  const s = setup();
  s.e.watchAdd(s.cos, { to: "lead:alpha", pr: URL7, when: "merged", note: "merge it" });
  hold(s.e, s.worker);
  const targets = s.e.feedbackTargets();
  assert.equal(targets.length, 1, "one pull request, one owner");
  assert.equal(targets[0]!.worker, "thread:alpha:1");
  assert.deepEqual(targets[0]!.others, []);
});

test("a PR tracked in another project too says so, and is still told to one owner", async () => {
  const s = setup();
  hold(s.e, s.worker);
  s.db.prepare(`INSERT INTO tasks (id, project, title, norm, state, created_at) VALUES ('t-1', 'beta', 'Ship it', 'ship it', 'open', ?)`).run(T0);
  linkPr(s.db as never, URL7, "t-1", "report", "lead:beta", T0);
  const targets = s.e.feedbackTargets();
  assert.equal(targets.length, 1);
  assert.equal(targets[0]!.project, "alpha");
  assert.deepEqual(targets[0]!.others, ["beta"]);
  await prFeedbackPass(s.e, io(() => reading({ reviews: [] })), { now: () => T0, log: () => {} });
  await prFeedbackPass(s.e, io(() => reading()), { now: () => T0 + 60_000, log: () => {} });
  assert.equal(s.notices("thread:alpha:1").length, 1, "the thread doing the work hears it");
  assert.equal(s.notices("lead:beta").length, 0, "the other project's lead is not told the same event");
});

test("feedback waits for an owning lead or thread to exist", () => {
  const s = setup();
  s.e.retire(s.beta.threadId);
  s.db.prepare(`INSERT INTO waits (id, owner, ref, about, pr_url, cond, created_at) VALUES ('w-x', 'lead:beta', 'w-x', 'n', ?, 'merged', ?)`).run(URL8, T0);
  assert.deepEqual(s.e.feedbackTargets(), []);
});

test("only a live thread working on the PR marks it active: a busy lead never resets the stall clock", () => {
  const s = setup();
  s.e.watchAdd(s.cos, { to: "lead:alpha", pr: URL7, when: "merged", note: "merge it" });
  s.setStatus("T-la", "active");
  assert.equal(s.e.feedbackTargets()[0]?.active, false, "a busy lead is not work on the pull request");
  hold(s.e, s.worker);
  assert.equal(s.e.feedbackTargets()[0]?.active, false, "an idle worker is not working right now");
  s.setStatus("T-w1", "active");
  assert.equal(s.e.feedbackTargets()[0]?.active, true, "the live worker's own turn is");
});

test("a change request goes to the thread that holds the pull request, as external mail", async () => {
  const s = setup();
  hold(s.e, s.worker);
  const now = () => T0;
  const first = await prFeedbackPass(s.e, io(() => reading({ reviews: [] })), { now, log: () => {} });
  assert.equal(first.reported, 0, "the first read only records what is already there");
  const second = await prFeedbackPass(s.e, io(() => reading()), { now, log: () => {} });
  assert.equal(second.reported, 1);
  const it = s.notices("thread:alpha:1");
  assert.equal(it.length, 1);
  assert.match(it[0]!.body, /Please fix it\./);
  assert.equal(it[0]!.ref, URL7);
  assert.equal(it[0]!.needs_ack, 0, "information, not work to ack");
  assert.ok(it[0]!.body.startsWith(`[${UNTRUSTED_LABEL}]`), "the digest is labelled as untrusted external mail");
  assert.ok(it[0]!.body.endsWith(`[${UNTRUSTED_CLOSE}]`), "and closed with the delimiter");
  // the same reading again (a second pull, or a poll that raced): nothing new
  const third = await prFeedbackPass(s.e, io(() => reading()), { now, log: () => {} });
  assert.equal(third.reported, 0);
  assert.equal(s.notices("thread:alpha:1").length, 1);
});

test("an unclaimed pull request's report waits the grace hour, then falls back to its lead once", async () => {
  const s = setup();
  s.e.watchAdd(s.cos, { to: "lead:alpha", pr: URL7, when: "merged", note: "merge it" });
  const first = await prFeedbackPass(s.e, io(() => reading()), { now: () => T0, log: () => {} });
  assert.equal(first.waiting, 1, "nothing claimed it: its digest is held");
  assert.equal(s.notices().length, 0, "no early mail to the lead");
  assert.equal(s.e.prFeedbackRecord(URL7)?.claimSince, T0, "the claim clock is kept");
  assert.ok((s.e.prFeedbackRecord(URL7)?.pending?.events.length ?? 0) > 0, "and the blockers with it");
  const half = await prFeedbackPass(s.e, io(() => reading()), { now: () => T0 + CLAIM_GRACE_MS - 60_000, log: () => {} });
  assert.equal(half.reported, 0);
  assert.equal(s.notices().length, 0, "still inside the hour");
  const due = await prFeedbackPass(s.e, io(() => reading()), { now: () => T0 + CLAIM_GRACE_MS, log: () => {} });
  assert.equal(due.reported, 1);
  const it = s.notices("lead:alpha");
  assert.equal(it.length, 1, "the held blocker reaches the lead after the hour");
  assert.match(it[0]!.body, /Please fix it\./);
  assert.match(it[0]!.body, /stalled/, "and the stall signal rides in the same digest");
  const again = await prFeedbackPass(s.e, io(() => reading()), { now: () => T0 + CLAIM_GRACE_MS + 60_000, log: () => {} });
  assert.equal(again.reported, 0, "delivered once, never replayed");
  assert.equal(s.notices().length, 1);
});

test("a claim the reload keeps: the same pass over a second engine still delivers the held report once", async () => {
  const s = setup();
  s.e.watchAdd(s.cos, { to: "lead:alpha", pr: URL7, when: "merged", note: "merge it" });
  await prFeedbackPass(s.e, io(() => reading()), { now: () => T0, log: () => {} });
  const reloaded = new Engine(s.db as never, { now: () => T0 + CLAIM_GRACE_MS, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} });
  const after = await prFeedbackPass(reloaded, io(() => reading()), { now: () => T0 + CLAIM_GRACE_MS, log: () => {} });
  assert.equal(after.reported, 1, "the clock survived the reload");
  assert.equal(s.notices("lead:alpha").length, 1);
});

test("ownership changing does not replay an event already delivered, and new events go to the new owner", async () => {
  const s = setup();
  hold(s.e, s.worker);
  await prFeedbackPass(s.e, io(() => reading({ reviews: [] })), { now: () => T0, log: () => {} });
  await prFeedbackPass(s.e, io(() => reading()), { now: () => T0 + 60_000, log: () => {} });
  assert.equal(s.notices("thread:alpha:1").length, 1);
  s.e.retire(s.worker.threadId);
  const next = s.e.register("T-w2", "thread", "alpha", "T-la");
  hold(s.e, next, URL7, "env-2");
  const newer = reading({ reviews: [{ ...reading().reviews[0]!, id: "r2", body: "A different request." }] });
  const after = await prFeedbackPass(s.e, io(() => newer), { now: () => T0 + 120_000, log: () => {} });
  assert.equal(after.reported, 1);
  assert.equal(s.notices("thread:alpha:1").length, 1, "the old owner is not told again");
  const moved = s.notices("thread:alpha:2");
  assert.equal(moved.length, 1);
  assert.doesNotMatch(moved[0]!.body, /Please fix it\./, "the event delivered to the old owner is not replayed to the new one");
  assert.match(moved[0]!.body, /A different request\./, "the new event is");
});

test("an owner that retires while the pass reads gets no dead mail: the events go back to the hold", async () => {
  const s = setup();
  hold(s.e, s.worker);
  await prFeedbackPass(s.e, io(() => reading({ reviews: [] })), { now: () => T0, log: () => {} });
  const retiring = {
    read: async () => {
      s.e.retire(s.worker.threadId);
      return { outcome: "available" as const, read: reading() };
    },
  };
  const r = await prFeedbackPass(s.e, retiring, { now: () => T0 + 60_000, log: () => {} });
  assert.equal(r.reported, 0);
  assert.equal(s.notices().length, 0, "no item is posted to the address that just retired");
  const kept = s.e.prFeedbackRecord(URL7)!;
  assert.ok((kept.pending?.events.length ?? 0) > 0, "and the event is held, not lost");
  const successor = s.e.register("T-w2", "thread", "alpha", "T-la");
  hold(s.e, successor, URL7, "env-2");
  const after = await prFeedbackPass(s.e, io(() => reading()), { now: () => T0 + 120_000, log: () => {} });
  assert.equal(after.reported, 1, "a successor owner receives it");
  assert.equal(s.notices("thread:alpha:2").length, 1);
});

test("a restart keeps the event's identity: the same review is not reported again after a reload", async () => {
  const s = setup();
  hold(s.e, s.worker);
  const now = () => T0;
  await prFeedbackPass(s.e, io(() => reading({ reviews: [] })), { now, log: () => {} });
  await prFeedbackPass(s.e, io(() => reading()), { now, log: () => {} });
  assert.equal(s.notices("thread:alpha:1").length, 1);
  const reloaded = new Engine(s.db as never, { now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} });
  const after = await prFeedbackPass(reloaded, io(() => reading()), { now, log: () => {} });
  assert.equal(after.reported, 0, "the record and the item survived the reload, so nothing repeats");
  assert.equal(s.notices("thread:alpha:1").length, 1);
});

test("two pull requests the same thread holds make one digest for it in one pass", async () => {
  const s = setup();
  hold(s.e, s.worker, URL7, "env-1");
  hold(s.e, s.worker, URL8, "env-2");
  await prFeedbackPass(s.e, io((url) => reading({ url, number: Number(url.split("/").pop()), reviews: [] })), { now: () => T0, log: () => {} });
  const second = await prFeedbackPass(s.e, io((url) => reading({ url, number: Number(url.split("/").pop()) })), { now: () => T0 + 60_000, log: () => {} });
  assert.equal(second.reported, 2, "both pull requests had news");
  const items = s.notices("thread:alpha:1");
  assert.equal(items.length, 1, "one digest per recipient per pass");
  assert.match(items[0]!.body, /2 updates on 2 pull requests/);
  assert.ok(items[0]!.body.includes(URL7) && items[0]!.body.includes(URL8));
});

test("a read that fails is not an observation: nothing is written, and the next pass asks again", async () => {
  const s = setup();
  hold(s.e, s.worker);
  const down = { read: async (): Promise<never> => Promise.reject(new Error("no machine")) };
  const first = await prFeedbackPass(s.e, down, { now: () => T0, log: () => {} });
  assert.equal(first.failed, 1);
  assert.equal(s.e.prFeedbackRecord(URL7), null, "nothing kept, so the first good read is still a baseline");
  const good = io(() => reading({ reviews: [] }));
  const second = await prFeedbackPass(s.e, good, { now: () => T0, log: () => {} });
  assert.equal(second.reported, 0, "the good read baselines rather than reporting what was already there");
});

test("a rate limit pauses the new reads and keeps every fact, then resumes by itself", async () => {
  const s = setup();
  hold(s.e, s.worker);
  let clock = T0;
  let limited = true;
  const limitedIo = {
    read: async () => {
      if (limited) return { outcome: "unavailable" as const, message: "gh: API rate limit exceeded for user ID 1. (HTTP 403)" };
      return { outcome: "available" as const, read: reading() };
    },
  };
  const pause = createGhPause({ now: () => clock });
  const first = await prFeedbackPass(s.e, limitedIo, { now: () => clock, log: () => {}, pause });
  assert.equal(first.read, 0);
  assert.equal(first.failed, 1);
  assert.equal(pause.active(), true, "GitHub's refusal starts one bounded pause");
  let attempts = 0;
  const counting = { read: async () => { attempts++; return { outcome: "available" as const, read: reading() }; } };
  const paused = await prFeedbackPass(s.e, counting, { now: () => clock + 60_000, log: () => {}, pause });
  assert.equal(attempts, 0, "nothing is read while GitHub's limit has the pause");
  assert.equal(paused.targets, 1, "the pull request is still tracked");
  clock += 16 * 60_000;
  limited = false;
  const resumed = await prFeedbackPass(s.e, counting, { now: () => clock, log: () => {}, pause });
  assert.equal(resumed.read, 1);
});

test("a merged or closed PR is forgotten, so it is not tracked for ever", async () => {
  const s = setup();
  hold(s.e, s.worker);
  const now = () => T0;
  await prFeedbackPass(s.e, io(() => reading({ reviews: [] })), { now, log: () => {} });
  assert.notEqual(s.e.prFeedbackRecord(URL7), null);
  const merged = await prFeedbackPass(s.e, io(() => reading({ state: "MERGED" })), { now: () => T0 + 60_000, log: () => {} });
  assert.equal(merged.reported, 0);
  assert.equal(s.e.prFeedbackRecord(URL7), null);
});

test("one pass reads at most its bound, oldest record first, so a long list is reached fairly", async () => {
  const s = setup();
  hold(s.e, s.worker, URL7, "env-1");
  hold(s.e, s.worker, URL8, "env-2");
  const reads: string[] = [];
  const traced = { read: async (url: string) => { reads.push(url); return { outcome: "available" as const, read: reading({ url, number: Number(url.split("/").pop()) }) }; } };
  const now = () => T0;
  const first = await prFeedbackPass(s.e, traced, { now, max: 1, log: () => {} });
  assert.deepEqual(reads, [URL7], "one read a pass");
  assert.equal(first.targets, 2, "and the list it is working through is named");
  await prFeedbackPass(s.e, traced, { now: () => T0 + 60_000, max: 1, log: () => {} });
  assert.deepEqual(reads, [URL7, URL8], "the next pass reads the one it did not");
});

test("a held project holds its reports in the inbox instead of sending them, and they go once it is released", async () => {
  const s = setup();
  hold(s.e, s.worker);
  const now = () => T0;
  await prFeedbackPass(s.e, io(() => reading({ reviews: [] })), { now, log: () => {} });
  await prFeedbackPass(s.e, io(() => reading()), { now, log: () => {} });
  s.e.setStatus("T-w1", "idle");
  const wakes = () => s.db.prepare(`SELECT state FROM inbox_wakes`).all() as { state: string }[];
  s.e.setHold("alpha", true);
  await s.e.flush();
  assert.equal(s.delivered.length, 0, "a held project's mail is not delivered: the inbox holds it, not the pass");
  assert.equal(s.notices("thread:alpha:1").length, 1, "the report is durable all the same");
  s.e.setHold("alpha", false);
  s.advance(10_000);
  await s.e.flush();
  assert.equal(s.delivered.length, 1, "released, the inbox's own wake carries it");
  assert.deepEqual(wakes().map((w) => w.state), ["sent"]);
});

test("the setting's off switch needs no reads: the pass is not called, and a stale record is forgotten", () => {
  const s = setup();
  s.e.watchAdd(s.cos, { to: "lead:alpha", pr: URL7, when: "merged", note: "merge it" });
  s.e.prFeedbackCommit(URL7, { ...freshRecord(T0), baselined: true }, null);
  assert.notEqual(s.e.prFeedbackRecord(URL7), null);
  s.e.prFeedbackClear();
  assert.equal(s.e.prFeedbackRecord(URL7), null);
});

test("a pass that started before the setting went off commits nothing", async () => {
  const s = setup();
  hold(s.e, s.worker);
  await prFeedbackPass(s.e, io(() => reading({ reviews: [] })), { now: () => T0, log: () => {} });
  const r = await prFeedbackPass(s.e, io(() => reading()), { now: () => T0 + 60_000, log: () => {}, enabled: () => false });
  assert.equal(r.reported, 0);
  assert.equal(s.notices().length, 0, "no late mail");
  const kept = s.e.prFeedbackRecord(URL7)!;
  assert.ok(!kept.reviews.includes("r1"), "the review is not marked seen by a pass that wrote nothing");
});

test("a pass stopped mid-flight commits nothing, so the next one reads the same state again", async () => {
  const s = setup();
  hold(s.e, s.worker);
  const ac = new AbortController();
  ac.abort();
  const r = await prFeedbackPass(s.e, io(() => reading()), { now: () => T0, log: () => {}, signal: ac.signal });
  assert.equal(r.read, 0);
  assert.equal(s.e.prFeedbackRecord(URL7), null);
  assert.equal(s.notices().length, 0);
});

test("a long review keeps the untrusted header and closing delimiter on every inbox part", async () => {
  const s = setup();
  hold(s.e, s.worker);
  const long = `${"Please make the retry bounded. ".repeat(400)}END`;
  await prFeedbackPass(s.e, io(() => reading({ reviews: [] })), { now: () => T0, log: () => {} });
  await prFeedbackPass(s.e, io(() => reading({ reviews: [{ ...reading().reviews[0]!, body: long }] })), { now: () => T0 + 60_000, log: () => {} });
  const item = s.notices("thread:alpha:1")[0]!;
  const agent = s.e.agentByAddress("thread:alpha:1")!;
  const parts = long.length / 4096;
  const seen: string[] = [];
  for (let part = 1; part <= Math.ceil(parts) + 4; part++) {
    let text: string;
    try {
      text = s.e.readItem(agent, item.id, part);
    } catch {
      break;
    }
    seen.push(text);
    assert.ok(text.includes(UNTRUSTED_LABEL), `part ${part} keeps the untrusted header`);
    assert.ok(text.includes(UNTRUSTED_CLOSE), `part ${part} closes with the untrusted delimiter`);
  }
  assert.ok(seen.length >= 2, "the review really was longer than one part");
  assert.ok(seen.at(-1)!.includes("END"), "and every byte of it is in the parts");
});
