import type { ReactNode, Ref } from "react";
import type { ConditionTone, WorkstreamStage } from "../core/workstreams.ts";
import { useBorderLoopPresence } from "./motion.ts";
import { KIND_TONES, css, type Tone } from "./palette.ts";
import { styleHref } from "./style-href.ts";
import { Badge } from "./ui/badge.tsx";
import { cn } from "./ui/utils.ts";

export type StatusKey =
  | "planning"
  | "scoping"
  | "building"
  | "in review"
  | "shipping"
  | "shipped"
  | "running"
  | "waiting"
  | "needs you"
  | "blocked"
  | "idle";

export const STATUS_KEYS: readonly StatusKey[] = [
  "planning",
  "scoping",
  "building",
  "in review",
  "shipping",
  "shipped",
  "running",
  "waiting",
  "needs you",
  "blocked",
  "idle",
];

export const STATUS_TONES: Record<StatusKey, Tone> = {
  planning: KIND_TONES.triaging,
  scoping: KIND_TONES.triaging,
  building: KIND_TONES.message,
  "in review": KIND_TONES.deliverable,
  shipping: KIND_TONES.notice,
  shipped: KIND_TONES.merge,
  running: KIND_TONES.done,
  waiting: KIND_TONES.deferred,
  "needs you": KIND_TONES.dead,
  blocked: KIND_TONES.alarm,
  idle: KIND_TONES.inactive,
};

export const statusBadgeCss = `
:root,
[data-orch],
[data-desktop-projects],
[data-project-expand],
[data-ws-list],
[data-thread-flow],
[data-stage-track] {
  --sb-planning: ${css(STATUS_TONES.planning)};
  --sb-scoping: ${css(STATUS_TONES.scoping)};
  --sb-building: ${css(STATUS_TONES.building)};
  --sb-in-review: ${css(STATUS_TONES["in review"])};
  --sb-shipping: ${css(STATUS_TONES.shipping)};
  --sb-shipped: ${css(STATUS_TONES.shipped)};
  --sb-running: ${css(STATUS_TONES.running)};
  --sb-waiting: ${css(STATUS_TONES.waiting)};
  --sb-needs-you: ${css(STATUS_TONES["needs you"])};
  --sb-blocked: ${css(STATUS_TONES.blocked)};
  --sb-idle: ${css(STATUS_TONES.idle)};
}
[data-status-badge] {
  --sb-c: var(--sb-idle);
  color: var(--sb-c);
  background: color-mix(in srgb, var(--sb-c) 15%, transparent);
  border-color: color-mix(in srgb, var(--sb-c) 40%, transparent);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
[data-status-badge="planning"] { --sb-c: var(--sb-planning); }
[data-status-badge="scoping"] { --sb-c: var(--sb-scoping); }
[data-status-badge="building"] { --sb-c: var(--sb-building); }
[data-status-badge="in review"] { --sb-c: var(--sb-in-review); }
[data-status-badge="shipping"] { --sb-c: var(--sb-shipping); }
[data-status-badge="shipped"] { --sb-c: var(--sb-shipped); }
[data-status-badge="running"] { --sb-c: var(--sb-running); }
[data-status-badge="waiting"] { --sb-c: var(--sb-waiting); }
[data-status-badge="needs you"] { --sb-c: var(--sb-needs-you); }
[data-status-badge="blocked"] { --sb-c: var(--sb-blocked); }
[data-status-badge="idle"] {
  --sb-c: var(--sb-idle);
  background: color-mix(in srgb, var(--sb-c) 8%, transparent);
  border-color: color-mix(in srgb, var(--sb-c) 24%, transparent);
}
[data-status-badge] .sb-dot {
  width: 6px;
  height: 6px;
  border-radius: 9999px;
  background: currentColor;
  flex: none;
}
[data-stage-counts] {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
}
[data-stage-track] {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
  min-width: 0;
}
[data-stage-track] .st-col {
  --sb-c: var(--sb-idle);
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
[data-stage-track] .st-col[data-stage-seg="scoping"] { --sb-c: var(--sb-scoping); }
[data-stage-track] .st-col[data-stage-seg="planning"] { --sb-c: var(--sb-planning); }
[data-stage-track] .st-col[data-stage-seg="building"] { --sb-c: var(--sb-building); }
[data-stage-track] .st-col[data-stage-seg="in review"] { --sb-c: var(--sb-in-review); }
[data-stage-track] .st-col[data-stage-seg="shipping"] { --sb-c: var(--sb-shipping); }
[data-stage-track] .st-seg {
  position: relative;
  display: block;
  height: 5px;
  border-radius: 9999px;
  overflow: hidden;
  background: color-mix(in srgb, var(--foreground) 12%, transparent);
}
[data-stage-track] .st-seg-fill {
  position: absolute;
  inset: 0;
  border-radius: inherit;
  overflow: hidden;
  background: var(--sb-c);
  transform-origin: left center;
  transition: transform var(--motion-bar-fill, var(--motion-progress, 240ms)) var(--motion-ease, cubic-bezier(.2, 0, 0, 1));
}
[data-stage-track] .st-meta {
  display: flex;
  align-items: baseline;
  gap: 4px;
  min-width: 0;
  font-size: 10.5px;
  line-height: 14px;
}
[data-stage-track] .st-lbl {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted-foreground);
  opacity: 0.72;
}
[data-stage-track] .st-cnt {
  flex: none;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  color: var(--muted-foreground);
  opacity: 0.55;
}
[data-stage-track] .st-col[data-lit="true"] .st-lbl {
  color: var(--foreground);
  font-weight: 600;
  opacity: 1;
}
[data-stage-track] .st-col[data-lit="true"] .st-cnt {
  color: var(--sb-c);
  font-weight: 600;
  opacity: 1;
}
[data-sec-icon] {
  --sb-c: var(--sb-idle);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 6px;
  flex: none;
  color: var(--sb-c);
  background: color-mix(in srgb, var(--sb-c) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--sb-c) 24%, transparent);
}
[data-sec-icon="planning"] { --sb-c: var(--sb-planning); }
[data-sec-icon="scoping"] { --sb-c: var(--sb-scoping); }
[data-sec-icon="building"] { --sb-c: var(--sb-building); }
[data-sec-icon="in review"] { --sb-c: var(--sb-in-review); }
[data-sec-icon="shipping"] { --sb-c: var(--sb-shipping); }
[data-sec-icon="shipped"] { --sb-c: var(--sb-shipped); }
[data-sec-icon="running"] { --sb-c: var(--sb-running); }
[data-sec-icon="waiting"] { --sb-c: var(--sb-waiting); }
[data-sec-icon="needs you"] { --sb-c: var(--sb-needs-you); }
[data-sec-icon="blocked"] { --sb-c: var(--sb-blocked); }
[data-sec-icon="idle"] {
  --sb-c: var(--sb-idle);
  background: color-mix(in srgb, var(--sb-c) 8%, transparent);
  border-color: color-mix(in srgb, var(--sb-c) 20%, transparent);
}
`;

