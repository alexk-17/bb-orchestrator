import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Projects } from "../contract.ts";
import type { OwnerAsk } from "../app/owner-queue.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });
const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
const project = {
  slug: "garden", lead: { address: "lead:garden", status: "idle", mon: "Ivysaur" }, status: null, monType: "grass",
} as Projects[number];
const props = {
  projects: [project], queue: [] as OwnerAsk[], reviews: [], now: 1, cos: "CoS", after() {}, openProject() {},
  picked: null, onPick() {}, mons: new Map([["lead:garden", { mon: "Sprout", dex: 2 }]]),
  accents: new Map([["garden", "grass"]]), scopeChildren: new Map(), onScope() {},
};
const draw = (overrides = {}) => renderToStaticMarkup(createElement(MoveProjects, { ...props, ...overrides }));

test("the closed project row uses the customized lead face", () => {
  assert.match(draw(), /data-mon="Sprout"/);
});

test("the lead face carries the project accent", () => {
  assert.match(draw(), /class="move-face" style="[^"]*--orch-project-accent:/);
});

test("each collapsed project has one lead input or its existing ask field", () => {
  const row = draw();
  assert.match(row, /<input[^>]*aria-label="Message to lead:garden"/);
  assert.match(row, /data-direct-send="garden"/);
  const card = { kind: "card", id: "d", at: 1, project: "garden", title: "Choose a path", card: { statusAsk: true, id: "d", rev: 1 } };
  const ask = draw({ queue: [card] });
  assert.equal((ask.match(/<(?:textarea|input)\b/g) ?? []).length, 1);
  assert.match(ask, /Reply to the status ask/);
});

test("open scoping tasks can be reached directly from a collapsed project", () => {
  const row = draw({ scopeChildren: new Map([["garden", [{ entry: { key: "garden/trails", slug: "garden", task: { id: "trails", name: "Trail map" } }, waiting: 2, deliverables: 1 }]]]) });
  assert.match(row, /Open Scope/);
  assert.match(row, /Trail map/);
  assert.match(row, /2 waiting in Scope/);
});
