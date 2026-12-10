// On touch a linked timeline mark takes taps on a box around its glyph. The box may never take a tap meant for
// something else: a neighbour's glyph, the next lane's name, or the space past the lanes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MARK_HIT, hitsBottom, markHits } from "../app/timeline.ts";

const wide = { x0: 116, x1: 700, top: 100, bottom: 144 };

test("a lone linked mark gets the whole 44 px box, growing down from just above its glyph", () => {
  assert.deepEqual(markHits([{ x: 400, linked: true }], wide), [{ x: 378, y: 100, w: MARK_HIT, h: MARK_HIT }]);
});

test("a mark without a link gets no box", () => {
  assert.deepEqual(markHits([{ x: 400, linked: false }], wide), [null]);
});

test("a box stays inside the lanes, so neither the lane names nor the svg's edge take it", () => {
  const [a, b] = markHits([{ x: 120, linked: true }, { x: 698, linked: true }], wide);
  assert.ok(a && a.x >= wide.x0, "a mark at the axis start leaves the lane's name alone");
  assert.ok(b && b.x + b.w <= wide.x1, "a mark at now is not clipped");
});

test("a box never covers a neighbour's glyph: it stops at the midpoint between them", () => {
  // three marks 10 px apart, the middle one unlinked: the others' boxes stop 5 px from it, where its glyph starts
  const [a, mid, c] = markHits([{ x: 300, linked: true }, { x: 310, linked: false }, { x: 320, linked: true }], wide);
  assert.equal(mid, null);
  assert.deepEqual([a!.x, a!.x + a!.w], [278, 305]);
  assert.deepEqual([c!.x, c!.x + c!.w], [315, 342]);
});

test("marks drawn on one spot share no box: the glyph is the target, as with a mouse", () => {
  assert.deepEqual(markHits([{ x: 500, linked: true }, { x: 500, linked: true }], wide), [null, null]);
});

test("a narrow lane's box ends at its own row, above the next lane's name", () => {
  // narrow: the name sits above its bar at x 0, so the box may grow sideways over it only within its own row
  const [a] = markHits([{ x: 40, linked: true }], { x0: 0, x1: 300, top: 116, bottom: 132 });
  assert.equal(a!.y + a!.h, 132);
});

test("the svg grows only as far as the lowest box, and not at all without one", () => {
  assert.equal(hitsBottom([[null], []]), 0);
  assert.equal(hitsBottom([markHits([{ x: 400, linked: true }], wide)]), 144);
});
