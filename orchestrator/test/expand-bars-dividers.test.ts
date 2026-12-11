import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { ProjectExpandBody, formatNeedsYouMetrics, projectExpandCss } = await importTsx<typeof import("../app/project-expand.tsx")>("app/project-expand.tsx");
const { PathwaysPart } = await importTsx<typeof import("../app/project-detail.tsx")>("app/project-detail.tsx");
const { desktopCss } = await importTsx<typeof import("../app/desktop-projects.tsx")>("app/desktop-projects.tsx");

test("formatNeedsYouMetrics summarises blockers, merges, actions, plans, proofs, questions, and prompts", () => {
  const now = Date.parse("2026-12-05T12:00:00.000Z");
  const baseCard = {
    rev: 1, project: "maple", asker: "lead:maple", origin: "lead:maple", title: "T", question: "Q", context: "",
    options: [], allowText: true, askedAt: new Date(now).toISOString(), escalated: false, deferredUntil: null, deferred: false, returnedAt: null, blocks: [], prs: [],
  };
  const merge = { kind: "card" as const, id: "c1", project: "maple", at: now, title: "Merge", card: { ...baseCard, id: "c1", merge: true } };
  const question = { kind: "card" as const, id: "c2", project: "maple", at: now, title: "Question", card: { ...baseCard, id: "c2", merge: false } };
  const plan = { kind: "card" as const, id: "c3", project: "maple", at: now, title: "Plan", card: { ...baseCard, id: "c3", merge: false, blocks: [{ kind: "steps", items: [{ text: "step" }] }] } };
  const proof = { kind: "review" as const, id: "v1", project: "maple", at: now, title: "Proof", proof: { id: "v1", rev: 1, project: "maple", state: "review" } };
  assert.equal(formatNeedsYouMetrics([merge as never, question as never], 0), "1 merge · 1 question");
  assert.equal(formatNeedsYouMetrics([proof as never, proof as never], 0), "2 proofs");
  assert.equal(formatNeedsYouMetrics([plan as never, merge as never], 1), "1 blocker · 1 merge · 1 plan");
});

test("Needs you and Pathways use the boxed section bar and expanded cards have no horizontal dividers", () => {
  const now = Date.parse("2026-12-05T12:00:00.000Z");
  const project = {
    slug: "maple", priority: "normal", heldAt: null, archivedAt: null, mode: "active",
    lead: { address: "lead:maple", threadId: "thr-1", status: "idle", mon: null, persona: null },
    threads: 1, openPlans: 0, status: null, monType: null, summary: null,
  };
  const mergeCard = {
    id: "c1", rev: 1, project: "maple", asker: "lead:maple", origin: "lead:maple", title: "Merge PR?", question: "Merge?", context: "",
    options: [], allowText: true, askedAt: new Date(now).toISOString(), escalated: false, merge: true, deferredUntil: null, deferred: false, returnedAt: null, blocks: [], prs: [],
  };
  const qCard = { ...mergeCard, id: "c2", title: "Pick default?", merge: false };
  const items = [
    { kind: "card" as const, id: "c1", project: "maple", at: now, title: "Merge PR?", card: mergeCard },
    { kind: "card" as const, id: "c2", project: "maple", at: now, title: "Pick default?", card: qCard },
  ];

  const expandHtml = renderToStaticMarkup(
    h(ProjectExpandBody, { project: project as never, items: items as never, now, cos: "CoS", after() {}, onInspectItem() {} }),
  );
  assert.ok(expandHtml.includes('data-fold-section="needs" data-fold-open="true" data-fold-bar="true"'), "Needs you renders in a boxed section bar");
  assert.ok(expandHtml.includes("1 merge · 1 question"), "Needs you bar shows right-side metrics");

  const pathwaysHtml = renderToStaticMarkup(h(PathwaysPart, { slug: "maple", bar: true }));
  assert.ok(pathwaysHtml.includes('data-fold-section="pathways" data-fold-open="false" data-fold-bar="true"'), "Pathways renders in a boxed section bar");
  assert.ok(pathwaysHtml.includes("pe-fold-bar"), "Pathways toggle uses pe-fold-bar");

  assert.doesNotMatch(projectExpandCss, /\[data-project-expand\]\s*\{[^}]*border-top:/, "no top divider above expanded body");
  assert.doesNotMatch(projectExpandCss, /\.pe-asks\s*\{[^}]*border-top:/, "no divider above inline asks");
  assert.doesNotMatch(projectExpandCss, /\.pe-sec\s*\+\s*\.pe-sec/, "no dividers between sections");
  assert.doesNotMatch(desktopCss, /\[data-detail-view="pathways"\][^}]*border-top:/, "no divider above Pathways");
});
