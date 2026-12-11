import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Workstream, WorkstreamStage } from "../core/workstreams.ts";

export const MOTION = {
  ease: "cubic-bezier(.2, 0, 0, 1)",
  easeExit: "cubic-bezier(.4, 0, 1, 1)",
  easePop: "cubic-bezier(.34, 1.4, .64, 1)",
  livePulseMs: 2400,
  liveSheenMs: 3200,
  buildShimmerMs: 2800,
  buildDotMs: 2600,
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
[data-project-screen],
[data-stage-track],
[data-ws-list] {
  --motion-ease: ${MOTION.ease};
  --motion-ease-exit: ${MOTION.easeExit};
  --motion-ease-pop: ${MOTION.easePop};
  --motion-live-pulse: ${MOTION.livePulseMs}ms;
  --motion-live-sheen: ${MOTION.liveSheenMs}ms;
  --motion-build-shimmer: ${MOTION.buildShimmerMs}ms;
  --motion-build-dot: ${MOTION.buildDotMs}ms;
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
@keyframes orch-build-shimmer { 0% { transform: translateX(-100%); opacity: 0; } 20% { opacity: 1; } 68% { transform: translateX(240%); opacity: 1; } 78%, 100% { transform: translateX(240%); opacity: 0; } }
@keyframes orch-build-dot   { 0%, 100% { transform: scale(1); opacity: 1; } 50% { transform: scale(1.22); opacity: .55; } }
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
[data-workstream][data-stage="building"][data-live] .ws-stg::after {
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
[data-stage-track] .st-col[data-stage-seg="building"][data-lit="true"] .st-seg {
  position: relative;
  overflow: hidden;
}
[data-stage-track] .st-col[data-stage-seg="building"][data-lit="true"] .st-seg::after {
  content: "";
  position: absolute;
  inset: 0;
  width: 45%;
  border-radius: inherit;
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--foreground) 24%, transparent), transparent);
  transform: translateX(-100%);
  pointer-events: none;
  animation: orch-build-shimmer var(--motion-build-shimmer, ${MOTION.buildShimmerMs}ms) ease-in-out infinite;
}
[data-stage-chip="building"] .sb-dot {
  animation: orch-build-dot var(--motion-build-dot, ${MOTION.buildDotMs}ms) ease-in-out infinite;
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
[data-motion-paused] [data-workstream][data-stage="building"][data-live] .ws-stg::after,
[data-motion-paused] [data-stage-track] .st-col[data-stage-seg="building"][data-lit="true"] .st-seg::after,
[data-motion-paused] [data-stage-chip="building"] .sb-dot { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) {
  [data-orch],
  [data-move-projects],
  [data-project-screen],
  [data-stage-track],
  [data-ws-list] {
    --motion-live-pulse: 0ms;
    --motion-live-sheen: 0ms;
    --motion-build-shimmer: 0ms;
    --motion-build-dot: 0ms;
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
  [data-workstream][data-stage="building"][data-live] .ws-stg::after,
  [data-stage-track] .st-col[data-stage-seg="building"][data-lit="true"] .st-seg::after,
  [data-stage-chip="building"] .sb-dot,
  [data-workstream][data-finishing]::after,
  [data-workstream][data-finishing] .ws-mark { animation: none; }
}
` + buildProgressMotionCss() + buildStateMotionCss() + buildFoldDrawerMotionCss() + buildSkeletonMotionCss() + buildSettleMotionCss();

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

// --- Motion 1: live progress bars & hairline loaders ---

function progressMotionTokens() {
  return {
    fillMs: MOTION.progressMs,
    sheenMs: 2800,
    hairlineMs: 2600,
    loopMs: 3600,
    loopFadeMs: 260,
    ease: MOTION.ease,
  } as const;
}

export const PROGRESS_MOTION = progressMotionTokens();

export const PROGRESS_MOTION_CAPS = {
  barSheen: MOTION_CAPS.sheen,
  hairline: MOTION_CAPS.pulse,
} as const;

const STAGE_PROGRESS_RATIO: Record<WorkstreamStage, number> = {
  scoping: 0.2,
  planning: 0.4,
  building: 0.6,
  "in review": 0.8,
  shipping: 1,
};

export function clampProgressRatio(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return Number(value.toFixed(4));
}

export function stageProgressRatio(stage: WorkstreamStage): number {
  return STAGE_PROGRESS_RATIO[stage];
}

export function pickLiveProgressKeys(keys: Iterable<string>, phone: boolean): Set<string> {
  const limit = phone ? PROGRESS_MOTION_CAPS.barSheen.phone : PROGRESS_MOTION_CAPS.barSheen.desktop;
  const out = new Set<string>();
  for (const key of keys) {
    if (out.size >= limit) break;
    out.add(key);
  }
  return out;
}

export function pickLiveHairlineKeys(keys: Iterable<string>, phone: boolean): Set<string> {
  const limit = phone ? PROGRESS_MOTION_CAPS.hairline.phone : PROGRESS_MOTION_CAPS.hairline.desktop;
  const out = new Set<string>();
  for (const key of keys) {
    if (out.size >= limit) break;
    out.add(key);
  }
  return out;
}

export function useBorderLoopPresence(live: boolean): { mounted: boolean; fading: boolean } {
  const [held, setHeld] = useState(live);

  useLayoutEffect(() => {
    if (live) {
      if (!held) setHeld(true);
      return;
    }
    if (!held) return;
    if (!canAnimate()) {
      setHeld(false);
      return;
    }
    const t = setTimeout(() => setHeld(false), PROGRESS_MOTION.loopFadeMs + 40);
    return () => clearTimeout(t);
  }, [live, held]);

  return { mounted: live || held, fading: !live && held };
}

function buildProgressMotionCss(): string {
  const m = progressMotionTokens();
  return `
[data-orch],
[data-move-projects],
[data-project-screen],
[data-project-expand],
[data-stage-track],
[data-ws-list],
[data-thread-flow],
[data-progress-bar],
[data-hairline-live],
[data-hairline-loop] {
  --motion-bar-fill: ${m.fillMs}ms;
  --motion-bar-sheen: ${m.sheenMs}ms;
  --motion-hairline: ${m.hairlineMs}ms;
  --motion-border-loop: ${m.loopMs}ms;
  --motion-border-loop-fade: ${m.loopFadeMs}ms;
}
@keyframes orch-bar-pulse    { 0%, 100% { opacity: 0; } 50% { opacity: .28; } }
@keyframes orch-bar-sheen    { 0% { transform: translateX(-100%); opacity: 0; } 18% { opacity: 1; } 64% { transform: translateX(240%); opacity: 1; } 76%, 100% { transform: translateX(240%); opacity: 0; } }
@keyframes orch-hairline-run { 0% { transform: translateX(-100%) scale(.72, 1); opacity: 0; } 14% { opacity: .9; } 52% { transform: translateX(108%) scale(1.12, 1); opacity: 1; } 82% { transform: translateX(285%) scale(.68, 1); opacity: 0; } 100% { transform: translateX(285%) scale(.68, 1); opacity: 0; } }
@keyframes orch-border-loop  { from { transform: translate(-50%, -50%) rotate(0deg); } to { transform: translate(-50%, -50%) rotate(1turn); } }

[data-progress-fill] {
  transform-origin: left center;
  transition: transform var(--motion-bar-fill, 240ms) var(--motion-ease, ${m.ease});
}
[data-bar-live] {
  position: relative;
  overflow: hidden;
}
[data-bar-live]::after {
  content: "";
  position: absolute;
  inset-block: 0;
  left: 0;
  width: 45%;
  border-radius: inherit;
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--foreground) 18%, transparent), transparent);
  transform: translateX(-100%);
  pointer-events: none;
  animation: orch-bar-sheen var(--motion-bar-sheen, ${m.sheenMs}ms) ease-in-out infinite;
}
[data-progress-bar][data-bar-live]::after,
[data-stage-track] .st-col[data-lit="true"] .st-seg[data-bar-live]::after,
[data-stage-track] .st-col[data-lit="true"] .st-seg[data-bar-idle]::after {
  content: none;
  animation: none;
  opacity: 0;
}
[data-progress-bar][data-bar-live] > [data-progress-fill] {
  overflow: hidden;
}
[data-progress-bar][data-bar-live] > [data-progress-fill]::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--foreground);
  opacity: 0;
  pointer-events: none;
  animation: orch-bar-pulse var(--motion-bar-sheen, ${m.sheenMs}ms) ease-in-out infinite;
}
[data-progress-bar][data-bar-live] > [data-progress-fill]::after {
  content: "";
  position: absolute;
  inset-block: 0;
  left: 0;
  width: 45%;
  border-radius: inherit;
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--foreground) 34%, transparent), transparent);
  transform: translateX(-100%);
  pointer-events: none;
  animation: orch-bar-sheen var(--motion-bar-sheen, ${m.sheenMs}ms) ease-in-out infinite;
}
.orch-hairline {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  overflow: hidden;
  pointer-events: none;
  padding: 1.5px 1.5px 0 1.5px;
  -webkit-mask: linear-gradient(var(--foreground) 0 0) content-box, linear-gradient(var(--foreground) 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(var(--foreground) 0 0) content-box, linear-gradient(var(--foreground) 0 0);
  mask-composite: exclude;
  z-index: 2;
}
[data-slot="card"] > .orch-hairline:not([data-hairline-loop]),
[data-slot="item"][data-variant="outline"] > .orch-hairline:not([data-hairline-loop]),
[data-thread-flow] .tf-node > .orch-hairline,
[data-thread-flow] .tf-out-btn > .orch-hairline {
  inset: -1px;
  padding: 1px 1px 0 1px;
}
[data-thread-flow][data-phone="true"] .tf-node > .orch-hairline,
[data-thread-flow][data-phone="true"] .tf-out-btn > .orch-hairline {
  inset: 0;
  padding: 1.5px 0 0 0;
}
[data-pane-body] > .orch-hairline,
[data-talk-sheet] > .orch-hairline,
[data-project-detail] > .orch-hairline {
  inset: 0;
  border-radius: 0;
  padding: 2px 0 0 0;
}
.orch-hairline[data-tone="running"] { --orch-hairline-c: var(--sb-running); }
.orch-hairline[data-tone="ci"] { --orch-hairline-c: var(--sb-waiting); }
.orch-hairline::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 10px;
  background: linear-gradient(180deg, color-mix(in srgb, var(--orch-hairline-c, var(--sb-building, var(--primary))) 22%, transparent) 0, color-mix(in srgb, var(--orch-hairline-c, var(--sb-building, var(--primary))) 22%, transparent) 2px, transparent 10px);
}
.orch-hairline::after {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  width: 36%;
  height: 12px;
  border-radius: 9999px;
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--orch-hairline-c, var(--sb-building, var(--primary))) 82%, transparent), transparent);
  transform-origin: left center;
  transform: translateX(-100%);
  animation: orch-hairline-run var(--motion-hairline, ${m.hairlineMs}ms) cubic-bezier(.4, 0, .2, 1) infinite;
}
.orch-hairline[data-hairline-loop] {
  inset: -1px;
  padding: 1px;
  container-type: size;
  opacity: 1;
  transition: opacity var(--motion-border-loop-fade, ${m.loopFadeMs}ms) var(--motion-ease, ${m.ease});
}
.orch-hairline[data-hairline-loop][data-hairline-fading] {
  opacity: 0;
}
.orch-hairline[data-hairline-loop]::before {
  inset: 0;
  height: auto;
  background: color-mix(in srgb, var(--orch-hairline-c, var(--sb-building, var(--primary))) 16%, transparent);
}
.orch-hairline[data-hairline-loop]::after {
  top: 50%;
  left: 50%;
  width: 160cqmax;
  height: 160cqmax;
  border-radius: 0;
  transform-origin: center;
  transform: translate(-50%, -50%) rotate(0deg);
  background: conic-gradient(from 0deg, transparent 0deg, color-mix(in srgb, var(--orch-hairline-c, var(--sb-building, var(--primary))) 14%, transparent) 16deg, color-mix(in srgb, var(--orch-hairline-c, var(--sb-building, var(--primary))) 56%, transparent) 44deg, color-mix(in srgb, var(--orch-hairline-c, var(--sb-building, var(--primary))) 74%, transparent) 58deg, color-mix(in srgb, var(--orch-hairline-c, var(--sb-building, var(--primary))) 22%, transparent) 78deg, transparent 94deg);
  animation: orch-border-loop var(--motion-border-loop, ${m.loopMs}ms) linear infinite;
}
[data-motion-paused],
[data-motion-paused] [data-stage-track],
[data-motion-paused] [data-progress-bar],
[data-motion-paused] [data-hairline-live],
[data-motion-paused] [data-hairline-loop] {
  --motion-bar-fill: 0ms;
  --motion-bar-sheen: 0ms;
  --motion-hairline: 0ms;
  --motion-border-loop: 0ms;
  --motion-border-loop-fade: 0ms;
}
[data-motion-paused] [data-progress-fill],
[data-motion-paused][data-progress-fill],
[data-motion-paused] [data-stage-track] .st-seg-fill,
[data-motion-paused] [data-project-expand] .pe-progress-fill,
[data-motion-paused] .orch-hairline[data-hairline-loop],
[data-motion-paused].orch-hairline[data-hairline-loop] {
  transition: none;
}
[data-motion-paused] [data-bar-live]::after,
[data-motion-paused][data-bar-live]::after,
[data-motion-paused] [data-progress-bar][data-bar-live] > [data-progress-fill]::before,
[data-motion-paused] [data-progress-bar][data-bar-live] > [data-progress-fill]::after,
[data-motion-paused][data-progress-bar][data-bar-live] > [data-progress-fill]::before,
[data-motion-paused][data-progress-bar][data-bar-live] > [data-progress-fill]::after,
[data-motion-paused] [data-stage-track] .st-col[data-lit="true"] .st-seg[data-bar-live]::after,
[data-motion-paused] .orch-hairline::after,
[data-motion-paused].orch-hairline::after,
[data-motion-paused] .orch-hairline[data-hairline-loop]::after,
[data-motion-paused].orch-hairline[data-hairline-loop]::after {
  animation: none;
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  [data-orch],
  [data-move-projects],
  [data-project-screen],
  [data-project-expand],
  [data-stage-track],
  [data-ws-list],
  [data-thread-flow],
  [data-progress-bar],
  [data-hairline-live],
  [data-hairline-loop] {
    --motion-bar-fill: 0ms;
    --motion-bar-sheen: 0ms;
    --motion-hairline: 0ms;
    --motion-border-loop: 0ms;
    --motion-border-loop-fade: 0ms;
  }
  [data-progress-fill],
  [data-stage-track] .st-seg-fill,
  [data-project-expand] .pe-progress-fill,
  .orch-hairline[data-hairline-loop] {
    transition: none;
  }
  [data-bar-live]::after,
  [data-progress-bar][data-bar-live] > [data-progress-fill]::before,
  [data-progress-bar][data-bar-live] > [data-progress-fill]::after,
  [data-stage-track] .st-col[data-lit="true"] .st-seg[data-bar-live]::after,
  .orch-hairline::after,
  .orch-hairline[data-hairline-loop]::after {
    animation: none;
    opacity: 0;
  }
}
`;
}

export const progressMotionCss = buildProgressMotionCss();

// --- Motion 2: live state pulses & flowing rail connectors ---

const STATE_MOTION_MS = {
  dotRingMs: 2800,
  dotGlowMs: 2800,
  railFlowMs: 2800,
  amberPulseMs: 3000,
} as const;

export const STATE_MOTION = STATE_MOTION_MS;

export type PulseKind = "live" | "amber" | "none";

const LIVE_AGENT_STATUSES: ReadonlySet<string> = new Set(["active", "pending", "starting", "stopping"]);

export function pulseForState(state: string): PulseKind {
  const s = state.trim().toLowerCase();
  if (s === "running" || s === "working" || LIVE_AGENT_STATUSES.has(s)) return "live";
  if (s === "needs you" || s === "blocked" || s === "failed" || s === "error") return "amber";
  return "none";
}

export function isProjectLive(
  project: {
    lead?: { status: string } | null;
    summary?: { leadWorking?: boolean; threads?: { working?: number } } | null;
  },
  lead?: { status: string } | null,
): boolean {
  if (project.summary?.leadWorking) return true;
  if ((project.summary?.threads?.working ?? 0) > 0) return true;
  if (lead && LIVE_AGENT_STATUSES.has(lead.status)) return true;
  if (project.lead && LIVE_AGENT_STATUSES.has(project.lead.status)) return true;
  return false;
}

export function pickLiveProjectDotSlugs<
  P extends {
    slug: string;
    lead?: { threadId: string; status: string } | null;
    summary?: { leadWorking?: boolean; threads?: { working?: number } } | null;
  },
>(projects: readonly P[], roster: readonly { threadId: string; status: string }[] | undefined, phone: boolean): Set<string> {
  const limit = phone ? MOTION_CAPS.pulse.phone : MOTION_CAPS.pulse.desktop;
  const out = new Set<string>();
  const byThread = roster ? new Map(roster.map((a) => [a.threadId, a] as const)) : null;
  for (const p of projects) {
    if (out.size >= limit) break;
    const lead = p.lead && byThread ? byThread.get(p.lead.threadId) : undefined;
    if (isProjectLive(p, lead)) out.add(p.slug);
  }
  return out;
}

function rosterRoleRank(role: string): number {
  if (role === "lead") return 0;
  if (role === "cos" || role === "steward") return 1;
  return 2;
}

function rosterThreadNum(address: string): number {
  const m = /:(\d+)$/.exec(address);
  return m ? Number(m[1]) : 0;
}

export function pickLiveRosterThreadIds(
  agents: Iterable<{ threadId: string; address: string; role: string; status: string }>,
  phone: boolean,
): Set<string> {
  const limit = phone ? MOTION_CAPS.pulse.phone : MOTION_CAPS.pulse.desktop;
  const live: Array<{ threadId: string; address: string; role: string }> = [];
  for (const a of agents) {
    if (LIVE_AGENT_STATUSES.has(a.status)) live.push(a);
  }
  live.sort((a, b) => rosterRoleRank(a.role) - rosterRoleRank(b.role) || rosterThreadNum(b.address) - rosterThreadNum(a.address));
  return new Set(live.slice(0, limit).map((a) => a.threadId));
}

export function pickFlowWorkstreamIds(groups: readonly (readonly Workstream[])[], phone: boolean): Set<string> {
  const limit = phone ? MOTION_CAPS.pulse.phone : MOTION_CAPS.pulse.desktop;
  const out = new Set<string>();
  for (const list of groups) {
    for (const w of list) {
      if (out.size >= limit) return out;
      if (w.running) out.add(w.id);
    }
  }
  return out;
}

export function pickAmberBadgeIds(
  items: readonly { id: string; status: string; priority?: number; at?: number }[],
  phone: boolean,
): Set<string> {
  const limit = phone ? MOTION_CAPS.pulse.phone : MOTION_CAPS.pulse.desktop;
  const eligible = items
    .map((item, idx) => ({ item, idx }))
    .filter(({ item }) => pulseForState(item.status) === "amber");
  eligible.sort(
    (a, b) =>
      (b.item.priority ?? 0) - (a.item.priority ?? 0) ||
      (b.item.at ?? 0) - (a.item.at ?? 0) ||
      a.idx - b.idx,
  );
  return new Set(eligible.slice(0, limit).map(({ item }) => item.id));
}

export function pickAmberWorkstreamIds(groups: readonly (readonly Workstream[])[], phone: boolean): Set<string> {
  const items: Array<{ id: string; status: string; priority: number; at: number }> = [];
  for (const list of groups) {
    for (const w of list) {
      if (!w.needsYou && !w.blocked) continue;
      items.push({
        id: w.id,
        status: w.needsYou ? "needs you" : "blocked",
        priority: w.needsYou ? 2 : 1,
        at: w.since ?? 0,
      });
    }
  }
  return pickAmberBadgeIds(items, phone);
}

export function rosterMotionCss(): string {
  return `
