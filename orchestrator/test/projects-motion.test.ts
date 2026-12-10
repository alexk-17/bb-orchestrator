import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Workstream } from "../core/workstreams.ts";
import {
  MOTION,
  MOTION_CAPS,
  classifyLeavingWorkstreams,
  mergeHeldWorkstreams,
  motionCss,
  pickLiveThreadDotKeys,
  pickLiveWorkstreamIds,
} from "../app/motion.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

function ws(id: string, over: Partial<Workstream> = {}): Workstream {
  return {
    id,
    stage: "building",
    backTo: false,
    title: `Stream ${id}`,
    taskId: null,
    taskTitle: null,
    taskColumn: null,
    threadId: `thr_${id}`,
    address: `thread:demo:${id}`,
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

test("motionCss matches the Fable spec tokens, reduced-motion guard, visibility pause, zero :has(), and transform+opacity only", () => {
  assert.equal(MOTION.livePulseMs, 2400);
  assert.equal(MOTION.liveSheenMs, 3200);
  assert.equal(MOTION.stageMs, 180);
  assert.equal(MOTION.progressMs, 240);
  assert.equal(MOTION.enterMs, 180);
  assert.equal(MOTION.enterStaggerMs, 30);
  assert.equal(MOTION.enterStaggerMaxMs, 150);
  assert.equal(MOTION.exitMs, 120);
  assert.equal(MOTION.moveMs, 240);
  assert.equal(MOTION.finishMs, 1100);
  assert.equal(MOTION.finishPhoneMs, 800);
  assert.equal(MOTION.finishMarkMs, 240);
  assert.equal(MOTION.ease, "cubic-bezier(.2, 0, 0, 1)");
  assert.equal(MOTION.easeExit, "cubic-bezier(.4, 0, 1, 1)");
  assert.equal(MOTION.easePop, "cubic-bezier(.34, 1.4, .64, 1)");

  assert.match(motionCss, /--motion-live-pulse:\s*2400ms;/);
  assert.match(motionCss, /--motion-live-sheen:\s*3200ms;/);
  assert.match(motionCss, /--motion-stage:\s*180ms;/);
  assert.match(motionCss, /--motion-progress:\s*240ms;/);
  assert.match(motionCss, /--motion-enter:\s*180ms;/);
  assert.match(motionCss, /--motion-enter-stagger:\s*30ms;/);
  assert.match(motionCss, /--motion-exit:\s*120ms;/);
  assert.match(motionCss, /--motion-move:\s*240ms;/);
  assert.match(motionCss, /--motion-finish:\s*1100ms;/);
  assert.match(motionCss, /--motion-finish-mark:\s*240ms;/);
  assert.match(motionCss, /--motion-finish:\s*800ms;/);
  assert.match(motionCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(motionCss, /\[data-motion-paused\]/);
  assert.doesNotMatch(motionCss, /:has\(/);

  for (const m of motionCss.matchAll(/@keyframes\s+[\w-]+\s*\{([\s\S]*?\})\s*\}/g)) {
    for (const decl of m[1]!.matchAll(/([a-z-]+)\s*:/gi)) {
      const prop = decl[1]!.toLowerCase();
      assert.ok(prop === "transform" || prop === "opacity", `keyframe animated disallowed property: ${prop}`);
    }
  }
});

test("live caps allocate sheen (6 desktop / 3 phone) and pulse (4 desktop / 2 phone) across the view in render order", () => {
  const g1 = [ws("a1"), ws("a2", { running: false, condition: "needs you" }), ws("a3"), ws("a4")];
  const g2 = [ws("b1"), ws("b2"), ws("b3"), ws("b4"), ws("b5")];
  const desk = pickLiveWorkstreamIds([g1, g2], false);
  assert.deepEqual([...desk], ["a1", "a3", "a4", "b1", "b2", "b3"]);
  assert.equal(desk.size, MOTION_CAPS.sheen.desktop);

  const phone = pickLiveWorkstreamIds([g1, g2], true);
  assert.deepEqual([...phone], ["a1", "a3", "a4"]);
  assert.equal(phone.size, MOTION_CAPS.sheen.phone);

  const threads = Array.from({ length: 6 }, (_, i) => ({
    address: `thread:demo:${i + 1}`,
    state: i === 1 ? "waiting" : "running",
  }));
  const deskDots = pickLiveThreadDotKeys(true, threads, false);
  assert.deepEqual([...deskDots], ["lead", "thread:demo:1", "thread:demo:3", "thread:demo:4"]);
  assert.equal(deskDots.size, MOTION_CAPS.pulse.desktop);

  const phoneDots = pickLiveThreadDotKeys(true, threads, true);
  assert.deepEqual([...phoneDots], ["lead", "thread:demo:1"]);
  assert.equal(phoneDots.size, MOTION_CAPS.pulse.phone);
});

test("classifyLeavingWorkstreams holds shipping finishes (capped 3/2), plain exits (capped 4/4), and drops all past exit cap", () => {
  const prev = [
    ws("s1", { stage: "shipping" }),
    ws("s2", { stage: "shipping" }),
    ws("s3", { stage: "shipping" }),
    ws("s4", { stage: "shipping" }),
    ws("b1", { stage: "building" }),
  ];

  // 4 leaving shipping workstreams: first 3 get finish on desktop, 4th gets plain exit
  const desk4 = classifyLeavingWorkstreams(prev, new Set(["b1"]), new Set(["b1"]), new Set(), false);
  assert.deepEqual(
    desk4.map((x) => [x.w.id, x.phase]),
    [
      ["s1", "finish"],
      ["s2", "finish"],
      ["s3", "finish"],
      ["s4", "exit"],
    ],
  );

  // On phone, finish cap is 2
  const phone3 = classifyLeavingWorkstreams(prev.slice(0, 3), new Set(), new Set(), new Set(), true);
  assert.deepEqual(
    phone3.map((x) => [x.w.id, x.phase]),
    [
      ["s1", "finish"],
      ["s2", "finish"],
      ["s3", "exit"],
    ],
  );

  // 5 leaving (> 4 exit cap): all removed at once
  const bulk5 = classifyLeavingWorkstreams(prev, new Set(), new Set(), new Set(), false);
  assert.deepEqual(bulk5, []);

  // A row still present in allLiveIds (e.g. pushed past limit) is a plain exit, never a finish
  const truncated = classifyLeavingWorkstreams([ws("s1", { stage: "shipping" })], new Set(), new Set(["s1"]), new Set(), false);
  assert.deepEqual(
    truncated.map((x) => [x.w.id, x.phase]),
    [["s1", "exit"]],
  );

  // Interruption: if a held id comes back in visible, mergeHeldWorkstreams drops the hold
  const merged = mergeHeldWorkstreams(
    [ws("s1", { stage: "shipping" }), ws("b1")],
    [{ w: ws("s1", { stage: "shipping" }), index: 0, phase: "finish", token: 1 }],
  );
  assert.deepEqual(
    merged.map((r) => [r.w.id, r.leaving]),
    [
      ["s1", null],
      ["b1", null],
    ],
  );
});

test("WorkstreamRowList (desktop and phone) marks data-live inside cap, and ThreadFlow marks data-live on running dots inside cap", async () => {
  const { WorkstreamRowList } = await importTsx<typeof import("../app/workstream-lines.tsx")>("app/workstream-lines.tsx");
  const { ThreadFlow } = await importTsx<typeof import("../app/thread-flow.tsx")>("app/thread-flow.tsx");

  const list = Array.from({ length: 8 }, (_, i) => ws(`w${i + 1}`, { running: i !== 2 }));
  const deskHtml = renderToStaticMarkup(h(WorkstreamRowList, { slug: "demo", workstreams: list, limit: 8 })).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.equal((deskHtml.match(/data-live=""/g) ?? []).length, MOTION_CAPS.sheen.desktop);

  const phoneHtml = renderToStaticMarkup(h(WorkstreamRowList, { slug: "demo", workstreams: list, limit: 8, phone: true })).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.equal((phoneHtml.match(/data-live=""/g) ?? []).length, MOTION_CAPS.sheen.phone);

  const tfHtml = renderToStaticMarkup(
    h(ThreadFlow, {
      model: {
        lead: { address: "lead:demo", threadId: "thr_l", state: "running", model: "claude", outputs: [] },
        threads: Array.from({ length: 5 }, (_, i) => ({
          address: `thread:demo:${i + 1}`,
          num: `#${i + 1}`,
          threadId: `thr_${i + 1}`,
          title: `Work ${i + 1}`,
          tooltip: null,
          state: "running" as const,
          waitLabel: null,
          model: "codex",
          outputs: [],
          threadDeps: [],
        })),
        resolvedCount: 0,
        resolvedRecent: [],
      },
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.equal((tfHtml.match(/data-live=""/g) ?? []).length, MOTION_CAPS.pulse.desktop);

  const tfPhoneHtml = renderToStaticMarkup(
    h(ThreadFlow, {
      phone: true,
      model: {
        lead: { address: "lead:demo", threadId: "thr_l", state: "running", model: "claude", outputs: [] },
        threads: Array.from({ length: 5 }, (_, i) => ({
          address: `thread:demo:${i + 1}`,
          num: `#${i + 1}`,
          threadId: `thr_${i + 1}`,
          title: `Work ${i + 1}`,
          tooltip: null,
          state: "running" as const,
          waitLabel: null,
          model: "codex",
          outputs: [],
          threadDeps: [],
        })),
        resolvedCount: 0,
        resolvedRecent: [],
      },
    }),
  ).replace(/<style[\s\S]*?<\/style>/g, "");
  assert.equal((tfPhoneHtml.match(/data-live=""/g) ?? []).length, MOTION_CAPS.pulse.phone);
});

test("project-reorder eases keyboard and preset moves via FLIP and skips FLIP on pointer drag drops", () => {
  const src = readFileSync(new URL("../app/project-reorder.tsx", import.meta.url), "utf8");
  assert.match(src, /useFlipOrder\(\s*listRef,\s*"data-reorder-row",\s*draftSlugs,\s*\{\s*phone:\s*useSheet,\s*disabled:\s*!open\s*\|\|\s*!ready,\s*skipRef:\s*skipFlipRef\s*\}/);
  assert.match(src, /onDrop:\s*\(from,\s*to\)\s*=>\s*\{\s*if\s*\(from !== to\)\s*skipFlipRef\.current\s*=\s*true;\s*moveRow\(from,\s*to\);\s*\}/);
});
