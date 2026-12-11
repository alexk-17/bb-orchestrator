import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine, type PrResult } from "../core/engine.ts";
import { statusParams } from "../core/status.ts";
import { readBoard } from "../core/work-board.ts";
import {
  deriveWorkstreams,
  formatStageSummary,
  groupWorkstreams,
  notStartedTasks,
  type WorkstreamLane,
  type WorkstreamOwnerItem,
} from "../core/workstreams.ts";
import type { Agents, BoardTask, Projects } from "../contract.ts";

const NOW = Date.parse("2026-12-10T01:30:00Z");
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

function setupEngine() {
  const clock = { t: NOW };
  const db = new DatabaseSync(":memory:");
  const engine = new Engine(
    db as never,
    { now: () => clock.t, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} },
    { owner: "the owner", batchInbox: false },
  );
  const cos = engine.register("thr-cos", "cos", null);
  const lead = engine.register("thr-lead", "lead", "demo");
  return { clock, db, engine, cos, lead };
}

function makePr(n: number, state: string, over: { checks?: string; review?: string; attention?: string } = {}): PrResult {
  return {
    outcome: "available",
    pullRequest: {
      url: `https://github.com/example-org/demo/pull/${n}`,
      number: n,
      state,
      attention: over.attention ?? "none",
      checks: { state: over.checks ?? "passing" },
      review: { state: over.review ?? "review_required" },
      mergeability: { mergeable: "MERGEABLE", state: "clean" },
    },
  } as never;
}

function makeProject(over: Partial<Projects[number]> = {}): Projects[number] {
  return {
    slug: "voice-migration",
    priority: "normal",
    heldAt: null,
    archivedAt: null,
    mode: "active",
    lead: { address: "lead:voice-migration", threadId: "thr-lead", status: "idle", mon: null },
    threads: 0,
    openPlans: 0,
    status: {
      by: "lead:voice-migration",
      goal: "Migrate realtime voice agents",
      steps: [],
      waitingOn: { kind: "none", ref: null, label: null },
      waits: [],
      blockers: [],
      updatedAt: NOW - 15 * MIN,
    },
    monType: null,
    summary: null,
    prs: [],
    tasks: [],
    ...over,
  };
}

function makeAgent(n: number, over: Partial<Agents[number]> = {}): Agents[number] {
  return {
    threadId: `thr-${n}`,
    address: `thread:voice-migration:${n}`,
    role: "thread",
    project: "voice-migration",
    monType: null,
    priority: "normal",
    held: false,
    status: "idle",
    engineStatus: "idle",
    idleAt: NOW - 20 * MIN,
    title: `Workstream ${n}`,
    lastReport: null,
    lastReportAt: null,
    provider: "claude-code",
    mon: null,
    form: null,
    level: 1,
    xp: 0,
    xpThis: 0,
    xpNext: 100,
    model: null,
    usedTokens: null,
    contextWindow: null,
    branch: null,
    pr: null,
    unread: false,
    flags: [],
    taskId: null,
    stage: null,
    stageAt: null,
    ...over,
  };
}

function makeLane(n: number, over: Partial<Agents[number]> = {}, laneOver: Partial<WorkstreamLane> = {}): WorkstreamLane {
  const agent = makeAgent(n, over);
  const state: WorkstreamLane["state"] =
    laneOver.state ??
    (agent.status === "active"
      ? "working"
      : agent.status === "error"
        ? "blocked"
        : agent.status === "stopped" || agent.status === "archived"
          ? "released"
          : "idle");
  return { agent, state, since: agent.idleAt, activity: agent.title, wait: null, ...laneOver };
}

function makeTask(id: string, title: string, over: Partial<BoardTask> = {}): BoardTask {
  return {
    id,
    project: "voice-migration",
    title,
    state: "open",
    step: null,
    column: "in_progress",
    derived: "in_progress",
    since: null,
    why: "",
    hand: null,
    sig: "sig",
    threads: [],
    prs: [],
    deliverables: [],
    cards: [],
    ...over,
  };
}

test("engine: orch_status accepts optional planning stage, preserves stageAt, clears when omitted or done, and rejects invalid words", () => {
  const { clock, db, engine, lead } = setupEngine();
  const s1 = engine.publishStatus(
    lead,
    statusParams.parse({
      goal: "Ship voice gateway",
      steps: [
        { title: "Multi-region handoff", state: "next", stage: "planning" },
        { title: "Gateway hardening", state: "current" },
      ],
    }),
  );
  assert.equal(s1.steps[0]!.stage, "planning");
  assert.equal(s1.steps[0]!.stageAt, NOW);
  assert.equal(s1.steps[1]!.stage, undefined);

  // Board wire projects step stage and stageAt
  const board1 = readBoard(db as never, clock.t);
  const handoff = board1.projects[0]!.tasks.find((t) => t.title === "Multi-region handoff")!;
  assert.equal(handoff.step?.stage, "planning");
  assert.equal(handoff.step?.stageAt, NOW);

  // Republishing later with stage still "planning" preserves original stageAt
  clock.t += HOUR;
  const s2 = engine.publishStatus(
    lead,
    statusParams.parse({
      steps: [
        { id: s1.steps[0]!.id, title: "Multi-region handoff", state: "next", stage: "planning" },
        { id: s1.steps[1]!.id, title: "Gateway hardening", state: "current" },
      ],
    }),
  );
  assert.equal(s2.steps[0]!.stage, "planning");
  assert.equal(s2.steps[0]!.stageAt, NOW);

  // Clearing stage by omitting it, or marking step done, removes stage
  const s3 = engine.publishStatus(
    lead,
    statusParams.parse({
      steps: [
        { id: s1.steps[0]!.id, title: "Multi-region handoff", state: "current" },
        { id: s1.steps[1]!.id, title: "Gateway hardening", state: "done", stage: "planning" },
      ],
    }),
  );
  assert.equal(s3.steps[0]!.stage, undefined);
  assert.equal(s3.steps[1]!.stage, undefined);

  // Unknown stage word is refused
  assert.throws(
    () =>
      engine.publishStatus(
        lead,
        statusParams.parse({
          steps: [{ title: "Bad stage", state: "next", stage: "building" }],
        }),
      ),
    /stage "building" is not one of planning/,
  );
});