:root {
  --motion-dot-ring: 2800ms;
  --motion-dot-glow: 2800ms;
}
@keyframes orch-dot-glow { 0%, 100% { transform: scale(.92); opacity: .22; } 50% { transform: scale(1); opacity: .58; } }
@keyframes orch-dot-ring { 0% { transform: scale(1); opacity: .52; } 72%, 100% { transform: scale(2.35); opacity: 0; } }
.orch-roster-dot {
  position: relative;
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  flex: none;
  background: var(--sb-idle, var(--muted-foreground));
  color: var(--sb-idle, var(--muted-foreground));
  opacity: .55;
}
.orch-roster-dot[data-state="running"] {
  background: var(--sb-running, var(--success));
  color: var(--sb-running, var(--success));
  opacity: 1;
}
.orch-roster-dot[data-state="blocked"] {
  background: var(--motion-amber, var(--sb-waiting, var(--warning-text, var(--warning))));
  color: var(--motion-amber, var(--sb-waiting, var(--warning-text, var(--warning))));
  opacity: 1;
}
.orch-roster-dot[data-pulse="live"]::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  pointer-events: none;
  box-shadow: 0 0 6px 2.5px color-mix(in srgb, currentColor 65%, transparent);
  animation: orch-dot-glow var(--motion-dot-glow, 2800ms) ease-in-out infinite;
}
.orch-roster-dot[data-pulse="live"]::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  pointer-events: none;
  box-shadow: inset 0 0 0 1.25px currentColor;
  animation: orch-dot-ring var(--motion-dot-ring, 2800ms) cubic-bezier(.2, 0, 0, 1) infinite;
}
[data-motion-paused] .orch-roster-dot[data-pulse="live"]::before,
[data-motion-paused] .orch-roster-dot[data-pulse="live"]::after { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) {
  :root {
    --motion-dot-ring: 0ms;
    --motion-dot-glow: 0ms;
  }
  .orch-roster-dot[data-pulse="live"]::before,
  .orch-roster-dot[data-pulse="live"]::after { animation: none; opacity: 0; }
}
`;
}

function buildStateMotionCss(): string {
  return `
