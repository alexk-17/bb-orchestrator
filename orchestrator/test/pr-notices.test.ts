// PR notices say only real changes (a storage lead, 2026-11-13). PR 1100 sat at one head, conflicting,
// and still sent 45 notices that flipped between "open (conflicts)" and "open (review requested)": GitHub reads
// mergeable UNKNOWN while it recomputes after any push to the base, and bb's attention then falls through to the next
// label. Every flip was a message to the lead about nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine, type PrResult } from "../core/engine.ts";
import { readThreadPrs } from "../core/pr-links.ts";
import type { Item } from "../core/model.ts";

function setup(projectRepo?: string) {
  let clock = Date.parse("2026-11-13T18:00:00Z");
  const sent: Item[] = [];
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, {
    now: () => clock,
    projectRepo: () => projectRepo ?? null,
    async deliver(_t, _x, item) {
      sent.push(item);
      return { delivery: "sent" };
    },
    mirror: () => {},
    changed: () => {},
    log: () => {},
  });
  e.register("T-cos", "cos", null);
  e.register("T-la", "lead", "alpha");
  const w = e.register("T-w1", "thread", "alpha", "T-la");
  const notices = (to = "lead:alpha") => (db.prepare(`SELECT body FROM items WHERE kind = 'notice' AND recipient = ? ORDER BY created_at, rowid`).all(to) as { body: string }[]).map((r) => r.body);
  return { e, db, w, notices, advance: () => ++clock };
}

const URL7 = "https://github.com/o/r/pull/7";
/** A reading as bb--github-pr-status gives it; `attention` is what bb derived from the rest. */
const reading = (p: { mergeable: string | null; merge: string; review: string; checks?: string; attention: string; state?: string; queued?: boolean }): PrResult => ({
  outcome: "available",
  pullRequest: { url: URL7, number: 7, state: p.state ?? "open", attention: p.attention, checks: { state: p.checks ?? "passing" }, review: { state: p.review }, mergeability: { state: p.merge, mergeable: p.mergeable, mergeStateStatus: null }, inMergeQueue: p.queued ?? false },
});
const conflicting = reading({ mergeable: "CONFLICTING", merge: "conflicts", review: "review_requested", attention: "conflicts" });
const recomputing = reading({ mergeable: "UNKNOWN", merge: "unknown", review: "review_requested", attention: "review_requested" });
// mergeStateStatus can read BLOCKED while mergeable is still UNKNOWN: bb then says "blocked", which isn't news either
const recomputingBlocked = reading({ mergeable: "UNKNOWN", merge: "blocked", review: "review_requested", attention: "blocked" });

test("a conflicting PR whose mergeable GitHub is recomputing sends one notice, not one per flip", () => {
  const s = setup();
  for (let i = 0; i < 6; i++) {
    s.e.prSeen(s.w, "env1", conflicting);
    s.e.prSeen(s.w, "env1", i % 2 ? recomputing : recomputingBlocked);
  }
  assert.deepEqual(s.notices(), [`thread:alpha:1: PR #7 open (conflicts, review requested), checks passing ${URL7}`]);
});

test("real changes still reach the lead: review decision, checks, and a known mergeability that changed", () => {
  const s = setup();
  s.e.prSeen(s.w, "env1", conflicting);
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "UNKNOWN", merge: "unknown", review: "changes_requested", attention: "changes_requested" })), true, "a review is news, even mid-recompute");
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "UNKNOWN", merge: "unknown", review: "changes_requested", checks: "pending", attention: "changes_requested" })), true, "a push restarts the checks");
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "blocked", review: "changes_requested", attention: "changes_requested", checks: "pending" })), true, "the conflict is gone: news");
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "approved", attention: "ready_to_merge" })), true);
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "approved", attention: "merged", state: "merged" })), true);
  assert.equal(s.notices().length, 6);
});

test("no two notices in a row read the same: the text says exactly what changed", () => {
  const s = setup();
  s.e.prSeen(s.w, "env1", conflicting);
  s.e.prSeen(s.w, "env1", reading({ mergeable: "UNKNOWN", merge: "unknown", review: "changes_requested", attention: "changes_requested" }));
  s.e.prSeen(s.w, "env1", reading({ mergeable: "CONFLICTING", merge: "conflicts", review: "approved", attention: "conflicts" }));
  const n = s.notices();
  assert.equal(n.length, 3);
  for (let i = 1; i < n.length; i++) assert.notEqual(n[i], n[i - 1], `notice ${i} repeats the one before`);
  assert.match(n[1]!, /\(conflicts, changes requested\)/, "a review that lands mid-recompute still says the PR conflicts");
});

