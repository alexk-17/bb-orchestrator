import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PLUGIN_SETTINGS_HREF, addonRows } from "../app/addons.ts";
import { SETTINGS_SECTIONS, fromPath, settingsSectionOf } from "../app/route.ts";

test("settingsSectionOf resolves known sections and falls back to rules", () => {
  assert.deepEqual([...SETTINGS_SECTIONS], ["rules", "wake-rules", "profiles", "add-ons"]);
  assert.equal(settingsSectionOf("rules"), "rules");
  assert.equal(settingsSectionOf("wake-rules"), "wake-rules");
  assert.equal(settingsSectionOf("profiles"), "profiles");
  assert.equal(settingsSectionOf("add-ons"), "add-ons");
  assert.equal(settingsSectionOf(undefined), "rules");
  assert.equal(settingsSectionOf("other"), "rules");
  assert.deepEqual(fromPath("settings/add-ons", [{ id: "settings", subPath: "settings" }]), { view: "settings", path: ["add-ons"], params: {} });
});

test("addonRows lists Team boards, CodeRabbit queue, Cloud and Game Boy with read-only status and target routes", () => {
  const off = addonRows(new Set(), true);
  assert.deepEqual(off.map((r) => [r.id, r.status, r.actionLabel, r.route.view, r.route.path]), [
    ["multiplayer", "Not set up", "Set up", "how-it-works", ["set-up-multiplayer"]],
    ["coderabbit", "Not set up", "Set up", "how-it-works", ["set-up-coderabbit"]],
    ["cloud", "Off", "Set up", "how-it-works", ["set-up-cloud"]],
    ["gameboy", "Off", "Set up", "how-it-works", ["set-up-game-boy"]],
    ["focus", "Off", "Set up", "how-it-works", ["set-up-focus"]],
  ]);
  assert.match(off[1]!.description, /Dry run is on\./);

  const on = addonRows(new Set(["multiplayer", "coderabbit", "cloud", "gameboy", "focus"]), false);
  assert.deepEqual(on.map((r) => [r.id, r.status, r.actionLabel, r.route.view]), [
    ["multiplayer", "On", "Open", "multiplayer"],
    ["coderabbit", "On", "Open", "coderabbit"],
    ["cloud", "On", "Open", "cloud"],
    ["gameboy", "On", "Open", "gameboy"],
    ["focus", "On", "Open", "focus"],
  ]);
  assert.doesNotMatch(on[1]!.description, /Dry run is on\./);
  assert.equal(PLUGIN_SETTINGS_HREF, "/settings/plugins/orchestrator");
});

test("SettingsView uses shadcn Tabs, forceMount panels, 44px coarse targets on every control, no raw button, no left accent bars, and no hardcoded local paths", () => {
  const src = readFileSync(new URL("../app/settings.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /<button\b/);
  assert.doesNotMatch(src, /border-l|borderLeft/);
  assert.match(src, /<Tabs\b/);
  assert.match(src, /<TabsTrigger[\s\S]*?\[@media\(pointer:coarse\)\]:min-h-11/);
  assert.match(src, /data-addon-action=\{row\.id\}[\s\S]*?\[@media\(pointer:coarse\)\]:min-h-11/);
  assert.match(src, /<Button[\s\S]*?\[@media\(pointer:coarse\)\]:min-h-11[\s\S]*?data-all-plugin-settings=""/);
  for (const panel of ["rules", "wake-rules", "profiles", "add-ons"]) {
    const panelRe = new RegExp(
      `<TabsContent[^>]*value="${panel}"[^>]*forceMount[^>]*data-\\[state=inactive\\]:hidden[^>]*data-settings-panel="${panel}"`,
    );
    assert.match(src, panelRe, `Settings panel ${panel} must use forceMount and hide when inactive to preserve typed input`);
  }
  assert.match(src, /<RulesView\b/);
  assert.match(src, /<WakeRulesView\b/);
  assert.match(src, /<ProfilesView\b/);
  assert.match(src, /<AddonsView\b/);
  assert.match(src, /All plugin settings/);
  assert.doesNotMatch(src, /\/(?:Users|home)\//);
});