:root,
[data-orch],
[data-move-projects],
[data-desktop-projects],
[data-project-screen],
[data-thread-flow],
[data-ws-list] {
  --motion-dot-ring: 2800ms;
  --motion-dot-glow: 2800ms;
  --motion-rail-flow: 2800ms;
  --motion-amber-pulse: 3000ms;
  --motion-amber: var(--sb-waiting, var(--warning-text, var(--warning)));
}
@keyframes orch-dot-glow { 0%, 100% { transform: scale(.92); opacity: .22; } 50% { transform: scale(1); opacity: .58; } }
@keyframes orch-dot-ring { 0% { transform: scale(1); opacity: .52; } 72%, 100% { transform: scale(2.35); opacity: 0; } }
@keyframes orch-rail-stem-flow { 0% { transform: translateY(-100%); opacity: 0; } 18% { opacity: .88; } 78% { opacity: .88; } 100% { transform: translateY(230%); opacity: 0; } }
@keyframes orch-rail-elbow-flow { 0%, 26% { transform: translate(12px, -8px); opacity: 0; } 32% { transform: translate(12.125px, -6.125px); opacity: .55; } 38% { transform: translate(12.5px, -4.5px); opacity: .85; } 44% { transform: translate(13.125px, -3.125px); opacity: .9; } 50% { transform: translate(14px, -2px); opacity: .92; } 57% { transform: translate(15.125px, -1.125px); opacity: .9; } 64% { transform: translate(16.5px, -.5px); opacity: .85; } 70% { transform: translate(18.125px, -.125px); opacity: .78; } 76% { transform: translate(20px, 0px); opacity: .7; } 88%, 100% { transform: translate(23px, 0px); opacity: 0; } }
@keyframes orch-amber-pulse { 0%, 100% { opacity: 0; } 50% { opacity: .68; } }
@keyframes orch-amber-dot { 0% { transform: scale(1); opacity: .48; } 68%, 100% { transform: scale(2.1); opacity: 0; } }

[data-desktop-projects] .p-dot[data-tone="ok"] { color: var(--sb-running); }
[data-desktop-projects] .p-dot[data-tone="warn"] { color: var(--sb-needs-you); }
[data-desktop-projects] .p-dot[data-tone="bad"] { color: var(--sb-blocked); }
[data-desktop-projects] .p-dot[data-pulse="live"]::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  pointer-events: none;
  box-shadow: 0 0 7px 3px color-mix(in srgb, currentColor 65%, transparent);
  animation: orch-dot-glow var(--motion-dot-glow, 2800ms) ease-in-out infinite;
}
[data-desktop-projects] .p-dot[data-pulse="live"]::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  pointer-events: none;
  box-shadow: inset 0 0 0 1.25px currentColor;
  animation: orch-dot-ring var(--motion-dot-ring, 2800ms) var(--motion-ease, cubic-bezier(.2, 0, 0, 1)) infinite;
}

[data-thread-flow] .tf-dot[data-state="running"] { color: var(--sb-running); }
.tf-dot[data-live]::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  pointer-events: none;
  box-shadow: 0 0 6px 2.5px color-mix(in srgb, currentColor 65%, transparent);
  animation: orch-dot-glow var(--motion-dot-glow, 2800ms) ease-in-out infinite;
}
.tf-dot[data-live]::after {
  background: transparent;
  box-shadow: inset 0 0 0 1.25px currentColor;
  animation: orch-dot-ring var(--motion-dot-ring, 2800ms) var(--motion-ease, cubic-bezier(.2, 0, 0, 1)) infinite;
}

[data-status-badge="running"][data-pulse="live"] .sb-dot { position: relative; }
[data-status-badge="running"][data-pulse="live"] .sb-dot::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  pointer-events: none;
  box-shadow: 0 0 5px 2px color-mix(in srgb, currentColor 60%, transparent);
  animation: orch-dot-glow var(--motion-dot-glow, 2800ms) ease-in-out infinite;
}
[data-status-badge="running"][data-pulse="live"] .sb-dot::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  pointer-events: none;
  box-shadow: inset 0 0 0 1.25px currentColor;
  animation: orch-dot-ring var(--motion-dot-ring, 2800ms) var(--motion-ease, cubic-bezier(.2, 0, 0, 1)) infinite;
}

