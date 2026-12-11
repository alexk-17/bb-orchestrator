import { matchesAction } from "./action-cache.ts";
import { ActionError, Sent } from "./action-feedback.tsx";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from "react";
import { useBbNavigate, useSdk } from "@get-bb/plugin-sdk/app";
import { WRITES, type Board, type BoardTask, type Card, type Deliverables, type NeedsYou, type OwnerAction, type Roster } from "../contract.ts";
import { ACCENT_VAR, sectionColor } from "./accent.ts";
import { keyRowData, optionData } from "./answer-option.ts";
import { ChatBody, Composer, SentEcho, markSeen } from "./direct-line.tsx";
import { ComposerDock } from "./composer-dock.tsx";
import { useCoarsePointer } from "./phone.ts";
import { AskStep } from "./phone-steps.tsx";
import { FlatBlocks } from "./visual-blocks.tsx";
import { StatusBadge } from "./status-badge.tsx";
import { buildProjectNameMap, projectDisplayName, useIdentity } from "./identity.ts";
import { sidebarFace } from "./faces.ts";
import type { TargetLike } from "./keys.ts";
import { CardView, OwnerInteraction, OwnerProof, cardActions, useArming } from "./needs-you.tsx";
import { PANEL_PATH, openInBb } from "./open-proof.ts";
import { openOwnerActionTerminal } from "./owner-action-terminal.ts";
import { OwnerActionRow, SecretsHintScope, openAcceptedOwnerLink } from "./owner-actions.tsx";
import type { OwnerItem } from "./owner-queue.ts";
import { focusQuietly } from "./panes.tsx";
import {
  itemRecommendation,
  projectMotionDot,
  projectStepsFreshness,
  railAskPolicy,
  railItemKindLabel,
  shouldCloseSheetOnEscape,
  type MotionItem,
  type Project,
  type TodayItem,
} from "./projects-model.ts";
import {
  GROUP_INITIAL,
  buildNeedsYouGroups,
  deadlineLabel,
  itemDueAt,
  normalizeGroupProject,
  reconcileOpenGroups,
  type NeedsFilter,
} from "./needs-you-groups.ts";
import { gate, showError, useGate, write } from "./store.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu.tsx";
import { ago, when } from "./ui.tsx";
import { Activity, ArrowLeft, ChevronRight, Clock, ExternalLink, GitPullRequest, Hand, Maximize2, MessageSquare, Minimize2 } from "lucide-react";

type Arming = ReturnType<typeof useArming>;

export type DockSheet =
  | { kind: "talk"; slug: string }
  | { kind: "item"; id: string; deliverable?: boolean }
  | { kind: "extra"; tab: "deferred" | "triaging" | "done" }
  | null;

