import { useMemo, useRef, useState, type ReactNode } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { ChevronDown, ChevronRight, GitBranch, Layers, RotateCcw } from "lucide-react";
import {
  formatStageSummary,
  groupWorkstreams,
  summarizeStages,
  type ConditionTone,
  type Workstream,
  type WorkstreamGroup,
  type WorkstreamStage,
} from "../core/workstreams.ts";
import { FoldSection } from "./fold-section.tsx";
import type { ScopeChild } from "./kit.ts";
import { motionCss, pickLiveWorkstreamIds, useStageSwapMotion, useWorkstreamRowsMotion } from "./motion.ts";
import { openInBb } from "./open-proof.ts";
import { KIND_TONES, css } from "./palette.ts";
import { useProjectFold } from "./pr-groups.ts";
import { StatusBadge, statusBadgeCss, statusForCondition, statusForStage } from "./status-badge.tsx";
import { styleHref } from "./style-href.ts";
import { Button } from "./ui/button.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible.tsx";
import { cn } from "./ui/utils.ts";

export const workstreamCss = `
[data-ws-list] {
  container-type: inline-size;
  container-name: wslist;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  --ws-done: ${css(KIND_TONES.done)};
}
[data-ws-list] .ws-stg,
[data-ws-list] .ws-stg[data-status-badge] {
  width: 92px;
  justify-content: flex-start;
  padding-inline: 7px;
  color: var(--sb-c);
  background: color-mix(in srgb, var(--sb-c) 15%, transparent);
  border-color: color-mix(in srgb, var(--sb-c) 40%, transparent);
  white-space: nowrap;
  flex: none;
}
[data-ws-list] .ws-row {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr) minmax(44px, auto) auto;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 28px;
  height: auto;
  padding: 2px 4px;
  border-radius: 6px;
  font-size: 12.5px;
  line-height: 18px;
  font-weight: 400;
  text-align: start;
  justify-content: stretch;
  white-space: normal;
}
[data-ws-list] .ws-row[data-who="true"] {
  grid-template-columns: 92px minmax(0, 1fr) auto minmax(44px, auto) auto;
}
[data-ws-list] .ws-row > .ws-title {
  grid-column: 2;
  grid-row: 1;
}
[data-ws-list] .ws-row .ws-stg {
  grid-column: 1;
  grid-row: 1;
}
[data-ws-list] .ws-row .ws-pr {
  grid-column: 3;
  grid-row: 1;
}
[data-ws-list] .ws-row .ws-cond {
  grid-column: 4;
  grid-row: 1;
}
[data-ws-list] .ws-row[data-who="true"] .ws-by {
  grid-column: 3;
  grid-row: 1;
}
[data-ws-list] .ws-row[data-who="true"] .ws-pr {
  grid-column: 4;
  grid-row: 1;
}
[data-ws-list] .ws-row[data-who="true"] .ws-cond {
  grid-column: 5;
  grid-row: 1;
}
[data-ws-list] .ws-row-static {
  cursor: default;
}
[data-ws-list] .ws-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--foreground);
}
[data-ws-list] .ws-by {
  font-size: 11px;
  color: var(--muted-foreground);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
[data-ws-list] .ws-pr {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  color: var(--muted-foreground);
  white-space: nowrap;
  text-align: end;
}
[data-ws-list] .ws-cond {
  justify-self: end;
}
[data-ws-list] .ws-cond-pair {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--muted-foreground);
  max-width: 100%;
  flex-wrap: wrap;
  justify-content: flex-end;
}
[data-ws-list] .ws-more {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-start;
  gap: 2px 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 26px;
  height: auto;
  padding: 2px 2px;
  border-radius: 6px;
  font-size: 12px;
  line-height: 18px;
  font-weight: 400;
  color: var(--muted-foreground);
  text-align: start;
  white-space: normal;
}
[data-ws-list] .ws-more-n {
  font-weight: 600;
  color: var(--foreground);
  white-space: nowrap;
}
[data-ws-list] .ws-more-sum {
  min-width: 0;
  overflow-wrap: anywhere;
}
[data-ws-list][data-ws-grouped="true"] {
  gap: 6px;
}
[data-ws-list] .ws-grp-box {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
[data-ws-list] .ws-grp {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 28px;
  height: auto;
  padding: 4px 6px;
  border-radius: 6px;
  border: 0;
  background: transparent;
  font-size: 12px;
  line-height: 18px;
  font-weight: 600;
  color: var(--foreground);
  text-align: start;
  white-space: normal;
}
[data-ws-list] .ws-grp:hover {
  background: color-mix(in srgb, var(--foreground) 5%, transparent);
  color: var(--foreground);
}
[data-ws-list] .ws-grp-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  flex: 1 1 160px;
}
[data-ws-list] .ws-grp-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  flex: none;
  color: var(--muted-foreground);
  background: color-mix(in srgb, var(--foreground) 8%, transparent);
}
[data-ws-list] .ws-grp-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
[data-ws-list] .ws-grp-right {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-left: auto;
  max-width: 100%;
}
[data-ws-list] .ws-grp-stages {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
[data-ws-list] .ws-grp-st {
  --sb-c: var(--sb-idle);
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  line-height: 16px;
  font-weight: 600;
  color: var(--sb-c);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
[data-ws-list] .ws-grp-st[data-stage-dot="scoping"] { --sb-c: var(--sb-scoping); }
[data-ws-list] .ws-grp-st[data-stage-dot="planning"] { --sb-c: var(--sb-planning); }
[data-ws-list] .ws-grp-st[data-stage-dot="building"] { --sb-c: var(--sb-building); }
[data-ws-list] .ws-grp-st[data-stage-dot="in review"] { --sb-c: var(--sb-in-review); }
[data-ws-list] .ws-grp-st[data-stage-dot="shipping"] { --sb-c: var(--sb-shipping); }
[data-ws-list] .ws-grp-dot {
  width: 7px;
  height: 7px;
  border-radius: 9999px;
  background: var(--sb-c);
  flex: none;
}
[data-ws-list] .ws-grp-meta {
  font-size: 11px;
  font-weight: 500;
  color: var(--muted-foreground);
  white-space: nowrap;
  flex: none;
  font-variant-numeric: tabular-nums;
}
[data-ws-list] .ws-grp-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  margin-left: 11px;
  padding-left: 10px;
  padding-top: 4px;
  padding-bottom: 2px;
  border-left: 2px solid var(--border);
}
[data-ws-list] .ws-grp-body[hidden],
[data-ws-list] .ws-grp-body[data-state="closed"] {
  display: none;
}
[data-ws-list] .ws-grp-body[data-ws-graph="true"] {
  margin-left: 0;
  padding-left: 0;
  padding-top: 2px;
  padding-bottom: 2px;
  gap: 0;
  border-left: 0;
  --ws-rail: color-mix(in srgb, var(--muted-foreground) 42%, transparent);
}
[data-ws-list] .ws-graph-item {
  position: relative;
  display: flex;
  align-items: stretch;
  min-width: 0;
  --ws-node: var(--sb-idle);
}
[data-ws-list] .ws-graph-item[data-ws-graph-item="scoping"] { --ws-node: var(--sb-scoping); }
[data-ws-list] .ws-graph-item[data-ws-graph-item="planning"] { --ws-node: var(--sb-planning); }
[data-ws-list] .ws-graph-item[data-ws-graph-item="building"] { --ws-node: var(--sb-building); }
[data-ws-list] .ws-graph-item[data-ws-graph-item="in review"] { --ws-node: var(--sb-in-review); }
[data-ws-list] .ws-graph-item[data-ws-graph-item="shipping"] { --ws-node: var(--sb-shipping); }
[data-ws-list] .ws-graph-rail {
  position: relative;
  flex: none;
  width: 24px;
}
[data-ws-list] .ws-graph-svg {
  display: block;
  width: 24px;
  height: 28px;
  position: relative;
  z-index: 1;
}
[data-ws-list] .ws-graph-line {
  fill: none;
  stroke: var(--ws-rail);
  stroke-width: 1.5;
  stroke-linecap: round;
}
[data-ws-list] .ws-graph-dot {
  fill: var(--ws-node);
  stroke: var(--background);
  stroke-width: 1.5;
}
[data-ws-list] .ws-graph-tail {
  position: absolute;
  left: 11.25px;
  top: 14px;
  bottom: 0;
  width: 1.5px;
  background: var(--ws-rail);
}
[data-ws-list] .ws-graph-item > .ws-row {
  flex: 1 1 0;
  width: auto;
  min-width: 0;
}
[data-ws-list] .ws-meta-inline {
  display: contents;
}
@container wslist (max-width: 600px) {
  [data-ws-list]:not([data-ws-grouped="true"]) .ws-row {
    grid-template-columns: 92px minmax(0, 1fr) auto;
  }
  [data-ws-list]:not([data-ws-grouped="true"]) .ws-pr {
    display: none;
  }
  [data-ws-list]:not([data-ws-grouped="true"]) .ws-cond {
    grid-column: 3;
  }
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] {
    grid-template-columns: 92px minmax(0, 1fr) minmax(40px, auto) auto;
  }
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] .ws-by {
    display: none;
  }
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] .ws-pr {
    grid-column: 3;
  }
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] .ws-cond {
    grid-column: 4;
  }
}
@container wslist (max-width: 400px) {
  [data-ws-list] .ws-row,
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    padding: 5px 2px;
  }
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] .ws-by {
    display: inline;
  }
  [data-ws-list] .ws-title {
    white-space: normal;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  [data-ws-list] .ws-meta-inline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    min-width: 0;
  }
  [data-ws-list] .ws-pr:empty {
    display: none;
  }
  [data-ws-list] .ws-stg {
    width: auto;
    min-width: 0;
  }
  [data-ws-list] .ws-cond {
    justify-self: start;
  }
  [data-ws-list] .ws-grp {
    padding: 6px 4px;
  }
  [data-ws-list] .ws-grp-body {
    margin-left: 8px;
    padding-left: 8px;
  }
  [data-ws-list] .ws-grp-body[data-ws-graph="true"] {
    margin-left: 0;
    padding-left: 0;
  }
  [data-ws-list] .ws-cond-pair {
    justify-content: flex-start;
  }
}
@media (pointer: coarse) {
  [data-ws-list] .ws-grp,
  [data-ws-list] .ws-row,
  [data-ws-list] .ws-more {
    min-height: 44px;
  }
}
`;

