import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Agents, Board, Deliverables, OwnerAction, Projects } from "../contract.ts";
import { ownerQueue, projectReviews, type OwnerItem } from "../app/owner-queue.ts";
import { directWrite } from "../app/lead-chat.ts";
import {
  WIDE_RAIL_MIN,
  deriveAlsoInMotion,
  deriveToday,
  deriveWorkstreams,
  formatStageSummary,
  isTellLeadShortcut,
  isWideRail,
  offClockActions,
  parseTellLeadQuery,
  partitionProjects,
  projectCallout,
  RAIL_ONE_CLICK_MAX,
  railAskPolicy,
  shouldCloseSheetOnEscape,
  shouldOpenTellLead,
  tellLeadItems,
  tellLeadWrite,
  WORKSTREAM_STAGES,
} from "../app/projects-model.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const NOW = Date.parse("2026-12-09T12:00:00.000Z");

function makeProject(over: Partial<Projects[number]> = {}): Projects[number] {
  return {
    slug: "fjord-mobile",
    priority: "normal",
    heldAt: null,
    archivedAt: null,
    mode: "active",
    lead: { address: "lead:fjord-mobile", threadId: "thr_lead_fm", status: "idle", mon: null },
    threads: 5,
    openPlans: 0,
    status: {
      by: "lead:fjord-mobile",
      goal: "Ship the mobile refresh",
      steps: [
        { title: "Plan", state: "done" },
        { title: "Build", state: "current" },
        { title: "Ship", state: "next" },
      ],
      waitingOn: { kind: "none", ref: null, label: null },
      waits: [],
      blockers: [],
      updatedAt: NOW - 3 * 3600_000,
    },
    monType: null,
    summary: {
      motion: "moving",
      threads: { working: 2, total: 5 },
      leadWorking: false,
      needsYou: { count: 0, id: null, title: null, question: null, since: null },
      waits: [],
      blockers: [],
      statusOutOfDate: false,
      done: null,
      last: { text: "Two threads building tests", at: NOW - 60_000 },
      leadIdleSince: NOW - 600_000,
    },
    prs: [],
    ...over,
  };
}

test("WORKSTREAM_STAGES and deriveWorkstreams cover mixed stages per workstream", () => {
  assert.deepEqual(WORKSTREAM_STAGES, ["scoping", "planning", "building", "in review", "shipping"]);

  const p = makeProject({
    tasks: [{ id: "st-1", name: "Scope API", planner: null }],
    status: {
      by: "lead:fjord-mobile",
      goal: "Ship mobile",
      steps: [{ id: "t-plan", title: "Plan handoff", state: "next", stage: "planning", stageAt: NOW - 1800_000 }],
      waitingOn: { kind: "none", ref: null, label: null },
      waits: [],
      blockers: [],
      updatedAt: NOW - 1800_000,
    },
    prs: [{ number: 110, url: "https://github.com/example/repo/pull/110", state: "open", checks: "passing", review: "review_required", attention: "review_requested" }],
  });
  const ws = deriveWorkstreams({ project: p, items: [], now: NOW });
  assert.equal(ws.length, 3);
  assert.equal(formatStageSummary(ws), "1 scoping · 1 planning · 1 in review");
});

test("projectCallout returns at most one callout with blocker priority over asks", () => {
  const blocked = makeProject({
    status: { ...makeProject().status!, blockers: ["Waiting on a design call"] },
  });
  const ask: OwnerItem = {
    kind: "card",
    id: "d-1",
    project: "fjord-mobile",
    at: NOW - 3600_000,
    title: "Choose the layout?",
    card: { id: "d-1", rev: 1, project: "fjord-mobile", asker: "lead:fjord-mobile", origin: "lead:fjord-mobile", title: "Choose the layout?", question: "Choose the layout?", context: "", options: [{ id: "go", label: "Go", detail: "", recommended: true }, { id: "wait", label: "Wait", detail: "", recommended: false }], allowText: true, askedAt: new Date(NOW - 3600_000).toISOString(), escalated: false, merge: false, deferredUntil: null, deferred: false, returnedAt: null, blocks: [], prs: [] },
  };
  const cBlocked = projectCallout(blocked, [ask], NOW);
  assert.equal(cBlocked?.tone, "bad");
  assert.match(cBlocked?.title ?? "", /Waiting on a design call/);

  const cAsk = projectCallout(makeProject(), [ask], NOW);
  assert.equal(cAsk?.tone, "warn");
  assert.match(cAsk?.title ?? "", /Choose the layout\?/);
  assert.match(cAsk?.detail ?? "", /Rec: Go/);

  assert.equal(projectCallout(makeProject(), [], NOW), null);
});

test("partitionProjects and offClockActions classify active, scoping and off-the-clock projects", () => {
  const active = makeProject({ slug: "fjord-mobile" });
  const scoping = makeProject({ slug: "harbor-docs", mode: "scoping" });
  const held = makeProject({ slug: "held-app", heldAt: NOW - 1000 });
  const noLead = makeProject({ slug: "stopped-app", lead: null });
  const archived = makeProject({ slug: "old-app", archivedAt: NOW - 5000, lead: null });

  const parts = partitionProjects([active, scoping, held, noLead, archived], new Map());
  assert.deepEqual(parts.active.map((p) => p.slug), ["fjord-mobile"]);
  assert.deepEqual(parts.scoping.map((p) => p.slug), ["harbor-docs"]);
  assert.deepEqual(parts.offClock.map((p) => p.slug), ["held-app", "stopped-app", "old-app"]);

  const actions = offClockActions(parts.offClock);
  assert.deepEqual(
    actions.map((a) => [a.slug, a.label, a.kind]),
    [
      ["held-app", "Resume", "resume"],
      ["stopped-app", "Start lead", "startLead"],
      ["old-app", "Bring back", "restore"],
    ],
  );
});

