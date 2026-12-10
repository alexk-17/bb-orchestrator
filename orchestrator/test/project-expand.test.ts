import assert from "node:assert/strict";
import { after, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import { card, project as baseProject, proof } from "./fixtures/drilldown.ts";
import { Engine, type DeliverResult } from "../core/engine.ts";
import { STALE_WAIT_RULE } from "../core/history.ts";
import { buildLanes, modelLabel } from "../app/lanes.ts";
import { listRow } from "../app/kit.ts";
import { projectFoldsKey, saveCollapsed } from "../app/pr-groups.ts";
import { searchLoaded } from "../app/source.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
const { ProjectDetail } = await importTsx<typeof import("../app/project-detail.tsx")>("app/project-detail.tsx");
const { buildThreadFlow, FLOW_DEFAULT_SHOWN } = await importTsx<typeof import("../app/thread-flow.tsx")>("app/thread-flow.tsx");

const NOW = Date.parse("2026-12-09T18:30:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function makeAgent(num: number | "lead", over: Record<string, unknown> = {}) {
  const isLead = num === "lead";
  return {
    threadId: isLead ? "thr-lead" : `thr-${num}`,
    address: isLead ? "lead:preview-env" : `thread:preview-env:${num}`,
    role: isLead ? "lead" : "thread",
    project: "preview-env",
    monType: "fire",
    priority: "high",
    held: false,
    status: isLead ? "idle" : "active",
    engineStatus: isLead ? "idle" : "active",
    idleAt: isLead ? NOW - 10 * 60_000 : null,
    title: isLead ? "Lead · preview-env" : `**Task ${num}:** build feature ${num}`,
    lastReport: null,
    provider: isLead ? "claude-code" : "codex",
    mon: isLead ? "Charizard" : "Charmander",
    form: isLead ? "Charizard" : "Charmander",
    level: 5,
    xp: 100,
    xpThis: 10,
    xpNext: 200,
    model: isLead ? "claude" : "codex",
    usedTokens: null,
    contextWindow: null,
    branch: isLead ? "main" : `feat/task-${num}`,
    pr: null,
    unread: false,
    flags: [],
    ...over,
  };
}

const sampleProject = {
  ...baseProject,
  slug: "preview-env",
  status: {
    ...baseProject.status!,
    goal: "**Keep slot 05** serving PRs",
    steps: [
      { id: "t-1", title: "Earlier builds", state: "done" as const },
      { id: "t-2", title: "**Deploy Thursday PRs**", state: "current" as const },
      { id: "t-3", title: "Speed work", state: "next" as const },
    ],
    update: {
      workingOn: ["**Pre-launch check** built"],
      at: "**Held** before launch",
      needs: "",
      updateAt: NOW - 15 * 60_000,
    },
    updatedAt: NOW - 15 * 60_000,
  },
  summary: {
    motion: "waiting" as const,
    threads: { working: 2, total: 3 },
    leadWorking: false,
    needsYou: { count: 1, id: card.id, title: card.title, question: card.question, since: NOW - HOUR },
    blockers: ["**Blocked** on staging key"],
    statusOutOfDate: false,
    done: null,
    last: null,
    leadIdleSince: NOW - 10 * 60_000,
    waits: [
      { source: "lead" as const, kind: "lead", ref: "i-1", who: "merge-manager", label: "**Grade** check", since: NOW - 18 * 60_000, unchanged: false, note: null },
      { source: "live" as const, kind: "reply", ref: "i-2", who: "lead:kite-app", label: "**Ping** status", since: NOW - 2 * HOUR, unchanged: false, note: null },
      { source: "live" as const, kind: "reply", ref: "i-3", who: "cos", label: "Quick check", since: NOW - HOUR, unchanged: false, note: null },
    ],
    staleWaits: [
      { id: "i-old-1", who: "lead:kite-app", label: "**Stale ping** 1", since: NOW - 2 * DAY, expired: false },
      { id: "i-exp-1", who: "lead:pine-api", label: "Very old message", since: NOW - 12 * DAY, expired: true },
    ],
  },
  prs: [
    { number: 412, url: "https://github.com/o/r/pull/412", state: "open", checks: "passing", review: "review_required", attention: "review_requested" },
    { number: 300, url: "https://github.com/o/r/pull/300", state: "merged", checks: "passing", review: "approved", attention: null },
    { number: 405, url: "https://github.com/o/r/pull/405", state: "merged", checks: "passing", review: "approved", attention: null },
  ],
  handedOff: [
    { pr: "https://github.com/o/r/pull/409", owner: "alice", note: "reviewing", thread: "thread:preview-env:4", at: NOW - 3 * HOUR },
  ],
};

const sampleRoster = [
  makeAgent("lead"),
  makeAgent(1, { pr: { url: "https://github.com/o/r/pull/412", number: 412, state: "open", attention: "review_requested", checks: "passing", review: "review_required" } }),
  makeAgent(2, { status: "error", engineStatus: "error" }),
  makeAgent(3, { status: "idle", engineStatus: "idle" }),
];

const sampleDeliverable = {
  ...proof(true),
  id: "v-1",
  project: "preview-env",
  title: "Slot 05 lead time, revision 3",
  summary: "**Cut lead time** from 40m to 18m",
  state: "approved" as const,
  rev: 1,
  revisions: [{ rev: 1, summary: "Rev 1", at: new Date(NOW - 3 * HOUR).toISOString(), points: [], proof: [], blocks: [], prs: [] }],
  updatedAt: NOW - 3 * HOUR,
};

const VOID = new Set(["img", "input", "br", "hr", "meta", "source", "link", "col", "area", "wbr", "track", "embed"]);
const CONTROL = new Set(["button", "input", "textarea", "select"]);

function boxDepth(html: string): number {
  const stack: boolean[] = [];
  let depth = 0;
  let max = 0;
  for (const m of html.matchAll(/<(\/?)([a-zA-Z0-9-]+)([^>]*?)(\/?)>/g)) {
    const [, close, tag, attrs, self] = m;
    if (close) {
      if (stack.pop()) depth--;
      continue;
    }
    const cls = (/class="([^"]*)"/.exec(attrs)?.[1] ?? "").split(/\s+/);
    const slot = /data-slot="([^"]*)"/.exec(attrs)?.[1];
    const framed = cls.includes("border") && cls.some((c) => c.startsWith("rounded") && c !== "rounded-none");
    const box = !CONTROL.has(tag) && slot !== "badge" && (slot === "card" || framed);
    if (self || VOID.has(tag)) {
      if (box) max = Math.max(max, depth + 1);
      continue;
    }
    stack.push(box);
    if (box) max = Math.max(max, ++depth);
  }
  return max;
}

