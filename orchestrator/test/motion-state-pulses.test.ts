import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Workstream } from "../core/workstreams.ts";
import {
  MOTION_CAPS,
  STATE_MOTION,
  isProjectLive,
  motionCss,
  pickAmberBadgeIds,
  pickAmberWorkstreamIds,
  pickFlowWorkstreamIds,
  pickLiveProjectDotSlugs,
  pickLiveRosterThreadIds,
  pulseForState,
  rosterMotionCss,
} from "../app/motion.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { RowLine } = await importTsx<typeof import("../app/row-line.tsx")>("app/row-line.tsx");
const { WorkstreamGroupedList, WorkstreamRowList } = await importTsx<typeof import("../app/workstream-lines.tsx")>(
  "app/workstream-lines.tsx",
);
const { ThreadFlow } = await importTsx<typeof import("../app/thread-flow.tsx")>("app/thread-flow.tsx");

function makeWs(id: string, over: Partial<Workstream> = {}): Workstream {
  return {
    id,
    stage: "building",
    backTo: false,
    title: `Task ${id}`,
    taskId: "t-1",
    taskTitle: "Sample workstream",
    taskColumn: "in_progress",
    threadId: `thr_${id}`,
    address: `thread:cedar-app:${id}`,
    actor: `thread ${id}`,
    pr: null,
    condition: "running",
    conditionTone: "ok",
    needsYou: false,
    blocked: false,
    failed: false,
    running: true,
    idle: false,
    itemId: null,
    scopeTaskId: null,
    since: 1000,
    ...over,
  };
}

test("pulseForState maps live, amber, and steady states cleanly", () => {
  for (const s of ["running", "working", "active", "pending", "starting", "stopping"]) {
    assert.equal(pulseForState(s), "live", `${s} should map to live`);
  }
  for (const s of ["needs you", "blocked", "failed", "error"]) {
    assert.equal(pulseForState(s), "amber", `${s} should map to amber`);
  }
  for (const s of ["ready", "ready to merge", "merged", "done", "shipped", "shipping", "approved", "idle", "waiting", "scoping", "planning", "in review", "building"]) {
    assert.equal(pulseForState(s), "none", `${s} must stay steady with no pulse`);
  }
});

test("STATE_MOTION periods stay >= 2400ms, keyframes animate transform+opacity only, and pause + reduced-motion stop all pulses", () => {
  for (const [k, ms] of Object.entries(STATE_MOTION)) {
    assert.ok(ms >= 2400, `${k} (${ms}ms) must be >= 2400ms`);
  }

  for (const [label, css] of [
    ["motionCss", motionCss],
    ["rosterMotionCss", rosterMotionCss()],
  ] as const) {
    assert.doesNotMatch(css, /:has\(/, `${label}: zero :has()`);
    for (const m of css.matchAll(/@keyframes\s+([\w-]+)\s*\{([\s\S]*?\})\s*\}/g)) {
      for (const decl of m[2]!.matchAll(/([a-z-]+)\s*:/gi)) {
        const prop = decl[1]!.toLowerCase();
        assert.ok(prop === "transform" || prop === "opacity", `${label} @keyframes ${m[1]} animated disallowed property: ${prop}`);
      }
    }
  }

  // Every Motion 2 animated target must appear under [data-motion-paused] and prefers-reduced-motion: reduce
  const pausedStart = motionCss.indexOf('[data-motion-paused] [data-desktop-projects] .p-dot[data-pulse="live"]::before');
  assert.ok(pausedStart > 0, "Motion 2 pause block exists");
  const pausedBlock = motionCss.slice(pausedStart);
  const reduceIdx = pausedBlock.indexOf("@media (prefers-reduced-motion: reduce)");
  assert.ok(reduceIdx > 0, "Motion 2 reduced-motion block exists after pause block");
  const paused = pausedBlock.slice(0, reduceIdx);
  const reduced = pausedBlock.slice(reduceIdx);

  for (const token of [
    ".p-dot[data-pulse=\"live\"]::before",
    ".p-dot[data-pulse=\"live\"]::after",
    ".tf-dot[data-live]::before",
    ".tf-dot[data-live]::after",
    "[data-status-badge=\"running\"][data-pulse=\"live\"] .sb-dot::before",
    "[data-status-badge=\"running\"][data-pulse=\"live\"] .sb-dot::after",
    ".ws-graph-item[data-pulse=\"live\"] .ws-graph-glow",
    ".ws-graph-item[data-pulse=\"live\"] .ws-graph-ring",
    ".ws-rail-flow-beam",
    ".ws-graph-flow-bead",
    "[data-status-badge=\"needs you\"][data-pulse=\"amber\"]::after",
    "[data-status-badge=\"blocked\"][data-pulse=\"amber\"]::after",
    ".p-needs-pill[data-pulse=\"amber\"]::before",
  ]) {
    assert.ok(paused.includes(token), `pause block covers ${token}`);
    assert.ok(reduced.includes(token), `reduced-motion block covers ${token}`);
  }
  assert.match(paused, /animation-play-state:\s*paused;/);
  assert.match(reduced, /--motion-dot-ring:\s*0ms;/);
  assert.match(reduced, /--motion-dot-glow:\s*0ms;/);
  assert.match(reduced, /--motion-rail-flow:\s*0ms;/);
  assert.match(reduced, /--motion-amber-pulse:\s*0ms;/);
  assert.match(reduced, /animation:\s*none;\s*opacity:\s*0;/);

  const rosterCss = rosterMotionCss();
  assert.match(rosterCss, /\[data-motion-paused\]\s+\.orch-roster-dot\[data-pulse="live"\]::before/);
  assert.match(rosterCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]*\.orch-roster-dot\[data-pulse="live"\]::after\s*\{\s*animation:\s*none;\s*opacity:\s*0;/);
});

