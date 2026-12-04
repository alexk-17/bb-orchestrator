// Why: Home first step 2 (2026-11-20) puts the page's whole navigation in one Sidebar (web) and a 4-item bar (phone); nothing may become unreachable.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FOLDED, MAIN, SECTIONS, navOf, placeOf } from "../app/nav.ts";
import { setupLanding, startSteps } from "../app/start-steps.ts";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const app = src("app.tsx");
const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);
const ALL = ["home", "deliverables", "needs-you", "chat", "projects", "open-prs", "multiplayer", "coderabbit", "cloud", "gameboy", "rules", "board"].map((id) => ({ id, label: id }));

test("four places, in order, on the web; the phone's bar leads with Needs you and Delivered (the owner, 2026-11-21)", () => {
  assert.deepEqual(ids(MAIN), ["home", "chat", "projects", "open-prs"]);
  assert.deepEqual(MAIN.map((m) => m.label), ["Home", "Chat", "Projects", "Reviews"]);
  // "mostly you're still living in 'needs you' and 'delivered'": they come first, the feed and the rest behind More
  const bar = src("app/page-nav.tsx").slice(src("app/page-nav.tsx").indexOf("export function BottomBar("), src("app/page-nav.tsx").indexOf("/** A phone has no Sidebar"));
  assert.match(bar, /className="grid shrink-0 grid-cols-5 border-t/);
  assert.deepEqual([...bar.matchAll(/\{ id: "(\w+)", label: "([^"]+)", icon:/g)].map((m) => m[2]), ["Needs you", "Delivered", "Projects", "Chat"]);
  assert.match(bar, /data-nav="more"/);
});

test("every page the strip had is still in the nav: a place, a sub-item, a Home filter or a place's section (step 3), or a Tool", () => {
  const nav = navOf(ALL, new Set(["multiplayer", "coderabbit", "cloud", "gameboy"]));
  const reachable = new Set([...ids(nav.main), ...nav.main.flatMap((m) => ids(m.subs)), ...ids(nav.tools), ...Object.values(FOLDED), ...Object.keys(SECTIONS)]);
  for (const v of ALL) assert.ok(reachable.has(v.id), `${v.id} is reachable`);
  assert.ok(reachable.has("how-it-works"));
});

test("unused tabs are not sub-items; Tools offers Set up instead, and Cloud and Game Boy only when on", () => {
  const nav = navOf(ALL, new Set());
  assert.deepEqual(ids(nav.main.find((m) => m.id === "open-prs")!.subs), [], "Reviews has no unused boards");
  assert.deepEqual(ids(nav.tools), ["rules", "board", "how-it-works", "multiplayer", "coderabbit"]);
  assert.deepEqual(nav.tools.slice(-2).map((t) => t.label), ["Set up Multiplayer", "Set up CodeRabbit"]);
  const used = navOf(ALL, new Set(["multiplayer"]));
  assert.deepEqual(ids(used.main.find((m) => m.id === "open-prs")!.subs), [], "once used it is a section of Reviews (step 3), not a sub-item");
  assert.equal(SECTIONS.multiplayer, "open-prs");
  assert.ok(!ids(used.tools).includes("multiplayer"));
});

test("a page hidden by hiddenTabs (not in the shown views) leaves the nav; the four places stay", () => {
  const nav = navOf(ALL.filter((v) => v.id !== "rules" && v.id !== "deliverables"), new Set());
  assert.ok(!ids(nav.tools).includes("rules"));
  assert.ok(!ids(nav.main.find((m) => m.id === "home")!.subs).includes("deliverables"));
  assert.deepEqual(ids(nav.main), ["home", "chat", "projects", "open-prs"]);
});

test("the active place: a sub-page lights its place on the phone's bar; a Tool lights Tools", () => {
  assert.equal(placeOf("needs-you"), "home");
  assert.equal(placeOf("multiplayer"), "open-prs");
  assert.equal(placeOf("rules"), "tools");
  assert.equal(placeOf("chat"), "chat");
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
  assert.match(src("app/feed.tsx"), /filter === "all" \? \(\s*<StartHere /);
  assert.match(app, /const readProjects = shown\.has\("projects"\) \|\| setupVisible;/);
  assert.match(app, /method: "projects", input: null, enabled: readProjects/);
  assert.match(app, /if \(l\.readProjects && touches\(n, "projects"\)\) void l\.projects\.refetch\(\);/);
});

test("the mic sits in Home's header, and draws nothing while voice mode is off", () => {
  const feed = src("app/feed.tsx");
  const header = feed.slice(feed.indexOf("const header = alone"), feed.indexOf("const list = ("));
  assert.equal(header.match(/<VoiceMic \/>/g)?.length, 2, "Home's header (web and phone), and an empty Home's");
  assert.match(src("voice/app/voice-mic.tsx"), /if \(!enabled\) return null;/);
});

test("the bottom bar and the pages row step aside while an item is open full screen (card-390); the title bar names the place; Tools moved into the bar's More (2026-11-21)", () => {
  assert.match(app, /const phoneNav = compact && !itemOpen\.current\.has\(layout\.focus\);/, "an item open in the focused pane");
  assert.match(app, /onItemOpen=\{onItemOpen\(id\)\}/, "each Home pane says whether its own item is open");
  assert.match(app, /\{phoneNav \? <BottomBar /);
  assert.match(app, /experimental_usePageTitle: usePageTitle,/);
  assert.doesNotMatch(app, /headerContent:|function PhoneTools\(/, "the gear crowded bb's title bar at 360 px; Tools are in More");
  assert.match(src("app/page-nav.tsx"), /<ToolsMenu\s+tools=\{nav\.tools\}\s+more=\{phoneMore\(nav\)\}/, "More holds the feed, Alerts, Reviews and Tools");
});

test("on a phone a place's pages sit in a row atop its page (the lead's call)", () => {
  assert.match(app, /\{phoneNav \? <PlaceLinks nav=\{nav\} view=\{focusedView\} onGo=\{go\} \/> : null\}/);
  assert.match(src("app/page-nav.tsx"), /if \(!place \|\| !place\.subs\.length\) return null;/, "a place with no pages draws no row");
});

test("an empty phone feed opens the walkthrough; a populated feed opens Needs you", () => {
  assert.equal(setupLanding(undefined), null);
  assert.equal(setupLanding({ posts: [] }), "all");
  assert.equal(setupLanding({ posts: [{} as never] }), "needs");
  assert.match(app, /if \(landed\.current \|\| !compact\) return;/);
  assert.match(app, /if \(hereRef\.current !== ""\) \{\s*landed\.current = true;\s*return;/);
  assert.match(app, /const route = filterRoute\(landing\);\s*if \(p && !samePlace\(p\.route, route, VIEWS\)\) act\(p\.id, route, "replace"\);/);
  assert.match(app, /const focusPane = \(id: string\) => \{\s*if \([^\n]+\) return;\s*landed\.current = true;/);
  assert.match(app, /if \(!from\) return;\s*landed\.current = true;\s*commit\(setRoute/);
});
