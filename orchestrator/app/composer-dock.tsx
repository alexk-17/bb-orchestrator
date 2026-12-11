import { useLayoutEffect, useRef, useState, type ComponentProps, type RefObject } from "react";
import { cn } from "./ui/utils.ts";

export function keyboardLiftFor(containerBottom: number, vvHeight: number, vvOffsetTop: number, vvScale = 1): number {
  if (vvScale > 1.01) return 0;
  const vvBottom = vvOffsetTop + vvHeight;
  return Math.max(0, Math.round(containerBottom - vvBottom));
}

export function useKeyboardLift(ref: RefObject<HTMLElement | null>): number {
  const [lift, setLift] = useState(0);
  useLayoutEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv) return;
    let raf = 0;
    let raf2 = 0;
    let timer = 0;
    const hostOf = () => {
      const el = ref.current;
      return el?.closest<HTMLElement>("[data-fits-pane], [data-detail-pane], .p-sheet, .k-overlay, [data-alerts-pane], .orch-pane") ?? el?.parentElement ?? null;
    };
    const update = () => {
      const el = ref.current;
      const curVv = window.visualViewport;
      if (!el || !curVv) return;
      if ((curVv.scale ?? 1) > 1.01 || (curVv.height >= window.innerHeight - 1 && curVv.offsetTop <= 1)) {
        setLift((cur) => (cur === 0 ? cur : 0));
        return;
      }
      // Measure a stationary bounded ancestor so our own marginBottom never feeds back into the lift.
      const host = hostOf();
      const bottom = Math.min(host ? host.getBoundingClientRect().bottom : window.innerHeight, window.innerHeight);
      const next = keyboardLiftFor(bottom, curVv.height, curVv.offsetTop, curVv.scale ?? 1);
      setLift((cur) => (cur === next ? cur : next));
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(raf2);
      clearTimeout(timer);
      raf = requestAnimationFrame(() => {
        update();
        raf2 = requestAnimationFrame(update);
      });
      timer = window.setTimeout(update, 120);
    };
    update();
    const host = hostOf();
    const ro = typeof ResizeObserver === "function" && host ? new ResizeObserver(update) : null;
    if (ro && host) ro.observe(host);
    vv.addEventListener("resize", schedule);
    vv.addEventListener("scroll", schedule);
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(raf2);
      clearTimeout(timer);
      ro?.disconnect();
      vv.removeEventListener("resize", schedule);
      vv.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [ref]);
  return lift;
}

// The owner, 2026-12-11: on a foldable phone held sideways, halve the dock's vertical padding.
// Its controls remain 44 px; the dock becomes 53 px instead of 61, leaving eight more pixels for the answer.
export function ComposerDock({
  children,
  className,
  style,
  ...rest
}: ComponentProps<"div"> & { [data: `data-${string}`]: unknown }) {
  const ref = useRef<HTMLDivElement>(null);
  const lift = useKeyboardLift(ref);
  return (
    <div
      ref={ref}
      data-composer-dock=""
      data-kb-lift={lift || undefined}
      className={cn(
        "sticky bottom-0 z-10 shrink-0 border-t bg-background px-4 py-2 [@media(pointer:coarse)_and_(max-height:500px)]:py-1",
        "[&_textarea]:min-h-11 [&_textarea]:max-h-[132px] [&_textarea]:py-2.5 [&_textarea]:leading-[22px] [&_textarea]:overflow-y-auto [&_textarea]:placeholder-shown:h-11 [&_textarea]:placeholder-shown:overflow-hidden",
        "[&_[data-bar-actions]_button]:min-h-11 [&_[data-bar-actions]_button]:min-w-11 [&_button[data-changes]]:min-h-11 [&_button[data-approve]]:min-h-11",
        "[&_.k-composer]:p-0 [&_[data-compact-bar]]:mt-0 [&>div.mt-3]:mt-0",
        className,
      )}
      style={lift ? { ...style, marginBottom: `${lift}px` } : style}
      {...rest}
    >
      {children}
    </div>
  );
}
