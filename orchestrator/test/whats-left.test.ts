import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine, type PrResult } from "../core/engine.ts";
import { statusParams } from "../core/status.ts";
import { linkPr } from "../core/tasks.ts";
import { NO_REVIEWERS, readWhatsLeft, waitFor, type WaitInput } from "../core/whats-left.ts";

const T0 = Date.parse("2026-11-20T10:00:00Z");
const MIN = 60_000;
const opts = [{ label: "Go" }, { label: "Not now" }];
const url = (n: number) => `https://github.com/example-org/kite/pull/${n}`;
const reading = (n: number, state: string, more: Record<string, unknown> = {}): PrResult =>
  ({ outcome: "available", pullRequest: { url: url(n), number: n, state, checks: { state: "passing" }, ...more } }) as PrResult;

function setup() {
  const clock = { t: T0 };
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, { now: () => clock.t, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { owner: "Robin", batchInbox: false });
  const cos = e.register("T-cos", "cos", null);
  const leads = Object.fromEntries(["kite-app", "pine-api", "fjord-mobile"].map((p, i) => [p, e.register(`T-lead-${i}`, "lead", p)]));
  const plan = (project: string, steps: string[], extra: Record<string, unknown> = {}) =>
    e.publishStatus(leads[project]!, statusParams.parse({ goal: `${project} this week`, steps: steps.map((title, i) => ({ title, state: i ? "next" : "current" })), ...extra })).steps.map((s) => s.id!);
  const link = (n: number, task: string) => linkPr(db, url(n), task, "report", null, clock.t);
  const seen = (n: number, state: string, more: Record<string, unknown> = {}) => e.waitPrSeen(reading(n, state, more));
  const read = (projects: string[], since: number | null = null, reviewers = NO_REVIEWERS) => readWhatsLeft(db, { projects, since: new Map(since === null ? [] : projects.map((p) => [p, since])), reviewers });
  return { e, db, cos, leads, clock, plan, link, seen, read, at: (m: number) => (clock.t = T0 + m * MIN) };
}

const base: WaitInput = { state: "open", checks: "passing", review: null, attention: null, cards: [], declared: [], requested: null };
const kind = (p: Partial<WaitInput>) => waitFor({ ...base, ...p });

test("an owner card about the PR comes first: the owner, not CI or a reviewer, holds it", () => {
  const w = kind({ cards: [{ id: "d-1", title: "Merge #7?" }], checks: "pending", review: "review_required" });
  assert.deepEqual(w, { kind: "owner", who: [], detail: "Merge #7?", card: "d-1" });
});

test("a draft, failing checks, conflicts and changes requested wait on the PR's own thread or CI, never on a reviewer", () => {
  assert.deepEqual([kind({ state: "draft", review: "review_required" }).kind, kind({ state: "draft" }).detail], ["thread", "draft"]);
  const failing = kind({ checks: "failing", review: "review_required" });
  assert.deepEqual([failing.kind, failing.detail], ["ci", "failing"], "failing checks with a review pending read CI failing, not review");
  assert.deepEqual(kind({ attention: "checks_failed" }).detail, "failing");
  assert.deepEqual([kind({ checks: "pending", attention: "ready_to_merge" }).kind, kind({ checks: "pending" }).detail], ["ci", "running"]);
  assert.deepEqual([kind({ attention: "conflicts", review: "review_required" }).kind, kind({ attention: "conflicts" }).detail], ["thread", "conflicts"]);
  assert.deepEqual([kind({ review: "changes_requested" }).kind, kind({ review: "changes_requested" }).detail], ["thread", "changes requested"]);
});

test("ready to merge waits on the owner", () => {
  assert.deepEqual(kind({ attention: "ready_to_merge" }), { kind: "owner", who: [], detail: "ready to merge", card: null });
});

test("a review names only people asked: GitHub's requested reviewers and the reviewer a lead declared on that PR", () => {
  const both = kind({ review: "review_required", requested: ["ari-dev"], declared: [{ kind: "colleague", label: "Final look", who: "Bo" }] });
  assert.deepEqual([both.kind, both.who, both.detail], ["review", ["ari-dev", "Bo"], null]);
  const asked = kind({ review: "review_required", requested: [] });
  assert.deepEqual([asked.who, asked.detail], [[], "nobody requested"], "GitHub read it and nobody is requested: say so");
  const unread = kind({ review: "review_required", requested: null });
  assert.deepEqual([unread.who, unread.detail], [[], "reviewer not known"], "no read covers it: unknown, never a guess");
  assert.equal(kind({ review: "review_required", declared: [{ kind: "thread", label: "x", who: "thread:kite-app:3" }] }).who.length, 0, "a thread wait names no reviewer");
});