test("buildThreadFlow orders blocked -> waiting -> running -> idle, links PRs/deps/deliverables, and folds resolved threads", () => {
  const lanes = buildLanes(sampleRoster as never, undefined).get("preview-env") ?? [];
  const history = {
    slug: "preview-env",
    now: NOW,
    start: NOW - DAY,
    logSince: null,
    rows: [
      { address: "lead:preview-env", role: "lead", live: true, parent: null, holders: [{ threadId: "thr-lead", from: NOW - DAY, to: null, provider: "claude-code", segments: [] }], marks: [], asks: [], prs: [] },
      { address: "thread:preview-env:1", role: "thread", live: true, parent: "lead:preview-env", holders: [{ threadId: "thr-1", from: NOW - HOUR, to: null, provider: "codex", segments: [] }], marks: [], asks: [], prs: [{ url: "https://github.com/o/r/pull/412", number: 412, state: "open" }] },
      { address: "thread:preview-env:2", role: "thread", live: true, parent: "lead:preview-env", holders: [{ threadId: "thr-2", from: NOW - HOUR, to: null, provider: "codex", segments: [] }], marks: [], asks: [], prs: [] },
      { address: "thread:preview-env:3", role: "thread", live: true, parent: "lead:preview-env", holders: [{ threadId: "thr-3", from: NOW - HOUR, to: null, provider: "codex", segments: [] }], marks: [], asks: [], prs: [] },
      { address: "thread:preview-env:99", role: "thread", live: false, parent: "lead:preview-env", holders: [{ threadId: "thr-99", from: NOW - DAY, to: NOW - HOUR, provider: "codex", segments: [] }], marks: [], asks: [], prs: [{ url: "https://github.com/o/r/pull/405", number: 405, state: "merged" }] },
    ],
    deps: [
      { from: "thread:preview-env:3", on: "thread:preview-env:1", kind: "reply" as const, label: "waiting on API", since: NOW - 600_000, ref: "i-dep", block: false },
    ],
  };

  const flow = buildThreadFlow({
    project: sampleProject as never,
    lanes,
    history,
    deliverables: [sampleDeliverable] as never,
  });

  assert.equal(flow.lead?.address, "lead:preview-env");
  assert.deepEqual(
    flow.threads.map((t) => [t.num, t.state]),
    [
      ["#2", "blocked"],
      ["#3", "waiting"],
      ["#1", "waiting"],
    ],
    "blocked first, then waiting (dep + PR review), never raw markdown",
  );
  assert.ok(!flow.threads.some((t) => t.title.includes("**")), "thread titles strip markdown");
  assert.equal(flow.threads.find((t) => t.num === "#3")?.threadDeps[0]?.toNum, "#1", "thread -> thread dependency captured");
  assert.equal(flow.threads.find((t) => t.num === "#1")?.outputs[0]?.label, "#412", "PR linked to owning thread");
  assert.ok(flow.lead?.outputs.some((o) => o.kind === "deliverable"), "latest deliverable linked");
  assert.equal(flow.resolvedCount, 1, "resolved thread folded into count");
  assert.equal(flow.resolvedRecent[0]?.mergedPr, 405);
});