export function StageChip({
  stage,
  backTo = false,
  phone = false,
  className,
}: {
  stage: WorkstreamStage;
  backTo?: boolean;
  phone?: boolean;
  className?: string;
}) {
  const lblRef = useRef<HTMLSpanElement>(null);
  useStageSwapMotion(lblRef, stage, backTo, phone);
  return (
    <StatusBadge
      status={statusForStage(stage)}
      icon={backTo ? <RotateCcw className="size-3 shrink-0" aria-label="back to" /> : undefined}
      labelRef={lblRef}
      labelClassName="ws-stg-lbl"
      className={cn("ws-stg", className)}
      data-stage-chip={stage}
      data-back-to={backTo ? "true" : undefined}
    >
      {stage}
    </StatusBadge>
  );
}

function useOpenWorkstream(
  onInspectItem?: (itemId: string, el?: HTMLElement) => void,
  onScope?: (key: string) => void,
  scopes?: readonly ScopeChild[],
) {
  const nav = useBbNavigate();
  return (w: Workstream, el?: HTMLElement): boolean => {
    if (w.itemId && onInspectItem) {
      onInspectItem(w.itemId, el);
      return true;
    }
    if (w.threadId) {
      nav.toThread(w.threadId);
      return true;
    }
    if (w.pr?.url) {
      openInBb(nav, { url: w.pr.url });
      return true;
    }
    if (w.scopeTaskId && onScope) {
      const match = scopes?.find((s) => s.entry.task?.id === w.scopeTaskId);
      if (match) {
        onScope(match.entry.key);
        return true;
      }
    }
    return false;
  };
}

