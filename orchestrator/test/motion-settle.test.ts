// Why: pin Motion 5 settle moments so items settle once on a live completion, respect MOTION_CAPS, and never settle on first load, no-op refetch, reverse transition, reduced motion, or pause.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h, useRef } from "react";
import type { Workstream } from "../core/workstreams.ts";
import {
  MOTION,
  MOTION_CAPS,
  SETTLE_MOTION,
  SETTLE_MOTION_CAPS,
  didTransitionToSettled,
  isSettledState,
  motionCss,
  pickNewlySettledIds,
  resetActiveSettlesForTest,
  settleMotionCss,
  settledKind,
  useSettleIds,
} from "../app/motion.ts";
import { installDom } from "./mini-dom.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { WorkstreamRowList } = await importTsx<typeof import("../app/workstream-lines.tsx")>("app/workstream-lines.tsx");
const { ThreadFlow } = await importTsx<typeof import("../app/thread-flow.tsx")>("app/thread-flow.tsx");
const { DesktopProjects } = await importTsx<typeof import("../app/desktop-projects.tsx")>("app/desktop-projects.tsx");
const { ProjectExpandBody } = await importTsx<typeof import("../app/project-expand.tsx")>("app/project-expand.tsx");
const { DeliverableCard } = await importTsx<typeof import("../app/deliverables.tsx")>("app/deliverables.tsx");
const { PrChip } = await importTsx<typeof import("../app/agent-bits.tsx")>("app/agent-bits.tsx");