test("desktop MoveProjects keeps rows collapsed by default and expands inline in exact order when expandOnOpen is set", () => {
  const lanes = buildLanes(sampleRoster as never, undefined);
  const collapsed = renderToStaticMarkup(
    h(MoveProjects, {
      projects: [sampleProject as never],
      roster: sampleRoster as never,
      lanes,
      queue: [{ kind: "card", card, project: "preview-env", at: NOW - HOUR, title: card.title, id: card.id }] as never,
      reviews: [],
      deliverables: [sampleDeliverable] as never,
      now: NOW,
      cos: "Ada",
      after() {},
      openProject() {},
      picked: null,
      onPick() {},
    }),
  );
  assert.ok(!collapsed.includes('data-project-expand="preview-env"'), "expanded body is not mounted while collapsed");
  assert.ok(collapsed.includes('data-expand-toggle="preview-env"'), "header toggle button is present");

  const expanded = renderToStaticMarkup(
    h(MoveProjects, {
      projects: [sampleProject as never],
      roster: sampleRoster as never,
      lanes,
      queue: [{ kind: "card", card, project: "preview-env", at: NOW - HOUR, title: card.title, id: card.id }] as never,
      reviews: [],
      deliverables: [sampleDeliverable] as never,
      now: NOW,
      cos: "Ada",
      after() {},
      openProject() {},
      expandOnOpen: "preview-env",
      picked: null,
      onPick() {},
    }),
  );
  assert.ok(expanded.includes('data-project-expand="preview-env"'), "deep link expands row inline");
  const order = [
    'data-expand-section="now"',
    'data-expand-section="needs"',
    'data-expand-section="flow"',
    'data-expand-section="waits"',
    'data-expand-section="prs"',
    'data-expand-section="deliverable"',
    'data-expand-section="talk"',
  ].map((s) => expanded.indexOf(s));
  assert.ok(order.every((i) => i > 0), "all 7 opinionated sections render");
  for (let i = 1; i < order.length; i++) {
    assert.ok(order[i]! > order[i - 1]!, `section ${i} follows section ${i - 1}`);
  }
  assert.ok(expanded.includes('data-fold-section="waits" data-fold-open="false"'), "Waiting on starts collapsed on a fresh viewer");
  assert.ok(expanded.includes('data-fold-section="prs" data-fold-open="false"'), "Open PRs starts collapsed on a fresh viewer");
  assert.ok(expanded.includes('data-fold-section="deliverable" data-fold-open="false"'), "Deliverables starts collapsed on a fresh viewer");
  assert.ok(expanded.includes("3 live · 2 folded"), "Waiting on header shows count summary while collapsed");
  assert.ok(expanded.includes('data-flow-node="thread"'), "renders clickable thread flow nodes");
  assert.ok(expanded.includes('data-flow-node="pr-open"'), "renders clickable PR flow node");
  assert.ok(expanded.includes('data-expand-talk="preview-env"'), "renders Talk to lead inside expanded card");

  const mem = new Map<string, string>();
  const store = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  };
  saveCollapsed(projectFoldsKey("preview-env"), new Set(["o:waits", "o:prs", "o:deliverable"]), store);
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
  let opened: string;
  try {
    opened = renderToStaticMarkup(
      h(MoveProjects, {
        projects: [sampleProject as never],
        roster: sampleRoster as never,
        lanes,
        queue: [{ kind: "card", card, project: "preview-env", at: NOW - HOUR, title: card.title, id: card.id }] as never,
        reviews: [],
        deliverables: [sampleDeliverable] as never,
        now: NOW,
        cos: "Ada",
        after() {},
        openProject() {},
        expandOnOpen: "preview-env",
        picked: null,
        onPick() {},
      }),
    );
  } finally {
    if (prevStorage) Object.defineProperty(globalThis, "localStorage", prevStorage);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
  assert.ok(opened.includes("a reply from the kite-app lead"), "uses human lead name in live waits");
  assert.ok(opened.includes("a reply from Ada"), "uses CoS name without 'the'");
  assert.ok(opened.includes("1 older message to the kite-app lead, no reply"), "uses human lead name in folded stale waits");
  assert.ok(opened.includes(STALE_WAIT_RULE), "states the 24 h / 7 d stale-wait rule");
  const visibleText = opened.replace(/<[^>]+>/g, " ");
  assert.ok(!visibleText.includes("lead:kite-app"), "never leaks raw lead: address into visible wait text");
  assert.ok(!opened.includes("the Ada"), "never renders 'the Ada'");
  assert.ok(!opened.includes("**"), "strips raw markdown");
  assert.ok(!opened.includes("rev 1"), "omits redundant 'rev 1' on single-rev deliverable");
});