test("desktop Projects renders flat project cards with live workstreams, one callout, footer and zero inline composers", async () => {
  const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
  const action: OwnerAction = {
    id: "act-1", project: "fjord-mobile", key: "k1", title: "Confirm push rule", url: null, state: "requested", actor: "", note: "", rev: 1, updated: NOW,
    action: { kind: "command", host: "host-1", cwd: "/app", command: "bb allow" },
  };
  const card = {
    id: "d-1", rev: 1, project: "fjord-mobile", asker: "lead:fjord-mobile", origin: "lead:fjord-mobile", title: "Ship now?", question: "Ship now?", context: "",
    options: [{ id: "go", label: "Go", detail: "", recommended: true }, { id: "hold", label: "Hold", detail: "", recommended: false }],
    allowText: true, askedAt: new Date(NOW - 3600_000).toISOString(), escalated: false, merge: false, deferredUntil: null, deferred: false, returnedAt: null, blocks: [], prs: [],
  };
  const needs = { cards: [card], deferred: [], triaging: [], interactions: [], actions: [action], presets: [], badge: 2 };
  const p = makeProject({
    prs: [{ number: 110, url: "https://github.com/example/repo/pull/110", state: "open", checks: "passing", review: "approved", attention: "none" }],
    direct: { messages: [], unread: true },
  });
  const held = makeProject({ slug: "sleepy-app", heldAt: NOW - 1000 });
  const roster = [{ threadId: "thr_lead_fm", address: "lead:fjord-mobile", role: "lead", project: "fjord-mobile", priority: "normal", status: "idle", mon: null, monType: null, persona: null, level: 5, form: null, formDex: null, unread: false }] as Agents;

  const html = renderToStaticMarkup(h(MoveProjects, {
    projects: [p, held],
    roster,
    queue: ownerQueue(needs as never),
    reviews: [],
    needs: needs as never,
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: null,
    onPick() {},
  }));

  assert.match(html, /data-project-item="fjord-mobile"/);
  assert.match(html, /data-slot="card"/);
  assert.match(html, /data-stage-track=""/, "5-segment stage track renders on every card");
  assert.match(html, /data-stage-seg="shipping" data-lit="true"/, "active stage segment is lit");
  assert.match(html, /data-stage-seg="building" data-lit="false"/, "zero stage segment stays dim");
  assert.doesNotMatch(html, /data-stage-counts=""/, "old header stage-count chip row is replaced by the track");
  assert.doesNotMatch(html, /Scope · Plan · Build · Review · Ship/, "old header legend is gone");
  assert.match(html, /1 live workstream/);
  assert.match(html, /data-stage-chip="shipping"/);
  assert.equal((html.match(/data-callout="fjord-mobile"/g) ?? []).length, 1, "exactly one callout per project");
  assert.equal((html.match(/data-project-needs-pill="fjord-mobile"/g) ?? []).length, 1, "interactive N need you pill per project with asks");
  assert.match(html, /2 need you/);
  assert.match(html, /1\/3 steps · 3h/);
  assert.match(html, /data-talk="fjord-mobile"/);
  assert.match(html, /Talk to lead/);
  assert.match(html, /data-talk-unread="fjord-mobile"/);
  assert.doesNotMatch(html, /<input[^>]*aria-label="Message to lead:fjord-mobile"/, "zero inline row composers");
  assert.match(html, /data-off-clock=""/);
  assert.match(html, /Resume/);
});

test("DockedSheet renders an opened action fully expanded with no collapse toggle, while list rows stay collapsible", async () => {
  const { DockedSheet } = await importTsx<typeof import("../app/projects-rail.tsx")>("app/projects-rail.tsx");
  const { OwnerActionList } = await importTsx<typeof import("../app/owner-actions.tsx")>("app/owner-actions.tsx");
  const action: OwnerAction = {
    id: "act-detail-1",
    project: "fjord-mobile",
    key: "k-reset",
    title: "Reset preview environment branch",
    requester: "lead:fjord-mobile",
    human_only: "owner_permission",
    url: "https://registry.example.test/reset",
    state: "accepted",
    actor: "",
    note: "Choose Reset branch on the throwaway preview.",
    rev: 2,
    updated: NOW - 3600_000,
    action: { kind: "link", url: "https://registry.example.test/reset" },
  };
  const item: OwnerItem = {
    kind: "action",
    id: action.id,
    project: action.project,
    at: action.updated,
    title: action.title,
    action,
  };
  const sheetHtml = renderToStaticMarkup(
    h(DockedSheet, {
      sheet: { kind: "item", id: action.id },
      projects: [makeProject()],
      itemsByAge: [item],
      now: NOW,
      cos: "CoS",
      busy: false,
      after() {},
      avatar: () => null,
      onOpenProject() {},
      onTalk() {},
      onClose() {},
    }),
  );
  assert.match(sheetHtml, /data-action-detail="act-detail-1"/);
  assert.doesNotMatch(sheetHtml, /data-owner-title=/, "detail view has no collapsible title button");
  assert.doesNotMatch(sheetHtml, /aria-expanded=/, "detail view has no collapse toggle");
  assert.doesNotMatch(sheetHtml, /lucide-chevron-/, "detail view has no collapse chevron");
  assert.match(sheetHtml, /Reset preview environment branch/);
  assert.match(sheetHtml, /Choose Reset branch on the throwaway preview\./, "body shows immediately");
  assert.match(sheetHtml, /Open registry\.example\.test/, "action button shows immediately");
  assert.match(sheetHtml, />Done</, "Done button shows immediately");
  assert.match(sheetHtml, /Send and mark done/, "reply box shows immediately");

  const listHtml = renderToStaticMarkup(
    h(OwnerActionList, {
      actions: [action],
      check: () => true,
      isArmed: () => true,
      refetch() {},
    }),
  );
  assert.match(listHtml, /data-owner-title="act-detail-1"/, "list row stays collapsible");
  assert.match(listHtml, /aria-expanded="false"/, "list row still starts collapsed");
});

