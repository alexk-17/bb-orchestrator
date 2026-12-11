// Why: pin skeleton delay (no flash on quick loads), MOTION_CAPS sheen limits, transform/opacity-only keyframes, and static reduced-motion and pause behaviour.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  MOTION,
  MOTION_CAPS,
  SKELETON_MOTION,
  SKELETON_MOTION_CAPS,
  createSkeletonDelayController,
  motionCss,
  pickSkeletonSheenIndices,
  skeletonMotionCss,
} from "../app/motion.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const skeletons = await importTsx<typeof import("../app/skeletons.tsx")>("app/skeletons.tsx");
const { MoveSkeleton } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");

test("skeleton delay keeps quick loads flash-free and reveals after the 150ms threshold", () => {
  assert.equal(SKELETON_MOTION.delayMs, 150);
  assert.ok(SKELETON_MOTION.sheenMs >= 2400, "skeleton sheen period must be at least 2.4s");
  assert.equal(SKELETON_MOTION.revealMs, MOTION.enterMs);
  assert.deepEqual(SKELETON_MOTION_CAPS.sheen, MOTION_CAPS.sheen);

  let nextId = 1;
  const timers = new Map<number, { fn: () => void; ms: number }>();
  const schedule = (fn: () => void, ms: number) => {
    const id = nextId++;
    timers.set(id, { fn, ms });
    return id as unknown as ReturnType<typeof setTimeout>;
  };
  const cancel = (id: ReturnType<typeof setTimeout>) => {
    timers.delete(id as unknown as number);
  };

  const fast = createSkeletonDelayController(SKELETON_MOTION.delayMs, schedule, cancel);
  let shownFast = false;
  assert.equal(fast.start(() => { shownFast = true; }), false);
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0]!.ms, 150);
  const fastStop = fast.stop();
  assert.equal(shownFast, false);
  assert.equal(fastStop.wasShown, false);
  assert.equal(timers.size, 0);

  const slow = createSkeletonDelayController(SKELETON_MOTION.delayMs, schedule, cancel);
  let shownSlow = false;
  slow.start(() => { shownSlow = true; });
  assert.equal(shownSlow, false);
  const [entry] = [...timers.values()];
  entry!.fn();
  assert.equal(shownSlow, true);
  const slowStop = slow.stop();
  assert.equal(slowStop.wasShown, true);
});

