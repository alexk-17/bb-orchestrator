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
    picked: null, onPick() {}, roster: [row],
    mons: new Map([[row.address, { mon: row.mon, dex: null, persona: row.persona }]]),
    accents: new Map(row.monType ? [["garden", row.monType]] : []),
  };
  return { row, html: renderToStaticMarkup(createElement(MoveProjects, props as never)) };
}

const urls = (s: string) => [...s.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]).sort();
const face = (html: string) => html.match(/<span class="move-face"[^>]*>([\s\S]*?)<\/span>(?=<div class="p-title-wrap">|<span class="min-w-0">)/)?.[0] ?? null;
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

test("Pokémon off: desktop and phone both render the monogram tile without images", () => {
  const { row, html } = setup({});
  assert.deepEqual(rowIconCss([row]), [], "the sidebar keeps bb's own icon");
  assert.doesNotMatch(html, /<img/);
  assert.match(face(html) ?? "", />GA</);
  const phoneHtml = draw({ phone: true, roster: [row] });
  assert.match(face(phoneHtml) ?? "", />GA</);
  assert.doesNotMatch(phoneHtml, /<img/);
  assert.match(phoneHtml, /data-move-row="garden"/);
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
  return { projects: [project], queue: [] as OwnerAsk[], reviews: [], now: 1, cos: "CoS", after() {}, openProject() {}, picked: null, onPick() {}, roster: [] };
}

test("desktop and phone cards drop repeated inline row composers in favour of Talk to lead", () => {
  assert.doesNotMatch(plain, /<input[^>]*aria-label="Message to lead:garden"/);
  assert.match(plain, /data-talk="garden"/);
  const phoneAsk = draw({ phone: true, queue: [{ kind: "card", id: "d", at: 1, project: "garden", title: "Choose a path", card: { statusAsk: true, id: "d", rev: 1, options: [], blocks: [], prs: [] } }] });
  assert.match(phoneAsk, /data-ask-item="d"/, "a phone status ask renders in Needs a word");
  assert.match(phoneAsk, /data-talk="garden"/);
});

test("open scoping tasks render on the project card without an Open Scope button", () => {
  const project = {
    slug: "garden",
    mode: "scoping",
    lead: { address: "lead:garden", threadId: "TL", status: "idle", mon: null },
    status: null,
    monType: null,
    tasks: [{ id: "trails", name: "Trail map", planner: null }],
  } as Projects[number];
  const scope = {
    projects: [{
      slug: "garden",
      mode: "scoping",
      lead: { address: "lead:garden", threadId: "TL", status: "idle", mon: null },
      tasks: [{ id: "trails", name: "Trail map", openedAt: 1, planner: null }],
      cards: [{
        id: "d-trail",
        rev: 1,
        project: "garden",
        asker: "lead:garden",
        origin: "lead:garden",
        title: "Pick trail route?",
        question: "Pick trail route?",
        context: "",
        options: [{ id: "1", label: "North", detail: "", recommended: true }],
        allowText: true,
        askedAt: new Date(1).toISOString(),
        escalated: false,
        merge: false,
        deferredUntil: null,
        deferred: false,
        returnedAt: null,
        blocks: [],
        prs: [],
        scopeTask: "trails",
      }],
    }],
  };
  const row = draw({ projects: [project], scope });
  assert.doesNotMatch(row, /Open Scope/);
  assert.match(row, /data-project-scoping="garden"/);
  assert.match(row, /Trail map/);
});

test("an agent prompt, rule offer and open action are reachable with or without a project on phone", () => {
  const prompt = {kind: "interaction", id: "permission", title: "Allow the simulator?", prompt: {id: "permission", threadId: "worker", address: "thread:garden:1", title: "Allow the simulator?", questions: []}};
  const action = {kind: "action", id: "booking", title: "Confirm the room", action: { id: "booking", rev: 1, state: "requested", requester: "steward", project: "", title: "Confirm the room", updated: 1 }};
  const rule = {kind: "card", id: "offer", title: "Make this a rule?", card: {id: "offer", rev: 1, title: "Make this a rule?", question: "Make this a rule?", origin: "cos", asker: "cos", options: [], blocks: [], prs: [], askedAt: new Date(0).toISOString()}};
  for (const item of [prompt, action, rule]) {
    const grouped = draw({phone: true, queue: [{...item, project: "garden", at: 1}]});
    assert.ok(grouped.includes(`data-ask-item="${item.id}"`), "rendered in collapsible Needs a word");
    const other = draw({phone: true, queue: [{...item, project: null, at: 1}]});
    assert.ok(other.includes(`data-ask-item="${item.id}"`), "loose item rendered in Needs a word");
    assert.ok(other.includes("No project"), "loose item grouped under No project");
    assert.ok(other.includes(item.title));
  }
});

test("on a phone Projects renders the single-column desktop view with collapsible Needs a word and Talk to lead", () => {
  const phone = draw({ phone: true });
  assert.doesNotMatch(phone, /<(?:input|textarea)\b/, "no inline row composer");
  assert.match(phone, /data-desktop-projects=""/);
  assert.doesNotMatch(phone, /data-wide="true"/);
  assert.match(phone, /data-needs-section-toggle=""/);
  assert.match(phone, /data-talk="garden"/);
  assert.match(draw({ phone: false }), /data-talk="garden"/);
});