export function StatusBadgeStyles() {
  return (
    <style href={styleHref("orch-status-badge", statusBadgeCss)} precedence="default">
      {statusBadgeCss}
    </style>
  );
}

export function statusForStage(stage: WorkstreamStage): StatusKey {
  return stage;
}

export function statusForCondition(condition: string, tone: ConditionTone): StatusKey {
  const c = condition.trim().toLowerCase();
  if (c.startsWith("needs you")) return "needs you";
  if (c === "failed" || c === "blocked" || c === "conflicts" || c === "checks failing" || c === "changes asked" || tone === "bad") {
    return "blocked";
  }
  if (c.startsWith("running")) return "running";
  if (c === "ready to merge" || c === "verifying") return "shipping";
  if (c === "shipped" || c === "merged") return "shipped";
  if (c === "checks running" || c.startsWith("waiting")) return "waiting";
  if (c.startsWith("idle")) return "idle";
  if (c.startsWith("scope") || c === "scoping") return "scoping";
  if (c === "planning" || c.startsWith("said ")) return "planning";
  if (tone === "warn") return "needs you";
  if (tone === "ok") return "running";
  return "idle";
}

export function statusForFlowState(state: "blocked" | "waiting" | "running" | "idle" | "done"): StatusKey {
  if (state === "done") return "shipped";
  return state;
}

export function statusForPrChip(word: string, tone?: string): StatusKey {
  const w = word.trim().toLowerCase();
  if (w === "merged" || w === "shipped" || w === "approved") return "shipped";
  if (w === "ready to merge" || w === "ready") return "shipping";
  if (w === "in review" || w === "review required") return "in review";
  if (w === "ci failing" || w === "checks failing" || w === "conflicts" || w === "blocked" || w === "changes asked" || w === "changes requested") {
    return "blocked";
  }
  if (w === "ci running" || w === "checks running" || w === "pending" || w.startsWith("waits:")) return "waiting";
  if (w === "draft" || w === "open") return "building";
  if (w === "closed") return "idle";
  if (tone === "blocked" || tone === "bad") return "blocked";
  if (tone === "warn") return "waiting";
  if (tone === "good" || tone === "ok") return "running";
  if (tone === "info" || tone === "merge") return "in review";
  return "idle";
}

export function statusForDeliverableState(state: string): { status: StatusKey; label: string } {
  if (state === "review") return { status: "in review", label: "In review" };
  if (state === "approved") return { status: "shipped", label: "Approved" };
  if (state === "changes") return { status: "blocked", label: "Changes asked" };
  if (state === "withdrawn") return { status: "idle", label: "Withdrawn" };
  return { status: "idle", label: state };
}