test("busy project (10 live threads) starts open and caps visible flow threads with '+N more'; >10 threads starts folded with 0 rows", () => {
  const tenRoster = [makeAgent("lead"), ...Array.from({ length: 10 }, (_, i) => makeAgent(i + 1))];
  const tenHtml = renderToStaticMarkup(
    h(MoveProjects, {
      projects: [sampleProject as never],
      roster: tenRoster as never,
      lanes: buildLanes(tenRoster as never, undefined),
      queue: [],
      reviews: [],
      now: NOW,
      cos: "Ada",
      after() {},
      openProject() {},
      expandOnOpen: "preview-env",
      picked: null,
      onPick() {},
    }),
  );
  assert.equal((tenHtml.match(/data-flow-node="thread"/g) ?? []).length, FLOW_DEFAULT_SHOWN);
  assert.ok(tenHtml.includes(`+${10 - FLOW_DEFAULT_SHOWN} more live threads`), "shows toggle for hidden threads");

  const twelveRoster = [makeAgent("lead"), ...Array.from({ length: 12 }, (_, i) => makeAgent(i + 1))];
  const twelveHtml = renderToStaticMarkup(
    h(MoveProjects, {
      projects: [sampleProject as never],
      roster: twelveRoster as never,
      lanes: buildLanes(twelveRoster as never, undefined),
      queue: [],
      reviews: [],
      now: NOW,
      cos: "Ada",
      after() {},
      openProject() {},
      expandOnOpen: "preview-env",
      picked: null,
      onPick() {},
    }),
  );
  assert.equal((twelveHtml.match(/data-flow-node="thread"/g) ?? []).length, 0, "folded flow section mounts zero thread rows");
  assert.ok(twelveHtml.includes("12 live"), "folded flow header still shows count");
});

