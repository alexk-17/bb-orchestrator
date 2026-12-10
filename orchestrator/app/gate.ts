// The double-tap rules as pure functions of time, so they can be checked without a browser.
//
// 1. Arming: a card takes clicks only once it has sat at its place, at its rev, for ARM_MS.
// 2. Settling: after a write, the page stays as it is until the request finished AND SETTLE_MS passed since both the
//    response and the last pointer release (and no pointer is down). Only then may the list move.

export const ARM_MS = 400;
export const SETTLE_MS = 400;

/** When a card last appeared or moved: its rev and its top (px from the list wrapper) at that time. */
export type Seen = { rev: number; top: number; at: number };

/** Fold a fresh measurement in: the same rev at the same place (within 1 px) keeps the clock, anything else restarts it. */
export function track(prev: Seen | undefined, rev: number, top: number, now: number): Seen {
  return prev && prev.rev === rev && Math.abs(prev.top - top) < 1 ? prev : { rev, top, at: now };
}

/** Armed once the card has sat still, at this rev, for ARM_MS. A card never measured is not armed. */
export function armed(seen: Seen | undefined, rev: number, now: number): boolean {
  return seen !== undefined && seen.rev === rev && now >= seen.at + ARM_MS;
}

/**
 * When a write's hold on the page may end: SETTLE_MS after the later of its response and the last pointer release.
 * Null while the request runs or a pointer is down (a later release sets a new time).
 */
export function releaseAt(lock: { done: boolean; doneAt: number }, pointerDown: boolean, lastReleaseAt: number): number | null {
  if (!lock.done || pointerDown) return null;
  return Math.max(lock.doneAt, lastReleaseAt) + SETTLE_MS;
}

export type Measured = { id: string; rev: number; top: number };

/** One measuring pass. Each copy of an id keeps its own clock, by order, so an id shown twice settles instead of restarting every pass. */
export function fold(prev: ReadonlyMap<string, readonly Seen[]>, cards: readonly Measured[], now: number): { next: Map<string, Seen[]>; restarted: boolean } {
  const next = new Map<string, Seen[]>();
  let restarted = false;
  for (const c of cards) {
    const copies = next.get(c.id) ?? [];
    const before = prev.get(c.id)?.[copies.length];
    const s = track(before, c.rev, c.top, now);
    if (s !== before) restarted = true;
    copies.push(s);
    next.set(c.id, copies);
  }
  return { next, restarted };
}

/** Armed only while every copy of the card at this rev is; a copy still drawn at an older rev doesn't count. */
export function armedAll(seen: readonly Seen[] | undefined, rev: number, now: number): boolean {
  const atRev = seen?.filter((s) => s.rev === rev) ?? [];
  return atRev.length > 0 && atRev.every((s) => armed(s, rev, now));
}

export const ARM_ROOT = "data-arm-root";

/** The cards one arming root measures. A nested root (the docked sheet) measures its own, from its own first sight. */
export function cardsIn(el: Element): Measured[] {
  const base = el.getBoundingClientRect().top;
  const out: Measured[] = [];
  el.querySelectorAll<HTMLElement>("[data-card]").forEach((c) => {
    const owner = c.closest(`[${ARM_ROOT}]`);
    if (owner && owner !== el && el.contains(owner)) return;
    out.push({ id: c.dataset.card ?? "", rev: Number(c.dataset.rev), top: c.getBoundingClientRect().top - base });
  });
  return out;
}

type Scroller = { closest(selector: string): unknown; querySelector(selector: string): unknown };

/** Whether a scroll at `target` can move cards `root` measures: not a scroll inside a nested root, nor one of a scroller with no cards. */
export function scrollMovesCards(root: EventTarget, target: EventTarget | null): boolean {
  if (target === root || typeof (target as Scroller | null)?.closest !== "function") return true;
  const t = target as unknown as Scroller;
  const owner = t.closest(`[${ARM_ROOT}]`);
  if (owner && owner !== root) return false;
  return t.querySelector("[data-card]") !== null;
}

/** Scrolling inside the root moves its cards without a render or a resize: measure again, once per frame. */
export function onScrollWithin(el: EventTarget, pass: () => void, raf: (cb: () => void) => number = requestAnimationFrame, caf: (frame: number) => void = cancelAnimationFrame): () => void {
  let frame = 0;
  const on = (e: Event) => {
    if (!frame && scrollMovesCards(el, e.target))
      frame = raf(() => {
        frame = 0;
        pass();
      });
  };
  el.addEventListener("scroll", on, { capture: true, passive: true });
  return () => {
    el.removeEventListener("scroll", on, { capture: true });
    if (frame) caf(frame);
  };
}

type Frames = { request: (cb: () => void) => number; cancel: (id: number) => void };
const waiting = new Set<() => void>();

/** Every arming pass still waiting for its frame, run now. */
export function flushArming() {
  for (const run of [...waiting]) run();
}

let flushing = false;
/**
 * A press or a key runs the waiting passes first, so what it acts on was measured after the latest commit. Window
 * capture: before any handler of the page's own.
 */
export function flushArmingOnInput(target: Pick<EventTarget, "addEventListener">) {
  if (flushing) return;
  flushing = true;
  target.addEventListener("pointerdown", flushArming, true);
  target.addEventListener("keydown", flushArming, true);
}

/**
 * An arming pass once per frame, however many commits come before it: each pass reads layout, and a read after a commit
 * restyles bb's whole page, so one read per frame (with the restyle the frame does anyway) instead of one per commit.
 */
export function framePass(pass: () => void, frames: Frames) {
  let id: number | null = null;
  const run = () => {
    if (id === null) return;
    frames.cancel(id);
    id = null;
    waiting.delete(run);
    pass();
  };
  return {
    mark() {
      if (id !== null) return;
      id = frames.request(run);
      waiting.add(run);
    },
    dispose() {
      if (id !== null) frames.cancel(id);
      id = null;
      waiting.delete(run);
    },
  };
}