[data-ws-list] .ws-graph-item[data-pulse="live"] .ws-graph-glow {
  animation: orch-dot-glow var(--motion-dot-glow, 2800ms) ease-in-out infinite;
}
[data-ws-list] .ws-graph-item[data-pulse="live"] .ws-graph-ring {
  animation: orch-dot-ring var(--motion-dot-ring, 2800ms) var(--motion-ease, cubic-bezier(.2, 0, 0, 1)) infinite;
}
[data-ws-list] .ws-rail-flow-beam {
  animation: orch-rail-stem-flow var(--motion-rail-flow, 2800ms) ease-in-out infinite;
}
[data-ws-list] .ws-graph-flow-bead {
  animation: orch-rail-elbow-flow var(--motion-rail-flow, 2800ms) ease-in-out infinite;
}

[data-status-badge="needs you"][data-pulse="amber"],
[data-status-badge="blocked"][data-pulse="amber"] {
  position: relative;
  overflow: visible;
}
[data-status-badge="needs you"][data-pulse="amber"]::after,
[data-status-badge="blocked"][data-pulse="amber"]::after {
  content: "";
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  pointer-events: none;
  background: color-mix(in srgb, var(--motion-amber) 22%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--motion-amber) 52%, transparent);
  animation: orch-amber-pulse var(--motion-amber-pulse, 3000ms) ease-in-out infinite;
}
[data-status-badge="needs you"][data-pulse="amber"] .sb-dot,
[data-status-badge="blocked"][data-pulse="amber"] .sb-dot {
  position: relative;
}
[data-status-badge="needs you"][data-pulse="amber"] .sb-dot::after,
[data-status-badge="blocked"][data-pulse="amber"] .sb-dot::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 9999px;
  pointer-events: none;
  box-shadow: inset 0 0 0 1.25px var(--motion-amber);
  animation: orch-amber-dot var(--motion-amber-pulse, 3000ms) var(--motion-ease, cubic-bezier(.2, 0, 0, 1)) infinite;
}
[data-desktop-projects] .p-needs-pill[data-pulse="amber"] {
  position: relative;
}
[data-desktop-projects] .p-needs-pill[data-pulse="amber"]::before {
  content: "";
  position: absolute;
  inset: -1px;
  border-radius: inherit;
  pointer-events: none;
  background: color-mix(in srgb, var(--motion-amber) 22%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--motion-amber) 52%, transparent);
  animation: orch-amber-pulse var(--motion-amber-pulse, 3000ms) ease-in-out infinite;
}

[data-motion-paused] [data-desktop-projects] .p-dot[data-pulse="live"]::before,
[data-motion-paused] [data-desktop-projects] .p-dot[data-pulse="live"]::after,
[data-desktop-projects][data-motion-paused] .p-dot[data-pulse="live"]::before,
[data-desktop-projects][data-motion-paused] .p-dot[data-pulse="live"]::after,
[data-motion-paused] .tf-dot[data-live]::before,
[data-motion-paused] .tf-dot[data-live]::after,
[data-motion-paused] [data-status-badge="running"][data-pulse="live"] .sb-dot::before,
[data-motion-paused] [data-status-badge="running"][data-pulse="live"] .sb-dot::after,
[data-motion-paused] [data-ws-list] .ws-graph-item[data-pulse="live"] .ws-graph-glow,
[data-motion-paused] [data-ws-list] .ws-graph-item[data-pulse="live"] .ws-graph-ring,
[data-motion-paused] [data-ws-list] .ws-rail-flow-beam,
[data-motion-paused] [data-ws-list] .ws-graph-flow-bead,
[data-motion-paused] [data-status-badge="needs you"][data-pulse="amber"]::after,
[data-motion-paused] [data-status-badge="blocked"][data-pulse="amber"]::after,
[data-motion-paused] [data-status-badge="needs you"][data-pulse="amber"] .sb-dot::after,
[data-motion-paused] [data-status-badge="blocked"][data-pulse="amber"] .sb-dot::after,
[data-motion-paused] [data-desktop-projects] .p-needs-pill[data-pulse="amber"]::before,
[data-desktop-projects][data-motion-paused] .p-needs-pill[data-pulse="amber"]::before { animation-play-state: paused; }

