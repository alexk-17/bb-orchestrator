// Why: progress bars and top-edge hairline loaders must animate transform/opacity only, respect MOTION_CAPS, and stop with immediate final fills under prefers-reduced-motion and data-motion-paused.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Workstream, WorkstreamStage } from "../core/workstreams.ts";
import {
  MOTION_CAPS,
  PROGRESS_MOTION,
  clampProgressRatio,
  pickLiveHairlineKeys,
  pickLiveProgressKeys,
  progressMotionCss,
  stageProgressRatio,
} from "../app/motion.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { StageTrack, statusBadgeCss } = await importTsx<typeof import("../app/status-badge.tsx")>("app/status-badge.tsx");
const { ProjectExpandBody, projectExpandCss } = await importTsx<typeof import("../app/project-expand.tsx")>("app/project-expand.tsx");
const { WorkstreamRowList } = await importTsx<typeof import("../app/workstream-lines.tsx")>("app/workstream-lines.tsx");
const { DesktopProjects } = await importTsx<typeof import("../app/desktop-projects.tsx")>("app/desktop-projects.tsx");
const { ContextMeter, Level } = await importTsx<typeof import("../app/agent-bits.tsx")>("app/agent-bits.tsx");
const { ThreadFlow } = await importTsx<typeof import("../app/thread-flow.tsx")>("app/thread-flow.tsx");

const NOW = Date.parse("2026-12-10T12:00:00.000Z");

function fakeWorkstream(id: string, over: Partial<Workstream> = {}): Workstream {
  return {
    id,
    stage: "building",
    backTo: false,
    title: `Made-up stream ${id}`,
    taskId: null,
    taskTitle: null,
    taskColumn: null,
    threadId: `thr-fake-${id}`,
    address: `thread:alpha-loom:${id}`,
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
    since: null,
    ...over,
  };
}

function fakeProject(slug: string, opts: { active?: boolean; done?: number; total?: number; ciPending?: boolean } = {}) {
  const { active = false, done = 1, total = 4, ciPending = false } = opts;
  const steps = Array.from({ length: total }, (_, i) => ({
    id: `step-${i + 1}`,
    title: `Made-up step ${i + 1}`,
    state: i < done ? ("done" as const) : i === done ? ("current" as const) : ("next" as const),
  }));
  return {
    slug,
    priority: "normal",
    heldAt: null,
    archivedAt: null,
    mode: "active",
    lead: { address: `lead:${slug}`, threadId: `thr-lead-${slug}`, status: active ? "active" : "idle", mon: null, persona: null },
    threads: active ? 2 : 1,
    openPlans: 0,
    monType: null,
    status: {
      goal: `Made-up goal for ${slug}`,
      steps,
      waitingOn: [],
      blockers: [],
      update: { workingOn: [], at: `Working on ${slug}`, needs: "", updateAt: NOW - 60_000 },
      updatedAt: NOW - 60_000,
    },
    summary: {
      motion: active ? ("moving" as const) : ("quiet" as const),
      threads: { working: active ? 1 : 0, total: 2 },
      leadWorking: active,
      needsYou: null,
      blockers: [],
      statusOutOfDate: false,
      done: null,
      last: null,
      leadIdleSince: active ? null : NOW - 300_000,
      waits: [],
      staleWaits: [],
    },
    prs: ciPending
      ? [{ number: 101, url: `https://example.invalid/org/${slug}/pull/101`, state: "open", checks: "pending", review: null, attention: null }]
      : [],
    handedOff: [],
  };
}

