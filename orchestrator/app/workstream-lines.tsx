import { useMemo, useRef, useState } from "react";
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
import type { ScopeChild } from "./kit.ts";
import { motionCss, pickLiveWorkstreamIds, useStageSwapMotion, useWorkstreamRowsMotion } from "./motion.ts";
import { openInBb } from "./open-proof.ts";
import { KIND_TONES, css } from "./palette.ts";
import { useProjectFold } from "./pr-groups.ts";
import { StatusBadge, statusBadgeCss, statusForCondition, statusForStage } from "./status-badge.tsx";
import { styleHref } from "./style-href.ts";
import { Badge } from "./ui/badge.tsx";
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
  gap: 10px;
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
  gap: 4px 10px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 34px;
  height: auto;
  padding: 6px 10px;
  border-radius: 7px;
  border: 1px solid color-mix(in srgb, var(--border) 85%, transparent);
  background: color-mix(in srgb, var(--foreground) 4.5%, var(--background));
  font-size: 12.5px;
  line-height: 18px;
  font-weight: 600;
  color: var(--foreground);
  text-align: start;
  white-space: normal;
}
[data-ws-list] .ws-grp:hover {
  background: color-mix(in srgb, var(--foreground) 8%, var(--background));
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
    padding: 8px 8px;
  }
  [data-ws-list] .ws-grp-body {
    margin-left: 8px;
    padding-left: 8px;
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
  const [open, setOpen] = useProjectFold(slug, `ws:${group.key}`, true);
  const stageCounts = useMemo(() => summarizeStages(group.items), [group.items]);

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <div
        className="ws-grp-box"
        data-ws-group={group.title}
        data-ws-group-key={group.key}
        data-ws-group-open={open ? "true" : "false"}
      >
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            className="ws-grp"
            data-ws-group-toggle={group.key}
          >
            <span className="ws-grp-left">
              {open ? (
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              ) : (
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              )}
              <span className="ws-grp-icon" aria-hidden="true">
                <GitBranch className="size-3" aria-hidden />
              </span>
              <span className="ws-grp-name">{group.title}</span>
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
              <span className="ws-grp-meta" data-ws-group-meta="">
                {group.meta}
              </span>
            </span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="ws-grp-body">
          {open
            ? group.items.map((w) => (
                <WorkstreamLine
                  key={w.id}
                  w={w}
                  showActor
                  live={liveSet.has(w.id)}
                  phone={phone}
                  onOpen={onOpen}
                  actionable={isActionable(w, hasInspect, hasScope)}
                />
              ))
            : null}
        </CollapsibleContent>
      </div>
    </Collapsible>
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
    <section className="pe-sec" data-expand-section="workstreams" aria-label="Workstreams">
      <style href={styleHref("orch-workstream-lines", styleText)} precedence="default">
        {styleText}
      </style>
      <div className="pe-head">
        <span className="pe-head-left">
          <span data-sec-icon="building" aria-hidden="true">
            <Layers className="size-3" aria-hidden />
          </span>
          <span>Workstreams</span>
          <Badge variant="secondary" className="pe-count">
            {workstreams.length}
          </Badge>
        </span>
        <span className="pe-sub">
          {workstreams.length} live{summary ? ` · ${summary}` : ""}
        </span>
      </div>
      <div data-ws-list={slug} data-ws-grouped="true">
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
    </section>
  );
}
