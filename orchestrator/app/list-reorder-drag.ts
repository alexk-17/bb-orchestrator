import { PORTAL } from "./ui/utils.ts";

export const DRAG_PX = 6;
const SCROLL_ZONE = 44;
const SCROLL_MAX_STEP = 18;

export function dropIndexAt(clientY: number, rowMids: readonly number[], fromIndex: number): number {
  let count = 0;
  for (let i = 0; i < rowMids.length; i++) {
    if (i === fromIndex) continue;
    if (rowMids[i]! < clientY) count++;
  }
  return count;
}

export function autoScrollDelta(clientY: number, top: number, bottom: number, zone = SCROLL_ZONE, maxStep = SCROLL_MAX_STEP): number {
  if (bottom <= top || zone <= 0) return 0;
  if (clientY < top + zone) {
    const ratio = Math.min(1, Math.max(0, (top + zone - clientY) / zone));
    return -Math.max(2, Math.round(ratio * maxStep));
  }
  if (clientY > bottom - zone) {
    const ratio = Math.min(1, Math.max(0, (clientY - (bottom - zone)) / zone));
    return Math.max(2, Math.round(ratio * maxStep));
  }
  return 0;
}

export type ListDragOptions = {
  list: HTMLElement | null;
  row: HTMLElement | null;
  label: string;
  fromIndex: number;
  onStart?: () => void;
  onDrop: (fromIndex: number, toIndex: number) => void;
  onEnd?: () => void;
};

