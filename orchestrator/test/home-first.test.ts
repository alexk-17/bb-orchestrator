import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RENAMED_VIEWS, land, panes, single, split, type Layout } from "../app/layout.ts";
import { MAIN, WATCH } from "../app/nav.ts";
import { fromPath, rootOf, toPath } from "../app/route.ts";

const app = readFileSync(new URL("../app.tsx", import.meta.url), "utf8");
const VIEWS = [
  { id: "alerts", subPath: "alerts" },
  { id: "projects", subPath: "projects" },
  { id: "chat", subPath: "chat" },
];
const viewFor = (subPath: string) => fromPath(subPath, VIEWS).view;

test("the bare page and unknown sub-paths open Projects", () => {
  assert.equal(viewFor(""), "projects");
  assert.equal(viewFor("no-such-tab"), "projects");
  assert.equal(viewFor("feed"), "projects");
  assert.equal(viewFor("alerts"), "alerts");
  assert.equal(viewFor("deliverables"), "deliverables");
  assert.equal(viewFor("projects/kite"), "projects");
  assert.equal(viewFor("needs-you"), "projects");
});

test("old view ids redirect through RENAMED_VIEWS", () => {
  for (const [old, now] of Object.entries(RENAMED_VIEWS)) assert.equal(viewFor(old), now, old);
  assert.equal(viewFor("outputs"), "deliverables");
  assert.equal(viewFor("agents"), "projects");
  assert.equal(viewFor("feed"), "projects");
  assert.equal(viewFor("home"), "projects");
});

test("a link to Alerts focuses a pane already on Alerts rather than drawing it twice", () => {
  const two: Layout = split(single(rootOf("projects"), "a"), "a", "row", rootOf("alerts"));
  const alertsId = panes(two.root).find((p) => p.route.view === "alerts")!.id;
  const opened = land({ ...two, focus: "a" }, rootOf("alerts"), VIEWS).layout;
  assert.equal(opened.focus, alertsId);
  assert.deepEqual(panes(opened.root).map((p) => p.route.view), ["projects", "alerts"]);
});

test("with no pane on Alerts, the focused pane switches to it", () => {
  const opened = land(single(rootOf("projects"), "a"), rootOf("alerts"), VIEWS).layout;
  assert.deepEqual(panes(opened.root).map((p) => p.route.view), ["alerts"]);
  const same = single(rootOf("alerts"), "a");
  assert.equal(land(same, rootOf("alerts"), VIEWS).layout, same);
});

test("a restored layout keeps its focused pane when the bare page loads", () => {
  assert.match(app, /VIEWS = \[\s*(?:\/\/[^\n]*\n\s*)*\{ id: "alerts", subPath: "alerts", label: "Alerts" \},/);
  assert.equal(RENAMED_VIEWS.feed, "projects");
  assert.equal(RENAMED_VIEWS.home, "projects");
  assert.match(app, /lay\.current = subPath === "" \? saved : land\(saved, fromPath\(subPath, VIEWS\), VIEWS\)\.layout;/);
  assert.match(app, /landed\.current = restored !== null \|\| subPath !== ""/);
  assert.doesNotMatch(app, /phoneFirst/);
  assert.equal(fromPath("", VIEWS).view, "projects");
});

test("Alerts has its own nav entry and route, without tab strips or Feed", () => {
  const alerts = readFileSync(new URL("../app/alerts.tsx", import.meta.url), "utf8");
  const nav = readFileSync(new URL("../app/page-nav.tsx", import.meta.url), "utf8");
  assert.ok(WATCH.some((x) => x.id === "alerts" && x.label === "Alerts"));
  assert.ok(!MAIN.some((x) => x.id === "home" || x.label === "Feed"));
  assert.doesNotMatch(app, /id:\s*"home"/);
  assert.doesNotMatch(nav, /HOME_FILTERS|data-feed-filter|label:\s*"Feed"/);
  assert.deepEqual(fromPath("alerts", VIEWS), rootOf("alerts"));
  assert.equal(toPath(rootOf("alerts"), VIEWS), "alerts");
  assert.deepEqual(fromPath("alerts/board%3A1", VIEWS), { view: "alerts", path: [], params: { item: "board:1" } });
  assert.equal(toPath({ view: "alerts", path: [], params: { item: "board:1" } }, VIEWS), "alerts/board%3A1");
  assert.doesNotMatch(alerts, /role="tablist"|role="tab"/);
  assert.doesNotMatch(alerts, /<Tabs |\{tabs\}/);
});
