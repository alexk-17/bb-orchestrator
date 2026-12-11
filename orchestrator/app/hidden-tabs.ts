import { HOW_IT_WORKS } from "./guide.ts";

export const UNTIL_USED: readonly string[] = ["multiplayer", "coderabbit", "gameboy", "cloud", "focus"];
export const LINKED_ONLY: readonly string[] = [HOW_IT_WORKS.id, "more"];

/** Which of UNTIL_USED are in use, from the server's state and the owner's two Tools settings (config read). */
export function shownUntilUsed(u: { boards: number; queueSetUp: boolean; gameboy: boolean; cloud: boolean; focus: boolean }): string[] {
  return [u.boards > 0 && "multiplayer", u.queueSetUp && "coderabbit", u.gameboy && "gameboy", u.cloud && "cloud", u.focus && "focus"].filter((x): x is string => !!x);
}

/** The tabs shown: all but those hiddenTabs names (id or lower-cased label) and the unused; naming every other tab shows them all. */
export function shownTabs<V extends { id: string; label: string }>(views: readonly V[], hidden: ReadonlySet<string>, scopeWaiting: number, onPanes: ReadonlySet<string>, on: ReadonlySet<string> = new Set(), keep: ReadonlySet<string> = new Set()): readonly V[] {
  const named = (v: V) => !keep.has(v.id) && !LINKED_ONLY.includes(v.id) && (hidden.has(v.id) || hidden.has(v.label.toLowerCase()));
  const unused = (v: V) => (UNTIL_USED.includes(v.id) && !on.has(v.id)) || LINKED_ONLY.includes(v.id);
  // a link or a saved pane on an unused tab still opens it, unless the owner also hid it by name
  const reached = (v: V) => onPanes.has(v.id) && !named(v);
  const rest = views.filter((v) => !unused(v));
  if (rest.every(named)) return views.filter((v) => !unused(v) || reached(v));
  return views.filter((v) => (unused(v) ? reached(v) : !named(v) || (v.id === "scope" && (scopeWaiting > 0 || onPanes.has("scope")))));
}
