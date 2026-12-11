import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import { card, project as baseProject, proof } from "./fixtures/drilldown.ts";
import { buildLanes } from "../app/lanes.ts";
import {
  FOLD_DEFAULT_LIMIT,
  defaultSectionOpen,
  latchFoldDefault,
  loadCollapsed,
  projectFoldsKey,
  resolveFoldOpen,
  saveCollapsed,
  withFoldOpen,
} from "../app/pr-groups.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { ProjectExpandBody } = await importTsx<typeof import("../app/project-expand.tsx")>("app/project-expand.tsx");
const { ProjectDetail, PathwaysPart } = await importTsx<typeof import("../app/project-detail.tsx")>("app/project-detail.tsx");
const { FoldedStaleWaits } = await importTsx<typeof import("../app/cc-lines.tsx")>("app/cc-lines.tsx");

const NOW = Date.parse("2026-12-10T01:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const SLUG = "synthetic-heavy-project-for-fold-tests";

function makeMemStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

function makeHeavyData(n: number) {
  const project = {
    ...baseProject,
    slug: SLUG,
    summary: {
      motion: "waiting" as const,
      threads: { working: n, total: n },
      leadWorking: false,
      needsYou: { count: n, id: "c-0", title: "Ask 0", question: "Ask 0?", since: NOW - HOUR },
      blockers: Array.from({ length: n }, (_, i) => `Synthetic blocker ${i}`),
      statusOutOfDate: false,
      done: null,
      last: null,
      leadIdleSince: NOW - 600_000,
      waits: Array.from({ length: n }, (_, i) => ({
        source: "live" as const,
        kind: "reply" as const,
        ref: `w-${i}`,
        who: `lead:peer-${i}`,
        label: `Synthetic wait item ${i} with a reasonably long description for testing`,
        since: NOW - (i + 1) * 60_000,
        unchanged: false,
        note: null,
      })),
      staleWaits: Array.from({ length: n }, (_, i) => ({
        id: `sw-${i}`,
        who: `lead:stale-${i % 15}`,
        label: `Synthetic stale wait ${i}`,
        since: NOW - 2 * DAY - i * 60_000,
        expired: false,
      })),
    },
    prs: Array.from({ length: n }, (_, i) => ({
      number: 5000 + i,
      url: `https://github.com/example-org/synthetic/pull/${5000 + i}`,
      state: "open",
      checks: "passing",
      review: "review_required",
      attention: "review_requested",
    })),
    handedOff: [],
  };
  const roster = [
    {
      threadId: "thr-lead",
      address: `lead:${SLUG}`,
      role: "lead",
      project: SLUG,
      monType: "fire",
      priority: "high",
      held: false,
      status: "idle",
      engineStatus: "idle",
      idleAt: NOW - 600_000,
      title: `Lead · ${SLUG}`,
      lastReport: null,
      provider: "claude-code",
      mon: null,
      form: null,
      level: 1,
      xp: 0,
      xpThis: 0,
      xpNext: 100,
      model: "claude",
      usedTokens: null,
      contextWindow: null,
      branch: "main",
      pr: null,
      unread: false,
      flags: [],
    },
    ...Array.from({ length: n }, (_, i) => ({
      threadId: `thr-${i}`,
      address: `thread:${SLUG}:${i + 1}`,
      role: "thread",
      project: SLUG,
      monType: "fire",
      priority: "high",
      held: false,
      status: "active",
      engineStatus: "active",
      idleAt: null,
      title: `Synthetic worker thread ${i + 1}`,
      lastReport: null,
      provider: "codex",
      mon: null,
      form: null,
      level: 1,
      xp: 0,
      xpThis: 0,
      xpNext: 100,
      model: "codex",
      usedTokens: null,
      contextWindow: null,
      branch: `feat/s-${i}`,
      pr: null,
      unread: false,
      flags: [],
    })),
  ];
  const deliverables = Array.from({ length: n }, (_, i) => ({
    ...proof(true),
    id: `d-${i}`,
    project: SLUG,
    title: `Synthetic deliverable ${i}`,
    summary: `Summary for deliverable ${i}`,
    state: "review" as const,
    rev: 1,
    revisions: [{ rev: 1, summary: "Rev 1", at: new Date(NOW - i * 60_000).toISOString(), points: [], proof: [], blocks: [], prs: [] }],
    updatedAt: NOW - i * 60_000,
  }));
  const items = Array.from({ length: n }, (_, i) => ({
    kind: "card" as const,
    id: `ask-${i}`,
    project: SLUG,
    at: NOW - i * 60_000,
    title: `Synthetic ask ${i}`,
    card: { ...card, id: `ask-${i}`, project: SLUG, title: `Synthetic ask ${i}` },
  }));
  return { project, roster, lanes: buildLanes(roster as never, undefined).get(SLUG) ?? [], deliverables, items };
}

test("fold persistence helpers default >10 folded and <=10 open, persist per project, and survive blocked storage", () => {
  assert.equal(FOLD_DEFAULT_LIMIT, 10);
  assert.equal(defaultSectionOpen(0), true);
  assert.equal(defaultSectionOpen(10), true);
  assert.equal(defaultSectionOpen(11), false);
  assert.equal(defaultSectionOpen(300), false);

  const keyA = projectFoldsKey("alpha");
  const keyB = projectFoldsKey("beta");
  assert.notEqual(keyA, keyB);

  const store = makeMemStore();
  let set = loadCollapsed(keyA, store);
  assert.equal(resolveFoldOpen(set, "prs", false), false);
  assert.equal(resolveFoldOpen(set, "needs", true), true);

  set = withFoldOpen(set, "prs", true);
  set = withFoldOpen(set, "needs", false);
  saveCollapsed(keyA, set, store);

  const reloaded = loadCollapsed(keyA, store);
  assert.equal(resolveFoldOpen(reloaded, "prs", false), true, "explicit open survives reload");
  assert.equal(resolveFoldOpen(reloaded, "needs", true), false, "explicit close survives reload");
  assert.equal(resolveFoldOpen(loadCollapsed(keyB, store), "prs", false), false, "state is scoped per project");

  const blocked = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
    removeItem() {
      throw new Error("blocked");
    },
  };
  assert.equal(loadCollapsed(keyA, blocked).size, 0);
  assert.doesNotThrow(() => saveCollapsed(keyA, reloaded, blocked));
});