function isActionable(w: Workstream, hasInspect: boolean, hasScope: boolean): boolean {
  return Boolean((w.itemId && hasInspect) || w.threadId || w.pr?.url || (w.scopeTaskId && hasScope));
}

function ConditionText({ text, tone, finishing = false }: { text: string; tone: ConditionTone; finishing?: boolean }) {
  if (finishing) {
    return (
      <StatusBadge
        status="shipped"
        className="ws-cond"
        data-tone="ok"
        icon={<span className="ws-mark" aria-hidden="true">✓</span>}
      >
        shipped
      </StatusBadge>
    );
  }
  if (tone === "ok" && text.includes(" · ")) {
    const idx = text.indexOf(" · ");
    const first = text.slice(0, idx);
    const rest = text.slice(idx + 3);
    return (
      <span className="ws-cond ws-cond-pair" data-tone="muted">
        <StatusBadge status="running" className="ws-cond-ok">
          {first}
        </StatusBadge>
        <StatusBadge status={statusForCondition(rest, "muted")}>
          {rest}
        </StatusBadge>
      </span>
    );
  }
  return (
    <StatusBadge status={statusForCondition(text, tone)} className="ws-cond" data-tone={tone}>
      {text}
    </StatusBadge>
  );
}

function WorkstreamLine({
  w,
  showActor,
  onOpen,
  actionable,
  live = false,
  leaving = null,
  phone = false,
}: {
  w: Workstream;
  showActor: boolean;
  onOpen: (w: Workstream, el: HTMLElement) => void;
  actionable: boolean;
  live?: boolean;
  leaving?: "finish" | "exit" | null;
  phone?: boolean;
}) {
  const finishing = leaving === "finish";
  const prText = w.pr ? (w.pr.number ? `#${w.pr.number}${w.pr.draft ? " draft" : ""}` : w.pr.draft ? "draft" : "PR") : "";
  const content = (
    <>
      <span className="ws-title" title={w.title}>
        {w.title}
      </span>
      <span className="ws-meta-inline">
        <StageChip stage={w.stage} backTo={w.backTo} phone={phone} />
        {showActor ? <span className="ws-by">{w.actor}</span> : null}
        <span className="ws-pr" aria-hidden={!prText || undefined}>
          {prText}
        </span>
        <ConditionText text={w.condition} tone={w.conditionTone} finishing={finishing} />
      </span>
    </>
  );

  if (actionable && !leaving) {
    return (
      <Button
        type="button"
        variant="ghost"
        className="ws-row"
        data-workstream={w.id}
        data-stage={w.stage}
        data-back-to={w.backTo ? "true" : undefined}
        data-who={showActor ? "true" : undefined}
        data-live={live ? "" : undefined}
        onClick={(e) => {
          e.stopPropagation();
          onOpen(w, e.currentTarget);
        }}
      >
        {content}
      </Button>
    );
  }
  return (
    <div
      className="ws-row ws-row-static"
      data-workstream={w.id}
      data-stage={w.stage}
      data-back-to={w.backTo ? "true" : undefined}
      data-who={showActor ? "true" : undefined}
      data-live={live && !leaving ? "" : undefined}
      data-finishing={finishing ? "" : undefined}
    >
      {content}
    </div>
  );
}

