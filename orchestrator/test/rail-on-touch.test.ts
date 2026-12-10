// The foldable held sideways gets bb's desktop shell, where the open Sidebar beside bb's own left the content about half
// the screen. On a touch screen the Sidebar starts as its icon rail; a mouse keeps the open Sidebar it always had.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { loadRail, railKind, saveRail, SIDEBAR_KEY, TOUCH_SIDEBAR_KEY } from "../app/sidebar-choice.ts";

function store(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), map: m };
}

test("a touch screen with no choice kept starts with the rail", () => {
  assert.equal(loadRail(store(), true), true);
});

test("a touch screen starts with the rail even when the browser kept an open Sidebar from before the touch default", () => {
  // the old key held a choice that no touch toggle made: it must not hide the rail on the foldable
  assert.equal(loadRail(store({ [SIDEBAR_KEY]: "open" }), true), true);
});

test("a toggle on touch is kept for touch, and leaves the mouse's choice alone", () => {
  const s = store({ [SIDEBAR_KEY]: "rail" });
  saveRail(false, true, s);
  assert.equal(loadRail(s, true), false, "the owner opened the Sidebar on touch: it stays open there");
  assert.equal(s.map.get(SIDEBAR_KEY), "rail", "the mouse's choice is untouched");
  saveRail(true, true, s);
  assert.equal(loadRail(s, true), true);
});

test("a mouse behaves as before: open until the owner collapses it, under the same key", () => {
  assert.equal(loadRail(store(), false), false);
  assert.equal(loadRail(store({ [SIDEBAR_KEY]: "open" }), false), false);
  assert.equal(loadRail(store({ [SIDEBAR_KEY]: "rail" }), false), true);
  assert.equal(loadRail(store({ [TOUCH_SIDEBAR_KEY]: "rail" }), false), false, "a touch choice never reaches the mouse");
  const s = store();
  saveRail(true, false, s);
  assert.deepEqual([...s.map], [[SIDEBAR_KEY, "rail"]]);
});

test("blocked storage: touch still starts with the rail, a mouse with the open Sidebar", () => {
  const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(loadRail(blocked, true), true);
  assert.equal(loadRail(blocked, false), false);
  assert.doesNotThrow(() => saveRail(true, true, blocked));
});

test("a browser whose localStorage itself throws (blocked cookies, a sandboxed frame) still draws the page", () => {
  // the getter throws before getItem is reached: reading the default store must be guarded, or the whole panel fails
  const had = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new DOMException("denied", "SecurityError"); } });
  try {
    assert.equal(loadRail(undefined, true), true);
    assert.equal(loadRail(undefined, false), false);
    assert.doesNotThrow(() => saveRail(false, true));
  } finally {
    if (had) Object.defineProperty(globalThis, "localStorage", had);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("the touch rail starts above bb's phone layout; up to 767 px a touch screen keeps the mouse's choice, as before", () => {
  assert.equal(railKind(true, false), "touch", "the unfolded foldable held sideways: bb's desktop shell");
  assert.equal(railKind(true, true), "fine", "720 to 767 px on touch is bb's phone layout: today's open Sidebar and its key");
  assert.equal(railKind(false, false), "fine");
});

test("on touch the rail's buttons are 44 px faces, not 32 px faces with a hit box", () => {
  // shadcn's menu button clips its own overflow, so the shared ::after hit box never reaches past its 32 px face; its
  // group-data size-8! is matched by the same variant so the touch size wins by source order
  const nav = readFileSync(new URL("../app/page-nav.tsx", import.meta.url), "utf8");
  // and its padding grows to 14 px, so the 16 px icon is all a 44 px face shows (8 px let each label's first letter in)
  assert.match(nav, /RAIL_TOUCH_BUTTON = "\[@media\(pointer:coarse\)\]:group-data-\[collapsible=icon\]:size-11! \[@media\(pointer:coarse\)\]:group-data-\[collapsible=icon\]:p-3\.5!"/);
  assert.equal(nav.match(/rail && RAIL_TOUCH_BUTTON|rail \? RAIL_TOUCH_BUTTON/g)?.length, 2, "the toggle and every sidebar item (rendered via renderItem)");
  assert.equal(nav.match(/rail && RAIL_TOUCH_PAD|rail \? (?:cn\()?RAIL_TOUCH_PAD/g)?.length, 5, "header, groups and footer keep the rail 48 px");
});
