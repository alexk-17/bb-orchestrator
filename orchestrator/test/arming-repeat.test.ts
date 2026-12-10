// One card id on the page twice, at two heights, must not make every arming pass report a restart: each restart
// re-renders and measures again, which React stops with "Maximum update depth exceeded".
import assert from "node:assert/strict";
import { test } from "node:test";
import { ARM_MS, ARM_ROOT, armedAll, cardsIn, flushArmingOnInput, fold, framePass, type Seen } from "../app/gate.ts";

test("an id shown twice at two heights settles: a second pass over the same layout restarts nothing", () => {
  const scan = [
    { id: "d-1", rev: 3, top: 40 },
    { id: "d-1", rev: 3, top: 620 },
  ];
  const first = fold(new Map(), scan, 0);
  assert.equal(first.restarted, true);
  const second = fold(first.next, scan, 16);
  assert.equal(second.restarted, false, "a restart on an unchanged layout re-renders, measures and restarts again");
  assert.equal(armedAll(second.next.get("d-1"), 3, 16), false);
  assert.equal(armedAll(second.next.get("d-1"), 3, ARM_MS), true);
});

test("an id drawn at two revs under one root arms at the rev clicked: the stale copy can't hold the write back forever", () => {
  const scan = [
    { id: "d-1", rev: 2, top: 40 },
    { id: "d-1", rev: 3, top: 620 },
  ];
  const { next } = fold(new Map(), scan, 0);
  assert.equal(armedAll(next.get("d-1"), 3, ARM_MS - 1), false);
  assert.equal(armedAll(next.get("d-1"), 3, ARM_MS), true);
  assert.equal(armedAll(next.get("d-1"), 4, ARM_MS), false, "no copy at the clicked rev means nothing is armed");
});

test("an id shown twice is armed only while every copy sits still: one copy moving disarms it", () => {
  const still = [
    { id: "d-1", rev: 3, top: 40 },
    { id: "d-1", rev: 3, top: 620 },
  ];
  const settled = fold(fold(new Map(), still, 0).next, still, 16).next;
  assert.equal(armedAll(settled.get("d-1"), 3, 1000), true);
  const moved = fold(settled, [still[0], { id: "d-1", rev: 3, top: 700 }], 1000);
  assert.equal(moved.restarted, true);
  assert.equal(armedAll(moved.next.get("d-1"), 3, 1000 + ARM_MS - 1), false, "a click carried onto the moved copy must not land");
  assert.equal(armedAll(moved.next.get("d-1"), 3, 1000 + ARM_MS), true);
});

type Fake = {
  dataset: Record<string, string>;
  attrs: Set<string>;
  parent: Fake | null;
  children: Fake[];
  top: number;
};

function node(top: number, opts: { card?: string; rev?: number; root?: boolean } = {}, ...children: Fake[]): Fake {
  const n: Fake = { dataset: {}, attrs: new Set(), parent: null, children, top };
  if (opts.card) {
    n.dataset.card = opts.card;
    n.dataset.rev = String(opts.rev ?? 1);
    n.attrs.add("data-card");
  }
  if (opts.root) n.attrs.add(ARM_ROOT);
  for (const c of children) c.parent = n;
  return n;
}

const wrapped = new WeakMap<Fake, Element>();

function el(n: Fake): Element {
  const known = wrapped.get(n);
  if (known) return known;
  const all = (f: Fake): Fake[] => f.children.flatMap((c) => [c, ...all(c)]);
  const has = (f: Fake, sel: string) => f.attrs.has(sel.slice(1, -1));
  const e = {
    dataset: n.dataset,
    getBoundingClientRect: () => ({ top: n.top }),
    querySelectorAll: (sel: string) => all(n).filter((f) => has(f, sel)).map(el),
    closest: (sel: string) => {
      for (let f: Fake | null = n; f; f = f.parent) if (has(f, sel)) return el(f);
      return null;
    },
    contains: (other: Element) => other === e || all(n).some((f) => el(f) === other),
  } as unknown as Element;
  wrapped.set(n, e);
  return e;
}

test("the page's pass skips a docked sheet's cards, and the sheet's own pass starts the card unarmed", () => {
  const railRow = node(120, { card: "d-1", rev: 3 });
  const sheetCard = node(300, { card: "d-1", rev: 3 });
  const sheet = node(80, { root: true }, sheetCard);
  const page = node(0, {}, railRow, sheet);

  const outer = cardsIn(el(page));
  assert.deepEqual(outer, [{ id: "d-1", rev: 3, top: 120 }], "the sheet's copy belongs to the sheet's own root");

  const railSeen = new Map<string, Seen[]>([["d-1", [{ rev: 3, top: 120, at: 0 }]]]);
  assert.equal(fold(railSeen, outer, 5000).restarted, false, "opening the sheet leaves the rail row's clock alone");

  const inner = cardsIn(el(sheet));
  assert.deepEqual(inner, [{ id: "d-1", rev: 3, top: 220 }]);
  const opened = fold(new Map(), inner, 5000);
  assert.equal(armedAll(opened.next.get("d-1"), 3, 5000), false, "a click carried from the rail must not answer the freshly opened sheet");
  assert.equal(armedAll(opened.next.get("d-1"), 3, 5000 + ARM_MS), true);
});

function fakeFrames() {
  const cbs = new Map<number, () => void>();
  let n = 0;
  return {
    frames: { request: (cb: () => void) => (cbs.set(++n, cb), n), cancel: (id: number) => void cbs.delete(id) },
    tick: () => [...cbs.values()].forEach((cb) => cb()),
    pending: () => cbs.size,
  };
}
const input = new EventTarget();
flushArmingOnInput(input);

test("a pass runs once per frame however many commits mark it: one layout read, not one per commit", () => {
  const f = fakeFrames();
  let runs = 0;
  const p = framePass(() => runs++, f.frames);
  p.mark();
  p.mark();
  p.mark();
  assert.equal(runs, 0, "nothing reads layout inside the commit");
  assert.equal(f.pending(), 1);
  f.tick();
  assert.equal(runs, 1);
  f.tick();
  assert.equal(runs, 1, "no commit since: no read");
});

test("a press right after a commit is judged on positions measured after it, before the frame comes", () => {
  const f = fakeFrames();
  let runs = 0;
  const p = framePass(() => runs++, f.frames);
  p.mark();
  input.dispatchEvent(new Event("pointerdown"));
  assert.equal(runs, 1, "a card that moved in that commit restarts its clock before the press can answer it");
  f.tick();
  assert.equal(runs, 1, "the frame's pass is not run a second time");
});

test("a key right after a commit (Enter or a digit in the key layer) is judged on fresh positions too", () => {
  const f = fakeFrames();
  let runs = 0;
  const p = framePass(() => runs++, f.frames);
  p.mark();
  input.dispatchEvent(new Event("keydown"));
  assert.equal(runs, 1);
  input.dispatchEvent(new Event("keydown"));
  assert.equal(runs, 1, "nothing marked since: a key reads no layout");
});

test("an unmounted root's pass never runs", () => {
  const f = fakeFrames();
  let runs = 0;
  const p = framePass(() => runs++, f.frames);
  p.mark();
  p.dispose();
  input.dispatchEvent(new Event("pointerdown"));
  f.tick();
  assert.equal(runs, 0);
});