export function WorkstreamRowList({
  slug,
  workstreams,
  limit = 3,
  liveIds,
  phone = false,
  onInspectItem,
  onScope,
  scopes,
}: {
  slug: string;
  workstreams: readonly Workstream[];
  limit?: number;
  liveIds?: ReadonlySet<string>;
  phone?: boolean;
  onInspectItem?: (itemId: string) => void;
  onScope?: (key: string) => void;
  scopes?: readonly ScopeChild[];
}) {
  const [showAll, setShowAll] = useState(false);
  const prevShowAllRef = useRef(showAll);
  const suppressHold = prevShowAllRef.current && !showAll;
  prevShowAllRef.current = showAll;
  const listRef = useRef<HTMLDivElement>(null);
  const open = useOpenWorkstream(onInspectItem, onScope, scopes);

  const hasMore = workstreams.length > limit;
  const visible = showAll || !hasMore ? workstreams : workstreams.slice(0, limit);
  const hidden = hasMore ? workstreams.slice(limit) : [];
  const summary = formatStageSummary(hidden);
  const allIds = useMemo(() => new Set(workstreams.map((w) => w.id)), [workstreams]);
  const rendered = useWorkstreamRowsMotion(listRef, visible, allIds, { phone, suppressHold });
  const liveSet = liveIds ?? pickLiveWorkstreamIds([visible], phone);
  const styleText = motionCss + statusBadgeCss + workstreamCss;

  if (rendered.length === 0) return null;

  return (
    <div ref={listRef} data-ws-list={slug}>
      <style href={styleHref("orch-workstream-lines", styleText)} precedence="default">
        {styleText}
      </style>
      {rendered.map(({ w, leaving }) => (
        <WorkstreamLine
          key={w.id}
          w={w}
          showActor={false}
          live={liveSet.has(w.id)}
          leaving={leaving}
          phone={phone}
          onOpen={(ws, el) => open(ws, el)}
          actionable={isActionable(w, !!onInspectItem, !!onScope && !!scopes?.length)}
        />
      ))}
      {hasMore ? (
        <Button
          type="button"
          variant="ghost"
          className="ws-more"
          aria-expanded={showAll}
          data-workstreams-more={slug}
          onClick={(e) => {
            e.stopPropagation();
            setShowAll((v) => !v);
          }}
        >
          {showAll ? (
            <span className="ws-more-n">Show fewer</span>
          ) : (
            <>
              <span className="ws-more-n">+{hidden.length} more</span>
              {summary ? <span className="ws-more-sum">{summary}</span> : null}
            </>
          )}
        </Button>
      ) : null}
    </div>
  );
}

