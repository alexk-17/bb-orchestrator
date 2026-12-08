// Plan progress is one rule the board, the project's status bar and the List all read, so the status bar never says
// "Step 2 of 8" while the board shows 4 of the 8 tasks shipped:
// - a step with a task is done when its task's column is Shipped, whatever the lead's tick says;
// - a step without a task (or whose task was dropped) is done when the lead ticked it;
// - skipped steps leave the count, and the meter fills from the left in a fixed order.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine, type PrResult } from "../core/engine.ts";
import { planBar, planOf, planWords, statusParams, type LeadStatus } from "../core/status.ts";
import { quietLine, withPlans } from "../app/command-center.ts";
import type { Projects } from "../contract.ts";

type Step = LeadStatus["steps"][number];
const steps = (...xs: [string, Step["state"], string?][]): Pick<LeadStatus, "steps"> => ({ steps: xs.map(([title, state, id]) => ({ title, state, ...(id ? { id } : {}) })) });
const cols = (m: Record<string, string>) => (id: string) => m[id] ?? null;

test("a step whose task shipped is done even while the lead's tick still says next", () => {
  const s = steps(["Schema", "done", "t-1"], ["Engine", "current", "t-2"], ["Docs", "next", "t-3"], ["Polish", "next", "t-4"]);
  const plan = planOf(s, cols({ "t-1": "shipped", "t-2": "in_review", "t-3": "shipped", "t-4": "planned" }));
  assert.equal(plan.done, 2, "Schema and Docs shipped");
  assert.equal(plan.total, 4);
  assert.deepEqual(plan.steps.map((x) => x.state), ["done", "active", "done", "next"]);
  assert.equal(planWords(plan), "2 of 4 done");
  assert.deepEqual(plan.current, { i: 1, title: "Engine" });
});

test("a lead's tick does not make a step done while its task is still open on the board", () => {
  const plan = planOf(steps(["Schema", "done", "t-1"]), cols({ "t-1": "in_progress" }));
  assert.equal(plan.done, 0, "the task's column wins over the tick");
  assert.equal(plan.steps[0]!.state, "active");
});

test("a step without a task, or whose task was dropped, counts the lead's tick", () => {
  const plan = planOf(steps(["Old", "done"], ["Gone", "done", "t-9"], ["Later", "next"]), cols({}));
  assert.deepEqual(plan.steps.map((x) => x.state), ["done", "done", "next"]);
  assert.equal(plan.done, 2);
});

test("waiting and blocked tasks show as such; skipped steps leave the count; the bar fills done, doing, held, to do", () => {
  const s = steps(["A", "next", "t-a"], ["B", "current", "t-b"], ["C", "skipped", "t-c"], ["D", "next", "t-d"], ["E", "done", "t-e"]);
  const plan = planOf(s, cols({ "t-a": "blocked", "t-b": "waiting", "t-c": "shipped", "t-d": "planned", "t-e": "shipped" }));
  assert.equal(plan.total, 4, "the skipped step is out of the denominator");
  assert.deepEqual(plan.steps.map((x) => [x.i, x.state]), [[0, "blocked"], [1, "waiting"], [3, "next"], [4, "done"]]);
  assert.deepEqual(planBar(plan), ["done", "blocked", "waiting", "next"], "ordered done, in progress, waiting or blocked, to do");
  assert.deepEqual(plan.current, { i: 1, title: "B" }, "the lead's current step, not done");
});

test("with the current step done, the step in progress is the first one under way", () => {
  const plan = planOf(steps(["A", "current", "t-a"], ["B", "next", "t-b"]), cols({ "t-a": "shipped", "t-b": "in_review" }));
  assert.deepEqual(plan.current, { i: 1, title: "B" });
  assert.equal(planWords(planOf(steps(["A", "next", "t-a"]), cols({ "t-a": "shipped" }))), "The step is done");
  assert.equal(planWords(planOf(steps(), cols({}))), "", "no steps, no words");
});

const T0 = Date.parse("2026-11-23T10:00:00Z");
const pr = (state: string, n = 7): PrResult => ({ outcome: "available", pullRequest: { url: `https://github.com/o/r/pull/${n}`, number: n, state, checks: { state: "passing" } } }) as PrResult;

