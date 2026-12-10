import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  TWO_PANE_MIN_H,
  TWO_PANE_MIN_W,
  TWO_PANE_OFF_H,
  isTwoPane,
  listPaneWidth,
  nextAskAfter,
  nextDeliverableAfter,
  orderedProjectItems,
  resolveProjectsSelection,
  selectHow,
} from "../app/two-pane-model.ts";
import { ownerQueue, projectReviews } from "../app/owner-queue.ts";
import { action, card, project, proof } from "./fixtures/drilldown.ts";
import type { DeliverableRows, Deliverables, Projects } from "../contract.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { TwoPaneDelivered, TwoPaneProjects } = await importTsx<typeof import("../app/two-pane.tsx")>("app/two-pane.tsx");
const { DeliverableIndexProvider } = await importTsx<typeof import("../app/deliverable-prefetch.tsx")>("app/deliverable-prefetch.tsx");
const { TooltipProvider } = await importTsx<typeof import("../app/ui/tooltip.tsx")>("app/ui/tooltip.tsx");

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("isTwoPane activates with hysteresis and holds while editing", () => {
  assert.equal(isTwoPane(true, 769, 591), true, "951x669 with rail");
  assert.equal(isTwoPane(true, 708, 548), true, "890x626 with rail");
  assert.equal(isTwoPane(true, TWO_PANE_MIN_W, TWO_PANE_MIN_H), true, "on at >= 440");
  assert.equal(isTwoPane(true, TWO_PANE_MIN_W, TWO_PANE_MIN_H - 1), false, "off below 440 when not latched");
  assert.equal(isTwoPane(true, 708, TWO_PANE_OFF_H + 1, { wasOn: true }), true, "hysteresis holds above 360");
  assert.equal(isTwoPane(true, 708, TWO_PANE_OFF_H, { wasOn: true }), false, "turns off at <= 360 when not editing");
  assert.equal(isTwoPane(true, 708, 250, { wasOn: true, editing: true }), true, "soft keyboard height drop holds while editing");
  assert.equal(isTwoPane(true, 626, 250, { wasOn: true, editing: true }), false, "folding narrower drops two-pane even while editing");
  assert.equal(isTwoPane(true, 654, 272), false, "844x390 phone landscape stays one pane");
  assert.equal(isTwoPane(true, 390, 666), false, "phone portrait stays one pane");
  assert.equal(isTwoPane(false, 1168, 852), false, "fine pointer stays off");
  assert.equal(isTwoPane(false, 769, 591, { wasOn: true, editing: true }), false, "fine pointer never latches");
});

test("app.tsx passes the coarse pointer and editing latch into isTwoPane, and panes.tsx measures pane body", () => {
  const app = src("app.tsx");
  assert.match(app, /const touch = useCoarsePointer\(\);/, "coarse pointer comes from useCoarsePointer");
  assert.match(app, /isTwoPane\(touch,\s*width,\s*height,\s*\{\s*wasOn:\s*twoPaneLatch\.current\.get\(id\)\s*\?\?\s*false,\s*editing\s*\}\)/, "app.tsx passes coarse pointer, pane size, latch and editing state into isTwoPane");
  const panes = src("app/panes.tsx");
  assert.match(panes, /useSize\(bodyRef\)/, "PaneView measures bodyRef excluding pane header");
  assert.match(panes, /isEditableTarget/, "PaneView tracks editable focus inside the pane");
});

test("listPaneWidth matches foldable widths", () => {
  assert.equal(listPaneWidth(769), 320);
  assert.equal(listPaneWidth(708), 300);
});

test("selectHow pushes the first explicit pick and replaces subsequent switches", () => {
  assert.equal(selectHow(false), "push");
  assert.equal(selectHow(true), "replace");
});