test("MOTION_CAPS prioritize leads and newest/most important items so oldest stay static", () => {
  const agents = [
    { threadId: "t-old", address: "thread:cedar-app:1", role: "thread", status: "active" },
    { threadId: "t-mid", address: "thread:cedar-app:2", role: "thread", status: "active" },
    { threadId: "t-new", address: "thread:cedar-app:5", role: "thread", status: "active" },
    { threadId: "t-newer", address: "thread:cedar-app:6", role: "thread", status: "active" },
    { threadId: "t-idle", address: "thread:cedar-app:7", role: "thread", status: "idle" },
    { threadId: "t-lead", address: "lead:cedar-app", role: "lead", status: "active" },
  ];
  assert.deepEqual([...pickLiveRosterThreadIds(agents, false)], ["t-lead", "t-newer", "t-new", "t-mid"]);
  assert.deepEqual([...pickLiveRosterThreadIds(agents, true)], ["t-lead", "t-newer"]);

  const projects = [
    { slug: "cedar-app", lead: { threadId: "l1", status: "active" }, summary: { leadWorking: true, threads: { working: 1 } } },
    { slug: "idle-ops", lead: { threadId: "l2", status: "idle" }, summary: { leadWorking: false, threads: { working: 0 } } },
    { slug: "maple-api", lead: { threadId: "l3", status: "idle" }, summary: { leadWorking: false, threads: { working: 2 } } },
    { slug: "birch-ui", lead: { threadId: "l4", status: "active" }, summary: { leadWorking: true, threads: { working: 0 } } },
    { slug: "alder-db", lead: { threadId: "l5", status: "active" }, summary: { leadWorking: true, threads: { working: 0 } } },
    { slug: "pine-cli", lead: { threadId: "l6", status: "active" }, summary: { leadWorking: true, threads: { working: 0 } } },
  ];
  assert.equal(isProjectLive(projects[1]!), false);
  assert.deepEqual([...pickLiveProjectDotSlugs(projects, undefined, false)], ["cedar-app", "maple-api", "birch-ui", "alder-db"]);
  assert.deepEqual([...pickLiveProjectDotSlugs(projects, undefined, true)], ["cedar-app", "maple-api"]);

  const amber = pickAmberBadgeIds(
    [
      { id: "old-blk", status: "blocked", priority: 1, at: 10 },
      { id: "new-blk", status: "blocked", priority: 1, at: 50 },
      { id: "need-old", status: "needs you", priority: 2, at: 20 },
      { id: "need-new", status: "needs you", priority: 2, at: 80 },
      { id: "need-mid", status: "needs you", priority: 2, at: 40 },
      { id: "ready-1", status: "shipping", priority: 5, at: 99 },
      { id: "merged-1", status: "shipped", priority: 5, at: 99 },
    ],
    false,
  );
  assert.deepEqual([...amber], ["need-new", "need-mid", "need-old", "new-blk"]);
  assert.equal(amber.has("old-blk"), false, "oldest blocked stays static past cap");
  assert.equal(amber.has("ready-1"), false);
  assert.equal(amber.has("merged-1"), false);

  const amberPhone = pickAmberBadgeIds(
    [
      { id: "old-blk", status: "blocked", priority: 1, at: 10 },
      { id: "need-old", status: "needs you", priority: 2, at: 20 },
      { id: "need-new", status: "needs you", priority: 2, at: 80 },
    ],
    true,
  );
  assert.equal(amberPhone.size, MOTION_CAPS.pulse.phone);
  assert.deepEqual([...amberPhone], ["need-new", "need-old"]);
});

