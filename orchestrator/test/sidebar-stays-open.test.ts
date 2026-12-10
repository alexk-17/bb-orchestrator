// Panes that don't fit beside the Sidebar show one at a time; the Sidebar never folds into its rail to make room, which
// would hide every label, Home's filters and Tools.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("../app.tsx", import.meta.url), "utf8");

test("the Sidebar becomes the rail only by its toggle or the touch default, never to make room for panes", () => {
  assert.match(app, /const rail = !compact && railChoice\[kind\];/, "rail must follow the owner's toggle and the touch default alone");
  assert.doesNotMatch(app, /fitsRail|!fitsOpen/, "the old rule that collapsed the Sidebar by itself is back");
});

test("a new pane must fit beside the Sidebar as it is drawn now, not beside the rail", () => {
  assert.doesNotMatch(app, /width - sideW\.current\.rail/, "a split or Open beside measured against the rail would force the rail");
  assert.match(app, /Collapse the Sidebar for more/, "the refusal says how to get more room");
});
