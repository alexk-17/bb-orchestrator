// Layout gate for answer cards: each surface that draws a card's options is rendered to static markup with the
// plugin's built CSS (dist/app.css) inside bb's own page CSS and fonts, and laid out in headless chromium at 350, 390
// (coarse) and 1440; the docked sheet is about 350 wide at any of them. It fails when a card's text column is narrower
// than MIN_TEXT, an element sits outside its card, an element is wider than its parent's box (beyond its own negative
// margin), or an element's content is wider than the element. Let off: what truncates on purpose (overflow hidden with
// an ellipsis or a title) or scrolls on purpose, and absolutely placed or visually hidden elements.
// Run: npm run check:layout
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { createElement as h, useRef, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser } from "playwright-core";
import { cleanTsx, importTsx, stubModule, stubSdkApp } from "./test/tsx-render.ts";
import * as sdkApp from "./test/sdk-app-stub.ts";
import { ownerQueue } from "./app/owner-queue.ts";
import { PROJECTS_RAIL_DEFAULT, PROJECTS_RAIL_MIN, wideRailWidth } from "./app/projects-model.ts";
import { buildNeedsYou25Fixture } from "./test/fixtures/needs-you-25.ts";

const ROOT = import.meta.dirname;
const MIN_TEXT = 160;
const NOW = Date.parse("2026-12-09T12:00:00.000Z");

const PROJECT = "made-up-project-with-a-rather-long-name-x";
const TITLE = "Made-up question: which of the four made-up roles should each made-up person get?";
const LABEL = "Made-up option: you as admin and operator; the four others as operators for now.";
const UNBROKEN = "made-up-option-label-without-any-spaces-so-it-cannot-wrap-at-a-word-boundary-xxx";
const WIDE16 = "W".repeat(16);

const card = (id: string, options: string[], over: Record<string, unknown> = {}) => ({
  id, rev: 1, project: PROJECT, asker: `lead:${PROJECT}`, origin: `lead:${PROJECT}`, title: TITLE, question: `${TITLE} ${LABEL}`, context: "",
  options: options.map((label, i) => ({ id: `o${i}`, label, detail: "", recommended: i === 0 })),
  allowText: true, askedAt: new Date(NOW - 3600_000).toISOString(), escalated: false, merge: false,
  deferredUntil: null, deferred: false, returnedAt: null, blocks: [], prs: [], ...over,
});
const LONG = card("d-long", [LABEL, UNBROKEN, "Wait"]);
const WIDE = card("d-wide", [WIDE16, "Wait"], { title: "Made-up short ask?" });
const PR_URL = "https://github.com/example-org/made-up-repo/pull/12345";
const MERGE = card("d-merge", ["Merge it now", "Wait"], {
  merge: true, context: "Made-up context the owner opens with More.", blocks: [{ kind: "pr", url: PR_URL }],
  prs: [{ number: 12345, url: PR_URL, state: "open", checks: "passing", review: "approved", attention: "ready_to_merge" }],
});
const PROMPT = {
  id: "ix-long", threadId: "thr-made-up", address: `thread:${PROJECT}:12`, title: TITLE, kind: "user_question", since: new Date(NOW - 600_000).toISOString(),
  questions: [{ id: "q1", prompt: TITLE, shortLabel: null, allowFreeText: true, multiSelect: false, required: true,
    options: [{ label: LABEL, value: "a", description: null }, { label: UNBROKEN, value: "b", description: null }] }],
};
const needs = { cards: [LONG, WIDE, MERGE], deferred: [], triaging: [], interactions: [PROMPT], actions: [], presets: [], badge: 4 };
const queue = ownerQueue(needs as never);

const TOUCH_VIEWPORTS = [
  { width: 466, height: 678, inset: 0 }, { width: 678, height: 466, inset: 59 },
  { width: 626, height: 890, inset: 0 }, { width: 890, height: 626, inset: 59 },
  { width: 358, height: 626, inset: 0 }, { width: 358, height: 330, inset: 0 },
  { width: 438, height: 626, inset: 0 }, { width: 385, height: 571, inset: 0 },
  { width: 466, height: 380, inset: 0 }, { width: 438, height: 330, inset: 0 },
] as const;
type Width = number;
type Viewport = { width: number; height: number; inset: number };
type Surface = { name: string; at: Width[]; phone?: boolean; card: string; text: string; skipText?: boolean; panel?: { selector: string; width: number }; render: (w: number) => Promise<ReactElement> };