test("ProjectExpandBody folds every section with >10 items by default and mounts zero rows for folded sections", () => {
  const data = makeHeavyData(15);
  const html = renderToStaticMarkup(
    h(ProjectExpandBody, {
      project: data.project as never,
      items: data.items as never,
      lanes: data.lanes,
      roster: data.roster as never,
      deliverables: data.deliverables as never,
      now: NOW,
      cos: "CoS",
    }),
  );
  for (const sec of ["needs", "thread-flow", "waits", "prs", "deliverable"]) {
    assert.ok(html.includes(`data-fold-section="${sec}" data-fold-open="false"`), `${sec} defaults folded`);
    assert.ok(html.includes(`data-fold-toggle="${sec}"`), `${sec} has fold trigger button`);
  }
  assert.equal((html.match(/data-expand-need=/g) ?? []).length, 0, "0 needs rows mounted while folded");
  assert.equal((html.match(/data-expand-blocker=/g) ?? []).length, 0, "0 blocker rows mounted while folded");
  assert.equal((html.match(/data-flow-node=/g) ?? []).length, 0, "0 flow rows mounted while folded");
  assert.equal((html.match(/data-wait-line=/g) ?? []).length, 0, "0 live wait rows mounted while folded");
  assert.equal((html.match(/data-stale-wait-row=/g) ?? []).length, 0, "0 stale wait rows mounted while folded");
  assert.equal((html.match(/data-expand-pr=/g) ?? []).length, 0, "0 PR rows mounted while folded");
  assert.equal((html.match(/data-expand-deliverable=/g) ?? []).length, 0, "0 deliverable rows mounted while folded");
  assert.ok(html.includes("15 live"), "flow header shows count");
  assert.ok(html.includes("15 replies · 15 folded"), "waits header shows kind metrics");
  assert.ok(html.includes("15 in review"), "PRs header shows state metrics");
  assert.ok(html.includes("min-height: 44px"), "coarse touch fold headers are at least 44 px");
});