@media (prefers-reduced-motion: reduce) {
  :root,
  [data-orch],
  [data-move-projects],
  [data-desktop-projects],
  [data-project-screen],
  [data-thread-flow],
  [data-ws-list] {
    --motion-dot-ring: 0ms;
    --motion-dot-glow: 0ms;
    --motion-rail-flow: 0ms;
    --motion-amber-pulse: 0ms;
  }
  [data-desktop-projects] .p-dot[data-pulse="live"]::before,
  [data-desktop-projects] .p-dot[data-pulse="live"]::after,
  .tf-dot[data-live]::before,
  .tf-dot[data-live]::after,
  [data-status-badge="running"][data-pulse="live"] .sb-dot::before,
  [data-status-badge="running"][data-pulse="live"] .sb-dot::after,
  [data-ws-list] .ws-graph-item[data-pulse="live"] .ws-graph-glow,
  [data-ws-list] .ws-graph-item[data-pulse="live"] .ws-graph-ring,
  [data-ws-list] .ws-rail-flow-beam,
  [data-ws-list] .ws-graph-flow-bead,
  [data-status-badge="needs you"][data-pulse="amber"]::after,
  [data-status-badge="blocked"][data-pulse="amber"]::after,
  [data-status-badge="needs you"][data-pulse="amber"] .sb-dot::after,
  [data-status-badge="blocked"][data-pulse="amber"] .sb-dot::after,
  [data-desktop-projects] .p-needs-pill[data-pulse="amber"]::before { animation: none; opacity: 0; }
}
`;
}

// --- Motion 3: smooth fold & drawer transitions ---

function foldDrawerMotionTokens() {
  return {
    foldOpenMs: 220,
    foldCloseMs: 180,
    chevronMs: 200,
    drawerOpenMs: 240,
    drawerCloseMs: 180,
    detailEnterMs: 200,
    detailExitMs: 180,
    ease: MOTION.ease,
    easeExit: MOTION.easeExit,
  } as const;
}

export const FOLD_DRAWER_MOTION = foldDrawerMotionTokens();

export const FOLD_DRAWER_MOTION_CAPS = {
  folds: MOTION_CAPS.exit,
} as const;

export type FoldPhase = "closed" | "opening" | "entering" | "open" | "closing";
export type DrawerPhase = "closed" | "opening" | "entering" | "open" | "closing";

const activeFoldTokens = new Set<number>();
let nextFoldToken = 1;

export function resetActiveFoldsForTest(): void {
  activeFoldTokens.clear();
}

export function isMotionPaused(el?: Element | null): boolean {
  if (typeof document === "undefined") return true;
  if (document.visibilityState === "hidden") return true;
  if (el && typeof el.closest === "function") return Boolean(el.closest("[data-motion-paused]"));
  return Boolean(
    document.documentElement?.hasAttribute?.("data-motion-paused") ||
      document.querySelector?.("[data-orch][data-motion-paused], [data-desktop-projects][data-motion-paused]"),
  );
}

export function canAnimateTransition(el?: Element | null): boolean {
  return canAnimate() && !isMotionPaused(el);
}

export function useFoldPresence(
  open: boolean,
  ref?: RefObject<HTMLElement | null>,
  opts: { phone?: boolean } = {},
): { mounted: boolean; phase: FoldPhase } {
  const [phase, setPhase] = useState<FoldPhase>(() => (open ? "open" : "closed"));
  const prevOpenRef = useRef(open);
  const tokenRef = useRef<number | null>(null);

  const releaseToken = () => {
    if (tokenRef.current !== null) {
      activeFoldTokens.delete(tokenRef.current);
      tokenRef.current = null;
    }
  };

  useEffect(() => releaseToken, []);

  useLayoutEffect(() => {
    const el = ref?.current ?? null;
    if (open !== prevOpenRef.current) {
      prevOpenRef.current = open;
      const cap = opts.phone ? FOLD_DRAWER_MOTION_CAPS.folds.phone : FOLD_DRAWER_MOTION_CAPS.folds.desktop;
      const allow = canAnimateTransition(el) && (tokenRef.current !== null || activeFoldTokens.size < cap);
      if (open) {
        if (!allow) {
          releaseToken();
          setPhase("open");
        } else if (phase === "closing") {
          if (tokenRef.current === null) {
            const tok = nextFoldToken++;
            tokenRef.current = tok;
            activeFoldTokens.add(tok);
          }
          setPhase("entering");
        } else if (phase === "closed") {
          const tok = nextFoldToken++;
          tokenRef.current = tok;
          activeFoldTokens.add(tok);
          setPhase("opening");
        }
      } else {
        if (!allow || phase === "closed" || phase === "opening") {
          releaseToken();
          setPhase("closed");
        } else {
          if (tokenRef.current === null) {
            const tok = nextFoldToken++;
            tokenRef.current = tok;
            activeFoldTokens.add(tok);
          }
          setPhase("closing");
        }
      }
      return;
    }

    if (phase === "opening") {
      if (!canAnimateTransition(el)) {
        releaseToken();
        setPhase("open");
        return;
      }
      void el?.offsetHeight;
      const raf = requestAnimationFrame(() => setPhase("entering"));
      return () => cancelAnimationFrame(raf);
    }

    if (phase === "entering") {
      const done = () => {
        releaseToken();
        setPhase("open");
      };
      const onEnd = (e: TransitionEvent) => {
        if (e.target === el && e.propertyName === "grid-template-rows") done();
      };
      el?.addEventListener("transitionend", onEnd);
      const timer = setTimeout(done, FOLD_DRAWER_MOTION.foldOpenMs + 60);
      return () => {
        el?.removeEventListener("transitionend", onEnd);
        clearTimeout(timer);
      };
    }

    if (phase === "closing") {
      const done = () => {
        releaseToken();
        setPhase("closed");
      };
      const onEnd = (e: TransitionEvent) => {
        if (e.target === el && e.propertyName === "grid-template-rows") done();
      };
      el?.addEventListener("transitionend", onEnd);
      const timer = setTimeout(done, FOLD_DRAWER_MOTION.foldCloseMs + 50);
      return () => {
        el?.removeEventListener("transitionend", onEnd);
        clearTimeout(timer);
      };
    }

    releaseToken();
  }, [open, phase, ref, opts.phone]);

  return { mounted: phase !== "closed", phase };
}

export interface DrawerPresence<T> {
  mounted: boolean;
  value: T | null;
  phase: DrawerPhase;
}

export function useDrawerPresence<T>(
  value: T | null,
  key: string | null,
  containerRef?: RefObject<HTMLElement | null>,
): DrawerPresence<T> {
  const [phase, setPhase] = useState<DrawerPhase>(() => (value !== null && key !== null ? "open" : "closed"));
  const [held, setHeld] = useState<T | null>(() => value);
  const prevKeyRef = useRef<string | null>(key);
  const lastLiveRef = useRef<T | null>(value);
  if (value !== null && key !== null) lastLiveRef.current = value;

  useLayoutEffect(() => {
    const el = containerRef?.current ?? null;
    if (key !== prevKeyRef.current) {
      const prevKey = prevKeyRef.current;
      prevKeyRef.current = key;
      if (key !== null && value !== null) {
        setHeld(value);
        if (!canAnimateTransition(el)) {
          setPhase("open");
        } else {
          setPhase("opening");
        }
      } else {
        if (!canAnimateTransition(el) || prevKey === null || phase === "closed" || phase === "opening") {
          setHeld(null);
          setPhase("closed");
        } else {
          setHeld(lastLiveRef.current);
          setPhase("closing");
        }
      }
      return;
    }

    if (phase === "opening") {
      if (!canAnimateTransition(el)) {
        setPhase("open");
        return;
      }
      void el?.offsetWidth;
      const raf = requestAnimationFrame(() => setPhase("entering"));
      return () => cancelAnimationFrame(raf);
    }

    if (phase === "entering") {
      const timer = setTimeout(() => setPhase("open"), FOLD_DRAWER_MOTION.drawerOpenMs + 50);
      return () => clearTimeout(timer);
    }

    if (phase === "closing") {
      const timer = setTimeout(() => {
        setHeld(null);
        setPhase("closed");
      }, FOLD_DRAWER_MOTION.drawerCloseMs + 40);
      return () => clearTimeout(timer);
    }
  }, [key, value, phase, containerRef]);

  const activeValue = key !== null && value !== null ? value : phase === "closing" ? held : null;
  return { mounted: phase !== "closed" && activeValue !== null, value: activeValue, phase };
}

export interface DetailPresence<T> {
  currentPhase: "opening" | "entering" | "open";
  exiting: { key: string; value: T } | null;
}

export function useDetailPresence<T>(
  key: string | null,
  value: T,
  containerRef?: RefObject<HTMLElement | null>,
): DetailPresence<T> {
  const [currentPhase, setCurrentPhase] = useState<"opening" | "entering" | "open">("open");
  const [exiting, setExiting] = useState<{ key: string; value: T } | null>(null);
  const prevRef = useRef<{ key: string | null; value: T }>({ key, value });
  if (prevRef.current.key === key) prevRef.current.value = value;

  useLayoutEffect(() => {
    const el = containerRef?.current ?? null;
    if (key !== prevRef.current.key) {
      const leaving = prevRef.current;
      prevRef.current = { key, value };
      if (!canAnimateTransition(el)) {
        setExiting(null);
        setCurrentPhase("open");
        return;
      }
      setExiting(leaving.key !== null ? { key: leaving.key, value: leaving.value } : null);
      setCurrentPhase(key !== null ? "opening" : "open");
      return;
    }

    if (currentPhase === "opening") {
      if (!canAnimateTransition(el)) {
        setCurrentPhase("open");
        return;
      }
      void el?.offsetWidth;
      const raf = requestAnimationFrame(() => setCurrentPhase("entering"));
      return () => cancelAnimationFrame(raf);
    }

    if (currentPhase === "entering") {
      const timer = setTimeout(() => setCurrentPhase("open"), FOLD_DRAWER_MOTION.detailEnterMs + 50);
      return () => clearTimeout(timer);
    }
  }, [key, value, currentPhase, containerRef]);

  useEffect(() => {
    if (!exiting) return;
    const timer = setTimeout(() => setExiting(null), FOLD_DRAWER_MOTION.detailExitMs + 40);
    return () => clearTimeout(timer);
  }, [exiting]);

  return { currentPhase, exiting };
}

function buildFoldDrawerMotionCss(): string {
  const m = foldDrawerMotionTokens();
  return `
:root,
[data-orch],
[data-move-projects],
[data-desktop-projects],
[data-project-screen],
[data-project-expand],
[data-fold-section],
[data-fold-row],
[data-ws-list],
[data-two-pane] {
  --motion-fold-open: ${m.foldOpenMs}ms;
  --motion-fold-close: ${m.foldCloseMs}ms;
  --motion-chevron: ${m.chevronMs}ms;
  --motion-drawer-open: ${m.drawerOpenMs}ms;
  --motion-drawer-close: ${m.drawerCloseMs}ms;
  --motion-detail-enter: ${m.detailEnterMs}ms;
  --motion-detail-exit: ${m.detailExitMs}ms;
}
@keyframes orch-detail-out {
  from { opacity: 1; transform: translateX(0); }
  to { opacity: 0; transform: translateX(18px); }
}

.orch-fold-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: 1fr;
  min-width: 0;
  transition: grid-template-rows var(--motion-fold-open, ${m.foldOpenMs}ms) var(--motion-ease, ${m.ease});
}
.orch-fold-grid[data-fold-state="opening"] {
  grid-template-rows: 0fr;
  transition: none;
}
.orch-fold-grid[data-fold-state="closing"] {
  grid-template-rows: 0fr;
  transition: grid-template-rows var(--motion-fold-close, ${m.foldCloseMs}ms) var(--motion-ease-exit, ${m.easeExit});
}
.orch-fold-grid[hidden],
.orch-fold-grid[data-fold-state="closed"] {
  display: none;
}
.orch-fold-inner {
  min-height: 0;
  min-width: 0;
  overflow: visible;
  opacity: 1;
  transition: opacity var(--motion-fold-open, ${m.foldOpenMs}ms) var(--motion-ease, ${m.ease});
}
.orch-fold-grid[data-fold-state="opening"] > .orch-fold-inner,
.orch-fold-grid[data-fold-state="entering"] > .orch-fold-inner,
.orch-fold-grid[data-fold-state="closing"] > .orch-fold-inner {
  overflow: hidden;
}
.orch-fold-grid[data-fold-state="opening"] > .orch-fold-inner {
  opacity: 0;
  transition: none;
}
.orch-fold-grid[data-fold-state="closing"] > .orch-fold-inner {
  opacity: 0;
  pointer-events: none;
  transition: opacity var(--motion-fold-close, ${m.foldCloseMs}ms) var(--motion-ease-exit, ${m.easeExit});
}

[data-fold-chevron] {
  transform-origin: center;
  transition: transform var(--motion-chevron, ${m.chevronMs}ms) var(--motion-ease, ${m.ease});
}
[data-fold-chevron=""][data-open="true"],
[data-fold-chevron="right"][data-open="true"] {
  transform: rotate(90deg);
}
[data-fold-chevron="down"][data-open="true"] {
  transform: rotate(180deg);
}

