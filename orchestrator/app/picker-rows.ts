import type { ReactNode } from "react";
import type { Nav, NavLink } from "./nav.ts";

export type PickerRow = {
  id: string;
  label: string;
  icon?: ReactNode;
  words: string[];
};
export type PickerRows = { main: PickerRow[]; tools: PickerRow[]; filters: PickerRow[] };
export type PickerMode = "split" | "change";

function wordsFor(item: NavLink): string[] {
  if (item.id === "open-prs") return [item.label, "prs", "open prs"];
  if (item.id === "board") return [item.label, "board"];
  if (item.id === "settings") return [item.label, "rules", "wake rules", "profiles", "add-ons", "addons"];
  return [item.label];
}

export function pickerRowsOf(nav: Nav, icons: Record<string, ReactNode>): PickerRows {
  const main: PickerRow[] = [];
  for (const m of [...nav.main, ...nav.watch]) {
    main.push({ id: m.id, label: m.label, icon: icons[m.id], words: wordsFor(m) });
    for (const s of [...m.subs, ...(nav.sections[m.id] ?? [])]) {
      main.push({ id: s.id, label: s.label, icon: icons[s.id] ?? icons[m.id], words: wordsFor(s) });
    }
  }
  const tools: PickerRow[] = [...nav.addons, ...nav.bottom].map((t) => ({
    id: t.id,
    label: t.label,
    icon: icons[t.id],
    words: wordsFor(t),
  }));
  return { main, tools, filters: [] };
}

export function matching(rows: PickerRows, q: string): PickerRows {
  const s = q.trim().toLowerCase();
  if (!s) return { main: rows.main, tools: rows.tools, filters: [] };
  const hit = (r: PickerRow) => r.words.some((w) => w.toLowerCase().includes(s));
  return { main: rows.main.filter(hit), tools: rows.tools.filter(hit), filters: rows.filters.filter(hit) };
}
