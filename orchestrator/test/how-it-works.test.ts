import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { GUIDE_SECTIONS, HOW_IT_WORKS, STARTER_PROMPTS, copyStarterPrompt, guideSections } from "../app/guide.ts";
import { LINKED_ONLY, shownTabs } from "../app/hidden-tabs.ts";
import { navOf } from "../app/nav.ts";
import { fromPath, toPath } from "../app/route.ts";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const guide = read("USAGE.md");
const views = [{ id: "home", subPath: "", label: "Home" }, { ...HOW_IT_WORKS, subPath: HOW_IT_WORKS.id }];

test("the guide keeps the setup order and its jump links resolve to headings", () => {
  const sections = guideSections(guide);
  assert.match(sections[0]!.body, /^# How it works$/m);
  assert.deepEqual(sections.filter((entry) => entry.jump).map((entry) => entry.id), [...GUIDE_SECTIONS]);
  assert.equal(sections.map((entry) => entry.body).join(""), guide);
  assert.match(guide, /\*\*Projects\*\* is where the page opens/);
  for (const value of ["Pathways", "CodeRabbit", "Game Boy", "agent-only", "recovery view", "Starting worker threads", "low urgency", "Feed** is gone", "Alerts", "Settings → Wake rules", "Settings → Profiles", "Settings → Add-ons", "Set up CodeRabbit", "Set up Multiplayer", "Set up Cloud", "Set up Game Boy"]) assert.ok(guide.includes(value), `missing ${value}`);
  assert.doesNotMatch(guide, /Parallel-start rule/i, "standing practice is not presented as a built-in rule");
  assert.doesNotMatch(read("docs/batched-inbox.md"), /ACTION \(the send default\)/);
  assert.doesNotMatch(guide, /\/(?:Users|home)\//, "guide stays generic for a public plugin");
  assert.match(read("server.ts"), /async howItWorks\(\) \{\s*return \{ markdown: readFileSync\(join\(PLUGIN_DIR, "USAGE\.md"\), "utf8"\) \};/);
});

test("all five starter prompts copy the complete project brief in plain text", async () => {
  const modes = { scoping: "scoping", bugfix: "active", feature: "active", release: "active", research: "scoping" };
  assert.deepEqual(STARTER_PROMPTS.map((prompt) => prompt.id), Object.keys(modes));
  for (const prompt of STARTER_PROMPTS) {
    let copied = "";
    const result = await copyStarterPrompt(prompt, async (content) => {
      assert.deepEqual(content, { text: prompt.text });
      copied = content.text;
      return true;
    });
    assert.equal(result, true);
    assert.match(prompt.when, /^Use this when .+\.$/);
    assert.deepEqual(copied.split("\n").filter((line) => !line.startsWith("goal:")), [
      "Chief of Staff, create a project with orch_new_project using this brief.",
      "slug: <your project slug>",
      "title: <your project title>",
      "repo: <your repo path>",
      `mode: ${modes[prompt.id]}`,
      "Confirm it appears in Projects and point me to Start lead.",
    ]);
    assert.match(copied, /^goal: .+<your [^>]+>.*$/m);
  }
  assert.equal(await copyStarterPrompt(STARTER_PROMPTS[0]!, async () => false), false);
});

test("bottom nav keeps the guide reachable even if it is named in hiddenTabs", () => {
  assert.deepEqual(LINKED_ONLY, [HOW_IT_WORKS.id, "more"]);
  for (const hidden of [[], [HOW_IT_WORKS.id], [HOW_IT_WORKS.label.toLowerCase()]]) {
    const inactive = shownTabs(views, new Set(hidden), 0, new Set(["home"]));
    assert.deepEqual(inactive.map((view) => view.id), ["home"]);
    assert.ok(navOf(inactive, new Set()).bottom.includes(HOW_IT_WORKS));
    const opened = shownTabs(views, new Set(hidden), 0, new Set([HOW_IT_WORKS.id]));
    assert.deepEqual(opened, views);
  }
});

test("the walkthrough can open a guide section and the shortcuts sheet uses the same panel navigation as Tools", () => {
  const route = { view: HOW_IT_WORKS.id, path: ["starter-prompts"], params: {} };
  assert.deepEqual(fromPath(toPath(route, views), views), route);
  assert.match(read("app.tsx"), /onGuide=\{\(section\) => to\(\{ \.\.\.rootOf\(HOW_IT_WORKS\.id\), path: section \? \[section\] : \[\] \}\)\}/);
  assert.match(read("app.tsx"), /<ShortcutUi onGo=\{go\} \/>/);
  assert.match(read("app/shortcut-help.tsx"), /\{ sub: HOW_IT_WORKS\.id, label: HOW_IT_WORKS\.label, show: true \}/);
  assert.match(read("app/shortcut-help.tsx"), /onGo\(l\.sub\)/);
});