test("the first reading after the upgrade is silent: a new signature format is no news", () => {
  const s = setup();
  // a 1.2.x row: url|state|attention|checks
  s.db
    .prepare(`INSERT INTO prs (environment_id, thread_id, url, number, state, attention, checks, sig, seen_at) VALUES ('env1', 'T-w1', ?, 7, 'open', 'conflicts', 'passing', ?, 0)`)
    .run(URL7, `${URL7}|open|conflicts|passing`);
  assert.equal(s.e.prSeen(s.w, "env1", recomputing), false, "same PR, state and checks: adopted quietly");
  assert.equal(s.e.prSeen(s.w, "env1", conflicting), false, "the old row's conflict carried over");
  assert.equal(s.notices().length, 0);
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "CONFLICTING", merge: "conflicts", review: "review_requested", checks: "failing", attention: "conflicts" })), true);
});

test("ready to merge reaches the CoS even when it lands on a reading where GitHub is still recomputing", () => {
  const s = setup();
  s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "approved", checks: "pending", attention: "checks_pending" }));
  assert.equal(s.notices("cos").length, 0);
  // checks turn green while mergeable reads UNKNOWN: bb says "none", but the PR is ready, and the next known reading
  // has the same signature, so this is the only chance to tell the CoS
  s.e.prSeen(s.w, "env1", reading({ mergeable: "UNKNOWN", merge: "unknown", review: "approved", attention: "none" }));
  assert.equal(s.notices("cos").length, 1);
  assert.equal(s.e.prFor("env1")!.attention, "ready_to_merge", "the lanes show what the notice said");
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "approved", attention: "ready_to_merge" })), false);
});

test("joining the merge queue is news", () => {
  const s = setup();
  s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "approved", attention: "ready_to_merge" }));
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "approved", attention: "queued", queued: true })), true);
  assert.match(s.notices().at(-1)!, /\(mergeable, approved, queued\)/);
});

// An open PR whose only gap is its approval (2026-11-17): GitHub reads it mergeable or BLOCKED depending on when it
// recomputes, with nothing else changing, and each flip was a notice. Both words are one state, "needs approval".
const awaiting = reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "review_requested", attention: "review_requested" });
const awaitingBlocked = reading({ mergeable: "MERGEABLE", merge: "blocked", review: "review_requested", attention: "blocked" });

test("a PR missing only its approval sends one notice while GitHub flips it between mergeable and blocked", () => {
  for (const review of ["review_requested", "review_required"]) {
    const s = setup();
    for (let i = 0; i < 6; i++) {
      s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review, attention: "review_requested" }));
      s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "blocked", review, attention: "blocked" }));
    }
    assert.deepEqual(s.notices(), [`thread:alpha:1: PR #7 open (needs approval, ${review.replace(/_/g, " ")}), checks passing ${URL7}`], review);
  }
});

test("the same PR's real changes still send a notice: approved (ready to merge), conflicting, checks failing", () => {
  const s = setup();
  s.e.prSeen(s.w, "env1", awaiting);
  s.e.prSeen(s.w, "env1", awaitingBlocked);
  assert.equal(s.notices().length, 1);
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "approved", attention: "ready_to_merge" })), true, "approved: news");
  assert.equal(s.notices("cos").length, 1, "ready to merge reaches the CoS");
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "CONFLICTING", merge: "conflicts", review: "approved", attention: "conflicts" })), true, "a conflict: news");
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "CONFLICTING", merge: "conflicts", review: "approved", checks: "failing", attention: "conflicts" })), true, "checks failing: news");
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "blocked", review: "changes_requested", attention: "changes_requested" })), true, "changes requested: news");
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "approved", attention: "merged", state: "merged" })), true, "merged: news");
  assert.equal(s.notices().length, 6);
});

test("an approved, clean PR is still ready to merge, and blocked with an approval is still its own state", () => {
  const s = setup();
  s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "approved", attention: "ready_to_merge" }));
  assert.equal(s.e.prFor("env1")!.attention, "ready_to_merge");
  assert.equal(s.notices("cos").length, 1);
  assert.match(s.notices().at(-1)!, /\(mergeable, approved\)/);
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "blocked", review: "approved", attention: "blocked" })), true, "approved but blocked is something else: news");
  assert.notEqual(s.e.prFor("env1")!.attention, "ready_to_merge");
});