test("orderedProjectItems orders project asks before loose asks and resolves selection cleanly", () => {
  const loose = { ...action, id: "oa-loose", project: "", title: "Loose action", key: "loose" };
  const idle = {
    ...project,
    slug: "harbor",
    lead: { address: "lead:harbor", threadId: "t-harbor", status: "idle" },
    status: { ...project.status!, waitingOn: { kind: "none", label: null, ref: null }, blockers: [] },
  } as unknown as Projects[number];
  const needs = { cards: [card], deferred: [], interactions: [], actions: [action, loose], presets: [], triaging: [] };
  const queue = ownerQueue(needs as never);
  const reviews = projectReviews([proof(true)]);

  const { asks, projects } = orderedProjectItems([project, idle], queue, reviews, needs as never);
  assert.equal(asks.length, 4);
  assert.equal(asks[asks.length - 1]!.id, loose.id, "loose ask sits after project asks");

  const def = resolveProjectsSelection(asks, projects, undefined, null);
  assert.equal(def?.kind, "ask");
  if (def?.kind === "ask") assert.equal(def.item.id, asks[0]!.id);

  const picked = resolveProjectsSelection(asks, projects, `card:${asks[1]!.id}`, null);
  assert.equal(picked?.kind, "ask");
  if (picked?.kind === "ask") assert.equal(picked.item.id, asks[1]!.id);

  const proj = resolveProjectsSelection(asks, projects, undefined, "harbor");
  assert.equal(proj?.kind, "project");
  if (proj?.kind === "project") assert.equal(proj.project.slug, "harbor");

  const gone = resolveProjectsSelection(asks, projects, "missing-id", null, 2);
  assert.equal(gone?.kind, "ask");
  if (gone?.kind === "ask") assert.equal(gone.item.id, asks[2]!.id);

  const noAsks = resolveProjectsSelection([], projects, undefined, null);
  assert.equal(noAsks?.kind, "project");
});

test("nextAskAfter moves to the next ask, honoring non-zero fallback index when the answered ask already disappeared", () => {
  const items = ["a", "b", "c", "d"].map((id) => ({ id })) as never[];
  assert.equal(nextAskAfter(items, "a")?.id, "b");
  assert.equal(nextAskAfter(items, "b")?.id, "c");
  assert.equal(nextAskAfter(items, "d")?.id, "c");
  assert.equal(nextAskAfter([items[0]!], "a"), null);
  assert.equal(nextAskAfter([items[0]!, items[2]!, items[3]!], "b", 1)?.id, "c", "uses prevIndex=1 instead of jumping to index 0");
  assert.equal(nextAskAfter([items[0]!, items[1]!], "c", 2)?.id, "b", "clamps prevIndex at end of list");
});

test("nextDeliverableAfter honors fallback index when refetch removes the approved deliverable first", () => {
  assert.equal(nextDeliverableAfter(["r0", "r1", "r2", "r3", "r4"], ["r0", "r1", "r2", "r3", "r4"], "r2"), "r3");
  assert.equal(nextDeliverableAfter(["r0", "r1", "r3", "r4"], ["r0", "r1", "r2", "r3", "r4"], "r2", 2), "r3", "lands on r3 instead of jumping back to r0");
  assert.equal(nextDeliverableAfter(["r0", "r1", "r2"], ["r0", "r1", "r2", "r3"], "r3", 3), "r2", "clamps at end of review list");
  assert.equal(nextDeliverableAfter(["d1"], ["d1", "d3"], "d1", 0), "d1");
  assert.equal(nextDeliverableAfter([], ["d3"], "missing", 0), "d3");
  assert.equal(nextDeliverableAfter([], [], "missing", 0), null);
});

