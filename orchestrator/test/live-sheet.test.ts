// The docked sheet makes the rail inert (and, since the resizable panel, hidden). A sheet whose content has gone must
// close, or the owner is left with a blank right panel and a rail that takes no clicks.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { liveSheet, railFocusAt } from "../app/projects-model.ts";

const items = [{ id: "d-1" }, { id: "d-2" }];
const projects = [{ slug: "alpha" }];
const needs = { deferred: [], triaging: [], actions: [] };

test("an ask's sheet closes once the ask leaves the lists, answered here or elsewhere", () => {
  assert.deepEqual(liveSheet({ kind: "item", id: "d-1" }, items, projects), { kind: "item", id: "d-1" });
  assert.equal(liveSheet({ kind: "item", id: "d-9" }, items, projects), null);
});

test("a deliverable opened from a project card stays open while not withdrawn and returns focus to its opener on close", () => {
  const deliverables = [{ id: "v-1", state: "approved" }, { id: "v-2", state: "withdrawn" }];
  assert.deepEqual(
    liveSheet({ kind: "item", id: "v-1", deliverable: true }, items, projects, needs as never, deliverables),
    { kind: "item", id: "v-1", deliverable: true },
  );
  assert.equal(liveSheet({ kind: "item", id: "v-2", deliverable: true }, items, projects, needs as never, deliverables), null);
  assert.equal(liveSheet({ kind: "item", id: "v-1" }, items, projects, needs as never, deliverables), null);
  assert.equal(railFocusAt({ kind: "item", id: "v-1", deliverable: true }, null, ["d-1", "d-2"], null), "opener");
});

test("Talk to lead's sheet closes once its project is gone", () => {
  assert.deepEqual(liveSheet({ kind: "talk", slug: "alpha" }, items, projects), { kind: "talk", slug: "alpha" });
  assert.equal(liveSheet({ kind: "talk", slug: "beta" }, items, projects), null);
});

test("a list sheet closes when its last entry leaves (the last deferred ask brought back), not while loading", () => {
  const one = { ...needs, deferred: [{}] } as never;
  assert.deepEqual(liveSheet({ kind: "extra", tab: "deferred" }, items, projects, one), { kind: "extra", tab: "deferred" });
  assert.equal(liveSheet({ kind: "extra", tab: "deferred" }, items, projects, needs as never), null);
  assert.equal(liveSheet({ kind: "extra", tab: "triaging" }, items, projects, needs as never), null);
  assert.equal(liveSheet({ kind: "extra", tab: "done" }, items, projects, { ...needs, actions: [{ state: "open" }] } as never), null, "only done actions keep the done list open");
  assert.deepEqual(liveSheet({ kind: "extra", tab: "deferred" }, items, projects, undefined), { kind: "extra", tab: "deferred" }, "no data yet is not an empty list");
});

test("the panel draws, and makes the rail inert, from the live sheet, never from a sheet whose ask has gone", () => {
  const src = readFileSync("app/desktop-projects.tsx", "utf8");
  assert.match(src, /const shown = liveSheet\(sheet, /);
  assert.match(src, /className="p-col-rail"[^>]*inert=\{\(wide && shown !== null\) \|\| undefined\}/, "a rail inert under a sheet that draws nothing is the blank panel");
  assert.match(src, /const drawer = useDrawerPresence\(shown, /);
  assert.match(src, /\{drawer\.mounted && drawer\.value \? \(\s*<DockedSheet\s+sheet=\{drawer\.value\}/);
  assert.doesNotMatch(src, /inert=\{sheet !== null/);
  assert.match(src, /railFocusAt\(was, shown, /, "focus after a close comes from the rule tested below");
});

test("after an answer from the sheet, focus goes to the ask that took its place, by its place in the whole list", () => {
  const ids = Array.from({ length: 40 }, (_, i) => `d-${i}`).filter((id) => id !== "d-12");
  // the answered ask sat 13th, past the rail's first five: the next one now sits 13th, not first
  assert.equal(railFocusAt({ kind: "item", id: "d-12" }, null, ids, { id: "d-12", at: 12 }), 12);
});

test("a sheet closed with Esc or X puts focus back on its own ask, or on what opened a talk or list sheet", () => {
  assert.equal(railFocusAt({ kind: "item", id: "d-2" }, null, ["d-1", "d-2"], { id: "d-2", at: 1 }), 1);
  assert.equal(railFocusAt({ kind: "talk", slug: "alpha" }, null, ["d-1"], null), "opener");
  assert.equal(railFocusAt({ kind: "extra", tab: "deferred" }, null, ["d-1"], null), "opener");
});

test("a one-click answer on the rail moves focus to the next ask; nothing else moves focus", () => {
  assert.equal(railFocusAt(null, null, ["d-1", "d-3"], { id: "d-2", at: 1 }), 1);
  assert.equal(railFocusAt(null, null, ["d-1", "d-2"], { id: "d-2", at: 1 }), null, "the ask is still there: leave focus where the owner put it");
  assert.equal(railFocusAt({ kind: "item", id: "d-1" }, { kind: "item", id: "d-2" }, ["d-1", "d-2"], null), null, "one sheet to another");
  assert.equal(railFocusAt(null, { kind: "item", id: "d-1" }, ["d-1"], null), null, "opening a sheet");
});

test("an interaction answered from its own sheet is marked handled here by the id its sheet has", () => {
  const src = readFileSync("app/needs-you.tsx", "utf8");
  const answer = src.slice(src.indexOf("export function OwnerInteraction"), src.indexOf("return i.questions.length"));
  // the write's card id is ixKey (ix:…), the rail and the sheet use threadId/id: without `where` the owner's own answer says "Already handled elsewhere"
  assert.match(answer, /write\(WRITES\.interactionAnswer, [^\n]*where: interactionItemId\(i\)/);
  assert.match(readFileSync("app/owner-queue.ts", "utf8"), /kind: "interaction",[\s\S]{0,200}id: interactionItemId\(prompt\)/);
});
