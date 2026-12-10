import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubModule, stubSdkApp } from "./tsx-render.ts";
import { action, card, presets, project, proof } from "./fixtures/drilldown.ts";
import type { Deliverables, Feed, Projects } from "../contract.ts";

stubSdkApp("test/sdk-app-stub.ts");
stubModule("app/phone.ts", "test/phone-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { ComposerDock, keyboardLiftFor } = await importTsx<typeof import("../app/composer-dock.tsx")>("app/composer-dock.tsx");
const { DockedSheet } = await importTsx<typeof import("../app/projects-rail.tsx")>("app/projects-rail.tsx");
const { TwoPaneProjects } = await importTsx<typeof import("../app/two-pane.tsx")>("app/two-pane.tsx");
const { ProjectsView } = await importTsx<typeof import("../app/projects.tsx")>("app/projects.tsx");
const { DeliverableCard, DeliverablesView } = await importTsx<typeof import("../app/deliverables.tsx")>("app/deliverables.tsx");
const { DeliverableIndexProvider } = await importTsx<typeof import("../app/deliverable-prefetch.tsx")>("app/deliverable-prefetch.tsx");
const { AlertsView } = await importTsx<typeof import("../app/alerts.tsx")>("app/alerts.tsx");
const { TooltipProvider } = await importTsx<typeof import("../app/ui/tooltip.tsx")>("app/ui/tooltip.tsx");
const { PhoneStep } = await importTsx<typeof import("../app/phone-steps.tsx")>("app/phone-steps.tsx");

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const withTouch = <T,>(on: boolean, fn: () => T): T => {
  const g = globalThis as { __renderPhone?: boolean };
  const prev = g.__renderPhone;
  g.__renderPhone = on;
  try {
    return fn();
  } finally {
    g.__renderPhone = prev;
  }
};

type Node = { tag: string; attrs: Record<string, string>; kids: Node[]; parent: Node | null };
const VOID = new Set(["img", "input", "br", "hr", "meta", "link", "source", "wbr"]);
function parseDom(html: string): Node {
  const root: Node = { tag: "#root", attrs: {}, kids: [], parent: null };
  let cur = root;
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>/g)) {
    const [, close, tag, raw = "", self] = m;
    if (close) {
      cur = cur.parent ?? root;
      continue;
    }
    const attrs = Object.fromEntries([...raw.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map((a) => [a[1]!, a[2] ?? ""]));
    const el: Node = { tag: tag!.toLowerCase(), attrs, kids: [], parent: cur };
    cur.kids.push(el);
    if (!self && !VOID.has(el.tag)) cur = el;
  }
  return root;
}
const allNodes = (n: Node): Node[] => n.kids.flatMap((k) => [k, ...allNodes(k)]);
const hasAncestor = (n: Node, pred: (p: Node) => boolean): boolean => (n.parent ? pred(n.parent) || hasAncestor(n.parent, pred) : false);
const dockedTextareas = (html: string) => {
  const nodes = allNodes(parseDom(html));
  const all = nodes.filter((n) => n.tag === "textarea");
  const inside = all.filter((n) => hasAncestor(n, (p) => "data-composer-dock" in p.attrs));
  return { total: all.length, insideDock: inside.length };
};

const liveProject = {
  ...project,
  lead: { address: "lead:kite", threadId: "t-kite", status: "idle" },
  direct: { messages: [], unread: 0, since: null },
} as unknown as Projects[number];
const reviewProof = proof(true);
const NOW = Date.parse("2026-12-02T09:00:00.000Z");

test("keyboardLiftFor tracks visualViewport shrink and ignores pinch zoom (scale > 1)", () => {
  assert.equal(keyboardLiftFor(844, 844, 0, 1), 0);
  assert.equal(keyboardLiftFor(761, 844, 0, 1), 0);
  assert.equal(keyboardLiftFor(844, 508, 0, 1), 336);
  assert.equal(keyboardLiftFor(761, 508, 0, 1), 253);
  assert.equal(keyboardLiftFor(844, 508, 20, 1), 316);
  assert.equal(keyboardLiftFor(508, 508, 0, 1), 0);
  assert.equal(keyboardLiftFor(844, 562.67, 0, 1.5), 0, "pinch-zoom never lifts the dock");
  const dockSrc = src("app/composer-dock.tsx");
  assert.match(dockSrc, /curVv\.scale \?\? 1\) > 1\.01/, "useKeyboardLift ignores visualViewport shrink while zoomed");
});

