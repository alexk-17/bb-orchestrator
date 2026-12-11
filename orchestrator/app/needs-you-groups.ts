import type { Card, NeedsYou } from "../contract.ts";
import type { UrgencyTier } from "../core/wake-rules.ts";
import type { OwnerItem } from "./owner-queue.ts";
import { isPlanCard } from "./projects-model.ts";

export type NeedsFilter = "all" | "merge" | "review";

export type UrgencySeam = {
  wakeTier?: number | UrgencyTier | null;
};

export const GROUP_INITIAL = 2;
export const NO_PROJECT_KEY = "__none__";
const IMMINENT_MS = 4 * 3600_000;

export function normalizeGroupProject(project: string | null | undefined): string | null {
  const trimmed = project?.trim();
  return trimmed ? trimmed : null;
}

export function reconcileOpenGroups(
  openGroups: ReadonlySet<string>,
  groups: readonly Pick<NeedsProjectGroup, "key">[],
  defaultOpenKey: string | null,
): { open: ReadonlySet<string>; fellBack: boolean } {
  if (
    openGroups.size > 0 &&
    groups.length > 0 &&
    !groups.some((g) => openGroups.has(g.key)) &&
    defaultOpenKey
  ) {
    return { open: new Set([defaultOpenKey]), fellBack: true };
  }
  return { open: openGroups, fellBack: false };
}

export function itemDueAt(item: OwnerItem): number | null {
  if (item.kind === "action") return item.action.due_at ?? null;
  return null;
}

export function itemMatchesFilter(item: OwnerItem, filter: NeedsFilter): boolean {
  if (filter === "all") return true;
  if (filter === "merge") return item.kind === "card" && item.card.merge;
  if (filter === "review") return item.kind === "review" || (item.kind === "card" && isPlanCard(item.card));
  return true;
}

export function itemUrgencyTier(item: OwnerItem, now: number, seam?: UrgencySeam): number {
  if (typeof seam?.wakeTier === "number" && seam.wakeTier >= 0) {
    return seam.wakeTier;
  }
  const due = itemDueAt(item);
  if (due !== null && due <= now) return 0;
  if (due !== null && due <= now + IMMINENT_MS) return 1;
  if (item.kind === "card" && item.card.merge) return 2;
  if (due !== null) return 3;
  if (item.kind === "card" && (item.card.escalated || item.card.returnedAt !== null)) return 3;
  if (seam?.wakeTier === "high") return 3;
  if (item.kind === "review" || (item.kind === "card" && isPlanCard(item.card))) return 4;
  if (seam?.wakeTier === "low") return 6;
  return 5;
}

export function compareUrgency(
  a: OwnerItem,
  b: OwnerItem,
  now: number,
  seamOf?: (item: OwnerItem) => UrgencySeam | undefined,
): number {
  const ta = itemUrgencyTier(a, now, seamOf?.(a));
  const tb = itemUrgencyTier(b, now, seamOf?.(b));
  if (ta !== tb) return ta - tb;
  const da = itemDueAt(a);
  const db = itemDueAt(b);
  if (da !== null && db !== null && da !== db) return da - db;
  if (da !== null && db === null) return -1;
  if (da === null && db !== null) return 1;
  if (a.at !== b.at) return a.at - b.at;
  return a.id.localeCompare(b.id);
}

