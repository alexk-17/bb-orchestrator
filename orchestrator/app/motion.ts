import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Workstream, WorkstreamStage } from "../core/workstreams.ts";

export const MOTION = {
  ease: "cubic-bezier(.2, 0, 0, 1)",
  easeExit: "cubic-bezier(.4, 0, 1, 1)",
  easePop: "cubic-bezier(.34, 1.4, .64, 1)",
  livePulseMs: 2400,
  liveSheenMs: 3200,
  stageMs: 180,
  progressMs: 240,
  enterMs: 180,
  enterStaggerMs: 30,
  enterStaggerMaxMs: 150,
  exitMs: 120,
  moveMs: 240,
  finishMs: 1100,
  finishPhoneMs: 800,
  finishMarkMs: 240,
} as const;

export const MOTION_CAPS = {
  sheen: { desktop: 6, phone: 3 },
  pulse: { desktop: 4, phone: 2 },
  enter: { desktop: 6, phone: 4 },
  exit: { desktop: 4, phone: 4 },
  move: { desktop: 10, phone: 6 },
  finish: { desktop: 3, phone: 2 },
} as const;

const STAGE_ORDER: Record<WorkstreamStage, number> = {
  scoping: 0,
  planning: 1,
  building: 2,
  "in review": 3,
  shipping: 4,
};

export const motionCss = `
[data-orch],
[data-move-projects],
[data-project-screen] {
  --motion-ease: ${MOTION.ease};
  --motion-ease-exit: ${MOTION.easeExit};
  --motion-ease-pop: ${MOTION.easePop};
  --motion-live-pulse: ${MOTION.livePulseMs}ms;
  --motion-live-sheen: ${MOTION.liveSheenMs}ms;
  --motion-stage: ${MOTION.stageMs}ms;
  --motion-progress: ${MOTION.progressMs}ms;
  --motion-enter: ${MOTION.enterMs}ms;
  --motion-enter-stagger: ${MOTION.enterStaggerMs}ms;
  --motion-exit: ${MOTION.exitMs}ms;
  --motion-move: ${MOTION.moveMs}ms;
  --motion-finish: ${MOTION.finishMs}ms;
  --motion-finish-mark: ${MOTION.finishMarkMs}ms;
}
[data-orch][data-phone],
[data-move-projects][data-phone],
[data-project-screen] {
  --motion-enter-stagger: 0ms;
  --motion-finish: ${MOTION.finishPhoneMs}ms;
}
@keyframes orch-live-pulse  { 0% { transform: scale(1); opacity: .5; } 60%, 100% { transform: scale(2.6); opacity: 0; } }
@keyframes orch-live-sheen  { 0% { transform: translateX(-100%); } 34%, 100% { transform: translateX(200%); } }
@keyframes orch-stage-in    { from { opacity: 0; transform: translateY(5px); } }
@keyframes orch-row-in      { from { opacity: 0; transform: translateY(-4px); } }
@keyframes orch-row-out     { to   { opacity: 0; } }
@keyframes orch-finish-wash { 0% { opacity: 0; } 15%, 55% { opacity: 1; } 100% { opacity: 0; } }
@keyframes orch-finish-mark { from { opacity: 0; transform: scale(.6); } }

.tf-dot { position: relative; }
.tf-dot[data-live]::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: inherit;
  pointer-events: none;
  animation: orch-live-pulse var(--motion-live-pulse) ease-in-out infinite;
}
[data-workstream] { position: relative; }
[data-workstream] .ws-stg { position: relative; overflow: hidden; }
[data-workstream] .ws-stg-lbl { display: inline-block; }
[data-workstream][data-live] .ws-stg::after {
  content: "";
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  width: 50%;
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--foreground) 14%, transparent), transparent);
  transform: translateX(-100%);
  pointer-events: none;
  animation: orch-live-sheen var(--motion-live-sheen) ease-in-out infinite;
}
[data-workstream][data-finishing] { pointer-events: none; }
[data-workstream][data-finishing]::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 6px;
  pointer-events: none;
  background: color-mix(in srgb, var(--p-done, var(--ws-done)) 14%, transparent);
  opacity: 0;
  animation: orch-finish-wash var(--motion-finish) ease-out;
}
[data-workstream] .ws-mark { display: none; }
[data-workstream][data-finishing] .ws-mark {
  display: inline-block;
  margin-inline-end: 4px;
  animation: orch-finish-mark var(--motion-finish-mark) var(--motion-ease-pop) backwards;
}
[data-orch][data-phone] [data-workstream][data-finishing] .ws-mark,
[data-move-projects][data-phone] [data-workstream][data-finishing] .ws-mark,
[data-project-screen] [data-workstream][data-finishing] .ws-mark { animation: none; }
[data-motion-paused] .tf-dot[data-live]::after,
[data-motion-paused] [data-workstream][data-live] .ws-stg::after { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) {
  [data-orch],
  [data-move-projects],
  [data-project-screen] {
    --motion-live-pulse: 0ms;
    --motion-live-sheen: 0ms;
    --motion-stage: 0ms;
    --motion-progress: 0ms;
    --motion-enter: 0ms;
    --motion-enter-stagger: 0ms;
    --motion-exit: 0ms;
    --motion-move: 0ms;
    --motion-finish: 0ms;
    --motion-finish-mark: 0ms;
  }
  .tf-dot[data-live]::after,
  [data-workstream][data-live] .ws-stg::after,
  [data-workstream][data-finishing]::after,
  [data-workstream][data-finishing] .ws-mark { animation: none; }
}
`;

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function canAnimate(): boolean {
  if (typeof document === "undefined" || typeof window === "undefined") return false;
  if (document.visibilityState === "hidden") return false;
  return !prefersReducedMotion();
}