async function surfaces(): Promise<Surface[]> {
  const { useArming, CardView, cardActions } = await importTsx<typeof import("./app/needs-you.tsx")>("app/needs-you.tsx");
  const rail = await importTsx<typeof import("./app/projects-rail.tsx")>("app/projects-rail.tsx");
  const { desktopCss, RAIL_WIDTH_VAR } = await importTsx<typeof import("./app/desktop-projects.tsx")>("app/desktop-projects.tsx");
  const { answerCss } = await importTsx<typeof import("./app/answer-ui.tsx")>("app/answer-ui.tsx");
  const { AlertsView } = await importTsx<typeof import("./app/alerts.tsx")>("app/alerts.tsx");
  const { PhoneStep } = await importTsx<typeof import("./app/phone-steps.tsx")>("app/phone-steps.tsx");
  const { MoveProjects } = await importTsx<typeof import("./app/move-projects.tsx")>("app/move-projects.tsx");
  const { ProjectExpandBody } = await importTsx<typeof import("./app/project-expand.tsx")>("app/project-expand.tsx");
  const { ThreadFlow } = await importTsx<typeof import("./app/thread-flow.tsx")>("app/thread-flow.tsx");
  const { buildLanes } = await import("./app/lanes.ts");
  const { SettingsView } = await importTsx<typeof import("./app/settings.tsx")>("app/settings.tsx");
  const { DeliverableCard } = await importTsx<typeof import("./app/deliverables.tsx")>("app/deliverables.tsx");
  const { Composer, directCss } = await importTsx<typeof import("./app/direct-line.tsx")>("app/direct-line.tsx");
  const emptyQuery = { data: undefined, error: null, refetch: async () => {} };

  const pane = (inner: ReactElement) => h("div", { style: { padding: "0 var(--orch-pane-pad, 1rem)" } }, inner);
  const wideShell = (w: number, inner: ReactElement, panelWidth?: number) =>
    w >= 1000
      ? h("div", { "data-desktop-projects": "", "data-wide": "", style: { height: "100dvh", ...(panelWidth ? { [RAIL_WIDTH_VAR]: `${panelWidth}px` } : {}) } },
          h("style", null, desktopCss + rail.railCss + answerCss),
          h("div", { className: "p-col-main" }),
          h("aside", { className: "p-col-rail" }, h("div", { className: "orch-pane__scroll p-scroll" }, h("div", { className: "p-rail-pad" }, inner))))
      : h("div", { "data-desktop-projects": "", style: { height: "100dvh" } },
          h("style", null, desktopCss + rail.railCss + answerCss),
          h("div", { className: "orch-pane__scroll p-scroll" }, h("div", { className: "p-stack-needs" }, h("div", { className: "p-rail-pad" }, inner))));

  const fx25 = buildNeedsYou25Fixture();
  const items25 = [...fx25.queue, ...fx25.reviews];
  const leads25 = new Map(fx25.roster.filter((a) => a.project).map((a) => [a.project!, a.persona?.name ?? a.address]));

  function Rail({ w, panelWidth }: { w: number; panelWidth?: number }) {
    const root = useRef<HTMLDivElement>(null);
    const arming = useArming(root);
    const railExpand = w >= 1000 ? { widened: panelWidth !== undefined && panelWidth >= wideRailWidth(w), onToggle() {} } : undefined;
    return h("div", { ref: root }, wideShell(w, h(rail.NeedsWordSection, { items: queue, needs: needs as never, arming, now: NOW, busy: false, after() {}, collapsible: w < 1000, railExpand, initialLimit: 5, onInspect() {}, onOpenExtra() {} }), panelWidth));
  }

  function Rail25({ w, panelWidth }: { w: number; panelWidth?: number }) {
    const root = useRef<HTMLDivElement>(null);
    const arming = useArming(root);
    const railExpand = w >= 1000 ? { widened: panelWidth !== undefined && panelWidth >= wideRailWidth(w), onToggle() {} } : undefined;
    return h(
      "div",
      { ref: root },
      wideShell(
        w,
        h(rail.NeedsWordSection, {
          items: items25,
          needs: fx25.needs,
          leadByProject: leads25,
          arming,
          now: fx25.now,
          busy: false,
          after() {},
          collapsible: w < 1000,
          railExpand,
          initialOpenGroups: ["solstice-billing-ledger", "northwind-checkout-orchestration-platform"],
          onInspect() {},
          onOpenExtra() {},
        }),
        panelWidth,
      ),
    );
  }

  const nwProject = fx25.projects[0]!;
  const nwItems = items25.filter((i) => i.project === nwProject.slug);
  function Inline25({ w }: { w: number }) {
    return h(
      "div",
      { "data-desktop-projects": "", style: { maxWidth: w >= 1000 ? 800 : w, padding: 12 } },
      h("style", null, desktopCss + rail.railCss + answerCss),
      h(ProjectExpandBody, {
        project: nwProject,
        items: nwItems,
        roster: fx25.roster,
        needs: fx25.needs,
        deliverables: fx25.deliverables,
        boardData: fx25.boardData,
        now: fx25.now,
        cos: "CoS",
        inlineAsks: true,
        needsFirst: true,
        after() {},
        onInspectItem() {},
      }),
    );
  }

  function Sheet({ w, id, panelWidth }: { w: number; id: string; panelWidth?: number }) {
    const sheet = h(rail.DockedSheet, {
      sheet: { kind: "item", id }, projects: [], itemsByAge: queue, needs: needs as never, now: NOW, cos: "CoS", busy: false,
      after() {}, avatar: () => null, onOpenProject() {}, onTalk() {}, onClose() {},
    });
    return w >= 1000
      ? h("div", { "data-desktop-projects": "", "data-wide": "", style: { height: "100dvh", ...(panelWidth ? { [RAIL_WIDTH_VAR]: `${panelWidth}px` } : {}) } }, h("style", null, desktopCss + rail.railCss + answerCss), sheet)
      : h("div", { "data-desktop-projects": "", style: { height: "100dvh" } }, h("style", null, desktopCss + rail.railCss + answerCss), sheet);
  }

  function Needs({ w }: { w: number }) {
    const root = useRef<HTMLDivElement>(null);
    const arming = useArming(root);
    const act = cardActions(arming, () => {});
    return h("div", { ref: root, style: { maxWidth: w >= 1000 ? "48rem" : undefined, padding: 16 } },
      h("style", null, answerCss),
      h(CardView, { card: LONG as never, list: "cards", presets: [], isArmed: false, act, mon: null }));
  }

  const alertPost = {
    key: "board:b-1", kind: "dead", author: "cos", project: PROJECT, line: "cos", lineLive: true, held: false, to: null, title: `${TITLE} ${UNBROKEN}`, text: `${LABEL} ${UNBROKEN}`,
    at: NOW - 60_000, activity: NOW - 60_000, scope: false, needsOwner: false, isNew: true, outcome: null,
    card: null, deliverable: null, status: null, url: null, prompt: null,
    replies: 0, thread: [], earlier: 0, self: null,
  };
  const alertsData = { posts: [alertPost], cursor: null, seen: NOW - 120_000, newCount: 1, counts: { needsYou: 1, delivered: 0, alerts: 1 }, leftOutSince: 0, now: NOW, last: null, turnsAt: null };
  const project = { slug: PROJECT, priority: "normal", heldAt: null, archivedAt: null, mode: "active", lead: null, summary: null };
  const busyProject = {
    slug: PROJECT, priority: "high", heldAt: null, archivedAt: null, mode: "active", monType: "fire",
    lead: { address: `lead:${PROJECT}`, threadId: "thr-lead", status: "idle", mon: null, persona: null },
    threads: 10, openPlans: 0,
    status: {
      goal: `${TITLE} ${UNBROKEN}`,
      steps: [
        { id: "s1", title: "Done step", state: "done" },
        { id: "s2", title: `${LABEL} ${UNBROKEN}`, state: "current" },
        { id: "s3", title: "Next step", state: "next" },
      ],
      waitingOn: { kind: "none", ref: null, label: null },
      blockers: [`Blocked on ${UNBROKEN}`],
      update: { workingOn: [LABEL], at: TITLE, needs: "", updateAt: NOW - 600_000 },
      updatedAt: NOW - 600_000,
      by: `lead:${PROJECT}`,
    },
    summary: {
      motion: "waiting",
      threads: { working: 3, total: 10 },
      leadWorking: false,
      needsYou: { count: 1, id: LONG.id, title: LONG.title, question: LONG.question, since: NOW - 3600_000 },
      blockers: [`Blocked on ${UNBROKEN}`],
      statusOutOfDate: false,
      done: null,
      last: null,
      leadIdleSince: NOW - 600_000,
      waits: [
        { source: "lead", kind: "lead", ref: "i-1", who: "merge-manager", label: LABEL, since: NOW - 1800_000, unchanged: false, note: null },
        { source: "live", kind: "reply", ref: "i-2", who: `lead:${PROJECT}`, label: UNBROKEN, since: NOW - 7200_000, unchanged: false, note: null },
      ],
      staleWaits: [
        { id: "i-old-1", who: `lead:${UNBROKEN}`, label: LABEL, since: NOW - 48 * 3600_000, expired: false },
        { id: "i-exp-1", who: `lead:${PROJECT}`, label: LABEL, since: NOW - 300 * 3600_000, expired: true },
      ],
    },
    prs: [
      { number: 12345, url: PR_URL, state: "open", checks: "passing", review: "review_required", attention: "review_requested" },
      { number: 12346, url: "https://github.com/example-org/made-up-repo/pull/12346", state: "open", checks: "failing", review: "changes_requested", attention: "checks_failed" },
    ],
    handedOff: [
      { pr: "https://github.com/example-org/made-up-repo/pull/12347", owner: UNBROKEN, note: LABEL, thread: `thread:${PROJECT}:9`, at: NOW - 3600_000 },
    ],
  };
  const busyRoster = [
    {
      threadId: "thr-lead", address: `lead:${PROJECT}`, role: "lead", project: PROJECT, monType: "fire", priority: "high", held: false,
      status: "idle", engineStatus: "idle", idleAt: NOW - 600_000, title: `Lead · ${PROJECT}`, lastReport: null, provider: "claude-code",
      mon: null, form: null, level: 1, xp: 0, xpThis: 0, xpNext: 100, model: "claude", usedTokens: null, contextWindow: null,
      branch: "main", pr: null, unread: false, flags: [],
    },
    ...Array.from({ length: 10 }, (_, i) => ({
      threadId: `thr-${i + 1}`, address: `thread:${PROJECT}:${i + 1}`, role: "thread", project: PROJECT, monType: "fire", priority: "high", held: false,
      status: i === 0 ? "error" : i < 4 ? "active" : "idle", engineStatus: i === 0 ? "error" : i < 4 ? "active" : "idle",
      idleAt: i >= 4 ? NOW - 600_000 : null, title: `${TITLE} ${UNBROKEN}`, lastReport: null, provider: "codex",
      mon: null, form: null, level: 1, xp: 0, xpThis: 0, xpNext: 100, model: "codex", usedTokens: null, contextWindow: null,
      branch: `feat/${UNBROKEN}`,
      pr: i === 1 ? { url: PR_URL, number: 12345, state: "open", attention: "review_requested", checks: "passing", review: "review_required" }
        : i === 0 ? { url: "https://github.com/example-org/made-up-repo/pull/12346", number: 12346, state: "open", attention: "checks_failed", checks: "failing", review: "changes_requested" }
        : null,
      unread: false, flags: [],
    })),
  ];
  const busyLanes = buildLanes(busyRoster as never, needs as never);
  const busyDeliverable = {
    id: "v-layout-1", project: PROJECT, lead: `lead:${PROJECT}`, title: `${TITLE} ${UNBROKEN}`, summary: `${LABEL} ${UNBROKEN}`,
    state: "review", rev: 2, createdAt: NOW - 7200_000, updatedAt: NOW - 1800_000, scope: null, board: null, next: null, feedback: [],
    revisions: [
      { rev: 1, summary: LABEL, at: new Date(NOW - 7200_000).toISOString(), points: [], proof: [], blocks: [], prs: [] },
      { rev: 2, summary: `${LABEL} ${UNBROKEN}`, at: new Date(NOW - 1800_000).toISOString(), points: [], proof: [{ id: "proof-made-up", kind: "link", caption: "Made-up document", path: null, url: PR_URL, hostId: null, pr: null }], blocks: [], prs: [] },
    ],
  };

  const panelWidths = [PROJECTS_RAIL_MIN, PROJECTS_RAIL_DEFAULT, wideRailWidth(1440)] as const;

  const denseFlowModel = {
    lead: {
      address: `lead:${PROJECT}`,
      threadId: "thr-lead",
      name: "Nora",
      state: "running" as const,
      model: "Claude",
      outputs: [],
    },
    threads: [
      {
        address: `thread:${PROJECT}:139`,
        num: "#139",
        threadId: "thr-139",
        title: "Frontend · Take over the synthetic queued-send stack with a long title",
        tooltip: null,
        state: "blocked" as const,
        stage: "building" as const,
        backTo: true,
        waitLabel: "changes asked",
        model: "Claude",
        outputs: [
          {
            id: `pr:${PR_URL}`,
            kind: "pr-open" as const,
            label: "#11705",
            sub: "changes asked",
            tone: "bad" as const,
            waiting: true,
            url: PR_URL,
          },
        ],
        threadDeps: [{ toAddress: `thread:${PROJECT}:144`, toNum: "#144", label: "waiting", blocked: true }],
      },
    ],
    resolvedCount: 0,
    resolvedRecent: [],
  };

  const profilesFixture = {
    data: {
      profiles: [
        { name: "tier-primary", provider: "vendor-a", model: "model-alpha", reasoning: "high", permissionMode: "accept-edits" as const, cachePolicy: null, readOnly: false, createdAt: NOW - 86_400_000, updatedAt: NOW - 3_600_000, updatedBy: "person" },
        { name: "tier-backup", provider: "vendor-b", model: "model-beta", reasoning: "medium", permissionMode: "accept-edits" as const, cachePolicy: null, readOnly: false, createdAt: NOW - 86_400_000, updatedAt: NOW - 1_800_000, updatedBy: "person" },
        { name: "tier-reserve", provider: "vendor-c", model: "model-gamma", reasoning: "low", permissionMode: null, cachePolicy: null, readOnly: true, createdAt: NOW - 86_400_000, updatedAt: NOW - 900_000, updatedBy: "person" },
        { name: "tier-extra", provider: "vendor-d", model: "model-delta", reasoning: null, permissionMode: null, cachePolicy: null, readOnly: false, createdAt: NOW - 86_400_000, updatedAt: NOW - 600_000, updatedBy: "person" },
      ],
      mappings: [
        { job: "code-review", profile: "tier-primary", fallbacks: ["tier-backup", "tier-reserve"], updatedAt: NOW - 600_000, updatedBy: "person" },
        { job: "quick-check", profile: "tier-backup", fallbacks: [], updatedAt: NOW - 300_000, updatedBy: "cos" },
      ],
      history: [
        { seq: 1, kind: "mapping" as const, action: "set" as const, name: "code-review", prev: null, next: { job: "code-review", profile: "tier-primary", fallbacks: ["tier-backup", "tier-reserve"] }, by: "person", at: NOW - 600_000 },
      ],
    },
    error: null,
    refetch: async () => {},
  };

  return [
    { name: "settings", at: [390], phone: true, card: "[data-settings-page]", text: "[data-addon-row] > div:first-child", render: async () => pane(h(SettingsView, { section: "add-ons", onSection() {}, board: emptyQuery, wakeRules: emptyQuery, profiles: emptyQuery, profileCatalog: emptyQuery, inUse: new Set<string>(), reviewQueueDryRun: true, onOpenRoute() {}, refetchAll() {} })) },
    { name: "settings profiles", at: [1440, 390, 360], phone: true, card: "[data-profiles-page]", text: "[data-job-primary]", render: async () => pane(h(SettingsView, { section: "profiles", onSection() {}, board: emptyQuery, wakeRules: emptyQuery, profiles: profilesFixture, profileCatalog: emptyQuery, inUse: new Set<string>(), reviewQueueDryRun: true, onOpenRoute() {}, refetchAll() {} })) },
    { name: "delivered past", at: [390], phone: true, card: "[data-shown]", text: "h3", render: async () => pane(h(DeliverableCard, { d: { ...busyDeliverable, state: "approved" } as never, refetchAll() {}, outputs: [], outputsAfter() {} })) },
    { name: "delivered", at: [390], phone: true, card: "[data-deliverable]", text: "h3", render: async () => pane(h(DeliverableCard, { d: busyDeliverable as never, refetchAll() {}, outputs: [], outputsAfter() {} })) },
    { name: "chat composer", at: [390], phone: true, card: "[data-chat-fixture]", text: "", skipText: true, render: async () => pane(h("div", { "data-chat-fixture": "", className: "orch-cc" }, h("style", null, directCss), h("p", null, "Made-up lead: the sample is ready for your review."), h(Composer, { project: busyProject as never, now: NOW, cos: "Made-up coordinator", busy: false, refetchAll() {}, onFocus() {} }))) },
    ...panelWidths.map((pw): Surface => ({
      name: `projects rail (panel ${pw})`, at: [1440], card: "[data-ask-item], [data-needs-group-trigger]", text: ".p-rail-ask-body",
      panel: { selector: ".p-col-rail", width: pw },
      render: async (w) => h(Rail, { w, panelWidth: pw }),
    })),
    { name: "projects rail", at: [350, 390], card: "[data-ask-item], [data-needs-group-trigger]", text: ".p-rail-ask-body", render: async (w) => h(Rail, { w }) },
    ...panelWidths.map((pw): Surface => ({
      name: `projects rail 25-card (panel ${pw})`, at: [1440], card: "[data-ask-item], [data-needs-group-trigger]", text: ".p-rail-ask-body",
      panel: { selector: ".p-col-rail", width: pw },
      render: async (w) => h(Rail25, { w, panelWidth: pw }),
    })),
    { name: "projects rail 25-card", at: [350, 390], card: "[data-ask-item], [data-needs-group-trigger]", text: ".p-rail-ask-body", render: async (w) => h(Rail25, { w }) },
    { name: "projects inline card 25-card", at: [1440, 350, 390], card: "[data-ask-item]", text: ".p-rail-ask-body", render: async (w) => h(Inline25, { w }) },
    ...panelWidths.map((pw): Surface => ({
      name: `docked sheet (panel ${pw})`, at: [1440], card: "[data-ask-sheet] [data-card]", text: "h4",
      panel: { selector: ".p-sheet", width: pw },
      render: async (w) => h(Sheet, { w, id: LONG.id, panelWidth: pw }),
    })),
    { name: "docked sheet", at: [350, 390], card: "[data-ask-sheet] [data-card]", text: "h4", render: async (w) => h(Sheet, { w, id: LONG.id }) },
    ...panelWidths.map((pw): Surface => ({
      name: `docked sheet, merge with a PR (panel ${pw})`, at: [1440], card: "[data-ask-sheet] [data-card]", text: "h4",
      panel: { selector: ".p-sheet", width: pw },
      render: async (w) => h(Sheet, { w, id: MERGE.id, panelWidth: pw }),
    })),
    { name: "docked sheet, merge with a PR", at: [350, 390], card: "[data-ask-sheet] [data-card]", text: "h4", render: async (w) => h(Sheet, { w, id: MERGE.id }) },
    ...panelWidths.map((pw): Surface => ({
      name: `docked sheet, a prompt (panel ${pw})`, at: [1440], card: "[data-ask-sheet] [data-card]", text: "h4",
      panel: { selector: ".p-sheet", width: pw },
      render: async (w) => h(Sheet, { w, id: `${PROMPT.threadId}/${PROMPT.id}`, panelWidth: pw }),
    })),
    { name: "docked sheet, a prompt", at: [350, 390], card: "[data-ask-sheet] [data-card]", text: "h4", render: async (w) => h(Sheet, { w, id: `${PROMPT.threadId}/${PROMPT.id}` }) },
    { name: "needs you", at: [1440, 350, 390], phone: true, card: "[data-card]", text: "h4", render: async (w) => h(Needs, { w }) },
    {
      name: "alerts", at: [1440, 350, 390], phone: true, card: "[data-alert]", text: "[data-alert] > div:last-child",
      render: async (w) => h(AlertsView, {
        q: { data: alertsData as never, error: null, refetch: async () => {} }, item: null, onItem() {}, onItemOpen() {}, width: w,
        agents: [], refetch() {}, refetchAll() {}, onOpenProject() {},
      }),
    },
    { name: "phone ask", at: [390], phone: true, card: "[data-step]", text: "[data-step] h4, [data-step] h1, [data-step] h2", render: async () => pane(h(PhoneStep, { item: queue[0]!, presets: [], refetchAll() {}, onBack() {} })) },
    {
      name: "narrow mouse projects", at: [358], phone: false, card: "[data-ask-item], [data-project-item]", text: ".p-rail-ask-body, .p-title-wrap",
      render: async () => h(MoveProjects, { projects: [busyProject as never], roster: busyRoster as never, lanes: busyLanes, queue, reviews: [], needs: needs as never, deliverables: [busyDeliverable] as never, now: NOW, cos: "CoS", after() {}, openProject() {}, picked: null, onPick() {}, phone: false }),
    },
    {
      name: "phone projects", at: [390, 350], phone: true, card: "[data-ask-item], [data-project-item]", text: ".p-rail-ask-body, .p-title-wrap",
      render: async () => h(MoveProjects, { projects: [busyProject as never], roster: busyRoster as never, lanes: busyLanes, queue, reviews: [], needs: needs as never, deliverables: [busyDeliverable] as never, now: NOW, cos: "CoS", after() {}, openProject() {}, picked: null, onPick() {}, phone: true }),
    },
    {
      name: "thread flow dense badges",
      at: [1440, 390],
      phone: true,
      card: "[data-thread-flow]",
      text: ".tf-node-title",
      render: async (w) =>
        h(
          "div",
          { style: { width: w >= 1000 ? 640 : w, padding: 12 } },
          h(ThreadFlow, { model: denseFlowModel, phone: w < 500 }),
        ),
    },
    {
      name: "expanded project card",
      at: [1440, 864],
      card: "[data-project-expand], [data-expand-toggle]",
      text: "[data-stale-wait-toggle] > span:first-of-type, [data-expand-deliverable] > span:first-of-type, .tf-node-title",
      render: async () =>
        h(MoveProjects, {
          projects: [busyProject as never],
          roster: busyRoster as never,
          lanes: busyLanes,
          queue,
          reviews: [],
          needs: needs as never,
          deliverables: [busyDeliverable] as never,
          now: NOW,
          cos: "Ada",
          after() {},
          openProject() {},
          expandOnOpen: PROJECT,
          picked: null,
          onPick() {},
        }),
    },
    {
      name: "expanded project card (narrow)",
      at: [390, 350],
      card: "[data-project-expand]",
      text: "[data-stale-wait-toggle] > span:first-of-type, [data-expand-deliverable] > span:first-of-type, .tf-node-title",
      render: async () =>
        pane(
          h(ProjectExpandBody, {
            project: busyProject as never,
            items: queue,
            lanes: busyLanes.get(PROJECT),
            roster: busyRoster as never,
            needs: needs as never,
            deliverables: [busyDeliverable] as never,
            now: NOW,
            cos: "Ada",
            onTalk() {},
            onInspectItem() {},
            after() {},
          }),
        ),
    },
    {
      name: "phone expanded card",
      at: [390, 350],
      phone: true,
      card: "[data-project-expand]",
      text: "[data-stale-wait-toggle] > span:first-of-type, [data-expand-deliverable] > span:first-of-type, .tf-node-title",
      render: async () =>
        h(MoveProjects, {
          phone: true,
          projects: [busyProject as never],
          roster: busyRoster as never,
          lanes: busyLanes,
          queue,
          reviews: [],
          needs: needs as never,
          deliverables: [busyDeliverable] as never,
          now: NOW,
          cos: "Ada",
          after() {},
          openProject() {},
          expandOnOpen: PROJECT,
          picked: null,
          onPick() {},
        }),
    },
  ];
}