test("a lead's QA wait on the PR beats its review; any other declared wait shows in the lead's words; else nothing known", () => {
  const qa = kind({ review: "review_required", declared: [{ kind: "qa", label: "Slot run tonight", who: "qa-lead" }] });
  assert.deepEqual([qa.kind, qa.who, qa.detail], ["qa", ["qa-lead"], "Slot run tonight"]);
  const said = kind({ review: "approved", declared: [{ kind: "deploy", label: "Test env booking", who: null }] });
  assert.deepEqual([said.kind, said.detail], ["declared", "Test env booking"]);
  assert.deepEqual(kind({ review: "approved" }), { kind: "unknown", who: [], detail: null, card: null });
  assert.deepEqual(kind({ state: null }).detail, "not read yet");
});

test("the focus lists only its projects' open PRs, one row per PR, each with its wait", () => {
  const s = setup();
  const [k1, k2] = s.plan("kite-app", ["Login form", "Search box"]);
  const [p1] = s.plan("pine-api", ["Usage export"]);
  const [f1] = s.plan("fjord-mobile", ["Offline mode"]);
  s.link(1, k1!);
  s.link(2, k2!);
  s.link(3, p1!);
  s.link(4, f1!);
  s.link(3, k2!);
  s.seen(1, "open", { checks: { state: "pending" } });
  s.seen(2, "open", { review: { state: "review_required" }, attention: "review_requested" });
  s.seen(3, "open", { attention: "ready_to_merge" });
  s.seen(4, "open", { checks: { state: "failing" } });
  const left = s.read(["kite-app", "pine-api"]);
  assert.deepEqual(left.focus, ["kite-app", "pine-api"]);
  assert.deepEqual(
    left.open.map((p) => [p.number, p.wait.kind, p.wait.detail]),
    [
      [1, "ci", "running"],
      [2, "review", "reviewer not known"],
      [3, "owner", "ready to merge"],
    ],
    "fjord-mobile's PR is out of the focus; #3 on two tasks is one row",
  );
  assert.deepEqual(left.open.find((p) => p.number === 3)!.projects, ["kite-app", "pine-api"]);
  assert.deepEqual(s.read(["fjord-mobile"]).open.map((p) => p.number), [4]);
});

test("an archived or unknown project drops out of the focus; an empty focus lists nothing", () => {
  const s = setup();
  const [k1] = s.plan("kite-app", ["Login form"]);
  s.link(1, k1!);
  s.seen(1, "open");
  s.db.prepare(`UPDATE projects SET archived_at = ? WHERE slug = 'kite-app'`).run(T0);
  const left = s.read(["kite-app", "no-such-project"]);
  assert.deepEqual([left.focus, left.open], [[], []]);
});

test("a merge moves the PR from the open list to the merged line, timed by the merge, not by later readings", () => {
  const s = setup();
  const [k1, k2] = s.plan("kite-app", ["Login form", "Search box"]);
  s.link(1, k1!);
  s.link(2, k2!);
  s.seen(1, "open");
  s.seen(2, "merged");
  s.at(30);
  const looked = s.clock.t;
  s.at(40);
  assert.deepEqual(s.read(["kite-app"], looked).merged, [], "#2 merged before the last look");
  s.seen(1, "merged");
  const mergedAt = s.clock.t;
  s.at(90);
  s.seen(1, "merged", { checks: { state: "pending" } });
  const left = s.read(["kite-app"], looked);
  assert.deepEqual(left.open, []);
  assert.deepEqual(left.merged.map((m) => [m.number, m.mergedAt, m.task?.title]), [[1, mergedAt, "Login form"]]);
  assert.deepEqual(s.read(["kite-app"], s.clock.t).merged, [], "after the next look it has gone");
  assert.deepEqual(s.read(["kite-app"], null).merged, [], "no look yet: no merged line");
});

test("a closed PR leaves the list; a linked PR never read yet stays, as not read", () => {
  const s = setup();
  const [k1] = s.plan("kite-app", ["Login form"]);
  s.link(1, k1!);
  s.link(2, k1!);
  s.seen(1, "closed");
  assert.deepEqual(s.read(["kite-app"]).open.map((p) => [p.number, p.wait.detail]), [[2, "not read yet"]]);
});