test("engine: thread orch_report sets planning word, clears automatically on a draft or open PR, and keeps it on re-reads of an already-open PR", () => {
  const { clock, db, engine, lead } = setupEngine();
  const t1 = engine.register("thr-1", "thread", "demo", lead.threadId);
  const t2 = engine.register("thr-2", "thread", "demo", lead.threadId);

  // Old callers without stage keep working unchanged
  engine.report(t1, "Finished check", "All good.", null);
  assert.equal(engine.agentByThread(t1.threadId)!.stage, null);

  // Setting planning stage via orch_report
  engine.report(t1, "Planning tenant boundary", "Drafting the plan.", null, null, "planning");
  assert.equal(engine.agentByThread(t1.threadId)!.stage, "planning");
  assert.equal(engine.agentByThread(t1.threadId)!.stageAt, NOW);

  const b1 = readBoard(db as never, clock.t);
  const bt1 = b1.projects[0]!.unfiled.threads.find((t) => t.threadId === t1.threadId)!;
  assert.equal(bt1.stage, "planning");
  assert.equal(bt1.stageAt, NOW);

  // Opening a draft PR clears the planning word automatically
  clock.t += 10 * MIN;
  engine.prSeen(t1, "env-1", makePr(4135, "draft"));
  assert.equal(engine.agentByThread(t1.threadId)!.stage, null);
  assert.equal(engine.agentByThread(t1.threadId)!.stageAt, null);

  // Back to planning while a PR is ALREADY open: re-reading that open PR keeps stage="planning"
  engine.prSeen(t2, "env-2", makePr(4102, "open", { checks: "passing", review: "review_required" }));
  clock.t += 5 * MIN;
  engine.report(t2, "Re-planning after security review", "Going back to planning.", null, null, "planning");
  assert.equal(engine.agentByThread(t2.threadId)!.stage, "planning");

  clock.t += 5 * MIN;
  engine.prSeen(t2, "env-2", makePr(4102, "open", { checks: "failing", review: "review_required" }));
  assert.equal(engine.agentByThread(t2.threadId)!.stage, "planning", "updating an already-open PR does not wipe back-to-planning");

  // Reporting a PR URL clears planning stage
  engine.report(t2, "Updated PR", "Ready again.", "https://github.com/example-org/demo/pull/4102");
  assert.equal(engine.agentByThread(t2.threadId)!.stage, null);
});

test("engine: workBoard cards carry their kind (plan vs question) on the wire", () => {
  const { clock, db, engine, cos, lead } = setupEngine();
  const s = engine.publishStatus(
    lead,
    statusParams.parse({
      goal: "Ship voice gateway",
      steps: [{ title: "Layer B permissions", state: "current" }],
    }),
  );
  const taskId = s.steps[0]!.id!;
  const planDec = engine.ask(lead, {
    title: "Plan Layer B boundary",
    question: "Approve the two-thread plan?",
    kind: "plan",
    threads: 2,
    task: taskId,
    options: [{ label: "Go", go: true }, { label: "Wait" }],
  });
  engine.triageAskPerson(cos, planDec.id, {
    question: "Approve the two-thread plan?",
    options: [{ label: "Go" }, { label: "Wait" }],
    allowText: true,
  });

  const qDec = engine.ask(lead, {
    title: "Pick timeout",
    question: "Use 30s or 60s?",
    task: taskId,
    options: [{ label: "30s" }, { label: "60s" }],
  });
  engine.triageAskPerson(cos, qDec.id, {
    question: "Use 30s or 60s?",
    options: [{ label: "30s" }, { label: "60s" }],
    allowText: true,
  });

  const board = readBoard(db as never, clock.t);
  const task = board.projects[0]!.tasks.find((t) => t.id === taskId)!;
  const planCard = task.cards.find((c) => c.id === planDec.id)!;
  const questionCard = task.cards.find((c) => c.id === qDec.id)!;
  assert.equal(planCard.kind, "plan");
  assert.equal(planCard.ownerWaits, true);
  assert.equal(questionCard.kind, "question");
});

