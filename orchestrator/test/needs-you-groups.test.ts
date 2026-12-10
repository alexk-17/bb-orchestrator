import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  NO_PROJECT_KEY,
  buildNeedsYouGroups,
  compareUrgency,
  deadlineLabel,
  groupUrgency,
  itemUrgencyTier,
  reconcileOpenGroups,
} from "../app/needs-you-groups.ts";
import { ownerQueue } from "../app/owner-queue.ts";
import type { NeedsYou, OwnerAction } from "../contract.ts";
import { FIXTURE_NOW, buildNeedsYou25Fixture } from "./fixtures/needs-you-25.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

test("25-card fixture spans 8 projects with merge, deadline, review, plan and question items", () => {
  const fx = buildNeedsYou25Fixture();
  const all = [...fx.queue, ...fx.reviews];
  assert.equal(all.length, 25);
  const projects = new Set(all.map((i) => i.project));
  assert.equal(projects.size, 8);
});

test("buildNeedsYouGroups nests every item under its project with header urgency and urgency-first ordering", () => {
  const fx = buildNeedsYou25Fixture();
  const all = [...fx.queue, ...fx.reviews];
  const res = buildNeedsYouGroups(all, { filter: "all", now: FIXTURE_NOW });

  assert.equal(res.counts.all, 25);
  assert.equal(res.counts.merge, 5);
  assert.equal(res.counts.review, 8);
  assert.equal(res.groups.length, 8);

  const groupedIds = res.groups.flatMap((g) => g.items.map((i) => i.id));
  assert.equal(groupedIds.length, 25);
  assert.equal(new Set(groupedIds).size, 25, "every item appears once, nested in its project");

  // Overdue project sorts first and opens by default, followed by due-soon, then merges
  assert.equal(res.groups[0]!.key, "solstice-billing-ledger");
  assert.equal(res.defaultOpenKey, "solstice-billing-ledger");
  assert.deepEqual(res.groups[0]!.urgency, { kind: "overdue", label: "Overdue", tone: "bad" });
  assert.equal(res.groups[0]!.items[0]!.id, "act-sb-overdue");
  assert.equal(res.groups[0]!.items[1]!.id, "d-sb-merge");

  assert.equal(res.groups[1]!.key, "northwind-checkout-orchestration-platform");
  assert.deepEqual(res.groups[1]!.urgency, { kind: "due-soon", label: "Due soon", tone: "warn" });
  assert.equal(res.groups[1]!.items[0]!.id, "act-nw-soon");
  assert.equal(res.groups[1]!.items[1]!.id, "d-nw-merge");

  for (const mergeProj of ["quartz-release-automation-pipeline", "kestrel-mobile-sync", "harbor-telemetry-ingestion-service"]) {
    const g = res.groups.find((x) => x.key === mergeProj)!;
    assert.deepEqual(g.urgency, { kind: "merge", label: "1 merge", tone: "merge" });
  }
  assert.equal(res.groups.find((x) => x.key === "cedar-search-indexer")!.urgency, null);
  assert.equal(res.groups.find((x) => x.key === "meadow-docs-portal")!.urgency, null);
});

test("groupUrgency pluralizes multiple merges and items without a project nest under No project", () => {
  const fx = buildNeedsYou25Fixture();
  const baseMerge = fx.queue.find((i): i is Extract<(typeof fx.queue)[number], { kind: "card" }> => i.kind === "card" && i.card.merge)!;
  const orphanMerge = {
    ...baseMerge,
    id: "d-orphan-merge",
    project: null,
    card: { ...baseMerge.card, id: "d-orphan-merge", project: null },
  };
  const orphanMerge2 = {
    ...baseMerge,
    id: "d-orphan-merge-2",
    project: null,
    card: { ...baseMerge.card, id: "d-orphan-merge-2", project: null },
  };
  assert.deepEqual(groupUrgency([orphanMerge, orphanMerge2], FIXTURE_NOW), { kind: "merge", label: "2 merges", tone: "merge" });

  const res = buildNeedsYouGroups([...fx.queue, ...fx.reviews, orphanMerge, orphanMerge2], { filter: "all", now: FIXTURE_NOW });
  const none = res.groups.find((g) => g.key === "__none__");
  assert.ok(none, "items without a project group under No project");
  assert.equal(none.label, "No project");
  assert.equal(none.leadLabel, null);
  assert.equal(none.items.length, 2);
  assert.deepEqual(none.urgency, { kind: "merge", label: "2 merges", tone: "merge" });
});

