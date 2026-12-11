import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { configSchema, type DeliverableRows, type Deliverables, type NeedsYou, type Projects, type Scope } from "../contract.ts";
import { Engine } from "../core/engine.ts";
import { onDeliverablesTab } from "../app/kit.ts";
import { ownerQueue, projectReviews, scopeCardItems, scopeReviews } from "../app/owner-queue.ts";
import { fromPath } from "../app/route.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
const { ProjectExpandBody } = await importTsx<typeof import("../app/project-expand.tsx")>("app/project-expand.tsx");
const { DockedSheet } = await importTsx<typeof import("../app/projects-rail.tsx")>("app/projects-rail.tsx");
const { DeliverablesView } = await importTsx<typeof import("../app/deliverables.tsx")>("app/deliverables.tsx");
const { TwoPaneProjects, TwoPaneDelivered } = await importTsx<typeof import("../app/two-pane.tsx")>("app/two-pane.tsx");
const { DeliverableIndexProvider } = await importTsx<typeof import("../app/deliverable-prefetch.tsx")>("app/deliverable-prefetch.tsx");
const { TooltipProvider } = await importTsx<typeof import("../app/ui/tooltip.tsx")>("app/ui/tooltip.tsx");

const NOW = Date.parse("2026-12-10T20:00:00Z");

function makeProject(over: Partial<Projects[number]> = {}): Projects[number] {
  return {
    slug: "harbor-docs",
    priority: "high",
    mode: "scoping",
    heldAt: null,
    archivedAt: null,
    lead: { address: "lead:harbor-docs", threadId: "thr_lead_hd", status: "idle", mon: null },
    monType: "water",
    threads: 0,
    status: {
      goal: "Shape the docs architecture",
      steps: [{ id: "st-1", title: "Draft outline", state: "current" }],
      blockers: [],
      waits: [],
      waitingOn: { kind: "none", label: "", ref: null },
      updatedAt: NOW - 600_000,
    },
    direct: { messages: [], unread: false },
    prs: [],
    tasks: [{ id: "st-arch", name: "Architecture", planner: null }],
    summary: {
      needsYou: { count: 0, id: null, title: null, question: null, since: null },
      blockers: [],
      waits: [],
      threads: { total: 0, working: 0, idle: 0, errors: 0 },
      leadWorking: false,
      flags: [],
      lastActivity: NOW - 600_000,
    },
    ...over,
  } as Projects[number];
}

function makeCard(id: string, over: Record<string, unknown> = {}) {
  return {
    id,
    rev: 1,
    project: "harbor-docs",
    asker: "lead:harbor-docs",
    origin: "lead:harbor-docs",
    title: `Card ${id}`,
    question: `Question for ${id}?`,
    context: "Scoping context details",
    options: [
      { id: "1", label: "Proceed", detail: "Continue with approach A", recommended: true },
      { id: "2", label: "Not yet", detail: "Keep exploring", recommended: false },
    ],
    allowText: true,
    askedAt: new Date(NOW - 300_000).toISOString(),
    escalated: false,
    merge: false,
    deferredUntil: null,
    deferred: false,
    returnedAt: null,
    blocks: [],
    prs: [],
    ...over,
  };
}

function makeDeliverable(id: string, over: Partial<Deliverables[number]> = {}): Deliverables[number] {
  return {
    id,
    project: "harbor-docs",
    lead: "lead:harbor-docs",
    leadMon: null,
    title: `Deliverable ${id}`,
    summary: "Scoping findings summary",
    state: "review",
    rev: 1,
    createdAt: NOW - 900_000,
    updatedAt: NOW - 120_000,
    revisions: [{ rev: 1, summary: "Scoping findings summary", at: new Date(NOW - 120_000).toISOString(), proof: [], blocks: [], points: [], prs: [] }],
    feedback: [],
    withdrawn: null,
    next: null,
    scope: true,
    ...over,
  };
}