test("deriveWorkstreams: covers all 5 stages, back-to-planning, back-to-building, failing checks staying in review, merged-while-verifying, and plan card waiting on owner", () => {
  const prUrl = (n: number) => `https://github.com/example-org/voice/pull/${n}`;
  const project = makeProject({
    status: {
      by: "lead:voice-migration",
      goal: "Migrate realtime voice agents",
      steps: [
        { id: "t-gw", title: "Gateway hardening", state: "current" },
        { id: "t-lb", title: "Layer B permissions", state: "next" },
        { id: "t-relay", title: "Realtime relay", state: "next" },
        { id: "t-bill", title: "Usage billing", state: "next" },
        { id: "t-ci", title: "Telemetry exporter", state: "next" },
        { id: "t-verify", title: "Canary rollout", state: "next" },
        { id: "t-handoff", title: "Multi-region handoff", state: "next", stage: "planning", stageAt: NOW - HOUR },
        { id: "t-plan-card", title: "Rate limiter plan", state: "next" },
        { id: "t-idle", title: "Future cleanup", state: "next" },
      ],
      waitingOn: { kind: "none", ref: null, label: null },
      waits: [],
      blockers: [],
      updatedAt: NOW - 12 * MIN,
    },
    tasks: [{ id: "st-lat", name: "Latency dashboard", planner: "thread:voice-migration:20" }],
  });

  const tasks: BoardTask[] = [
    makeTask("t-gw", "Gateway hardening", {
      threads: [
        { address: "thread:voice-migration:9", threadId: "thr-9", state: "idle", live: true },
        { address: "thread:voice-migration:13", threadId: "thr-13", state: "working", live: true },
      ],
    }),
    makeTask("t-lb", "Layer B permissions", {
      threads: [{ address: "thread:voice-migration:11", threadId: "thr-11", state: "idle", live: true, stage: "planning", stageAt: NOW - 20 * MIN }],
      prs: [{ url: prUrl(4102), number: 4102, state: "open", checks: "passing", review: "review_required", attention: "review_requested", wait: "review", at: NOW - 2 * DAY, thread: "thread:voice-migration:11", source: "orchestrator" }],
    }),
    makeTask("t-relay", "Realtime relay", {
      threads: [
        { address: "thread:voice-migration:12", threadId: "thr-12", state: "working", live: true },
        { address: "thread:voice-migration:15", threadId: "thr-15", state: "idle", live: true },
      ],
    }),
    makeTask("t-bill", "Usage billing", {
      threads: [{ address: "thread:voice-migration:14", threadId: "thr-14", state: "idle", live: true }],
    }),
    makeTask("t-ci", "Telemetry exporter", {
      threads: [{ address: "thread:voice-migration:16", threadId: "thr-16", state: "idle", live: true }],
    }),
    makeTask("t-verify", "Canary rollout", {
      threads: [{ address: "thread:voice-migration:17", threadId: "thr-17", state: "working", live: true }],
    }),
    makeTask("t-handoff", "Multi-region handoff", {
      column: "planned",
      step: { n: 7, state: "next", stage: "planning", stageAt: NOW - HOUR },
    }),
    makeTask("t-plan-card", "Rate limiter plan", {
      column: "waiting",
      cards: [{ id: "d-plan-1", title: "Plan the per-tenant rate limiter", kind: "plan", level: "person", state: "asked", askedAt: NOW - 10 * MIN, ownerWaits: true, deferred: false, held: false }],
    }),
    makeTask("t-idle", "Future cleanup", { column: "planned" }),
  ];

  const lanes: WorkstreamLane[] = [
    // Shipping + merge card waiting on owner
    makeLane(9, {
      title: "Websocket gateway: raise the per-tenant connection cap",
      taskId: "t-gw",
      pr: { url: prUrl(4098), number: 4098, state: "open", checks: "passing", review: "approved", attention: "ready_to_merge", seenAt: NOW - 14 * MIN },
    }),
    // Back to planning with existing open PR #4102
    makeLane(11, {
      title: "Layer B permission model: re-plan the tenant boundary",
      taskId: "t-lb",
      stage: "planning",
      stageAt: NOW - 20 * MIN,
      pr: { url: prUrl(4102), number: 4102, state: "open", checks: "passing", review: "review_required", attention: "review_requested", seenAt: NOW - 2 * DAY },
    }),
    // Building (live thread, no PR)
    makeLane(12, { title: "Realtime transcription relay: reconnect with resume tokens", taskId: "t-relay", status: "active", engineStatus: "active", idleAt: null }),
    // Back to building (changes requested on open PR #4131)
    makeLane(13, {
      title: "Fix the dropped first syllable when a caller speaks",
      taskId: "t-gw",
      status: "active",
      engineStatus: "active",
      idleAt: null,
      pr: { url: prUrl(4131), number: 4131, state: "open", checks: "passing", review: "changes_requested", attention: "changes_requested", seenAt: NOW - 30 * MIN },
    }),
    // In review (waiting on review)
    makeLane(14, {
      title: "Streaming billing meter: count partial audio seconds",
      taskId: "t-bill",
      pr: { url: prUrl(4127), number: 4127, state: "open", checks: "passing", review: "review_required", attention: "review_requested", seenAt: NOW - 4 * HOUR },
    }),
    // Building (draft PR #4135)
    makeLane(15, {
      title: "Voice activity detection: tune the silence threshold",
      taskId: "t-relay",
      idleAt: NOW - 6 * HOUR,
      pr: { url: prUrl(4135), number: 4135, state: "draft", checks: null, review: null, attention: null, seenAt: NOW - 6 * HOUR },
    }),
    // In review with FAILING CHECKS (must STAY in review, never step back to building!)
    makeLane(16, {
      title: "Telemetry exporter: stream latency buckets to collector",
      taskId: "t-ci",
      pr: { url: prUrl(4140), number: 4140, state: "open", checks: "failing", review: "review_required", attention: "checks_failed", seenAt: NOW - 2 * HOUR },
    }),
    // Shipping: merged PR while thread is still verifying (task not shipped)
    makeLane(17, {
      title: "Canary rollout: verify zero dropped calls after merge",
      taskId: "t-verify",
      status: "active",
      engineStatus: "active",
      idleAt: null,
      pr: { url: prUrl(4090), number: 4090, state: "merged", checks: "passing", review: "approved", attention: null, seenAt: NOW - 25 * MIN },
    }),
    // Scoping planner thread
    makeLane(20, {
      title: "Latency dashboard: scope which percentiles the on-call page shows first",
      scopeTask: { id: "st-lat", name: "Latency dashboard" },
    }),
  ];

  const mergeItem: WorkstreamOwnerItem = {
    kind: "card",
    id: "d-merge-4098",
    project: "voice-migration",
    at: NOW - 14 * MIN,
    title: "Merge the websocket gateway connection cap",
    card: {
      id: "d-merge-4098",
      rev: 1,
      kind: "question",
      project: "voice-migration",
      asker: "lead:voice-migration",
      origin: "thread:voice-migration:9",
      title: "Merge the websocket gateway connection cap",
      question: "Merge #4098?",
      context: "",
      options: [{ id: "1", label: "Merge", detail: "", recommended: true }],
      allowText: true,
      askedAt: new Date(NOW - 14 * MIN).toISOString(),
      escalated: false,
      merge: true,
      deferredUntil: null,
      deferred: false,
      returnedAt: null,
      blocks: [],
      prs: [{ url: prUrl(4098), number: 4098, state: "open", attention: "ready_to_merge", checks: "passing" }],
    },
  };

  const ws = deriveWorkstreams({ project, lanes, boardTasks: tasks, items: [mergeItem], scopeOpenedAt: new Map([["st-lat", NOW - 2 * DAY]]), now: NOW });
  const byAddr = (addr: string) => ws.find((w) => w.address === addr)!;

  // Shipping + needs you · merge
  const w9 = byAddr("thread:voice-migration:9");
  assert.equal(w9.stage, "shipping");
  assert.equal(w9.backTo, false);
  assert.equal(w9.condition, "needs you · merge");
  assert.equal(w9.conditionTone, "warn");
  assert.equal(w9.pr?.number, 4098);

  // Back to planning with existing PR #4102
  const w11 = byAddr("thread:voice-migration:11");
  assert.equal(w11.stage, "planning");
  assert.equal(w11.backTo, true);
  assert.equal(w11.condition, "said 20m ago");
  assert.equal(w11.pr?.number, 4102);

  // Back to building on changes requested
  const w13 = byAddr("thread:voice-migration:13");
  assert.equal(w13.stage, "building");
  assert.equal(w13.backTo, true);
  assert.equal(w13.condition, "running · changes asked");
  assert.equal(w13.conditionTone, "ok");

  // Building (no PR) and building (draft PR)
  const w12 = byAddr("thread:voice-migration:12");
  assert.equal(w12.stage, "building");
  assert.equal(w12.backTo, false);
  assert.equal(w12.conditionTone, "ok");

  const w15 = byAddr("thread:voice-migration:15");
  assert.equal(w15.stage, "building");
  assert.equal(w15.backTo, false);
  assert.equal(w15.pr?.draft, true);
  assert.equal(w15.condition, "idle 6h");

  // In review (waiting on review)
  const w14 = byAddr("thread:voice-migration:14");
  assert.equal(w14.stage, "in review");
  assert.equal(w14.condition, "waiting on review 4h");
  assert.equal(w14.conditionTone, "muted");

  // Failing checks STAY in review (never step back, and not a failed thread)
  const w16 = byAddr("thread:voice-migration:16");
  assert.equal(w16.stage, "in review");
  assert.equal(w16.backTo, false);
  assert.equal(w16.condition, "checks failing");
  assert.equal(w16.conditionTone, "bad");
  assert.equal(w16.failed, false);

  // Merged while thread is still verifying → shipping
  const w17 = byAddr("thread:voice-migration:17");
  assert.equal(w17.stage, "shipping");
  assert.equal(w17.backTo, false);
  assert.equal(w17.condition, "running · verifying");
  assert.equal(w17.conditionTone, "ok");

  // Lead step marked planning (no thread yet)
  const wHandoff = ws.find((w) => w.taskId === "t-handoff")!;
  assert.equal(wHandoff.stage, "planning");
  assert.equal(wHandoff.backTo, false);
  assert.equal(wHandoff.actor, "lead");
  assert.equal(wHandoff.condition, "said 1h ago");

  // Plan card waiting on owner → planning · needs you
  const wPlanCard = ws.find((w) => w.itemId === "d-plan-1")!;
  assert.equal(wPlanCard.stage, "planning");
  assert.equal(wPlanCard.condition, "needs you");
  assert.equal(wPlanCard.conditionTone, "warn");
  assert.equal(wPlanCard.needsYou, true);

  // Scoping task merged with its planner thread
  const wScope = ws.find((w) => w.scopeTaskId === "st-lat")!;
  assert.equal(wScope.stage, "scoping");
  assert.equal(wScope.actor, "planner");
  assert.equal(wScope.condition, "scope open 2d");
  assert.equal(ws.filter((w) => w.address === "thread:voice-migration:20").length, 1, "planner thread is not duplicated");

  // Priority ordering: needs you first, then blocked (failing checks), then went back, then running, then waiting, then idle
  assert.equal(ws[0]!.needsYou, true);
  assert.equal(ws[1]!.needsYou, true);
  assert.equal(ws[2]!.id, w16.id, "blocked / failing checks comes right after needs you");
  assert.equal(ws[3]!.backTo, true);
  assert.equal(ws[4]!.backTo, true);
  assert.equal(ws[ws.length - 1]!.id, w15.id, "idle comes last");

  // Stage summary & not started tasks
  assert.equal(formatStageSummary(ws), "1 scoping · 3 planning · 3 building · 2 in review · 2 shipping");
  const unstarted = notStartedTasks(tasks, ws);
  assert.deepEqual(unstarted.map((t) => t.id), ["t-idle"]);
});