test("urgency seam lets thread 206 wake tiers override tier ranking cleanly", () => {
  const fx = buildNeedsYou25Fixture();
  const all = [...fx.queue, ...fx.reviews];
  const plain = all.find((i) => i.id === "d-md-q1")!;
  const merge = all.find((i) => i.id === "d-nw-merge")!;

  assert.ok(compareUrgency(merge, plain, FIXTURE_NOW) < 0);
  assert.equal(itemUrgencyTier(plain, FIXTURE_NOW, { wakeTier: 0 }), 0);
  assert.ok(
    compareUrgency(plain, merge, FIXTURE_NOW, (item) => (item.id === plain.id ? { wakeTier: 0 } : undefined)) < 0,
  );
});

test("filter chips narrow to merge or review while keeping items nested by project", () => {
  const fx = buildNeedsYou25Fixture();
  const all = [...fx.queue, ...fx.reviews];

  const merges = buildNeedsYouGroups(all, { filter: "merge", now: FIXTURE_NOW });
  assert.equal(merges.groups.reduce((n, g) => n + g.items.length, 0), 5);
  assert.ok(merges.groups.every((g) => g.urgency?.kind === "merge"));

  const reviews = buildNeedsYouGroups(all, { filter: "review", now: FIXTURE_NOW });
  assert.equal(reviews.groups.reduce((n, g) => n + g.items.length, 0), 8);
  assert.ok(reviews.groups.every((g) => g.urgency === null));
});

test("ownerQueue action with empty-string project merges with null-project items under No project and opens by default", async () => {
  const { DesktopProjects } = await importTsx<typeof import("../app/desktop-projects.tsx")>("app/desktop-projects.tsx");
  const fx = buildNeedsYou25Fixture();
  const baseCard = fx.needs.cards[0]!;
  const noProjCard = { ...baseCard, id: "d-null-proj", project: null, merge: false, askedAt: new Date(FIXTURE_NOW - 3600_000).toISOString() };
  const emptyProjAction: OwnerAction = {
    id: "act-empty-proj",
    project: "",
    key: "key-cos-empty",
    title: "Confirm credentials rotation",
    url: null,
    state: "requested",
    actor: "",
    note: "",
    rev: 1,
    updated: FIXTURE_NOW - 7200_000,
    requested_at: FIXTURE_NOW - 7200_000,
    requester: "cos",
    due_at: FIXTURE_NOW - 30 * 60_000,
    action: { kind: "command", host: "edge-runner-01", cwd: "/srv/ops", command: "ops-cli rotate" },
  };
  const needs: NeedsYou = {
    ...fx.needs,
    cards: [noProjCard],
    actions: [emptyProjAction],
    deferred: [],
    triaging: [],
    interactions: [],
    badge: 2,
  };
  const queue = ownerQueue(needs);
  assert.equal(queue.find((i) => i.id === "act-empty-proj")?.project, "", "ownerQueue preserves empty-string action project");

  const res = buildNeedsYouGroups(queue, { filter: "all", now: FIXTURE_NOW });
  assert.equal(res.groups.length, 1, "empty-string action and null-project card share one group");
  assert.equal(res.groups[0]!.key, NO_PROJECT_KEY);
  assert.equal(res.groups[0]!.project, null);
  assert.equal(res.groups[0]!.label, "No project");
  assert.equal(res.groups[0]!.leadLabel, null);
  assert.equal(res.groups[0]!.items.length, 2);
  assert.equal(res.defaultOpenKey, NO_PROJECT_KEY);
  assert.deepEqual(res.groups[0]!.urgency, { kind: "overdue", label: "Overdue", tone: "bad" });

  const html = renderToStaticMarkup(
    h(DesktopProjects, {
      projects: [],
      queue,
      reviews: [],
      needs,
      now: FIXTURE_NOW,
      cos: "CoS",
      after() {},
      openProject() {},
      picked: null,
      onPick() {},
    }),
  );
  assert.doesNotMatch(html, /data-needs-group=""/, "never renders a blank-key group header");
  assert.match(html, /data-needs-group="__none__"[^>]*data-open="true"/, "No project group opens by default");
  assert.match(html, /class="p-grp-name" title="No project">No project</, "renders No project header label");
  assert.ok(html.includes('data-ask-item="act-empty-proj"'), "renders empty-project overdue action inside No project");
  assert.ok(html.includes('data-ask-item="d-null-proj"'), "renders null-project card inside the same No project group");
});

