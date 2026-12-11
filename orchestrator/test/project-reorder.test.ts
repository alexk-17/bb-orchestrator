import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { autoScrollDelta, dropIndexAt } from "../app/list-reorder-drag.ts";
import { REORDER_PRESETS, draftSlugsForMode, moveItem, reorderKeyTarget, reorderableProjects } from "../app/project-reorder-model.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";

const ROOT = join(import.meta.dirname, "..");
after(() => cleanTsx());

const activeProject = (slug: string, priority: "urgent" | "high" | "normal" | "low", over: Record<string, unknown> = {}) => ({
  slug,
  priority,
  heldAt: null,
  archivedAt: null,
  createdAt: 10,
  mode: "active",
  lead: { address: `lead:${slug}`, threadId: `t-${slug}`, status: "active", mon: null, persona: null },
  threads: 0,
  openPlans: 0,
  status: null,
  monType: null,
  summary: { motion: "moving" },
  ...over,
});

test("list-reorder-drag dropIndexAt and autoScrollDelta handle boundaries and midpoints", () => {
  const mids = [100, 150, 200, 250, 300];
  assert.equal(dropIndexAt(80, mids, 4), 0);
  assert.equal(dropIndexAt(125, mids, 4), 1);
  assert.equal(dropIndexAt(225, mids, 4), 3);
  assert.equal(dropIndexAt(320, mids, 4), 4);
  assert.equal(dropIndexAt(100, mids, 0), 0);
  assert.equal(dropIndexAt(175, mids, 0), 1);
  assert.equal(dropIndexAt(320, mids, 0), 4);

  assert.equal(autoScrollDelta(200, 100, 400), 0);
  assert.ok(autoScrollDelta(110, 100, 400) < 0);
  assert.ok(autoScrollDelta(80, 100, 400) < autoScrollDelta(130, 100, 400));
  assert.ok(autoScrollDelta(390, 100, 400) > 0);
  assert.ok(autoScrollDelta(430, 100, 400) > autoScrollDelta(370, 100, 400));
});