test("phone MoveProjects renders unified desktop cards in single column and expands inline", () => {
  const lanes = buildLanes(sampleRoster as never, undefined);
  const html = renderToStaticMarkup(
    h(MoveProjects, {
      phone: true,
      projects: [sampleProject as never],
      roster: sampleRoster as never,
      lanes,
      queue: [{ kind: "card", card, project: "preview-env", at: NOW - HOUR, title: card.title, id: card.id }] as never,
      reviews: [],
      deliverables: [sampleDeliverable] as never,
      now: NOW,
      cos: "Ada",
      after() {},
      openProject() {},
      expandOnOpen: "preview-env",
      picked: null,
      onPick() {},
    }),
  );
  assert.ok(html.includes('data-desktop-projects=""'), "uses unified desktop Projects view");
  assert.ok(!html.includes('data-wide="true"'), "single column on phone");
  assert.ok(html.includes('data-needs-section-toggle=""'), "Needs a word is collapsible at top");
  assert.ok(html.includes('data-project-expand="preview-env"'), "expands inline on phone");
  assert.ok(html.includes('data-thread-flow=""'), "renders thread flow inside expanded card");
  assert.ok(html.includes('data-expand-talk="preview-env"'), "Talk to lead reachable inside expanded card");
});

test("node titles use bb/plan title (never raw report titles or SHAs), fall back to plan/board task, and keep report only as tooltip", () => {
  const roster = [
    makeAgent("lead", { model: "claude-opus-5-5", provider: "claude-code" }),
    makeAgent(186, {
      title: null,
      lastReport: "rebased onto 1.45.66 (e08cb8d), head 94612af",
      branch: null,
      model: null,
      provider: null,
      status: "active",
      engineStatus: "active",
    }),
    makeAgent(143, {
      title: "QA · #11229 slot-05 packet",
      lastReport: null,
      branch: null,
      model: "claude-opus-5-5",
      provider: "claude-code",
      status: "idle",
      engineStatus: "idle",
      idleAt: NOW - 30 * 60_000,
    }),
    makeAgent(208, {
      title: "Project detail UX pass (e08cb8d) head 94612af",
      lastReport: "All gates green at head 94612af",
      branch: "dev/project-detail-ux-thr_abc",
      model: "gemini-4-neon",
      provider: "acp-agy",
      status: "active",
      engineStatus: "active",
    }),
  ];
  const boardTasks = [
    {
      id: "t-publish",
      project: "preview-env",
      title: "Publish: mobile, redesign and install fix",
      state: "open",
      step: null,
      column: "in_progress",
      derived: "in_progress",
      since: NOW - HOUR,
      why: "",
      hand: null,
      sig: "",
      threads: [{ address: "thread:preview-env:186", threadId: "thr-186", state: "working", live: true }],
      prs: [],
      deliverables: [],
      cards: [],
    },
  ];
  const lanes = buildLanes(roster as never, undefined).get("preview-env") ?? [];
  const flow = buildThreadFlow({
    project: sampleProject as never,
    lanes,
    boardTasks: boardTasks as never,
    now: NOW,
  });

  const n186 = flow.threads.find((t) => t.num === "#186");
  const n143 = flow.threads.find((t) => t.num === "#143");
  const n208 = flow.threads.find((t) => t.num === "#208");
  assert.equal(n186?.title, "Publish: mobile, redesign and install fix", "falls back to board task title, never raw report");
  assert.ok(!n186?.title.includes("e08cb8d") && !n186?.title.includes("94612af"), "no SHAs in node title");
  assert.equal(n143?.title, "QA · #11229 slot-05 packet", "falls back to thread title so node is never #143 alone");
  assert.equal(n208?.title, "Project detail UX pass", "strips SHAs and head <sha> from titles");
  assert.ok(n186?.tooltip?.includes("rebased"), "keeps latest report only as tooltip");
});

