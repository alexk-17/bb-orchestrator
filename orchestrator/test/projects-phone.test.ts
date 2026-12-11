// Why: the owner on the phone's Projects view (2026-11-20): "way too much empty space", and two stacked tab rows are "so
// confusing". Scope and Pathways folded into Projects (build plan step 3), so the page has
// one row of tabs, a phone's tapped project opens its own page, and old links and saved panes still land somewhere real.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { RENAMED_VIEWS, parse } from "../app/layout.ts";
import { fromPath, toPath } from "../app/route.ts";
import { SUBS, navOf } from "../app/nav.ts";
import { PHONE_QUERY } from "../app/phone.ts";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const fn = (s: string, name: string) => s.slice(s.indexOf(`function ${name}(`), s.indexOf("\n}\n", s.indexOf(`function ${name}(`)));
const VIEWS = [
  { id: "home", subPath: "" },
  { id: "projects", subPath: "projects" },
  { id: "board", subPath: "board" },
];

test("Projects has no pages row: no sub-pages, so a phone shows only its filter row under bb's header", () => {
  assert.equal(SUBS.projects, undefined, "a sub-page here would draw the pages row above the filters again");
  const nav = navOf(["home", "chat", "projects", "open-prs"].map((id) => ({ id, label: id })), new Set());
  assert.deepEqual(nav.main.find((m) => m.id === "projects")!.subs, []);
  const app = src("app.tsx");
  assert.doesNotMatch(app, /id: "scope", subPath: "scope"/, "Scope is no view of its own");
  assert.doesNotMatch(app, /id: "pathways", subPath: "pathways"/, "Pathways is no view of its own");
});

test("old Scope and Pathways links and saved panes open Projects", () => {
  assert.equal(RENAMED_VIEWS.scope, "projects");
  assert.equal(RENAMED_VIEWS.pathways, "projects");
  for (const p of ["scope", "scope/kite", "pathways", "pathways/kite"]) assert.equal(fromPath(p, VIEWS).view, "projects", p);
  assert.deepEqual(fromPath("pathways/kite", VIEWS).path, ["kite"], "a Pathways link opens that project's page, which holds Pathways");
  assert.deepEqual(fromPath("scope/kite%2Fst-1a2b", VIEWS), { view: "projects", path: [], params: {} });
  assert.deepEqual(fromPath("scope", VIEWS), { view: "projects", path: [], params: {} });
  assert.deepEqual(fromPath("scope/%E0%A4%A", VIEWS), { view: "projects", path: [], params: {} });
  assert.equal(toPath({ view: "projects", path: ["kite"], params: {} }, VIEWS), "projects/kite");
  const saved = parse({ root: { kind: "pane", id: "p1", view: "scope" }, focus: "p1" }, VIEWS);
  assert.equal(saved && saved.root.kind === "pane" ? saved.root.route.view : null, "projects", "a saved Scope pane keeps its place");
});

test("a scoping card stays reachable: opening it lands on Projects with its item open", () => {
  const app = src("app.tsx");
  const open = app.slice(app.indexOf("const openCard = "), app.indexOf("const render = "));
  assert.match(open, /act\(lay\.current!\.focus, \{ view: "projects", path: \[\], params: id \? \{ item: id \} : \{\} \}, "push"\)/, "opens the item in Projects");
  assert.match(app, /const badges = tabBadges\(phone, queue, reviews, needs\.data, reviewCount\)/);
  assert.equal(PHONE_QUERY, "(max-width: 767px) and (pointer: coarse)", "bb's own touch-phone layout (spec.md)");
  assert.match(src("app/pathways.tsx"), /\{fold\.mounted \? \(\s*<div className="orch-fold-inner">\s*<PathwaysSection /);
  assert.match(src("app/panes.tsx"), /"px-4 pt-4 \[--orch-pane-pad:1rem\]"/, "the pane's one gutter");
});
