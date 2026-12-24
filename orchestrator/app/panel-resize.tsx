import { useRef, useState, type ReactNode } from "react";
import { constrain, nextSize } from "./panel-size.ts";

export function usePanelSize(id: string) {
  const key = "bb:orchestrator:size:v1:" + id;
  const [value, set] = useState<number | undefined>(() => {
    try {
      const n = Number(localStorage.getItem(key));
      return n > 0 && Number.isFinite(n) ? n : undefined;
    } catch {
      return undefined;
    }
  });
  return {
    id,
    value,
    change(n?: number) {
      set(n);
      try {
        if (n == null) localStorage.removeItem(key);
        else localStorage.setItem(key, String(n));
      } catch {
        /* Storage is optional. */
      }
    },
  };
}
type Size = ReturnType<typeof usePanelSize>;

export function Divider({
  size,
  label,
  x = false,
  reverse = false,
  centered = false,
  min,
  max,
  initial,
  measure,
}: {
  size: Size;
  label: string;
  x?: boolean;
  reverse?: boolean;
  centered?: boolean;
  min: number;
  max: number;
  initial: number;
  measure?: () => number | undefined;
}) {
  const drag = useRef<{ id: number; origin: number; value: number } | null>(null);
  const current = () => constrain(measure?.() ?? size.value ?? initial, min, max);
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={"Resize " + label}
      data-resize={size.id}
      aria-orientation={x ? "vertical" : "horizontal"}
      aria-valuemin={min}
      aria-valuemax={Math.max(min, max)}
      aria-valuenow={constrain(size.value ?? initial, min, max)}
      title={"Resize " + label + " · Drag or use arrows · Double-click to reset"}
      className={
        "z-10 flex shrink-0 touch-none items-center justify-center rounded hover:bg-muted focus-visible:outline-1 focus-visible:outline-ring select-none " +
        (x ? "w-2 cursor-col-resize" : "h-2 w-full cursor-row-resize")
      }
      onDoubleClick={() => size.change()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          size.change();
          return;
        }
        const n = nextSize(e.key, current(), min, max, e.shiftKey ? 32 : 8, x, reverse);
        if (n != null) {
          e.preventDefault();
          e.stopPropagation();
          size.change(n);
        }
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, origin: x ? e.clientX : e.clientY, value: current() };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.id) return;
        // A centered panel grows on both sides of its center line.
        const diff = ((x ? e.clientX : e.clientY) - d.origin) * (centered ? 2 : 1);
        size.change(constrain(d.value + (reverse ? -1 : 1) * diff, min, max));
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
    >
      <span className={"pointer-events-none rounded-full bg-muted-foreground/40 " + (x ? "h-7 w-0.5" : "h-0.5 w-7")} />
    </div>
  );
}

// An intrinsic section keeps its natural height until the first drag.
export function SizedSection({
  id,
  label,
  children,
  min = 72,
  initial = 220,
  max = 720,
  limit = "65vh",
  reverse = false,
}: {
  id: string;
  label: string;
  children: ReactNode;
  min?: number;
  initial?: number;
  max?: number;
  limit?: string;
  reverse?: boolean;
}) {
  const size = usePanelSize(id);
  const ref = useRef<HTMLDivElement>(null);
  const bar = <Divider size={size} label={label} reverse={reverse} min={min} max={max} initial={initial} measure={() => ref.current?.clientHeight} />;
  return (
    <div className="min-w-0 shrink-0" data-sized-section={id}>
      {reverse && bar}
      <div
        ref={ref}
        className="min-w-0 overflow-y-auto overscroll-contain"
        style={{ height: size.value == null ? undefined : constrain(size.value, min, max), maxHeight: limit }}
      >
        {children}
      </div>
      {!reverse && bar}
    </div>
  );
}