test("model labels show Opus, Neon, Carbon, and Codex on both desktop and phone flow nodes", () => {
  assert.equal(modelLabel("gemini-4-neon", "acp-agy"), "Neon");
  assert.equal(modelLabel("gemini-4-carbon", "acp-agy"), "Carbon");
  assert.equal(modelLabel("claude-opus-5-5", "claude-code"), "Opus");
  assert.equal(modelLabel("gpt-6.1-sol", "codex"), "Codex");

  const roster = [
    makeAgent("lead", { model: "claude-opus-5-5", provider: "claude-code" }),
    makeAgent(208, { title: "UX pass", model: "gemini-4-neon", provider: "acp-agy", status: "active", engineStatus: "active" }),
    makeAgent(209, { title: "Talk to lead", model: "claude-opus-5-5", provider: "claude-code", status: "active", engineStatus: "active" }),
  ];
  const lanes = buildLanes(roster as never, undefined);
  for (const phone of [false, true]) {
    const html = renderToStaticMarkup(
      h(MoveProjects, {
        phone,
        projects: [sampleProject as never],
        roster: roster as never,
        lanes,
        queue: [],
        reviews: [],
        now: NOW,
        cos: "Ada",
        after() {},
        openProject() {},
        expandOnOpen: "preview-env",
        picked: null,
        onPick() {},
      }),
    );
    assert.ok(html.includes('data-flow-model="Neon"'), `shows Neon model (${phone ? "phone" : "desktop"})`);
    assert.ok(html.includes('data-flow-model="Opus"'), `shows Opus model (${phone ? "phone" : "desktop"})`);
  }
});

test("threads idle for >= 24h fold into resolved; running, waiting, blocked, and idle < 24h stay live", () => {
  const roster = [
    makeAgent("lead"),
    makeAgent(183, { title: "Finished yesterday", status: "idle", engineStatus: "idle", idleAt: NOW - 26 * HOUR }),
    makeAgent(185, { title: "Finished two days ago", status: "idle", engineStatus: "idle", idleAt: NOW - 48 * HOUR }),
    makeAgent(210, { title: "Freshly idle", status: "idle", engineStatus: "idle", idleAt: NOW - 2 * HOUR }),
    makeAgent(208, { title: "Running now", status: "active", engineStatus: "active", idleAt: null }),
    makeAgent(209, { title: "Blocked old", status: "error", engineStatus: "error", idleAt: NOW - 48 * HOUR }),
    makeAgent(211, {
      title: "Waiting on PR review",
      status: "idle",
      engineStatus: "idle",
      idleAt: NOW - 48 * HOUR,
      pr: { url: "https://github.com/o/r/pull/412", number: 412, state: "open", attention: "review_requested", checks: "passing", review: "review_required" },
    }),
  ];
  const lanes = buildLanes(roster as never, undefined).get("preview-env") ?? [];
  const flow = buildThreadFlow({ project: sampleProject as never, lanes, now: NOW });

  const liveNums = flow.threads.map((t) => t.num).sort();
  assert.deepEqual(liveNums, ["#208", "#209", "#210", "#211"], "only running, blocked, waiting, and idle < 24h stay live");
  assert.equal(flow.resolvedCount, 2, "two threads idle >= 24h fold into resolved count");
  assert.deepEqual(
    flow.resolvedRecent.map((r) => r.num).sort(),
    ["#183", "#185"],
    "folded stale-idle threads appear in resolvedRecent",
  );
});

test("engine.spawnMeta reads title, model, providerId, and taskId from spawn_intents and spawns", () => {
  const e = new Engine(new DatabaseSync(":memory:") as never, {
    now: () => NOW,
    async deliver(): Promise<DeliverResult> {
      return { delivery: "sent" };
    },
    mirror: () => {},
    changed: () => {},
    log: () => {},
  });
  const lead = e.register("T-lead", "lead", "alpha");
  const t1 = e.register("T-1", "thread", "alpha", lead.threadId);
  e.intentBegin({
    key: "k-1",
    kind: "thread",
    address: t1.address,
    slot: null,
    lead: lead.address,
    body: { title: "QA · #11229 slot-05 packet", model: "gemini-4-neon", providerId: "acp-agy" },
    context: {},
  } as never);
  e.intentThread("k-1", t1.threadId);
  const meta = e.spawnMeta([lead, t1]);
  assert.deepEqual(meta.get(t1.threadId), {
    title: "QA · #11229 slot-05 packet",
    model: "gemini-4-neon",
    provider: "acp-agy",
    taskId: null,
  });
});