/** bb's own built page (its preflight, theme and Inter) from the bb CLI on PATH: cards must lay out as the owner sees them. */
function bbPage(): { dir: string; head: string } {
  for (const bin of (process.env.PATH ?? "").split(delimiter).map((d) => join(d, "bb"))) {
    if (!existsSync(bin)) continue;
    for (let d = dirname(realpathSync(bin)); d !== dirname(d); d = dirname(d)) {
      const index = join(d, "app", "dist", "index.html");
      if (!existsSync(index)) continue;
      const links = readFileSync(index, "utf8").match(/<link[^>]*rel="stylesheet"[^>]*>/g) ?? [];
      if (links.length) return { dir: join(d, "app", "dist"), head: links.join("") };
    }
  }
  throw new Error("no bb CLI with its app build on PATH: the check lays cards out with bb's own CSS and fonts");
}

const ORIGIN = "http://layout-check.test";

type Finding = { surface: string; at: number | string; problem: string };

async function lay(browser: Browser, s: Surface, at: Width, css: string, bb: { dir: string; head: string }, touchViewport?: Viewport): Promise<{ findings: Finding[]; cards: number; textMin: number | null; audit: unknown }> {
  (globalThis as { __renderPaneWidth?: number }).__renderPaneWidth = at - 2 * (touchViewport?.inset ?? 0);
  const touch = !!touchViewport || at === 390 || (at === 350 && !!s.phone);
  (globalThis as { __renderPhone?: boolean }).__renderPhone = touch && !!s.phone;
  const { Look } = await importTsx<typeof import("./app/ui.tsx")>("app/ui.tsx");
  const markup = renderToStaticMarkup(h("div", null, h(Look), await s.render(at - 2 * (touchViewport?.inset ?? 0))));
  const ctx = await browser.newContext({ viewport: { width: at, height: touchViewport?.height ?? (touch ? 844 : 900) }, deviceScaleFactor: touchViewport ? 3 : 1, hasTouch: touch, isMobile: touch, colorScheme: "dark" });
  const page = await ctx.newPage();
  const html = `<!doctype html><html class="bb-app-shell-root dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${bb.head}<style>${touchViewport ? css.replaceAll("env(safe-area-inset-left)", `${touchViewport.inset}px`).replaceAll("env(safe-area-inset-right)", `${touchViewport.inset}px`) : css}</style></head><body class="bb-app-shell" data-bb-plugin="orchestrator" data-orch=""${touch && s.phone ? ' data-phone=""' : ""}><main style="padding-inline:${touchViewport?.inset ?? 0}px">${markup}</main></body></html>`;
  await ctx.route(`${ORIGIN}/**`, (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/") return r.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    return path.startsWith("/assets/") && existsSync(join(bb.dir, path)) ? r.fulfill({ path: join(bb.dir, path) }) : r.abort();
  });
  await page.goto(`${ORIGIN}/`);
  await page.addStyleTag({ content: "*, *::before, *::after { animation-play-state: paused !important; animation-delay: 0s !important; transition: none !important; }" });
  await page.evaluate(() => document.fonts.ready);
  // Invisible touch hit boxes are deliberately wider than the control; measure visible ink without them.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>('button, [role=button], summary, a:has(> [data-pr])')) {
      const p = getComputedStyle(el, "::after");
      if ((p.content === '""' || p.content === "''") && parseFloat(p.width) >= 44 && parseFloat(p.height) >= 44) el.dataset.layoutHit = "";
    }
  });
  const hitStyle = await page.addStyleTag({ content: '[data-layout-hit]::after { content: none !important; }' });
  const out = await page.evaluate(({ cardSel, textSel, skipText, min, panel }) => {
    const found: string[] = [];
    if (panel) {
      const el = document.querySelector<HTMLElement>(panel.selector);
      const actual = el ? Math.round(el.getBoundingClientRect().width) : null;
      if (actual === null || Math.abs(actual - panel.width) > 1) {
        found.push(`panel ${panel.selector} is ${actual ?? "missing"}px, expected ${panel.width}px`);
      }
    }
    const cards = [...document.querySelectorAll<HTMLElement>(cardSel)];
    let textMin: number | null = null;
    for (const c of cards) {
      const id = c.getAttribute("data-ask-item") ?? c.getAttribute("data-card") ?? c.getAttribute("data-post") ?? c.className.toString().slice(0, 30);
      const clips = (e: Element) => {
        const st = getComputedStyle(e);
        const hidden = st.overflowX === "hidden" || st.overflowX === "clip";
        return (hidden && (st.textOverflow === "ellipsis" || e.hasAttribute("title"))) || st.overflowX === "auto" || st.overflowX === "scroll";
      };
      const name = (e: Element) => `<${e.tagName.toLowerCase()} class="${e.className.toString().slice(0, 40)}"> "${(e.textContent ?? "").trim().slice(0, 50)}"`;
      const before = found.length;
      for (const e of [c, ...c.querySelectorAll<HTMLElement>("*")]) {
        if (found.length - before >= 5) break;
        const st = getComputedStyle(e);
        if (e.closest(".sr-only") || st.display === "contents" || st.position === "absolute" || st.position === "fixed") continue;
        const b = e.getBoundingClientRect();
        if (b.width <= 1 || b.height <= 1) continue;
        let letOff = false;
        for (let p = e.parentElement; p && c.contains(p); p = p.parentElement) if (clips(p)) letOff = true;
        if (letOff) continue;
        let parent = e === c ? null : e.parentElement;
        while (parent && getComputedStyle(parent).display === "contents") parent = parent.parentElement;
        const card = c.getBoundingClientRect();
        const outCard = Math.round(Math.max(b.right - card.right, card.left - b.left));
        if (outCard > 1) found.push(`${id}: ${name(e)} is ${outCard}px outside the card`);
        else if (parent) {
          // A negative margin pulls an element past its parent on purpose (a ghost button's padding lined up with text); inside the card that's no overflow.
          const pb = parent.getBoundingClientRect();
          const bleedL = Math.max(0, -parseFloat(st.marginLeft)), bleedR = Math.max(0, -parseFloat(st.marginRight));
          const out = Math.round(Math.max(b.right - pb.right - bleedR, pb.left - b.left - bleedL));
          if (out > 1) found.push(`${id}: ${name(e)} is ${out}px outside its parent <${parent.tagName.toLowerCase()}>`);
        }
        if (!clips(e) && e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1) found.push(`${id}: ${name(e)} holds ${e.scrollWidth}px of content in ${e.clientWidth}px`);
      }
      for (const t of skipText ? [] : c.querySelectorAll<HTMLElement>(textSel)) {
        if (!t.getClientRects().length) continue;
        const tw = Math.round(t.getBoundingClientRect().width);
        textMin = textMin === null ? tw : Math.min(textMin, tw);
        if (tw < min) found.push(`${id}: text column ${tw}px, under ${min}px`);
      }
      for (const lbl of c.querySelectorAll<HTMLElement>("[data-thread-flow] .tf-node-title, [data-thread-flow] .tf-out-main > span")) {
        const lw = Math.round(lbl.getBoundingClientRect().width);
        if (lw <= 0) found.push(`${id}: flow label ${name(lbl)} collapsed to ${lw}px`);
      }
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) found.push(`page scrolls sideways: ${document.documentElement.scrollWidth}px in ${innerWidth}px`);
    return { found, cards: cards.length, textMin };
  }, { cardSel: s.card, textSel: s.text, skipText: s.skipText === true, min: MIN_TEXT, panel: s.panel ?? null });
  await hitStyle.evaluate((el) => (el as HTMLElement).remove());
  if (process.env.LAYOUT_SHOTS) await page.screenshot({ path: join(process.env.LAYOUT_SHOTS, `${s.name.replace(/\W+/g, "-")}-chromium-${at}x${touchViewport?.height ?? (touch ? 844 : 900)}.png`), fullPage: !touchViewport });
  const audit = await page.evaluate(({ inset }) => {
    const smallTargets: string[] = [];
    const unsafe: string[] = [];
    const tallDialogs: string[] = [];
    const inputs: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select, [role="menuitem"], [role="option"]')) {
      const b = el.getBoundingClientRect();
      if (!b.width || !b.height || el.getAttribute("aria-hidden") === "true") continue;
      const name = el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 60) || el.tagName;
      const after = getComputedStyle(el, "::after");
      const hit = after.content !== "none" && after.content !== "normal";
      const width = Math.max(b.width, hit ? parseFloat(after.width) || 0 : 0);
      const height = Math.max(b.height, hit ? parseFloat(after.height) || 0 : 0);
      if (width < 43.5 || height < 43.5) smallTargets.push(`${name}: ${Math.round(width)}x${Math.round(height)}`);
      if (b.left < inset - 1 || b.right > innerWidth - inset + 1) unsafe.push(name);
      if (el.matches('textarea,input:not([type="checkbox"],[type="radio"])') && parseFloat(getComputedStyle(el).fontSize) < 16) inputs.push(name);
    }
    for (const el of document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')) {
      const b = el.getBoundingClientRect();
      if (b.height > innerHeight || b.top < 0 || b.bottom > innerHeight) tallDialogs.push(el.textContent?.slice(0, 60) ?? "dialog");
    }
    return { smallTargets, unsafe, tallDialogs, inputs, sideways: document.documentElement.scrollWidth > innerWidth + 1 };
  }, { inset: touchViewport?.inset ?? 0 });
  await ctx.close();
  const label = `chromium ${at}x${touchViewport?.height ?? (touch ? 844 : 900)}`;
  const findings: Finding[] = out.found.map((problem) => ({ surface: s.name, at: label, problem }));
  if (touchViewport) {
    for (const [kind, issues] of Object.entries(audit)) {
      if (Array.isArray(issues)) for (const issue of issues) findings.push({ surface: s.name, at: label, problem: `${kind}: ${issue}` });
    }
  }
  if (out.cards === 0) findings.push({ surface: s.name, at: label, problem: `no card matched ${s.card}: the check measured nothing` });
  return { findings, cards: out.cards, textMin: out.textMin, audit };
}