[data-desktop-projects] .p-sheet {
  transition:
    transform var(--motion-drawer-open, ${m.drawerOpenMs}ms) var(--motion-ease, ${m.ease}),
    opacity var(--motion-drawer-open, ${m.drawerOpenMs}ms) var(--motion-ease, ${m.ease});
}
[data-desktop-projects] .p-sheet[data-drawer-state="opening"] {
  opacity: 0;
  transform: translateX(20px);
  transition: none;
}
[data-desktop-projects] .p-sheet[data-drawer-state="entering"],
[data-desktop-projects] .p-sheet[data-drawer-state="open"] {
  opacity: 1;
  transform: none;
}
[data-desktop-projects] .p-sheet[data-drawer-state="closing"] {
  opacity: 0;
  transform: translateX(20px);
  pointer-events: none;
  transition:
    transform var(--motion-drawer-close, ${m.drawerCloseMs}ms) var(--motion-ease-exit, ${m.easeExit}),
    opacity var(--motion-drawer-close, ${m.drawerCloseMs}ms) var(--motion-ease-exit, ${m.easeExit});
}

.orch-two-detail {
  position: relative;
  overflow: hidden;
}
[data-detail-current] {
  transition:
    transform var(--motion-detail-enter, ${m.detailEnterMs}ms) var(--motion-ease, ${m.ease}),
    opacity var(--motion-detail-enter, ${m.detailEnterMs}ms) var(--motion-ease, ${m.ease});
}
[data-detail-current][data-detail-state="opening"] {
  opacity: 0;
  transform: translateX(16px);
  transition: none;
}
[data-detail-current][data-detail-state="entering"],
[data-detail-current][data-detail-state="open"] {
  opacity: 1;
  transform: none;
}
[data-detail-exit] {
  position: absolute;
  inset: 0;
  z-index: 2;
  background: var(--background);
  pointer-events: none;
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  overflow: hidden;
  animation: orch-detail-out var(--motion-detail-exit, ${m.detailExitMs}ms) var(--motion-ease-exit, ${m.easeExit}) forwards;
}

[data-motion-paused],
[data-motion-paused] [data-desktop-projects],
[data-motion-paused] [data-project-expand],
[data-motion-paused] [data-fold-section],
[data-motion-paused] [data-fold-row],
[data-motion-paused] [data-ws-list],
[data-motion-paused] [data-two-pane] {
  --motion-fold-open: 0ms;
  --motion-fold-close: 0ms;
  --motion-chevron: 0ms;
  --motion-drawer-open: 0ms;
  --motion-drawer-close: 0ms;
  --motion-detail-enter: 0ms;
  --motion-detail-exit: 0ms;
}
[data-motion-paused] .orch-fold-grid,
[data-motion-paused].orch-fold-grid,
[data-motion-paused] .orch-fold-inner,
[data-motion-paused] [data-fold-chevron],
[data-motion-paused] .p-sheet,
[data-motion-paused].p-sheet,
[data-motion-paused] [data-detail-current] {
  transition: none;
}
[data-motion-paused] [data-detail-exit] {
  animation: none;
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  :root,
  [data-orch],
  [data-move-projects],
  [data-desktop-projects],
  [data-project-screen],
  [data-project-expand],
  [data-fold-section],
  [data-fold-row],
  [data-ws-list],
  [data-two-pane] {
    --motion-fold-open: 0ms;
    --motion-fold-close: 0ms;
    --motion-chevron: 0ms;
    --motion-drawer-open: 0ms;
    --motion-drawer-close: 0ms;
    --motion-detail-enter: 0ms;
    --motion-detail-exit: 0ms;
  }
  .orch-fold-grid,
  .orch-fold-inner,
  [data-fold-chevron],
  [data-desktop-projects] .p-sheet,
  [data-detail-current] {
    transition: none;
  }
  [data-detail-exit] {
    animation: none;
    opacity: 0;
  }
}
`;
}

export const foldDrawerMotionCss = buildFoldDrawerMotionCss();

// --- Motion 4: calm shimmer skeletons & delayed reveal ---

function skeletonMotionTokens() {
  return {
    delayMs: 150,
    sheenMs: 2600,
    revealMs: MOTION.enterMs,
    ease: MOTION.ease,
  } as const;
}

export const SKELETON_MOTION = skeletonMotionTokens();

export const SKELETON_MOTION_CAPS = {
  sheen: MOTION_CAPS.sheen,
} as const;

export function pickSkeletonSheenIndices(count: number, phone: boolean): Set<number> {
  const limit = phone ? SKELETON_MOTION_CAPS.sheen.phone : SKELETON_MOTION_CAPS.sheen.desktop;
  const out = new Set<number>();
  for (let i = 0; i < Math.min(count, limit); i++) out.add(i);
  return out;
}

export function createSkeletonDelayController(
  delayMs: number = SKELETON_MOTION.delayMs,
  schedule: (fn: () => void, ms: number) => ReturnType<typeof setTimeout> = setTimeout,
  cancel: (id: ReturnType<typeof setTimeout>) => void = clearTimeout,
) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let shown = false;
  return {
    start(onShow: () => void): boolean {
      if (timer !== null) {
        cancel(timer);
        timer = null;
      }
      if (delayMs <= 0) {
        shown = true;
        onShow();
        return true;
      }
      shown = false;
      timer = schedule(() => {
        timer = null;
        shown = true;
        onShow();
      }, delayMs);
      return false;
    },
    stop(): { wasShown: boolean } {
      if (timer !== null) {
        cancel(timer);
        timer = null;
      }
      const wasShown = shown;
      shown = false;
      return { wasShown };
    },
  };
}

export function useSkeletonDelay(
  loading: boolean,
  delayMs: number = SKELETON_MOTION.delayMs,
): { show: boolean; reveal: boolean } {
  const [show, setShow] = useState(() => loading && delayMs <= 0);
  const [reveal, setReveal] = useState(false);
  const ctrlRef = useRef<ReturnType<typeof createSkeletonDelayController> | null>(null);
  const delayRef = useRef(delayMs);
  if (!ctrlRef.current || delayRef.current !== delayMs) {
    ctrlRef.current?.stop();
    ctrlRef.current = createSkeletonDelayController(delayMs);
    delayRef.current = delayMs;
  }

  useEffect(() => {
    const ctrl = ctrlRef.current!;
    if (!loading) {
      const { wasShown } = ctrl.stop();
      setShow(false);
      if (wasShown) setReveal(true);
      return;
    }
    setReveal(false);
    const immediate = ctrl.start(() => setShow(true));
    if (!immediate) setShow(false);
    return () => {
      ctrl.stop();
    };
  }, [loading, delayMs]);

  return { show: loading && show, reveal: !loading && reveal };
}

function buildSkeletonMotionCss(): string {
  const m = skeletonMotionTokens();
  return `