test("the engine's settled columns give the same plan as the board, so the status bar agrees with the board", () => {
  const clock = { t: T0 };
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, { now: () => clock.t, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { owner: "Robin", batchInbox: false });
  const cos = e.register("T-cos", "cos", null);
  const lead = e.register("T-lead", "lead", "demo");
  const [a, b] = e.publishStatus(lead, statusParams.parse({ goal: "Ship", steps: [{ title: "Build", state: "current" }, { title: "Docs", state: "next" }] })).steps.map((x) => x.id!);
  const plan = e.ask(lead, { title: "Start?", question: "Start one thread?", options: [{ label: "Go" }, { label: "No" }], kind: "plan", threads: 1, task: b });
  e.triageAskPerson(cos, plan.id, { question: "Start one thread?", options: [], allowText: true });
  e.personAnswer(plan.id, e.decision(plan.id)!.rev, "1", null, "desktop");
  e.confirmSpawn(e.reserveSpawn(lead, plan.id), "T-1");
  e.register("T-1", "thread", "demo", "T-lead");
  e.setEnvironment("T-1", "E1");
  e.prSeen(e.agentByThread("T-1")!, "E1", pr("open"));
  e.retire("T-1");
  clock.t += 60_000;
  e.waitPrSeen(pr("merged"));
  e.settleBoard();
  const board = e.workBoard({ project: "demo" }).projects[0]!.tasks;
  assert.equal(board.find((t) => t.id === b)!.column, "shipped");
  const status = e.leadStatus("demo")!;
  assert.equal(status.steps[1]!.state, "next", "the lead hasn't ticked it");
  const cols = e.taskColumns(status.steps.map((x) => x.id!));
  const p = planOf(status, (id) => cols.get(id) ?? null);
  assert.equal(p.done, 1, "Docs counts: its task shipped");
  assert.deepEqual(p.current, { i: 0, title: "Build" });
  assert.equal(cols.get(a!), board.find((t) => t.id === a)!.column, "the settled column is the board's");
  const many = [...Array.from({ length: 40_000 }, (_, i) => `t-none-${i}`), b!];
  assert.equal(e.taskColumns(many).get(b!), "shipped", "more plan steps than SQLite binds in one statement still read");
});

test("the List's quiet line reads the same plan", () => {
  const status = { goal: "Ship", steps: [{ id: "t-1", title: "Build", state: "current" as const }, { id: "t-2", title: "Docs", state: "next" as const }], waitingOn: { kind: "none" as const, ref: null, label: null }, blockers: [], updatedAt: T0, by: "lead:demo" };
  const project = { slug: "demo", priority: "normal", heldAt: null, archivedAt: null, lead: { address: "lead:demo", threadId: "T", status: "idle", mon: null }, threads: 0, openPlans: 0, status, plan: planOf(status, cols({ "t-1": "in_progress", "t-2": "shipped" })), monType: null } as Projects[number];
  assert.equal(quietLine(project, T0), "1 of 2 done: Build");
});

test("Projects takes each project's plan from the plans read, which a task's move refreshes on its own", () => {
  const status = { goal: "Ship", steps: [{ id: "t-1", title: "Build", state: "current" as const }], waitingOn: { kind: "none" as const, ref: null, label: null }, blockers: [], updatedAt: T0, by: "lead:demo" };
  const project = { slug: "demo", status } as unknown as Projects[number];
  const shipped = planOf(status, cols({ "t-1": "shipped" }));
  assert.equal(withPlans([project], undefined)![0]!.plan, undefined, "before the plans read lands, readers fall back to the lead's ticks");
  assert.equal(withPlans([project], [{ slug: "demo", at: T0, plan: shipped }])![0]!.plan!.done, 1);
  assert.equal(withPlans([project], [])![0]!.plan, null, "no plan read for it: none");
});

test("a plan built from an older status is not paired with the newer one, so a replaced step never shows the old step's progress", () => {
  const old = { goal: "Ship", steps: [{ title: "Build", state: "done" as const }], waitingOn: { kind: "none" as const, ref: null, label: null }, blockers: [], updatedAt: T0, by: "lead:demo" };
  const now = { ...old, steps: [{ title: "Launch", state: "current" as const }], updatedAt: T0 + 60_000 };
  const project = { slug: "demo", status: now } as unknown as Projects[number];
  const stale = [{ slug: "demo", at: old.updatedAt, plan: planOf(old, () => null) }];
  assert.equal(stale[0]!.plan.done, 1);
  const plan = withPlans([project], stale)![0]!.plan;
  assert.equal(plan, null, "the stale plan is dropped");
  const shown = plan ?? planOf(now, () => null);
  assert.deepEqual([shown.done, shown.current?.title], [0, "Launch"], "the status bar falls back to the status it shows");
});