async function main() {
  const built = join(ROOT, "dist", "app.css");
  if (!existsSync(built)) throw new Error("dist/app.css is missing: run `npm run build` first (npm run check:layout does)");
  const sources = ["app", "app.tsx"].map((p) => join(ROOT, p));
  const newest = Math.max(...sources.map((p) => statSync(p).mtimeMs));
  if (statSync(built).mtimeMs < newest) throw new Error("dist/app.css is older than the app sources: run `npm run build` first (npm run check:layout does)");
  const css = readFileSync(built, "utf8");
  const bb = bbPage();

  stubSdkApp("test/sdk-app-stub.ts");
  stubModule("app/phone.ts", "test/phone-stub.ts");
  stubModule("app/projects-model.ts", "test/layout-projects-model-stub.ts");
  Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

  if (process.env.LAYOUT_SHOTS) mkdirSync(process.env.LAYOUT_SHOTS, { recursive: true });
  const browser = await chromium.launch();
  const findings: Finding[] = [];
  try {
    for (const s of (await surfaces()).filter((s) => !process.env.LAYOUT_SURFACE || s.name === process.env.LAYOUT_SURFACE)) {
      const sizes: (Viewport | undefined)[] = s.phone ? [undefined, ...TOUCH_VIEWPORTS] : [undefined];
      for (const touchViewport of sizes) for (const at of touchViewport ? [touchViewport.width] : s.at) {
        const r = await lay(browser, s, at, css, bb, touchViewport);
        const height = touchViewport?.height ?? (at === 390 || (at === 350 && s.phone) ? 844 : 900);
        console.log(`${r.findings.length ? "FAIL" : "ok  "} ${s.name} @chromium ${at}x${height}: ${r.cards} card(s), narrowest text ${r.textMin ?? "-"}px`);
        findings.push(...r.findings);
      }
    }
  } finally {
    await browser.close();
    cleanTsx();
  }
  for (const f of findings) console.log(`  ${f.surface} @${f.at}: ${f.problem}`);
  if (findings.length) {
    console.log(`layout check failed: ${findings.length} problem(s)`);
    process.exitCode = 1;
  } else console.log("layout check passed");
}

await main();
