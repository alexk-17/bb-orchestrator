// What waits on the owner is one list with one number. The band above the lanes, the Waiting on you column and the
// lane badges all read it, so the owner never sees three counts for one idea:
// - every open owner card is listed, wherever it hangs (a shipped task, no task, a task past the board's window);
// - owner actions still requested or accepted, prompts, deliverables in review and PRs ready to merge are listed too;
// - nothing answered, done, approved, merged or deferred is, and nothing twice;
// - per project, the count is that project's Needs you items plus its deliverables in review plus its merge-ready PRs.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardAttachments, BoardTask, NeedsYou, WorkBoard } from "../contract.ts";
import { waitingBadges, waitingCount, waitingOf, type WaitingRow } from "../app/work-board-model.ts";

const none = (): BoardAttachments => ({ threads: [], prs: [], deliverables: [], cards: [] });
const task = (id: string, project: string, column: BoardTask["column"], a: Partial<BoardAttachments> = {}): BoardTask => ({
  id, project, title: `Task ${id}`, state: column === "shipped" ? "shipped" : "open", step: null, column, derived: column, since: null, why: "", hand: null, sig: "0", ...none(), ...a,
});
type Card = BoardAttachments["cards"][number];
const bcard = (id: string, x: Partial<Card> = {}): Card => ({ id, title: `Card ${id}`, level: "person", state: "asked", askedAt: 100, ownerWaits: true, deferred: false, held: false, ...x });
type Pr = BoardAttachments["prs"][number];
const pr = (n: number, x: Partial<Pr> = {}): Pr => ({ url: `https://github.com/o/r/pull/${n}`, number: n, state: "open", checks: "passing", review: "approved", attention: null, wait: "merge", at: 300, thread: null, source: "orchestrator", ...x });
type Deliv = BoardAttachments["deliverables"][number];
const deliv = (id: string, state: string): Deliv => ({ id, title: `Deliverable ${id}`, state, rev: 1, at: 200, approvedAt: null });

const ncard = (id: string, project: string | null, askedAt = "2026-12-01T10:00:00Z") => ({ id, project, title: `Card ${id}`, askedAt }) as unknown as NeedsYou["cards"][number];
const action = (id: string, project: string, state: string, requested_at = 50) => ({ id, project, title: `Action ${id}`, state, requested_at, updated: 60 }) as unknown as NonNullable<NeedsYou["actions"]>[number];
const prompt = (id: string, address: string) => ({ id, threadId: `T-${id}`, address, title: `Prompt ${id}`, kind: "question", since: "2026-12-02T10:00:00Z", questions: [] }) as unknown as NeedsYou["interactions"][number];

function fixture(): { board: WorkBoard; needs: NeedsYou } {
  const kite = {
    slug: "kite",
    tasks: [
      task("t-shipped", "kite", "shipped", { cards: [bcard("c-on-shipped")] }),
      task("t-review", "kite", "waiting", { deliverables: [deliv("d-review", "review"), deliv("d-done", "approved")] }),
      task("t-held", "kite", "in_progress", { cards: [bcard("c-triaging", { ownerWaits: false, state: "open", level: "cos" }), bcard("c-later", { deferred: true })] }),
      task("t-only-board", "kite", "waiting", { cards: [bcard("c-board-only")] }),
    ],
    unfiled: { ...none(), cards: [bcard("c-no-task")] },
    dropped: [],
  };
  const pine = {
    slug: "pine",
    tasks: [task("t-merge", "pine", "waiting", { prs: [pr(10), pr(11, { state: "merged", wait: null })] }), task("t-ci", "pine", "in_review", { prs: [pr(12, { wait: "ci" })] })],
    unfiled: { ...none(), prs: [pr(20, { thread: "thread:pine:4" }), pr(21, { wait: "review" })] },
    dropped: [],
  };
  const needs = {
    cards: [ncard("c-on-shipped", "kite"), ncard("c-no-task", "kite"), ncard("c-past-window", "pine", "2026-11-20T10:00:00Z"), ncard("c-elsewhere", "archived")],
    deferred: [ncard("c-later", "kite")],
    actions: [action("a-open", "pine", "requested"), action("a-accepted", "kite", "accepted"), action("a-done", "kite", "done"), action("a-gone", "archived", "requested")],
    interactions: [prompt("i-thread", "thread:kite:3"), prompt("i-cos", "cos")],
    triaging: [],
    presets: [],
    badge: 0,
  } as unknown as NeedsYou;
  return { board: { now: 1000, since: 0, projects: [kite, pine] }, needs };
}