test("deriveWorkstreams: excludes stopped threads with nothing open, threads on shipped tasks, and stale idle threads (>24h), and groups unfiled threads under No task", () => {
  const project = makeProject();
  const tasks: BoardTask[] = [
    makeTask("t-shipped", "Already shipped feature", {
      state: "shipped",
      column: "shipped",
      threads: [{ address: "thread:voice-migration:1", threadId: "thr-1", state: "idle", live: true }],
    }),
  ];
  const lanes: WorkstreamLane[] = [
    // Thread left on shipped task -> excluded
    makeLane(1, { taskId: "t-shipped", status: "idle", idleAt: NOW - 5 * MIN }),
    // Stopped thread with no open PR -> excluded
    makeLane(2, { status: "stopped", engineStatus: "stopped", idleAt: NOW - 5 * MIN }),
    // Idle > 24h with no open PR, not planning, not needing you -> excluded
    makeLane(3, { status: "idle", engineStatus: "idle", idleAt: NOW - 26 * HOUR }),
    // Unfiled active thread -> kept under "No task"
    makeLane(4, { title: "Investigate flaky webhook retry", status: "active", engineStatus: "active", idleAt: null, taskId: null }),
  ];

  const ws = deriveWorkstreams({ project, lanes, boardTasks: tasks, now: NOW });
  assert.deepEqual(ws.map((w) => w.address), ["thread:voice-migration:4"]);
  const groups = groupWorkstreams(ws);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.title, "No task");
  assert.equal(groups[0]!.meta, "1 thread");
});