function fixture() {
  const scopingProject = makeProject();
  const activeProject = makeProject({
    slug: "fjord-mobile",
    mode: "active",
    lead: { address: "lead:fjord-mobile", threadId: "thr_lead_fm", status: "active", mon: null },
    tasks: [],
  });
  const statusCard = makeCard("d-scope-status", { title: "Status ask", statusAsk: true, options: [{ id: "1", label: "Not for me", detail: "", recommended: false }] });
  const planCard = makeCard("d-scope-plan", { title: "Start 2 read-only investigations?", kind: "plan" });
  const doneCard = makeCard("d-scope-done", { title: "Scoping done?", question: "Scoping done? Ready to start building?", scopingDone: { summary: "Goal and plan settled", projectMd: "/projects/harbor-docs/PROJECT.md" } });
  const taskCard = makeCard("d-scope-task", { title: "Pick storage engine?", scopeTask: "st-arch" });
  const regularCard = makeCard("d-active-q", { project: "fjord-mobile", asker: "lead:fjord-mobile", origin: "lead:fjord-mobile", title: "Ship release?" });

  const scopeDeliverable = makeDeliverable("del-scope-1", { title: "Scoping architecture brief", scope: true });
  const regularDeliverable = makeDeliverable("del-active-1", { project: "fjord-mobile", lead: "lead:fjord-mobile", title: "Release checklist", scope: false });

  const scope = {
    projects: [
      {
        slug: "harbor-docs",
        mode: "scoping",
        lead: scopingProject.lead,
        tasks: [{ id: "st-arch", name: "Architecture", openedAt: NOW - 3600_000, planner: null }],
        cards: [statusCard, planCard, doneCard, taskCard],
      },
    ],
    badge: 4,
  } as unknown as Scope;

  const needs: NeedsYou = {
    cards: [regularCard] as NeedsYou["cards"],
    deferred: [],
    triaging: [],
    interactions: [],
    actions: [],
    presets: [{ id: "1h", label: "1 hour", until: new Date(NOW + 3600_000).toISOString() }],
    badge: 1,
  };

  const deliverables: Deliverables = [scopeDeliverable, regularDeliverable];
  const deliverableRows = deliverables.map((d) => ({
    ...d,
    latest: { rev: 1, summary: d.summary, at: new Date(d.updatedAt).toISOString(), proofs: 0, shot: null },
  })) as unknown as DeliverableRows;
  return { scopingProject, activeProject, statusCard, planCard, doneCard, taskCard, regularCard, scopeDeliverable, regularDeliverable, scope, needs, deliverables, deliverableRows };
}