test("spawnMeta bounds queries to passed-in agents, picks newest intent per key, and uses indexes without temp B-tree sorts", () => {
  let clock = NOW;
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, {
    now: () => clock,
    async deliver(): Promise<DeliverResult> {
      return { delivery: "sent" };
    },
    mirror: () => {},
    changed: () => {},
    log: () => {},
  });
  const lead = e.register("T-lead", "lead", "alpha");
  const t1 = e.register("T-1", "thread", "alpha", lead.threadId);
  const tOther = e.register("T-other", "thread", "alpha", lead.threadId);

  e.intentBegin({ key: "k-old", kind: "thread", address: t1.address, slot: null, lead: lead.address, body: { title: "Older title", model: "claude-sonnet-5-5", providerId: "claude-code" }, context: {} } as never);
  e.intentThread("k-old", t1.threadId);
  e.intentSettle("k-old", "done", "ok", null);
  clock += 60_000;
  e.intentBegin({ key: "k-new", kind: "thread", address: t1.address, slot: null, lead: lead.address, body: { title: "Newest title", model: "gemini-4-neon", providerId: "acp-agy" }, context: {} } as never);
  e.intentThread("k-new", t1.threadId);
  e.intentBegin({ key: "k-other", kind: "thread", address: tOther.address, slot: null, lead: lead.address, body: { title: "Other thread", model: "claude-opus-5-5", providerId: "claude-code" }, context: {} } as never);
  e.intentThread("k-other", tOther.threadId);

  const meta = e.spawnMeta([t1]);
  assert.equal(meta.get(t1.threadId)?.title, "Newest title", "picks newest intent per thread");
  assert.equal(meta.get(t1.threadId)?.model, "gemini-4-neon");
  assert.equal(meta.has(tOther.threadId), false, "does not include agents outside the requested subset");

  const plans = [
    db.prepare(`EXPLAIN QUERY PLAN SELECT thread_id, created_at FROM spawn_intents WHERE thread_id IN (?)`).all(t1.threadId),
    db.prepare(`EXPLAIN QUERY PLAN SELECT address, created_at FROM spawn_intents WHERE address IN (?)`).all(t1.address),
    db.prepare(`EXPLAIN QUERY PLAN SELECT thread_id, task FROM spawns WHERE thread_id IN (?) AND task IS NOT NULL`).all(t1.threadId),
  ].map((rows) => (rows as { detail: string }[]).map((r) => r.detail).join(" | "));
  for (const plan of plans) {
    assert.match(plan, /SEARCH/, `query uses an index: ${plan}`);
    assert.doesNotMatch(plan, /TEMP B-TREE/, `query avoids temp B-tree sort: ${plan}`);
  }
});

test("stale waits surface in ProjectDetail, searchLoaded, and kit listRow", () => {
  const staleOnlyProject = {
    ...sampleProject,
    prs: [],
    summary: {
      ...sampleProject.summary,
      needsYou: { count: 0, id: null, title: null, question: null, since: null },
      blockers: [],
      waits: [],
      staleWaits: [
        { id: "i-stale-1", who: "lead:kite-app", label: "Need **nightly matrix** verdict", since: NOW - 2 * DAY, expired: false },
        { id: "i-stale-2", who: "cos", label: "Follow-up on release train", since: NOW - 3 * DAY, expired: false },
      ],
    },
  };

  // 1) ProjectDetail passes staleWaits through to AllWaits
  const detailHtml = renderToStaticMarkup(
    h(ProjectDetail, {
      project: staleOnlyProject as never,
      lanes: [],
      onBack() {},
      openCard() {},
      ownerName: "Owner",
    }),
  );
  assert.ok(detailHtml.includes("data-stale-waits"), "ProjectDetail renders folded stale waits");
  assert.ok(detailHtml.includes("the kite-app lead"), "ProjectDetail shows stale wait recipient");

  // 2) source.ts searchLoaded finds folded stale waits
  const hits = searchLoaded([staleOnlyProject as never], new Map(), [], "nightly matrix", () => "");
  assert.equal(hits.length, 1, "searchLoaded finds stale wait by label");
  assert.equal(hits[0]?.kind, "wait");
  assert.equal(hits[0]?.ref, "i-stale-1");
  const byWho = searchLoaded([staleOnlyProject as never], new Map(), [], "kite-app", () => "");
  assert.ok(byWho.some((h) => h.kind === "wait" && h.ref === "i-stale-1"), "searchLoaded finds stale wait by recipient");

  // 3) kit.ts listRow counts folded stale waits instead of showing null
  const rowSpec = listRow(staleOnlyProject as never, [], NOW, false);
  assert.equal(rowSpec.number?.word, "2 folded waits", "listRow surfaces folded waits when no live waits exist");
});