test("reduced-motion and data-motion-paused stop all sheen/hairline animations and snap horizontal scale fills at once", () => {
  assert.ok(PROGRESS_MOTION.sheenMs >= 2400, "bar sheen period is at least 2.4s");
  assert.ok(PROGRESS_MOTION.hairlineMs >= 2400, "hairline loader period is at least 2.4s");
  assert.ok(PROGRESS_MOTION.loopMs >= 3000 && PROGRESS_MOTION.loopMs <= 4000, "card border loop period is 3-4s");
  assert.doesNotMatch(progressMotionCss, /:has\(/);
  assert.match(progressMotionCss, /@keyframes\s+orch-border-loop\s*\{[^\n]*rotate\(1turn\)/);
  assert.match(progressMotionCss, /\.orch-hairline\[data-hairline-loop\]\s*\{[^}]*inset:\s*-1px;[^}]*padding:\s*1px;[^}]*transition:\s*opacity\b/);
  assert.match(progressMotionCss, /\.orch-hairline\[data-hairline-loop\]\[data-hairline-fading\]\s*\{[^}]*opacity:\s*0;/);

  for (const m of progressMotionCss.matchAll(/@keyframes\s+[\w-]+\s*\{([\s\S]*?\})\s*\}/g)) {
    for (const decl of m[1]!.matchAll(/([a-z-]+)\s*:/gi)) {
      const prop = decl[1]!.toLowerCase();
      assert.ok(prop === "transform" || prop === "opacity", `disallowed keyframe property: ${prop}`);
    }
  }

  assert.doesNotMatch(projectExpandCss, /\.pe-progress-fill\s*\{[^}]*transition:\s*width\b/, "Now bar must not animate width");
  assert.match(projectExpandCss, /\.pe-progress-fill\s*\{[^}]*transition:\s*transform\b/, "Now bar animates transform");
  assert.match(statusBadgeCss, /\.st-seg-fill\s*\{[^}]*transition:\s*transform\b/, "StageTrack animates transform");

  const pausedIdx = progressMotionCss.indexOf("[data-motion-paused]");
  const reducedIdx = progressMotionCss.indexOf("@media (prefers-reduced-motion: reduce)");
  assert.ok(pausedIdx >= 0 && reducedIdx > pausedIdx, "both data-motion-paused and prefers-reduced-motion blocks exist");

  const pausedBlock = progressMotionCss.slice(pausedIdx, reducedIdx);
  assert.match(pausedBlock, /--motion-bar-fill:\s*0ms;/);
  assert.match(pausedBlock, /--motion-bar-sheen:\s*0ms;/);
  assert.match(pausedBlock, /--motion-hairline:\s*0ms;/);
  assert.match(pausedBlock, /--motion-border-loop:\s*0ms;/);
  assert.match(pausedBlock, /--motion-border-loop-fade:\s*0ms;/);
  assert.match(pausedBlock, /\[data-motion-paused\]\s+\[data-progress-fill\][\s\S]*transition:\s*none;/);
  assert.match(pausedBlock, /\[data-motion-paused\]\s+\.orch-hairline\[data-hairline-loop\][\s\S]*transition:\s*none;/);
  assert.match(pausedBlock, /\[data-motion-paused\]\s+\[data-bar-live\]::after[\s\S]*animation:\s*none;/);
  assert.match(pausedBlock, /\[data-motion-paused\]\s+\[data-progress-bar\]\[data-bar-live\]\s*>\s*\[data-progress-fill\]::before[\s\S]*animation:\s*none;/);
  assert.match(pausedBlock, /\[data-motion-paused\]\s+\[data-progress-bar\]\[data-bar-live\]\s*>\s*\[data-progress-fill\]::after[\s\S]*animation:\s*none;/);
  assert.match(pausedBlock, /\[data-motion-paused\]\s+\.orch-hairline::after[\s\S]*animation:\s*none;/);
  assert.match(pausedBlock, /\[data-motion-paused\]\s+\.orch-hairline\[data-hairline-loop\]::after[\s\S]*animation:\s*none;/);

  const reducedBlock = progressMotionCss.slice(reducedIdx);
  assert.match(reducedBlock, /--motion-bar-fill:\s*0ms;/);
  assert.match(reducedBlock, /--motion-bar-sheen:\s*0ms;/);
  assert.match(reducedBlock, /--motion-hairline:\s*0ms;/);
  assert.match(reducedBlock, /--motion-border-loop:\s*0ms;/);
  assert.match(reducedBlock, /--motion-border-loop-fade:\s*0ms;/);
  assert.match(reducedBlock, /\[data-progress-fill\][\s\S]*transition:\s*none;/);
  assert.match(reducedBlock, /\.orch-hairline\[data-hairline-loop\][\s\S]*transition:\s*none;/);
  assert.match(reducedBlock, /\[data-bar-live\]::after[\s\S]*animation:\s*none;/);
  assert.match(reducedBlock, /\[data-progress-bar\]\[data-bar-live\]\s*>\s*\[data-progress-fill\]::before[\s\S]*animation:\s*none;/);
  assert.match(reducedBlock, /\[data-progress-bar\]\[data-bar-live\]\s*>\s*\[data-progress-fill\]::after[\s\S]*animation:\s*none;/);
  assert.match(reducedBlock, /\.orch-hairline::after[\s\S]*animation:\s*none;/);
  assert.match(reducedBlock, /\.orch-hairline\[data-hairline-loop\]::after[\s\S]*animation:\s*none;/);
});