test("the owner's open card with the PR's block and a lead's declared reviewer reach the PR's row", () => {
  const s = setup();
  const [k1, k2] = s.plan("kite-app", ["Login form", "Search box"]);
  s.link(1, k1!);
  s.link(2, k2!);
  s.seen(1, "open", { attention: "ready_to_merge" });
  s.seen(2, "open", { review: { state: "review_required" } });
  const q = s.e.ask(s.leads["kite-app"]!, { title: "Merge #1?", question: "Merge #1?", options: opts, task: k1, blocks: [{ kind: "pr", url: url(1) }] });
  s.e.triageAskPerson(s.cos, q.id, { question: "Merge #1?", options: opts, allowText: true });
  s.plan("pine-api", ["Usage export"], { waiting_on: [{ kind: "lead", ref: url(2), label: "Grade for #2", who: "pine-api" }] });
  const reviewers = { at: s.clock.t, byUrl: new Map([[url(2), ["ari-dev"]]]) };
  const rows = s.read(["kite-app"], null, reviewers).open;
  assert.deepEqual(rows.map((p) => [p.number, p.wait.kind, p.wait.card ?? p.wait.who]), [
    [1, "owner", q.id],
    [2, "review", ["ari-dev", "pine-api"]],
  ]);
  s.e.personAnswer(q.id, s.e.decision(q.id)!.rev, "1", null, "desktop");
  assert.deepEqual(s.read(["kite-app"]).open[0]!.wait.detail, "ready to merge", "an answered card no longer holds it");
});

test("a lead's orch_status wait of kind qa on a PR shows the PR as waiting on QA, named; the same wait on another PR doesn't", () => {
  const s = setup();
  const [k1, k2] = s.plan("kite-app", ["Login form", "Search box"], { waiting_on: [{ kind: "qa", ref: url(1), label: "Slot run tonight", who: "pine-api" }] });
  s.link(1, k1!);
  s.link(2, k2!);
  s.seen(1, "open", { review: { state: "review_required" } });
  s.seen(2, "open", { review: { state: "review_required" } });
  const rows = s.read(["kite-app"]).open;
  assert.deepEqual(rows.map((p) => [p.number, p.wait.kind, p.wait.who, p.wait.detail]), [
    [1, "qa", ["pine-api"], "Slot run tonight"],
    [2, "review", [], "reviewer not known"],
  ]);
  assert.equal(s.e.publishStatus(s.leads["kite-app"]!, statusParams.parse({ waiting_on: { kind: "QA", ref: url(1) } })).waits?.[0]?.kind, "qa", "the kind is read as leads write it");
});


test("explicit owner, CI and QA waits beat merge readiness and unread state", () => {
  for (const wait of ["owner", "ci", "qa"] as const) {
    const declared = [{ kind: wait, who: "Robin", label: "Next slot" }];
    for (const facts of [{ attention: "ready_to_merge" }, { state: null }]) {
      assert.deepEqual(kind({ ...facts, declared }), { kind: wait, who: ["Robin"], detail: "Next slot", card: null });
    }
  }
});

test("a PR wait can name the reviewer", () => {
  const wait = kind({ review: "review_required", declared: [{ kind: "pr", label: null, who: "ari-dev" }] });
  assert.deepEqual(wait.who, ["ari-dev"]);
});

test("a claim owns the PR even when an older mention is the only project in focus", () => {
  const s = setup();
  const [kite] = s.plan("kite-app", ["Release notes"]);
  const [pine] = s.plan("pine-api", ["Export"]);
  linkPr(s.db, url(1), kite!, "deliverable", "lead:kite-app", s.clock.t);
  s.at(1);
  linkPr(s.db, url(1), pine!, "report", "thread:pine-api:1", s.clock.t);
  assert.deepEqual(s.read(["kite-app"]).open, []);
  const [pr] = s.read(["kite-app", "pine-api"]).open;
  assert.deepEqual([pr?.project, pr?.task?.id], ["pine-api", pine]);
});


test("the focus includes live Unfiled PRs, once per URL", () => {
  const s = setup();
  const [task] = s.plan("kite-app", ["Build"]);
  const t = s.e.register("T-9", "thread", "kite-app", "T-lead-0");
  s.e.setEnvironment("T-9", "E9");
  s.e.prSeen(t, "E9", reading(12, "open"));
  const board = s.e.workBoard({ project: "kite-app" });
  assert.deepEqual(board.projects[0]?.unfiled.prs.map((p) => p.number), [12]);
  assert.deepEqual(s.read(["kite-app"]).open.map((p) => [p.number, p.task]), [[12, null]]);
  s.link(12, task!);
  assert.deepEqual(s.read(["kite-app"]).open.map((p) => [p.number, p.task?.id]), [[12, task]]);
  s.e.prSeen(t, "E9", reading(13, "draft"));
  s.e.retire("T-9");
  assert.deepEqual(s.read(["kite-app"]).open.map((p) => p.number), [12]);
});