export function startListDrag(
  e: { clientX: number; clientY: number; pointerId: number; button: number; pointerType: string },
  opts: ListDragOptions,
): void {
  const { list, row, fromIndex } = opts;
  if (!list || !row || (e.pointerType === "mouse" && e.button !== 0)) return;
  let scrollPane: HTMLElement | null = list;
  while (scrollPane && !/^(auto|scroll)$/.test(getComputedStyle(scrollPane).overflowY)) scrollPane = scrollPane.parentElement;
  const scroller = scrollPane ?? document.scrollingElement ?? list;
  const x0 = e.clientX;
  const y0 = e.clientY;
  let y = y0;
  let active = false;
  let cancelled = false;
  let targetIndex = fromIndex;
  let frame = 0;
  let cover: HTMLDivElement | null = null;
  let ghost: HTMLDivElement | null = null;
  let indicator: HTMLDivElement | null = null;
  let rowHeight = row.getBoundingClientRect().height || 44;

  const readRows = () => Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-reorder-row]"));

  const computeTarget = (): { index: number; indicatorY: number; left: number; width: number } => {
    const listRect = list.getBoundingClientRect();
    const rows = readRows();
    if (!rows.length) return { index: fromIndex, indicatorY: listRect.top, left: listRect.left, width: listRect.width };
    const rects = rows.map((el) => el.getBoundingClientRect());
    const mids = rects.map((r) => r.top + r.height / 2);
    let idx: number;
    if (y <= listRect.top - 4) idx = 0;
    else if (y >= listRect.bottom + 4) idx = rows.length - 1;
    else idx = dropIndexAt(y, mids, fromIndex);

    const others = rects.filter((_, i) => i !== fromIndex);
    let indicatorY: number;
    if (idx === 0) indicatorY = others[0] ? others[0].top : rects[0]!.top;
    else if (idx >= others.length) indicatorY = others[others.length - 1] ? others[others.length - 1]!.bottom : rects[rects.length - 1]!.bottom;
    else indicatorY = others[idx]!.top;

    const clampedY = Math.min(listRect.bottom, Math.max(listRect.top, indicatorY));
    return { index: idx, indicatorY: clampedY, left: listRect.left + 8, width: Math.max(0, listRect.width - 16) };
  };

  const draw = () => {
    frame = 0;
    if (!active || cancelled || !ghost || !indicator) return;
    const listRect = list.getBoundingClientRect();
    const bounds = scroller.getBoundingClientRect();
    const delta = autoScrollDelta(y, Math.max(0, bounds.top), Math.min(window.innerHeight, bounds.bottom));
    let scrolled = false;
    if (delta !== 0) {
      const before = scroller.scrollTop;
      scroller.scrollTop = before + delta;
      scrolled = scroller.scrollTop !== before;
    }
    const { index, indicatorY, left, width } = computeTarget();
    targetIndex = index;
    const ghostTop = Math.min(window.innerHeight - rowHeight - 4, Math.max(4, y - rowHeight / 2));
    ghost.style.transform = `translate(${Math.round(listRect.left + 4)}px, ${Math.round(ghostTop)}px)`;
    ghost.style.width = `${Math.max(120, Math.round(listRect.width - 8))}px`;
    indicator.style.transform = `translate(${Math.round(left)}px, ${Math.round(indicatorY - 1)}px)`;
    indicator.style.width = `${Math.round(width)}px`;
    indicator.style.display = index === fromIndex ? "none" : "";
    if (scrolled) frame = requestAnimationFrame(draw);
  };

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(draw);
  };

  const begin = () => {
    active = true;
    rowHeight = row.getBoundingClientRect().height || 44;
    opts.onStart?.();
    window.getSelection()?.removeAllRanges();
    row.style.opacity = "0.4";
    cover = document.createElement("div");
    cover.dataset.reorderDragCover = "";
    for (const [k, v] of Object.entries(PORTAL)) cover.setAttribute(k, v);
    Object.assign(cover.style, {
      position: "fixed",
      inset: "0",
      zIndex: "2147483647",
      cursor: "grabbing",
      userSelect: "none",
      touchAction: "none",
    });
    ghost = document.createElement("div");
    ghost.dataset.reorderGhost = "";
    ghost.className = "pointer-events-none fixed top-0 left-0 flex items-center gap-2 rounded-md border bg-background px-3 py-2 text-sm font-medium text-foreground shadow-lg";
    const span = document.createElement("span");
    span.className = "truncate";
    span.textContent = opts.label;
    ghost.append(span);
    indicator = document.createElement("div");
    indicator.dataset.reorderIndicator = "";
    indicator.className = "pointer-events-none fixed top-0 left-0 h-0.5 rounded-full bg-primary";
    cover.append(indicator, ghost);
    document.body.append(cover);
    draw();
  };

  const swallowClick = (ev: Event) => {
    ev.preventDefault();
    ev.stopPropagation();
  };
  const noNative = (ev: Event) => ev.preventDefault();
  const noScroll = (ev: TouchEvent) => {
    if (ev.cancelable) ev.preventDefault();
  };

  const cleanup = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    window.removeEventListener("pointermove", onMove, true);
    window.removeEventListener("pointerup", onUp, true);
    window.removeEventListener("pointercancel", onCancel, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("dragstart", noNative, true);
    window.removeEventListener("blur", onCancel);
    window.removeEventListener("touchmove", noScroll);
    row.style.opacity = "";
    cover?.remove();
    cover = null;
    ghost = null;
    indicator = null;
    if (active) {
      window.addEventListener("click", swallowClick, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallowClick, true), 0);
      opts.onEnd?.();
    }
  };

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    if (active && ev.buttons & 2) {
      cancelled = true;
      cleanup();
      return;
    }
    y = ev.clientY;
    if (!active) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_PX) return;
      begin();
    }
    ev.preventDefault();
    schedule();
  };

  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    y = ev.clientY;
    const drop = active && !cancelled ? computeTarget().index : null;
    cleanup();
    if (drop !== null && drop !== fromIndex) opts.onDrop(fromIndex, drop);
  };

  const onCancel = () => {
    cancelled = true;
    cleanup();
  };

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape" || !active) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    cancelled = true;
    cleanup();
  };

  window.addEventListener("pointermove", onMove, true);
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("dragstart", noNative, true);
  window.addEventListener("blur", onCancel);
  if (e.pointerType !== "mouse") window.addEventListener("touchmove", noScroll, { passive: false });
}