test("TwoPaneProjects renders desktop cards on the left and the opened desktop project with its action menu on the right", () => {
  const needs = { cards: [card], deferred: [], interactions: [], actions: [action], presets: [], triaging: [] };
  const queue = ownerQueue(needs as never);
  const reviews = projectReviews([proof(true)]);
  const html = renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(TwoPaneProjects, {
        width: 769,
        detail: "kite",
        queue,
        reviews,
        q: { data: [project], error: null, refetch: async () => {} },
        refetchAll() {},
        lanesFrom: undefined,
        needs: needs as never,
        openCard() {},
        refs: null,
        scope: { data: undefined, error: null, refetch: async () => {} },
        deliverables: [proof(true)],
        onSelectAsk() {},
        onSelectProject() {},
        onClearSelection() {},
        onScope() {},
      }),
    ),
  );
  assert.ok(html.includes('data-two-pane="projects"'), "renders two-pane shell");
  assert.ok(html.includes("data-list-pane"), "renders list pane");
  assert.ok(html.includes("data-detail-pane"), "renders detail pane");
  const listHtml = html.slice(html.indexOf("data-list-pane"), html.indexOf("data-detail-pane"));
  assert.ok(listHtml.includes('data-desktop-projects=""'), "list pane uses desktop Projects");
  assert.ok(listHtml.includes('data-project-item="kite"'), "list pane renders desktop project card");
  const detailHtml = html.slice(html.indexOf("data-detail-pane"));
  assert.ok(detailHtml.includes('data-project-detail="kite"'), "detail pane renders desktop opened project");
  assert.ok(detailHtml.includes('data-project-expand="kite"'), "detail pane renders expanded project body");
  assert.ok(detailHtml.includes('data-more="kite"'), "project detail renders the More action menu trigger");
  assert.ok(detailHtml.includes('aria-label="More for kite"'), "action menu is labeled for the project");
  assert.ok(detailHtml.includes('data-book="kite"'), "two-pane project detail mounts ProjectBook for pinned docs");
  assert.ok(detailHtml.includes('data-detail-view="pathways"'), "two-pane project detail mounts PathwaysPart");
  const menuSrc = src("app/project-menu.tsx");
  assert.match(menuSrc, /<MoreMenu[\s\S]*?onArchive=[\s\S]*?askStatus=\{askStatus\}[\s\S]*?askInMenu[\s\S]*?onPin=\{onPin\}[\s\S]*?onMove=/, "ProjectMoreMenu wires MoreMenu with onPin");
  assert.match(menuSrc, /<ArchiveConfirm\b/, "ProjectMoreMenu includes ArchiveConfirm");
  assert.match(menuSrc, /data-archive-force=/, "ArchiveConfirm supports force-archive");
  assert.match(menuSrc, /<MoveConfirm\b/, "ProjectMoreMenu includes MoveConfirm");

  const talkHtml = renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(TwoPaneProjects, {
        width: 951,
        detail: null,
        picked: "kite",
        queue: [],
        reviews: [],
        q: { data: [project], error: null, refetch: async () => {} },
        refetchAll() {},
        lanesFrom: undefined,
        needs: { cards: [], deferred: [], triaging: [], presets: [], actions: [] } as never,
        openCard() {},
        refs: null,
        scope: { data: undefined, error: null, refetch: async () => {} },
        deliverables: [proof(true)],
        onPick() {},
        onSelectAsk() {},
        onSelectProject() {},
        onClearSelection() {},
        onScope() {},
      }),
    ),
  );
  const talkDetail = talkHtml.slice(talkHtml.indexOf("data-detail-pane"));
  assert.ok(talkDetail.includes('data-talk-sheet="kite"'), "picked=@slug opens Talk to lead in right pane");
  assert.ok(talkDetail.includes("overflow-hidden"), "Talk to lead clamps right pane scroll container");

  const defCard = { id: "d-def-1", rev: 1, project: "kite", title: "Deferred ask", deferredUntil: null };
  const defHtml = renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(TwoPaneProjects, {
        width: 951,
        target: "d-def-1",
        detail: null,
        queue: [],
        reviews: [],
        q: { data: [project], error: null, refetch: async () => {} },
        refetchAll() {},
        lanesFrom: undefined,
        needs: { cards: [], deferred: [defCard], triaging: [], presets: [], actions: [] } as never,
        openCard() {},
        refs: null,
        scope: { data: undefined, error: null, refetch: async () => {} },
        deliverables: [proof(true)],
        onPick() {},
        onSelectAsk() {},
        onSelectProject() {},
        onClearSelection() {},
        onScope() {},
      }),
    ),
  );
  const defDetail = defHtml.slice(defHtml.indexOf("data-detail-pane"));
  assert.ok(defDetail.includes('data-extra-sheet="deferred"'), "deferred ~ask deep link renders Deferred in right pane");
  assert.ok(defDetail.includes("Deferred ask"), "Deferred card is shown in right pane");
});