test("ProjectExpandBody opens planner-less scoping tasks when scopes/onScope are passed", async () => {
  const { ProjectExpandBody } = await importTsx<typeof import("../app/project-expand.tsx")>("app/project-expand.tsx");
  const p = makeProject({
    tasks: [{ id: "st-scope-1", name: "Latency percentiles", planner: null }],
  });
  const scopes = [{ entry: { key: "fjord-mobile/st-scope-1", slug: "fjord-mobile", task: { id: "st-scope-1", name: "Latency percentiles", openedAt: NOW - 2 * 3_600_000 } }, waiting: 0 }];
  const html = renderToStaticMarkup(h(ProjectExpandBody as never, {
    project: p,
    items: [],
    now: NOW,
    cos: "CoS",
    scopes,
    onScope() {},
    after() {},
  }));
  assert.match(html, /<button[^>]*data-workstream="scope:st-scope-1"/, "planner-less scoping task is an interactive button in ProjectExpandBody");
  assert.match(html, /scope open 2h/, "ProjectExpandBody uses scopes openedAt when deriving workstreams");
});

test("railAskPolicy enforces one-click for simple asks/actions and sheet-first for merge, plan and proof", () => {
  const baseCard = {
    id: "d-base", rev: 1, project: "fjord-mobile", asker: "lead:fjord-mobile", origin: "lead:fjord-mobile",
    title: "Simple question?", question: "Simple question?", context: "",
    options: [{ id: "wait", label: "Wait", detail: "", recommended: false }, { id: "go", label: "Go", detail: "", recommended: true }],
    allowText: true, askedAt: new Date(NOW).toISOString(), escalated: false, merge: false,
    deferredUntil: null, deferred: false, returnedAt: null, blocks: [], prs: [],
  };
  const simple: OwnerItem = { kind: "card", id: "d-base", project: "fjord-mobile", at: NOW, title: "Simple question?", card: baseCard };
  assert.deepEqual(railAskPolicy(simple), { mode: "one-click-answer", label: "Go", optionId: "go" });

  const withPrBlock: OwnerItem = { kind: "card", id: "d-pr", project: "fjord-mobile", at: NOW, title: "Question with PR?", card: { ...baseCard, id: "d-pr", blocks: [{ kind: "pr", url: "https://github.com/example/repo/pull/110" }] as never } };
  assert.deepEqual(railAskPolicy(withPrBlock), { mode: "one-click-answer", label: "Go", optionId: "go" });

  const labelled = (label: string): OwnerItem => ({ ...simple, card: { ...baseCard, options: [{ id: "go", label, detail: "", recommended: true }, baseCard.options[0]!] } });
  const fits = "x".repeat(RAIL_ONE_CLICK_MAX);
  assert.deepEqual(railAskPolicy(labelled(fits)), { mode: "one-click-answer", label: fits, optionId: "go" }, "a short label stays one click");
  assert.deepEqual(
    railAskPolicy(labelled("Made-up: you as admin and operator, the others as operators")),
    { mode: "sheet", label: "Answer" },
    "a long label would crush the rail's text column, so the row opens the sheet, where options wrap",
  );
  assert.deepEqual(railAskPolicy(labelled(`${fits}x`)), { mode: "sheet", label: "Answer" });

  const merge: OwnerItem = { kind: "card", id: "d-m", project: "fjord-mobile", at: NOW, title: "Merge PR #110?", card: { ...baseCard, id: "d-m", merge: true } };
  assert.equal(railAskPolicy(merge).mode, "sheet");

  const plan: OwnerItem = { kind: "card", id: "d-p", project: "fjord-mobile", at: NOW, title: "Approve plan?", card: { ...baseCard, id: "d-p", blocks: [{ kind: "list", title: "Steps", items: ["Step 1"] }] as never } };
  assert.equal(railAskPolicy(plan).mode, "sheet");

  const proof: OwnerItem = {
    kind: "review", id: "del-1", project: "pine-api", at: NOW, title: "Deliverable 1",
    proof: { id: "del-1", project: "pine-api", lead: "lead:pine-api", leadMon: null, title: "Deliverable 1", summary: "", state: "review", rev: 1, createdAt: NOW, updatedAt: NOW, revisions: [], feedback: [], withdrawn: null, next: null },
  };
  assert.equal(railAskPolicy(proof).mode, "sheet");

  const cmdAction: OwnerItem = {
    kind: "action", id: "a-cmd", project: "mesa-web", at: NOW, title: "Allow push",
    action: { id: "a-cmd", project: "mesa-web", key: "k", title: "Allow push", url: null, state: "requested", actor: "", note: "", rev: 1, updated: NOW, action: { kind: "command", host: "h1", cwd: "/app", command: "bb allow" } },
  };
  assert.deepEqual(railAskPolicy(cmdAction), { mode: "one-click-action", label: "Run" });

  const linkAction: OwnerItem = {
    kind: "action", id: "a-link", project: "otter-cli", at: NOW, title: "Sign in",
    action: { id: "a-link", project: "otter-cli", key: "k2", title: "Sign in", url: null, state: "requested", actor: "", note: "", rev: 1, updated: NOW, action: { kind: "link", url: "https://registry.example.test/login" } },
  };
  assert.deepEqual(railAskPolicy(linkAction), { mode: "one-click-action", label: "Open" });

  const pasteAction: OwnerItem = {
    kind: "action", id: "a-paste", project: "otter-cli", at: NOW, title: "Paste token",
    action: { id: "a-paste", project: "otter-cli", key: "k3", title: "Paste token", url: null, state: "requested", actor: "", note: "", rev: 1, updated: NOW, action: { kind: "paste", name: "API_TOKEN" } },
  };
  assert.equal(railAskPolicy(pasteAction).mode, "sheet");

  assert.equal(isWideRail(1135), true);
  assert.equal(isWideRail(WIDE_RAIL_MIN), true);
  assert.equal(isWideRail(561), false);
});