test("an archived claimant leaves the live project’s PR visible", () => {
  const s = setup();
  const [kite] = s.plan("kite-app", ["Build"]);
  const [pine] = s.plan("pine-api", ["Export"]);
  linkPr(s.db, url(1), kite!, "report", "thread:kite-app:1", s.clock.t);
  s.at(1);
  linkPr(s.db, url(1), pine!, "report", "thread:pine-api:1", s.clock.t);
  s.seen(1, "open");
  assert.deepEqual(s.read(["pine-api"]).open, []);
  s.db.prepare("UPDATE projects SET archived_at = ? WHERE slug = ?").run(s.clock.t, "kite-app");
  assert.deepEqual(s.read(["pine-api"]).open.map((p) => [p.url, p.project, p.task?.id]), [[url(1), "pine-api", pine]]);
});

test("archiving a project clears its declared wait on another project’s PR", () => {
  const s = setup();
  const [kite] = s.plan("kite-app", ["Build"]);
  s.plan("pine-api", ["Release"], { waiting_on: { kind: "qa", ref: url(1), label: "Next slot" } });
  s.link(1, kite!);
  s.seen(1, "open", { attention: "ready_to_merge" });
  assert.equal(s.read(["kite-app"]).open[0]?.wait.kind, "qa");
  s.db.prepare("UPDATE projects SET archived_at = ? WHERE slug = ?").run(s.clock.t, "pine-api");
  assert.equal(s.read(["kite-app"]).open[0]?.wait.detail, "ready to merge");
});

test("an Unfiled PR moves to its project’s merged line and stays attributed after retirement", () => {
  const s = setup();
  const holder = s.e.register("T-9", "thread", "kite-app", "T-lead-0");
  s.e.setEnvironment(holder.threadId, "E9");
  s.e.prSeen(holder, "E9", reading(12, "open"));
  assert.deepEqual(s.read(["kite-app"]).open.map((p) => [p.url, p.task]), [[url(12), null]]);
  const since = s.at(1);
  const mergedAt = s.at(2);
  s.e.prSeen(holder, "E9", reading(12, "merged"));
  const expected = [[url(12), "kite-app", null, mergedAt]];
  const merged = () => s.read(["kite-app"], since).merged.map((p) => [p.url, p.project, p.task, p.mergedAt]);
  assert.deepEqual(s.read(["kite-app"], since).open, []);
  assert.deepEqual(merged(), expected);
  s.e.retire(holder.threadId);
  s.db.prepare("DELETE FROM prs WHERE thread_id = ?").run(holder.threadId);
  assert.deepEqual(merged(), expected);
  assert.deepEqual(s.read(["pine-api"], since).merged, []);
  assert.deepEqual(s.read(["kite-app"], s.at(3)).merged, []);
});

test("an Unfiled holder beats a release packet mention, and a filed claim beats the holder", () => {
  const s = setup();
  const [packet] = s.plan("kite-app", ["Release packet"]);
  const [claimed] = s.plan("fjord-mobile", ["Build"]);
  linkPr(s.db, url(12), packet!, "deliverable", "lead:kite-app", s.clock.t);
  const holder = s.e.register("T-9", "thread", "pine-api", "T-lead-1");
  s.e.setEnvironment(holder.threadId, "E9");
  s.at(1);
  s.e.prSeen(holder, "E9", reading(12, "open"));
  assert.deepEqual(s.read(["pine-api"]).open.map((p) => [p.url, p.project, p.task]), [[url(12), "pine-api", null]]);
  assert.deepEqual(s.read(["kite-app"]).open, []);
  assert.deepEqual(s.read(["kite-app", "pine-api"]).open.map((p) => p.project), ["pine-api"]);
  linkPr(s.db, url(12), claimed!, "report", "thread:fjord-mobile:1", s.clock.t);
  assert.deepEqual(s.read(["kite-app", "pine-api"]).open, []);
  assert.deepEqual(s.read(["fjord-mobile"]).open.map((p) => p.task?.id), [claimed]);
});