export function useMotionPausedAttr(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => {
      const el = ref.current;
      if (!el) return;
      el.toggleAttribute("data-motion-paused", document.hidden);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [ref]);
}

export function pickLiveWorkstreamIds(groups: readonly (readonly Workstream[])[], phone: boolean): Set<string> {
  const limit = phone ? MOTION_CAPS.sheen.phone : MOTION_CAPS.sheen.desktop;
  const out = new Set<string>();
  for (const list of groups) {
    for (const w of list) {
      if (out.size >= limit) return out;
      if (w.running) out.add(w.id);
    }
  }
  return out;
}

export function pickLiveThreadDotKeys(
  leadRunning: boolean,
  threads: readonly { address: string; state: string }[],
  phone: boolean,
): Set<string> {
  const limit = phone ? MOTION_CAPS.pulse.phone : MOTION_CAPS.pulse.desktop;
  const out = new Set<string>();
  if (leadRunning && out.size < limit) out.add("lead");
  for (const t of threads) {
    if (out.size >= limit) break;
    if (t.state === "running") out.add(t.address);
  }
  return out;
}

export function useStageSwapMotion(
  labelRef: RefObject<HTMLElement | null>,
  stage: WorkstreamStage,
  backTo: boolean,
  phone: boolean,
): void {
  const prevRef = useRef<WorkstreamStage | null>(null);
  const animRef = useRef<Animation | null>(null);

  useEffect(
    () => () => {
      animRef.current?.cancel();
      animRef.current = null;
    },
    [],
  );

  useLayoutEffect(() => {
    const prev = prevRef.current;
    prevRef.current = stage;
    if (prev === null || prev === stage) return;
    const el = labelRef.current;
    if (!el || !canAnimate() || typeof el.animate !== "function") return;
    animRef.current?.cancel();
    const back = backTo || STAGE_ORDER[stage] < STAGE_ORDER[prev];
    const fromTransform = phone ? "none" : `translateY(${back ? -5 : 5}px)`;
    animRef.current = el.animate(
      [
        { opacity: 0, transform: fromTransform },
        { opacity: 1, transform: "none" },
      ],
      { duration: MOTION.stageMs, easing: MOTION.ease },
    );
  }, [labelRef, stage, backTo, phone]);
}

function viewportState(container: HTMLElement): { top: number; bottom: number; height: number; scrollOffset: number } {
  const scroller = container.closest<HTMLElement>(".p-scroll, .orch-pane__scroll, [data-reorder-list]");
  if (scroller) {
    const r = scroller.getBoundingClientRect();
    return { top: r.top - 40, bottom: r.bottom + 40, height: Math.max(200, r.height), scrollOffset: scroller.scrollTop - r.top };
  }
  const vh = typeof window !== "undefined" ? window.innerHeight || 900 : 900;
  const sy = typeof window !== "undefined" ? window.scrollY || 0 : 0;
  return { top: -40, bottom: vh + 40, height: vh, scrollOffset: sy };
}

function isRectVisible(rect: { top: number; bottom: number }, vp: { top: number; bottom: number }): boolean {
  return rect.bottom >= vp.top && rect.top <= vp.bottom;
}