test("reconcileOpenGroups falls back once when open group empties and persisted state stays put across polls", () => {
  const step1 = reconcileOpenGroups(new Set(["a"]), [{ key: "b" }, { key: "c" }], "b");
  assert.equal(step1.fellBack, true);
  assert.deepEqual([...step1.open], ["b"]);

  // Once persisted, a more urgent group arriving or the emptied group returning leaves the open group in place.
  const step2 = reconcileOpenGroups(step1.open, [{ key: "c" }, { key: "b" }], "c");
  assert.equal(step2.fellBack, false);
  assert.deepEqual([...step2.open], ["b"]);

  const step3 = reconcileOpenGroups(step2.open, [{ key: "a" }, { key: "c" }, { key: "b" }], "a");
  assert.equal(step3.fellBack, false);
  assert.deepEqual([...step3.open], ["b"]);

  const src = readFileSync(new URL("../app/projects-rail.tsx", import.meta.url), "utf8");
  assert.match(
    src,
    /useEffect\(\(\) => \{\s*if \(!fellBack \|\| !grouped\.defaultOpenKey\) return;\s*setOpenGroups\(new Set\(\[grouped\.defaultOpenKey\]\)\);\s*\}, \[fellBack, grouped\.defaultOpenKey\]\);/,
    "NeedsWordSection persists fallback open group once into state",
  );
});

test("answering the last item in a group removes that group and leaves the rail live with the next group open", async () => {
  const { DesktopProjects } = await importTsx<typeof import("../app/desktop-projects.tsx")>("app/desktop-projects.tsx");
  const fx = buildNeedsYou25Fixture();
  const all = [...fx.queue, ...fx.reviews];
  const topKey = buildNeedsYouGroups(all, { filter: "all", now: FIXTURE_NOW }).defaultOpenKey!;
  const remainingQueue = fx.queue.filter((i) => i.project !== topKey);
  const remainingReviews = fx.reviews.filter((i) => i.project !== topKey);
  const res = buildNeedsYouGroups([...remainingQueue, ...remainingReviews], { filter: "all", now: FIXTURE_NOW });
  assert.ok(!res.groups.some((g) => g.key === topKey));
  assert.ok(res.defaultOpenKey && res.defaultOpenKey !== topKey, "next urgent group takes default open");

  // Passing initialOpenGroups=[topKey] simulates openGroups still holding the just-emptied group before state updates.
  const html = renderToStaticMarkup(
    h(DesktopProjects, {
      projects: fx.projects,
      queue: remainingQueue,
      reviews: remainingReviews,
      needs: fx.needs,
      roster: fx.roster,
      deliverables: fx.deliverables,
      boardData: fx.boardData,
      now: FIXTURE_NOW,
      cos: "CoS",
      after() {},
      openProject() {},
      picked: null,
      onPick() {},
      initialOpenGroups: [topKey],
    }),
  );
  assert.match(html, /<aside class="p-col-rail" aria-label="Needs you and activity">/, "rail aside is rendered and not inert");
  assert.ok(!html.includes(`data-needs-group="${topKey}"`), "emptied group header is removed");
  assert.match(html, new RegExp(`data-needs-group="${res.defaultOpenKey}"[^>]*data-open="true"`), "next group opens automatically from stale openGroups");
  assert.match(html, /class="[^"]*p-rail-q[^"]*"[^>]*>/, "next card button is rendered and clickable");
  assert.doesNotMatch(html, /class="[^"]*p-rail-q[^"]*"[^>]*disabled/, "next card button is not disabled");
});

test("deadlineLabel formats overdue and upcoming waits", () => {
  assert.deepEqual(deadlineLabel(FIXTURE_NOW - 40 * 60_000, FIXTURE_NOW), { text: "Overdue 40m", overdue: true });
  assert.deepEqual(deadlineLabel(FIXTURE_NOW + 35 * 60_000, FIXTURE_NOW), { text: "Due in 35m", overdue: false });
});