export const railCss = `
[data-desktop-projects] .p-rail-pad {
  padding: 14px 14px 24px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  container-type: inline-size;
}
[data-desktop-projects] .p-rail-sec {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
[data-desktop-projects] .p-rail-chips {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
}
[data-desktop-projects] .p-chip {
  border-radius: 9999px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--muted-foreground);
}
[data-desktop-projects] .p-chip:hover {
  background: var(--secondary);
  color: var(--foreground);
}
[data-desktop-projects] .p-chip[data-active="true"] {
  background: var(--secondary);
  color: var(--foreground);
  border-color: color-mix(in srgb, var(--foreground) 24%, var(--border));
}
[data-desktop-projects] .p-chip-n {
  font-variant-numeric: tabular-nums;
  color: var(--p-subtle);
}
[data-desktop-projects] .p-chip[data-active="true"] .p-chip-n {
  color: var(--muted-foreground);
}
[data-desktop-projects] .p-grp-list {
  border-top: 1px solid var(--border);
  min-width: 0;
}
[data-desktop-projects] .p-grp {
  border-bottom: 1px solid var(--border);
  min-width: 0;
}
[data-desktop-projects] .p-grp-head {
  width: 100%;
  height: auto;
  min-height: 40px;
  padding: 7px 2px;
  gap: 6px;
  display: flex;
  align-items: flex-start;
  justify-content: flex-start;
  text-align: left;
  white-space: normal;
  border-radius: 6px;
}
[data-desktop-projects] .p-grp-head:hover {
  background: color-mix(in srgb, var(--foreground) 4%, transparent);
}
[data-desktop-projects] .p-grp-chev {
  margin-top: 2px;
  color: var(--p-subtle);
  transition: transform 120ms ease;
}
[data-desktop-projects] .p-grp[data-open="true"] .p-grp-chev {
  transform: rotate(90deg);
}
[data-desktop-projects] .p-grp-body {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
[data-desktop-projects] .p-grp-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
[data-desktop-projects] .p-grp-name {
  font-size: 12.5px;
  line-height: 17px;
  font-weight: 600;
  color: var(--foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  flex: 1;
}
[data-desktop-projects] .p-grp-urg {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  flex: none;
}
[data-desktop-projects] .p-grp-urg[data-tone="bad"] {
  border-color: color-mix(in oklch, var(--orch-danger) 34%, transparent);
  background: color-mix(in oklch, var(--orch-danger) 12%, transparent);
  color: var(--p-alarm);
}
[data-desktop-projects] .p-grp-urg[data-tone="warn"] {
  border-color: color-mix(in oklch, var(--warning-text) 32%, transparent);
  background: color-mix(in oklch, var(--warning-text) 12%, transparent);
  color: var(--warning-text);
}
[data-desktop-projects] .p-grp-urg[data-tone="merge"] {
  border-color: color-mix(in srgb, var(--p-merge) 35%, transparent);
  background: color-mix(in srgb, var(--p-merge) 12%, transparent);
  color: var(--p-merge);
}
[data-desktop-projects] .p-grp-cnt {
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  flex: none;
  border-color: var(--border);
  color: var(--muted-foreground);
}
[data-desktop-projects] .p-grp-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  line-height: 15px;
  color: var(--p-subtle);
  min-width: 0;
}
[data-desktop-projects] .p-grp-lead {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}
[data-desktop-projects] .p-grp-age {
  flex: none;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
[data-desktop-projects] .p-grp-items {
  padding: 0 0 6px 14px;
  min-width: 0;
}
[data-desktop-projects] .p-grp-items .p-rail-ask:last-of-type {
  border-bottom: 0;
}
[data-desktop-projects] .p-grp-more {
  padding-top: 4px;
}
[data-desktop-projects] .p-due-tag {
  font-weight: 600;
  text-transform: none;
  letter-spacing: 0;
  color: var(--warning-text);
}
[data-desktop-projects] .p-due-tag[data-overdue="true"] {
  color: var(--p-alarm);
}
[data-desktop-projects] .p-rail-eyebrow .p-eyebrow-proj {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
[data-desktop-projects] .p-rail-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground);
}
[data-desktop-projects] .p-rail-head-end {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
}
[data-desktop-projects] .p-rail-head-btn {
  width: 100%;
  height: auto;
  min-height: 28px;
  padding: 2px 4px;
  margin-inline: -4px;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted-foreground);
  border-radius: 6px;
}
[data-desktop-projects] .p-rail-head-btn:hover {
  background: color-mix(in srgb, var(--foreground) 4%, transparent);
}
[data-desktop-projects] .p-rail-sec-chev {
  color: var(--p-subtle);
  transition: transform 120ms ease;
}
[data-desktop-projects] [data-section-open="true"] .p-rail-sec-chev {
  transform: rotate(90deg);
}
[data-desktop-projects] .p-rail-sec-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
[data-desktop-projects] .p-rail-head-warn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--warning-text);
}
[data-desktop-projects] .p-rail-cnt {
  font-weight: 600;
  border-color: transparent;
  background: color-mix(in oklch, var(--warning-text) 16%, transparent);
  color: var(--warning-text);
}
[data-desktop-projects] .p-rail-list {
  border-top: 1px solid var(--border);
  min-width: 0;
}
[data-desktop-projects] .p-rail-ask {
  width: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 2px;
  border-bottom: 1px solid var(--border);
  min-width: 0;
}
[data-desktop-projects] .p-rail-ask[data-selected] {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
  border-radius: 6px;
}
[data-desktop-projects] .p-rail-ask-body {
  min-width: 0;
  flex: 1 1 160px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
[data-desktop-projects] .p-rail-eyebrow {
  font-size: 10.5px;
  line-height: 14px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--warning-text);
  display: flex;
  flex-wrap: wrap;
  gap: 4px 6px;
  align-items: center;
}
[data-desktop-projects] .p-rail-eyebrow .k {
  color: var(--p-subtle);
  font-weight: 500;
  text-transform: none;
  letter-spacing: 0;
}
[data-desktop-projects] .p-rail-q {
  height: auto;
  min-height: 0;
  max-width: 100%;
  padding: 0;
  justify-content: flex-start;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: left;
  font-size: 13px;
  font-weight: 500;
  color: var(--foreground);
  line-height: 1.3;
}
[data-desktop-projects] .p-rail-q:hover {
  background: transparent;
  text-decoration: underline;
}
[data-desktop-projects] .p-rail-rec {
  font-size: 12px;
  line-height: 16px;
  color: var(--p-subtle);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
[data-desktop-projects] .p-mini-btn {
  flex: none;
  align-self: center;
  height: auto;
  min-height: 24px;
  max-width: 120px;
  padding: 2px 8px;
  line-height: 16px;
  white-space: normal;
  overflow-wrap: anywhere;
  text-align: center;
}
[data-desktop-projects] .p-rail-mark {
  flex: none;
  align-self: center;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 14px;
  padding: 4px 6px;
  white-space: nowrap;
  color: var(--p-done);
}
[data-desktop-projects] .p-rail-ask[data-state="answered"],
[data-desktop-projects] .p-rail-ask[data-state="deferred"] {
  opacity: 0.78;
}
[data-desktop-projects] .p-rail-foot {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  font-size: 11.5px;
  color: var(--p-subtle);
}
[data-desktop-projects] .p-motion-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 7px 0;
  border-bottom: 1px solid var(--border);
  min-width: 0;
}
[data-desktop-projects] .p-motion-face {
  position: relative;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  flex: none;
  display: grid;
  place-items: center;
  font-size: 10px;
  font-weight: 700;
  color: var(--foreground);
  background: color-mix(in srgb, var(--orch-project-accent, var(--p-merge)) 20%, transparent);
}
[data-desktop-projects] .p-motion-body {
  min-width: 0;
  flex: 1;
}
[data-desktop-projects] .p-motion-name {
  height: auto;
  min-height: 0;
  padding: 0;
  font-size: 12.5px;
  line-height: 17px;
  font-weight: 600;
  color: var(--foreground);
  justify-content: flex-start;
  max-width: 100%;
}
[data-desktop-projects] .p-motion-name:hover {
  background: transparent;
  text-decoration: underline;
}
[data-desktop-projects] .p-motion-sub {
  font-size: 11.5px;
  line-height: 15px;
  color: var(--p-subtle);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
[data-desktop-projects] .p-today-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
[data-desktop-projects] .p-today-row {
  display: grid;
  grid-template-columns: 38px minmax(0, 1fr);
  gap: 8px;
  font-size: 12px;
  line-height: 1.35;
}
[data-desktop-projects] .p-today-t {
  color: var(--p-subtle);
  font-variant-numeric: tabular-nums;
}
[data-desktop-projects] .p-today-tx {
  color: var(--muted-foreground);
  min-width: 0;
  overflow-wrap: anywhere;
}
[data-desktop-projects] .p-today-tx b {
  color: var(--foreground);
  font-weight: 600;
}
[data-desktop-projects] .p-sheet {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: min(348px, 100%);
  background: var(--background);
  border-left: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  z-index: 20;
  min-width: 0;
}
[data-desktop-projects][data-wide] .p-sheet {
  grid-column: 3;
  grid-row: 1;
  position: relative;
  top: auto;
  right: auto;
  bottom: auto;
  width: 100%;
  min-height: 0;
  border-left: 0;
  contain: layout style;
}
[data-desktop-projects] .p-sheet-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  min-width: 0;
  flex: none;
}
[data-desktop-projects] .p-sheet-title {
  font-size: 14px;
  line-height: 19px;
  font-weight: 600;
  color: var(--foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
[data-desktop-projects] .p-sheet-sub {
  font-size: 12px;
  line-height: 16px;
  color: var(--p-subtle);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
[data-desktop-projects] .p-sheet-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: flex;
  flex-direction: column;
}
[data-desktop-projects] .p-sheet-body .k-leadthread {
  flex: 1 1 auto;
  height: auto;
  min-height: 240px;
}
[data-desktop-projects] .p-sheet-body .k-chat__log {
  max-height: none;
  flex: 1 1 auto;
}
[data-desktop-projects] .p-sheet-inspect {
  padding: 12px 14px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}
[data-desktop-projects] .p-sheet-comp {
  border-top: 1px solid var(--border);
  flex: none;
}
[data-desktop-projects] .p-sheet-comp .k-composer {
  padding: 10px 12px;
}
@container (max-width: 270px) {
  [data-desktop-projects] .p-rail-ask {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }
  [data-desktop-projects] .p-rail-ask-body {
    min-width: 0;
    width: 100%;
  }
  [data-desktop-projects] .p-mini-btn {
    align-self: flex-start;
    max-width: 100%;
  }
}
@media (pointer: coarse) {
  [data-desktop-projects]:not([data-wide]) .p-sheet { width: 100%; border-left: 0; }
  [data-desktop-projects] .p-rail-pad { padding: 12px 12px 16px; }
  [data-desktop-projects] .p-rail-chips { gap: 6px; }
  [data-desktop-projects] .p-rail-head-btn { min-height: 44px; padding: 6px 4px; }
  [data-desktop-projects] .p-rail-expand { min-height: 44px; min-width: 44px; }
  [data-desktop-projects] .p-grp-head { min-height: 44px; padding: 8px 4px; }
  [data-desktop-projects] .p-rail-q { min-height: 44px; padding-block: 6px; }
  [data-desktop-projects] .p-motion-name { min-height: 44px; padding-block: 6px; }
  [data-desktop-projects] .p-sheet-head [data-slot="button"] { min-height: 44px; min-width: 44px; }
  [data-desktop-projects] .p-sheet-inspect [data-slot="button"] { min-height: 44px; min-width: 44px; }
  [data-desktop-projects] .p-rail-foot [data-slot="button"],
  [data-desktop-projects] .p-pin-more [data-slot="button"],
  [data-desktop-projects] .p-grp-more [data-slot="button"] { min-height: 44px; min-width: 44px; }
}
`;