test("DockedSheet on touch docks the single textarea inside [data-composer-dock] for talk, ask (with Defer + answers above facts), proof (with DeliverableCard), and action (keyed by id@rev)", () => {
  const needs = { cards: [card], deferred: [], interactions: [], actions: [action], presets: [...presets], triaging: [] };
  const itemsByAge = [
    { kind: "card" as const, id: card.id, project: card.project, at: Date.parse(card.askedAt), title: card.title, card },
    { kind: "review" as const, id: reviewProof.id, project: reviewProof.project, at: reviewProof.updatedAt, title: reviewProof.title, proof: reviewProof },
    { kind: "action" as const, id: action.id, project: action.project, at: action.updated, title: action.title, action },
  ];
  const baseProps = {
    projects: [liveProject],
    itemsByAge,
    needs: needs as never,
    deliverables: [reviewProof] as Deliverables,
    now: NOW,
    cos: "Chief of Staff",
    busy: false,
    after() {},
    avatar: () => null,
    onOpenProject() {},
    onTalk() {},
    onClose() {},
  };

  withTouch(true, () => {
    const talkHtml = renderToStaticMarkup(h(TooltipProvider, null, h(DockedSheet, { ...baseProps, sheet: { kind: "talk", slug: liveProject.slug } })));
    assert.deepEqual(dockedTextareas(talkHtml), { total: 1, insideDock: 1 }, "talk sheet textarea sits inside [data-composer-dock]");

    const askHtml = renderToStaticMarkup(h(TooltipProvider, null, h(DockedSheet, { ...baseProps, sheet: { kind: "item", id: card.id } })));
    assert.deepEqual(dockedTextareas(askHtml), { total: 1, insideDock: 1 }, "ask sheet textarea sits inside [data-composer-dock]");
    assert.match(askHtml, /data-defer=""/, "Defer button remains available in touch ask sheet");
    assert.ok(askHtml.indexOf("data-option=") < askHtml.indexOf("If the token leaked"), "answers stay above facts");

    const proofHtml = renderToStaticMarkup(
      h(TooltipProvider, null, h(DeliverableIndexProvider, null, h(DockedSheet, { ...baseProps, sheet: { kind: "item", id: reviewProof.id } }))),
    );
    assert.deepEqual(dockedTextareas(proofHtml), { total: 1, insideDock: 1 }, "proof sheet textarea sits inside [data-composer-dock]");
    assert.match(proofHtml, new RegExp(`data-deliverable="${reviewProof.id}"`), "touch proof sheet keeps DeliverableCard data-deliverable");

    const actionHtml = renderToStaticMarkup(h(TooltipProvider, null, h(DockedSheet, { ...baseProps, sheet: { kind: "item", id: action.id } })));
    assert.deepEqual(dockedTextareas(actionHtml), { total: 1, insideDock: 1 }, "action sheet textarea sits inside [data-composer-dock]");
  });

  const railSrc = src("app/projects-rail.tsx");
  assert.match(railSrc, /<OwnerActionRow\s+key=\{`\$\{item\.action\.id\}@\$\{item\.action\.rev\}`\}/, "OwnerActionRow in DockedSheet is keyed by id@rev");
  assert.match(railSrc, /<ComposerDock className="p-sheet-comp p-0">/, "no double padding inside docked sheet composer");
});