const NOW = Date.parse("2026-12-10T12:00:00.000Z");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fakeWorkstream(id: string, over: Partial<Workstream> = {}): Workstream {
  return {
    id,
    stage: "building",
    backTo: false,
    title: `Synthetic stream ${id}`,
    taskId: null,
    taskTitle: null,
    taskColumn: null,
    threadId: `thr-synth-${id}`,
    address: `thread:cedar-loom:${id}`,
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

function fakeProject(slug: string, prState: "open" | "merged" = "open") {
  return {
    slug,
    priority: "normal",
    heldAt: null,
    archivedAt: null,
    mode: "active",
    lead: { address: `lead:${slug}`, threadId: `thr-lead-${slug}`, status: "idle", mon: null, persona: null },
    threads: 1,
    openPlans: 0,
    monType: null,
    status: {
      goal: `Synthetic goal for ${slug}`,
      steps: [
        { id: "s1", title: "Step one", state: "done" as const },
        { id: "s2", title: "Step two", state: "current" as const },
      ],
      waitingOn: [],
      blockers: [],
      update: { workingOn: [], at: `Working on ${slug}`, needs: "", updateAt: NOW - 60_000 },
      updatedAt: NOW - 60_000,
    },
    summary: {
      motion: "moving" as const,
      threads: { working: 0, total: 1 },
      leadWorking: false,
      needsYou: null,
      blockers: [],
      statusOutOfDate: false,
      done: null,
      last: null,
      leadIdleSince: NOW - 300_000,
      waits: [],
      staleWaits: [],
    },
    prs: [
      {
        number: 42,
        url: `https://example.invalid/org/${slug}/pull/42`,
        state: prState,
        checks: "passing",
        review: prState === "merged" ? "approved" : null,
        attention: null,
      },
    ],
    handedOff: [],
  };
}

function fakeDeliverable(id: string, state: "review" | "approved" | "changes") {
  return {
    id,
    project: "cedar-loom",
    lead: "lead:cedar-loom",
    leadMon: null,
    leadPersona: null,
    title: `Synthetic deliverable ${id}`,
    summary: "Synthetic deliverable summary",
    state,
    rev: 1,
    updatedAt: NOW - 60_000,
    revisions: [
      {
        rev: 1,
        at: NOW - 60_000,
        summary: "Synthetic revision summary",
        points: [],
        blocks: [],
        prs: [],
        proof: [],
      },
    ],
    feedback: [],
    next: null,
    withdrawn: null,
    scope: false,
    scopeTask: null,
    board: null,
  };
}

test("settleMotionCss stays in 600-900ms, uses transform/opacity and theme tokens only, aligns borders, and stops under pause and reduced-motion", () => {
  assert.ok(SETTLE_MOTION.glowMs >= 600 && SETTLE_MOTION.glowMs <= 900, `glowMs (${SETTLE_MOTION.glowMs}) must be 600-900ms`);
  assert.ok(SETTLE_MOTION.badgeMs > 0 && SETTLE_MOTION.badgeMs <= SETTLE_MOTION.glowMs);
  assert.equal(SETTLE_MOTION.ease, MOTION.ease);
  assert.deepEqual(SETTLE_MOTION_CAPS.settle, MOTION_CAPS.finish);

  assert.ok(motionCss.includes(settleMotionCss), "settleMotionCss is composed into motionCss");
  assert.doesNotMatch(settleMotionCss, /:has\(/);
  assert.doesNotMatch(settleMotionCss, /(?<![\w&/-])#(?:[0-9a-fA-F]{3,8})|\brgba?\(|\boklch\(/);

  for (const m of settleMotionCss.matchAll(/@keyframes\s+([\w-]+)\s*\{([\s\S]*?\})\s*\}/g)) {
    for (const decl of m[2]!.matchAll(/([a-z-]+)\s*:/gi)) {
      const prop = decl[1]!.toLowerCase();
      assert.ok(prop === "transform" || prop === "opacity", `@keyframes ${m[1]} disallowed property: ${prop}`);
    }
  }

  assert.match(settleMotionCss, /border-radius:\s*inherit;/);
  assert.match(settleMotionCss, /\[data-slot="card"\]\[data-settle="row"\]::before[\s\S]*inset:\s*-1px;/);
  assert.match(settleMotionCss, /\[data-thread-flow\]\[data-phone="true"\]\s+\.tf-node\[data-settle="row"\]::before[\s\S]*inset:\s*0;/);
  assert.match(settleMotionCss, /scale\(\.96\)/);

  const pausedIdx = settleMotionCss.indexOf("[data-motion-paused]");
  const reducedIdx = settleMotionCss.indexOf("@media (prefers-reduced-motion: reduce)");
  assert.ok(pausedIdx >= 0 && reducedIdx > pausedIdx);

  const paused = settleMotionCss.slice(pausedIdx, reducedIdx);
  const reduced = settleMotionCss.slice(reducedIdx);
  for (const [name, block] of [
    ["paused", paused],
    ["reduced", reduced],
  ] as const) {
    assert.match(block, /--motion-settle-glow:\s*0ms;/, `${name} zeroes glow`);
    assert.match(block, /--motion-settle-badge:\s*0ms;/, `${name} zeroes badge`);
    assert.match(block, /\[data-settle="row"\]::before[\s\S]*animation:\s*none;\s*opacity:\s*0;/, `${name} disables row glow`);
    assert.match(block, /\[data-settle="badge"\][\s\S]*animation:\s*none;/, `${name} disables badge settle`);
  }
});

test("settled state classifier and transition helpers ignore initial sight, no-ops, and reverse changes while capping bursts", () => {
  for (const s of ["merged", "shipped", "done", "approved", "PR #12 · merged", "Approved"]) {
    assert.equal(isSettledState(s), true, `${s} is settled`);
  }
  for (const s of ["running", "building", "in review", "shipping", "ready to merge", "changes asked", "not merged", "unapproved", "", null, undefined]) {
    assert.equal(isSettledState(s), false, `${String(s)} is not settled`);
  }

  assert.equal(settledKind("PR #12 · merged"), "merged");
  assert.equal(didTransitionToSettled(undefined, "merged"), false);
  assert.equal(didTransitionToSettled("merged", "merged"), false);
  assert.equal(didTransitionToSettled("PR #12 · merged", "PR #12 · merged · 2m"), false);
  assert.equal(didTransitionToSettled("merged", "open"), false);
  assert.equal(didTransitionToSettled("running", "done"), true);
  assert.equal(didTransitionToSettled("in review", "approved"), true);
  assert.equal(didTransitionToSettled("approved", "merged"), true);

  const prev = new Map<string, string | null>([
    ["a", "running"],
    ["b", "running"],
    ["c", "running"],
    ["d", "running"],
    ["e", "merged"],
  ]);
  const next = [
    { id: "a", state: "merged" },
    { id: "b", state: "shipped" },
    { id: "c", state: "done" },
    { id: "d", state: "approved" },
    { id: "e", state: "merged" },
    { id: "new-item", state: "merged" },
  ];
  assert.deepEqual(pickNewlySettledIds(prev, next, false), ["a", "b", "c"]);
  assert.deepEqual(pickNewlySettledIds(prev, next, true), ["a", "b"]);
  assert.deepEqual(pickNewlySettledIds(prev, next, false, 2), ["a"]);
});

test("settles once on a live change across workstreams, thread flow, project card/stage track, deliverables, and PR badges, and never on first load, no-op refetch, reverse change, pause, or reduced motion", async () => {
  const dom = installDom({ width: 1440 });
  Object.defineProperty(dom.doc, "hidden", { get: () => dom.doc.visibilityState === "hidden", configurable: true });
  resetActiveSettlesForTest();
  try {
    const wsInitial = [
      fakeWorkstream("w1", { stage: "shipping", condition: "merged", conditionTone: "muted", running: false }),
      fakeWorkstream("w2", { stage: "building", condition: "running", conditionTone: "ok", running: true }),
    ];
    const wsView = dom.mount(h(WorkstreamRowList, { slug: "cedar-loom", workstreams: wsInitial, limit: 5 }));
    assert.equal(wsView.container.querySelectorAll("[data-settle]").length, 0, "first load never settles");

    wsView.rerender(h(WorkstreamRowList, { slug: "cedar-loom", workstreams: [...wsInitial], limit: 5 }));
    assert.equal(wsView.container.querySelectorAll("[data-settle]").length, 0, "no-op refetch never settles");

    const wsSettled = [
      wsInitial[0]!,
      fakeWorkstream("w2", { stage: "shipping", condition: "shipped", conditionTone: "muted", running: false }),
    ];
    wsView.rerender(h(WorkstreamRowList, { slug: "cedar-loom", workstreams: wsSettled, limit: 5 }));
    assert.equal(wsView.container.querySelector('[data-workstream="w1"]')?.getAttribute("data-settle"), null);
    assert.equal(wsView.container.querySelector('[data-workstream="w2"]')?.getAttribute("data-settle"), "row");
    assert.equal(wsView.container.querySelector('[data-workstream="w2"] [data-status-badge="shipped"]')?.getAttribute("data-settle"), "badge");

    await sleep(SETTLE_MOTION.glowMs + 80);
    assert.equal(wsView.container.querySelectorAll("[data-settle]").length, 0, "settle clears after duration");

    wsView.rerender(h(WorkstreamRowList, { slug: "cedar-loom", workstreams: [...wsSettled], limit: 5 }));
    assert.equal(wsView.container.querySelectorAll("[data-settle]").length, 0, "refetch after settle never replays");

    wsView.rerender(h(WorkstreamRowList, { slug: "cedar-loom", workstreams: wsInitial, limit: 5 }));
    assert.equal(wsView.container.querySelectorAll("[data-settle]").length, 0, "reverse transition never settles");
    wsView.unmount();

    resetActiveSettlesForTest();
    const flowModel = (threadState: "running" | "done", merged: boolean) => ({
      lead: { address: "lead:cedar-loom", threadId: "thr-l", state: "idle" as const, model: "model-a", outputs: [] },
      threads: [
        {
          address: "thread:cedar-loom:1",
          num: "#1",
          threadId: "thr-1",
          title: "Synthetic flow slice",
          tooltip: null,
          state: threadState,
          waitLabel: null,
          model: "model-b",
          outputs: [
            {
              id: "pr:42",
              kind: merged ? ("pr-merged" as const) : ("pr-open" as const),
              label: "#42",
              sub: merged ? "merged" : "ready",
              tone: merged ? ("merge" as const) : ("ok" as const),
              waiting: false,
            },
          ],
          threadDeps: [],
        },
      ],
      resolvedCount: 0,
      resolvedRecent: [],
    });
    const tfView = dom.mount(h(ThreadFlow, { model: flowModel("running", false) }));
    assert.equal(tfView.container.querySelectorAll("[data-settle]").length, 0);
    tfView.rerender(h(ThreadFlow, { model: flowModel("done", true) }));
    assert.equal(tfView.container.querySelector('[data-flow-thread="thread:cedar-loom:1"]')?.getAttribute("data-settle"), "row");
    assert.equal(tfView.container.querySelector('[data-flow-output="pr:42"]')?.getAttribute("data-settle"), "row");
    assert.equal(tfView.container.querySelector('[data-flow-output="pr:42"] [data-status-badge="shipped"]')?.getAttribute("data-settle"), "badge");
    tfView.unmount();

    resetActiveSettlesForTest();
    const projView = dom.mount(
      h(DesktopProjects, {
        projects: [fakeProject("cedar-loom", "open")] as never,
        queue: [],
        reviews: [],
        now: NOW,
        cos: "Guide",
        after() {},
        openProject() {},
        picked: null,
        onPick() {},
      }),
    );
    assert.equal(projView.container.querySelectorAll("[data-settle]").length, 0);
    projView.rerender(
      h(DesktopProjects, {
        projects: [fakeProject("cedar-loom", "merged")] as never,
        queue: [],
        reviews: [],
        now: NOW,
        cos: "Guide",
        after() {},
        openProject() {},
        picked: null,
        onPick() {},
      }),
    );
    assert.equal(projView.container.querySelector('[data-project-item="cedar-loom"]')?.getAttribute("data-settle"), "row");
    assert.equal(projView.container.querySelector('[data-project-item="cedar-loom"] .p-pill')?.getAttribute("data-settle"), "badge");
    assert.equal(projView.container.querySelector('[data-stage-seg="shipping"] .st-seg')?.getAttribute("data-settle"), "segment");
    assert.equal(projView.container.querySelector('[data-stage-count="shipping"]')?.getAttribute("data-settle"), "badge");
    projView.unmount();

    resetActiveSettlesForTest();
    const expView = dom.mount(
      h(ProjectExpandBody, {
        project: fakeProject("cedar-loom", "open") as never,
        items: [],
        deliverables: [fakeDeliverable("del-1", "review")] as never,
        now: NOW,
        cos: "Guide",
      }),
    );
    const delivToggle = expView.container.querySelector('[data-fold-toggle="deliverable"]');
    delivToggle?.click();
    await sleep(30);
    assert.ok(expView.container.querySelector('[data-expand-deliverable="del-1"]'));
    assert.equal(expView.container.querySelectorAll("[data-settle]").length, 0);
    expView.rerender(
      h(ProjectExpandBody, {
        project: fakeProject("cedar-loom", "merged") as never,
        items: [],
        deliverables: [fakeDeliverable("del-1", "approved")] as never,
        now: NOW,
        cos: "Guide",
      }),
    );
    assert.equal(expView.container.querySelector('[data-expand-deliverable="del-1"]')?.getAttribute("data-settle"), "row");
    assert.equal(expView.container.querySelector('[data-expand-deliverable="del-1"] [data-status-badge="shipped"]')?.getAttribute("data-settle"), "badge");
    expView.unmount();

    resetActiveSettlesForTest();
    const delivView = dom.mount(
      h(DeliverableCard, {
        d: fakeDeliverable("del-2", "review") as never,
        refetchAll() {},
        outputs: [],
        outputsAfter() {},
      }),
    );
    assert.equal(delivView.container.querySelectorAll("[data-settle]").length, 0);
    delivView.rerender(
      h(DeliverableCard, {
        d: fakeDeliverable("del-2", "approved") as never,
        refetchAll() {},
        outputs: [],
        outputsAfter() {},
      }),
    );
    assert.equal(delivView.container.querySelector('[data-shown="del-2"]')?.getAttribute("data-settle"), "row");
    assert.equal(delivView.container.querySelector('[data-shown="del-2"] [data-slot="badge"]')?.getAttribute("data-settle"), "badge");
    delivView.unmount();

    resetActiveSettlesForTest();
    const prView = dom.mount(
      h(PrChip, {
        pr: { number: 42, url: "https://example.invalid/org/cedar-loom/pull/42", state: "open", attention: null, checks: "passing" },
      }),
    );
    assert.equal(prView.container.querySelectorAll("[data-settle]").length, 0);
    prView.rerender(
      h(PrChip, {
        pr: { number: 42, url: "https://example.invalid/org/cedar-loom/pull/42", state: "merged", attention: null, checks: "passing" },
      }),
    );
    assert.equal(prView.container.querySelector('[data-pr="merged"]')?.getAttribute("data-settle"), "badge-glow");
    prView.unmount();

    resetActiveSettlesForTest();
    function BulkHarness({ states, phone = false, paused = false }: { states: string[]; phone?: boolean; paused?: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      const settling = useSettleIds(
        states.map((state, i) => ({ id: `row-${i}`, state })),
        ref,
        { phone },
      );
      return h(
        "div",
        { ref, "data-orch": "", "data-motion-paused": paused ? "" : undefined },
        states.map((state, i) =>
          h("div", { key: i, "data-row": `row-${i}`, "data-state": state, "data-settle": settling.has(`row-${i}`) ? "row" : undefined }, state),
        ),
      );
    }

    const bulkDesktop = dom.mount(h(BulkHarness, { states: Array(6).fill("running") }));
    bulkDesktop.rerender(h(BulkHarness, { states: Array(6).fill("merged") }));
    assert.equal(bulkDesktop.container.querySelectorAll('[data-settle="row"]').length, MOTION_CAPS.finish.desktop);
    bulkDesktop.unmount();

    resetActiveSettlesForTest();
    const bulkPhone = dom.mount(h(BulkHarness, { states: Array(6).fill("running"), phone: true }));
    bulkPhone.rerender(h(BulkHarness, { states: Array(6).fill("merged"), phone: true }));
    assert.equal(bulkPhone.container.querySelectorAll('[data-settle="row"]').length, MOTION_CAPS.finish.phone);
    bulkPhone.unmount();

    resetActiveSettlesForTest();
    const pausedView = dom.mount(h(BulkHarness, { states: ["running"], paused: true }));
    pausedView.rerender(h(BulkHarness, { states: ["merged"], paused: true }));
    assert.equal(pausedView.container.querySelectorAll("[data-settle]").length, 0, "paused container never settles");
    pausedView.unmount();

    resetActiveSettlesForTest();
    const origMatchMedia = dom.win.matchMedia;
    dom.win.matchMedia = (q: string) => ({
      matches: q.includes("prefers-reduced-motion"),
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    });
    (globalThis as Record<string, unknown>).matchMedia = dom.win.matchMedia;
    try {
      const reducedView = dom.mount(h(BulkHarness, { states: ["running"] }));
      reducedView.rerender(h(BulkHarness, { states: ["merged"] }));
      assert.equal(reducedView.container.querySelectorAll("[data-settle]").length, 0, "reduced motion never settles");
      reducedView.unmount();
    } finally {
      dom.win.matchMedia = origMatchMedia;
      (globalThis as Record<string, unknown>).matchMedia = origMatchMedia;
    }
  } finally {
    resetActiveSettlesForTest();
    await dom.cleanup();
  }
});