export function useFlipOrder(
  containerRef: RefObject<HTMLElement | null>,
  itemAttr: string,
  keys: readonly string[],
  opts: { phone?: boolean; disabled?: boolean; skipRef?: { current: boolean } } = {},
): void {
  const prevSigRef = useRef<string | null>(null);
  const prevTopsRef = useRef<Map<string, number>>(new Map());
  const animsRef = useRef<Map<HTMLElement, Animation>>(new Map());
  const keysSig = keys.join("\0");

  useEffect(() => {
    const anims = animsRef.current;
    return () => {
      for (const a of anims.values()) a.cancel();
      anims.clear();
    };
  }, []);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    if (prevSigRef.current === keysSig) return;
    const isFirst = prevSigRef.current === null;
    prevSigRef.current = keysSig;

    const vp = viewportState(container);
    const nodes = Array.from(container.querySelectorAll<HTMLElement>(`:scope > [${itemAttr}]`));
    const nextTops = new Map<string, number>();
    const nodeByKey = new Map<string, HTMLElement>();
    const rectByKey = new Map<string, DOMRect>();
    for (const node of nodes) {
      const k = node.getAttribute(itemAttr);
      if (!k) continue;
      const r = node.getBoundingClientRect();
      nextTops.set(k, r.top + vp.scrollOffset);
      nodeByKey.set(k, node);
      rectByKey.set(k, r);
    }

    const prevTops = prevTopsRef.current;
    prevTopsRef.current = nextTops;
    const skipped = !!opts.skipRef?.current;
    if (opts.skipRef) opts.skipRef.current = false;
    if (isFirst || opts.disabled || skipped || !canAnimate() || typeof Element === "undefined" || typeof Element.prototype.animate !== "function") {
      return;
    }

    const movers: Array<{ el: HTMLElement; dy: number }> = [];
    for (const [k, afterTop] of nextTops) {
      const beforeTop = prevTops.get(k);
      if (beforeTop === undefined) continue;
      const dy = beforeTop - afterTop;
      if (Math.abs(dy) <= 0.5 || Math.abs(dy) > vp.height * 1.5) continue;
      const r = rectByKey.get(k)!;
      const beforeViewTop = beforeTop - vp.scrollOffset;
      if (!isRectVisible(r, vp) && !isRectVisible({ top: beforeViewTop, bottom: beforeViewTop + r.height }, vp)) continue;
      movers.push({ el: nodeByKey.get(k)!, dy });
    }

    const cap = opts.phone ? MOTION_CAPS.move.phone : MOTION_CAPS.move.desktop;
    if (movers.length === 0 || movers.length > cap) return;

    for (const { el, dy } of movers) {
      animsRef.current.get(el)?.cancel();
      const anim = el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], {
        duration: MOTION.moveMs,
        easing: MOTION.ease,
      });
      animsRef.current.set(el, anim);
      anim.onfinish = () => {
        if (animsRef.current.get(el) === anim) animsRef.current.delete(el);
      };
    }
  }, [containerRef, itemAttr, keysSig, opts.phone, opts.disabled]);
}

export interface RenderedWorkstream {
  w: Workstream;
  leaving: "finish" | "exit" | null;
}

interface HeldWorkstream {
  w: Workstream;
  index: number;
  phase: "finish" | "exit";
  token: number;
}

export function mergeHeldWorkstreams(
  visible: readonly Workstream[],
  held: readonly HeldWorkstream[],
): RenderedWorkstream[] {
  const liveIds = new Set(visible.map((w) => w.id));
  const activeHeld = held.filter((h) => !liveIds.has(h.w.id));
  const out: RenderedWorkstream[] = visible.map((w) => ({ w, leaving: null }));
  const sortedHeld = [...activeHeld].sort((a, b) => a.index - b.index);
  for (const h of sortedHeld) {
    const at = Math.max(0, Math.min(h.index, out.length));
    out.splice(at, 0, { w: h.w, leaving: h.phase });
  }
  return out;
}

export function classifyLeavingWorkstreams(
  prevVisible: readonly Workstream[],
  nextVisibleIds: ReadonlySet<string>,
  allLiveIds: ReadonlySet<string>,
  alreadyHeldIds: ReadonlySet<string>,
  phone: boolean,
): Array<{ w: Workstream; index: number; phase: "finish" | "exit" }> {
  const leaving: Array<{ w: Workstream; index: number }> = [];
  prevVisible.forEach((w, index) => {
    if (!nextVisibleIds.has(w.id) && !alreadyHeldIds.has(w.id)) leaving.push({ w, index });
  });
  const exitCap = phone ? MOTION_CAPS.exit.phone : MOTION_CAPS.exit.desktop;
  if (leaving.length === 0 || leaving.length > exitCap) return [];
  let finishLeft = phone ? MOTION_CAPS.finish.phone : MOTION_CAPS.finish.desktop;
  return leaving.map(({ w, index }) => {
    const finished = !allLiveIds.has(w.id) && w.stage === "shipping";
    if (finished && finishLeft > 0) {
      finishLeft--;
      return { w, index, phase: "finish" as const };
    }
    return { w, index, phase: "exit" as const };
  });
}

