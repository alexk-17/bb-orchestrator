// Why: the phone drill-down gives shared parts a flat mode only the phone's step screens set. The owner's
// rule is that desktop and a narrow desktop window stay exactly as they are, so each shared part's desktop markup is
// pinned to what it drew before the phone screens existed. UPDATE_GOLDENS=1 rewrites them after a deliberate change.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import { action, card, presets, project, proof } from "./fixtures/drilldown.ts";
import { ownerQueue, projectReviews } from "../app/owner-queue.ts";

process.env.TZ = "UTC";
stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { CardView } = await importTsx<typeof import("../app/needs-you.tsx")>("app/needs-you.tsx");
const { DeliverableCard } = await importTsx<typeof import("../app/deliverables.tsx")>("app/deliverables.tsx");
const { OwnerActionList } = await importTsx<typeof import("../app/owner-actions.tsx")>("app/owner-actions.tsx");
const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
const { ProjectBook } = await importTsx<typeof import("../app/project-book.tsx")>("app/project-book.tsx");

const DIR = new URL("./fixtures/desktop-goldens/", import.meta.url);
const act = { answer() {}, defer() {}, bringBack() {}, secret() {} };
const NOW = Date.parse("2026-12-02T09:00:00.000Z");

function same(name: string, el: ReactElement) {
  const html = renderToStaticMarkup(el);
  const file = new URL(`${name}.html`, DIR);
  if (process.env.UPDATE_GOLDENS === "1" || !existsSync(file)) {
    mkdirSync(DIR, { recursive: true });
    writeFileSync(file, html);
  }
  assert.equal(html, readFileSync(file, "utf8"), `${name}: desktop markup changed`);
}

test("desktop: the ask card draws as before", () => {
  same("ask-card", h(CardView, { card, list: "cards", presets: [...presets], isArmed: true, act, mon: null }));
});

test("desktop: the deliverable card draws as before, with points and without", () => {
  for (const points of [true, false]) same(`proof-${points ? "short" : "whole"}`, h(DeliverableCard, { d: proof(points), refetchAll() {}, outputs: [], outputsAfter() {} }));
});

test("desktop: My actions draws as before", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  same("owner-actions", h(OwnerActionList, { actions: [action], check: () => true, isArmed: () => true, refetch() {} }));
});

test("desktop: a Projects row with an ask and a proof draws as before", () => {
  const needs = { cards: [card], deferred: [], interactions: [], actions: [action], presets: [...presets], triaging: [] };
  same("projects-row", h(MoveProjects, { projects: [project], queue: ownerQueue(needs as never), reviews: projectReviews([proof(true)]), needs: needs as never, now: NOW, cos: "CoS", picked: null, after() {}, openProject() {}, onPick() {} }));
  same("projects-row-open", h(MoveProjects, { projects: [project], queue: ownerQueue(needs as never), reviews: projectReviews([proof(true)]), needs: needs as never, now: NOW, cos: "CoS", picked: "kite", after() {}, openProject() {}, onPick() {} }));
});

test("desktop: the project book draws as before", () => {
  same("project-book", h(ProjectBook, { project, lanes: [], now: NOW, cards: [card], cos: "CoS", ownerName: "you", openCard() {}, askStatus: null, pinning: false, setPinning() {}, busy: false }));
});