test("the first reading after the change is silent: a row stored with either old word for the same state is no news", () => {
  for (const word of ["mergeable", "blocked"]) {
    const s = setup();
    s.db
      .prepare(`INSERT INTO prs (environment_id, thread_id, url, number, state, attention, checks, sig, seen_at) VALUES ('env1', 'T-w1', ?, 7, 'open', ?, 'passing', ?, 0)`)
      .run(URL7, word, `v2|${URL7}|open|passing|review_requested|${word}|`);
    assert.equal(s.e.prSeen(s.w, "env1", word === "mergeable" ? awaitingBlocked : awaiting), false, `stored ${word}: rewritten quietly`);
    assert.equal(s.e.prSeen(s.w, "env1", word === "mergeable" ? awaiting : awaitingBlocked), false);
    assert.equal(s.notices().length, 0, word);
    assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "blocked", review: "review_requested", checks: "failing", attention: "blocked" })), true, "a real change after it still is news");
  }
});

test("an approval that lands while GitHub recomputes never reads as needing one, and ready waits for a known reading", () => {
  const s = setup();
  s.e.prSeen(s.w, "env1", awaiting);
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "UNKNOWN", merge: "unknown", review: "approved", attention: "none" })), true);
  assert.equal(s.notices().at(-1), `thread:alpha:1: PR #7 open (approved), checks passing ${URL7}`);
  assert.equal(s.notices("cos").length, 0, "no guess at ready while the mergeability is unknown");
  assert.equal(s.e.prSeen(s.w, "env1", reading({ mergeable: "MERGEABLE", merge: "mergeable", review: "approved", attention: "ready_to_merge" })), true);
  assert.equal(s.notices("cos").length, 1, "the next known reading tells the CoS");
});

test("confirmed terminal PR readings moot only cards whose options all depend on that open PR", () => {
  const s = setup("https://github.com/o/r");
  const lead = s.e.agentByAddress("lead:alpha")!;
  const cos = s.e.agentByAddress("cos")!;
  const input = { title: "Merge PR #7?", question: "Merge PR #7?", action: "merge" as const,
    options: [{ label: "Merge" }, { label: "Wait" }], blocks: [{ kind: "pr" as const, url: URL7 }] };
  const eligible = s.e.ask(lead, input);
  s.e.triageAskPerson(cos, eligible.id, { question: input.question, options: input.options, allowText: true });
  const reworded = s.e.ask(lead, { ...input, key: "reworded" });
  s.e.triageAskPerson(cos, reworded.id, { question: input.question, options: input.options, allowText: true,
    context: "*CoS didn't triage this within 5 min; it is as the asker wrote it.*" });
  const independent = s.e.ask(lead, { ...input, options: [{ label: "Merge" }, { label: "Wait", detail: "Post a follow-up to the team" }] });
  const implicit = s.e.ask(lead, { ...input, blocks: [] });
  const prerequisite = s.e.ask(lead, { ...input, question: "Merge PR #8 once #7 lands?" });
  const note = s.e.ask(lead, { ...input, blocks: [{ kind: "pr", url: URL7, note: "If closed, publish the proposed changelog." }] });
  const direct = s.e.ownerMessage("alpha", `Review ${URL7} even after it closes.`);
  const reviewInput = { kind: "plan" as const, title: "Re-review #7?", question: "Start one read-only re-review thread for #7?", context: "We approved an earlier head.", blocks: input.blocks,
    options: [{ label: "Go", detail: "Start the one re-review thread" }, { label: "Skip", detail: "Leave our earlier approval as it stands" }] };
  const review = s.e.ask(lead, reviewInput);
  const otherRepo = s.e.ask(lead, { ...reviewInput, question: "Start one read-only re-review thread for #7 in example/elsewhere?" });
  const otherRepoInTitle = s.e.ask(lead, { ...reviewInput, title: "Re-review #7 in example/elsewhere?" });
  assert.deepEqual(s.e.pendingPrCardUrls(), [URL7]);
  s.e.prSeen(s.w, "env1", conflicting);
  s.e.waitPrSeen({ outcome: "unavailable" });
  assert.equal(s.e.decision(eligible.id)!.state, "asked");
  const closed = reading({ mergeable: null, merge: "unknown", review: "none", attention: "closed", state: "closed" });
  s.e.waitPrSeen(closed, { requestedUrl: URL7, startedAt: s.advance() });
  s.e.prSeen(s.w, "env1", closed);
  for (const d of [eligible]) {
    assert.equal(s.e.decision(d.id)!.withdrawn?.moot, true);
    assert.equal(s.e.decision(d.id)!.answer, null);
    assert.equal(s.notices().filter((n) => n.includes(d.id) && n.includes("moot")).length, 1);
  }
  for (const d of [independent, implicit, prerequisite, note, review, otherRepo, otherRepoInTitle]) assert.equal(s.e.decision(d.id)!.state, "open");
  assert.equal(s.e.decision(reworded.id)!.state, "asked");
  assert.notEqual(s.db.prepare("SELECT state FROM items WHERE id = ?").get(direct.id)?.state, "closed");
});