export function useWorkstreamRowsMotion(
  containerRef: RefObject<HTMLElement | null>,
  visible: readonly Workstream[],
  allLiveIds: ReadonlySet<string>,
  opts: { phone: boolean; suppressHold?: boolean },
): RenderedWorkstream[] {
  const [held, setHeld] = useState<HeldWorkstream[]>([]);
  const tokenRef = useRef(0);
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
  const animsRef = useRef<Map<HTMLElement, Animation>>(new Map());
  const prevVisibleRef = useRef<readonly Workstream[] | null>(null);
  const prevRenderedIdsRef = useRef<Set<string> | null>(null);
  const prevTopsRef = useRef<Map<string, number>>(new Map());
  const prevSigRef = useRef<string | null>(null);

  const visibleIds = new Set(visible.map((w) => w.id));
  const activeHeld = held.filter((h) => !visibleIds.has(h.w.id));
  const rendered = mergeHeldWorkstreams(visible, activeHeld);
  const renderedSig = rendered.map((r) => `${r.w.id}:${r.leaving ?? ""}`).join("\0");

  useEffect(() => {
    const timers = timersRef.current;
    const anims = animsRef.current;
    return () => {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      for (const a of anims.values()) a.cancel();
      anims.clear();
    };
  }, []);

  useLayoutEffect(() => {
    if (held.length !== activeHeld.length) {
      for (const h of held) {
        if (visibleIds.has(h.w.id)) {
          const t = timersRef.current.get(h.token);
          if (t) {
            clearTimeout(t);
            timersRef.current.delete(h.token);
          }
        }
      }
      setHeld(activeHeld);
      return;
    }

    const container = containerRef.current;
    if (!container) return;
    if (prevSigRef.current === renderedSig) {
      prevVisibleRef.current = visible;
      return;
    }

    const prevVisible = prevVisibleRef.current;
    const vp = viewportState(container);
    if (prevVisible === null) {
      prevSigRef.current = renderedSig;
      prevVisibleRef.current = visible;
      const initNodes = Array.from(container.querySelectorAll<HTMLElement>("[data-workstream]"));
      const initTops = new Map<string, number>();
      const initIds = new Set<string>();
      for (const el of initNodes) {
        const id = el.getAttribute("data-workstream");
        if (!id) continue;
        initTops.set(id, el.getBoundingClientRect().top + vp.scrollOffset);
        initIds.add(id);
      }
      prevTopsRef.current = initTops;
      prevRenderedIdsRef.current = initIds;
      return;
    }

    const alreadyHeldIds = new Set(activeHeld.map((h) => h.w.id));
    if (!opts.suppressHold && canAnimate()) {
      const classified = classifyLeavingWorkstreams(prevVisible, visibleIds, allLiveIds, alreadyHeldIds, opts.phone);
      if (classified.length > 0) {
        const visibleLeaving = classified.filter(({ w }) => {
          const contentTop = prevTopsRef.current.get(w.id);
          if (contentTop === undefined) return true;
          const viewTop = contentTop - vp.scrollOffset;
          return isRectVisible({ top: viewTop, bottom: viewTop + 32 }, vp);
        });
        if (visibleLeaving.length > 0) {
          const addedHolds: HeldWorkstream[] = visibleLeaving.map((item) => ({
            ...item,
            token: ++tokenRef.current,
          }));
          prevVisibleRef.current = visible;
          setHeld((cur) => [...cur.filter((h) => !visibleIds.has(h.w.id)), ...addedHolds]);
          for (const h of addedHolds) {
            if (h.phase === "finish") {
              const finishMs = opts.phone ? MOTION.finishPhoneMs : MOTION.finishMs;
              const t1 = setTimeout(() => {
                timersRef.current.delete(h.token);
                const el = containerRef.current?.querySelector<HTMLElement>(`[data-workstream="${CSS.escape(h.w.id)}"]`);
                if (el && canAnimate() && typeof el.animate === "function") {
                  el.animate([{ opacity: 1 }, { opacity: 0 }], {
                    duration: MOTION.exitMs,
                    easing: MOTION.easeExit,
                    fill: "forwards",
                  });
                }
                const t2 = setTimeout(() => {
                  timersRef.current.delete(h.token);
                  setHeld((cur) => cur.filter((x) => x.token !== h.token));
                }, MOTION.exitMs);
                timersRef.current.set(h.token, t2);
              }, finishMs);
              timersRef.current.set(h.token, t1);
            } else {
              const t = setTimeout(() => {
                timersRef.current.delete(h.token);
                setHeld((cur) => cur.filter((x) => x.token !== h.token));
              }, MOTION.exitMs);
              timersRef.current.set(h.token, t);
            }
          }
          // Preserve prevTopsRef so the synchronous re-render with held rows keeps their anchors
          return;
        }
      }
    }

    prevSigRef.current = renderedSig;
    prevVisibleRef.current = visible;

    const nodes = Array.from(container.querySelectorAll<HTMLElement>("[data-workstream]"));
    const nextTops = new Map<string, number>();
    const nodeById = new Map<string, HTMLElement>();
    const rectById = new Map<string, DOMRect>();
    const nextIds = new Set<string>();
    for (const el of nodes) {
      const id = el.getAttribute("data-workstream");
      if (!id) continue;
      const r = el.getBoundingClientRect();
      nextTops.set(id, r.top + vp.scrollOffset);
      nodeById.set(id, el);
      rectById.set(id, r);
      nextIds.add(id);
    }

    const prevTops = prevTopsRef.current;
    const prevIds = prevRenderedIdsRef.current ?? new Set<string>();
    prevTopsRef.current = nextTops;
    prevRenderedIdsRef.current = nextIds;

    if (!canAnimate() || typeof Element === "undefined" || typeof Element.prototype.animate !== "function") {
      return;
    }

    for (const r of rendered) {
      if (r.leaving !== "exit") continue;
      const el = nodeById.get(r.w.id);
      if (!el || animsRef.current.has(el)) continue;
      const anim = el.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: MOTION.exitMs,
        easing: MOTION.easeExit,
        fill: "forwards",
      });
      animsRef.current.set(el, anim);
      anim.onfinish = () => {
        if (animsRef.current.get(el) === anim) animsRef.current.delete(el);
      };
    }

    const movers: Array<{ el: HTMLElement; dy: number }> = [];
    for (const r of rendered) {
      if (r.leaving) continue;
      const beforeTop = prevTops.get(r.w.id);
      const afterTop = nextTops.get(r.w.id);
      if (beforeTop === undefined || afterTop === undefined) continue;
      const dy = beforeTop - afterTop;
      if (Math.abs(dy) <= 0.5 || Math.abs(dy) > vp.height * 1.5) continue;
      const rect = rectById.get(r.w.id)!;
      const beforeViewTop = beforeTop - vp.scrollOffset;
      if (!isRectVisible(rect, vp) && !isRectVisible({ top: beforeViewTop, bottom: beforeViewTop + rect.height }, vp)) continue;
      movers.push({ el: nodeById.get(r.w.id)!, dy });
    }
    const moveCap = opts.phone ? MOTION_CAPS.move.phone : MOTION_CAPS.move.desktop;
    if (movers.length > 0 && movers.length <= moveCap) {
      for (const { el, dy } of movers) {
        animsRef.current.get(el)?.cancel();
        const anim = el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], {
          duration: MOTION.moveMs,
          easing: MOTION.ease,
        });
        animsRef.current.set(el, anim);
        anim.onfinish = () => {
          if (animsRef.current.get(el) === anim) animsRef.current.delete(el);
        };
      }
    }

    const enterCap = opts.phone ? MOTION_CAPS.enter.phone : MOTION_CAPS.enter.desktop;
    let entered = 0;
    for (const r of rendered) {
      if (entered >= enterCap) break;
      if (r.leaving || prevIds.has(r.w.id)) continue;
      const rect = rectById.get(r.w.id);
      const el = nodeById.get(r.w.id);
      if (!rect || !el || !isRectVisible(rect, vp)) continue;
      animsRef.current.get(el)?.cancel();
      const delay = opts.phone ? 0 : Math.min(entered * MOTION.enterStaggerMs, MOTION.enterStaggerMaxMs);
      const anim = el.animate(
        [
          { opacity: 0, transform: opts.phone ? "none" : "translateY(-4px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: MOTION.enterMs, easing: MOTION.ease, delay, fill: "backwards" },
      );
      animsRef.current.set(el, anim);
      anim.onfinish = () => {
        if (animsRef.current.get(el) === anim) animsRef.current.delete(el);
      };
      entered++;
    }
  }, [containerRef, renderedSig, held.length, activeHeld.length, opts.phone, opts.suppressHold]);

  return rendered;
}
