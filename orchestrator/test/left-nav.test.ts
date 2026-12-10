import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { navOf } from "../app/nav.ts";

const visible = [
  { id: "home", label: "Home" },
  { id: "chat", label: "Chat" },
  { id: "projects", label: "Projects" },
  { id: "open-prs", label: "Open PRs" },
  { id: "multiplayer", label: "Multiplayer" },
  { id: "coderabbit", label: "CodeRabbit" },
  { id: "settings", label: "Settings" },
  { id: "board", label: "Activity" },
];

test("a Reviews section in use is its own Sidebar item under Reviews; unused ones stay out of the sidebar", () => {
  const nav = navOf(visible, new Set(["multiplayer"]));
  assert.deepEqual(nav.sections["open-prs"]?.map((s) => s.label), ["Multiplayer"]);
  assert.ok(!nav.bottom.some((t) => t.id === "coderabbit"));
  assert.ok(!nav.addons.some((t) => t.id === "coderabbit"));
});

test("the phone's rows don't grow: sections are not place sub-pages", () => {
  const nav = navOf(visible, new Set(["multiplayer", "coderabbit"]));
  assert.deepEqual(nav.watch.find((m) => m.id === "open-prs")?.subs, []);
});

test("no tab strip; the Sidebar opens by default with Watch and bottom groups and every entry has an icon", () => {
  const app = readFileSync(new URL("../app.tsx", import.meta.url), "utf8");
  const nav = readFileSync(new URL("../app/page-nav.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(app, /TopTabs|data-top-tabs/);
  assert.match(app, /fine: loadRail\(undefined, false\)/);
  assert.match(nav, /data-nav-group="main"/);
  assert.match(nav, /data-nav-group="watch"/);
  assert.match(nav, /data-nav-group="bottom"/);
  assert.doesNotMatch(nav, /ToolsMenu/);
  assert.match(nav, /\{ICONS\[item\.id\]\}/);
  const iconsBlock = nav.match(/export const ICONS:[\s\S]*?\n\};/)?.[0] ?? "";
  for (const id of ["projects", "deliverables", "chat", "alerts", "open-prs", "board", "cloud", "gameboy", "settings", "how-it-works", "more"]) {
    const keyRe = new RegExp(`(?:^|\\s)(?:"${id}"|${id}):\\s*<[A-Z]`);
    assert.match(iconsBlock, keyRe, `ICONS must define an icon for ${id}`);
  }
});
