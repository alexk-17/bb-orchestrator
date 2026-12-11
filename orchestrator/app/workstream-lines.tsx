import { useMemo, useRef, useState, type ReactNode } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { ChevronRight, GitBranch, Layers, RotateCcw } from "lucide-react";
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
import {
  motionCss,
  pickAmberWorkstreamIds,
  pickFlowWorkstreamIds,
  pickLiveHairlineKeys,
  pickLiveProgressKeys,
  pickLiveWorkstreamIds,
  pulseForState,
  stageProgressRatio,
  useFoldPresence,
  useSettleIds,
  useStageSwapMotion,
  useWorkstreamRowsMotion,
} from "./motion.ts";
import { openInBb } from "./open-proof.ts";
import { KIND_TONES, css } from "./palette.ts";
import { useProjectFold } from "./pr-groups.ts";
import { StatusBadge, statusBadgeCss, statusForCondition, statusForStage } from "./status-badge.tsx";
import { styleHref } from "./style-href.ts";
import { Button } from "./ui/button.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible.tsx";
import { cn } from "./ui/utils.ts";
import { WorkstreamRailRow, workstreamRailCss } from "./workstream-rail.tsx";

export function workstreamPrMeta(title: string, pr: Workstream["pr"]): string {
  if (!pr) return "";
  if (pr.number) {
    const dup = new RegExp(`#${pr.number}(?!\\d)`).test(title);
    if (dup) return pr.draft ? "draft" : "";
    return `#${pr.number}${pr.draft ? " draft" : ""}`;
  }
  return pr.draft ? "draft" : "PR";
}