test("StageTrack, Now bar, workstream stage bars, and agent meters use horizontal scale fills and drop sheen when idle or done", () => {
  assert.equal(clampProgressRatio(-0.5), 0);
  assert.equal(clampProgressRatio(0.33333), 0.3333);
  assert.equal(clampProgressRatio(1.5), 1);
  assert.equal(stageProgressRatio("scoping"), 0.2);
  assert.equal(stageProgressRatio("shipping"), 1);

  const trackHtml = renderToStaticMarkup(
    h(StageTrack, {
      counts: [
        { stage: "building", count: 2 },
        { stage: "in review", count: 1 },
      ],
      liveStages: new Set<WorkstreamStage>(["building"]),
    }),
  );
  assert.match(trackHtml, /data-stage-seg="building" data-lit="true"><span class="st-seg" data-progress-bar="" data-bar-live=""[^>]*><span class="st-seg-fill" data-progress-fill="" style="transform:scale\(1, 1\)"/);
  assert.match(trackHtml, /data-stage-seg="in review" data-lit="true"><span class="st-seg" data-progress-bar="" data-bar-idle=""[^>]*><span class="st-seg-fill" data-progress-fill="" style="transform:scale\(1, 1\)"/);
  assert.match(trackHtml, /data-stage-seg="scoping" data-lit="false"><span class="st-seg" data-progress-bar=""[^>]*><span class="st-seg-fill" data-progress-fill="" style="transform:scale\(0, 1\)"/);

  const activeNow = renderToStaticMarkup(
    h(ProjectExpandBody, {
      project: fakeProject("alpha-loom", { active: true, done: 2, total: 4 }) as never,
      items: [],
      now: NOW,
      cos: "Guide",
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.match(activeNow, /data-now-progress="2\/4" data-progress-bar="" data-bar-live=""/);
  assert.match(activeNow, /class="pe-progress-fill" data-progress-fill="" style="transform:scale\(0\.5, 1\)"/);
  assert.doesNotMatch(activeNow, /class="pe-progress-fill"[^>]*width:/);

  const doneNow = renderToStaticMarkup(
    h(ProjectExpandBody, {
      project: fakeProject("alpha-loom", { active: true, done: 4, total: 4 }) as never,
      items: [],
      now: NOW,
      cos: "Guide",
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.match(doneNow, /data-now-progress="4\/4" data-progress-bar=""/);
  assert.doesNotMatch(doneNow, /data-now-progress="4\/4"[^>]*data-bar-live/);

  const idleNow = renderToStaticMarkup(
    h(ProjectExpandBody, {
      project: fakeProject("alpha-loom", { active: false, done: 2, total: 4 }) as never,
      items: [],
      now: NOW,
      cos: "Guide",
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.doesNotMatch(idleNow, /data-now-progress="2\/4"[^>]*data-bar-live/);

  const wsHtml = renderToStaticMarkup(
    h(WorkstreamRowList, {
      slug: "alpha-loom",
      workstreams: [
        fakeWorkstream("w1", { stage: "building", running: true }),
        fakeWorkstream("w2", { stage: "in review", running: false, condition: "checks running", conditionTone: "muted" }),
        fakeWorkstream("w3", { stage: "shipping", running: false, condition: "ready to merge", conditionTone: "muted" }),
      ],
      limit: 5,
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.match(wsHtml, /class="ws-stg-fill" data-progress-fill="" style="transform:scale\(0\.6, 1\)"/);
  assert.match(wsHtml, /class="ws-stg-fill" data-progress-fill="" style="transform:scale\(0\.8, 1\)"/);
  assert.match(wsHtml, /class="ws-stg-fill" data-progress-fill="" style="transform:scale\(1, 1\)"/);
  assert.equal((wsHtml.match(/data-hairline-live=""/g) ?? []).length, 0, "checks running draws no loader line");
  assert.equal((wsHtml.match(/data-bar-live=""/g) ?? []).length, 1, "only the checks-running workstream's badge pulses");

  const activeAgent = {
    address: "thread:alpha-loom:1",
    status: "active",
    usedTokens: 50_000,
    contextWindow: 100_000,
    level: 4,
    xp: 150,
    xpThis: 100,
    xpNext: 200,
  };
  const meterActive = renderToStaticMarkup(h(ContextMeter, { a: activeAgent as never }));
  assert.match(meterActive, /data-bar-live=""/);
  assert.match(meterActive, /style="transform:scale\(0\.5, 1\)/);
  const meterIdle = renderToStaticMarkup(h(ContextMeter, { a: { ...activeAgent, status: "idle" } as never }));
  assert.doesNotMatch(meterIdle, /data-bar-live/);
  const levelActive = renderToStaticMarkup(h(Level, { a: activeAgent as never }));
  assert.match(levelActive, /data-bar-live=""/);
  assert.match(levelActive, /style="transform:scale\(0\.5, 1\)/);
});

test("hairline loaders and progress sheens respect MOTION_CAPS and are absent on idle cards", () => {
  const keys = Array.from({ length: 10 }, (_, i) => `k-${i}`);
  assert.equal(pickLiveProgressKeys(keys, false).size, MOTION_CAPS.sheen.desktop);
  assert.equal(pickLiveProgressKeys(keys, true).size, MOTION_CAPS.sheen.phone);
  assert.equal(pickLiveHairlineKeys(keys, false).size, MOTION_CAPS.pulse.desktop);
  assert.equal(pickLiveHairlineKeys(keys, true).size, MOTION_CAPS.pulse.phone);

  const projects = [
    fakeProject("alpha-loom", { active: true }),
    fakeProject("bravo-kiln", { active: true }),
    fakeProject("cobalt-mint", { active: true }),
    fakeProject("delta-fern", { active: true }),
    fakeProject("ember-reed", { active: true }),
    fakeProject("fjord-moss", { active: false }),
  ];

  const deskHtml = renderToStaticMarkup(
    h(DesktopProjects, {
      projects: projects as never,
      queue: [],
      reviews: [],
      now: NOW,
      cos: "Guide",
      after() {},
      openProject() {},
      picked: null,
      onPick() {},
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.equal((deskHtml.match(/data-hairline-live=""/g) ?? []).length, MOTION_CAPS.pulse.desktop);
  assert.equal((deskHtml.match(/data-hairline-loop=""/g) ?? []).length, MOTION_CAPS.pulse.desktop, "running project avatars get the full border loop");

  const phoneHtml = renderToStaticMarkup(
    h(DesktopProjects, {
      projects: projects as never,
      queue: [],
      reviews: [],
      now: NOW,
      cos: "Guide",
      phone: true,
      after() {},
      openProject() {},
      picked: null,
      onPick() {},
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.equal((phoneHtml.match(/data-hairline-live=""/g) ?? []).length, MOTION_CAPS.pulse.phone);
  assert.equal((phoneHtml.match(/data-hairline-loop=""/g) ?? []).length, MOTION_CAPS.pulse.phone, "phone running project avatars get the capped full border loop");

  const idleOnlyHtml = renderToStaticMarkup(
    h(DesktopProjects, {
      projects: [fakeProject("fjord-moss", { active: false })] as never,
      queue: [],
      reviews: [],
      now: NOW,
      cos: "Guide",
      after() {},
      openProject() {},
      picked: null,
      onPick() {},
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.equal((idleOnlyHtml.match(/data-hairline-live=""/g) ?? []).length, 0, "idle project avatar draws no hairline loader");
  assert.equal((idleOnlyHtml.match(/data-hairline-loop=""/g) ?? []).length, 0, "idle project avatar draws no border loop");

  const tfHtml = renderToStaticMarkup(
    h(ThreadFlow, {
      model: {
        lead: { address: "lead:alpha-loom", threadId: "thr-l", state: "idle", model: "claude", outputs: [] },
        threads: [
          {
            address: "thread:alpha-loom:1",
            num: "#1",
            threadId: "thr-1",
            title: "Running work",
            tooltip: null,
            state: "running",
            waitLabel: null,
            model: "codex",
            outputs: [],
            threadDeps: [],
          },
          {
            address: "thread:alpha-loom:2",
            num: "#2",
            threadId: "thr-2",
            title: "Idle work",
            tooltip: null,
            state: "idle",
            waitLabel: null,
            model: "codex",
            outputs: [],
            threadDeps: [],
          },
        ],
        resolvedCount: 0,
        resolvedRecent: [],
      },
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.equal((tfHtml.match(/data-hairline-live=""/g) ?? []).length, 1, "only the running thread node gets a hairline loader");
  assert.equal((tfHtml.match(/data-hairline-loop=""/g) ?? []).length, 0, "thread flow nodes keep the top-edge hairline loader");
});

// Why: the active stage segment and Now blue fill must carry the pulse/sheen clipped to the colour itself while background tracks and inactive or empty segments stay still.
test("active stage segment and Now fill pulse on the colour itself while inactive and empty segments stay still", () => {
  assert.match(
    progressMotionCss,
    /\[data-progress-bar\]\[data-bar-live\]::after[\s\S]*content:\s*none;[\s\S]*animation:\s*none;/,
    "progress track background does not carry a sheen behind the fill",
  );
  assert.match(
    progressMotionCss,
    /\[data-progress-bar\]\[data-bar-live\]\s*>\s*\[data-progress-fill\]::before\s*\{[^}]*animation:\s*orch-bar-pulse/,
    "active progress fills pulse on the colour itself",
  );
  assert.match(
    progressMotionCss,
    /\[data-progress-bar\]\[data-bar-live\]\s*>\s*\[data-progress-fill\]::after\s*\{[^}]*animation:\s*orch-bar-sheen/,
    "active progress fills carry the sheen clipped to the fill",
  );
  assert.match(statusBadgeCss, /\.st-seg-fill\s*\{[^}]*overflow:\s*hidden;/, "StageTrack fill clips its pulse and sheen");
  assert.match(projectExpandCss, /\.pe-progress-fill\s*\{[^}]*position:\s*relative;[^}]*overflow:\s*hidden;/, "Now fill clips its pulse and sheen");

  const trackHtml = renderToStaticMarkup(
    h(StageTrack, {
      counts: [
        { stage: "building", count: 2 },
        { stage: "in review", count: 1 },
      ],
      liveStages: new Set<WorkstreamStage>(["building"]),
    }),
  );
  assert.match(
    trackHtml,
    /data-stage-seg="building" data-lit="true"><span class="st-seg" data-progress-bar="" data-bar-live=""[^>]*><span class="st-seg-fill" data-progress-fill=""/,
    "active stage segment opts its coloured fill into live motion",
  );
  assert.doesNotMatch(
    trackHtml,
    /data-stage-seg="in review"[^>]*data-bar-live/,
    "inactive lit stage segment stays still",
  );
  assert.doesNotMatch(
    trackHtml,
    /data-stage-seg="scoping"[^>]*data-bar-live/,
    "empty stage segment stays still",
  );

  const activeNow = renderToStaticMarkup(
    h(ProjectExpandBody, {
      project: fakeProject("alpha-loom", { active: true, done: 1, total: 7 }) as never,
      items: [],
      now: NOW,
      cos: "Guide",
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.match(
    activeNow,
    /data-now-progress="1\/7" data-progress-bar="" data-bar-live=""><div class="pe-progress-fill" data-progress-fill=""/,
    "live Now bar routes pulse and sheen onto .pe-progress-fill",
  );
});