const testPrUrl = (n: number) => `https://github.com/example-org/demo/pull/${n}`;

test("Must 1: retired board threads (live: false) on open tasks never reappear as live workstreams", () => {
  const project = makeProject();
  const tasks: BoardTask[] = [
    makeTask("t-open", "Open task with retired threads", {
      threads: [
        { address: "thread:voice-migration:1", threadId: "thr-1", state: "working", live: false },
        { address: "thread:voice-migration:2", threadId: "thr-2", state: "blocked", live: false },
        { address: "thread:voice-migration:3", threadId: "thr-3", state: "idle", live: false },
      ],
      prs: [
        { url: testPrUrl(5001), number: 5001, state: "merged", checks: "passing", review: "approved", attention: "none", wait: null, at: NOW - 10 * MIN, thread: "thread:voice-migration:3", source: "github" },
      ],
    }),
  ];
  const ws = deriveWorkstreams({ project, lanes: [], boardTasks: tasks, now: NOW });
  assert.deepEqual(ws, [], "retired threads absent from lanes must not reappear as live workstreams");
});

test("Must 2: scope plan cards from workBoard never emit unopenable needs-you workstreams", () => {
  const { db, engine, lead } = setupEngine();
  try {
    const scopeTask = engine.openTask(lead, "Pricing redesign");
    const planCard = engine.ask(lead, {
      title: "Approve pricing redesign plan",
      question: "Approve this scoping plan?",
      kind: "plan",
      scopeTask: scopeTask.id,
      options: [{ label: "Approve" }, { label: "Revise" }],
    });
    const board = readBoard(db as never, NOW);
    const boardProj = board.projects.find((p) => p.slug === "demo")!;
    const allCards = [...boardProj.tasks.flatMap((t) => t.cards), ...boardProj.unfiled.cards];
    const wired = allCards.find((c) => c.id === planCard.id);
    assert.equal(wired?.kind, "plan");
    assert.equal((wired as { scope?: boolean } | undefined)?.scope, true, "workBoard marks scope cards with scope: true");

    const project = makeProject({
      slug: "demo",
      tasks: [{ id: scopeTask.id, name: scopeTask.name, planner: null }],
    });
    const ws = deriveWorkstreams({
      project,
      lanes: [],
      boardTasks: boardProj.tasks as BoardTask[],
      unfiled: boardProj.unfiled as never,
      items: [],
      now: NOW,
    });
    assert.equal(ws.some((w) => w.itemId === planCard.id), false, "scope plan card must not emit a needs-you workstream with itemId");
    assert.deepEqual(ws.map((w) => w.stage), ["scoping"]);
  } finally {
    db.close();
  }
});