export const workstreamCss = workstreamRailCss + `
[data-ws-list] {
  container-type: inline-size;
  container-name: wslist;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  --ws-done: ${css(KIND_TONES.done)};
  --ws-badge-col: 138px;
}
[data-ws-list] .ws-stg,
[data-ws-list] .ws-stg[data-status-badge] {
  width: 84px;
  justify-content: center;
  padding-inline: 6px;
  color: var(--sb-c);
  background: color-mix(in srgb, var(--sb-c) 15%, transparent);
  border-color: color-mix(in srgb, var(--sb-c) 40%, transparent);
  white-space: nowrap;
  flex: none;
}
[data-ws-list] .ws-stg-bar {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  overflow: hidden;
  pointer-events: none;
  z-index: 0;
}
[data-ws-list] .ws-stg-fill {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: color-mix(in srgb, var(--sb-c) 18%, transparent);
  transform-origin: left center;
}
[data-ws-list] .ws-stg > :not(.ws-stg-bar) {
  position: relative;
  z-index: 1;
}
[data-ws-list] .ws-row {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 28px;
  height: auto;
  padding: 2px 6px 2px 4px;
  border-radius: 6px;
  font-size: 12.5px;
  line-height: 18px;
  font-weight: 400;
  text-align: start;
  justify-content: flex-start;
  white-space: normal;
}
[data-ws-list] .ws-row .ws-stg {
  order: 1;
}
[data-ws-list] .ws-row > .ws-title {
  order: 2;
  flex: 1 1 0;
}
[data-ws-list] .ws-row .ws-meta {
  order: 3;
}
[data-ws-list] .ws-row .ws-cond-col {
  order: 4;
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
[data-ws-list] .ws-row-end {
  display: contents;
}
[data-ws-list] .ws-meta {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 132px;
  overflow: hidden;
  text-align: end;
}
[data-ws-list] .ws-meta[data-empty="true"] {
  display: none;
}
[data-ws-list] .ws-by {
  font-size: 11px;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
  text-align: end;
}
[data-ws-list] .ws-pr {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  color: var(--muted-foreground);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: end;
}
[data-ws-list] .ws-pr:empty {
  display: none;
}
[data-ws-list] .ws-cond-col {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex: none;
  min-width: 0;
  width: var(--ws-badge-col);
}
[data-ws-list] .ws-cond {
  max-width: 100%;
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
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin-left: auto;
  max-width: 100%;
  text-align: end;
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
[data-ws-list] .ws-meta-inline {
  display: contents;
}
@container wslist (max-width: 600px) {
  [data-ws-list] .ws-row {
    --ws-badge-col: 108px;
    gap: 5px;
  }
  [data-ws-list]:not([data-ws-grouped="true"]) .ws-meta {
    display: none;
  }
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] .ws-by {
    display: none;
  }
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] .ws-meta:not([data-has-pr="true"]) {
    display: none;
  }
}
@container wslist (max-width: 400px) {
  [data-ws-list] .ws-row,
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    padding: 5px 6px 5px 4px;
  }
  [data-ws-list] .ws-row > .ws-title {
    order: 0;
    flex: none;
  }
  [data-ws-list] .ws-row .ws-stg,
  [data-ws-list] .ws-row .ws-meta,
  [data-ws-list] .ws-row .ws-cond-col {
    order: 0;
  }
  [data-ws-list] .ws-meta:not([data-empty="true"]) {
    display: inline-flex;
    max-width: 100%;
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
    width: 100%;
  }
  [data-ws-list] .ws-row-end {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 3px 6px;
    margin-left: auto;
    min-width: 0;
    max-width: 100%;
  }
  [data-ws-list] .ws-stg {
    width: auto;
    min-width: 0;
  }
  [data-ws-list] .ws-cond-col {
    width: auto;
    flex: none;
    max-width: 100%;
  }
  [data-ws-list] .ws-grp {
    padding: 6px 6px 6px 4px;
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
    justify-content: flex-end;
  }
}
@container wslist (max-width: 320px) {
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] .ws-by {
    display: none;
  }
  [data-ws-list][data-ws-grouped="true"] .ws-row[data-who="true"] .ws-meta:not([data-has-pr="true"]) {
    display: none;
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
  live = false,
  phone = false,
  className,
}: {
  stage: WorkstreamStage;
  backTo?: boolean;
  live?: boolean;
  phone?: boolean;
  className?: string;
}) {
  const lblRef = useRef<HTMLSpanElement>(null);
  useStageSwapMotion(lblRef, stage, backTo, phone);
  return (
    <StatusBadge
      status={statusForStage(stage)}
      icon={backTo ? <RotateCcw className="size-3 shrink-0" aria-label="back to" /> : undefined}
      bar={
        <span
          className="ws-stg-bar"
          data-progress-bar=""
          data-bar-live={live ? "" : undefined}
          aria-hidden="true"
        >
          <span
            className="ws-stg-fill"
            data-progress-fill=""
            style={{ transform: `scale(${stageProgressRatio(stage)}, 1)` }}
          />
        </span>
      }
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
    return false;
  };
}

function isActionable(w: Workstream, hasInspect: boolean): boolean {
  return Boolean((w.itemId && hasInspect) || w.threadId || w.pr?.url);
}

function ConditionText({
  text,
  tone,
  finishing = false,
  settling = false,
  pulseLive = false,
  pulseAmber = false,
  ciLive = false,
}: {
  text: string;
  tone: ConditionTone;
  finishing?: boolean;
  settling?: boolean;
  pulseLive?: boolean;
  pulseAmber?: boolean;
  ciLive?: boolean;
}) {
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
    const restStatus = statusForCondition(rest, "muted");
    return (
      <span className="ws-cond ws-cond-pair" data-tone="muted">
        <StatusBadge status="running" className="ws-cond-ok" data-pulse={pulseLive ? "live" : undefined}>
          {first}
        </StatusBadge>
        <StatusBadge
          status={restStatus}
          data-pulse={pulseAmber && pulseForState(restStatus) === "amber" ? "amber" : undefined}
          data-settle={settling ? "badge" : undefined}
        >
          {rest}
        </StatusBadge>
      </span>
    );
  }
  const status = statusForCondition(text, tone);
  const pulse =
    pulseLive && pulseForState(status) === "live"
      ? "live"
      : pulseAmber && pulseForState(status) === "amber"
        ? "amber"
        : undefined;
  return (
    <StatusBadge
      status={status}
      className="ws-cond"
      labelClassName="min-w-0 truncate"
      title={text}
      data-tone={tone}
      data-pulse={pulse}
      data-bar-live={!pulse && ciLive ? "" : undefined}
      data-settle={settling ? "badge" : undefined}
    >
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
  pulseLive = false,
  pulseAmber = false,
  barLive = live,
  ciLive = false,
  settling = false,
  leaving = null,
  phone = false,
}: {
  w: Workstream;
  showActor: boolean;
  onOpen: (w: Workstream, el: HTMLElement) => void;
  actionable: boolean;
  live?: boolean;
  pulseLive?: boolean;
  pulseAmber?: boolean;
  barLive?: boolean;
  ciLive?: boolean;
  settling?: boolean;
  leaving?: "finish" | "exit" | null;
  phone?: boolean;
}) {
  const finishing = leaving === "finish";
  const rowSettling = settling && !leaving;
  const prText = workstreamPrMeta(w.title, w.pr);
  const hasMeta = Boolean((showActor && w.actor) || prText);
  const content = (
    <>
      <span className="ws-title" title={w.title}>
        {w.title}
      </span>
      <span className="ws-meta-inline">
        <StageChip stage={w.stage} backTo={w.backTo} live={barLive && !ciLive && !leaving} phone={phone} />
        <span className="ws-row-end">
          <span className="ws-meta" data-empty={!hasMeta ? "true" : undefined} data-has-pr={prText ? "true" : undefined}>
            {showActor ? <span className="ws-by">{w.actor}</span> : null}
            <span className="ws-pr" aria-hidden={!prText || undefined}>
              {prText}
            </span>
          </span>
          <span className="ws-cond-col">
            <ConditionText
              text={w.condition}
              tone={w.conditionTone}
              finishing={finishing}
              settling={rowSettling}
              pulseLive={pulseLive && !leaving}
              pulseAmber={pulseAmber && !leaving}
              ciLive={ciLive && barLive && !leaving}
            />
          </span>
        </span>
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
        data-settle={rowSettling ? "row" : undefined}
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
      data-settle={rowSettling ? "row" : undefined}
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
  flowIds,
  amberIds,
  liveBarKeys,
  phone = false,
  onInspectItem,
}: {
  slug: string;
  workstreams: readonly Workstream[];
  limit?: number;
  liveIds?: ReadonlySet<string>;
  flowIds?: ReadonlySet<string>;
  amberIds?: ReadonlySet<string>;
  liveBarKeys?: ReadonlySet<string>;
  phone?: boolean;
  onInspectItem?: (itemId: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const prevShowAllRef = useRef(showAll);
  const suppressHold = prevShowAllRef.current && !showAll;
  prevShowAllRef.current = showAll;
  const listRef = useRef<HTMLDivElement>(null);
  const open = useOpenWorkstream(onInspectItem);

  const hasMore = workstreams.length > limit;
  const visible = showAll || !hasMore ? workstreams : workstreams.slice(0, limit);
  const hidden = hasMore ? workstreams.slice(limit) : [];
  const summary = formatStageSummary(hidden);
  const allIds = useMemo(() => new Set(workstreams.map((w) => w.id)), [workstreams]);
  const rendered = useWorkstreamRowsMotion(listRef, visible, allIds, { phone, suppressHold });
  const settlingIds = useSettleIds(
    visible.map((w) => ({ id: w.id, state: w.condition })),
    listRef,
    { phone },
  );
  const liveSet = liveIds ?? pickLiveWorkstreamIds([visible], phone);
  const flowSet = flowIds ?? pickFlowWorkstreamIds([visible], phone);
  const amberSet = amberIds ?? pickAmberWorkstreamIds([visible], phone);
  const ciLiveSet = pickLiveHairlineKeys(
    visible.filter((w) => w.condition === "checks running").map((w) => w.id),
    phone,
  );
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
          pulseLive={flowSet.has(w.id)}
          pulseAmber={amberSet.has(w.id)}
          barLive={liveBarKeys ? liveBarKeys.has(`ws:${slug}:${w.id}`) : liveSet.has(w.id)}
          ciLive={ciLiveSet.has(w.id)}
          settling={settlingIds.has(w.id)}
          leaving={leaving}
          phone={phone}
          onOpen={(ws, el) => open(ws, el)}
          actionable={isActionable(w, !!onInspectItem)}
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
  const foldRef = useRef<HTMLDivElement>(null);
  const fold = useFoldPresence(open, foldRef);

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <div className="ws-grp-box" {...boxAttrs} data-ws-group-open={open ? "true" : "false"}>
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" className="ws-grp" {...toggleAttrs}>
            <span className="ws-grp-left">
              <ChevronRight
                className="size-3.5 shrink-0 text-muted-foreground"
                data-fold-chevron=""
                data-open={open ? "true" : "false"}
                aria-hidden
              />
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
        <CollapsibleContent
          ref={foldRef}
          forceMount={fold.mounted || undefined}
          className="orch-fold-grid"
          data-fold-state={fold.phase}
        >
          {fold.mounted ? (
            <div className="orch-fold-inner">
              <div className="ws-grp-body" data-ws-graph={graph ? "true" : undefined}>
                {typeof children === "function" ? children() : children}
              </div>
            </div>
          ) : null}
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

function WorkstreamGroupCard({
  slug,
  group,
  liveSet,
  flowSet,
  amberSet,
  liveBarKeys,
  ciLiveSet,
  settlingIds,
  phone,
  onOpen,
  hasInspect,
}: {
  slug: string;
  group: WorkstreamGroup;
  liveSet: ReadonlySet<string>;
  flowSet: ReadonlySet<string>;
  amberSet: ReadonlySet<string>;
  liveBarKeys?: ReadonlySet<string>;
  ciLiveSet: ReadonlySet<string>;
  settlingIds: ReadonlySet<string>;
  phone: boolean;
  onOpen: (w: Workstream, el: HTMLElement) => void;
  hasInspect: boolean;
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
      {() => {
        let lastFlowIdx = -1;
        for (let i = 0; i < group.items.length; i++) {
          if (flowSet.has(group.items[i]!.id)) lastFlowIdx = i;
        }
        return group.items.map((w, idx) => {
          const isLast = idx === group.items.length - 1;
          const active = flowSet.has(w.id);
          return (
            <WorkstreamRailRow
              key={w.id}
              stage={w.stage}
              isLast={isLast}
              live={active}
              stemFlow={lastFlowIdx >= 0 && idx <= lastFlowIdx}
              stemFlowEnd={idx === lastFlowIdx}
            >
              <WorkstreamLine
                w={w}
                showActor
                live={liveSet.has(w.id)}
                pulseLive={active}
                pulseAmber={amberSet.has(w.id)}
                barLive={liveBarKeys ? liveBarKeys.has(`ws:${slug}:${w.id}`) : liveSet.has(w.id)}
                ciLive={ciLiveSet.has(w.id)}
                settling={settlingIds.has(w.id)}
                phone={phone}
                onOpen={onOpen}
                actionable={isActionable(w, hasInspect)}
              />
            </WorkstreamRailRow>
          );
        });
      }}
    </NestedGroup>
  );
}

export function WorkstreamGroupedList({
  slug,
  workstreams,
  liveIds,
  flowIds,
  amberIds,
  liveBarKeys,
  phone = false,
  onInspectItem,
}: {
  slug: string;
  workstreams: readonly Workstream[];
  liveIds?: ReadonlySet<string>;
  flowIds?: ReadonlySet<string>;
  amberIds?: ReadonlySet<string>;
  liveBarKeys?: ReadonlySet<string>;
  phone?: boolean;
  onInspectItem?: (itemId: string) => void;
}) {
  const open = useOpenWorkstream(onInspectItem);
  const listRef = useRef<HTMLDivElement>(null);
  const settlingIds = useSettleIds(
    workstreams.map((w) => ({ id: w.id, state: w.condition })),
    listRef,
    { phone },
  );
  if (workstreams.length === 0) return null;
  const groups = groupWorkstreams(workstreams);
  const summary = formatStageSummary(workstreams);
  const liveSet = liveIds ?? pickLiveWorkstreamIds([workstreams], phone);
  const flowSet = flowIds ?? pickFlowWorkstreamIds([workstreams], phone);
  const amberSet = amberIds ?? pickAmberWorkstreamIds([workstreams], phone);
  const ciLiveSet = pickLiveProgressKeys(
    workstreams.filter((w) => w.condition === "checks running").map((w) => w.id),
    phone,
  );
  const styleText = motionCss + statusBadgeCss + workstreamCss;
  const hasInspect = !!onInspectItem;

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
      capped
      data-expand-section="workstreams"
    >
      {() => (
        <div ref={listRef} data-ws-list={slug} data-ws-grouped="true">
          <style href={styleHref("orch-workstream-lines", styleText)} precedence="default">
            {styleText}
          </style>
          {groups.map((g) => (
            <WorkstreamGroupCard
              key={g.key}
              slug={slug}
              group={g}
              liveSet={liveSet}
              flowSet={flowSet}
              amberSet={amberSet}
              liveBarKeys={liveBarKeys}
              ciLiveSet={ciLiveSet}
              settlingIds={settlingIds}
              phone={phone}
              onOpen={(ws, el) => open(ws, el)}
              hasInspect={hasInspect}
            />
          ))}
        </div>
      )}
    </FoldSection>
  );
}