test("an owner-facing bare number and another host cannot inherit a request's explicit PR identity", () => {
  const s = setup("https://github.com/o/unrelated");
  const lead = s.e.agentByAddress("lead:alpha")!;
  const cos = s.e.agentByAddress("cos")!;
  const input = { title: "Merge o/r #7?", question: "Merge o/r #7?", action: "merge" as const,
    options: [{ label: "Merge" }, { label: "Wait" }], blocks: [{ kind: "pr" as const, url: URL7 }] };
  const bare = s.e.ask(lead, input);
  s.e.triageAskPerson(cos, bare.id, { title: "Merge #7?", question: "Merge #7?", options: input.options, allowText: true });
  const other = s.e.ask(lead, { ...input, blocks: [{ kind: "pr", url: "https://code.example/o/r/pull/7" }] });
  const mixed = s.e.ask(lead, { ...input, title: "Merge PR #7?" });
  assert.deepEqual(s.e.pendingPrCardUrls(), []);
  assert.equal(s.e.decision(bare.id)!.state, "asked");
  assert.equal(s.e.decision(other.id)!.state, "open");
  assert.equal(s.e.decision(mixed.id)!.state, "open");
});

test("an unchanged open observation cancels an in-flight close before it can affect a card or wait", async () => {
  const s = setup("https://github.com/o/r");
  const lead = s.e.agentByAddress("lead:alpha")!;
  s.e.prSeen(s.w, "env1", conflicting);
  const card = s.e.ask(lead, { title: "Merge #7?", question: "Merge PR #7?", action: "merge",
    options: [{ label: "Merge" }, { label: "Wait" }], blocks: [{ kind: "pr", url: URL7 }] });
  const closed = reading({ mergeable: null, merge: "unknown", review: "none", attention: "closed", state: "closed" });
  s.advance();
  await s.e.readWaitPr(URL7, async () => {
    s.advance();
    assert.equal(s.e.prSeen(s.w, "env1", conflicting), false);
    return closed;
  });
  assert.equal(s.e.decision(card.id)!.state, "open");
  assert.equal(s.e.waitPr(URL7)?.state, "open");
});

test("retargeting a card during a read requires a new confirmation", async () => {
  const s = setup("https://github.com/o/r");
  const lead = s.e.agentByAddress("lead:alpha")!;
  const input = (number: number) => ({ title: `Merge #${number}?`, question: `Merge PR #${number}?`, action: "merge" as const,
    options: [{ label: "Merge" }, { label: "Wait" }], blocks: [{ kind: "pr" as const, url: `https://github.com/o/r/pull/${number}` }] });
  const d = s.e.ask(lead, input(8));
  const closed = reading({ mergeable: null, merge: "unknown", review: "none", attention: "closed", state: "closed" });
  s.advance();
  await s.e.readWaitPr(URL7, async () => {
    s.advance();
    s.e.ask(lead, { ...input(7), revises: d.id, why: "The decision now concerns a different PR." });
    return closed;
  });
  assert.equal(s.e.decision(d.id)!.state, "open");
  s.e.waitPrSeen(closed, { requestedUrl: URL7, startedAt: s.advance() });
  assert.equal(s.e.decision(d.id)!.withdrawn?.moot, true);
});

test("an owner-facing rewrite during a read needs a new confirmation without disturbing a covered wait", async () => {
  const s = setup("https://github.com/o/r");
  const lead = s.e.agentByAddress("lead:alpha")!;
  const cos = s.e.agentByAddress("cos")!;
  const options = [{ label: "Merge" }, { label: "Wait" }];
  const card = s.e.ask(lead, { title: "Merge #7?", question: "Merge PR #7?", action: "merge", options,
    blocks: [{ kind: "pr", url: URL7 }] });
  s.e.prSeen(s.w, "env1", conflicting);
  s.e.watchAdd(null, { to: lead.address, pr: URL7, when: "merged", note: "Check the combined result." });
  const closed = reading({ mergeable: null, merge: "unknown", review: "none", attention: "closed", state: "closed" });
  s.advance();
  await s.e.readWaitPr(URL7, async () => {
    s.advance();
    s.e.triageAskPerson(cos, card.id, { question: "Merge PR #7 now?", options, allowText: true });
    return closed;
  }, true);
  assert.equal(s.e.decision(card.id)!.state, "asked");
  s.advance();
  await s.e.readWaitPr(URL7, async () => closed, true);
  assert.equal(s.e.decision(card.id)!.withdrawn?.moot, true);
  assert.equal(s.e.waitPr(URL7)?.state, "open");
  assert.deepEqual(s.e.openWaitUrls(), [URL7]);
});