test("buildThreadFlow sorts resolvedRecent by resolution time descending before slicing to 6", () => {
  const roster = [
    makeAgent("lead"),
    makeAgent(50, { status: "idle", engineStatus: "idle", idleAt: NOW - 30 * HOUR }), // stale-idle 30h ago
  ];
  const lanes = buildLanes(roster as never, undefined).get("preview-env") ?? [];
  const makeHistRow = (n: number, resolvedAt: number) => ({
    address: `thread:preview-env:${n}`,
    role: "thread",
    live: false,
    parent: "lead:preview-env",
    holders: [{ threadId: `thr-${n}`, from: resolvedAt - HOUR, to: resolvedAt, provider: "codex", segments: [] }],
    marks: [{ at: resolvedAt, kind: "resolve" as const, label: "resolved", url: null }],
    asks: [],
    prs: [],
  });
  // Deliberately unsorted order in history.rows
  const history = {
    slug: "preview-env",
    now: NOW,
    start: NOW - 10 * DAY,
    logSince: null,
    rows: [
      makeHistRow(10, NOW - 8 * DAY),
      makeHistRow(11, NOW - 2 * HOUR),
      makeHistRow(12, NOW - 6 * DAY),
      makeHistRow(13, NOW - 1 * HOUR),
      makeHistRow(14, NOW - 5 * DAY),
      makeHistRow(15, NOW - 3 * HOUR),
      makeHistRow(16, NOW - 4 * HOUR),
      makeHistRow(17, NOW - 5 * HOUR),
    ],
    deps: [],
  };
  const flow = buildThreadFlow({ project: sampleProject as never, lanes, history, now: NOW });
  assert.equal(flow.resolvedCount, 9);
  assert.deepEqual(
    flow.resolvedRecent.map((r) => r.num),
    ["#13", "#11", "#15", "#16", "#17", "#50"],
    "top 6 resolved chips are sorted newest resolution first",
  );
});

test("Waiting on subtitle shows 'N live · M folded' and never '0 live' above folded stale waits", () => {
  const lanes = buildLanes(sampleRoster as never, undefined);
  const bothHtml = renderToStaticMarkup(
    h(MoveProjects, {
      projects: [sampleProject as never],
      roster: sampleRoster as never,
      lanes,
      queue: [],
      reviews: [],
      now: NOW,
      cos: "Ada",
      after() {},
      openProject() {},
      expandOnOpen: "preview-env",
      picked: null,
      onPick() {},
    }),
  );
  assert.ok(bothHtml.includes("3 live · 2 folded"), "shows both live and folded counts");

  const foldedOnlyProject = {
    ...sampleProject,
    summary: { ...sampleProject.summary, waits: [] },
  };
  const foldedOnlyHtml = renderToStaticMarkup(
    h(MoveProjects, {
      projects: [foldedOnlyProject as never],
      roster: sampleRoster as never,
      lanes,
      queue: [],
      reviews: [],
      now: NOW,
      cos: "Ada",
      after() {},
      openProject() {},
      expandOnOpen: "preview-env",
      picked: null,
      onPick() {},
    }),
  );
  assert.ok(foldedOnlyHtml.includes("2 folded"), "shows folded count when live is 0");
  assert.ok(!foldedOnlyHtml.includes("0 live"), "never shows '0 live' above folded stale waits");
});