:root,
[data-orch],
[data-move-projects],
[data-desktop-projects],
[data-project-screen],
[data-project-expand],
[data-thread-flow],
[data-skeleton-group] {
  --motion-skeleton-sheen: ${m.sheenMs}ms;
  --motion-skeleton-reveal: ${m.revealMs}ms;
}
@keyframes orch-skeleton-sheen {
  0% { transform: translateX(-100%); opacity: 0; }
  16% { opacity: 1; }
  62% { transform: translateX(240%); opacity: 1; }
  76%, 100% { transform: translateX(240%); opacity: 0; }
}
@keyframes orch-skeleton-reveal {
  from { opacity: 0; }
  to { opacity: 1; }
}
.orch-skel-bone,
[data-slot="skeleton"] {
  border-radius: 6px;
  background: color-mix(in srgb, var(--foreground) 7%, var(--background));
}
[data-skeleton-waiting] {
  opacity: 0;
  pointer-events: none;
}
[data-skeleton-waiting] [data-skeleton-shimmer="live"]::after {
  animation: none;
  opacity: 0;
}
[data-skeleton-shimmer] {
  position: relative;
  overflow: hidden;
}
[data-skeleton-shimmer="live"]::after {
  content: "";
  position: absolute;
  inset-block: 0;
  left: 0;
  width: 48%;
  border-radius: inherit;
  background: linear-gradient(90deg, transparent, color-mix(in srgb, var(--foreground) 7%, transparent), transparent);
  transform: translateX(-100%);
  pointer-events: none;
  animation: orch-skeleton-sheen var(--motion-skeleton-sheen, ${m.sheenMs}ms) ease-in-out infinite;
}
[data-skeleton-shimmer="static"]::after {
  animation: none;
  opacity: 0;
}
[data-skeleton-reveal] {
  animation: orch-skeleton-reveal var(--motion-skeleton-reveal, ${m.revealMs}ms) var(--motion-ease, ${m.ease}) both;
}
[data-motion-paused] [data-skeleton-group],
[data-motion-paused][data-skeleton-group] {
  --motion-skeleton-sheen: 0ms;
  --motion-skeleton-reveal: 0ms;
}
[data-motion-paused] [data-skeleton-shimmer="live"]::after,
[data-motion-paused][data-skeleton-shimmer="live"]::after {
  animation: none;
  opacity: 0;
}
[data-motion-paused] [data-skeleton-reveal],
[data-motion-paused][data-skeleton-reveal] {
  animation: none;
}
@media (prefers-reduced-motion: reduce) {
  :root,
  [data-orch],
  [data-move-projects],
  [data-desktop-projects],
  [data-project-screen],
  [data-project-expand],
  [data-thread-flow],
  [data-skeleton-group] {
    --motion-skeleton-sheen: 0ms;
    --motion-skeleton-reveal: 0ms;
  }
  [data-skeleton-shimmer="live"]::after {
    animation: none;
    opacity: 0;
  }
  [data-skeleton-reveal] {
    animation: none;
  }
}
`;
}

export const skeletonMotionCss = buildSkeletonMotionCss();

// --- Motion 5: calm settle moments on completion ---

function settleMotionTokens() {
  return {
    glowMs: 760,
    badgeMs: 260,
    ease: MOTION.ease,
  } as const;
}

export const SETTLE_MOTION = settleMotionTokens();

export const SETTLE_MOTION_CAPS = {
  settle: MOTION_CAPS.finish,
} as const;

export type SettledKind = "merged" | "shipped" | "done" | "approved";

export interface SettleEntry {
  id: string;
  state: string | null | undefined;
}

export interface ProjectSettleInput {
  slug: string;
  pill: string | null;
  pr: { url: string; state: string | null } | null;
  prs: readonly { url: string; state: string | null; review: string | null }[];
  deliverables: readonly { id: string; state: string }[];
  steps: readonly { id?: string; title: string; state: string }[];
  workstreams: readonly { id: string; stage: WorkstreamStage; condition: string }[];
}

export interface ProjectSettleState {
  card: boolean;
  pill: boolean;
  pr: boolean;
  stages: ReadonlySet<WorkstreamStage>;
}

const EMPTY_SETTLE_IDS: ReadonlySet<string> = new Set();
const EMPTY_SETTLE_STAGES: ReadonlySet<WorkstreamStage> = new Set();
const NEGATED_SETTLE_RE = /\b(?:not|un)\s*(?:merged|shipped|done|approved)\b/;

export function settledKind(state: string | null | undefined): SettledKind | null {
  if (!state) return null;
  const s = state.trim().toLowerCase();
  if (!s || NEGATED_SETTLE_RE.test(s)) return null;
  if (/\bmerged\b/.test(s)) return "merged";
  if (/\bshipped\b/.test(s)) return "shipped";
  if (/\bapproved\b/.test(s)) return "approved";
  if (/\bdone\b/.test(s)) return "done";
  return null;
}

export function isSettledState(state: string | null | undefined): boolean {
  return settledKind(state) !== null;
}

export function didTransitionToSettled(
  prev: string | null | undefined,
  next: string | null | undefined,
): boolean {
  if (prev === undefined) return false;
  const nextKind = settledKind(next);
  if (nextKind === null) return false;
  return settledKind(prev) !== nextKind;
}

export function pickNewlySettledIds(
  prevById: ReadonlyMap<string, string | null>,
  nextItems: readonly SettleEntry[],
  phone: boolean,
  activeCount = 0,
): string[] {
  const cap = phone ? SETTLE_MOTION_CAPS.settle.phone : SETTLE_MOTION_CAPS.settle.desktop;
  const remaining = Math.max(0, cap - activeCount);
  if (remaining === 0) return [];
  const out: string[] = [];
  for (const item of nextItems) {
    if (out.length >= remaining) break;
    if (!prevById.has(item.id)) continue;
    if (didTransitionToSettled(prevById.get(item.id), item.state)) out.push(item.id);
  }
  return out;
}

const activeSettleTokens = new Set<number>();
let nextSettleToken = 1;

export function resetActiveSettlesForTest(): void {
  activeSettleTokens.clear();
}

function acquireSettleToken(phone: boolean): number | null {
  const cap = phone ? SETTLE_MOTION_CAPS.settle.phone : SETTLE_MOTION_CAPS.settle.desktop;
  if (activeSettleTokens.size >= cap) return null;
  const tok = nextSettleToken++;
  activeSettleTokens.add(tok);
  return tok;
}

function releaseSettleToken(token: number | null): void {
  if (token !== null) activeSettleTokens.delete(token);
}

export function useSettleIds(
  items: readonly SettleEntry[],
  containerRef?: RefObject<HTMLElement | null>,
  opts: { phone?: boolean; disabled?: boolean } = {},
): ReadonlySet<string> {
  const [settling, setSettling] = useState<ReadonlySet<string>>(EMPTY_SETTLE_IDS);
  const prevByIdRef = useRef<Map<string, string | null> | null>(null);
  const activeRef = useRef<Map<string, { token: number; timer: ReturnType<typeof setTimeout> }>>(new Map());
  const sig = items.map((item) => `${item.id}\x1f${item.state ?? ""}`).join("\0");

  useEffect(() => {
    const active = activeRef.current;
    return () => {
      for (const entry of active.values()) {
        clearTimeout(entry.timer);
        releaseSettleToken(entry.token);
      }
      active.clear();
    };
  }, []);

  useLayoutEffect(() => {
    const nextMap = new Map<string, string | null>();
    for (const item of items) nextMap.set(item.id, item.state ?? null);

    const prevMap = prevByIdRef.current;
    prevByIdRef.current = nextMap;

    const el = containerRef?.current ?? null;
    const allow = !opts.disabled && canAnimateTransition(el);
    let changed = false;

    if (!allow) {
      if (activeRef.current.size > 0) {
        for (const entry of activeRef.current.values()) {
          clearTimeout(entry.timer);
          releaseSettleToken(entry.token);
        }
        activeRef.current.clear();
        changed = true;
      }
      if (changed) setSettling(EMPTY_SETTLE_IDS);
      return;
    }

    for (const [id, entry] of activeRef.current) {
      const cur = nextMap.get(id);
      if (cur === undefined || settledKind(cur) === null) {
        clearTimeout(entry.timer);
        releaseSettleToken(entry.token);
        activeRef.current.delete(id);
        changed = true;
      }
    }

    if (prevMap !== null) {
      for (const item of items) {
        if (!prevMap.has(item.id)) continue;
        if (!didTransitionToSettled(prevMap.get(item.id), item.state)) continue;
        const existing = activeRef.current.get(item.id);
        const token = existing ? existing.token : acquireSettleToken(!!opts.phone);
        if (token === null) continue;
        if (existing) clearTimeout(existing.timer);
        const id = item.id;
        const timer = setTimeout(() => {
          const cur = activeRef.current.get(id);
          if (!cur || cur.token !== token) return;
          activeRef.current.delete(id);
          releaseSettleToken(token);
          setSettling(activeRef.current.size > 0 ? new Set(activeRef.current.keys()) : EMPTY_SETTLE_IDS);
        }, SETTLE_MOTION.glowMs + 40);
        activeRef.current.set(id, { token, timer });
        changed = true;
      }
    }

    if (changed) {
      setSettling(activeRef.current.size > 0 ? new Set(activeRef.current.keys()) : EMPTY_SETTLE_IDS);
    }
  }, [sig, containerRef, opts.phone, opts.disabled]);

  return settling;
}

export function useSettleState(
  id: string | null,
  state: string | null | undefined,
  containerRef?: RefObject<HTMLElement | null>,
  opts: { phone?: boolean; disabled?: boolean } = {},
): boolean {
  const items: readonly SettleEntry[] = id ? [{ id, state }] : [];
  const settling = useSettleIds(items, containerRef, opts);
  return id !== null && settling.has(id);
}

const IDLE_PROJECT_SETTLE: ProjectSettleState = {
  card: false,
  pill: false,
  pr: false,
  stages: EMPTY_SETTLE_STAGES,
};

export function useProjectSettle(
  input: ProjectSettleInput,
  containerRef?: RefObject<HTMLElement | null>,
  opts: { phone?: boolean; disabled?: boolean } = {},
): ProjectSettleState {
  const [state, setState] = useState<ProjectSettleState>(IDLE_PROJECT_SETTLE);
  const prevRef = useRef<{
    slug: string;
    pill: string | null;
    prs: Map<string, string | null>;
    deliverables: Map<string, string | null>;
    steps: Map<string, string | null>;
    workstreams: Map<string, string | null>;
  } | null>(null);
  const activeRef = useRef<{ token: number; timer: ReturnType<typeof setTimeout> } | null>(null);

  const prEntries = input.prs.map((p) => [p.url, p.state === "merged" ? "merged" : p.review === "approved" ? "approved" : p.state] as const);
  const sig = [
    input.slug,
    input.pill ?? "",
    input.pr ? `${input.pr.url}:${input.pr.state ?? ""}` : "",
    prEntries.map(([u, s]) => `${u}:${s ?? ""}`).join(","),
    input.deliverables.map((d) => `${d.id}:${d.state}`).join(","),
    input.steps.map((s, i) => `${s.id ?? s.title ?? i}:${s.state}`).join(","),
    input.workstreams.map((w) => `${w.id}:${w.stage}:${w.condition}`).join(","),
  ].join("\0");

  useEffect(() => {
    return () => {
      if (activeRef.current) {
        clearTimeout(activeRef.current.timer);
        releaseSettleToken(activeRef.current.token);
        activeRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    const nextPrs = new Map<string, string | null>(prEntries);
    if (input.pr && !nextPrs.has(input.pr.url)) nextPrs.set(input.pr.url, input.pr.state ?? null);
    const nextDelivs = new Map<string, string | null>(input.deliverables.map((d) => [d.id, d.state]));
    const nextSteps = new Map<string, string | null>(input.steps.map((s, i) => [s.id ?? `${i}:${s.title}`, s.state]));
    const nextWs = new Map<string, string | null>(input.workstreams.map((w) => [w.id, w.condition]));

    const prev = prevRef.current;
    prevRef.current = {
      slug: input.slug,
      pill: input.pill,
      prs: nextPrs,
      deliverables: nextDelivs,
      steps: nextSteps,
      workstreams: nextWs,
    };

    const el = containerRef?.current ?? null;
    const allow = !opts.disabled && canAnimateTransition(el);
    if (!allow || !prev || prev.slug !== input.slug) {
      if (activeRef.current) {
        clearTimeout(activeRef.current.timer);
        releaseSettleToken(activeRef.current.token);
        activeRef.current = null;
        setState(IDLE_PROJECT_SETTLE);
      }
      return;
    }

    let card = false;
    let pill = false;
    let pr = false;
    const stages = new Set<WorkstreamStage>();

    if (didTransitionToSettled(prev.pill, input.pill)) {
      card = true;
      pill = true;
      stages.add(settledKind(input.pill) === "approved" ? "in review" : "shipping");
    }
    for (const [url, nextState] of nextPrs) {
      if (!prev.prs.has(url)) continue;
      if (!didTransitionToSettled(prev.prs.get(url), nextState)) continue;
      card = true;
      const k = settledKind(nextState);
      if (k === "merged") {
        stages.add("shipping");
        if (input.pr?.url === url) pr = true;
      } else if (k === "approved") {
        stages.add("in review");
      }
    }
    for (const [id, nextState] of nextDelivs) {
      if (!prev.deliverables.has(id)) continue;
      if (!didTransitionToSettled(prev.deliverables.get(id), nextState)) continue;
      card = true;
      stages.add("in review");
    }
    for (const [id, nextState] of nextSteps) {
      if (!prev.steps.has(id)) continue;
      if (!didTransitionToSettled(prev.steps.get(id), nextState)) continue;
      card = true;
      stages.add("shipping");
    }
    for (const w of input.workstreams) {
      if (!prev.workstreams.has(w.id)) continue;
      if (!didTransitionToSettled(prev.workstreams.get(w.id), w.condition)) continue;
      card = true;
      const k = settledKind(w.condition);
      stages.add(k === "approved" ? "in review" : k === "done" ? w.stage : "shipping");
    }

    if (!card) return;
    const token = activeRef.current ? activeRef.current.token : acquireSettleToken(!!opts.phone);
    if (token === null) return;
    if (activeRef.current) clearTimeout(activeRef.current.timer);
    const timer = setTimeout(() => {
      if (!activeRef.current || activeRef.current.token !== token) return;
      activeRef.current = null;
      releaseSettleToken(token);
      setState(IDLE_PROJECT_SETTLE);
    }, SETTLE_MOTION.glowMs + 40);
    activeRef.current = { token, timer };
    setState({ card, pill, pr, stages });
  }, [sig, containerRef, opts.phone, opts.disabled]);

  return state;
}

function buildSettleMotionCss(): string {
  const m = settleMotionTokens();
  return `