test("Must 3: a lead plan card on a task never hijacks its live thread's stage or ask, and keeps its own line", () => {
  const project = makeProject({
    prs: [
      { number: 4098, url: testPrUrl(4098), state: "open", checks: "passing", review: "approved", attention: "ready_to_merge", seenAt: NOW - 10 * MIN },
    ],
  });
  const tasks: BoardTask[] = [
    makeTask("t-gw", "Gateway hardening", {
      threads: [{ address: "thread:voice-migration:1", threadId: "thr-1", state: "idle", live: true }],
      prs: [{ url: testPrUrl(4098), number: 4098, state: "open", checks: "passing", review: "approved", attention: "ready_to_merge", wait: null, at: NOW - 10 * MIN, thread: "thread:voice-migration:1", source: "github" }],
      cards: [
        { id: "d-merge", title: "Merge PR #4098?", kind: "question", level: "person", state: "asked", askedAt: NOW - 5 * MIN, ownerWaits: true, deferred: false, held: false },
        { id: "d-plan", title: "Approve follow-up plan", kind: "plan", level: "person", state: "asked", askedAt: NOW - 3 * MIN, ownerWaits: true, deferred: false, held: false },
      ],
    }),
    makeTask("t-q", "Question task", {
      threads: [{ address: "thread:voice-migration:2", threadId: "thr-2", state: "idle", live: true }],
      cards: [
        { id: "d-q", title: "Which retry backoff?", kind: "question", level: "person", state: "asked", askedAt: NOW - 4 * MIN, ownerWaits: true, deferred: false, held: false },
        { id: "d-plan-2", title: "Approve phase 2 plan", kind: "plan", level: "person", state: "asked", askedAt: NOW - 2 * MIN, ownerWaits: true, deferred: false, held: false },
      ],
    }),
  ];
  const lanes: WorkstreamLane[] = [
    makeLane(1, {
      taskId: "t-gw",
      title: "Raise gateway cap",
      status: "idle",
      idleAt: NOW - 10 * MIN,
      pr: { url: testPrUrl(4098), number: 4098, state: "open", checks: "passing", review: "approved", attention: "ready_to_merge", seenAt: NOW - 10 * MIN },
    }),
    makeLane(2, {
      taskId: "t-q",
      title: "Implement retry backoff",
      status: "idle",
      idleAt: NOW - 5 * MIN,
    }),
  ];
  const baseCard = {
    rev: 1, project: "voice-migration", context: "", options: [{ id: "1", label: "Go", detail: "", recommended: true }],
    allowText: true, askedAt: new Date(NOW - 5 * MIN).toISOString(), escalated: false, deferredUntil: null, deferred: false, returnedAt: null, blocks: [], prs: [],
  };
  const items: WorkstreamOwnerItem[] = [
    {
      kind: "card", id: "d-merge", project: "voice-migration", at: NOW - 5 * MIN, title: "Merge PR #4098?",
      card: { ...baseCard, id: "d-merge", kind: "question", asker: "lead:voice-migration", origin: "thread:voice-migration:1", title: "Merge PR #4098?", question: "Merge?", merge: true, prs: [{ url: testPrUrl(4098), number: 4098, state: "open", attention: "ready_to_merge", checks: "passing" }] },
    },
    {
      kind: "card", id: "d-plan", project: "voice-migration", at: NOW - 3 * MIN, title: "Approve follow-up plan",
      card: { ...baseCard, id: "d-plan", kind: "plan", asker: "lead:voice-migration", origin: "lead:voice-migration", title: "Approve follow-up plan", question: "Approve?", merge: false },
    },
    {
      kind: "card", id: "d-q", project: "voice-migration", at: NOW - 4 * MIN, title: "Which retry backoff?",
      card: { ...baseCard, id: "d-q", kind: "question", asker: "lead:voice-migration", origin: "thread:voice-migration:2", title: "Which retry backoff?", question: "Backoff?", merge: false },
    },
    {
      kind: "card", id: "d-plan-2", project: "voice-migration", at: NOW - 2 * MIN, title: "Approve phase 2 plan",
      card: { ...baseCard, id: "d-plan-2", kind: "plan", asker: "lead:voice-migration", origin: "lead:voice-migration", title: "Approve phase 2 plan", question: "Approve?", merge: false },
    },
  ];

  const ws = deriveWorkstreams({ project, lanes, boardTasks: tasks, items, now: NOW });
  const t1 = ws.find((w) => w.address === "thread:voice-migration:1")!;
  assert.equal(t1.stage, "shipping");
  assert.equal(t1.condition, "needs you · merge");
  assert.equal(t1.itemId, "d-merge");

  const p1 = ws.find((w) => w.itemId === "d-plan");
  assert.ok(p1, "lead plan card d-plan keeps its own workstream line");
  assert.equal(p1.stage, "planning");
  assert.equal(p1.backTo, true);
  assert.equal(p1.condition, "needs you");

  const t2 = ws.find((w) => w.address === "thread:voice-migration:2")!;
  assert.equal(t2.stage, "building");
  assert.equal(t2.itemId, "d-q");

  const p2 = ws.find((w) => w.itemId === "d-plan-2");
  assert.ok(p2, "lead plan card d-plan-2 keeps its own workstream line");
  assert.equal(p2.stage, "planning");
});