test("scoping project, its cards and deliverables render on its project card and in the right sidebar, and nowhere else", () => {
  const f = fixture();
  const queue = ownerQueue(f.needs);
  const reviews = projectReviews(f.deliverables);
  const scoped = scopeCardItems(f.scope);
  const scopedDeliverables = scopeReviews(f.deliverables);

  assert.equal(scoped.all.length, 4);
  assert.equal(scoped.all[0]?.id, "d-scope-done", "Scoping done? card sorts first");
  assert.equal(scopedDeliverables.length, 1);
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0]?.id, "del-active-1");

  const html = renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(MoveProjects, {
        projects: [f.scopingProject, f.activeProject],
        queue,
        reviews,
        needs: f.needs,
        deliverables: f.deliverables,
        scope: f.scope,
        now: NOW,
        cos: "CoS",
        after() {},
        openProject() {},
        picked: null,
        onPick() {},
      }),
    ),
  );

  assert.match(html, /data-project-item="harbor-docs"/, "scoping project renders as a normal project card");
  assert.match(html, /data-project-scoping="harbor-docs"[^>]*>(?:<span[^>]*><\/span>)?(?:<span>)?Scoping</, "scoping project shows the Scoping badge");
  assert.doesNotMatch(html, /Open Scope/, "no Open Scope link anywhere");

  const needsStart = html.indexOf('data-rail-needs=""');
  const motionStart = html.indexOf('data-rail-motion=""');
  const todayStart = html.indexOf('data-rail-today=""');
  assert.ok(needsStart > 0 && motionStart > needsStart && todayStart > motionStart);

  const railNeeds = html.slice(needsStart, motionStart);
  const railMotion = html.slice(motionStart, todayStart);

  for (const id of ["d-scope-status", "d-scope-plan", "d-scope-done", "d-scope-task", "del-scope-1"]) {
    assert.ok(!railNeeds.includes(id), `${id} never renders in Needs a word`);
    assert.ok(!railMotion.includes(id), `${id} never renders in Also in motion`);
  }
  assert.ok(!railMotion.includes('data-motion-item="harbor-docs"'), "scoping project never duplicates into Also in motion");
  assert.ok(railNeeds.includes("d-active-q"), "regular ask stays in Needs a word");

  const cardSection = html.slice(html.indexOf('data-project-item="harbor-docs"'), html.indexOf('data-project-item="fjord-mobile"'));
  assert.match(cardSection, /data-project-needs-pill="harbor-docs"[\s\S]*?5 need you/, "collapsed card counts all 4 scoping cards + 1 scoping deliverable");
  assert.match(cardSection, /Scoping done\?/, "collapsed card callout surfaces Scoping done?");
  assert.match(cardSection, /Proof ready/, "collapsed card footer surfaces scoping deliverable");

  const expandHtml = renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(ProjectExpandBody, {
        project: f.scopingProject,
        items: [...scoped.all, ...scopedDeliverables],
        deliverables: f.deliverables,
        scopeTaskNames: scoped.taskNames,
        now: NOW,
        cos: "CoS",
        inlineAsks: true,
        needsFirst: true,
        after() {},
      }),
    ),
  );
  for (const id of ["d-scope-status", "d-scope-plan", "d-scope-done", "d-scope-task", "del-scope-1"]) {
    assert.ok(expandHtml.includes(`data-ask-item="${id}"`), `${id} renders inside the project card's Needs you bar`);
  }
  assert.match(expandHtml, /Scoping done\?/);
  assert.match(expandHtml, /Status ask/);
  assert.match(expandHtml, /Plan/);
  assert.match(expandHtml, /Architecture/);
  assert.match(expandHtml, /Scoping architecture brief/);
  assert.match(expandHtml, /data-expand-section="deliverable"/, "project card includes Deliverables bar for scoping deliverables");

  for (const id of ["d-scope-status", "d-scope-plan", "d-scope-done", "d-scope-task"]) {
    const sheetHtml = renderToStaticMarkup(
      h(DockedSheet, {
        sheet: { kind: "item", id },
        projects: [f.scopingProject, f.activeProject],
        itemsByAge: [...queue, ...reviews],
        scopeItems: scoped.all,
        scopeCardIds: scoped.cardIds,
        scopeTaskNames: scoped.taskNames,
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
    assert.match(sheetHtml, new RegExp(`data-ask-sheet="${id}"`), `${id} opens in the right sidebar`);
    assert.match(sheetHtml, /Scoping/, `${id} sheet header notes Scoping`);
    assert.match(sheetHtml, /data-option="1"/, `${id} renders the existing answer UI`);
    assert.doesNotMatch(sheetHtml, /data-defer=""/, `${id} hides Defer for scoping cards`);
  }

  const delivSheetHtml = renderToStaticMarkup(
    h(DockedSheet, {
      sheet: { kind: "item", id: "del-scope-1" },
      projects: [f.scopingProject, f.activeProject],
      itemsByAge: [...queue, ...reviews],
      scopeItems: [...scoped.all, ...scopedDeliverables],
      scopeCardIds: scoped.cardIds,
      scopeTaskNames: scoped.taskNames,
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
  assert.match(delivSheetHtml, /data-ask-sheet="del-scope-1"/, "scoping deliverable opens in the right sidebar");
  assert.match(delivSheetHtml, /Scoping architecture brief/);
  assert.match(delivSheetHtml, /data-approve="del-scope-1"/, "scoping deliverable uses existing review UI");

  sdkApp.stubQueryResults.deliverableIndex = [];
  sdkApp.stubQueryResults.outputs = [];
  sdkApp.stubQueryResults.projectOrder = [];
  sdkApp.stubQueryResults.deliverableFolders = { folders: {} };

  const deliveredHtml = renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(
        DeliverableIndexProvider,
        null,
        h(DeliverablesView, {
          q: { data: f.deliverableRows, error: null, refetch: async () => {} },
          onItem() {},
          refetchAll() {},
        }),
      ),
    ),
  );
  assert.ok(!deliveredHtml.includes("del-scope-1"), "scoping deliverable never renders on Delivered tab");
  assert.ok(!deliveredHtml.includes("Scoping architecture brief"));
  assert.doesNotMatch(deliveredHtml, /Open Scope/);
  assert.ok(deliveredHtml.includes("del-active-1"), "active deliverable renders on Delivered tab");

  const twoPaneDelivered = renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(
        DeliverableIndexProvider,
        null,
        h(TwoPaneDelivered, {
          width: 900,
          q: { data: f.deliverableRows, error: null, refetch: async () => {} },
          refetchAll() {},
          onSelectItem() {},
          onClearItem() {},
        }),
      ),
    ),
  );
  assert.ok(!twoPaneDelivered.includes("del-scope-1"), "scoping deliverable never renders in TwoPaneDelivered");
  assert.doesNotMatch(twoPaneDelivered, /Open Scope/);

  const twoPaneProjects = renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(TwoPaneProjects, {
        width: 900,
        target: "d-scope-plan",
        detail: null,
        q: { data: [f.scopingProject, f.activeProject], error: null, refetch: async () => {} },
        scope: { data: f.scope, error: null, refetch: async () => {} },
        queue,
        reviews,
        needs: f.needs,
        deliverables: f.deliverables,
        lanesFrom: undefined,
        refs: null,
        refetchAll() {},
        openCard() {},
        onSelectAsk() {},
        onSelectProject() {},
        onClearSelection() {},
      }),
    ),
  );
  const twoPaneDetail = twoPaneProjects.slice(twoPaneProjects.indexOf("data-detail-pane"));
  assert.ok(twoPaneDetail.includes("Start 2 read-only investigations?"), "scoping card opens in TwoPaneProjects detail pane");
  assert.doesNotMatch(twoPaneDetail, /data-defer=""/, "TwoPaneProjects hides Defer for scoping cards");

  const views = [{ id: "home", subPath: "" }, { id: "projects", subPath: "projects" }];
  for (const legacy of ["scope", "scope/harbor-docs", "projects/~board", "projects/~left"]) {
    assert.deepEqual(fromPath(legacy, views), { view: "projects", path: [], params: {} }, `${legacy} routes to Projects`);
  }
});