export interface NestedGroupProps {
  slug: string;
  foldId: string;
  defaultOpen?: boolean;
  title: ReactNode;
  icon?: ReactNode;
  leading?: ReactNode;
  afterTitle?: ReactNode;
  stageCounts?: readonly { stage: WorkstreamStage; count: number }[];
  meta?: ReactNode;
  graph?: boolean;
  boxAttrs?: Record<`data-${string}`, string | undefined>;
  toggleAttrs?: Record<`data-${string}`, string | undefined>;
  children: ReactNode | (() => ReactNode);
}

export function NestedGroup({
  slug,
  foldId,
  defaultOpen = true,
  title,
  icon,
  leading,
  afterTitle,
  stageCounts = [],
  meta,
  graph = false,
  boxAttrs,
  toggleAttrs,
  children,
}: NestedGroupProps) {
  const [open, setOpen] = useProjectFold(slug, foldId, defaultOpen);

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <div className="ws-grp-box" {...boxAttrs} data-ws-group-open={open ? "true" : "false"}>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" className="ws-grp" {...toggleAttrs}>
            <span className="ws-grp-left">
              {open ? (
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              )}
              {icon ? (
                <span className="ws-grp-icon" aria-hidden="true">
                  {icon}
                </span>
              ) : null}
              {leading}
              <span className="ws-grp-name">{title}</span>
              {afterTitle}
            </span>
            <span className="ws-grp-right">
              {stageCounts.length > 0 ? (
                <span className="ws-grp-stages" data-ws-group-stages="">
                  {stageCounts.map(({ stage, count }) => (
                    <span
                      key={stage}
                      className="ws-grp-st"
                      data-stage-dot={stage}
                      title={`${count} ${stage}`}
                      aria-label={`${count} ${stage}`}
                    >
                      <span className="ws-grp-dot" aria-hidden="true" />
                      <span>{count}</span>
                    </span>
                  ))}
                </span>
              ) : null}
              {meta ? (
                <span className="ws-grp-meta" data-ws-group-meta="">
                  {meta}
                </span>
              ) : null}
            </span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="ws-grp-body" data-ws-graph={graph ? "true" : undefined}>
          {open ? (typeof children === "function" ? children() : children) : null}
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

function WorkstreamGroupCard({
  slug,
  group,
  liveSet,
  phone,
  onOpen,
  hasInspect,
  hasScope,
}: {
  slug: string;
  group: WorkstreamGroup;
  liveSet: ReadonlySet<string>;
  phone: boolean;
  onOpen: (w: Workstream, el: HTMLElement) => void;
  hasInspect: boolean;
  hasScope: boolean;
}) {
  const stageCounts = useMemo(() => summarizeStages(group.items), [group.items]);

  return (
    <NestedGroup
      slug={slug}
      foldId={`ws:${group.key}`}
      title={group.title}
      icon={<GitBranch className="size-3" aria-hidden />}
      stageCounts={stageCounts}
      meta={group.meta}
      graph
      boxAttrs={{ "data-ws-group": group.title, "data-ws-group-key": group.key }}
      toggleAttrs={{ "data-ws-group-toggle": group.key }}
    >
      {() =>
        group.items.map((w, idx) => {
          const isLast = idx === group.items.length - 1;
          return (
            <div
              key={w.id}
              className="ws-graph-item"
              data-ws-graph-item={w.stage}
              data-ws-graph-last={isLast ? "true" : undefined}
            >
              <span className="ws-graph-rail" aria-hidden="true">
                {!isLast ? <span className="ws-graph-tail" /> : null}
                <svg className="ws-graph-svg" width="24" height="28" viewBox="0 0 24 28" aria-hidden="true">
                  <path d="M 12 0 L 12 14" className="ws-graph-line" />
                  <path d="M 12 5 C 12 11.5 15 14 23 14" className="ws-graph-line" />
                  <circle cx="12" cy="14" r="3.2" className="ws-graph-dot" />
                </svg>
              </span>
              <WorkstreamLine
                w={w}
                showActor
                live={liveSet.has(w.id)}
                phone={phone}
                onOpen={onOpen}
                actionable={isActionable(w, hasInspect, hasScope)}
              />
            </div>
          );
        })
      }
    </NestedGroup>
  );
}

export function WorkstreamGroupedList({
  slug,
  workstreams,
  liveIds,
  phone = false,
  onInspectItem,
  onScope,
  scopes,
}: {
  slug: string;
  workstreams: readonly Workstream[];
  liveIds?: ReadonlySet<string>;
  phone?: boolean;
  onInspectItem?: (itemId: string) => void;
  onScope?: (key: string) => void;
  scopes?: readonly ScopeChild[];
}) {
  const open = useOpenWorkstream(onInspectItem, onScope, scopes);
  if (workstreams.length === 0) return null;
  const groups = groupWorkstreams(workstreams);
  const summary = formatStageSummary(workstreams);
  const liveSet = liveIds ?? pickLiveWorkstreamIds([workstreams], phone);
  const styleText = motionCss + statusBadgeCss + workstreamCss;
  const hasInspect = !!onInspectItem;
  const hasScope = !!onScope && !!scopes?.length;

  return (
    <FoldSection
      projectSlug={slug}
      sectionId="workstreams"
      title="Workstreams"
      icon={<Layers className="size-3" aria-hidden />}
      iconStatus="building"
      count={workstreams.length}
      subtitle={`${workstreams.length} live${summary ? ` · ${summary}` : ""}`}
      defaultOpen
      phone={phone}
      bar
      data-expand-section="workstreams"
    >
      {() => (
        <div data-ws-list={slug} data-ws-grouped="true">
          <style href={styleHref("orch-workstream-lines", styleText)} precedence="default">
            {styleText}
          </style>
          {groups.map((g) => (
            <WorkstreamGroupCard
              key={g.key}
              slug={slug}
              group={g}
              liveSet={liveSet}
              phone={phone}
              onOpen={(ws, el) => open(ws, el)}
              hasInspect={hasInspect}
              hasScope={hasScope}
            />
          ))}
        </div>
      )}
    </FoldSection>
  );
}