test("Should 4: scoping task prefers st.planner over older stopped planner, never duplicates active planner, and guards released planners", () => {
  const project = makeProject({
    tasks: [
      { id: "st-1", name: "Data sources", planner: "thread:voice-migration:2" },
      { id: "st-2", name: "Stopped planner scope", planner: "thread:voice-migration:3" },
    ],
  });
  const lanes: WorkstreamLane[] = [
    makeLane(1, { status: "stopped", engineStatus: "stopped", scopeTask: { id: "st-1", name: "Data sources" }, title: "Old planner" }),
    makeLane(2, { status: "active", engineStatus: "active", idleAt: null, scopeTask: { id: "st-1", name: "Data sources" }, title: "Active planner" }),
    { ...makeLane(3, { status: "active", engineStatus: "stopped", scopeTask: { id: "st-2", name: "Stopped planner scope" }, title: "Stopping planner" }), state: "released" },
  ];
  const ws = deriveWorkstreams({ project, lanes, boardTasks: [], now: NOW });
  const st1 = ws.filter((w) => w.scopeTaskId === "st-1");
  assert.equal(st1.length, 1);
  assert.equal(st1[0]!.address, "thread:voice-migration:2");
  assert.equal(st1[0]!.condition, "running");
  assert.equal(ws.some((w) => w.address === "thread:voice-migration:2" && w.stage === "building"), false, "active planner must not duplicate as building");

  const st2 = ws.find((w) => w.scopeTaskId === "st-2")!;
  assert.equal(st2.running, false, "released planner must not show as running");
  assert.equal(st2.failed, false);
  assert.equal(st2.condition, "scope open");
});

test("Should 5: lead-declared steps[].stage='planning' survives CI/review refreshes on an already-open PR, and clears when a new PR opens", () => {
  const { clock, db, engine, lead } = setupEngine();
  try {
    clock.t = NOW - 30 * MIN;
    const st1 = engine.publishStatus(lead, statusParams.parse({
      goal: "Demo project",
      steps: [{ title: "Layer B", state: "current" }],
      update: { working_on: ["Layer B"], at: "Building Layer B", needs: "" },
    }));
    const tid = st1.steps[0]!.id!;
    const th = engine.register("thr_step_plan", "thread", "demo", lead.threadId);
    db.prepare(`INSERT INTO spawns (thread_id, plan_id, via, lead, created_at, task) VALUES (?, NULL, 'plan', ?, ?, ?)`).run(th.threadId, lead.address, NOW - 30 * MIN, tid);

    // Thread opens PR #4102 at T-25m
    clock.t = NOW - 25 * MIN;
    engine.prSeen(th, "env_step", makePr(4102, "open", { checks: "pending", review: "review_required", attention: "review_requested" }));

    // Lead marks step as back to planning at T-15m
    clock.t = NOW - 15 * MIN;
    engine.publishStatus(lead, statusParams.parse({
      goal: "Demo project",
      steps: [{ id: tid, title: "Layer B", state: "current", stage: "planning" }],
      update: { working_on: ["Layer B"], at: "Re-planning Layer B", needs: "" },
    }));

    // CI check finishes on already-open PR #4102 at T-5m (updates prs.seen_at)
    clock.t = NOW - 5 * MIN;
    engine.prSeen(th, "env_step", makePr(4102, "open", { checks: "passing", review: "review_required", attention: "review_requested" }));

    const statusAfterCi = engine.leadStatus("demo")!;
    assert.equal(statusAfterCi.steps[0]!.stage, "planning", "CI refresh on already-open PR keeps step planning");

    const project = makeProject({
      slug: "demo",
      status: statusAfterCi as never,
      prs: [{ number: 4102, url: testPrUrl(4102), state: "open", checks: "passing", review: "review_required", attention: "review_requested", seenAt: NOW - 5 * MIN }],
    });
    const tasks = readBoard(db as never, NOW).projects.find((p) => p.slug === "demo")!.tasks as BoardTask[];
    const lanes: WorkstreamLane[] = [
      {
        ...makeLane(1, {
          taskId: tid,
          title: "Layer B",
          status: "idle",
          idleAt: NOW - 15 * MIN,
          pr: { url: testPrUrl(4102), number: 4102, state: "open", checks: "passing", review: "review_required", attention: "review_requested", seenAt: NOW - 5 * MIN },
        }),
        agent: {
          ...makeLane(1, {
            taskId: tid,
            title: "Layer B",
            status: "idle",
            idleAt: NOW - 15 * MIN,
            pr: { url: testPrUrl(4102), number: 4102, state: "open", checks: "passing", review: "review_required", attention: "review_requested", seenAt: NOW - 5 * MIN },
          }).agent,
          threadId: th.threadId,
          address: th.address,
        },
      },
    ];
    const ws = deriveWorkstreams({ project, lanes, boardTasks: tasks, now: NOW });
    assert.equal(ws[0]!.stage, "planning", "deriveWorkstreams keeps back-to-planning even when pr.seenAt > step.stageAt");
    assert.equal(ws[0]!.backTo, true);

    // Opening a brand-new draft PR #4200 clears step.stage automatically
    clock.t = NOW - 2 * MIN;
    engine.prSeen(th, "env_step", makePr(4200, "draft", { checks: "pending", review: "none", attention: "none" }));
    assert.equal(engine.leadStatus("demo")!.steps[0]!.stage, undefined, "opening a new draft PR clears step.stage");
  } finally {
    db.close();
  }
});