function shortDuration(ms: number): string {
  const s = Math.max(0, ms) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export function deadlineLabel(dueAt: number, now: number): { text: string; overdue: boolean } {
  if (dueAt <= now) return { text: `Overdue ${shortDuration(now - dueAt)}`, overdue: true };
  return { text: `Due in ${shortDuration(dueAt - now)}`, overdue: false };
}

export type GroupUrgency = {
  kind: "overdue" | "due-soon" | "merge";
  label: string;
  tone: "bad" | "warn" | "merge";
};

export function groupUrgency(items: readonly OwnerItem[], now: number): GroupUrgency | null {
  let overdue = 0;
  let dueSoon = 0;
  let merges = 0;
  for (const item of items) {
    const due = itemDueAt(item);
    if (due !== null && due <= now) overdue += 1;
    else if (due !== null && due <= now + IMMINENT_MS) dueSoon += 1;
    if (item.kind === "card" && item.card.merge) merges += 1;
  }
  if (overdue > 0) return { kind: "overdue", label: overdue === 1 ? "Overdue" : `${overdue} overdue`, tone: "bad" };
  if (dueSoon > 0) return { kind: "due-soon", label: dueSoon === 1 ? "Due soon" : `${dueSoon} due soon`, tone: "warn" };
  if (merges > 0) return { kind: "merge", label: merges === 1 ? "1 merge" : `${merges} merges`, tone: "merge" };
  return null;
}

export type NeedsProjectGroup = {
  key: string;
  project: string | null;
  label: string;
  leadLabel: string | null;
  items: OwnerItem[];
  urgency: GroupUrgency | null;
  topTier: number;
  oldestAt: number;
};

export type NeedsProjectChip = {
  slug: string;
  label: string;
  count: number;
};

export type GroupedNeeds = {
  counts: { all: number; merge: number; review: number };
  groups: NeedsProjectGroup[];
  defaultOpenKey: string | null;
};

export function buildNeedsProjectChips(
  items: readonly OwnerItem[],
  opts: {
    deferred?: readonly Card[];
    now: number;
    nameByProject?: ReadonlyMap<string, string>;
    seamOf?: (item: OwnerItem) => UrgencySeam | undefined;
  },
): NeedsProjectChip[] {
  const { deferred = [], now, nameByProject, seamOf } = opts;
  const counts = new Map<string, number>();
  for (const item of items) {
    const slug = normalizeGroupProject(item.project);
    if (!slug) continue;
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  for (const card of deferred) {
    const slug = normalizeGroupProject(card.project);
    if (!slug) continue;
    counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  if (counts.size === 0) return [];

  const order = buildNeedsYouGroups(items, { filter: "all", now, nameByProject, seamOf })
    .groups.map((g) => g.project)
    .filter((slug): slug is string => slug !== null);
  const seen = new Set(order);
  const deferredOnly = [...counts.keys()]
    .filter((slug) => !seen.has(slug))
    .sort((a, b) => (nameByProject?.get(a) ?? a).localeCompare(nameByProject?.get(b) ?? b));

  return [...order, ...deferredOnly].map((slug) => ({
    slug,
    label: nameByProject?.get(slug) ?? slug,
    count: counts.get(slug) ?? 0,
  }));
}

export function resolveNeedsProject(
  selected: string | null | undefined,
  chips: readonly NeedsProjectChip[],
): string | null {
  const slug = normalizeGroupProject(selected);
  if (!slug || chips.length < 2) return null;
  return chips.some((c) => c.slug === slug) ? slug : null;
}

export function filterNeedsExtras(needs: NeedsYou | undefined, project: string | null) {
  const matches = (p: string | null | undefined) => !project || normalizeGroupProject(p) === project;
  return {
    deferred: (needs?.deferred ?? []).filter((c) => matches(c.project)),
    triaging: (needs?.triaging ?? []).filter((t) => matches(t.project)),
    doneActions: (needs?.actions ?? []).filter((a) => a.state === "done" && matches(a.project)),
  };
}

export function buildNeedsYouGroups(
  items: readonly OwnerItem[],
  opts: {
    filter: NeedsFilter;
    project?: string | null;
    now: number;
    leadByProject?: ReadonlyMap<string, string>;
    nameByProject?: ReadonlyMap<string, string>;
    seamOf?: (item: OwnerItem) => UrgencySeam | undefined;
  },
): GroupedNeeds {
  const { filter, now, leadByProject, nameByProject, seamOf } = opts;
  const projectKey = normalizeGroupProject(opts.project);
  const scoped = projectKey ? items.filter((item) => normalizeGroupProject(item.project) === projectKey) : items;
  let mergeCount = 0;
  let reviewCount = 0;
  for (const item of scoped) {
    if (itemMatchesFilter(item, "merge")) mergeCount += 1;
    if (itemMatchesFilter(item, "review")) reviewCount += 1;
  }

  const filtered = scoped.filter((item) => itemMatchesFilter(item, filter));
  const sorted = [...filtered].sort((a, b) => compareUrgency(a, b, now, seamOf));

  const groupedItems = new Map<string, OwnerItem[]>();

  for (const item of sorted) {
    const project = normalizeGroupProject(item.project);
    const key = project ?? NO_PROJECT_KEY;
    const list = groupedItems.get(key) ?? [];
    list.push(item);
    groupedItems.set(key, list);
  }

  const groups: NeedsProjectGroup[] = [];
  for (const [key, list] of groupedItems) {
    const project = normalizeGroupProject(list[0]?.project);
    const topTier = list.reduce((best, item) => Math.min(best, itemUrgencyTier(item, now, seamOf?.(item))), 99);
    const oldestAt = list.reduce((oldest, item) => Math.min(oldest, item.at), Number.POSITIVE_INFINITY);
    groups.push({
      key,
      project,
      label: project ? (nameByProject?.get(project) ?? project) : "No project",
      leadLabel: project ? (leadByProject?.get(project) ?? `lead:${project}`) : null,
      items: list,
      urgency: groupUrgency(list, now),
      topTier,
      oldestAt,
    });
  }

  groups.sort((a, b) => {
    if (a.topTier !== b.topTier) return a.topTier - b.topTier;
    const da = itemDueAt(a.items[0]!);
    const db = itemDueAt(b.items[0]!);
    if (da !== null && db !== null && da !== db) return da - db;
    if (da !== null && db === null) return -1;
    if (da === null && db !== null) return 1;
    if (a.items[0]!.at !== b.items[0]!.at) return a.items[0]!.at - b.items[0]!.at;
    if (a.oldestAt !== b.oldestAt) return a.oldestAt - b.oldestAt;
    return a.label.localeCompare(b.label);
  });

  return {
    counts: { all: items.length, merge: mergeCount, review: reviewCount },
    groups,
    defaultOpenKey: groups[0]?.key ?? null,
  };
}
