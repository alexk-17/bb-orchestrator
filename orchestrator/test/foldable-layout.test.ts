// The owner, 2026-12-11: tighten the front and half-split layout of a foldable phone.
// Guard the measured failures without changing a mouse's touch targets.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ui = read("../app/ui.tsx");
const look = ui.slice(ui.indexOf("const LOOK = `"), ui.indexOf("`;", ui.indexOf("const LOOK = `")));
const coarse = look.slice(look.indexOf("@media (pointer: coarse) {"));

test("PR chips keep their density while their touch hit boxes reach 44 px", () => {
  assert.match(coarse, /a:has\(> \[data-pr\]\)/, "a 21 px PR chip needs the existing invisible hit area, not a taller agent row");
  assert.doesNotMatch(coarse, /a:has\(> \[data-pr\]\)[^{]*\{[^}]*min-height/, "the chip itself must keep its original height");
});

test("What's left caps long task titles regardless of pointer", () => {
  const source = read("../app/whats-left.tsx");
  assert.match(source, /:where\(\.wl-row \.wl-task\) \{ max-width: 100%; overflow-wrap: anywhere; \}/, "a long made-up task button held 549 px in a 434 px column; narrow mouse panes need the same cap");
  assert.ok(source.indexOf(':where(.wl-row .wl-task)') < source.indexOf('@media (pointer: coarse)'), "this is a width constraint, not a pointer preference");
  assert.match(source, /:where\(\.wl-row a, \.wl-merged a\)::after.*width: max\(100%, 44px\); height: max\(100%, 44px\)/, "a PR link's invisible target keeps the compact row height");
});

test("project titles keep their minimum reading width for either pointer", () => {
  const source = read("../app/desktop-projects.tsx");
  assert.match(source, /:where\(\[data-desktop-projects\] \.p-title-wrap\) \{ min-width: min\(100%, 160px\); \}/, "pills squeezed the title to 156 px; they should wrap instead");
  assert.ok(source.indexOf(':where([data-desktop-projects] .p-title-wrap)') < source.indexOf('@media (pointer: coarse)'), "a narrow desktop pane also needs readable titles");
});

test("Delivered wraps lead addresses on touch in every card state", () => {
  const source = read("../app/deliverables.tsx");
  assert.match(source, /function DeliverableLead[\s\S]*?useCoarsePointer\(\)[\s\S]*?nowrap=\{!touch\}/, "the long lead address must wrap on touch without depending on review-state data attributes");
  assert.equal(source.match(/<DeliverableLead address=\{d.lead\} \/>/g)?.length, 3, "whole, past and short cards use the same rule");
});

test("the text gate skips only elements without a rendered box", () => {
  const source = read("../layout-check.ts");
  assert.match(source, /if \(!t.getClientRects\(\).length\) continue;/, "hidden disclosure text has no layout box");
  assert.match(source, /if \(tw < min\)/, "a rendered zero-width text column must still fail");
});

test("sideways phones reclaim dock padding without shrinking controls", () => {
  const source = read("../app/composer-dock.tsx");
  assert.ok(source.includes("[@media(pointer:coarse)_and_(max-height:500px)]:py-1"), "four pixels above and below save eight pixels on sideways phone screens");
  assert.ok(source.includes("[&_textarea]:min-h-11") && source.includes("[&_[data-bar-actions]_button]:min-h-11"), "the space comes from dock padding, never its 44 px controls");
});

test("merged links share the invisible touch target and are exercised by the layout fixture", () => {
  const source = read("../app/whats-left.tsx");
  assert.ok(source.includes(":where(.wl-row a, .wl-merged a)::after"), "a small merged PR number needs the same 44 px hit box as an open PR");
  assert.ok(read("../layout-check.ts").includes('title: "Made-up merged task"'), "the gate must measure a real merged link instead of an empty merged list");
});