test("groupWorkstreams counts every row in the group header and labels lead rows explicitly", () => {
  const project = makeProject({
    tasks: [{ id: "st-1", name: "Scope rate limits", planner: null }],
    prs: [
      { number: 601, url: testPrUrl(601), state: "draft", checks: "pending", review: "none", attention: "none", seenAt: NOW - 20 * MIN },
      { number: 602, url: testPrUrl(602), state: "draft", checks: "pending", review: "none", attention: "none", seenAt: NOW - 30 * MIN },
      { number: 603, url: testPrUrl(603), state: "open", checks: "passing", review: "review_required", attention: "review_requested", seenAt: NOW - 10 * MIN },
      { number: 604, url: testPrUrl(604), state: "draft", checks: "pending", review: "none", attention: "none", seenAt: NOW - 40 * MIN },
    ],
  });
  const tasks: BoardTask[] = [
    makeTask("t-mixed", "Mixed thread and lead", {
      threads: [{ address: "thread:voice-migration:9", threadId: "thr-9", state: "idle", live: true }],
      prs: [
        { url: testPrUrl(601), number: 601, state: "draft", checks: "pending", review: "none", attention: "none", wait: null, at: NOW - 20 * MIN, thread: "thread:voice-migration:9", source: "github" },
        { url: testPrUrl(602), number: 602, state: "draft", checks: "pending", review: "none", attention: "none", wait: null, at: NOW - 30 * MIN, thread: null, source: "github" },
      ],
    }),
    makeTask("t-lead-only", "Lead only PRs", {
      prs: [
        { url: testPrUrl(603), number: 603, state: "open", checks: "passing", review: "review_required", attention: "review_requested", wait: null, at: NOW - 10 * MIN, thread: null, source: "github" },
        { url: testPrUrl(604), number: 604, state: "draft", checks: "pending", review: "none", attention: "none", wait: null, at: NOW - 40 * MIN, thread: "lead:voice-migration", source: "github" },
      ],
    }),
  ];
  const lanes: WorkstreamLane[] = [
    makeLane(9, {
      taskId: "t-mixed",
      title: "Mixed worker",
      status: "idle",
      idleAt: NOW - 10 * MIN,
      pr: { url: testPrUrl(601), number: 601, state: "draft", checks: "pending", review: "none", attention: "none", seenAt: NOW - 20 * MIN },
    }),
  ];

  const ws = deriveWorkstreams({ project, lanes, boardTasks: tasks, now: NOW });
  const groups = groupWorkstreams(ws);
  const mixed = groups.find((g) => g.taskId === "t-mixed")!;
  const leadOnly = groups.find((g) => g.taskId === "t-lead-only")!;
  const scope = groups.find((g) => g.key === "scope:st-1")!;

  assert.equal(mixed.items.length, 2);
  assert.equal(mixed.meta, "1 thread · 1 lead PR");
  assert.equal(leadOnly.items.length, 2);
  assert.equal(leadOnly.meta, "2 lead PRs");
  assert.equal(scope.items.length, 1);
  assert.equal(scope.meta, "scope");
});

test("No task group labels lead PR counts explicitly (e.g. '7 lead PRs')", () => {
  const prs = Array.from({ length: 7 }, (_, i) => ({
    number: 901 + i,
    url: testPrUrl(901 + i),
    state: i < 3 ? "open" : "draft",
    checks: i < 3 ? "failing" : "pending",
    review: i < 3 ? "review_required" : "none",
    attention: i < 3 ? "checks_failed" : "none",
    seenAt: NOW - (i + 1) * HOUR,
  }));
  const project = makeProject({ prs });
  const ws = deriveWorkstreams({ project, lanes: [], boardTasks: [], now: NOW });
  const groups = groupWorkstreams(ws);
  const noTask = groups.find((g) => g.key === "no-task")!;
  assert.equal(noTask.title, "No task");
  assert.equal(noTask.meta, "7 lead PRs");

  const singleProject = makeProject({
    prs: [prs[0]!],
  });
  const singleGroups = groupWorkstreams(deriveWorkstreams({ project: singleProject, lanes: [], boardTasks: [], now: NOW }));
  assert.equal(singleGroups.find((g) => g.key === "no-task")?.meta, "1 lead PR");
});