test("workstream rail flows only toward active child threads and idle children have no elbow flow", () => {
  const streams: Workstream[] = [
    makeWs("1", { running: false, idle: true, condition: "idle 5m", conditionTone: "muted", since: 10 }),
    makeWs("2", { running: true, idle: false, condition: "running", conditionTone: "ok", since: 20 }),
    makeWs("3", { running: false, idle: true, condition: "idle 9m", conditionTone: "muted", since: 5 }),
  ];
  const html = renderToStaticMarkup(h(WorkstreamGroupedList, { slug: "cedar-app", workstreams: streams })).replace(/<style[\s\S]*?<\/style>/g, "");
  const items = html.split('<div class="ws-graph-item"').slice(1);
  assert.equal(items.length, 3);

  // Row 0 (idle above active): stem carries flow down toward Row 1, no elbow bead, no dot ring
  assert.match(items[0]!, /data-ws-rail-flow="stem"/);
  assert.doesNotMatch(items[0]!, /data-ws-rail-flow-end="true"/);
  assert.doesNotMatch(items[0]!, /data-ws-rail-flow="branch"/);
  assert.doesNotMatch(items[0]!, /data-pulse="live"/);

  // Row 1 (active, last active child): stem ends at 50% + elbow bead + dot glow/ring
  assert.match(items[1]!, /data-ws-rail-flow="stem" data-ws-rail-flow-end="true"/);
  assert.match(items[1]!, /data-ws-rail-flow="branch"/);
  assert.match(items[1]!, /data-pulse="live"/);

  // Row 2 (idle below last active child): zero flow
  assert.doesNotMatch(items[2]!, /data-ws-rail-flow/);
  assert.doesNotMatch(items[2]!, /data-pulse="live"/);

  // All-idle group: zero flow anywhere
  const idleOnly = [
    makeWs("4", { running: false, idle: true, condition: "idle 3m", conditionTone: "muted" }),
    makeWs("5", { running: false, idle: false, stage: "shipping", condition: "ready to merge", conditionTone: "muted" }),
  ];
  const idleHtml = renderToStaticMarkup(h(WorkstreamGroupedList, { slug: "cedar-app", workstreams: idleOnly })).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.doesNotMatch(idleHtml, /data-ws-rail-flow/);
  assert.doesNotMatch(idleHtml, /data-pulse=/);

  // Running flow cap respected
  const manyRunning = Array.from({ length: 6 }, (_, i) => makeWs(`r${i + 1}`, { running: true }));
  assert.equal(pickFlowWorkstreamIds([manyRunning], false).size, MOTION_CAPS.pulse.desktop);
  assert.equal(pickFlowWorkstreamIds([manyRunning], true).size, MOTION_CAPS.pulse.phone);
});

test("phone pulse caps leave running and needs-you dots intact and idle building stages unmarked", () => {
  const count = MOTION_CAPS.pulse.phone + 1;
  const workstreams = [
    ...Array.from({ length: count }, (_, i) => makeWs(`run-${i}`)),
    ...Array.from({ length: count }, (_, i) => makeWs(`ask-${i}`, { running: false, needsYou: true, condition: "needs you", conditionTone: "warn" })),
    makeWs("idle", { running: false, idle: true, condition: "idle", conditionTone: "muted" }),
  ];
  const html = renderToStaticMarkup(h(WorkstreamRowList, { slug: "cedar-app", workstreams, phone: true, limit: workstreams.length })).replace(/<style[\s\S]*?<\/style>/g, "");
  for (const status of ["running", "needs you"]) {
    const badges = [...html.matchAll(new RegExp(`data-status-badge="${status}"([^>]*)>(<span class="sb-dot")?`, "g"))];
    assert.equal(badges.length, count);
    assert.equal(badges.filter(([, attrs]) => attrs!.includes("data-pulse=")).length, MOTION_CAPS.pulse.phone);
    assert.ok(badges.every(([, , dot]) => dot), status);
  }
  const stages = [...html.matchAll(/data-stage-chip="building"[^>]*>(<span class="sb-dot")?/g)];
  assert.equal(stages.length, workstreams.length);
  assert.ok(stages[0]![1]);
  assert.equal(stages.at(-1)![1], undefined);
});