test("TwoPaneProjects fits [data-project-detail] with docked composer, and disables fitDetail when extra tab is shown", () => {
  const needs = { cards: [], deferred: [{ ...card, deferred: true }], interactions: [], actions: [], presets: [...presets], triaging: [] };
  const baseProps = {
    width: 951,
    detail: liveProject.slug,
    queue: [],
    reviews: [],
    q: { data: [liveProject], error: null, refetch: async () => {} },
    refetchAll() {},
    lanesFrom: undefined,
    needs: needs as never,
    openCard() {},
    refs: null,
    scope: { data: undefined, error: null, refetch: async () => {} },
    deliverables: [],
    onSelectAsk() {},
    onSelectProject() {},
    onClearSelection() {},
    onScope() {},
  };

  const projHtml = withTouch(true, () => renderToStaticMarkup(h(TooltipProvider, null, h(TwoPaneProjects, baseProps))));
  assert.deepEqual(dockedTextareas(projHtml), { total: 1, insideDock: 1 }, "TwoPaneProjects project detail docks its composer");
  assert.match(projHtml, /\[data-project-detail\]\[data-desktop-projects\]\[data-in-two-pane\] \{[^}]*flex:\s*1 1 0;[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/, "CSS overrides desktop flex:none so project detail scrolls and keeps dock visible");

  const extraHtml = withTouch(true, () =>
    renderToStaticMarkup(h(TooltipProvider, null, h(TwoPaneProjects, { ...baseProps, target: `card:${card.id}` }))),
  );
  const detailNode = allNodes(parseDom(extraHtml)).find((n) => "data-detail-pane" in n.attrs);
  assert.ok(detailNode?.kids[0]?.attrs.class?.includes("orch-pane__scroll"), "extra tab branch keeps outer detail scroller instead of overflow-hidden");
});

test("legacy phone ProjectsView fits DetailPanel with docked composer and keeps Chat with lead card even with zero direct messages", () => {
  const html = withTouch(true, () =>
    renderToStaticMarkup(
      h(
        TooltipProvider,
        null,
        h(ProjectsView, {
          queue: [],
          reviews: [],
          showBoard: true,
          q: { data: [liveProject], error: null, refetch: async () => {} },
          refetchAll() {},
          agents: undefined,
          moves: undefined,
          lanesFrom: undefined,
          needs: { cards: [], deferred: [], interactions: [], actions: [], presets: [], triaging: [] } as never,
          openCard() {},
          detail: liveProject.slug,
          onDetail() {},
          picked: null,
          onPick() {},
          refs: null,
          scope: { data: undefined, error: null, refetch: async () => {} },
          scopeOpen: null,
          onScope() {},
          deliverables: [],
          mons: new Map(),
          accents: new Map(),
        }),
      ),
    ),
  );
  assert.deepEqual(dockedTextareas(html), { total: 1, insideDock: 1 }, "legacy phone DetailPanel docks its composer");
  const nodes = allNodes(parseDom(html));
  const widthRoot = nodes.find((n) => "data-projects-width" in n.attrs);
  const tabRoot = nodes.find((n) => "data-projects-tab" in n.attrs);
  const pageRoot = nodes.find((n) => "data-project-page" in n.attrs);
  assert.ok(widthRoot && "data-fits-pane" in widthRoot.attrs, "projects width root propagates data-fits-pane");
  assert.match(tabRoot?.attrs.class ?? "", /\bflex-1\b/, "tab wrapper propagates flex-1 height chain");
  assert.match(pageRoot?.attrs.class ?? "", /\bflex-1\b/, "project page wrapper propagates flex-1 height chain");
  assert.match(html, new RegExp(`data-chat="${liveProject.slug}"`), "Chat with lead card stays visible when lead has 0 direct messages");
});

test("wide + coarse DeliverablesView keeps DeliverableCard (outputs, project label, data-deliverable, gone, ⌘Enter) with docked Review", () => {
  const output = {
    id: "out-1",
    project: reviewProof.project,
    author: "lead:kite",
    kind: "report",
    title: "Canary summary",
    path: "/tmp/synthetic/report.md",
    url: null,
    createdAt: NOW,
    deliverable: reviewProof.id,
  };
  const delivSrc = src("app/deliverables.tsx");
  assert.match(delivSrc, /<DeliverableCard key=\{shown\.id\} d=\{shown\} refetchAll=\{refetchAll\} outputs=\{shownOutputs\} outputsAfter=\{refetchOutputs\} dock=\{coarse\}/);
  const cardHtml = withTouch(true, () =>
    renderToStaticMarkup(
      h(
        TooltipProvider,
        null,
        h(
          DeliverableIndexProvider,
          null,
          h(DeliverableCard, { d: reviewProof, refetchAll() {}, outputs: [output as never], outputsAfter() {}, dock: true }),
        ),
      ),
    ),
  );
  assert.deepEqual(dockedTextareas(cardHtml), { total: 1, insideDock: 1 }, "DeliverableCard dock places textarea inside [data-composer-dock]");
  assert.match(cardHtml, new RegExp(`data-deliverable="${reviewProof.id}"`), "DeliverableCard dock preserves data-deliverable for A shortcut");
  assert.ok(cardHtml.includes(reviewProof.project!), "project label remains visible");
  assert.ok(cardHtml.includes("Canary summary"), "attached outputs remain rendered in docked DeliverableCard");
  assert.ok(DeliverablesView);
});

test("AlertsView AlertPane docks CosReplyBox only on coarse pointers, never on narrow fine-pointer desktop", () => {
  const post = {
    key: "board:dead-1",
    kind: "dead" as const,
    author: "lead:kite",
    to: null,
    project: "kite",
    scope: false,
    line: "cos",
    lineLive: true,
    held: false,
    title: "Dead letter escalation",
    text: "Worker exhausted retries.",
    at: NOW - 60_000,
    activity: NOW - 60_000,
    isNew: true,
    needsOwner: false,
    outcome: null,
    url: null,
    card: null,
    prompt: null,
    deliverable: null,
    status: null,
    replies: 0,
    earlier: 0,
    thread: [],
    self: null,
  };
  const feed: Feed = {
    posts: [post],
    cursor: null,
    seen: 0,
    newCount: 1,
    counts: { needsYou: 0, delivered: 0, alerts: 1 },
    leftOutSince: NOW - 3600_000,
    now: NOW,
    last: null,
    turnsAt: null,
  };
  const props = {
    q: { data: feed, error: null, refetch: async () => {} },
    item: post.key,
    onItem() {},
    onItemOpen() {},
    width: 600,
    agents: undefined,
    refetch() {},
    refetchAll() {},
    onOpenProject() {},
  };

  const narrowDesktopHtml = withTouch(false, () => renderToStaticMarkup(h(TooltipProvider, null, h(AlertsView, props))));
  assert.deepEqual(dockedTextareas(narrowDesktopHtml), { total: 1, insideDock: 0 }, "narrow fine-pointer desktop keeps CosReplyBox inline, never docked");

  const touchHtml = withTouch(true, () => renderToStaticMarkup(h(TooltipProvider, null, h(AlertsView, props))));
  assert.deepEqual(dockedTextareas(touchHtml), { total: 1, insideDock: 1 }, "coarse pointer docks CosReplyBox inside [data-composer-dock]");
});

test("ProofStep, AskStep, and OwnerActionRow isolate typing state and ProofStep marks gone + resets + handles ⌘Enter", () => {
  const stepsSrc = src("app/phone-steps.tsx");
  assert.match(stepsSrc, /function AskNoteDock\(/, "AskStep isolates typing state in AskNoteDock");
  assert.match(stepsSrc, /const ProofBody = memo\(function ProofBody\(/, "ProofStep memoizes ProofBody against keystroke re-renders");
  assert.match(stepsSrc, /gone\.set\(`\$\{proof\.id\}@\$\{proof\.rev\}`, "both"\)/, "ProofStep marks proof gone on successful write");
  assert.match(stepsSrc, /if \(kind === "approve"\) setNext\(""\)/, "ProofStep resets next/text/asking on success");
  assert.match(stepsSrc, /e\.metaKey \|\| e\.ctrlKey/, "ProofStep handles ⌘/Ctrl+Enter");

  const oaSrc = src("app/owner-actions.tsx");
  assert.match(oaSrc, /function StepActionReply\(/, "OwnerActionRow step mode isolates draft state in StepActionReply");

  const proofHtml = renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(DeliverableIndexProvider, null, h(PhoneStep, { item: { kind: "review", proof: reviewProof } as never, presets: [], refetchAll() {}, onBack() {} })),
    ),
  );
  assert.deepEqual(dockedTextareas(proofHtml), { total: 1, insideDock: 1 });
  assert.match(proofHtml, new RegExp(`data-deliverable="${reviewProof.id}"`));
});