test("scoping routing is unchanged: asks go straight to the owner, skip CoS triage with read-only copies, and scoping_done flips mode", () => {
  const db = new DatabaseSync(":memory:");
  const engine = new Engine(
    db as never,
    { now: () => NOW, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} },
    { owner: "Owner", batchInbox: false },
  );
  const cos = engine.register("T-cos", "cos", null);
  const lead = engine.register("T-lead", "lead", "harbor-docs");
  engine.setMode("harbor-docs", "scoping", "person");
  assert.equal(engine.project("harbor-docs")?.mode, "scoping");

  const ask = engine.ask(lead, {
    title: "Pick storage engine?",
    question: "Should we use SQLite or Postgres?",
    options: [{ label: "SQLite" }, { label: "Postgres" }],
    kind: "plan",
  });
  const done = engine.ask(lead, {
    title: "Scoping done?",
    question: "Ready to start building?",
    options: [{ label: "Yes" }, { label: "Not yet" }],
    scopingDone: { summary: "Goal, constraints and first plan settled.", projectMd: "/projects/harbor-docs/PROJECT.md" },
  });
  const delivered = engine.deliver(
    lead,
    {
      title: "Scoping architecture brief",
      summary: "Findings ready for review",
      proof: [{ kind: "link", url: "https://example.test/brief", caption: "Brief" }],
    },
    { roots: [] },
  );

  const scopeView = engine.scopeView();
  const entry = scopeView.find((p) => p.slug === "harbor-docs");
  assert.ok(entry, "project appears in scopeView");
  assert.deepEqual(entry.cards.map((c) => c.id).sort(), [ask.id, done.id].sort(), "scoping cards reach the owner directly");
  assert.equal(entry.deliverables.length, 1);
  assert.equal(entry.deliverables[0]?.id, delivered.id);
  assert.equal(onDeliverablesTab({ ...entry.deliverables[0]!, scope: true } as unknown as Deliverables[number]), false);

  const needs = engine.needsYou();
  assert.equal(needs.cards.some((c) => c.id === ask.id || c.id === done.id), false, "scoping cards stay out of Needs you");
  assert.equal(needs.triaging.some((c) => c.id === ask.id || c.id === done.id), false, "scoping cards stay out of CoS triage");

  assert.throws(
    () => engine.triageAskPerson(cos, ask.id, { question: "Rewritten?", options: [], allowText: true }),
    /isn't waiting for triage/i,
    "CoS cannot triage a scoping card",
  );
  const cosItems = db.prepare(`SELECT kind, needs_ack, ref FROM items WHERE recipient = 'cos' AND ref = ?`).all(ask.id) as { kind: string; needs_ack: number; ref: string }[];
  assert.ok(cosItems.some((i) => i.kind === "copy" && i.needs_ack === 0), "CoS receives a read-only copy");
  assert.equal(cosItems.some((i) => i.kind === "triage" || i.needs_ack === 1), false, "CoS receives no actionable triage ask");

  engine.personAnswer(done.id, engine.decision(done.id)!.rev, "1", null, "desktop");
  assert.equal(engine.project("harbor-docs")?.mode, "active", "answering Scoping done? with Yes flips project mode to active");
});

test("stored legacy showBoard config is tolerated and server declares no showBoard setting", () => {
  assert.doesNotThrow(() => configSchema.parse({ showBoard: true, ownerName: "Owner", cosTitle: "CoS" }));
  assert.doesNotThrow(() => configSchema.parse({ showBoard: false, ownerName: "Owner", cosTitle: "CoS" }));
  const parsed = configSchema.parse({ showBoard: true, ownerName: "Owner", cosTitle: "CoS" }) as Record<string, unknown>;
  assert.equal("showBoard" in parsed, false, "legacy showBoard key is stripped cleanly");
  const serverSrc = readFileSync(new URL("../server.ts", import.meta.url), "utf8");
  assert.doesNotMatch(serverSrc, /\bshowBoard\b/, "server.ts no longer references showBoard");
});