test("needs-you and blocked badges pulse amber within cap while ready, merged, and done stay steady", () => {
  const streams: Workstream[] = [
    makeWs("n1", { running: false, needsYou: true, condition: "needs you", conditionTone: "warn", since: 50 }),
    makeWs("b1", { running: false, blocked: true, condition: "blocked", conditionTone: "bad", since: 40 }),
    makeWs("r1", { running: false, stage: "shipping", condition: "ready to merge", conditionTone: "muted", since: 30 }),
    makeWs("m1", { running: false, stage: "shipping", condition: "merged", conditionTone: "muted", since: 20 }),
  ];
  assert.deepEqual([...pickAmberWorkstreamIds([streams], false)], ["n1", "b1"]);
  const html = renderToStaticMarkup(h(WorkstreamRowList, { slug: "cedar-app", workstreams: streams, limit: 6 })).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.match(html, /data-status-badge="needs you"[^>]*data-pulse="amber"/);
  assert.match(html, /data-status-badge="blocked"[^>]*data-pulse="amber"/);
  assert.doesNotMatch(html, /data-status-badge="shipping"[^>]*data-pulse=/);
  assert.doesNotMatch(html, /data-status-badge="shipped"[^>]*data-pulse=/);

  const flowHtml = renderToStaticMarkup(
    h(ThreadFlow, {
      model: {
        lead: {
          address: "lead:cedar-app",
          threadId: "thr_l",
          state: "blocked",
          model: "model-a",
          outputs: [
            { id: "o1", kind: "pr-merged", label: "#10", sub: "merged", tone: "merge", waiting: false },
            { id: "o2", kind: "pr-open", label: "#11", sub: "ready", tone: "ok", waiting: false },
          ],
        },
        threads: [
          {
            address: "thread:cedar-app:1",
            num: "#1",
            threadId: "thr_1",
            title: "Finished slice",
            tooltip: null,
            state: "done",
            waitLabel: null,
            model: "model-b",
            outputs: [],
            threadDeps: [],
          },
        ],
        resolvedCount: 0,
        resolvedRecent: [],
      },
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.match(flowHtml, /data-status-badge="blocked"[^>]*data-pulse="amber"/);
  assert.doesNotMatch(flowHtml, /data-status-badge="shipped"[^>]*data-pulse=/);
  assert.doesNotMatch(flowHtml, /data-status-badge="shipping"[^>]*data-pulse=/);
});

test("RowLine renders live breathing dot for running roster agents and static dot for idle", () => {
  const base = {
    threadId: "thr_r1",
    address: "lead:cedar-app",
    role: "lead",
    project: "cedar-app",
    priority: "normal",
    mon: null,
    monType: null,
    persona: null,
    level: 5,
    form: null,
    formDex: null,
    unread: false,
    sectionId: null,
    projectId: null,
  };
  const liveHtml = renderToStaticMarkup(h(RowLine, { a: { ...base, status: "active" }, live: true }));
  assert.match(liveHtml, /class="orch-roster-dot" data-state="running" data-pulse="live"/);

  const cappedHtml = renderToStaticMarkup(h(RowLine, { a: { ...base, status: "active" }, live: false }));
  assert.match(cappedHtml, /class="orch-roster-dot" data-state="running" aria-hidden="true"/);
  assert.doesNotMatch(cappedHtml, /data-pulse="live"/);

  const idleHtml = renderToStaticMarkup(h(RowLine, { a: { ...base, status: "idle" }, live: true }));
  assert.match(idleHtml, /class="orch-roster-dot" data-state="idle" aria-hidden="true"/);
  assert.doesNotMatch(idleHtml, /data-pulse="live"/);
});