test("deriveAlsoInMotion and deriveToday use existing scoping, watchers, rows, decisions and deliverables", () => {
  const scoping = makeProject({ slug: "harbor-docs", mode: "scoping", tasks: [{ id: "t1", name: "Scope docs", planner: null }] });
  const board: Board = {
    rows: [{ id: "r1", kind: "direct", from: "lead:kite-app", project: "kite-app", title: "acked your direct message", body: "", ref: null, at: NOW - 120_000 }],
    dead: [],
    agents: [],
    rules: [],
    decisions: [{ id: "d-ans", state: "answered", title: "harbor-docs question", origin: "lead:harbor-docs", asker: "lead:harbor-docs", level: "person", answer: "Go", ack: "done", updatedAt: new Date(NOW - 300_000).toISOString() }],
    watchers: {
      waits: [{ id: "w1", owner: "lead:fjord-mobile", ownerLive: true, ref: "pr", about: "PR #105", prUrl: "https://github.com/example/repo/pull/105", when: "merged", createdAt: NOW - 600_000, reading: null }],
      jobs: [{ id: "j1", what: "PR checks poll", kind: "every", interval: "5m", setting: null, value: 5, unit: "min", off: false, last: NOW - 60_000, next: NOW + 240_000, command: null }],
      conditions: [],
    },
  };
  const deliverables: Deliverables = [
    { id: "del-ok", project: "mesa-web", lead: "lead:mesa-web", leadMon: null, title: "mesa-web deliverable", summary: "", state: "approved", rev: 1, createdAt: NOW - 900_000, updatedAt: NOW - 60_000, revisions: [], feedback: [], withdrawn: null, next: null },
  ];

  const motion = deriveAlsoInMotion({ scoping: [scoping], watchers: board.watchers });
  assert.ok(motion.some((m) => m.kind === "scoping" && m.slug === "harbor-docs"));
  assert.ok(motion.some((m) => m.kind === "wait" && /#105/.test(m.title)));
  assert.ok(motion.some((m) => m.kind === "job" && m.title === "PR checks poll"));

  const today = deriveToday({ boardData: board, deliverables, now: NOW });
  assert.ok(today.length >= 3);
  assert.ok(today.some((t) => /mesa-web deliverable/.test(t.text)));
  assert.ok(today.some((t) => /harbor-docs question/.test(t.text)));
});

test("desktop right rail lists every Needs-you kind with recommendations, arming gates, and Talk to lead sheet sends tracked direct messages", async () => {
  const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
  const baseCard = {
    rev: 1, project: "fjord-mobile", asker: "lead:fjord-mobile", origin: "lead:fjord-mobile", context: "",
    options: [{ id: "go", label: "Go", detail: "", recommended: true }, { id: "wait", label: "Wait", detail: "", recommended: false }],
    allowText: true, askedAt: new Date(NOW - 3600_000).toISOString(), escalated: false,
    deferredUntil: null, deferred: false, returnedAt: null, blocks: [], prs: [],
  };
  const needs = {
    cards: [
      { ...baseCard, id: "d-q", title: "Simple ask?", question: "Simple ask?", merge: false },
      { ...baseCard, id: "d-m", title: "Merge #110?", question: "Merge #110?", merge: true },
      { ...baseCard, id: "d-p", title: "Plan check?", question: "Plan check?", merge: false, blocks: [{ kind: "list", title: "Steps", items: ["One"] }] },
    ],
    deferred: [],
    triaging: [],
    interactions: [{ id: "ix-1", threadId: "thr_w1", address: "thread:fjord-mobile:1", title: "Allow tool?", kind: "permission", since: new Date(NOW - 60_000).toISOString(), questions: [] }],
    actions: [
      { id: "a-1", project: "mesa-web", key: "k1", title: "Confirm push rule", url: null, state: "requested", actor: "", note: "", rev: 1, updated: NOW, action: { kind: "command", host: "host-1", cwd: "/app", command: "bb allow" } },
      { id: "a-2", project: "otter-cli", key: "k2", title: "Sign in to registry", url: null, state: "requested", actor: "", note: "", rev: 1, updated: NOW, action: { kind: "link", url: "https://registry.example.test/login" } },
    ],
    presets: [],
    badge: 6,
  };
  const proof: Deliverables[number] = {
    id: "del-1", project: "pine-api", lead: "lead:pine-api", leadMon: null, title: "Deliverable 1", summary: "Ready", state: "review", rev: 1, createdAt: NOW - 1800_000, updatedAt: NOW - 1800_000, revisions: [], feedback: [], withdrawn: null, next: null,
  };
  const html = renderToStaticMarkup(h(MoveProjects, {
    projects: [makeProject({ slug: "fjord-mobile" }), makeProject({ slug: "harbor-docs", mode: "scoping" })],
    queue: ownerQueue(needs as never),
    reviews: projectReviews([proof]),
    needs: needs as never,
    deliverables: [proof],
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: "fjord-mobile",
    onPick() {},
  }));

  assert.match(html, /data-rail-needs=""/);
  assert.match(html, /Needs a word/);
  assert.match(html, /data-needs-filter="all"/);
  assert.match(html, /data-needs-filter="merge"/);
  assert.match(html, /data-needs-filter="review"/);
  assert.doesNotMatch(html, /data-needs-pinned/);
  for (const id of ["d-m", "d-p"]) {
    assert.ok(html.includes(`data-ask-item="${id}"`), `rail lists ${id} nested inside its project group`);
  }
  assert.match(html, /data-needs-group="fjord-mobile"[^>]*data-open="true"/, "top urgent group starts open");
  assert.match(html, /data-needs-urgency="merge"[^>]*>1 merge</, "merge urgency renders as a badge in the group header");
  assert.match(html, /data-needs-group="pine-api"/, "other projects appear as collapsed group headers");
  assert.match(html, /Show 2 more/, "caps open group at 2 items with Show more");
  assert.match(html, /Rec: Go/);
  assert.match(html, /data-open-sheet="d-m"/, "merge card opens sheet first");
  assert.match(html, /data-open-sheet="d-p"/, "plan card opens sheet first");
  assert.match(html, /data-rail-motion=""/);
  assert.match(html, /data-motion-item="harbor-docs"/);
  assert.match(html, /data-rail-today=""/);

  const simpleNeeds = { ...needs, cards: [needs.cards[0]!], interactions: [], actions: [] };
  const simpleHtml = renderToStaticMarkup(h(MoveProjects, {
    projects: [makeProject({ slug: "fjord-mobile" })],
    queue: ownerQueue(simpleNeeds as never),
    reviews: [],
    needs: simpleNeeds as never,
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: null,
    onPick() {},
  }));
  assert.match(simpleHtml, /data-option="go"[^>]*data-armed="false"/, "simple ask one-click button respects 400 ms arming");

  const actionNeeds = { ...needs, cards: [], interactions: [] };
  const actionHtml = renderToStaticMarkup(h(MoveProjects, {
    projects: [makeProject({ slug: "mesa-web" })],
    queue: ownerQueue(actionNeeds as never),
    reviews: [],
    needs: actionNeeds as never,
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: null,
    onPick() {},
  }));
  assert.ok(actionHtml.includes('data-ask-item="a-1"'), "rail lists command action in open top group");
  assert.ok(actionHtml.includes('data-needs-group="otter-cli"'), "rail groups second action project as collapsed header");
  assert.match(actionHtml, /data-one-click-action="a-1"[^>]*disabled=""/);

  for (const id of ["d-m", "d-p", "del-1"]) {
    const sheetHtml = renderToStaticMarkup(h(MoveProjects, {
      projects: [makeProject({ slug: "fjord-mobile" })],
      queue: ownerQueue(needs as never),
      reviews: projectReviews([proof]),
      needs: needs as never,
      deliverables: [proof],
      now: NOW,
      cos: "CoS",
      after() {},
      openProject() {},
      picked: null,
      onPick() {},
      target: id,
    }));
    const expectedCopies = id === "del-1" ? 1 : 2;
    assert.equal(sheetHtml.split(`data-card="${id}"`).length - 1, expectedCopies, `${id} mounts only where expanded`);
    assert.match(sheetHtml, new RegExp(`<aside[^>]*data-arm-root=""[^>]*data-ask-sheet="${id}"`), `${id}'s sheet arms its own copy, apart from the rail row`);
  }

  assert.match(html, /<aside[^>]*data-arm-root=""[^>]*data-talk-sheet="fjord-mobile"/);
  assert.match(html, /data-composer="fjord-mobile"/);
  assert.equal(directWrite("fjord-mobile", "Hold step 2", null).path, "/projects/message");
});

test("⌘K shortcut, Tell a lead filtering and tracked writes work for leads, CoS and off-the-clock wake actions", async () => {
  assert.equal(isTellLeadShortcut({ key: "k", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }), true);
  assert.equal(isTellLeadShortcut({ key: "K", metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }), true);
  assert.equal(isTellLeadShortcut({ key: "k", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }), false);
  assert.equal(isTellLeadShortcut({ key: "k", metaKey: true, ctrlKey: false, altKey: false, shiftKey: true }), false);

  assert.deepEqual(parseTellLeadQuery("fjord: hold deploy"), { filter: "fjord", inlineText: "hold deploy" });
  assert.deepEqual(parseTellLeadQuery("kite"), { filter: "kite", inlineText: "" });

  const live = makeProject({ slug: "fjord-mobile" });
  const held = makeProject({ slug: "held-app", heldAt: NOW - 1000 });
  const stopped = makeProject({ slug: "stopped-app", lead: null });
  const archived = makeProject({ slug: "old-app", archivedAt: NOW - 5000, lead: null });
  const all = tellLeadItems([live, held, stopped, archived], "CoS", "");
  assert.ok(all.some((i) => i.kind === "lead" && i.slug === "fjord-mobile"));
  assert.ok(all.some((i) => i.kind === "cos"));
  assert.ok(all.some((i) => i.kind === "resume" && i.slug === "held-app"));
  assert.ok(all.some((i) => i.kind === "startLead" && i.slug === "stopped-app"));
  assert.ok(all.some((i) => i.kind === "restore" && i.slug === "old-app"));

  const filtered = tellLeadItems([live, held, stopped, archived], "CoS", "held");
  assert.deepEqual(filtered.map((i) => i.slug), ["held-app"]);

  assert.deepEqual(tellLeadWrite({ kind: "lead", slug: "fjord-mobile" }, "Hold step 2"), {
    path: "/projects/message",
    body: { slug: "fjord-mobile", text: "Hold step 2", followUp: null },
    where: "lead:fjord-mobile",
  });
  assert.deepEqual(tellLeadWrite({ kind: "cos" }, "Check alerts"), {
    path: "/cos/message",
    body: { text: "Check alerts" },
    where: "cos",
  });
  assert.deepEqual(tellLeadWrite({ kind: "resume", slug: "held-app" }), {
    path: "/projects/hold",
    body: { slug: "held-app", held: false },
    where: "projects",
  });
  assert.deepEqual(tellLeadWrite({ kind: "startLead", slug: "stopped-app" }), {
    path: "/projects/start-lead",
    body: { slug: "stopped-app" },
    where: "lead:stopped-app",
  });
  assert.deepEqual(tellLeadWrite({ kind: "restore", slug: "old-app" }), {
    path: "/projects/restore",
    body: { slug: "old-app" },
    where: "lead:old-app",
  });

  const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
  const { TellLeadPanel } = await importTsx<typeof import("../app/tell-lead.tsx")>("app/tell-lead.tsx");
  const pageHtml = renderToStaticMarkup(h(MoveProjects, {
    projects: [live, held],
    queue: [],
    reviews: [],
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: null,
    onPick() {},
  }));
  assert.match(pageHtml, /data-cmd-open=""/);
  assert.match(pageHtml, /Tell a lead what to do/);
  assert.match(pageHtml, /⌘K/);

  const panelHtml = renderToStaticMarkup(h(TellLeadPanel, {
    projects: [live, held, stopped, archived],
    cos: "CoS",
    busy: false,
    onSendLead() {},
    onSendCos() {},
    onWake() {},
    onClose() {},
  }));
  assert.match(panelHtml, /data-tell-lead-dialog=""/);
  assert.match(panelHtml, /fjord-mobile/);
  assert.match(panelHtml, /Resume · held-app/);
  assert.match(panelHtml, /Start lead · stopped-app/);
  assert.match(panelHtml, /Bring back · old-app/);
});

test("review fixes: ⌘K ignores text inputs and dialogs, scopes to focused pane, and never toggles", async () => {
  const cmdK = { key: "k", metaKey: true, ctrlKey: false, altKey: false, shiftKey: false };
  assert.equal(
    shouldOpenTellLead(cmdK, { target: { tagName: "TEXTAREA" }, inDialog: false, inOwnRoot: true, paneFocused: true }),
    false,
    "ignores ⌘K in textarea",
  );
  assert.equal(
    shouldOpenTellLead(cmdK, { target: { tagName: "INPUT", type: "text" }, inDialog: false, inOwnRoot: true, paneFocused: true }),
    false,
    "ignores ⌘K in text input",
  );
  assert.equal(
    shouldOpenTellLead(cmdK, { target: { tagName: "DIV", role: "textbox" }, inDialog: false, inOwnRoot: true, paneFocused: true }),
    false,
    "ignores ⌘K in textbox role",
  );
  assert.equal(
    shouldOpenTellLead(cmdK, { target: { tagName: "BUTTON" }, inDialog: true, inOwnRoot: true, paneFocused: true }),
    false,
    "ignores ⌘K inside any dialog",
  );
  assert.equal(
    shouldOpenTellLead(cmdK, { target: { tagName: "BODY" }, inDialog: false, inOwnRoot: false, paneFocused: false }),
    false,
    "unfocused split pane does not open a second dialog",
  );
  assert.equal(
    shouldOpenTellLead(cmdK, { target: { tagName: "BUTTON" }, inDialog: false, inOwnRoot: false, paneFocused: true, inOtherPane: true }),
    false,
    "key targeted in another pane does not open in this pane",
  );
  assert.equal(
    shouldOpenTellLead(cmdK, { target: { tagName: "BODY" }, inDialog: false, inOwnRoot: false, paneFocused: true }),
    true,
    "opens in focused pane",
  );
  assert.equal(
    shouldOpenTellLead(cmdK, { target: { tagName: "BUTTON" }, inDialog: false, inOwnRoot: true, paneFocused: false }),
    true,
    "opens when target is inside this view root",
  );
  const { readFileSync } = await import("node:fs");
  const desktopSrc = readFileSync(new URL("../app/desktop-projects.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(desktopSrc, /setCmdOpen\(\(o\) => !o\)/, "⌘K only opens, never toggles");
  assert.match(desktopSrc, /setCmdOpen\(true\)/);
});

test("review fixes: the docked sheet is non-modal (the project list stays scrollable and clickable; only the rail it covers is inert), stays bounded below 860px, and Escape closes only the top layer inside the sheet", async () => {
  assert.equal(
    shouldCloseSheetOnEscape({ key: "Escape", defaultPrevented: true }, { inSheet: true, target: { tagName: "BUTTON" } }),
    false,
    "skips Escape when defaultPrevented",
  );
  assert.equal(
    shouldCloseSheetOnEscape({ key: "Escape", defaultPrevented: false }, { inSheet: false, target: { tagName: "BUTTON" } }),
    false,
    "ignores Escape outside the sheet",
  );
  assert.equal(
    shouldCloseSheetOnEscape({ key: "Escape", defaultPrevented: false }, { inSheet: true, target: { tagName: "TEXTAREA" } }),
    false,
    "lets Escape blur a text field first",
  );
  assert.equal(
    shouldCloseSheetOnEscape({ key: "Escape", defaultPrevented: false }, { inSheet: true, target: { tagName: "BUTTON" } }),
    true,
    "closes sheet when Escape fires inside the sheet",
  );

  const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
  const openHtml = renderToStaticMarkup(h(MoveProjects, {
    projects: [makeProject({ slug: "fjord-mobile" })],
    queue: [],
    reviews: [],
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: "fjord-mobile",
    onPick() {},
  }));
  // an inert list takes no wheel, touch or click: the owner could not scroll Projects while talking to a lead
  assert.doesNotMatch(openHtml, /class="p-col-main"[^>]*inert=""/, "the project list stays live while the sheet is open");
  assert.match(openHtml, /class="p-col-rail"[^>]*inert=""/, "the rail the sheet covers is out of reach while it is open");
  assert.match(openHtml, /data-talk-sheet="fjord-mobile"/);

  const closedHtml = renderToStaticMarkup(h(MoveProjects, {
    projects: [makeProject({ slug: "fjord-mobile" })],
    queue: [],
    reviews: [],
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: null,
    onPick() {},
  }));
  assert.doesNotMatch(closedHtml, /\binert=""/, "nothing is inert when no sheet is open");

  const { readFileSync } = await import("node:fs");
  const desktopSrc = readFileSync(new URL("../app/desktop-projects.tsx", import.meta.url), "utf8");
  assert.match(desktopSrc, /usePaneFits\(!inTwoPane\)/, "stacked narrow root stays height-bounded so docked sheet composer stays reachable");
  assert.match(desktopSrc, /\[data-desktop-projects\]:not\(\[data-wide\]\)[\s\S]*?overflow:\s*hidden/);
  assert.doesNotMatch(desktopSrc, /className="orch-pane__scroll p-scroll" inert=/, "below 860px the one scroller holds the list: never inert");
});

test("portrait phone renders DesktopProjects in one column with collapsible Needs a word, deep link sheets, and no resize handle", async () => {
  const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
  const c1 = {
    id: "d-phone-1",
    rev: 1,
    project: "fjord-mobile",
    asker: "lead:fjord-mobile",
    origin: "lead:fjord-mobile",
    title: "Ship mobile build?",
    question: "Ship mobile build?",
    context: "",
    options: [{ id: "yes", label: "Yes", detail: "", recommended: true }],
    allowText: true,
    askedAt: new Date(NOW - 3600_000).toISOString(),
    escalated: false,
    merge: false,
    deferredUntil: null,
    deferred: false,
    returnedAt: null,
    blocks: [],
    prs: [],
  };
  const deferredCard = { ...c1, id: "d-phone-def", title: "Deferred ask", question: "Deferred ask", deferred: true };
  const needs = { cards: [c1], deferred: [deferredCard], triaging: [], interactions: [], actions: [], presets: [], badge: 1 };
  const queue = ownerQueue(needs as never);

  const phoneHtml = renderToStaticMarkup(h(MoveProjects, {
    phone: true,
    projects: [makeProject({ slug: "fjord-mobile" })],
    queue,
    reviews: [],
    needs: needs as never,
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: null,
    onPick() {},
  }));
  assert.match(phoneHtml, /data-desktop-projects=""/);
  assert.doesNotMatch(phoneHtml, /data-wide="true"/);
  assert.doesNotMatch(phoneHtml, /data-rail-handle/);
  assert.match(phoneHtml, /data-needs-section-toggle=""/);
  assert.match(phoneHtml, /data-section-open="true"/);
  assert.match(phoneHtml, /data-project-needs-pill="fjord-mobile"/);
  assert.match(phoneHtml, /data-talk="fjord-mobile"/);
  assert.match(phoneHtml, /\.p-stack-needs\s*\{\s*order:\s*1;/, "Needs a word orders above project cards in stacked single-tree layout");
  assert.match(phoneHtml, /\.p-col-main\s*\{\s*order:\s*2;/, "project cards sit second in stacked single-tree layout");

  const expandedPhoneHtml = renderToStaticMarkup(h(MoveProjects, {
    phone: true,
    expandOnOpen: "fjord-mobile",
    projects: [makeProject({ slug: "fjord-mobile" })],
    queue,
    reviews: [],
    needs: needs as never,
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: null,
    onPick() {},
  }));
  assert.match(expandedPhoneHtml, /data-more="fjord-mobile"/, "expanded portrait card renders ProjectMoreMenu");
  assert.match(expandedPhoneHtml, /data-book="fjord-mobile"/, "expanded portrait card renders ProjectBook for pins");
  assert.match(expandedPhoneHtml, /data-detail-view="pathways"/, "expanded portrait card renders PathwaysPart");

  const askLinkHtml = renderToStaticMarkup(h(MoveProjects, {
    phone: true,
    target: "d-phone-1",
    projects: [makeProject({ slug: "fjord-mobile" })],
    queue,
    reviews: [],
    needs: needs as never,
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: null,
    onPick() {},
  }));
  assert.match(askLinkHtml, /data-ask-sheet="d-phone-1"/, "/~ask/<id> deep link opens ask sheet on phone");

  const defLinkHtml = renderToStaticMarkup(h(MoveProjects, {
    phone: true,
    target: "card:d-phone-def",
    projects: [makeProject({ slug: "fjord-mobile" })],
    queue: [],
    reviews: [],
    needs: needs as never,
    now: NOW,
    cos: "CoS",
    after() {},
    openProject() {},
    picked: null,
    onPick() {},
  }));
  assert.match(defLinkHtml, /data-extra-sheet="deferred"/, "deferred deep link opens Deferred sheet on phone");
  assert.match(defLinkHtml, /\.p-sheet-inspect \[data-slot="button"\]\s*\{\s*min-height:\s*44px;/, "Bring back button in Deferred sheet has 44px coarse target");
});

test("phone landscape detection, single-tree stability, route/sheet sync, and dead-code cleanup invariants", async () => {
  const { isCoarsePhone, COARSE_PHONE_QUERY } = await import("../app/phone.ts");
  assert.match(COARSE_PHONE_QUERY, /pointer: coarse/, "coarse phone query checks pointer: coarse");
  assert.match(COARSE_PHONE_QUERY, /max-height:/, "coarse phone query checks short side for landscape phones");
  assert.equal(isCoarsePhone(true, 390, 844), true, "390x844 portrait phone");
  assert.equal(isCoarsePhone(true, 430, 932), true, "430x932 portrait phone");
  assert.equal(isCoarsePhone(true, 932, 430), true, "932x430 landscape phone stays phone mode");
  assert.equal(isCoarsePhone(true, 915, 412), true, "915x412 landscape phone stays phone mode");
  assert.equal(isCoarsePhone(true, 844, 390), true, "844x390 landscape phone stays phone mode");
  assert.equal(isCoarsePhone(true, 951, 669), false, "951x669 unfolded foldable is not single-column phone");
  assert.equal(isCoarsePhone(true, 890, 626), false, "890x626 unfolded foldable is not single-column phone");
  assert.equal(isCoarsePhone(false, 1440, 900), false, "desktop is not phone");
  assert.equal(isCoarsePhone(false, 844, 390), false, "fine-pointer short desktop window is not phone");

  const dp = readFileSync(new URL("../app/desktop-projects.tsx", import.meta.url), "utf8");
  const rail = readFileSync(new URL("../app/projects-rail.tsx", import.meta.url), "utf8");
  const ws = readFileSync(new URL("../app/workstream-lines.tsx", import.meta.url), "utf8");
  const pe = readFileSync(new URL("../app/project-expand.tsx", import.meta.url), "utf8");
  const mm = readFileSync(new URL("../app/move-model.ts", import.meta.url), "utf8");
  const swGate = readFileSync(new URL("../test/e2e/stage-workstreams-gate.mjs", import.meta.url), "utf8");

  assert.equal((dp.match(/\{needsNode\}/g) ?? []).length, 1, "DesktopProjects mounts NeedsWordSection in one single tree (never remounts on rotate)");
  assert.equal((dp.match(/\{mainContent\}/g) ?? []).length, 1, "DesktopProjects mounts mainContent in one single tree (never remounts on rotate)");
  assert.match(dp, /props\.onPick\(null,\s*"replace"\)/, "closing Talk uses replace, not push");
  assert.match(dp, /appliedPicked\.current/, "DesktopProjects watches props.picked after mount and closes on Back");
  assert.match(dp, /else if \(props\.onSelectProject\)/, "OffClockBar Open delegates to onSelectProject in two-pane");
  assert.match(dp, /onOpenProject=\{openProjectFromSheet\}/, "Talk sheet Open project closes the sheet and expands the card");
  assert.match(dp, /if \(phone\) props\.onTarget\?\.\(id,\s*"replace"\)/, "phone ask inspect writes selection to route for unfold");
  assert.match(dp, /props\.openProject\(next,\s*"replace"\)/, "phone card expand writes selection to route for unfold");
  assert.doesNotMatch(rail, /if \(collapsible\)\s*\{/, "NeedsWordSection keeps one section tree when collapsible toggles");
  assert.doesNotMatch(ws, /PhoneWorkstreamList|data-ws-phone/, "PhoneWorkstreamList and [data-ws-phone] CSS are deleted");
  assert.doesNotMatch(pe, /phoneChatOpen|data-phone=/, "dead phone props and single-line composer branch removed from ProjectExpandBody");
  assert.doesNotMatch(mm, /heldNudge/, "dead heldNudge removed from move-model");
  assert.doesNotMatch(swGate, /\[data-workstream\]\[data-stage="[^"]+"\]\s+button/, "stage-workstreams-gate taps [data-workstream] directly (no trailing button)");
});
