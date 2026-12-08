import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Agents, Projects } from "../contract.ts";
import type { OwnerAsk } from "../app/owner-queue.ts";
import { rowIconCss } from "../app/faces.ts";
import { sectionCss } from "../app/accent.ts";
import { sectionTitle } from "../core/model.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });
const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");

type Lead = Agents[number];
const vesna = { name: "Vesna", title: "Pilot", image: "https://personas.example.test/vesna.png", credit: null, team: [], partner: null };
const orrin = { name: "Orrin", title: "Harbormaster", image: "https://personas.example.test/orrin.png", credit: null, team: [], partner: "Rayquaza" };

// the projects RPC's lead and the board's agent carry only the base Pokémon: a row reading them drifts from the sidebar
function setup(lead: Partial<Lead>) {
  const row = { threadId: "TL", address: "lead:garden", role: "lead", project: "garden", monType: null, mon: null, form: null, formDex: null, persona: null, ...lead } as Lead;
  const project = { slug: "garden", lead: { address: row.address, threadId: row.threadId, status: "idle", mon: row.mon, persona: row.persona }, status: null, monType: row.monType } as Projects[number];
  const props = {
    projects: [project], queue: [] as OwnerAsk[], reviews: [], now: 1, cos: "CoS", after() {}, openProject() {},
    picked: null, onPick() {}, scopeChildren: new Map(), onScope() {}, roster: [row],
    mons: new Map([[row.address, { mon: row.mon, dex: null, persona: row.persona }]]),
    accents: new Map(row.monType ? [["garden", row.monType]] : []),
  };
  return { row, html: renderToStaticMarkup(createElement(MoveProjects, props as never)) };
}

const urls = (s: string) => [...s.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]).sort();
const face = (html: string) => html.match(/<span class="move-face"[^>]*>([\s\S]*?)<\/span><span class="min-w-0">/)?.[0] ?? null;
const srcs = (html: string) => [...(face(html) ?? "").matchAll(/<img[^>]* src="([^"]+)"/g)].map((m) => m[1]!.replaceAll("&amp;", "&")).sort();

test("Pokémon on, an evolved lead: the row draws the form the sidebar draws, not the base Pokémon", () => {
  const { row, html } = setup({ mon: "Bulbasaur", form: "Ivysaur", formDex: 2, monType: "grass" });
  const sidebar = urls(rowIconCss([row]).join("\n"));
  assert.equal(sidebar.length, 1);
  assert.deepEqual(srcs(html), sidebar, "a base-form row beside an evolved sidebar icon reads as two different leads");
});

test("a persona pack: the row draws the person the sidebar draws", () => {
  const { row, html } = setup({ persona: vesna, monType: "grass" });
  assert.deepEqual(srcs(html), urls(rowIconCss([row]).join("\n")));
});

test("a persona with a partner: the row draws the person and the partner, as the sidebar does", () => {
  const { row, html } = setup({ mon: "Rayquaza", form: "Rayquaza", formDex: 384, persona: orrin, monType: "dragon" });
  const sidebar = urls(rowIconCss([row]).join("\n"));
  assert.equal(sidebar.length, 2);
  assert.deepEqual(srcs(html), sidebar);
});

test("Pokémon off: no face at all, so a row never shows a face the user didn't set", () => {
  const { row, html } = setup({});
  assert.deepEqual(rowIconCss([row]), [], "the sidebar keeps bb's own icon");
  assert.equal(face(html), null, "no face element and no backplate");
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /data-slot="avatar/, "no letter tile");
  assert.match(html, /<button[^>]*class="[^"]*move-name[^"]*"[^>]*><span class="min-w-0">garden<\/span><\/button>/, "the name alone, where it sat before faces");
});

test("the backplate is the project's sidebar section colour", () => {
  for (const monType of ["grass", "fire", null]) {
    const { row, html } = setup({ mon: "Bulbasaur", form: "Ivysaur", formDex: 2, monType });
    const title = `span[title="${sectionTitle("garden")}"]) > [data-sidebar="group-label"] span[title] { color: `;
    const section = sectionCss([row]).find((l) => l.includes(title))?.split(title)[1]?.split(";")[0];
    assert.ok(section);
    assert.match(face(html) ?? "", new RegExp(`style="--orch-project-accent:${section!.replace(/[()]/g, "\\$&")}[;"]`));
  }
});

const plain = setup({}).html;
const draw = (overrides = {}) => renderToStaticMarkup(createElement(MoveProjects, { ...setupProps(), ...overrides } as never));
function setupProps() {
  const project = { slug: "garden", lead: { address: "lead:garden", threadId: "TL", status: "idle", mon: null }, status: null, monType: null } as Projects[number];
  return { projects: [project], queue: [] as OwnerAsk[], reviews: [], now: 1, cos: "CoS", after() {}, openProject() {}, picked: null, onPick() {}, scopeChildren: new Map(), onScope() {}, roster: [] };
}

test("each collapsed project has one lead input or its existing ask field", () => {
  assert.match(plain, /<input[^>]*aria-label="Message to lead:garden"/);
  assert.match(plain, /data-direct-send="garden"/);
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
