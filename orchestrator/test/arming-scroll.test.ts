// A sheet's body scrolls inside its arming root. Nothing renders or resizes on a scroll, so without a measure on
// scroll the next click's check saw a "moved" card and dropped the answer however long the owner had waited.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ARM_MS, ARM_ROOT, armedAll, fold, onScrollWithin, scrollMovesCards } from "../app/gate.ts";

function frames() {
  const queue = new Map<number, () => void>();
  let id = 0;
  return {
    raf: (cb: () => void) => (queue.set(++id, cb), id),
    caf: (n: number) => void queue.delete(n),
    flush: () => {
      const due = [...queue.values()];
      queue.clear();
      for (const cb of due) cb();
    },
    pending: () => queue.size,
  };
}

test("a scroll inside the root is measured once per frame, and not after dispose", () => {
  const root = new EventTarget();
  const f = frames();
  let passes = 0;
  const dispose = onScrollWithin(root, () => passes++, f.raf, f.caf);
  for (let i = 0; i < 3; i++) root.dispatchEvent(new Event("scroll"));
  assert.equal(passes, 0, "measuring is a forced layout: never once per scroll event");
  f.flush();
  assert.equal(passes, 1);
  root.dispatchEvent(new Event("scroll"));
  dispose();
  assert.equal(f.pending(), 0, "a frame queued before dispose must not measure an unmounted root");
  root.dispatchEvent(new Event("scroll"));
  f.flush();
  assert.equal(passes, 1);
});

test("a card scrolled under the pointer re-arms ARM_MS after the scroll is measured, not never", () => {
  const settled = fold(new Map(), [{ id: "d-1", rev: 1, top: 300 }], 0).next;
  assert.equal(armedAll(settled.get("d-1"), 1, 5000), true);
  const scrolled = fold(settled, [{ id: "d-1", rev: 1, top: 120 }], 5000);
  assert.equal(scrolled.restarted, true);
  assert.equal(armedAll(scrolled.next.get("d-1"), 1, 5000 + ARM_MS - 1), false, "a click carried onto a card still moving must not land");
  const later = fold(scrolled.next, [{ id: "d-1", rev: 1, top: 120 }], 9000);
  assert.equal(later.restarted, false, "measured at scroll time, a click seconds later sees no move and lands");
  assert.equal(armedAll(later.next.get("d-1"), 1, 9000), true);
});

test("useArming re-measures on scroll: without it a sheet scrolled to its answer drops the owner's click", () => {
  const src = readFileSync("app/needs-you.tsx", "utf8");
  const hook = src.slice(src.indexOf("export function useArming"), src.indexOf("export type Act"));
  assert.match(hook, /onScrollWithin\(el, \(\) => void measure\(\)\)/, "measure only: a render per scrolled frame would be the freeze back");
});

test("a scroll measures only for the root whose cards it moves", () => {
  const page = new EventTarget();
  const sheet = new EventTarget();
  const scroller = (owner: EventTarget | null, cards: boolean) =>
    Object.assign(new EventTarget(), { closest: (sel: string) => (sel === `[${ARM_ROOT}]` ? owner : null), querySelector: () => (cards ? {} : null) });
  const sheetBody = scroller(sheet, true);
  const rail = scroller(null, true);
  const mainPane = scroller(null, false);
  assert.equal(scrollMovesCards(sheet, sheetBody), true, "the sheet's own body: its cards move");
  assert.equal(scrollMovesCards(page, sheetBody), false, "the page's cards don't move when a sheet scrolls; measuring them is a page-wide layout per frame");
  assert.equal(scrollMovesCards(page, rail), true);
  assert.equal(scrollMovesCards(page, mainPane), false, "a scroller with no cards moves none");
  const f = frames();
  let passes = 0;
  onScrollWithin(page, () => passes++, f.raf, f.caf);
  const at = (target: EventTarget) => {
    const e = new Event("scroll");
    Object.defineProperty(e, "target", { value: target });
    page.dispatchEvent(e);
    f.flush();
  };
  at(sheetBody);
  at(mainPane);
  assert.equal(passes, 0);
  at(rail);
  assert.equal(passes, 1);
});