test("ProjectExpandBody puts Needs you first with its own arming root when opened from the row pill", async () => {
  const { ProjectExpandBody } = await importTsx<typeof import("../app/project-expand.tsx")>("app/project-expand.tsx");
  const fx = buildNeedsYou25Fixture();
  const project = fx.projects[0]!;
  const items = [...fx.queue, ...fx.reviews].filter((i) => i.project === project.slug);

  const fromPill = renderToStaticMarkup(
    h(ProjectExpandBody, {
      project,
      items,
      roster: fx.roster,
      needs: fx.needs,
      deliverables: fx.deliverables,
      boardData: fx.boardData,
      now: FIXTURE_NOW,
      cos: "CoS",
      inlineAsks: true,
      needsFirst: true,
    }),
  );
  assert.match(fromPill, new RegExp(`data-project-expand="${project.slug}"[^>]*data-arm-root=""`), "inline card owns its own arming root");
  const needsAt = fromPill.indexOf('data-expand-section="needs"');
  const nowAt = fromPill.indexOf('data-expand-section="now"');
  const flowAt = fromPill.indexOf('data-expand-section="flow"');
  assert.ok(needsAt > 0 && nowAt > needsAt && flowAt > nowAt, "needs section precedes now and thread flow");
  assert.ok(fromPill.includes('data-ask-item="d-nw-q1"'), "renders interactive RailAskRow items");
  assert.ok(fromPill.includes('data-option="ttl72"'), "renders one-click option via shared RailAskRow");

  const fromRow = renderToStaticMarkup(
    h(ProjectExpandBody, {
      project,
      items,
      roster: fx.roster,
      needs: fx.needs,
      deliverables: fx.deliverables,
      boardData: fx.boardData,
      now: FIXTURE_NOW,
      cos: "CoS",
      inlineAsks: true,
      needsFirst: false,
    }),
  );
  assert.ok(
    fromRow.indexOf('data-expand-section="now"') < fromRow.indexOf('data-expand-section="needs"'),
    "regular row expand keeps Now first",
  );
});

test("DesktopProjects hides gone cards, proofs and actions immediately and preserves project callouts", async () => {
  const { DesktopProjects } = await importTsx<typeof import("../app/desktop-projects.tsx")>("app/desktop-projects.tsx");
  const { gone } = await import("../app/store.ts");
  const fx = buildNeedsYou25Fixture();
  const card = fx.queue.find((i): i is Extract<(typeof fx.queue)[number], { kind: "card" }> => i.kind === "card" && i.id === "d-nw-merge")!;
  const review = fx.reviews.find((r) => r.id === "del-cs-1")!;
  const action = fx.queue.find((i): i is Extract<(typeof fx.queue)[number], { kind: "action" }> => i.kind === "action" && i.id === "act-sb-overdue")!;
  const render = () =>
    renderToStaticMarkup(
      h(DesktopProjects, {
        projects: fx.projects,
        queue: fx.queue,
        reviews: fx.reviews,
        needs: fx.needs,
        roster: fx.roster,
        deliverables: fx.deliverables,
        boardData: fx.boardData,
        now: FIXTURE_NOW,
        cos: "CoS",
        after() {},
        openProject() {},
        picked: null,
        onPick() {},
        initialOpenGroups: fx.projects.map((p) => p.slug),
      }),
    );

  const beforeHtml = render();
  assert.doesNotMatch(beforeHtml, /data-needs-pinned/, "flat pinned strip is removed");
  assert.match(beforeHtml, /data-needs-urgency="overdue"/, "header displays overdue urgency badge");
  assert.match(beforeHtml, /data-needs-urgency="due-soon"/, "header displays due-soon urgency badge");
  assert.match(beforeHtml, /data-needs-urgency="merge"/, "header displays merge urgency badge");
  assert.ok(beforeHtml.includes(`data-ask-item="${card.id}"`), "baseline renders target card inside open group");
  assert.ok(beforeHtml.includes(`data-ask-item="${review.id}"`), "baseline renders target proof review inside open group");
  assert.ok(beforeHtml.includes(`data-ask-item="${action.id}"`), "baseline renders target owner action inside open group");

  gone.set(`${card.card.id}@${card.card.rev}`, "both");
  gone.set(`${review.proof.id}@${review.proof.rev}`, "both");
  gone.set(`${action.action.id}@${action.action.rev}`, "both");
  try {
    const html = render();
    assert.ok(!html.includes(`data-ask-item="${card.id}"`), "gone card is hidden");
    assert.ok(!html.includes(`data-ask-item="${review.id}"`), "gone proof review is hidden");
    assert.ok(!html.includes(`data-ask-item="${action.id}"`), "gone owner action is hidden");
    assert.match(html, new RegExp(`data-callout="${fx.projects[0]!.slug}"`), "non-bad project callout line renders on collapsed row");
  } finally {
    gone.clear();
  }
});
