// 2026-12-11: a fixture prototype must be reachable, bounded, and unable to answer live cards.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { focusStages } from "../core/focus.ts";
import { moveTicket, FOCUS_TICKETS, DATABASE_STEPS, isFocusEntryRoute, canDemoMerge } from "../app/focus-model.ts";
import { shownTabs, shownUntilUsed, UNTIL_USED } from "../app/hidden-tabs.ts";
import { addonRows } from "../app/addons.ts";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import { rootOf, fromPath, toPath } from "../app/route.ts";
stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8");
test("Focus is visible as soon as enabled, without a first-use condition", () => {
  const views = [{id:"projects", label:"Projects"}, {id:"focus", label:"Deep Focus"}];
  assert.ok(UNTIL_USED.includes("focus"), "the normal add-on visibility rules already reveal enabled settings");
  const on = new Set(shownUntilUsed({boards:0, queueSetUp:false, gameboy:false, cloud:false, focus:true}));
  assert.equal(shownTabs(views, new Set(), 0, new Set(), on).length, 2, "enabling reveals the tab immediately");
  assert.equal(shownTabs(views, new Set(), 0, new Set()).length, 1, "off keeps the prototype out of normal navigation");
  assert.equal(addonRows(on).find(r => r.id === "focus")?.route.view, "focus", "Add-ons opens the enabled stream");
  assert.equal(shownTabs(views, new Set(["focus"]), 0, new Set(), on).length, 1, "the owner's hidden tab choice is honored");
});
test("pipeline settings are capped before leaving the server", () => {
  assert.equal(focusStages(Array(20).fill("x".repeat(50)).join(",")).length,12,"a long list cannot crowd the pane");
  assert.equal(focusStages("x".repeat(100))[0]?.length,40,"labels are bounded on the server");
  assert.deepEqual(focusStages(" , "),["Scope","Build","Review","Ship"],"blank settings have a useful default");
  assert.match(read("../server.ts"), /focusStages: focusStages\(cfg.focusStages\)/, "the read path applies the cap");
});
test("waiting tickets reorder and cards stay made-up", () => {
  assert.deepEqual(moveTicket(["a","b","c"],"c","b"),["a","c","b"],"manual priority preserves the current ticket");
  assert.ok(FOCUS_TICKETS.every(t => t.project.startsWith("Made-up") && t.summary.includes("but")),"each sample explains the tradeoff without internal data");
  assert.equal(DATABASE_STEPS.length,4,"human asks show check, dry run, apply and verify");
});
test("dragging forward and across other-project tickets preserves unrelated order", () => {
  assert.deepEqual(moveTicket(["a", "b", "c", "d"], "b", "d"), ["a", "c", "d", "b"], "a forward drag lands after its target");
  assert.deepEqual(moveTicket(["a", "other", "b", "c"], "c", "b"), ["a", "other", "c", "b"], "another project's ticket is neither lost nor moved");
});
test("only Projects root offers Focus, whose URL survives serialization", () => {
  assert.ok(isFocusEntryRoute(rootOf("projects")), "root offers the inline switch");
  for (const key of ["item", "scope", "board", "left", "open", "pathways"]) assert.ok(!isFocusEntryRoute({ ...rootOf("projects"), params: { [key]: "demo" } }), `${key} retains its own header and context`);
  assert.ok(!isFocusEntryRoute({ ...rootOf("projects"), path: ["demo"] }), "a project detail must not be replaced");
  const views = [{id:"focus",subPath:"focus"}];
  assert.deepEqual(fromPath(toPath(rootOf("focus"), views), views), rootOf("focus"), "Back/reload uses a supported route");
  assert.equal((read("../app.tsx").match(/<FocusView /g) ?? []).length, 1, "Projects and tab cannot mount separate streams");
});
test("Merge is only offered for a non-human ask at the configured last stage", () => {
  assert.ok(!canDemoMerge(FOCUS_TICKETS[0]!, ["Scope"]), "even a final-stage human ask cannot merge");
  assert.ok(!canDemoMerge(FOCUS_TICKETS[1]!, ["Scope", "Build", "Ship"]), "building is not merge-ready");
  assert.ok(canDemoMerge(FOCUS_TICKETS[2]!, ["Scope", "Ship"]), "the ready fixture exposes only the demo merge");
});
test("rendered stream keeps the approved human card order, custom textbox and a real digest", async () => {
  const { FocusView, FocusDigest } = await importTsx<typeof import("../app/focus.tsx")>("app/focus.tsx");
  const html = renderToStaticMarkup(h(FocusView));
  assert.match(html, /<textarea[^>]*aria-label="Your own answer"/, "OtherBox remains a real textbox");
  assert.doesNotMatch(html, /Merge · demo/, "the initial human ask must not show Merge");
  const ordered = ["HUMAN ASK", "Quick win", "Restore a demo workspace", "In short", "Done this way before", "4 steps", "Mark done", "Something else"];
  let pos = -1;
  for (const text of ordered) { const next = html.indexOf(text, pos + 1); assert.ok(next > pos, `${text} follows the approved preceding field`); pos = next; }
  assert.match(html, /data-focus-digest-item/, "waiting cards are listed rather than only counted");
  assert.match(html, /Made-up Beacon · Choose the alert threshold/, "digest identifies the project and ask");
  const ended = renderToStaticMarkup(h(FocusDigest, { tickets: [FOCUS_TICKETS[3]!], expanded: true }));
  assert.match(ended, /<details[^>]*open=""/, "run end reveals the digest without another tap");
  assert.match(ended, /In short ·/, "each digest card carries its summary");
  assert.match(ended, /Urgent still breaks in/, "the interruption rule remains visible");
});

test("Deep Focus entry is a navigation button, not an always-off switch", async () => {
  const { FocusEntry, FocusSwitch } = await importTsx<typeof import("../app/focus-entry.tsx")>("app/focus-entry.tsx");
  assert.equal(renderToStaticMarkup(h(FocusSwitch)), "", "no root context means no entry button");
  const html = renderToStaticMarkup(h(FocusEntry.Provider, { value() {} }, h(FocusSwitch)));
  assert.match(html, /<button[^>]*>Deep Focus<\/button>/, "the visible label distinguishes the view from the project filter");
  assert.doesNotMatch(html, /role="switch"|aria-checked/, "navigation must not announce a toggle state");
});
