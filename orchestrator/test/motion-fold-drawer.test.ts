// Why: fold reveals, rotating chevrons, right-rail drawer and two-pane detail must keep closing elements mounted until exit finishes and snap immediately under prefers-reduced-motion and data-motion-paused.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h, useRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  FOLD_DRAWER_MOTION,
  FOLD_DRAWER_MOTION_CAPS,
  MOTION,
  foldDrawerMotionCss,
  motionCss,
  resetActiveFoldsForTest,
  useDetailPresence,
  useDrawerPresence,
  useFoldPresence,
} from "../app/motion.ts";
import { installDom } from "./mini-dom.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { FoldSection } = await importTsx<typeof import("../app/fold-section.tsx")>("app/fold-section.tsx");
const { TwoPaneShell } = await importTsx<typeof import("../app/two-pane.tsx")>("app/two-pane.tsx");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("fold/drawer motion tokens stay within 180-260ms, animate only transform/opacity/grid-template-rows, and stop under pause and reduced-motion", () => {
  for (const [k, ms] of [
    ["foldOpenMs", FOLD_DRAWER_MOTION.foldOpenMs],
    ["foldCloseMs", FOLD_DRAWER_MOTION.foldCloseMs],
    ["chevronMs", FOLD_DRAWER_MOTION.chevronMs],
    ["drawerOpenMs", FOLD_DRAWER_MOTION.drawerOpenMs],
    ["drawerCloseMs", FOLD_DRAWER_MOTION.drawerCloseMs],
    ["detailEnterMs", FOLD_DRAWER_MOTION.detailEnterMs],
    ["detailExitMs", FOLD_DRAWER_MOTION.detailExitMs],
  ] as const) {
    assert.ok(ms >= 180 && ms <= 260, `${k} (${ms}ms) must be 180-260ms`);
  }
  assert.equal(FOLD_DRAWER_MOTION.ease, MOTION.ease);
  assert.equal(FOLD_DRAWER_MOTION.easeExit, MOTION.easeExit);
  assert.ok(motionCss.includes(foldDrawerMotionCss), "foldDrawerMotionCss is composed into motionCss");
  assert.doesNotMatch(foldDrawerMotionCss, /:has\(/, "zero :has() selectors");
  assert.doesNotMatch(foldDrawerMotionCss, /#[0-9a-f]{3,8}\b|\brgba?\(|\boklch\(/i, "zero colour literals");

  for (const m of foldDrawerMotionCss.matchAll(/@keyframes\s+([\w-]+)\s*\{([\s\S]*?\})\s*\}/g)) {
    for (const decl of m[2]!.matchAll(/([a-z-]+)\s*:/gi)) {
      const prop = decl[1]!.toLowerCase();
      assert.ok(prop === "transform" || prop === "opacity", `@keyframes ${m[1]} disallowed property: ${prop}`);
    }
  }

  const pausedIdx = foldDrawerMotionCss.indexOf("[data-motion-paused]");
  const reducedIdx = foldDrawerMotionCss.indexOf("@media (prefers-reduced-motion: reduce)");
  assert.ok(pausedIdx >= 0 && reducedIdx > pausedIdx, "both data-motion-paused and prefers-reduced-motion blocks exist");

  const pausedBlock = foldDrawerMotionCss.slice(pausedIdx, reducedIdx);
  const reducedBlock = foldDrawerMotionCss.slice(reducedIdx);
  for (const [name, block] of [
    ["paused", pausedBlock],
    ["reduced", reducedBlock],
  ] as const) {
    for (const v of [
      "--motion-fold-open: 0ms;",
      "--motion-fold-close: 0ms;",
      "--motion-chevron: 0ms;",
      "--motion-drawer-open: 0ms;",
      "--motion-drawer-close: 0ms;",
      "--motion-detail-enter: 0ms;",
      "--motion-detail-exit: 0ms;",
    ]) {
      assert.ok(block.includes(v), `${name} block zeroes ${v}`);
    }
    assert.match(block, /transition:\s*none;/, `${name} disables transitions`);
    assert.match(block, /animation:\s*none;/, `${name} disables animations`);
  }
});

test("closing right-rail drawer stays mounted until exit finishes, and snaps immediately under reduced-motion or data-motion-paused", async () => {
  const dom = installDom({ width: 1440 });
  try {
    function DrawerHarness({ sheet, paused }: { sheet: { id: string } | null; paused?: boolean }) {
      const rootRef = useRef<HTMLDivElement>(null);
      const drawer = useDrawerPresence(sheet, sheet ? `item:${sheet.id}` : null, rootRef);
      return h(
        "div",
        { ref: rootRef, "data-desktop-projects": "", "data-motion-paused": paused ? "" : undefined },
        drawer.mounted && drawer.value
          ? h("aside", {
              className: "p-sheet",
              "data-ask-sheet": drawer.value.id,
              "data-drawer-state": drawer.phase,
              "aria-hidden": drawer.phase === "closing" ? "true" : undefined,
            })
          : null,
      );
    }

    const view = dom.mount(h(DrawerHarness, { sheet: { id: "synth-ask-1" } }));
    const openEl = view.container.querySelector("[data-ask-sheet]");
    assert.ok(openEl, "drawer mounted while open");
    assert.equal(openEl.getAttribute("data-drawer-state"), "open");

    view.rerender(h(DrawerHarness, { sheet: null }));
    const closingEl = view.container.querySelector("[data-ask-sheet]");
    assert.ok(closingEl, "closing drawer stays mounted right after close");
    assert.equal(closingEl.getAttribute("data-ask-sheet"), "synth-ask-1", "retains exiting sheet id");
    assert.equal(closingEl.getAttribute("data-drawer-state"), "closing");
    assert.equal(closingEl.getAttribute("aria-hidden"), "true");

    await sleep(Math.floor(FOLD_DRAWER_MOTION.drawerCloseMs / 2));
    assert.ok(view.container.querySelector("[data-ask-sheet]"), "drawer stays mounted mid-exit");

    await sleep(FOLD_DRAWER_MOTION.drawerCloseMs + 80);
    assert.equal(view.container.querySelector("[data-ask-sheet]"), null, "drawer unmounts after exit ends");

    view.rerender(h(DrawerHarness, { sheet: { id: "synth-ask-2" }, paused: true }));
    assert.equal(view.container.querySelector("[data-ask-sheet]")?.getAttribute("data-drawer-state"), "open");
    view.rerender(h(DrawerHarness, { sheet: null, paused: true }));
    assert.equal(view.container.querySelector("[data-ask-sheet]"), null, "paused drawer unmounts immediately on close");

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
      view.rerender(h(DrawerHarness, { sheet: { id: "synth-ask-3" }, paused: false }));
      assert.equal(view.container.querySelector("[data-ask-sheet]")?.getAttribute("data-drawer-state"), "open");
      view.rerender(h(DrawerHarness, { sheet: null, paused: false }));
      assert.equal(view.container.querySelector("[data-ask-sheet]"), null, "reduced-motion drawer unmounts immediately on close");
    } finally {
      dom.win.matchMedia = origMatchMedia;
      (globalThis as Record<string, unknown>).matchMedia = origMatchMedia;
    }

    view.unmount();
  } finally {
    await dom.cleanup();
  }
});

