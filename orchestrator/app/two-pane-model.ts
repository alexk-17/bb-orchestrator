import type { NeedsYou, Projects } from "../contract.ts";
import { GROUPS, moveOf } from "./move-model.ts";
import { moveItems, type OwnerAsk, type OwnerItem, type ProjectReview } from "./owner-queue.ts";

export const TWO_PANE_MIN_W = 660;
export const TWO_PANE_MIN_H = 440;
export const TWO_PANE_OFF_H = 360;

export function isTwoPane(
  coarse: boolean,
  paneWidth: number,
  paneHeight: number,
  opts?: { wasOn?: boolean; editing?: boolean },
): boolean {
  if (!coarse || paneWidth < TWO_PANE_MIN_W) return false;
  const wasOn = Boolean(opts?.wasOn);
  if (wasOn && opts?.editing) return true;
  return paneHeight >= (wasOn ? TWO_PANE_OFF_H + 1 : TWO_PANE_MIN_H);
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object" || !("tagName" in target)) return false;
  const el = target as HTMLElement;
  const tag = el.tagName?.toUpperCase();
  if (tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const type = (el as HTMLInputElement).type?.toLowerCase() ?? "text";
    return !["button", "submit", "reset", "checkbox", "radio", "hidden", "file"].includes(type);
  }
  return Boolean(el.isContentEditable || el.getAttribute?.("contenteditable") === "true");
}

export function listPaneWidth(paneWidth: number): number {
  return paneWidth >= 750 ? 320 : 300;
}

export function selectHow(hasExplicitSelection: boolean): "push" | "replace" {
  return hasExplicitSelection ? "replace" : "push";
}

export type ProjectSelection =
  | { kind: "ask"; item: OwnerItem }
  | { kind: "project"; project: Projects[number] }
  | null;

export function orderedProjectItems(
  projects: Projects,
  queue: OwnerAsk[],
  reviews: ProjectReview[],
  needs: NeedsYou | undefined,
): { asks: OwnerItem[]; projects: Projects[number][] } {
  const itemsByAge = moveItems(queue, reviews, needs);
  const live = projects.filter((p) => !p.archivedAt);
  const rows = live.map((p) => {
    const items = itemsByAge.filter((i) => i.project === p.slug);
    return { p, items, model: moveOf(p, items, projects) };
  });
  const mine = rows.filter((r) => r.model.group === "Your move");
  const loose = itemsByAge.filter((item) => !rows.some((row) => row.p.slug === item.project));
  const asks = [...mine.flatMap((r) => r.items), ...loose];
  const ordered = GROUPS.flatMap((g) => rows.filter((r) => r.model.group === g).map((r) => r.p));
  return { asks, projects: ordered };
}

export function resolveProjectsSelection(
  asks: readonly OwnerItem[],
  orderedProjects: readonly Projects[number][],
  target: string | undefined,
  detail: string | null,
  fallbackIndex = 0,
): ProjectSelection {
  const cleanTarget = target && target !== "all" ? target.replace(/^card:/, "") : null;
  if (cleanTarget) {
    const found = asks.find((a) => a.id === cleanTarget);
    if (found) return { kind: "ask", item: found };
  }
  if (detail) {
    const found = orderedProjects.find((p) => p.slug === detail);
    if (found) return { kind: "project", project: found };
  }
  if (asks.length > 0) {
    const idx = Math.min(Math.max(0, fallbackIndex), asks.length - 1);
    return { kind: "ask", item: asks[idx]! };
  }
  if (orderedProjects.length > 0) {
    return { kind: "project", project: orderedProjects[0]! };
  }
  return null;
}

export function nextAskAfter(asks: readonly OwnerItem[], answeredId: string, prevIndex = 0): OwnerItem | null {
  const idx = asks.findIndex((a) => a.id === answeredId);
  const rest = asks.filter((a) => a.id !== answeredId);
  if (rest.length === 0) return null;
  const pick = idx >= 0 ? idx : prevIndex;
  return rest[Math.min(Math.max(0, pick), rest.length - 1)] ?? null;
}

export function nextDeliverableAfter(
  reviewIds: readonly string[],
  allIds: readonly string[],
  answeredId: string,
  prevIndex = 0,
): string | null {
  const idx = reviewIds.indexOf(answeredId);
  const restReview = reviewIds.filter((id) => id !== answeredId);
  if (restReview.length > 0) {
    const pick = idx >= 0 ? idx : prevIndex;
    return restReview[Math.min(Math.max(0, pick), restReview.length - 1)] ?? null;
  }
  if (allIds.includes(answeredId)) return answeredId;
  return allIds[0] ?? null;
}