test("every open owner item on the board's projects is one row, whatever it hangs on, and nothing settled is", () => {
  const { board, needs } = fixture();
  const rows = waitingOf(board, needs);
  assert.deepEqual(rows.map((r) => r.key).sort(), [
    "action:a-accepted",
    "action:a-open",
    "card:c-board-only",
    "card:c-no-task",
    "card:c-on-shipped",
    "card:c-past-window",
    "deliverable:d-review",
    "pr:pine:https://github.com/o/r/pull/10",
    "pr:pine:https://github.com/o/r/pull/20",
    "prompt:i-thread",
  ]);
  assert.equal(new Set(rows.map((r) => r.key)).size, rows.length, "no row twice");
  const byKey = new Map(rows.map((r) => [r.key, r]));
  assert.equal(byKey.get("card:c-on-shipped")!.task, "t-shipped", "a card on a shipped task opens on that task");
  assert.equal(byKey.get("card:c-past-window")!.project, "pine", "a card on a task past the board's window keeps its project");
  assert.equal(byKey.get("card:c-past-window")!.task, null);
  assert.equal(byKey.get("prompt:i-thread")!.project, "kite", "a prompt's project comes from its address");
  assert.deepEqual(byKey.get("prompt:i-thread")!.open, { kind: "prompt", id: "i-thread", threadId: "T-i-thread" });
  assert.deepEqual([byKey.get("pr:pine:https://github.com/o/r/pull/20")!.task, byKey.get("pr:pine:https://github.com/o/r/pull/20")!.title], [null, "PR #20 is ready"], "a thread's PR filed under no task still waits on the owner's merge");
});

test("rows run Decide, Review, Do, Merge, oldest first within a kind", () => {
  const { board, needs } = fixture();
  const rows = waitingOf(board, needs);
  const kinds = rows.map((r) => r.kind);
  assert.deepEqual([...new Set(kinds)], ["decide", "review", "do", "merge"]);
  const decide = rows.filter((r) => r.kind === "decide");
  assert.equal(decide[0]!.key, "card:c-board-only", "asked at 100 ms, before every card from Needs you");
  assert.equal(decide[1]!.key, "card:c-past-window", "the oldest Needs you card next");
});

test("without Needs you read yet, the board's own owner cards still list", () => {
  const { board } = fixture();
  const keys = waitingOf(board, undefined).map((r) => r.key);
  assert.ok(keys.includes("card:c-on-shipped") && keys.includes("card:c-no-task"));
  assert.ok(!keys.includes("card:c-later"), "a deferred card is never listed");
});

/** An independent recount from the fixture's sources, not from waitingOf's rows. */
function recount(board: WorkBoard, needs: NeedsYou): Map<string, number> {
  const slugs = new Set(board.projects.map((p) => p.slug));
  const taskOf = new Map(board.projects.flatMap((p) => p.tasks.flatMap((t) => t.cards.map((c) => [c.id, p.slug] as const))));
  const n = new Map<string, number>();
  const bump = (p: string | null | undefined) => p && slugs.has(p) && n.set(p, (n.get(p) ?? 0) + 1);
  const listed = new Set(needs.cards.map((c) => c.id));
  for (const c of needs.cards) bump(taskOf.get(c.id) ?? c.project);
  for (const p of board.projects)
    for (const a of [...p.tasks, p.unfiled]) for (const c of a.cards) if (c.ownerWaits && !c.deferred && !listed.has(c.id)) bump(p.slug);
  for (const a of needs.actions ?? []) if (a.state === "requested" || a.state === "accepted") bump(a.project);
  for (const i of needs.interactions) bump(/^(?:lead|thread):([^:]+)/.exec(i.address)?.[1]);
  for (const p of board.projects) {
    for (const a of [...p.tasks, p.unfiled]) for (const d of a.deliverables) if (d.state === "review") bump(p.slug);
    for (const a of [...p.tasks, p.unfiled]) for (const x of a.prs) if (x.state === "open" && x.wait === "merge") bump(p.slug);
  }
  return n;
}

test("parity: the band, the column and the lane badges give the same number, per project and in all", () => {
  const { board, needs } = fixture();
  const rows: WaitingRow[] = waitingOf(board, needs);
  const expected = recount(board, needs);
  const badges = waitingBadges(rows);
  assert.deepEqual(Object.fromEntries(badges), Object.fromEntries(expected), "each lane badge equals its project's own items");
  const total = [...expected.values()].reduce((a, b) => a + b, 0);
  assert.equal(rows.length, total, "the band lists every row");
  assert.equal(waitingCount(rows, null), total, "the column header counts the same rows");
  for (const [slug, n] of expected) assert.equal(waitingCount(rows, slug), n, `${slug}'s column count is its badge`);
  for (const p of board.projects) for (const t of p.tasks) if (t.column === "waiting") assert.ok(rows.some((r) => r.task === t.id), `${t.id} waits on the owner, so a row names it`);
});