test("skeletonMotionCss animates transform+opacity only, uses theme tokens only, and stops under reduced-motion and data-motion-paused", () => {
  assert.ok(motionCss.includes(skeletonMotionCss), "skeletonMotionCss is composed into motionCss");
  assert.doesNotMatch(skeletonMotionCss, /:has\(/);
  assert.doesNotMatch(skeletonMotionCss, /(?<![\w&/-])#(?:[0-9a-fA-F]{3,8})|\brgba?\(|\boklch\(/);

  for (const m of skeletonMotionCss.matchAll(/@keyframes\s+([\w-]+)\s*\{([\s\S]*?\})\s*\}/g)) {
    for (const decl of m[2]!.matchAll(/([a-z-]+)\s*:/gi)) {
      const prop = decl[1]!.toLowerCase();
      assert.ok(prop === "transform" || prop === "opacity", `@keyframes ${m[1]} animated disallowed property: ${prop}`);
    }
  }

  const pausedIdx = skeletonMotionCss.indexOf("[data-motion-paused]");
  const reducedIdx = skeletonMotionCss.indexOf("@media (prefers-reduced-motion: reduce)");
  assert.ok(pausedIdx >= 0 && reducedIdx > pausedIdx, "both pause and reduced-motion blocks exist");

  const paused = skeletonMotionCss.slice(pausedIdx, reducedIdx);
  assert.match(paused, /--motion-skeleton-sheen:\s*0ms;/);
  assert.match(paused, /--motion-skeleton-reveal:\s*0ms;/);
  assert.match(paused, /\[data-skeleton-shimmer="live"\]::after[\s\S]*animation:\s*none;/);
  assert.match(paused, /\[data-skeleton-reveal\][\s\S]*animation:\s*none;/);

  const reduced = skeletonMotionCss.slice(reducedIdx);
  assert.match(reduced, /--motion-skeleton-sheen:\s*0ms;/);
  assert.match(reduced, /--motion-skeleton-reveal:\s*0ms;/);
  assert.match(reduced, /\[data-skeleton-shimmer="live"\]::after[\s\S]*animation:\s*none;/);
  assert.match(reduced, /\[data-skeleton-reveal\][\s\S]*animation:\s*none;/);
});

test("skeleton views hide during the initial 150ms delay and stay within MOTION_CAPS.sheen once visible", () => {
  assert.equal(pickSkeletonSheenIndices(10, false).size, MOTION_CAPS.sheen.desktop);
  assert.equal(pickSkeletonSheenIndices(10, true).size, MOTION_CAPS.sheen.phone);

  const countLive = (html: string) => (html.replace(/<style[\s\S]*?<\/style>/g, "").match(/data-skeleton-shimmer="live"/g) ?? []).length;

  const waitingDeliv = renderToStaticMarkup(h(skeletons.DeliverablesListSkeleton, { wide: true, coarse: false, phone: false }));
  assert.match(waitingDeliv, /data-skeleton-waiting=""/);
  assert.doesNotMatch(waitingDeliv, /data-skeleton-group=""/);

  const waitingProj = renderToStaticMarkup(h(MoveSkeleton, {}));
  assert.match(waitingProj, /data-skeleton-waiting=""/);
  assert.doesNotMatch(waitingProj, /data-skeleton-group=""/);

  const desktopSurfaces = [
    ["deliverables-wide", renderToStaticMarkup(h(skeletons.DeliverablesListSkeleton, { wide: true, coarse: false, phone: false, delayMs: 0 }))],
    ["deliverable-card", renderToStaticMarkup(h(skeletons.DeliverableCardSkeleton, { delayMs: 0 }))],
    ["projects-wide", renderToStaticMarkup(h(MoveSkeleton, { delayMs: 0 }))],
    ["needs-you-list", renderToStaticMarkup(h(skeletons.NeedsYouListSkeleton, { delayMs: 0 }))],
    ["needs-rail", renderToStaticMarkup(h(skeletons.NeedsRailRowsSkeleton, { delayMs: 0 }))],
    ["thread-flow", renderToStaticMarkup(h(skeletons.ThreadFlowSkeleton, { rows: 4, delayMs: 0 }))],
    ["chat-drawer", renderToStaticMarkup(h(skeletons.ChatLogSkeleton, { delayMs: 0 }))],
    ["extra-drawer", renderToStaticMarkup(h(skeletons.ExtraSheetSkeleton, { delayMs: 0 }))],
  ] as const;

  for (const [name, html] of desktopSurfaces) {
    assert.match(html, /data-skeleton-group=""/, `${name} renders visible skeleton group`);
    const live = countLive(html);
    assert.ok(live >= 1 && live <= MOTION_CAPS.sheen.desktop, `${name} sheen count (${live}) must be 1..${MOTION_CAPS.sheen.desktop}`);
  }

  const phoneSurfaces = [
    ["deliverables-phone", renderToStaticMarkup(h(skeletons.DeliverablesListSkeleton, { wide: false, coarse: true, phone: true, delayMs: 0 }))],
    ["needs-rail-phone", renderToStaticMarkup(h(skeletons.NeedsRailRowsSkeleton, { phone: true, delayMs: 0 }))],
    ["thread-flow-phone", renderToStaticMarkup(h(skeletons.ThreadFlowSkeleton, { rows: 4, phone: true, delayMs: 0 }))],
    ["chat-drawer-phone", renderToStaticMarkup(h(skeletons.ChatLogSkeleton, { phone: true, delayMs: 0 }))],
  ] as const;

  for (const [name, html] of phoneSurfaces) {
    assert.match(html, /data-skeleton-group=""/, `${name} renders visible skeleton group`);
    const live = countLive(html);
    assert.ok(live >= 1 && live <= MOTION_CAPS.sheen.phone, `${name} phone sheen count (${live}) must be 1..${MOTION_CAPS.sheen.phone}`);
  }
});
