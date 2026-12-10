import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { navOf } from "../app/nav.ts";
import { matching, pickerRowsOf } from "../app/picker-rows.ts";

const ALL = ["alerts", "deliverables", "needs-you", "chat", "projects", "open-prs", "multiplayer", "coderabbit", "cloud", "gameboy", "settings", "board"].map((id) => ({ id, label: id === "board" ? "Activity" : id === "settings" ? "Settings" : id }));
const ICONS = {
  deliverables: "D",
  alerts: "A",
  chat: "C",
  projects: "P",
  "open-prs": "R",
  board: "B",
  settings: "S",
  "how-it-works": "G",
  cloud: "L",
  gameboy: "M",
};
const rows = pickerRowsOf(navOf(ALL, new Set()), ICONS);
const ids = (xs: readonly { id: string }[]) => xs.map((x) => x.id);

test("every Sidebar item is a row with an icon in its fixed group order", () => {
  assert.deepEqual(rows.main.map((r) => r.label), ["Projects", "Delivered", "Chat", "Alerts", "Reviews", "Activity"]);
  assert.deepEqual(rows.main.map((r) => r.icon), ["P", "D", "C", "A", "R", "B"]);
  assert.deepEqual(ids(rows.tools), ["settings", "how-it-works"]);
  assert.deepEqual(rows.tools.map((r) => r.icon), ["S", "G"]);
  const used = pickerRowsOf(navOf(ALL, new Set(["multiplayer", "cloud"])), ICONS);
  assert.deepEqual(ids(used.main), ["projects", "deliverables", "chat", "alerts", "open-prs", "multiplayer", "board"]);
  assert.deepEqual(ids(used.tools), ["cloud", "settings", "how-it-works"]);
  const app = readFileSync(new URL("../app.tsx", import.meta.url), "utf8");
  assert.match(app, /pickerRowsOf\(nav, ICONS\)/);
});

test("Alerts is a top-level Watch row and matches on its label; Feed is absent", () => {
  assert.deepEqual(ids(matching(rows, "").main).slice(0, 4), ["projects", "deliverables", "chat", "alerts"]);
  const found = matching(rows, "alerts");
  assert.deepEqual([ids(found.main), ids(found.tools)], [["alerts"], []]);
  assert.equal(found.main[0]!.icon, "A");
  const feed = matching(rows, "feed");
  assert.deepEqual([ids(feed.main), ids(feed.tools)], [[], []]);
});

test("filtering is by label, case-blind, with Reviews, Activity and Settings extra words; no match is empty", () => {
  const only = (q: string) => { const m = matching(rows, q); return [...ids(m.main), ...ids(m.tools), ...ids(m.filters)]; };
  assert.deepEqual(only("rev"), ["open-prs"]);
  assert.deepEqual(only("REV"), ["open-prs"]);
  assert.deepEqual(only("prs"), ["open-prs"]);
  assert.deepEqual(only("open prs"), ["open-prs"]);
  assert.deepEqual(only("board"), ["board"]);
  assert.deepEqual(only("rules"), ["settings"]);
  assert.deepEqual(only("wake"), ["settings"]);
  assert.deepEqual(only("profiles"), ["settings"]);
  assert.deepEqual(only("add-ons"), ["settings"]);
  assert.deepEqual(only("zzz"), []);
});