test("project-reorder-model includes scoping projects and excludes held/quiet/archived, uses server previews, and maps keyboard", () => {
  assert.deepEqual(moveItem(["a", "b", "c", "d"], 3, 0), ["d", "a", "b", "c"]);
  assert.deepEqual(moveItem(["a", "b", "c", "d"], 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(moveItem(["a", "b", "c"], 1, 1), ["a", "b", "c"]);

  assert.equal(reorderKeyTarget("ArrowUp", 0, 5), null);
  assert.equal(reorderKeyTarget("ArrowUp", 2, 5), 1);
  assert.equal(reorderKeyTarget("ArrowDown", 4, 5), null);
  assert.equal(reorderKeyTarget("ArrowDown", 2, 5), 3);
  assert.equal(reorderKeyTarget("Home", 3, 5), 0);
  assert.equal(reorderKeyTarget("End", 1, 5), 4);
  assert.equal(reorderKeyTarget("Enter", 1, 5), null);

  assert.deepEqual(
    REORDER_PRESETS.map((p) => p.id),
    ["needs_you", "recent", "priority", "alpha", "custom"],
  );

  const projects = [
    activeProject("zeta", "urgent"),
    activeProject("alpha", "low"),
    activeProject("mid", "high"),
    activeProject("held-one", "urgent", { heldAt: 500 }),
    activeProject("quiet-one", "normal", { summary: { motion: "quiet" } }),
    activeProject("scoping-one", "high", { mode: "scoping" }),
    activeProject("gone", "urgent", { archivedAt: 123 }),
  ] as never[];

  const itemsByProject = new Map([["alpha", [{ id: "c1", kind: "card" as const, project: "alpha", at: 1, title: "Ask", card: {} as never }]]]);
  const { items, excludedCount } = reorderableProjects(projects, itemsByProject);
  assert.deepEqual(items.map((i) => i.slug), ["zeta", "alpha", "mid", "scoping-one"]);
  assert.equal(excludedCount, 2);

  const previews = { needsYou: ["alpha", "held-one", "zeta", "mid", "scoping-one"], recent: ["mid", "scoping-one", "alpha", "zeta"] };
  assert.deepEqual(draftSlugsForMode(items, "priority", [], previews), ["zeta", "mid", "scoping-one", "alpha"]);
  assert.deepEqual(draftSlugsForMode(items, "alpha", [], previews), ["alpha", "mid", "scoping-one", "zeta"]);
  assert.deepEqual(draftSlugsForMode(items, "needs_you", [], previews), ["alpha", "zeta", "mid", "scoping-one"]);
  assert.deepEqual(draftSlugsForMode(items, "recent", [], previews), ["mid", "scoping-one", "alpha", "zeta"]);
  assert.deepEqual(draftSlugsForMode(items, "custom", ["mid", "zeta"], previews), ["mid", "zeta", "scoping-one", "alpha"]);
});

test("project-reorder UI gates edits until pref+previews load, surfaces error+Retry, and keeps UI rules", async () => {
  for (const rel of ["app/project-reorder.tsx", "app/list-reorder-drag.ts", "app/project-reorder-model.ts"]) {
    const src = readFileSync(join(ROOT, rel), "utf8");
    assert.doesNotMatch(src, /border-l(?:-|\b)|borderLeft|border-left/, `${rel}: no left border or accent bar`);
    assert.doesNotMatch(src, /\b(?:group-has|peer-has|has-\[)/, `${rel}: no group-has, peer-has, or child has-* classes`);
  }

  stubSdkApp("test/sdk-app-stub.ts");
  const sdkApp = await import("./sdk-app-stub.ts");
  Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });
  const { ProjectReorderButton, ProjectReorderPanel } = await importTsx<typeof import("../app/project-reorder.tsx")>("app/project-reorder.tsx");

  const desktopHtml = renderToStaticMarkup(h(ProjectReorderButton, { onClick() {} }));
  assert.match(desktopHtml, /data-reorder-open/);
  assert.match(desktopHtml, /Reorder/);
  const phoneHtml = renderToStaticMarkup(h(ProjectReorderButton, { onClick() {}, phone: true }));
  assert.match(phoneHtml, /min-h-11/);

  const projects = [
    activeProject("zeta", "urgent"),
    activeProject("alpha", "low"),
    activeProject("held-one", "normal", { heldAt: 100 }),
  ] as never[];

  // Loading state: pref/previews not resolved yet -> loading skeleton, presets & Save disabled
  const loadingHtml = renderToStaticMarkup(
    h(ProjectReorderPanel, { open: true, useSheet: false, projects, onClose() {}, after() {} }),
  );
  assert.match(loadingHtml, /data-reorder-loading/);
  assert.doesNotMatch(loadingHtml, /data-reorder-row/);
  assert.match(loadingHtml, /disabled=""[^>]*data-reorder-save|data-reorder-save=""[^>]*disabled/);

  // Error state: pref RPC failed -> error message + Retry button, Save disabled
  sdkApp.stubQueryErrors.projectOrderPref = new Error("offline");
  try {
    const errHtml = renderToStaticMarkup(
      h(ProjectReorderPanel, { open: true, useSheet: true, projects, onClose() {}, after() {} }),
    );
    assert.match(errHtml, /data-reorder-load-error/);
    assert.match(errHtml, /data-reorder-retry/);
    assert.doesNotMatch(errHtml, /data-reorder-row/);
  } finally {
    delete sdkApp.stubQueryErrors.projectOrderPref;
  }

  // Ready state: renders active rows only + excluded count note, Save enabled
  const readyHtml = renderToStaticMarkup(
    h(ProjectReorderPanel, {
      open: true,
      useSheet: false,
      projects,
      pref: { mode: "custom", slugs: ["alpha", "zeta"], saved: true },
      previews: { needsYou: ["zeta", "alpha"], recent: ["alpha", "zeta"] },
      onClose() {},
      after() {},
    }),
  );
  assert.match(readyHtml, /data-reorder-row="alpha"/);
  assert.match(readyHtml, /data-reorder-row="zeta"/);
  assert.doesNotMatch(readyHtml, /data-reorder-row="held-one"/);
  assert.match(readyHtml, /data-reorder-excluded="1"/);
});