:root,
[data-orch],
[data-move-projects],
[data-desktop-projects],
[data-project-screen],
[data-project-expand],
[data-stage-track],
[data-ws-list],
[data-thread-flow],
[data-past-list] {
  --motion-settle-glow: ${m.glowMs}ms;
  --motion-settle-badge: ${m.badgeMs}ms;
  --motion-settle-green: var(--sb-running, var(--success));
}
@keyframes orch-settle-glow {
  0% { opacity: 0; }
  16% { opacity: 1; }
  44% { opacity: 1; }
  100% { opacity: 0; }
}
@keyframes orch-settle-badge {
  from { opacity: .68; transform: scale(.96); }
  to { opacity: 1; transform: scale(1); }
}

[data-settle="row"],
[data-settle="segment"],
[data-settle="badge-glow"] {
  position: relative;
}
[data-settle="badge-glow"] {
  overflow: visible;
}
[data-settle="row"]::before,
[data-settle="segment"]::before,
[data-settle="badge-glow"]::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  pointer-events: none;
  z-index: 2;
  opacity: 0;
  background: color-mix(in srgb, var(--motion-settle-green) 8%, transparent);
  box-shadow:
    inset 0 0 0 1px color-mix(in srgb, var(--motion-settle-green) 58%, transparent),
    0 0 10px -1px color-mix(in srgb, var(--motion-settle-green) 24%, transparent);
  animation: orch-settle-glow var(--motion-settle-glow, ${m.glowMs}ms) ease-out 1 forwards;
}
[data-settle="segment"]::before {
  background: color-mix(in srgb, var(--motion-settle-green) 24%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--motion-settle-green) 68%, transparent);
}
[data-slot="card"][data-settle="row"]::before,
[data-slot="item"][data-variant="outline"][data-settle="row"]::before,
[data-slot="button"][data-variant="outline"][data-settle="row"]::before,
[data-thread-flow] .tf-node[data-settle="row"]::before,
[data-thread-flow] .tf-out-btn[data-settle="row"]::before,
[data-project-expand] .pe-now[data-settle="row"]::before,
[data-slot="badge"][data-settle="badge-glow"]::before,
[data-status-badge][data-settle="badge-glow"]::before {
  inset: -1px;
}
[data-thread-flow][data-phone="true"] .tf-node[data-settle="row"]::before,
[data-thread-flow][data-phone="true"] .tf-out-btn[data-settle="row"]::before,
[data-project-expand] .pe-now-flat[data-settle="row"]::before {
  inset: 0;
}
[data-settle="badge"],
[data-settle="badge-glow"] {
  transform-origin: center;
  animation: orch-settle-badge var(--motion-settle-badge, ${m.badgeMs}ms) var(--motion-ease, ${m.ease}) 1 both;
}

[data-motion-paused],
[data-motion-paused] [data-desktop-projects],
[data-motion-paused] [data-project-expand],
[data-motion-paused] [data-stage-track],
[data-motion-paused] [data-ws-list],
[data-motion-paused] [data-thread-flow],
[data-motion-paused] [data-past-list] {
  --motion-settle-glow: 0ms;
  --motion-settle-badge: 0ms;
}
[data-motion-paused] [data-settle="row"]::before,
[data-motion-paused][data-settle="row"]::before,
[data-motion-paused] [data-settle="segment"]::before,
[data-motion-paused][data-settle="segment"]::before,
[data-motion-paused] [data-settle="badge-glow"]::before,
[data-motion-paused][data-settle="badge-glow"]::before {
  animation: none;
  opacity: 0;
}
[data-motion-paused] [data-settle="badge"],
[data-motion-paused][data-settle="badge"],
[data-motion-paused] [data-settle="badge-glow"],
[data-motion-paused][data-settle="badge-glow"] {
  animation: none;
}

@media (prefers-reduced-motion: reduce) {
  :root,
  [data-orch],
  [data-move-projects],
  [data-desktop-projects],
  [data-project-screen],
  [data-project-expand],
  [data-stage-track],
  [data-ws-list],
  [data-thread-flow],
  [data-past-list] {
    --motion-settle-glow: 0ms;
    --motion-settle-badge: 0ms;
  }
  [data-settle="row"]::before,
  [data-settle="segment"]::before,
  [data-settle="badge-glow"]::before {
    animation: none;
    opacity: 0;
  }
  [data-settle="badge"],
  [data-settle="badge-glow"] {
    animation: none;
  }
}
`;
}

export const settleMotionCss = buildSettleMotionCss();