export function RailAskRow({
  item,
  arming,
  now,
  busy,
  after,
  onInspect,
  showProject = true,
  statusBadges = false,
}: {
  item: OwnerItem;
  arming: Arming;
  now: number;
  busy: boolean;
  after: () => void;
  onInspect: (id: string) => void;
  showProject?: boolean;
  statusBadges?: boolean;
}) {
  useGate();
  const { terminals, hosts } = useSdk();
  const navigate = useBbNavigate();
  const [working, setWorking] = useState(false);
  const act = cardActions(arming, after);
  const policy = railAskPolicy(item);
  const kindLabel = railItemKindLabel(item);
  const rec = itemRecommendation(item, now);
  const dueAt = itemDueAt(item);
  const due = dueAt !== null ? deadlineLabel(dueAt, now) : null;

  const cardId = item.kind === "card" || item.kind === "action" || item.kind === "review" ? item.id : undefined;
  const rev =
    item.kind === "card"
      ? item.card.rev
      : item.kind === "action"
        ? item.action.rev
        : item.kind === "review"
          ? item.proof.rev
          : undefined;
  const armed = cardId && rev !== undefined ? arming.isArmed(cardId, rev) : true;
  const asker = item.kind === "card" ? item.card.asker : item.kind === "action" ? item.action.requester : undefined;
  const thread = item.kind === "interaction" ? item.prompt.threadId : undefined;
  const lock = gate.lock;
  const locked = busy || lock !== null;
  const action = lock?.action;
  const sentId = item.kind === "interaction" ? "ix:" + item.prompt.id : item.id;
  if (matchesAction(action, sentId, rev)) {
    return (
      <div className="p-rail-ask" data-sent={item.id}>
        <Sent />
      </div>
    );
  }
  const mine = lock && lock.cardId === item.id && lock.ok !== false ? lock : null;
  const rowState = mine?.kind === "answer" ? "answered" : mine?.kind === "defer" ? "deferred" : "open";
  const rowMark = mine?.kind === "answer" ? "Answered ✓" : mine?.kind === "defer" ? "Deferred" : null;

  const runAction = async () => {
    if (item.kind !== "action" || locked || working) return;
    const row: OwnerAction = item.action;
    if (!arming.check(row.id, row.rev)) {
      showError(row.id, "This action moved. Try again.");
      return;
    }
    const action = row.action ?? (row.url ? { kind: "link" as const, url: row.url } : null);
    if (!action) return onInspect(item.id);
    setWorking(true);
    try {
      const accept = (body: { id: string; rev: number; state: "accepted" }) =>
        write(WRITES.ownerAction, body, { kind: "other", where: row.id, after });
      if (action.kind === "command" || action.kind === "interactive") {
        let cwd = action.cwd;
        if (!cwd && action.host && hosts?.directory) {
          cwd = await hosts.directory({ hostId: action.host }).then((d) => d.directory).catch(() => undefined);
        }
        const res = await openOwnerActionTerminal(row, accept, terminals, (o) => navigate.experimental_openTerminal(o), cwd);
        if (res === "unavailable") onInspect(item.id);
        return;
      }
      if (action.kind === "link") {
        await openAcceptedOwnerLink(action.url, () => accept({ id: row.id, rev: row.rev, state: "accepted" }), (u) => navigate.openUrl(u));
        return;
      }
      if (action.kind === "bb") {
        if (!(await accept({ id: row.id, rev: row.rev, state: "accepted" }))?.ok) return;
        const { target } = action;
        if (target.kind === "thread") navigate.toThread(target.threadId);
        if (target.kind === "project") navigate.toProject(target.projectId);
        if (target.kind === "page") navigate.toPluginPanel(PANEL_PATH, { subPath: target.subPath });
      }
    } finally {
      setWorking(false);
    }
  };

  return (
    <div
      className="p-rail-ask"
      data-ask-item={item.id}
      data-owner-row={item.id}
      data-card={cardId}
      data-rev={rev}
      data-state={rowState}
      {...keyRowData(item.id, policy.mode === "one-click-answer" && item.kind === "card" ? item.id : undefined)}
      data-asker={asker}
      data-thread={thread}
    >
      <div className="p-rail-ask-body">
        <div className="p-rail-eyebrow">
          {showProject ? (
            <span className="p-eyebrow-proj" title={normalizeGroupProject(item.project) ?? "No project"}>
              {normalizeGroupProject(item.project) ?? "No project"}
            </span>
          ) : null}
          {due ? (
            <span className="p-due-tag" data-overdue={due.overdue ? "true" : undefined}>
              {due.text}
            </span>
          ) : null}
          {statusBadges ? (
            <>
              <StatusBadge status={item.kind === "review" ? "in review" : "needs you"}>
                {kindLabel}
              </StatusBadge>
              <span className="k">{ago(item.at, now)}</span>
            </>
          ) : (
            <span className="k">
              {showProject || due ? "· " : ""}
              {kindLabel} · {ago(item.at, now)}
            </span>
          )}
        </div>
        <Button type="button" variant="ghost" className="p-rail-q" onClick={() => onInspect(item.id)}>
          {item.title}
        </Button>
        <div className="p-rail-rec" title={rec}>
          {rec}
        </div>
        <ActionError id={sentId} rev={rev} />
      </div>
      {rowMark ? (
        <span data-mark="" className="p-rail-mark">
          {rowMark}
        </span>
      ) : policy.mode === "one-click-answer" && item.kind === "card" ? (
        <Button
          type="button"
          variant="default"
          size="xs"
          className="p-mini-btn"
          {...optionData(policy.optionId, 1, armed, policy.label)}
          disabled={locked || !armed}
          onClick={() => act.answer(item.card, "cards", policy.optionId, "")}
        >
          {policy.label}
        </Button>
      ) : policy.mode === "one-click-action" ? (
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="p-mini-btn"
          data-armed={armed ? "true" : "false"}
          data-one-click-action={item.id}
          disabled={locked || working || !armed}
          onClick={() => void runAction()}
        >
          {policy.label}
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="p-mini-btn"
          data-open-sheet={item.id}
          onClick={() => onInspect(item.id)}
        >
          {policy.label}
        </Button>
      )}
    </div>
  );
}