test("folds keep content mounted during close, respect MOTION_CAPS, and snap instantly when paused or reduced-motion", async () => {
  const dom = installDom({ width: 1440 });
  resetActiveFoldsForTest();
  try {
    function FoldHarness({ open, paused }: { open: boolean; paused?: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      const fold = useFoldPresence(open, ref);
      return h(
        "div",
        { "data-orch": "", "data-motion-paused": paused ? "" : undefined },
        h(
          "div",
          { ref, className: "orch-fold-grid", "data-fold-state": fold.phase },
          fold.mounted ? h("div", { className: "orch-fold-inner", "data-fold-body": "" }, "Synthetic body") : null,
        ),
      );
    }

    const view = dom.mount(h(FoldHarness, { open: false }));
    assert.equal(view.container.querySelector("[data-fold-body]"), null, "closed fold mounts no body");

    view.rerender(h(FoldHarness, { open: true }));
    assert.equal(view.container.querySelector(".orch-fold-grid")?.getAttribute("data-fold-state"), "opening");
    assert.ok(view.container.querySelector("[data-fold-body]"), "opening fold mounts body");
    await sleep(30);
    assert.equal(view.container.querySelector(".orch-fold-grid")?.getAttribute("data-fold-state"), "entering");
    await sleep(FOLD_DRAWER_MOTION.foldOpenMs + 80);
    assert.equal(view.container.querySelector(".orch-fold-grid")?.getAttribute("data-fold-state"), "open");

    view.rerender(h(FoldHarness, { open: false }));
    assert.equal(view.container.querySelector(".orch-fold-grid")?.getAttribute("data-fold-state"), "closing");
    assert.ok(view.container.querySelector("[data-fold-body]"), "closing fold keeps body mounted during exit");
    await sleep(FOLD_DRAWER_MOTION.foldCloseMs + 80);
    assert.equal(view.container.querySelector(".orch-fold-grid")?.getAttribute("data-fold-state"), "closed");
    assert.equal(view.container.querySelector("[data-fold-body]"), null, "fold unmounts body after close ends");

    view.rerender(h(FoldHarness, { open: true, paused: true }));
    assert.equal(view.container.querySelector(".orch-fold-grid")?.getAttribute("data-fold-state"), "open");
    view.rerender(h(FoldHarness, { open: false, paused: true }));
    assert.equal(view.container.querySelector(".orch-fold-grid")?.getAttribute("data-fold-state"), "closed");
    assert.equal(view.container.querySelector("[data-fold-body]"), null);

    function MultiFold({ open }: { open: boolean }) {
      const count = FOLD_DRAWER_MOTION_CAPS.folds.desktop + 2;
      return h(
        "div",
        null,
        Array.from({ length: count }, (_, i) => h(FoldHarness, { key: i, open })),
      );
    }
    const multi = dom.mount(h(MultiFold, { open: false }));
    multi.rerender(h(MultiFold, { open: true }));
    const states = multi.container.querySelectorAll(".orch-fold-grid").map((el) => el.getAttribute("data-fold-state"));
    assert.equal(states.filter((s) => s === "opening").length, FOLD_DRAWER_MOTION_CAPS.folds.desktop);
    assert.equal(states.filter((s) => s === "open").length, 2, "excess folds beyond MOTION_CAPS snap open");

    multi.unmount();
    view.unmount();
  } finally {
    resetActiveFoldsForTest();
    await dom.cleanup();
  }
});

test("two-pane detail keeps exiting pane mounted until exit finishes and snaps under pause", async () => {
  const dom = installDom({ width: 900 });
  try {
    function DetailHarness({ detailKey, paused }: { detailKey: string | null; paused?: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      const stage = useDetailPresence(detailKey, detailKey ? `panel:${detailKey}` : "empty", ref);
      return h(
        "div",
        { ref, "data-two-pane": "projects", "data-motion-paused": paused ? "" : undefined },
        h("div", { "data-detail-current": "", "data-detail-state": stage.currentPhase }, detailKey ?? "empty"),
        stage.exiting ? h("div", { "data-detail-exit": "", "data-detail-state": "closing" }, stage.exiting.value) : null,
      );
    }

    const view = dom.mount(h(DetailHarness, { detailKey: "talk:birch" }));
    assert.equal(view.container.querySelector("[data-detail-exit]"), null);

    view.rerender(h(DetailHarness, { detailKey: "project:birch" }));
    const exitEl = view.container.querySelector("[data-detail-exit]");
    assert.ok(exitEl, "closing talk detail stays mounted in exit layer");
    assert.equal(exitEl.textContent, "panel:talk:birch");
    assert.equal(exitEl.getAttribute("data-detail-state"), "closing");

    await sleep(FOLD_DRAWER_MOTION.detailExitMs + 80);
    assert.equal(view.container.querySelector("[data-detail-exit]"), null, "exit layer unmounts after exit ends");

    view.rerender(h(DetailHarness, { detailKey: "talk:birch", paused: true }));
    assert.equal(view.container.querySelector("[data-detail-exit]"), null);
    assert.equal(view.container.querySelector("[data-detail-current]")?.getAttribute("data-detail-state"), "open");

    view.unmount();
  } finally {
    await dom.cleanup();
  }
});

test("FoldSection renders single rotating chevron and TwoPaneShell renders detail stage wrapper", () => {
  const closedHtml = renderToStaticMarkup(
    h(FoldSection, { projectSlug: "birch", sectionId: "prs", title: "Open PRs", count: 2, defaultOpen: false, bar: true, children: () => h("div", { "data-row": "" }, "PR") }),
  );
  assert.match(closedHtml, /data-fold-chevron="" data-open="false"/);
  assert.doesNotMatch(closedHtml, /data-row=/, "folded bar mounts zero rows");

  const openHtml = renderToStaticMarkup(
    h(FoldSection, { projectSlug: "birch", sectionId: "prs", title: "Open PRs", count: 2, defaultOpen: true, bar: true, children: () => h("div", { "data-row": "" }, "PR") }),
  );
  assert.match(openHtml, /data-fold-chevron="" data-open="true"/);
  assert.match(openHtml, /class="orch-fold-grid" data-fold-state="open"/);
  assert.match(openHtml, /class="orch-fold-inner"/);

  const shellHtml = renderToStaticMarkup(
    h(TwoPaneShell, { view: "projects", width: 769, list: h("div", null, "list"), detail: h("div", null, "detail"), detailKey: "project:birch" }),
  );
  assert.match(shellHtml, /data-detail-current="" data-detail-state="open"/);
});
