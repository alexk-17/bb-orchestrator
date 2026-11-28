import assert from "node:assert/strict";
import { test } from "node:test";
import { canonical, fromPath, LEFT, toPath, type Route } from "../app/route.ts";
import { PROJECT_RE } from "../core/model.ts";
import { openStep, type OpenAt, type Opening } from "../app/view-pref.ts";
import { waitWords } from "../app/whats-left-model.ts";
import type { ProjectsViewPick } from "../contract.ts";

const VIEWS = [
  { id: "home", subPath: "" },
  { id: "projects", subPath: "projects" },
];

test("What's left has its own URL, which a reload and Back restore", () => {
  const r: Route = { view: "projects", path: [], params: { left: "1" } };
  assert.equal(toPath(r, VIEWS), "projects/~left");
  assert.deepEqual(fromPath("projects/~left", VIEWS), r);
  assert.equal(canonical("projects/%7Eleft", VIEWS), "projects/~left");
  assert.ok(!PROJECT_RE.test(LEFT), "no project slug can be it");
});

function open(words: { server: ProjectsViewPick | null | undefined; copy: ProjectsViewPick | null }[], at: OpenAt = "list") {
  let phase: Opening = "waiting";
  const moves: string[] = [];
  for (const k of words) {
    const s = openStep(phase, k, at);
    phase = s.next;
    if (s.move) {
      moves.push(s.move);
      at = s.move;
    }
  }
  return { at, moves };
}

test("What's left kept as the pick reopens it from the bare list; a link elsewhere stays put", () => {
  assert.deepEqual(open([{ server: undefined, copy: null }, { server: "left", copy: null }]), { at: "left", moves: ["left"] });
  assert.deepEqual(open([{ server: undefined, copy: "left" }, { server: "left", copy: "left" }]), { at: "left", moves: ["left"] }, "this browser's copy paints it first");
  assert.deepEqual(open([{ server: undefined, copy: "left" }, { server: "board", copy: "left" }]).moves, ["left", "board"], "Board picked on another device since");
  assert.deepEqual(open([{ server: "left", copy: null }], "other").moves, [], "a project's page opened by a link stays");
  assert.deepEqual(open([{ server: "board", copy: null }], "left").moves, [], "What's left opened by a link stays");
});

test("a wait reads who first, then what; nothing known says so", () => {
  assert.equal(waitWords({ kind: "review", who: ["ari-dev", "Bo"], detail: null, card: null }), "ari-dev, Bo");
  assert.equal(waitWords({ kind: "qa", who: ["qa-lead"], detail: "Slot run tonight", card: null }), "qa-lead · Slot run tonight");
  assert.equal(waitWords({ kind: "unknown", who: [], detail: null, card: null }), "no wait read");
});
