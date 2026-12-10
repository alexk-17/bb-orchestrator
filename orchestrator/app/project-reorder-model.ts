import type { ProjectOrderMode, ProjectOrderPreviews, Projects } from "../contract.ts";
import { sortProjects, type ProjectOrderItem } from "../core/project-order.ts";
import type { OwnerItem } from "./owner-queue.ts";
import { partitionProjects } from "./projects-model.ts";

export type ReorderPreset = { id: ProjectOrderMode; label: string };

export const REORDER_PRESETS: readonly ReorderPreset[] = [
  { id: "needs_you", label: "Needs you first" },
  { id: "recent", label: "Recently active" },
  { id: "priority", label: "Priority" },
  { id: "alpha", label: "A–Z" },
  { id: "custom", label: "Custom" },
];

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (list.length === 0) return [];
  const src = Math.max(0, Math.min(list.length - 1, from));
  const dst = Math.max(0, Math.min(list.length - 1, to));
  if (src === dst) return [...list];
  const next = [...list];
  const [item] = next.splice(src, 1);
  next.splice(dst, 0, item!);
  return next;
}

export function reorderableProjects(
  projects: readonly Projects[number][],
  itemsByProject?: ReadonlyMap<string, readonly OwnerItem[]>,
): { items: ProjectOrderItem[]; excludedCount: number } {
  const byProject = itemsByProject ?? new Map<string, readonly OwnerItem[]>();
  const { active, scoping, offClock } = partitionProjects(projects, byProject);
  const items = active.map((p) => ({
    slug: p.slug,
    priority: p.priority,
    needsCount: byProject.get(p.slug)?.length ?? 0,
  }));
  const excludedCount = scoping.length + offClock.filter((p) => p.archivedAt == null).length;
  return { items, excludedCount };
}

export function projectOrderItems(
  projects: readonly Projects[number][],
  itemsByProject?: ReadonlyMap<string, readonly OwnerItem[]>,
): ProjectOrderItem[] {
  return reorderableProjects(projects, itemsByProject).items;
}

export function applyPreviewOrder(
  items: readonly ProjectOrderItem[],
  previewSlugs: readonly string[] | undefined,
): string[] {
  const fallback = sortProjects(items, { mode: "priority" }).map((p) => p.slug);
  if (!previewSlugs || previewSlugs.length === 0) return fallback;
  const active = new Set(items.map((p) => p.slug));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const slug of previewSlugs) {
    if (!seen.has(slug) && active.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  }
  for (const slug of fallback) {
    if (!seen.has(slug)) {
      seen.add(slug);
      out.push(slug);
    }
  }
  return out;
}

export function draftSlugsForMode(
  items: readonly ProjectOrderItem[],
  mode: ProjectOrderMode,
  currentSlugs: readonly string[],
  previews?: ProjectOrderPreviews | null,
): string[] {
  if (mode === "needs_you") return applyPreviewOrder(items, previews?.needsYou);
  if (mode === "recent") return applyPreviewOrder(items, previews?.recent);
  return sortProjects(items, mode === "custom" ? { mode: "custom", slugs: currentSlugs } : { mode }).map((p) => p.slug);
}

export function reorderKeyTarget(key: string, index: number, length: number): number | null {
  if (length <= 1) return null;
  if (key === "ArrowUp") return index > 0 ? index - 1 : null;
  if (key === "ArrowDown") return index < length - 1 ? index + 1 : null;
  if (key === "Home") return index > 0 ? 0 : null;
  if (key === "End") return index < length - 1 ? length - 1 : null;
  return null;
}