export function statusForHeaderPill(label: string, tone: string): StatusKey {
  const l = label.trim().toLowerCase();
  if (l === "proof in review" || l.includes("in review")) return "in review";
  if (l.includes("checks failing") || l === "urgent") return "blocked";
  if (l.includes("checks running")) return "waiting";
  if (l.includes("checks ok")) return "shipping";
  if (l.includes("merged")) return "shipped";
  if (l.includes("open")) return "in review";
  if (l === "scoping") return "scoping";
  if (l === "planning") return "planning";
  if (l.includes("needed") || l.includes("ready") || l === "high") return "needs you";
  if (tone === "asked") return "in review";
  if (tone === "ok") return "shipped";
  if (tone === "merge") return "in review";
  if (tone === "warn") return "needs you";
  return "idle";
}

export function HairlineLoader({
  tone = "build",
  loop = false,
  live = true,
}: {
  tone?: "build" | "running" | "ci";
  loop?: boolean;
  live?: boolean;
}) {
  const presence = useBorderLoopPresence(loop ? live : false);
  if (loop) {
    if (!presence.mounted) return null;
    return (
      <span
        className="orch-hairline"
        data-hairline-live={presence.fading ? undefined : ""}
        data-hairline-loop=""
        data-hairline-fading={presence.fading ? "" : undefined}
        data-tone={tone}
        aria-hidden="true"
      />
    );
  }
  if (!live) return null;
  return <span className="orch-hairline" data-hairline-live="" data-tone={tone} aria-hidden="true" />;
}

export function StatusBadge({
  status,
  icon,
  bar,
  children,
  labelRef,
  labelClassName,
  className,
  title,
  ...rest
}: {
  status: StatusKey;
  icon?: ReactNode;
  bar?: ReactNode;
  children?: ReactNode;
  labelRef?: Ref<HTMLSpanElement>;
  labelClassName?: string;
  className?: string;
  title?: string;
  [data: `data-${string}`]: string | undefined;
}) {
  return (
    <Badge
      variant="outline"
      className={cn("sb-badge", className)}
      data-status-badge={status}
      title={title}
      {...rest}
    >
      {icon ?? <span className="sb-dot" aria-hidden="true" />}
      {labelRef || labelClassName ? (
        <span ref={labelRef} className={labelClassName}>
          {children ?? status}
        </span>
      ) : (
        (children ?? status)
      )}
      {bar}
    </Badge>
  );
}

export const STAGE_TRACK_STAGES: readonly { stage: WorkstreamStage; label: string }[] = [
  { stage: "scoping", label: "Scope" },
  { stage: "planning", label: "Plan" },
  { stage: "building", label: "Build" },
  { stage: "in review", label: "Review" },
  { stage: "shipping", label: "Ship" },
];

export function StageTrack({
  counts,
  liveStages,
  settledStages,
  className,
}: {
  counts: readonly { stage: WorkstreamStage; count: number }[];
  liveStages?: ReadonlySet<WorkstreamStage>;
  settledStages?: ReadonlySet<WorkstreamStage>;
  className?: string;
}) {
  const byStage = new Map<WorkstreamStage, number>();
  for (const { stage, count } of counts) {
    if (count > 0) byStage.set(stage, (byStage.get(stage) ?? 0) + count);
  }
  const activeSummary = STAGE_TRACK_STAGES.flatMap(({ stage, label }) => {
    const n = byStage.get(stage) ?? 0;
    return n > 0 ? [`${n} ${label}`] : [];
  });
  const ariaLabel = activeSummary.length > 0 ? `Stages: ${activeSummary.join(", ")}` : "Stages: none active";

  return (
    <div className={cn("st-track", className)} data-stage-track="" role="group" aria-label={ariaLabel}>
      {STAGE_TRACK_STAGES.map(({ stage, label }) => {
        const count = byStage.get(stage) ?? 0;
        const lit = count > 0;
        const barLive = lit && liveStages !== undefined && liveStages.has(stage);
        const barIdle = lit && liveStages !== undefined && !liveStages.has(stage);
        const segSettling = settledStages?.has(stage) ?? false;
        return (
          <div key={stage} className="st-col" data-stage-seg={stage} data-lit={lit ? "true" : "false"}>
            <span
              className="st-seg"
              data-progress-bar=""
              data-bar-live={barLive ? "" : undefined}
              data-bar-idle={barIdle ? "" : undefined}
              data-settle={segSettling ? "segment" : undefined}
              aria-hidden="true"
            >
              <span
                className="st-seg-fill"
                data-progress-fill=""
                style={{ transform: `scale(${lit ? 1 : 0}, 1)` }}
              />
            </span>
            <span className="st-meta">
              <span className="st-lbl">{label}</span>
              <span className="st-cnt" data-stage-count={stage} data-settle={segSettling ? "badge" : undefined}>
                {count}
              </span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function StageCountChips({
  counts,
  className,
  title,
}: {
  counts: readonly { stage: WorkstreamStage; count: number }[];
  className?: string;
  title?: string;
}) {
  if (counts.length === 0) return null;
  return (
    <span className={cn("sb-stage-counts", className)} data-stage-counts="" title={title}>
      {counts.map(({ stage, count }) => (
        <StatusBadge key={stage} status={statusForStage(stage)} data-stage-count={stage}>
          {count} {stage}
        </StatusBadge>
      ))}
    </span>
  );
}
