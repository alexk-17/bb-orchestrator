// The projects in the order the owner's sidebar shows their sections (2026-11-16, for the Deliverables tree: "the same
// order as the sidebar's project sections"). The sidebar is bb's Thread list plugin; it keeps that order in its own
// manualSectionOrder preference (its listPreferences rpc), as section ids the owner can drag. bb's sidebar.* UI preference
// is only the seed it copied once on first load, then drifts, so it is not read. A project's section is the one named
// sectionTitle(slug). Projects with no section there
// (archived, never placed) follow in the order the sidebar places new sections in (engine.projects(): priority, then
// slug), so every project has one stable place.
import { PRIORITIES, type Priority, sectionTitle } from "./model.ts";

export const PROJECT_ORDER_MODES = ["needs_you", "recent", "priority", "alpha", "custom"] as const;
export type ProjectOrderMode = (typeof PROJECT_ORDER_MODES)[number];

export type ProjectOrderItem = {
  slug: string;
  priority: Priority;
  needsCount?: number;
  lastActivityAt?: number;
};

export type ProjectOrderSpec = {
  mode: ProjectOrderMode;
  slugs?: readonly string[];
};

export type ProjectOrderPref = {
  mode: ProjectOrderMode;
  slugs: string[];
  saved: boolean;
};

const priorityRank = (p: string): number => {
  const i = PRIORITIES.indexOf(p as Priority);
  return i >= 0 ? i : PRIORITIES.length;
};

export function compareDefaultProjects(
  a: Pick<ProjectOrderItem, "slug" | "priority">,
  b: Pick<ProjectOrderItem, "slug" | "priority">,
): number {
  return priorityRank(a.priority) - priorityRank(b.priority) || a.slug.localeCompare(b.slug);
}

export function sanitizeProjectOrderSlugs(slugs: readonly string[], knownSlugs: ReadonlySet<string>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const slug of slugs) {
    if (seen.has(slug) || !knownSlugs.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

export function sortProjects<T extends ProjectOrderItem>(
  projects: readonly T[],
  spec?: ProjectOrderSpec | null,
): T[] {
  if (!spec || spec.mode === "priority") return [...projects].sort(compareDefaultProjects);
  if (spec.mode === "alpha") {
    return [...projects].sort(
      (a, b) => a.slug.localeCompare(b.slug, undefined, { sensitivity: "base" }) || compareDefaultProjects(a, b),
    );
  }
  if (spec.mode === "needs_you") {
    return [...projects].sort((a, b) => {
      const diff = (b.needsCount ?? 0) - (a.needsCount ?? 0);
      return diff !== 0 ? diff : compareDefaultProjects(a, b);
    });
  }
  if (spec.mode === "recent") {
    return [...projects].sort((a, b) => {
      const diff = (b.lastActivityAt ?? 0) - (a.lastActivityAt ?? 0);
      return diff !== 0 ? diff : compareDefaultProjects(a, b);
    });
  }
  const bySlug = new Map(projects.map((p) => [p.slug, p] as const));
  const out: T[] = [];
  const seen = new Set<string>();
  for (const slug of spec.slugs ?? []) {
    if (seen.has(slug)) continue;
    const p = bySlug.get(slug);
    if (!p) continue;
    seen.add(slug);
    out.push(p);
  }
  const missing = projects.filter((p) => !seen.has(p.slug)).sort(compareDefaultProjects);
  out.push(...missing);
  return out;
}

export function sidebarOrder(placeOrder: readonly string[], sections: readonly { id: string; name: string }[], manual: readonly string[]): string[] {
  const slugByTitle = new Map(placeOrder.map((s) => [sectionTitle(s), s] as const));
  const nameById = new Map(sections.map((s) => [s.id, s.name] as const));
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (slug: string | undefined) => {
    if (slug !== undefined && !seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  };
  for (const entry of manual) if (entry.startsWith("section:")) add(slugByTitle.get(nameById.get(entry.slice(8)) ?? ""));
  for (const s of sections) add(slugByTitle.get(s.name)); // a section bb lists but the preference doesn't name yet
  for (const s of placeOrder) add(s);
  return out;
}

/** manualSectionOrder from the Thread list plugin's listPreferences answer ({ preferences: { manualSectionOrder } }); []
 * when absent. */
export function manualSectionOrder(answer: unknown): string[] {
  const v = (answer as { preferences?: Record<string, unknown> } | null)?.preferences?.manualSectionOrder;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}
