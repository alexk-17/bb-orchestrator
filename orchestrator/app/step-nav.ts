const kept = new Map<string, number>();

const scroller = (el: Element | null) => el?.closest<HTMLElement>(".orch-pane__scroll") ?? null;

export function keepScroll(place: string, from: Element | null) {
  const s = scroller(from);
  if (s) kept.set(place, s.scrollTop);
}

/** On arriving at `place`: its kept scroll (once), else the top. */
export function arriveScroll(place: string, inside: Element | null) {
  const s = scroller(inside);
  if (!s) return;
  const y = kept.get(place);
  kept.delete(place);
  s.scrollTo({ top: y ?? 0 });
}