test("ProjectExpandBody defaults Waiting on, Open PRs, and Deliverables collapsed on a fresh viewer while keeping Needs you and Thread flow open for <=10 items", () => {
  const data = makeHeavyData(3);
  const store = makeMemStore();
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  try {
    const freshHtml = renderToStaticMarkup(
      h(ProjectExpandBody, {
        project: data.project as never,
        items: data.items as never,
        lanes: data.lanes,
        roster: data.roster as never,
        deliverables: data.deliverables as never,
        now: NOW,
        cos: "CoS",
      }),
    );
    for (const sec of ["needs", "thread-flow"]) {
      assert.ok(freshHtml.includes(`data-fold-section="${sec}" data-fold-open="true"`), `${sec} defaults open for 3 items`);
    }
    for (const sec of ["waits", "prs", "deliverable"]) {
      assert.ok(freshHtml.includes(`data-fold-section="${sec}" data-fold-open="false" data-fold-bar="true"`), `${sec} must start collapsed in a bar on a fresh viewer`);
    }
    assert.equal((freshHtml.match(/data-expand-need=/g) ?? []).length, 3);
    assert.equal((freshHtml.match(/data-wait-line=/g) ?? []).length, 0, "waits mounts 0 rows while collapsed");
    assert.equal((freshHtml.match(/data-expand-pr=/g) ?? []).length, 0, "prs mounts 0 rows while collapsed");
    assert.equal((freshHtml.match(/data-expand-deliverable=/g) ?? []).length, 0, "deliverable mounts 0 rows while collapsed");
    assert.ok(freshHtml.includes("3 replies · 3 folded"), "waits header keeps its kind summary while collapsed");
    assert.ok(freshHtml.includes("3 in review"), "PRs and deliverables headers keep their state summaries while collapsed");
    assert.ok(freshHtml.includes('data-fold-section="deliverable"'), "deliverables header renders with count");

    saveCollapsed(projectFoldsKey(SLUG), new Set(["o:waits", "o:prs", "o:deliverable"]), store);
    const expandedHtml = renderToStaticMarkup(
      h(ProjectExpandBody, {
        project: data.project as never,
        items: data.items as never,
        lanes: data.lanes,
        roster: data.roster as never,
        deliverables: data.deliverables as never,
        now: NOW,
        cos: "CoS",
      }),
    );
    for (const sec of ["waits", "prs", "deliverable"]) {
      assert.ok(expandedHtml.includes(`data-fold-section="${sec}" data-fold-open="true"`), `${sec} stays expanded once opened by the viewer`);
    }
    assert.equal((expandedHtml.match(/data-wait-line=/g) ?? []).length, 3);
    assert.equal((expandedHtml.match(/data-expand-pr=/g) ?? []).length, 3);
    assert.equal((expandedHtml.match(/data-expand-deliverable=/g) ?? []).length, 3);
  } finally {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("ProjectDetail folds waits when >10 items with 0 rows mounted", () => {
  const data = makeHeavyData(12);
  const detailHtml = renderToStaticMarkup(
    h(ProjectDetail, {
      project: data.project as never,
      lanes: data.lanes,
      onBack() {},
      openCard() {},
      ownerName: "Owner",
    }),
  );
  assert.ok(detailHtml.includes('data-fold-section="waits" data-fold-open="false"'), "ProjectDetail waits defaults folded for >10");
  assert.equal((detailHtml.match(/data-wait-line=/g) ?? []).length, 0, "ProjectDetail mounts 0 wait rows while folded");
  assert.ok(detailHtml.includes('data-fold-section="pathways" data-fold-open="false"'), "Pathways defaults folded");
});

test("latchFoldDefault keeps first non-zero count decision stable across subsequent count changes", () => {
  const latches = new Map<string, boolean>();
  assert.equal(latchFoldDefault(latches, "alpha", "phone-tasks", defaultSectionOpen(1), 1), true);
  assert.equal(latchFoldDefault(latches, "alpha", "phone-tasks", defaultSectionOpen(12), 12), true, "1 -> 12 does not snap shut");

  assert.equal(latchFoldDefault(latches, "alpha", "waits", defaultSectionOpen(11), 11), false);
  assert.equal(latchFoldDefault(latches, "alpha", "waits", defaultSectionOpen(9), 9), false, "11 -> 9 does not snap open");

  assert.equal(latchFoldDefault(latches, "alpha", "prs", defaultSectionOpen(0), 0), true, "0 does not latch yet");
  assert.equal(latchFoldDefault(latches, "alpha", "prs", defaultSectionOpen(15), 15), false, "first non-zero count latches");
  assert.equal(latchFoldDefault(latches, "alpha", "prs", defaultSectionOpen(4), 4), false, "stays latched after first non-zero count");

  assert.equal(latchFoldDefault(latches, "beta", "waits", defaultSectionOpen(3), 3), true, "separate project has independent latch");
});

test("PathwaysPart seeded open by route flag opens without writing to localStorage", () => {
  const store = makeMemStore();
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  Object.defineProperty(globalThis, "window", {
    value: {
      innerWidth: 1440,
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      addEventListener() {},
      removeEventListener() {},
    },
    configurable: true,
  });
  try {
    const html = renderToStaticMarkup(h(PathwaysPart, { slug: SLUG, open: true }));
    assert.ok(html.includes('data-fold-section="pathways" data-fold-open="true"'), "opens for the route visit");
    assert.equal(store.raw.size, 0, "route flag does not persist o:pathways to localStorage");

    const nextHtml = renderToStaticMarkup(h(PathwaysPart, { slug: SLUG, open: false }));
    assert.ok(nextHtml.includes('data-fold-section="pathways" data-fold-open="false"'), "next visit still defaults folded");
  } finally {
    if (prevStorage) Object.defineProperty(globalThis, "localStorage", prevStorage);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
    if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow);
    else delete (globalThis as { window?: unknown }).window;
  }
});

test("FoldedStaleWaits wraps >10 distinct recipients under stale:all and reveals recipients only when opened", () => {
  const staleWaits = Array.from({ length: 24 }, (_, i) => ({
    id: `sw-many-${i}`,
    who: `lead:peer-${String(i % 12).padStart(2, "0")}`,
    label: `Synthetic stale wait ${i} for 12-recipient wrapper check`,
    since: NOW - 2 * DAY - i * 60_000,
    expired: false,
  }));
  const store = makeMemStore();
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  try {
    const foldedHtml = renderToStaticMarkup(h(FoldedStaleWaits, { staleWaits, now: NOW, cos: "CoS", projectSlug: SLUG }));
    assert.ok(foldedHtml.includes('data-stale-wait-many-toggle=""'), "renders >10-recipient wrapper toggle");
    assert.ok(foldedHtml.includes("24 older messages across 12 recipients"), "wrapper header reports count and recipients");
    assert.equal((foldedHtml.match(/data-stale-wait-toggle=/g) ?? []).length, 0, "0 recipient toggles mounted while wrapper folded");
    assert.equal((foldedHtml.match(/data-stale-wait-row=/g) ?? []).length, 0, "0 stale wait rows mounted while wrapper folded");

    saveCollapsed(projectFoldsKey(SLUG), new Set(["o:stale:all"]), store);
    const openWrapperHtml = renderToStaticMarkup(h(FoldedStaleWaits, { staleWaits, now: NOW, cos: "CoS", projectSlug: SLUG }));
    assert.equal((openWrapperHtml.match(/data-stale-wait-toggle=/g) ?? []).length, 12, "all 12 recipient toggles mount when wrapper is open");
    assert.equal((openWrapperHtml.match(/data-stale-wait-row=/g) ?? []).length, 0, "0 stale rows mounted until a recipient is opened");

    saveCollapsed(projectFoldsKey(SLUG), new Set(["o:stale:all", "o:stale:lead:peer-00"]), store);
    const openRecipientHtml = renderToStaticMarkup(h(FoldedStaleWaits, { staleWaits, now: NOW, cos: "CoS", projectSlug: SLUG }));
    assert.equal((openRecipientHtml.match(/data-stale-wait-row=/g) ?? []).length, 2, "only the opened recipient mounts its stale rows");
  } finally {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("ProjectExpandBody inlineAsks folds when >10, opens when <=10, and needsFirst opens above Now without persisting", () => {
  const store = makeMemStore();
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  try {
    const heavy = makeHeavyData(12);
    const foldedHtml = renderToStaticMarkup(
      h(ProjectExpandBody, {
        project: heavy.project,
        items: heavy.items,
        roster: heavy.roster,
        deliverables: heavy.deliverables,
        now: NOW,
        cos: "CoS",
        inlineAsks: true,
        needsFirst: false,
      }),
    );
    assert.ok(foldedHtml.includes('data-fold-section="needs" data-fold-open="false"'), ">10 inline asks start folded");
    assert.equal((foldedHtml.match(/data-ask-item=/g) ?? []).length, 0, "0 RailAskRow items mounted while folded");
    assert.ok(
      foldedHtml.indexOf('data-expand-section="now"') < foldedHtml.indexOf('data-expand-section="needs"'),
      "regular expand keeps Now before Needs you",
    );

    const pillHtml = renderToStaticMarkup(
      h(ProjectExpandBody, {
        project: heavy.project,
        items: heavy.items,
        roster: heavy.roster,
        deliverables: heavy.deliverables,
        now: NOW,
        cos: "CoS",
        inlineAsks: true,
        needsFirst: true,
      }),
    );
    assert.ok(pillHtml.includes('data-fold-section="needs" data-fold-open="true"'), "needsFirst opens >10 asks for the pill click");
    assert.equal((pillHtml.match(/data-ask-item=/g) ?? []).length, 12, "all 12 RailAskRow items mount when opened via pill");
    assert.ok(
      pillHtml.indexOf('data-expand-section="needs"') < pillHtml.indexOf('data-expand-section="now"'),
      "needsFirst renders Needs you before Now",
    );
    assert.equal(store.raw.size, 0, "needsFirst does not persist open state to localStorage");

    const small = makeHeavyData(4);
    const smallHtml = renderToStaticMarkup(
      h(ProjectExpandBody, {
        project: small.project,
        items: small.items,
        roster: small.roster,
        deliverables: small.deliverables,
        now: NOW,
        cos: "CoS",
        inlineAsks: true,
        needsFirst: false,
      }),
    );
    assert.ok(smallHtml.includes('data-fold-section="needs" data-fold-open="true"'), "<=10 inline asks start open");
    assert.equal((smallHtml.match(/data-ask-item=/g) ?? []).length, 4, "all 4 RailAskRow items render when <=10");
  } finally {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("Workstream groups start open, show stage summary + accurate lead-aware counts, and persist folds per project", () => {
  const store = makeMemStore();
  const prev = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  try {
    const project = {
      ...baseProject,
      slug: "cedar-groups",
      prs: [
        { number: 701, url: "https://github.com/example-org/cedar/pull/701", state: "draft", checks: "pending", review: "none", attention: "none" },
        { number: 702, url: "https://github.com/example-org/cedar/pull/702", state: "draft", checks: "pending", review: "none", attention: "none" },
        { number: 703, url: "https://github.com/example-org/cedar/pull/703", state: "open", checks: "passing", review: "review_required", attention: "review_requested" },
      ],
    };
    const roster = [
      {
        threadId: "thr-lead", address: "lead:cedar-groups", role: "lead", project: "cedar-groups", monType: "fire", priority: "normal",
        held: false, status: "idle", engineStatus: "idle", idleAt: NOW - 600_000, title: "Lead · cedar-groups", lastReport: null,
        provider: "claude-code", mon: null, form: null, level: 1, xp: 0, xpThis: 0, xpNext: 100, model: "claude",
        usedTokens: null, contextWindow: null, branch: "main", pr: null, unread: false, flags: [],
      },
      {
        threadId: "thr-1", address: "thread:cedar-groups:1", role: "thread", project: "cedar-groups", monType: "fire", priority: "normal",
        held: false, status: "idle", engineStatus: "idle", idleAt: NOW - 600_000, title: "Worker one", lastReport: null,
        provider: "codex", mon: null, form: null, level: 1, xp: 0, xpThis: 0, xpNext: 100, model: "codex",
        usedTokens: null, contextWindow: null, branch: "feat/one",
        pr: { url: "https://github.com/example-org/cedar/pull/701", number: 701, state: "draft", checks: "pending", review: "none", attention: "none" },
        unread: false, flags: [], taskId: "t-alpha",
      },
      {
        threadId: "thr-2", address: "thread:cedar-groups:2", role: "thread", project: "cedar-groups", monType: "fire", priority: "normal",
        held: false, status: "active", engineStatus: "active", idleAt: null, title: "Worker two", lastReport: null,
        provider: "codex", mon: null, form: null, level: 1, xp: 0, xpThis: 0, xpNext: 100, model: "codex",
        usedTokens: null, contextWindow: null, branch: "feat/two",
        pr: { url: "https://github.com/example-org/cedar/pull/703", number: 703, state: "open", checks: "passing", review: "review_required", attention: "review_requested" },
        unread: false, flags: [], taskId: "t-beta",
      },
    ];
    const boardTasks = [
      {
        id: "t-alpha", project: "cedar-groups", title: "Alpha stream", state: "open", step: null, column: "in_progress",
        derived: "in_progress", since: NOW - HOUR, why: "", hand: null, sig: "a",
        threads: [{ address: "thread:cedar-groups:1", threadId: "thr-1", state: "idle", live: true }],
        prs: [
          { url: "https://github.com/example-org/cedar/pull/701", number: 701, state: "draft", checks: "pending", review: "none", attention: "none", wait: null, at: NOW - HOUR, thread: "thread:cedar-groups:1", source: "github" },
          { url: "https://github.com/example-org/cedar/pull/702", number: 702, state: "draft", checks: "pending", review: "none", attention: "none", wait: null, at: NOW - HOUR, thread: null, source: "github" },
        ],
        deliverables: [], cards: [],
      },
      {
        id: "t-beta", project: "cedar-groups", title: "Beta stream", state: "open", step: null, column: "in_progress",
        derived: "in_progress", since: NOW - HOUR, why: "", hand: null, sig: "b",
        threads: [{ address: "thread:cedar-groups:2", threadId: "thr-2", state: "working", live: true }],
        prs: [
          { url: "https://github.com/example-org/cedar/pull/703", number: 703, state: "open", checks: "passing", review: "review_required", attention: "review_requested", wait: null, at: NOW - HOUR, thread: "thread:cedar-groups:2", source: "github" },
        ],
        deliverables: [], cards: [],
      },
    ];
    const lanes = buildLanes(roster as never, undefined).get("cedar-groups") ?? [];
    const openHtml = renderToStaticMarkup(
      h(ProjectExpandBody, {
        project: project as never,
        items: [],
        lanes,
        roster: roster as never,
        boardTasks: boardTasks as never,
        now: NOW,
        cos: "CoS",
      }),
    );
    assert.ok(openHtml.includes('data-ws-group-key="task:t-alpha" data-ws-group-open="true"'));
    assert.ok(openHtml.includes('data-ws-group-key="task:t-beta" data-ws-group-open="true"'));
    assert.ok(openHtml.includes("1 thread · 1 lead PR"), "header labels lead PR row alongside thread");
    assert.ok(openHtml.includes('data-ws-group-stages=""'), "header shows mini stage summary");
    assert.ok(openHtml.includes('data-stage-dot="building"'));
    assert.ok(openHtml.includes('data-stage-dot="in review"'));
    assert.equal((openHtml.match(/data-workstream=/g) ?? []).length, 3, "all 3 rows mounted while groups are open");

    saveCollapsed(projectFoldsKey("cedar-groups"), new Set(["c:ws:task:t-alpha"]), store);
    const foldedHtml = renderToStaticMarkup(
      h(ProjectExpandBody, {
        project: project as never,
        items: [],
        lanes,
        roster: roster as never,
        boardTasks: boardTasks as never,
        now: NOW,
        cos: "CoS",
      }),
    );
    assert.ok(foldedHtml.includes('data-ws-group-key="task:t-alpha" data-ws-group-open="false"'), "folded group persists closed");
    assert.ok(foldedHtml.includes('data-ws-group-key="task:t-beta" data-ws-group-open="true"'), "sibling group stays open");
    assert.equal((foldedHtml.match(/data-workstream=/g) ?? []).length, 1, "folded group mounts 0 rows; only open sibling row mounts");

    saveCollapsed(projectFoldsKey("cedar-groups"), new Set(["c:workstreams"]), store);
    const sectionFoldedHtml = renderToStaticMarkup(
      h(ProjectExpandBody, {
        project: project as never,
        items: [],
        lanes,
        roster: roster as never,
        boardTasks: boardTasks as never,
        now: NOW,
        cos: "CoS",
      }),
    );
    assert.ok(sectionFoldedHtml.includes('data-fold-section="workstreams" data-fold-open="false" data-fold-bar="true"'), "Workstreams section bar persists folded");
    assert.equal((sectionFoldedHtml.match(/data-ws-group-key=/g) ?? []).length, 0, "folded Workstreams section mounts 0 groups");
    assert.equal((sectionFoldedHtml.match(/data-workstream=/g) ?? []).length, 0, "folded Workstreams section mounts 0 rows");
  } finally {
    if (prev) Object.defineProperty(globalThis, "localStorage", prev);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