test("TwoPaneDelivered keeps both panes and falls back when item is off-tab or missing, and handles Withdrawn cleanly", () => {
  const rev1 = { ...proof(true), id: "v-rev-1", title: "First in review", updatedAt: Date.parse("2026-12-02T05:00:00.000Z") };
  const rev2 = { ...proof(true), id: "v-rev-2", title: "Second in review", updatedAt: Date.parse("2026-12-02T04:00:00.000Z") };
  const withdrawn = {
    ...proof(false),
    id: "v-withdrawn-1",
    title: "Withdrawn draft report",
    state: "withdrawn" as const,
    withdrawn: { at: "2026-12-01T12:00:00.000Z", by: "lead:kite", reason: "Superseded" },
    updatedAt: Date.parse("2026-12-01T12:00:00.000Z"),
  };
  const boardItem = { ...proof(false), id: "v-board-1", title: "Board proof", board: { id: "b-1", title: "Multiplayer" } };
  const scopeItem = { ...proof(false), id: "v-scope-1", title: "Scope proof", scope: true, scopeTask: "st-1" };
  const rows = [rev1, rev2, withdrawn, boardItem, scopeItem] as unknown as DeliverableRows;

  sdkApp.stubQueryResults.deliverableIndex = [];
  sdkApp.stubQueryResults.outputs = [];
  sdkApp.stubQueryResults.projectOrder = [];
  sdkApp.stubQueryResults.deliverableFolders = { folders: {} };

  const renderDelivered = (props: { item?: string; initialFilter?: "decided" | "withdrawn"; data?: DeliverableRows }) =>
    renderToStaticMarkup(
      h(
        TooltipProvider,
        null,
        h(
          DeliverableIndexProvider,
          null,
          h(TwoPaneDelivered, {
            width: 769,
            q: { data: props.data ?? rows, error: null, refetch: async () => {} },
            item: props.item,
            initialFilter: props.initialFilter,
            refetchAll() {},
            onSelectItem() {},
            onClearItem() {},
          }),
        ),
      ),
    );

  // Finding 4: off-tab (board, scope) and vanished ids never replace both panes with a bare button
  for (const badId of ["v-board-1", "v-scope-1", "v-missing-999"]) {
    const html = renderDelivered({ item: badId });
    assert.ok(html.includes('data-two-pane="deliverables"'), `${badId}: keeps two-pane shell`);
    assert.ok(html.includes("data-list-pane"), `${badId}: keeps list pane`);
    assert.ok(html.includes('data-review-row="v-rev-1"'), `${badId}: keeps In review list`);
    assert.ok(!html.includes("Proof unavailable"), `${badId}: does not replace both panes with Proof unavailable`);
    const detailHtml = html.slice(html.indexOf("data-detail-pane"));
    assert.ok(detailHtml.includes("First in review"), `${badId}: falls back detail pane to live deliverable`);
  }

  // Finding 5: selected second review row is marked current and TwoPaneDelivered records lastReviewIndexRef
  const secondHtml = renderDelivered({ item: "v-rev-2" });
  assert.match(secondHtml, /aria-current="true"[^>]*data-deliverable="v-rev-2"/, "selected review row carries aria-current");

  // Finding 6: Withdrawn page shows withdrawn item (not in-review) when present, and empty state when none
  const withdrawnHtml = renderDelivered({ initialFilter: "withdrawn" });
  const withdrawnDetail = withdrawnHtml.slice(withdrawnHtml.indexOf("data-detail-pane"));
  assert.ok(withdrawnDetail.includes("Withdrawn draft report"), "Withdrawn detail shows the first withdrawn deliverable");
  assert.ok(!withdrawnDetail.includes("First in review"), "Withdrawn detail never shows an unrelated in-review proof");
  assert.match(withdrawnHtml, /aria-current="true"[^>]*data-deliverable="v-withdrawn-1"/, "first withdrawn row is marked current");

  const noWithdrawnHtml = renderDelivered({
    initialFilter: "withdrawn",
    data: [rev1, rev2] as unknown as DeliverableRows,
  });
  const noWithdrawnDetail = noWithdrawnHtml.slice(noWithdrawnHtml.indexOf("data-detail-pane"));
  assert.ok(noWithdrawnDetail.includes("No withdrawn deliverables"), "empty Withdrawn shows quiet empty state");
  assert.ok(!noWithdrawnDetail.includes("First in review"), "empty Withdrawn never shows an in-review proof");
});

test("two-pane.tsx has no coarse a[href] hit-box rule, heals stale deliverable ids, and wires Talk/footer/route sync", () => {
  const twoPaneSrc = src("app/two-pane.tsx");
  const appSrc = src("app.tsx");
  assert.doesNotMatch(twoPaneSrc, /a\[href\]/, "does not add an invisible hit box over inline prose links");
  assert.match(twoPaneSrc, /lastReviewIndexRef\.current/, "tracks last review index for nextDeliverableAfter");
  assert.match(twoPaneSrc, /onSelectItem\(fallback\.id,\s*"replace"\)/, "heals off-tab/stale deliverable URL to a live item");
  assert.match(appSrc, /<TwoPaneProjects[\s\S]*?picked=\{route\.params\.open \?\? null\}[\s\S]*?onPick=/, "app.tsx passes picked and onPick to TwoPaneProjects");
  assert.match(twoPaneSrc, /onOpenExtra=\{handleOpenExtra\}/, "TwoPaneProjects handles Needs a word footer sheets in right pane");
  assert.match(twoPaneSrc, /if \(!q\.data \|\| !needs \|\| !deliverables \|\| !cleanTarget\) return;/, "two-pane waits for needs and deliverables before clearing ~ask");
  assert.match(twoPaneSrc, /setLocalTalkSlug\(null\);[\s\S]*?\[target, detail, picked\]/, "external route changes clear local Talk state");
  assert.match(twoPaneSrc, /fitDetail=\{Boolean\(talkProject\)/, "Talk pane clamps detail container height");
  assert.match(twoPaneSrc, /onPin=\{\(\) => setPinning\(true\)\}/, "TwoPaneProjects wires onPin into ProjectMoreMenu");
});