export function NeedsWordSection({
  items,
  needs,
  leadByProject,
  nameByProject: propNameByProject,
  arming,
  now,
  busy,
  after,
  collapsible = false,
  railExpand,
  initialFilter = "all",
  initialOpenGroups,
  onInspect,
  onOpenExtra,
}: {
  items: OwnerItem[];
  needs?: NeedsYou;
  leadByProject?: ReadonlyMap<string, string>;
  nameByProject?: ReadonlyMap<string, string>;
  arming: Arming;
  now: number;
  busy: boolean;
  after: () => void;
  collapsible?: boolean;
  railExpand?: { widened: boolean; onToggle: () => void };
  initialLimit?: number;
  initialFilter?: NeedsFilter;
  initialOpenGroups?: readonly string[];
  onInspect: (id: string) => void;
  onOpenExtra: (tab: "deferred" | "triaging" | "done") => void;
}) {
  const identityNames = useIdentity().projectNames;
  const nameByProject = useMemo(() => {
    const map = buildProjectNameMap(identityNames);
    if (propNameByProject) for (const [k, v] of propNameByProject) map.set(k, v);
    return map;
  }, [identityNames, propNameByProject]);
  const [sectionOpen, setSectionOpen] = useState(true);
  const [filter, setFilter] = useState<NeedsFilter>(initialFilter);
  const [expandedGroupLists, setExpandedGroupLists] = useState<ReadonlySet<string>>(() => new Set());
  const grouped = buildNeedsYouGroups(items, { filter, now, leadByProject, nameByProject });

  const hasSeededOpen = useRef(initialOpenGroups !== undefined || grouped.defaultOpenKey !== null);
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => {
    if (initialOpenGroups) return new Set(initialOpenGroups);
    if (initialFilter !== "all") return new Set(grouped.groups.map((g) => g.key));
    return grouped.defaultOpenKey ? new Set([grouped.defaultOpenKey]) : new Set();
  });

  useEffect(() => {
    if (hasSeededOpen.current || !grouped.defaultOpenKey) return;
    hasSeededOpen.current = true;
    setOpenGroups(filter === "all" ? new Set([grouped.defaultOpenKey]) : new Set(grouped.groups.map((g) => g.key)));
  }, [filter, grouped.defaultOpenKey, grouped.groups]);

  // If the last card in every open group was answered, open the next urgent group in the same render and persist it so polls don't shift focus.
  const { open: effectiveOpenGroups, fellBack } = reconcileOpenGroups(openGroups, grouped.groups, grouped.defaultOpenKey);

  useEffect(() => {
    if (!fellBack || !grouped.defaultOpenKey) return;
    setOpenGroups(new Set([grouped.defaultOpenKey]));
  }, [fellBack, grouped.defaultOpenKey]);

  const toggleGroup = (key: string, next: boolean) => {
    setOpenGroups((prev) => {
      const base = reconcileOpenGroups(prev, grouped.groups, grouped.defaultOpenKey).open;
      const copy = new Set(base);
      if (next) copy.add(key);
      else copy.delete(key);
      return copy;
    });
  };

  const selectFilter = (next: NeedsFilter) => {
    setFilter(next);
    const preview = buildNeedsYouGroups(items, { filter: next, now, leadByProject, nameByProject });
    if (next === "all") {
      setOpenGroups(preview.defaultOpenKey ? new Set([preview.defaultOpenKey]) : new Set());
    } else {
      setOpenGroups(new Set(preview.groups.map((g) => g.key)));
    }
  };

  const deferred = needs?.deferred ?? [];
  const triaging = needs?.triaging ?? [];
  const doneActions = (needs?.actions ?? []).filter((a) => a.state === "done");

  const chips: Array<{ id: NeedsFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: grouped.counts.all },
    { id: "merge", label: "Merge", count: grouped.counts.merge },
    { id: "review", label: "Review", count: grouped.counts.review },
  ];

  const body = (
    <>
      {items.length > 0 ? (
        <div className="p-rail-chips" role="group" aria-label="Filter items">
          {chips.map((c) => (
            <Button
              key={c.id}
              type="button"
              variant="ghost"
              size="xs"
              className="p-chip"
              data-needs-filter={c.id}
              data-active={filter === c.id ? "true" : undefined}
              aria-pressed={filter === c.id}
              onClick={() => selectFilter(c.id)}
            >
              <span>{c.label}</span>
              <span className="p-chip-n">{c.count}</span>
            </Button>
          ))}
        </div>
      ) : null}

      {items.length === 0 ? (
        <div className="p-rail-list">
          <div className="py-2 text-xs text-muted-foreground">Nothing needs you</div>
        </div>
      ) : grouped.groups.length === 0 ? (
        <div className="p-rail-list">
          <div className="py-2 text-xs text-muted-foreground">No {filter} items waiting on you.</div>
        </div>
      ) : (
        <div className="p-grp-list" data-needs-groups="">
          {grouped.groups.map((g) => {
            const isOpen = effectiveOpenGroups.has(g.key);
            const showAll = expandedGroupLists.has(g.key) || g.items.length <= GROUP_INITIAL;
            const shown = showAll ? g.items : g.items.slice(0, GROUP_INITIAL);
            const moreCount = g.items.length - shown.length;
            return (
              <Collapsible
                key={g.key}
                open={isOpen}
                onOpenChange={(next) => toggleGroup(g.key, next)}
                className="p-grp"
                data-needs-group={g.key}
                data-open={isOpen ? "true" : undefined}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && isOpen && !e.defaultPrevented) {
                    e.preventDefault();
                    e.stopPropagation();
                    toggleGroup(g.key, false);
                    e.currentTarget.querySelector<HTMLButtonElement>("[data-needs-group-trigger]")?.focus();
                  }
                }}
              >
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    className="p-grp-head"
                    data-needs-group-trigger={g.key}
                  >
                    <ChevronRight className="p-grp-chev size-3.5 shrink-0" aria-hidden />
                    <span className="p-grp-body">
                      <span className="p-grp-top">
                        <span className="p-grp-name" title={g.label}>
                          {g.label}
                        </span>
                        {g.urgency ? (
                          <Badge variant="outline" className="p-grp-urg" data-needs-urgency={g.urgency.kind} data-tone={g.urgency.tone}>
                            {g.urgency.label}
                          </Badge>
                        ) : null}
                        <Badge variant="outline" className="p-grp-cnt">
                          {g.items.length}
                        </Badge>
                      </span>
                      <span className="p-grp-meta">
                        {g.leadLabel ? (
                          <span className="p-grp-lead" title={g.leadLabel}>
                            {g.leadLabel}
                          </span>
                        ) : null}
                        <span className="p-grp-age">
                          {g.leadLabel ? "· " : ""}
                          {ago(g.oldestAt, now)}
                        </span>
                      </span>
                    </span>
                  </Button>
                </CollapsibleTrigger>
                {isOpen ? (
                  <CollapsibleContent className="p-grp-items">
                    {shown.map((item) => (
                      <RailAskRow
                        key={item.id}
                        item={item}
                        arming={arming}
                        now={now}
                        busy={busy}
                        after={after}
                        onInspect={onInspect}
                        showProject={false}
                      />
                    ))}
                    {moreCount > 0 ? (
                      <div className="p-grp-more">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className="p-flink"
                          data-group-more={g.key}
                          onClick={() =>
                            setExpandedGroupLists((prev) => {
                              const copy = new Set(prev);
                              copy.add(g.key);
                              return copy;
                            })
                          }
                        >
                          Show {moreCount} more
                        </Button>
                      </div>
                    ) : null}
                  </CollapsibleContent>
                ) : null}
              </Collapsible>
            );
          })}
        </div>
      )}

      {deferred.length > 0 || triaging.length > 0 || doneActions.length > 0 ? (
        <div className="p-rail-foot">
          {deferred.length > 0 ? (
            <Button type="button" variant="ghost" size="xs" className="p-flink" onClick={() => onOpenExtra("deferred")}>
              {deferred.length} deferred
            </Button>
          ) : null}
          {triaging.length > 0 ? (
            <Button type="button" variant="ghost" size="xs" className="p-flink" onClick={() => onOpenExtra("triaging")}>
              {triaging.length} being triaged
            </Button>
          ) : null}
          {doneActions.length > 0 ? (
            <Button type="button" variant="ghost" size="xs" className="p-flink" onClick={() => onOpenExtra("done")}>
              {doneActions.length} actions done
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );

  const open = !collapsible || sectionOpen;
  return (
    <section
      className="p-rail-sec"
      data-rail-needs=""
      data-needs-collapsible={collapsible ? "" : undefined}
      data-section-open={collapsible ? (sectionOpen ? "true" : "false") : undefined}
    >
      {collapsible ? (
        <Button
          type="button"
          variant="ghost"
          className="p-rail-head-btn"
          data-needs-section-toggle=""
          aria-expanded={sectionOpen}
          onClick={() => setSectionOpen((v) => !v)}
        >
          <span className="p-rail-head-warn">
            <ChevronRight className="p-rail-sec-chev size-3.5 shrink-0" aria-hidden />
            <Hand className="size-3.5 shrink-0" aria-hidden />
            Needs a word
          </span>
          <Badge variant="outline" className="p-rail-cnt">
            {items.length}
          </Badge>
        </Button>
      ) : (
        <div className="p-rail-head">
          <span className="p-rail-head-warn">
            <Hand className="size-3.5 shrink-0" aria-hidden />
            Needs a word
          </span>
          <span className="p-rail-head-end">
            <Badge variant="outline" className="p-rail-cnt">
              {items.length}
            </Badge>
            {railExpand ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="p-rail-expand text-muted-foreground hover:text-foreground"
                data-rail-expand=""
                aria-label={railExpand.widened ? "Restore width" : "Widen"}
                aria-pressed={railExpand.widened}
                title={railExpand.widened ? "Restore width" : "Widen"}
                onClick={railExpand.onToggle}
              >
                {railExpand.widened ? <Minimize2 className="size-3.5" aria-hidden /> : <Maximize2 className="size-3.5" aria-hidden />}
              </Button>
            ) : null}
          </span>
        </div>
      )}
      {open ? <div className="p-rail-sec-body">{body}</div> : null}
    </section>
  );
}

export function AlsoInMotionSection({
  items,
  onScope,
}: {
  items: MotionItem[];
  onScope?: (key: string) => void;
}) {
  const nav = useBbNavigate();
  return (
    <section className="p-rail-sec" data-rail-motion="">
      <div className="p-rail-head">
        <span>Also in motion</span>
        <Activity className="size-3.5 shrink-0" aria-hidden />
      </div>
      <div className="p-rail-list">
        {items.length === 0 ? (
          <div className="py-2 text-xs text-muted-foreground">No scoping tasks, PR waits or active jobs.</div>
        ) : (
          items.map((m) => (
            <div
              key={m.id}
              className="p-motion-row"
              data-motion-item={m.id}
              data-project-item={m.kind === "scoping" ? m.slug : undefined}
            >
              <span
                className="p-motion-face"
                data-face=""
                style={
                  m.kind === "scoping"
                    ? ({ [ACCENT_VAR]: sectionColor(m.slug, null) } as CSSProperties)
                    : undefined
                }
                aria-hidden="true"
              >
                {m.kind === "scoping" ? (
                  m.slug.slice(0, 2).toUpperCase()
                ) : m.kind === "wait" ? (
                  <GitPullRequest className="size-3" />
                ) : (
                  <Clock className="size-3" />
                )}
              </span>
              <div className="p-motion-body">
                {m.kind === "scoping" ? (
                  <Button type="button" variant="ghost" className="p-motion-name" onClick={() => onScope?.(m.scopeKey)}>
                    {m.title}
                  </Button>
                ) : m.kind === "wait" ? (
                  <Button type="button" variant="ghost" className="p-motion-name" onClick={() => openInBb(nav, { url: m.prUrl })}>
                    {m.title}
                  </Button>
                ) : (
                  <div className="truncate text-xs font-semibold text-foreground">{m.title}</div>
                )}
                <div className="p-motion-sub" title={m.sub}>
                  {m.sub}
                </div>
              </div>
              <Badge variant="outline" className="p-pill" data-tone="quiet">
                {m.badge}
              </Badge>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

export function TodaySection({ items }: { items: TodayItem[] }) {
  return (
    <section className="p-rail-sec" data-rail-today="">
      <div className="p-rail-head">
        <span>Today</span>
      </div>
      <div className="p-today-list">
        {items.length === 0 ? (
          <div className="text-xs text-muted-foreground">No finished updates yet today.</div>
        ) : (
          items.map((row) => (
            <div key={row.id} className="p-today-row">
              <span className="p-today-t">{row.time}</span>
              <span className="p-today-tx">
                <b>{row.actor}</b> {row.text}
              </span>
            </div>
          ))
        )}
      </div>
    </section>
  );
}

export function SheetBackButton({ onBack, compact = false }: { onBack: () => void; compact?: boolean }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size={compact ? "icon-sm" : "sm"}
      className={compact ? "shrink-0 text-muted-foreground" : "-ml-1.5 shrink-0 px-2 text-muted-foreground"}
      aria-label="Back"
      data-sheet-back=""
      onClick={onBack}
    >
      <ArrowLeft className="size-3.5" aria-hidden />
      {compact ? null : <span>Back</span>}
    </Button>
  );
}

export function DockedSheet({
  sheet,
  projects,
  roster,
  itemsByAge,
  needs,
  deliverables,
  boardTasksByProject,
  now,
  cos,
  busy,
  after,
  avatar,
  onOpenProject,
  onTalk,
  onClose,
}: {
  sheet: NonNullable<DockSheet>;
  projects: Project[];
  roster?: Roster;
  itemsByAge: OwnerItem[];
  needs?: NeedsYou;
  deliverables?: Deliverables;
  boardTasksByProject?: ReadonlyMap<string, BoardTask[]>;
  now: number;
  cos: string;
  busy: boolean;
  after: () => void;
  avatar: (project: Project, lead: Roster[number] | undefined, dotTone: "ok" | "warn" | "bad") => ReactNode;
  onOpenProject: (slug: string) => void;
  onTalk: (slug: string) => void;
  onClose: () => void;
}) {
  const sheetRef = useRef<HTMLElement>(null);
  const touch = useCoarsePointer();
  const identityNames = useIdentity().projectNames;
  const nameByProject = useMemo(() => buildProjectNameMap(identityNames, projects), [identityNames, projects]);
  // An arm root must be an ancestor of its cards, never a portal: its pass measures only the cards under it.
  const arming = useArming(sheetRef);
  const sheetKey = sheet.kind === "talk" ? `talk:${sheet.slug}` : sheet.kind === "item" ? `item:${sheet.id}` : `extra:${sheet.tab}`;
  // focus forces a restyle of bb's whole page: at the next frame it comes with the one the frame does anyway, not as
  // another inside the click or key that opened the sheet
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const el = sheetRef.current;
      if (el && !el.contains(document.activeElement)) focusQuietly(el);
    });
    return () => cancelAnimationFrame(raf);
  }, [sheetKey]);

  const onSheetKey = (e: ReactKeyboardEvent<HTMLElement>) => {
    const targetEl = e.target instanceof HTMLElement ? e.target : null;
    const inSheet = !!targetEl && !!sheetRef.current?.contains(targetEl);
    const target: TargetLike = targetEl
      ? {
          tagName: targetEl.tagName,
          type: (targetEl as HTMLInputElement).type,
          isContentEditable: targetEl.isContentEditable,
          role: targetEl.getAttribute("role"),
          insideRole: targetEl.closest("[role=menu],[role=listbox]")?.getAttribute("role") ?? null,
        }
      : null;
    if (!shouldCloseSheetOnEscape(e, { inSheet, target })) return;
    e.preventDefault();
    e.stopPropagation();
    onClose();
  };

  if (sheet.kind === "talk") {
    const project = projects.find((p) => p.slug === sheet.slug);
    if (!project) return null;
    const lead = project.lead ? roster?.find((a) => a.threadId === project.lead!.threadId) : undefined;
    const items = itemsByAge.filter((i) => i.project === project.slug);
    const tasks = boardTasksByProject?.get(project.slug);
    const dotTone = projectMotionDot(project, items, tasks);
    const steps = projectStepsFreshness(project, now);
    const working = project.summary?.threads.working ?? 0;
    const canSend = !!project.lead && !["archived", "stopped"].includes(project.lead.status);
    const sub = [steps, working > 0 ? `${working} threads active` : ""].filter(Boolean).join(" · ");
    const composer = (
      <Composer
        project={project}
        now={now}
        cos={cos}
        busy={busy}
        unavailable={!canSend}
        refetchAll={after}
        onFocus={() => markSeen(project, after)}
        compact
        echo
      />
    );
    const projectLabel = projectDisplayName(project, nameByProject);
    return (
      <aside ref={sheetRef} tabIndex={-1} onKeyDown={onSheetKey} className="p-sheet orch-cc outline-none" role="dialog" data-arm-root="" aria-label={`Talk to lead: ${projectLabel}`} data-talk-sheet={project.slug}>
        <div className="p-sheet-head">
          <SheetBackButton onBack={onClose} />
          {avatar(project, lead, dotTone)}
          <div className="min-w-0 flex-1">
            <div className="p-sheet-title">
              {projectLabel} · lead:{project.slug}
            </div>
            <div className="p-sheet-sub">{sub}</div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={`Open ${projectLabel}`}
            title="Open project"
            onClick={() => onOpenProject(project.slug)}
          >
            <ExternalLink className="size-3.5" aria-hidden />
          </Button>
        </div>
        <div className="p-sheet-body">
          <ChatBody project={project} now={now} cos={cos} busy={busy} refetchAll={after} height="100%" />
          <SentEcho project={project} cos={cos} />
        </div>
        {touch ? <ComposerDock className="p-sheet-comp p-0">{composer}</ComposerDock> : <div className="p-sheet-comp">{composer}</div>}
      </aside>
    );
  }

  if (sheet.kind === "item") {
    const foundItem = itemsByAge.find((i) => i.id === sheet.id);
    const foundDeliverable =
      !foundItem && sheet.deliverable
        ? deliverables?.find((d) => d.id === sheet.id && d.state !== "withdrawn")
        : undefined;
    const item: OwnerItem | undefined =
      foundItem ??
      (foundDeliverable
        ? {
            kind: "review",
            proof: foundDeliverable,
            project: foundDeliverable.project,
            at: foundDeliverable.updatedAt,
            title: foundDeliverable.title,
            id: foundDeliverable.id,
          }
        : undefined);
    if (!item) return null;
    const act = cardActions(arming, after);
    return (
      <aside ref={sheetRef} tabIndex={-1} onKeyDown={onSheetKey} className="p-sheet orch-cc outline-none" role="dialog" data-arm-root="" aria-label={item.title} data-ask-sheet={item.id}>
        <div className="p-sheet-head">
          <SheetBackButton onBack={onClose} />
          <div className="min-w-0 flex-1">
            <div className="p-sheet-title">{projectDisplayName(normalizeGroupProject(item.project), nameByProject)}</div>
            <div className="p-sheet-sub">{railItemKindLabel(item)} · {ago(item.at, now)}</div>
          </div>
          {normalizeGroupProject(item.project) ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onTalk(normalizeGroupProject(item.project)!)}
            >
              <MessageSquare className="size-3.5" aria-hidden />
              Lead
            </Button>
          ) : null}
          {touch && item.kind === "card" && (needs?.presets?.length ?? 0) > 0 && !item.card.deferred ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0 text-muted-foreground"
                  data-defer=""
                  aria-label="Defer"
                  title="Defer"
                  disabled={busy}
                >
                  <Clock className="size-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label="Defer until">
                {needs!.presets.map((p) => (
                  <DropdownMenuItem key={p.id} disabled={busy} data-preset={p.id} onSelect={() => act.defer(item.card, p.id)}>
                    {p.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </div>
        {touch && item.kind !== "interaction" ? (
          item.kind === "review" ? (
            <OwnerProof key={`${item.id}@${item.proof.rev}`} proof={item.proof} arming={arming} refetchAll={after} dock onDone={onClose} />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col" data-card={item.kind === "card" ? item.card.id : item.action.id} data-rev={item.kind === "card" ? item.card.rev : item.action.rev}>
              <FlatBlocks.Provider value={true}>
                {item.kind === "card" ? (
                  <AskStep key={item.card.id} header={false} card={item.card} presets={needs?.presets ?? []} arming={arming} refetchAll={after} done={onClose} onBack={onClose} />
                ) : (
                  <OwnerActionRow key={`${item.action.id}@${item.action.rev}`} step row={item.action} now={now} check={arming.check} isArmed={arming.isArmed} refetch={after} moved={onClose} />
                )}
              </FlatBlocks.Provider>
            </div>
          )
        ) : (
          <div className="p-sheet-body">
            <div className="p-sheet-inspect">
              {item.kind === "card" ? (
                <CardView
                  key={item.card.id}
                  card={item.card}
                  list="cards"
                  presets={needs?.presets ?? []}
                  isArmed={arming.isArmed(item.id, item.card.rev)}
                  act={act}
                  mon={null}
                />
              ) : item.kind === "review" ? (
                <OwnerProof key={`${item.id}@${item.proof.rev}`} proof={item.proof} arming={arming} refetchAll={after} />
              ) : item.kind === "action" ? (
                <OwnerActionRow
                  key={`${item.action.id}@${item.action.rev}`}
                  detail
                  row={item.action}
                  now={now}
                  check={arming.check}
                  isArmed={arming.isArmed}
                  refetch={after}
                  moved={onClose}
                />
              ) : (
                <OwnerInteraction prompt={item.prompt} arming={arming} refetchAll={after} />
              )}
            </div>
          </div>
        )}
      </aside>
    );
  }

  return (
    <ExtraSheetPanel
      tab={sheet.tab}
      needs={needs}
      now={now}
      cos={cos}
      busy={busy}
      after={after}
      onClose={onClose}
      sheetRef={sheetRef}
      onKeyDown={onSheetKey}
    />
  );
}

export function ExtraSheetPanel({
  tab,
  needs,
  now,
  cos,
  busy,
  after,
  onClose,
  inline = false,
  sheetRef,
  onKeyDown,
}: {
  tab: "deferred" | "triaging" | "done";
  needs?: NeedsYou;
  now: number;
  cos: string;
  busy: boolean;
  after: () => void;
  onClose: () => void;
  inline?: boolean;
  sheetRef?: RefObject<HTMLElement | null>;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLElement>) => void;
}) {
  const localRef = useRef<HTMLElement>(null);
  const rootRef = sheetRef ?? localRef;
  const arming = useArming(rootRef);
  const act = cardActions(arming, after);
  const extraNames = useIdentity().projectNames;
  const deferred: Card[] = needs?.deferred ?? [];
  const triaging = needs?.triaging ?? [];
  const doneActions = (needs?.actions ?? []).filter((a) => a.state === "done");
  const title = tab === "deferred" ? "Deferred" : tab === "triaging" ? `Being triaged by ${cos}` : "Actions done";

  return (
    <aside
      ref={rootRef}
      tabIndex={inline ? undefined : -1}
      onKeyDown={onKeyDown}
      className={inline ? "p-two-extra orch-cc outline-none" : "p-sheet orch-cc outline-none"}
      role={inline ? undefined : "dialog"}
      data-arm-root=""
      aria-label={title}
      data-extra-sheet={tab}
    >
      <div className="p-sheet-head">
        <SheetBackButton onBack={onClose} />
        <div className="min-w-0 flex-1">
          <div className="p-sheet-title">{title}</div>
        </div>
      </div>
      <div className="p-sheet-body">
        <div className="p-sheet-inspect">
          {tab === "deferred"
            ? deferred.map((card) =>
                matchesAction(gate.lock?.action, card.id, card.rev) ? (
                  <div key={card.id} className="border-b pb-3 last:border-b-0">
                    <Sent />
                  </div>
                ) : (
                  <div key={card.id} data-card={card.id} data-rev={card.rev} className="flex flex-col gap-1 border-b pb-3 last:border-b-0">
                    <div className="text-xs font-semibold text-foreground">{projectDisplayName(card.project, extraNames)}</div>
                    <div className="text-sm text-foreground">{card.title}</div>
                    <div className="text-xs text-muted-foreground">
                      {card.deferredUntil ? `Until ${when(card.deferredUntil)}` : "Until you bring it back"}
                    </div>
                    <ActionError id={card.id} rev={card.rev} />
                    <Button type="button" variant="outline" size="xs" className="mt-1 self-start" disabled={busy} onClick={() => arming.check(card.id, card.rev) && act.bringBack(card)}>
                      Bring back
                    </Button>
                  </div>
                ),
              )
            : tab === "triaging"
              ? triaging.map((card) => (
                  <div key={card.id} data-triaging={card.id} className="flex flex-col gap-1 border-b pb-3 last:border-b-0">
                    <div className="text-xs font-semibold text-foreground">{projectDisplayName(card.project, extraNames)}</div>
                    <div className="text-sm text-foreground">{card.title}</div>
                    <div className="text-xs text-muted-foreground">
                      {card.origin}
                      {card.dueAt ? ` · Due ${when(card.dueAt)}` : ""}
                    </div>
                  </div>
                ))
              : (
                <SecretsHintScope>
                  <ul className="m-0 list-none p-0">
                    {doneActions.map((row) => (
                      <OwnerActionRow key={row.id} row={row} now={now} check={arming.check} isArmed={arming.isArmed} refetch={after} moved={() => {}} />
                    ))}
                  </ul>
                </SecretsHintScope>
              )}
        </div>
      </div>
    </aside>
  );
}
