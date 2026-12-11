import { HOW_IT_WORKS } from "./guide.ts";
import { UNTIL_USED } from "./hidden-tabs.ts";

export type NavLink = { id: string; label: string };
export type NavMain = NavLink & { subs: NavLink[] };
export type Nav = {
  main: NavMain[];
  watch: NavMain[];
  addons: NavLink[];
  bottom: NavLink[];
  sections: Record<string, NavLink[]>;
};

export const MAIN: readonly NavLink[] = [
  { id: "projects", label: "Projects" },
  { id: "deliverables", label: "Delivered" },
  { id: "chat", label: "Chat" },
];
export const WATCH: readonly NavLink[] = [
  { id: "alerts", label: "Alerts" },
  { id: "open-prs", label: "Reviews" },
  { id: "board", label: "Activity" },
];
export const ADDONS: readonly string[] = ["cloud", "gameboy", "focus"];
export const SUBS: Readonly<Record<string, readonly string[]>> = {};
export const SECTIONS: Readonly<Record<string, string>> = { multiplayer: "open-prs", coderabbit: "open-prs" };

export function navOf(visible: readonly NavLink[], inUse: ReadonlySet<string>): Nav {
  const label = new Map(visible.map((v) => [v.id, v.label] as const));
  const shown = (id: string) => label.has(id) && (!UNTIL_USED.includes(id) || inUse.has(id));
  const withSubs = (m: NavLink): NavMain => ({ ...m, subs: (SUBS[m.id] ?? []).filter(shown).map((id) => ({ id, label: label.get(id)! })) });
  const main = MAIN.map(withSubs);
  const watch = WATCH.filter((w) => w.id === "alerts" || w.id === "open-prs" || shown(w.id)).map(withSubs);
  const addons = ADDONS.filter(shown).map((id) => ({ id, label: label.get(id)! }));
  const bottom = [...(shown("settings") ? [{ id: "settings", label: label.get("settings")! }] : []), HOW_IT_WORKS];
  const sections: Record<string, NavLink[]> = {};
  for (const [id, place] of Object.entries(SECTIONS)) if (shown(id)) (sections[place] ??= []).push({ id, label: label.get(id)! });
  return { main, watch, addons, bottom, sections };
}

export function placeOf(view: string): string {
  if (MAIN.some((m) => m.id === view)) return view;
  if (view === "needs-you") return "projects";
  if (Object.hasOwn(SECTIONS, view)) return SECTIONS[view]!;
  if (WATCH.some((w) => w.id === view)) return view;
  if (ADDONS.includes(view) || view === "settings" || view === HOW_IT_WORKS.id || view === "more") return view;
  return Object.entries(SUBS).find(([, subs]) => subs.includes(view))?.[0] ?? "more";
}