test("a confirmed live read can moot a pending card after identical environment snapshots", () => {
  const s = setup("https://github.com/o/r");
  const merged = reading({ mergeable: null, merge: "unknown", review: "none", attention: "merged", state: "merged" });
  s.e.prSeen(s.w, "env1", merged, { injected: true });
  const d = s.e.ask(s.e.agentByAddress("lead:alpha")!, { title: "Merge PR #7?", question: "Merge PR #7?", action: "merge",
    options: [{ label: "Merge" }, { label: "Wait" }], blocks: [{ kind: "pr", url: "https://github.com/O/R/pull/7" }] });
  s.e.prSeen(s.w, "env1", merged, { injected: true });
  assert.equal(s.e.decision(d.id)!.state, "open");
  s.e.prSeen(s.w, "env1", merged);
  assert.equal(s.e.decision(d.id)!.state, "open");
  s.e.waitPrSeen(merged, { requestedUrl: URL7, startedAt: s.advance() });
  assert.equal(s.e.decision(d.id)!.withdrawn?.moot, true);
});

test("a PR with no linked environment remains a candidate for the dedicated confirmation poll", async () => {
  const s = setup("https://github.com/o/r");
  const lead = s.e.agentByAddress("lead:alpha")!;
  s.e.setEnvironment(s.w.threadId, "env1");
  s.e.report(s.w, "Reviewed the change", "Findings sent to the lead.", URL7);
  const d = s.e.ask(lead, { title: "Merge PR #7?", question: "Merge PR #7?", action: "merge",
    options: [{ label: "Merge" }, { label: "Wait" }], blocks: [{ kind: "pr", url: URL7 }] });
  const result = await readThreadPrs(s.e, new Map(), [], {
    heads: async () => ({ env1: "a".repeat(40) }),
    read: async () => reading({ mergeable: null, merge: "unknown", review: "none", attention: "merged", state: "merged" }),
  }, new Map());
  assert.deepEqual(result.noHeadRef, [URL7]);
  assert.equal(s.e.decision(d.id)!.state, "open");
  assert.deepEqual(s.e.pendingPrCardUrls(), [URL7]);
});

test("a PR block names the target, and cached terminal snapshots never withdraw a fresh card", () => {
  const s = setup("https://github.com/o/other");
  const lead = s.e.agentByAddress("lead:alpha")!;
  const closed = reading({ mergeable: null, merge: "unknown", review: "none", attention: "closed", state: "closed" });
  s.e.prSeen(s.w, "env1", closed);
  const input = { title: "Merge o/r #7?", question: "Merge o/r #7?", action: "merge" as const,
    options: [{ label: "Merge" }, { label: "Wait" }], blocks: [{ kind: "pr" as const, url: URL7 }] };
  const d = s.e.ask(lead, input);
  const wrongRepo = s.e.ask(lead, { ...input, title: "Merge o/api #7?", question: "Merge PR #7?" });
  const unknownRepo = s.e.ask(lead, { ...input, title: "Merge #7?", question: "Merge PR #7?" });
  assert.deepEqual(s.e.pendingPrCardUrls(), [URL7]);
  s.e.prSeen(s.w, "env1", closed);
  assert.equal(s.e.decision(d.id)!.state, "open");
  s.e.waitPrSeen(closed, { requestedUrl: URL7, startedAt: Date.parse(d.created_at) - 1 });
  assert.equal(s.e.decision(d.id)!.state, "open");
  s.e.waitPrSeen(conflicting, { requestedUrl: URL7, startedAt: Date.parse(d.created_at) + 2 });
  assert.equal(s.e.decision(d.id)!.state, "open");
  s.e.waitPrSeen(closed, { requestedUrl: URL7, startedAt: Date.parse(d.created_at) + 1 });
  assert.equal(s.e.decision(d.id)!.state, "open");
  for (const card of [wrongRepo, unknownRepo]) assert.equal(s.e.decision(card.id)!.state, "open");
  s.e.waitPrSeen(closed, { requestedUrl: URL7, startedAt: Date.parse(d.created_at) + 3 });
  assert.equal(s.e.decision(d.id)!.withdrawn?.moot, true);
  for (const card of [wrongRepo, unknownRepo]) assert.equal(s.e.decision(card.id)!.state, "open");
});
