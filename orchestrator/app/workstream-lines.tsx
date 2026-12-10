import { useMemo, useRef, useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { RotateCcw } from "lucide-react";
import {
  formatStageSummary,
  groupWorkstreams,
  type ConditionTone,
  type Workstream,
  type WorkstreamStage,
} from "../core/workstreams.ts";
import type { ScopeChild } from "./kit.ts";
import { motionCss, pickLiveWorkstreamIds, useStageSwapMotion, useWorkstreamRowsMotion } from "./motion.ts";
import { openInBb } from "./open-proof.ts";
import { KIND_TONES, css } from "./palette.ts";
import { styleHref } from "./style-href.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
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
[data-ws-list] .ws-stg {
  width: 82px;
  border-color: var(--border);
  background: var(--secondary);
  color: var(--foreground);
  white-space: nowrap;
  flex: none;
}
[data-ws-list] .ws-row {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 26px;
  height: auto;
  padding: 2px 2px;
  border-radius: 6px;
  font-size: 12.5px;
  line-height: 18px;
  font-weight: 400;
  text-align: start;
  justify-content: stretch;
  white-space: normal;
}
[data-ws-list] .ws-row[data-who="true"] {
  grid-template-columns: auto minmax(0, 1fr) auto auto auto;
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
  font-size: 11.5px;
  color: var(--muted-foreground);
  white-space: nowrap;
}
[data-ws-list] .ws-pr {
  font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
  color: var(--muted-foreground);
  white-space: nowrap;
}
[data-ws-list] .ws-cond {
  font-size: 12px;
  color: var(--muted-foreground);
  white-space: nowrap;
  text-align: end;
}
[data-ws-list] .ws-cond[data-tone="warn"] {
  color: var(--warning-text);
  font-weight: 500;
}
[data-ws-list] .ws-cond[data-tone="bad"] {
  color: var(--orch-danger);
  font-weight: 500;
}
[data-ws-list] .ws-cond[data-tone="ok"],
[data-ws-list] .ws-cond-ok {
  color: var(--ws-done);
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
[data-ws-list] .ws-grp {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding-top: 7px;
  font-size: 11.5px;
  line-height: 16px;
  font-weight: 600;
  color: var(--muted-foreground);
  min-width: 0;
}
[data-ws-list] .ws-grp:first-child {
  padding-top: 2px;
}
[data-ws-list] .ws-grp-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
[data-ws-list] .ws-grp-meta {
  font-weight: 400;
  white-space: nowrap;
  flex: none;
  opacity: 0.85;
}
[data-ws-list] .ws-meta-inline {
  display: contents;
}
@container wslist (max-width: 600px) {
  [data-ws-list]:not([data-ws-grouped="true"]) .ws-row {
    grid-template-columns: auto minmax(0, 1fr) auto;
  }
  [data-ws-list]:not([data-ws-grouped="true"]) .ws-pr {
    display: none;
  }
  [data-ws-list]:not([data-ws-grouped="true"]) .ws-cond {
    grid-column: 3;
  }
}
@container wslist (max-width: 480px) {
  [data-ws-list] .ws-row[data-who="true"] {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    padding: 5px 2px;
  }
  [data-ws-list] .ws-row[data-who="true"] .ws-title {
    white-space: normal;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  [data-ws-list] .ws-row[data-who="true"] .ws-meta-inline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    min-width: 0;
  }
  [data-ws-list] .ws-row[data-who="true"] .ws-pr:empty {
    display: none;
  }
  [data-ws-list] .ws-row[data-who="true"] .ws-stg {
    width: auto;
    min-width: 0;
  }
  [data-ws-list] .ws-row[data-who="true"] .ws-cond {
    text-align: start;
    white-space: normal;
  }
}
@container wslist (max-width: 400px) {
  [data-ws-list] .ws-row {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    padding: 5px 2px;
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
    gap: 4px 8px;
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
    text-align: start;
    white-space: normal;
  }
}
@media (pointer: coarse) {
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
    <Badge
      variant="outline"
      className={cn("ws-stg", className)}
      data-stage-chip={stage}
      data-back-to={backTo ? "true" : undefined}
    >
      {backTo ? <RotateCcw className="size-3 shrink-0" aria-label="back to" /> : null}
      <span ref={lblRef} className="ws-stg-lbl">{stage}</span>
    </Badge>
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
      <span className="ws-cond" data-tone="ok">
        <span className="ws-mark" aria-hidden="true">✓</span>
        shipped
      </span>
    );
  }
  if (tone === "ok" && text.includes(" · ")) {
    const idx = text.indexOf(" · ");
    return (
      <span className="ws-cond" data-tone="muted">
        <span className="ws-cond-ok">{text.slice(0, idx)}</span>
        {text.slice(idx)}
      </span>
    );
  }
  return (
    <span className="ws-cond" data-tone={tone}>
      {text}
    </span>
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
  const styleText = motionCss + workstreamCss;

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
  const styleText = motionCss + workstreamCss;

  return (
    <section className="pe-sec" data-expand-section="workstreams" aria-label="Workstreams">
      <style href={styleHref("orch-workstream-lines", styleText)} precedence="default">
        {styleText}
      </style>
      <div className="pe-head">
        <span>Workstreams</span>
        <span className="pe-sub">
          {workstreams.length} live{summary ? ` · ${summary}` : ""}
        </span>
      </div>
      <div data-ws-list={slug} data-ws-grouped="true">
        {groups.map((g) => (
          <div key={g.taskId ?? g.title} className="flex min-w-0 flex-col gap-0.5" data-ws-group={g.title}>
            <div className="ws-grp">
              <span className="ws-grp-name">{g.title}</span>
              <span className="ws-grp-meta">{g.meta}</span>
            </div>
            {g.items.map((w) => (
              <WorkstreamLine
                key={w.id}
                w={w}
                showActor
                live={liveSet.has(w.id)}
                phone={phone}
                onOpen={(ws, el) => open(ws, el)}
                actionable={isActionable(w, !!onInspectItem, !!onScope && !!scopes?.length)}
              />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
