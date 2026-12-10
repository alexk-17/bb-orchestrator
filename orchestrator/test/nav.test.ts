import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MAIN, SECTIONS, WATCH, navOf, placeOf } from "../app/nav.ts";
import { showStartHere, startSteps } from "../app/start-steps.ts";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const app = src("app.tsx");
const pageNav = src("app/page-nav.tsx");
const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
const ALL = ["alerts", "deliverables", "chat", "projects", "open-prs", "multiplayer", "coderabbit", "cloud", "gameboy", "settings", "board"].map((id) => ({ id, label: id === "board" ? "Activity" : id === "settings" ? "Settings" : id }));

test("desktop sidebar has 8 entries in 3 fixed groups and phone has a 4-slot bar with More", () => {
  assert.deepEqual(ids(MAIN), ["projects", "deliverables", "chat"]);
  assert.deepEqual(MAIN.map((m) => m.label), ["Projects", "Delivered", "Chat"]);
  assert.deepEqual(ids(WATCH), ["alerts", "open-prs", "board"]);
  assert.deepEqual(WATCH.map((w) => w.label), ["Alerts", "Reviews", "Activity"]);
  const nav = navOf(ALL, new Set());
  assert.deepEqual(ids(nav.bottom), ["settings", "how-it-works"]);
  assert.deepEqual(ids(nav.addons), []);
  assert.equal(nav.main.length + nav.watch.length + nav.bottom.length, 8);
  const bar = pageNav.slice(pageNav.indexOf("export function BottomBar("), pageNav.indexOf("export function PlaceLinks("));
  assert.match(bar, /className="grid shrink-0 grid-cols-4 border-t/);
  assert.deepEqual([...bar.matchAll(/\{ id: "(\w+)", label: "([^"]+)", icon:/g)].map((m) => m[2]), ["Projects", "Delivered", "Chat"]);
  assert.match(bar, /data-nav="more"/);
});

test("every page is reachable when add-ons are enabled", () => {
  const nav = navOf(ALL, new Set(["multiplayer", "coderabbit", "cloud", "gameboy"]));
  const reachable = new Set([
    ...ids(nav.main),
    ...nav.main.flatMap((m) => ids(m.subs)),
    ...ids(nav.watch),
    ...ids(nav.addons),
    ...ids(nav.bottom),
    ...Object.keys(SECTIONS),
  ]);
  for (const v of ALL) assert.ok(reachable.has(v.id), `${v.id} is reachable`);
  assert.ok(reachable.has("how-it-works"));
});

test("unused add-ons stay out of the sidebar; Set up entries moved to Settings Add-ons and How it works", () => {
  const nav = navOf(ALL, new Set());
  assert.deepEqual(ids(nav.watch.find((m) => m.id === "open-prs")!.subs), [], "Reviews has no unused boards");
  assert.deepEqual(ids(nav.addons), [], "Cloud and Game Boy stay off by default");
  assert.deepEqual(ids(nav.bottom), ["settings", "how-it-works"]);
  assert.equal(nav.sections["open-prs"], undefined);
  const used = navOf(ALL, new Set(["multiplayer", "cloud"]));
  assert.deepEqual(ids(used.sections["open-prs"] ?? []), ["multiplayer"]);
  assert.deepEqual(ids(used.addons), ["cloud"]);
  assert.equal(SECTIONS.multiplayer, "open-prs");
});

test("a page hidden by hiddenTabs leaves the nav; the core places stay", () => {
  const nav = navOf(ALL.filter((v) => v.id !== "settings" && v.id !== "board"), new Set());
  assert.ok(!ids(nav.bottom).includes("settings"));
  assert.ok(ids(nav.bottom).includes("how-it-works"));
  assert.ok(!ids(nav.watch).includes("board"));
  assert.deepEqual(ids(nav.main), ["projects", "deliverables", "chat"]);
});

test("placeOf maps sub-pages to their place and keeps Watch/Set-up items distinct from the main phone bar", () => {
  assert.equal(placeOf("needs-you"), "projects");
  assert.equal(placeOf("multiplayer"), "open-prs");
  assert.equal(placeOf("settings"), "settings");
  assert.equal(placeOf("chat"), "chat");
  assert.equal(placeOf("alerts"), "alerts");
});

test("Start here follows setup order and gates actions on the relevant read", () => {
  const byId = (steps: ReturnType<typeof startSteps>) => Object.fromEntries(steps.map((step) => [step.id, step]));
  const empty = startSteps(undefined, undefined);
  assert.deepEqual(empty.map((step) => step.id), ["agents", "project", "lead", "verify", "home"]);
  assert.deepEqual(empty.map((step) => step.done), [false, false, false, false, false]);
  assert.deepEqual(byId(empty).agents?.actions, ["start-cos", "start-steward"]);
  assert.deepEqual(byId(empty).project?.actions, [false, "prompts"]);
  assert.deepEqual(byId(empty).lead?.actions, [false]);

  const cos = { address: "cos", status: "idle" };
  const steward = { address: "steward", status: "active" };
  const oneAgent = byId(startSteps([cos], []));
  assert.equal(oneAgent.agents?.done, false);
  assert.deepEqual(oneAgent.agents?.actions, [false, "start-steward"]);
  assert.deepEqual(oneAgent.project?.actions, ["chat", "prompts"]);

  const project = { archivedAt: null, lead: null };
  const created = byId(startSteps([cos, steward], [project]));
  assert.equal(created.agents?.done, true);
  assert.equal(created.project?.done, true);
  assert.equal(created.lead?.done, false);
  assert.deepEqual(created.lead?.actions, ["projects"]);

  const lead = { address: "lead:example", status: "idle", threadId: "lead", mon: null };
  assert.equal(byId(startSteps([cos, steward], [{ ...project, lead }])).lead?.done, true);
  assert.equal(byId(startSteps([cos, steward], [{ ...project, lead: { ...lead, status: "archived" } }])).lead?.done, false);
  const archived = byId(startSteps([{ ...cos, status: "archived" }], [{ ...project, lead, archivedAt: 1 }]));
  assert.equal(archived.agents?.done, false);
  assert.equal(archived.project?.done, false);
  assert.equal(archived.lead?.done, false);
  const emptyNeeds = { deferred: [], triaging: [], actions: [] };
  assert.equal(showStartHere(undefined, 0, emptyNeeds), false);
  assert.equal(showStartHere([], 0, undefined), false);
  assert.equal(showStartHere([], 0, emptyNeeds), true);
  assert.equal(showStartHere([], 1, emptyNeeds), false);
  assert.equal(showStartHere([{}], 0, emptyNeeds), false);
  assert.equal(showStartHere([], 0, { ...emptyNeeds, deferred: [{} as never] }), false);
  assert.equal(showStartHere([], 0, { ...emptyNeeds, triaging: [{} as never] }), false);
  assert.equal(showStartHere([], 0, { ...emptyNeeds, actions: [{ state: "agent" } as never] }), false);
  assert.match(app, /showStartHere\(projects\.data, queue\.length, needs\.data\)/);
  assert.match(app, /method: "projects", input: null, enabled: readProjects/);
  assert.match(app, /if \(l\.readProjects && touches\(n, "projects"\)\) void l\.projects\.refetch\(\);/);
});

test("VoiceMic is mounted in Chat and Alerts, and draws nothing while voice mode is off", () => {
  assert.match(src("app/alerts.tsx"), /<VoiceMic \/>/);
  assert.match(src("app/cos-chat.tsx"), /<VoiceMic \/>/);
  assert.match(src("voice/app/voice-mic.tsx"), /if \(!enabled\) return null;/);
});

test("the bottom bar steps aside while an item is open full screen; More is a full page with Watch and Set up groups", () => {
  assert.match(app, /const phoneNav = compact && !itemOpen\.current\.has\(layout\.focus\);/);
  assert.match(app, /onItemOpen=\{onItemOpen\(id\)\}/);
  assert.match(app, /\{phoneNav \? <BottomBar /);
  assert.match(app, /experimental_usePageTitle: usePageTitle,/);
  assert.doesNotMatch(app, /headerContent:|function PhoneTools\(/);
  assert.match(pageNav, /export function MorePage\(/);
  assert.match(pageNav, /data-nav="more"[\s\S]*onClick=\{\(\) => onGo\("more"\)\}/);
  assert.match(app, /case "more":\s*return <MorePage /);
  assert.match(pageNav, /data-more-page=""/);
});

test("on a phone a place's pages sit in a row atop its page", () => {
  assert.match(app, /\{phoneNav \? <PlaceLinks nav=\{nav\} view=\{focusedView\} onGo=\{go\} \/> : null\}/);
  assert.match(pageNav, /if \(!place \|\| !place\.subs\.length\) return null;/);
});
