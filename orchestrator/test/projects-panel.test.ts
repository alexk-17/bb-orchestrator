import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Projects } from "../contract.ts";
import { KEY_STEP } from "../app/column-widths.ts";
import {
  PROJECTS_HANDLE_WIDTH,
  PROJECTS_MAIN_MIN,
  PROJECTS_RAIL_DEFAULT,
  PROJECTS_RAIL_KEY,
  PROJECTS_RAIL_MIN,
  PROJECTS_RAIL_WIDE_SHARE,
  clampRailWidth,
  isRailWidened,
  loadRailState,
  loadRailWidth,
  projectsRailMax,
  saveRailState,
  saveRailWidth,
  setRailWidth,
  stepRailWidth,
  toggleRailWidth,
  wideRailWidth,
} from "../app/projects-model.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const NOW = Date.parse("2026-12-09T12:00:00.000Z");

function makeStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return {
    map: m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

function makeProject(over: Partial<Projects[number]> = {}): Projects[number] {
  return {
    slug: "fjord-mobile",
    priority: "normal",
    heldAt: null,
    archivedAt: null,
    mode: "active",
    lead: { address: "lead:fjord-mobile", threadId: "thr_lead_fm", status: "idle", mon: null },
    threads: 2,
    openPlans: 0,
    status: {
      by: "lead:fjord-mobile",
      goal: "Ship the mobile refresh",
      steps: [{ title: "Build", state: "current" }],
      waitingOn: { kind: "none", ref: null, label: null },
      waits: [],
      blockers: [],
      updatedAt: NOW - 60_000,
    },
    monType: null,
    summary: {
      motion: "moving",
      threads: { working: 1, total: 2 },
      leadWorking: false,
      needsYou: { count: 0, id: null, title: null, question: null, since: null },
      waits: [],
      blockers: [],
      statusOutOfDate: false,
      done: null,
      last: { text: "Building tests", at: NOW - 60_000 },
      leadIdleSince: NOW - 60_000,
    },
    prs: [],
    ...over,
  };
}

test("stored width keeps widths above 640, clamps at draw time when the pane is narrower, and ignores junk", () => {
  assert.equal(PROJECTS_RAIL_DEFAULT, 348);
  assert.ok(PROJECTS_RAIL_MIN >= 260 && PROJECTS_RAIL_MIN < PROJECTS_RAIL_DEFAULT);

  assert.equal(loadRailWidth(makeStore()), PROJECTS_RAIL_DEFAULT);
  assert.equal(loadRailWidth(makeStore({ [PROJECTS_RAIL_KEY]: JSON.stringify({ rail: 40 }) })), PROJECTS_RAIL_MIN);
  assert.equal(loadRailWidth(makeStore({ [PROJECTS_RAIL_KEY]: JSON.stringify({ rail: 920 }) })), 920);
  assert.equal(loadRailWidth(makeStore({ [PROJECTS_RAIL_KEY]: JSON.stringify({ rail: 1200 }) })), 1200);
  assert.equal(loadRailWidth(makeStore({ [PROJECTS_RAIL_KEY]: JSON.stringify({ rail: 462.6 }) })), 463);

  for (const junk of ["not json", "[]", "null", JSON.stringify({ rail: "wide" }), JSON.stringify({ other: 400 })]) {
    assert.equal(loadRailWidth(makeStore({ [PROJECTS_RAIL_KEY]: junk })), PROJECTS_RAIL_DEFAULT, junk);
  }

  const s = makeStore();
  saveRailWidth(510, s);
  assert.equal(loadRailWidth(s), 510);
  saveRailWidth(50, s);
  assert.equal(loadRailWidth(s), PROJECTS_RAIL_MIN);
  saveRailWidth(920, s);
  assert.equal(loadRailWidth(s), 920);

  const max900 = 900 - PROJECTS_MAIN_MIN - PROJECTS_HANDLE_WIDTH;
  const max1440 = 1440 - PROJECTS_MAIN_MIN - PROJECTS_HANDLE_WIDTH;
  const max1920 = 1920 - PROJECTS_MAIN_MIN - PROJECTS_HANDLE_WIDTH;
  assert.equal(projectsRailMax(0), null);
  assert.equal(projectsRailMax(1440), max1440);
  assert.equal(projectsRailMax(1920), max1920);
  assert.equal(projectsRailMax(900), max900);
  assert.equal(clampRailWidth(920, 1440), 920);
  assert.equal(clampRailWidth(1200, 1920), 1200);
  assert.equal(clampRailWidth(1200, 1440), max1440);
  assert.equal(clampRailWidth(920, 900), max900);
  assert.equal(clampRailWidth(100, 900), PROJECTS_RAIL_MIN);
});

test("widen toggle jumps to the 60% preset within bounds and restore returns to the last dragged width", () => {
  assert.equal(PROJECTS_RAIL_WIDE_SHARE, 0.6);
  assert.equal(wideRailWidth(1440), Math.round(1440 * 0.6));
  assert.equal(wideRailWidth(1920), Math.round(1920 * 0.6));
  assert.equal(wideRailWidth(900), 900 - PROJECTS_MAIN_MIN - PROJECTS_HANDLE_WIDTH);

  let state = { width: PROJECTS_RAIL_DEFAULT, restore: PROJECTS_RAIL_DEFAULT };
  assert.equal(isRailWidened(state.width, 1440), false);
  state = setRailWidth(state, 500, 1440);
  assert.deepEqual(state, { width: 500, restore: 500 });

  state = toggleRailWidth(state, 1440);
  assert.deepEqual(state, { width: wideRailWidth(1440), restore: 500 });
  assert.equal(isRailWidened(state.width, 1440), true);

  const s = makeStore();
  saveRailState(state, s);
  assert.deepEqual(loadRailState(s), { width: wideRailWidth(1440), restore: 500 });

  state = toggleRailWidth(loadRailState(s), 1440);
  assert.deepEqual(state, { width: 500, restore: 500 });
  assert.equal(isRailWidened(state.width, 1440), false);

  state = setRailWidth({ width: 480, restore: 480 }, 960, 1440);
  assert.deepEqual(state, { width: 960, restore: 480 });
  assert.equal(isRailWidened(state.width, 1440), true);
  assert.deepEqual(toggleRailWidth(state, 1440), { width: 480, restore: 480 });

  // When a saved restore width no longer fits below the current pane's preset, restore falls back to default.
  assert.deepEqual(toggleRailWidth({ width: 1152, restore: 800 }, 1000), {
    width: PROJECTS_RAIL_DEFAULT,
    restore: PROJECTS_RAIL_DEFAULT,
  });
});

test("reset removes the stored width and restores the default", () => {
  const s = makeStore();
  saveRailWidth(520, s);
  assert.equal(s.map.has(PROJECTS_RAIL_KEY), true);
  assert.equal(loadRailWidth(s), 520);

  saveRailWidth(null, s);
  assert.equal(s.map.has(PROJECTS_RAIL_KEY), false);
  assert.equal(loadRailWidth(s), PROJECTS_RAIL_DEFAULT);

  saveRailWidth(500, s);
  saveRailWidth(PROJECTS_RAIL_DEFAULT, s);
  assert.equal(s.map.has(PROJECTS_RAIL_KEY), false);
});

test("blocked storage falls back to default and never throws", () => {
  const blocked = {
    getItem: () => {
      throw new Error("SecurityError");
    },
    setItem: () => {
      throw new Error("SecurityError");
    },
    removeItem: () => {
      throw new Error("SecurityError");
    },
  };
  assert.equal(loadRailWidth(blocked), PROJECTS_RAIL_DEFAULT);
  assert.doesNotThrow(() => saveRailWidth(480, blocked));
  assert.doesNotThrow(() => saveRailWidth(null, blocked));
  assert.equal(loadRailWidth(null), PROJECTS_RAIL_DEFAULT);
  assert.doesNotThrow(() => saveRailWidth(480, null));

  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      throw new DOMException("denied", "SecurityError");
    },
  });
  try {
    assert.equal(loadRailWidth(), PROJECTS_RAIL_DEFAULT);
    assert.doesNotThrow(() => saveRailWidth(480));
    assert.doesNotThrow(() => saveRailWidth(null));
  } finally {
    if (had) Object.defineProperty(globalThis, "localStorage", had);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("keyboard resize moves the right panel left to widen past 640, right to narrow, and clamps at bounds", () => {
  const max900 = 900 - PROJECTS_MAIN_MIN - PROJECTS_HANDLE_WIDTH;
  const max1440 = 1440 - PROJECTS_MAIN_MIN - PROJECTS_HANDLE_WIDTH;
  assert.equal(stepRailWidth(PROJECTS_RAIL_DEFAULT, "ArrowLeft", 1440), PROJECTS_RAIL_DEFAULT + KEY_STEP);
  assert.equal(stepRailWidth(640, "ArrowLeft", 1440), 640 + KEY_STEP);
  assert.equal(stepRailWidth(PROJECTS_RAIL_DEFAULT, "ArrowRight", 1440), PROJECTS_RAIL_DEFAULT - KEY_STEP);
  assert.equal(stepRailWidth(PROJECTS_RAIL_MIN, "ArrowRight", 1440), PROJECTS_RAIL_MIN);
  assert.equal(stepRailWidth(max1440, "ArrowLeft", 1440), max1440);
  assert.equal(stepRailWidth(480, "ArrowLeft", 900), max900);
  assert.equal(stepRailWidth(420, "Home", 1440), PROJECTS_RAIL_MIN);
  assert.equal(stepRailWidth(420, "End", 1440), max1440);
  assert.equal(stepRailWidth(420, "End", 900), max900);
  assert.equal(stepRailWidth(420, "ArrowUp", 1440), null);
  assert.equal(stepRailWidth(420, "Enter", 1440), null);
});

test("desktop Projects draws a labelled keyboard-reachable handle, rail expand toggle, and keeps widths above 640; phone and two-pane draw none", async () => {
  const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
  const { railCss } = await importTsx<typeof import("../app/projects-rail.tsx")>("app/projects-rail.tsx");
  const baseProps = {
    projects: [makeProject()],
    queue: [],
    reviews: [],
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: "fjord-mobile" as string | null,
    onPick() {},
  };

  const desktopHtml = renderToStaticMarkup(h(MoveProjects, baseProps));
  assert.match(desktopHtml, /data-rail-handle=""/);
  assert.match(desktopHtml, /role="separator"/);
  assert.match(desktopHtml, /tabIndex="0"|tabindex="0"/i);
  assert.match(desktopHtml, /aria-orientation="vertical"/);
  assert.match(desktopHtml, /aria-label="Resize side panel"/);
  assert.match(desktopHtml, new RegExp(`aria-valuemin="${PROJECTS_RAIL_MIN}"`));
  assert.match(desktopHtml, new RegExp(`aria-valuenow="${PROJECTS_RAIL_DEFAULT}"`));
  assert.match(desktopHtml, /data-rail-expand=""/);
  assert.match(desktopHtml, /data-size="icon-sm"[^>]*aria-label="Widen"|aria-label="Widen"[^>]*data-size="icon-sm"/);
  assert.match(
    desktopHtml,
    new RegExp(`grid-template-columns:\\s*minmax\\(0, 1fr\\) ${PROJECTS_HANDLE_WIDTH}px clamp\\(${PROJECTS_RAIL_MIN}px, var\\(--p-rail-w, ${PROJECTS_RAIL_DEFAULT}px\\), calc\\(100% - ${PROJECTS_MAIN_MIN + PROJECTS_HANDLE_WIDTH}px\\)\\)`),
    "grid template clamps to pane width minus main min and handle with no fixed 640px cap",
  );

  const coarse = railCss.slice(railCss.indexOf("@media (pointer: coarse)"));
  assert.match(coarse, /\.p-rail-expand \{ min-height: 44px; min-width: 44px; \}/);

  // Stored width above 640 is kept and passed directly to the grid variable when the pane allows it.
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const fake = makeStore({ [PROJECTS_RAIL_KEY]: JSON.stringify({ rail: 864 }) });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: fake });
  try {
    const wideHtml = renderToStaticMarkup(h(MoveProjects, { ...baseProps, picked: null }));
    assert.match(wideHtml, /--p-rail-w:864px/);
    assert.match(wideHtml, /aria-valuenow="864"/);
  } finally {
    if (had) Object.defineProperty(globalThis, "localStorage", had);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }

  // Handle stays outside the inert rail so it remains operable while a sheet is open
  const asideMatch = desktopHtml.match(/<aside class="p-col-rail"[\s\S]*?<\/aside>/);
  assert.ok(asideMatch, "wide rail is rendered");
  assert.doesNotMatch(asideMatch[0]!, /data-rail-handle/, "handle must not sit inside the inert rail");

  const phoneHtml = renderToStaticMarkup(h(MoveProjects, { ...baseProps, phone: true }));
  assert.doesNotMatch(phoneHtml, /data-rail-handle/, "phone renders no resize handle");
  assert.doesNotMatch(phoneHtml, /role="separator"/, "phone renders no resize separator");
  assert.doesNotMatch(phoneHtml, /data-rail-expand/, "phone renders no rail expand toggle");

  const twoPaneHtml = renderToStaticMarkup(h(MoveProjects, { ...baseProps, twoPane: true }));
  assert.doesNotMatch(twoPaneHtml, /data-rail-handle/, "two-pane renders no resize handle");
  assert.doesNotMatch(twoPaneHtml, /data-rail-expand/, "two-pane renders no rail expand toggle");

  const src = readFileSync(new URL("../app/desktop-projects.tsx", import.meta.url), "utf8");
  assert.match(src, /requestAnimationFrame/, "pointer move batches CSS var writes per animation frame");
  assert.match(src, /--p-rail-w/, "drag updates one CSS variable");
  assert.doesNotMatch(src, /createElement\(/, "drag creates no DOM elements");
  assert.match(src, /onLostPointerCapture=\{endHandleDrag\}/, "lost pointer capture ends the drag cleanly");
  assert.match(src, /window\.addEventListener\("blur", finishDrag\)/, "window blur ends an active drag cleanly");
  assert.match(src, /if \(d\.moved && d\.pending !== d\.startWidth\)/, "a bare click without movement never overwrites the stored width");
  assert.doesNotMatch(src, /\.p-rail-handle[\s\S]*?margin-left:\s*-/, "handle sits in its own track and does not overhang the list scrollbar");
  assert.match(src, /onHandleDoubleClick = \(\) => \{\s*toggleRailWide\(\);/, "double-clicking the handle uses the same widen/restore toggle");
});
