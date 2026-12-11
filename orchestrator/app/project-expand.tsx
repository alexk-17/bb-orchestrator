import { memo, useCallback, useMemo, useRef } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { useDetailQuery } from "./detail-query.ts";
import { Activity, CircleAlert, Clock, GitFork, GitMerge, GitPullRequest, Hand, MessageSquare, PackageCheck, Terminal } from "lucide-react";
import { rpcContract, type Agents, type Board, type BoardAttachments, type BoardTask, type Deliverables, type NeedsYou, type Projects, type Roster, type StaleReplyWait, type SummaryWait } from "../contract.ts";
import { deriveWorkstreams, type Workstream } from "../core/workstreams.ts";
import { touches } from "../change-notice.ts";
import { stripMarkdown } from "../core/owner.ts";
import { planOf, planWords } from "../core/status.ts";
import { useChangeNotice } from "./change-listener.ts";
import { FoldedStaleWaits, StaleWaitRule } from "./cc-lines.tsx";
import { blockersOf, waitLine, waitWhoName } from "./command-center.ts";
import { isPartial } from "./deliverable-data.ts";
import { FoldSection } from "./fold-section.tsx";
import { prRows, type PrRow, type ScopeChild } from "./kit.ts";
import { age, buildLanes, type Lane } from "./lanes.ts";
import { openInBb } from "./open-proof.ts";
import type { OwnerItem } from "./owner-queue.ts";
import { KIND_TONES, css } from "./palette.ts";
import { shownRevLabel, shownRevision } from "./past.ts";
import { isLeadLive, isPlanCard, itemRecommendation } from "./projects-model.ts";
import { compareUrgency } from "./needs-you-groups.ts";
import { useArming } from "./needs-you.tsx";
import { RailAskRow } from "./projects-rail.tsx";
import { panel } from "./refs.ts";
import { gate } from "./store.ts";
import { StatusBadge, statusBadgeCss, statusForDeliverableState, statusForPrChip } from "./status-badge.tsx";
import { styleHref } from "./style-href.ts";
import { ThreadFlow, buildThreadFlow } from "./thread-flow.tsx";
import { WorkstreamGroupedList } from "./workstream-lines.tsx";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";

const ITEM_KIND_LABEL: Record<OwnerItem["kind"], string> = { card: "Ask", review: "Proof", action: "Action", interaction: "Prompt" };

export const projectExpandCss = statusBadgeCss + `
[data-project-expand] {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  padding-top: 2px;
  --pe-done: ${css(KIND_TONES.done)};
  --pe-asked: ${css(KIND_TONES.asked)};
  --pe-merge: ${css(KIND_TONES.merge)};
  --pe-alarm: ${css(KIND_TONES.alarm)};
}
[data-project-expand] .pe-sec {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
[data-project-expand] .pe-talk {
  padding-top: 4px;
}
[data-project-expand] .pe-sec[data-quiet="true"] .pe-fold-btn {
  opacity: 0.72;
}
[data-project-expand] .pe-now {
  background: color-mix(in srgb, var(--foreground) 3.5%, var(--background));
  border: 1px solid color-mix(in srgb, var(--border) 85%, transparent);
  border-radius: 8px;
  padding: 10px 12px;
}
[data-project-expand] .pe-now-flat {
  border: 0;
  border-radius: 6px;
  padding: 10px 10px;
}
[data-project-expand] .pe-progress-track {
  width: 100%;
  height: 4px;
  border-radius: 9999px;
  background: color-mix(in srgb, var(--foreground) 10%, transparent);
  overflow: hidden;
  margin-top: 2px;
}
[data-project-expand] .pe-progress-fill {
  height: 100%;
  border-radius: 9999px;
  background: var(--sb-building);
  transition: width var(--motion-progress, 240ms) var(--motion-ease, ease);
}
[data-project-expand] .pe-progress-fill[data-complete="true"] {
  background: var(--sb-running);
}
[data-project-expand] .pe-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  font-size: 12px;
  line-height: 18px;
  font-weight: 600;
  color: var(--foreground);
}
[data-project-expand] .pe-head-left {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
[data-project-expand] .pe-count {
  font-size: 11px;
  font-weight: 500;
  color: var(--muted-foreground);
  background: color-mix(in srgb, var(--foreground) 7%, transparent);
}
[data-project-expand] .pe-count-quiet {
  opacity: 0.72;
}
[data-project-expand] .pe-empty {
  font-size: 11.5px;
  line-height: 16px;
  color: var(--muted-foreground);
  opacity: 0.72;
  padding: 2px 4px;
}
[data-project-expand] .pe-fold-btn {
  font-size: 12px;
  line-height: 18px;
  font-weight: 600;
  color: var(--foreground);
}
[data-project-expand] .pe-fold-btn:hover {
  color: var(--foreground);
}
[data-project-expand] .pe-sub {
  font-size: 11.5px;
  font-weight: 400;
  color: var(--muted-foreground);
  opacity: 0.85;
  font-variant-numeric: tabular-nums;
  min-width: 0;
  overflow-wrap: anywhere;
}
[data-project-expand] .pe-row {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 34px;
  height: auto;
  padding: 5px 8px;
  border-radius: 6px;
  text-align: start;
  font-weight: 400;
  white-space: normal;
}
[data-project-expand] .pe-callout {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 34px;
  height: auto;
  padding: 6px 10px;
  border-radius: 7px;
  font-size: 12.5px;
  font-weight: 400;
  text-align: start;
  white-space: normal;
}
[data-project-expand] .pe-callout[data-tone="warn"] {
  background: color-mix(in oklch, var(--warning-text) 11%, transparent);
  border: 1px solid color-mix(in oklch, var(--warning-text) 28%, transparent);
  color: var(--warning-text);
}
[data-project-expand] .pe-callout[data-tone="bad"] {
  background: color-mix(in oklch, var(--orch-danger) 12%, transparent);
  border: 1px solid color-mix(in oklch, var(--orch-danger) 30%, transparent);
  color: var(--pe-alarm);
}
[data-project-expand] .pe-pill {
  height: auto;
  max-width: 100%;
  flex: 0 1 auto;
  white-space: normal;
  overflow-wrap: anywhere;
  border-color: var(--border);
  color: var(--muted-foreground);
}
[data-project-expand] .pe-pill[data-tone="ok"] {
  border-color: color-mix(in srgb, var(--pe-done) 32%, transparent);
  background: color-mix(in srgb, var(--pe-done) 11%, transparent);
  color: var(--pe-done);
}
[data-project-expand] .pe-pill[data-tone="warn"] {
  border-color: color-mix(in oklch, var(--warning-text) 32%, transparent);
  background: color-mix(in oklch, var(--warning-text) 12%, transparent);
  color: var(--warning-text);
}
[data-project-expand] .pe-pill[data-tone="bad"] {
  border-color: color-mix(in oklch, var(--orch-danger) 34%, transparent);
  background: color-mix(in oklch, var(--orch-danger) 12%, transparent);
  color: var(--pe-alarm);
}
[data-project-expand] .pe-pill[data-tone="asked"] {
  border-color: color-mix(in srgb, var(--pe-asked) 32%, transparent);
  background: color-mix(in srgb, var(--pe-asked) 12%, transparent);
  color: var(--pe-asked);
}
[data-project-expand] .pe-pill[data-tone="merge"] {
  border-color: color-mix(in srgb, var(--pe-merge) 35%, transparent);
  background: color-mix(in srgb, var(--pe-merge) 12%, transparent);
  color: var(--pe-merge);
}
[data-project-expand] .pe-asks {
  min-width: 0;
}
[data-project-expand] .pe-asks > [data-expand-need]:last-child .p-rail-ask {
  border-bottom: 0;
}
@media (pointer: coarse) {
  [data-project-expand] .pe-row,
  [data-project-expand] .pe-callout,
  [data-project-expand] .pe-fold-btn,
  [data-project-expand] [data-expand-talk] {
    min-height: 44px;
  }
}
`;

const WAIT_BUCKET_ORDER = [
  "you",
  "pr",
  "ci",
  "lead",
  "cos",
  "reply",
  "thread",
  "colleague",
  "qa",
  "deploy",
  "quota",
  "dead",
  "external",
  "other",
] as const;

type WaitBucket = (typeof WAIT_BUCKET_ORDER)[number];

function waitBucket(kind: string): WaitBucket {
  switch (kind) {
    case "owner":
    case "card":
    case "held":
    case "deferred":
    case "deliverable":
      return "you";
    case "pr":
    case "pr-bound":
    case "review":
    case "merge":
    case "pr-blocked":
      return "pr";
    case "ci":
      return "ci";
    case "lead":
      return "lead";
    case "cos-card":
      return "cos";
    case "reply":
      return "reply";
    case "thread":
      return "thread";
    case "colleague":
      return "colleague";
    case "qa":
      return "qa";
    case "deploy":
      return "deploy";
    case "quota":
      return "quota";
    case "dead":
      return "dead";
    case "external":
      return "external";
    default:
      return "other";
  }
}

function waitBucketLabel(bucket: WaitBucket, count: number): string {
  switch (bucket) {
    case "you":
      return `${count} on you`;
    case "pr":
      return `${count} ${count === 1 ? "PR" : "PRs"}`;
    case "ci":
      return `${count} CI`;
    case "lead":
      return `${count} ${count === 1 ? "lead" : "leads"}`;
    case "cos":
      return `${count} CoS`;
    case "reply":
      return `${count} ${count === 1 ? "reply" : "replies"}`;
    case "thread":
      return `${count} ${count === 1 ? "thread" : "threads"}`;
    case "colleague":
      return `${count} ${count === 1 ? "colleague" : "colleagues"}`;
    case "qa":
      return `${count} QA`;
    case "deploy":
      return `${count} ${count === 1 ? "deploy" : "deploys"}`;
    case "quota":
      return `${count} quota`;
    case "dead":
      return `${count} undelivered`;
    case "external":
      return `${count} external`;
    case "other":
      return `${count} other`;
  }
}

export function formatWaitsMetrics(waits: readonly SummaryWait[], staleWaits: readonly StaleReplyWait[]): string {
  const counts = new Map<WaitBucket, number>();
  for (const w of waits) {
    const b = waitBucket(w.kind);
    counts.set(b, (counts.get(b) ?? 0) + 1);
  }
  const parts: string[] = [];
  for (const b of WAIT_BUCKET_ORDER) {
    const n = counts.get(b) ?? 0;
    if (n > 0) parts.push(waitBucketLabel(b, n));
  }
  if (staleWaits.length > 0) parts.push(`${staleWaits.length} folded`);
  return parts.join(" · ");
}

const PR_METRIC_ORDER = [
  "checks failing",
  "conflicts",
  "blocked",
  "changes asked",
  "ready to merge",
  "approved",
  "in review",
  "checks running",
  "draft",
  "open",
] as const;

type PrMetricBucket = (typeof PR_METRIC_ORDER)[number];

function openPrBucket(pr: PrRow["pr"]): PrMetricBucket {
  const a = pr.attention ?? "";
  const r = pr.review ?? "";
  if (pr.checks === "failing" || a === "checks_failed") return "checks failing";
  if (a === "conflicts") return "conflicts";
  if (a === "blocked" && !(pr.state === "open" && (r === "review_required" || r === "review_requested"))) return "blocked";
  if (r === "changes_requested") return "changes asked";
  if (a === "ready_to_merge") return "ready to merge";
  if (pr.state === "draft") return "draft";
  if (r === "approved") return "approved";
  if (r === "review_required" || r === "review_requested" || a === "review_requested") return "in review";
  if (pr.checks === "pending") return "checks running";
  return "open";
}

export function formatOpenPrsMetrics(openPrs: readonly Pick<PrRow, "pr">[], handedCount: number): string {
  if (openPrs.length === 0 && handedCount === 0) return "none open";
  const counts = new Map<PrMetricBucket, number>();
  for (const row of openPrs) {
    const b = openPrBucket(row.pr);
    counts.set(b, (counts.get(b) ?? 0) + 1);
  }
  const parts: string[] = [];
  for (const b of PR_METRIC_ORDER) {
    const n = counts.get(b) ?? 0;
    if (n > 0) parts.push(`${n} ${b}`);
  }
  if (handedCount > 0) parts.push(`${handedCount} handed off`);
  return parts.join(" · ");
}

const DELIVERABLE_STATE_ORDER = ["review", "changes", "approved"] as const;

const DELIVERABLE_METRIC_LABEL: Record<string, string> = {
  review: "in review",
  changes: "changes asked",
  approved: "approved",
};

export function formatDeliverablesMetrics(deliverables: readonly Pick<Deliverables[number], "state">[]): string {
  const counts = new Map<string, number>();
  for (const d of deliverables) {
    if (d.state === "withdrawn") continue;
    counts.set(d.state, (counts.get(d.state) ?? 0) + 1);
  }
  const parts: string[] = [];
  for (const s of DELIVERABLE_STATE_ORDER) {
    const n = counts.get(s) ?? 0;
    if (n > 0) parts.push(`${n} ${DELIVERABLE_METRIC_LABEL[s]}`);
  }
  for (const [s, n] of counts) {
    if (n > 0 && !(s in DELIVERABLE_METRIC_LABEL)) parts.push(`${n} ${s}`);
  }
  return parts.join(" · ");
}

export function formatNeedsYouMetrics(items: readonly OwnerItem[], blockerCount: number): string {
  let merges = 0;
  let actions = 0;
  let plans = 0;
  let proofs = 0;
  let questions = 0;
  let prompts = 0;
  for (const item of items) {
    if (item.kind === "card") {
      if (item.card.merge) merges += 1;
      else if (isPlanCard(item.card)) plans += 1;
      else questions += 1;
    } else if (item.kind === "review") proofs += 1;
    else if (item.kind === "action") actions += 1;
    else if (item.kind === "interaction") prompts += 1;
  }
  const parts: string[] = [];
  if (blockerCount > 0) parts.push(`${blockerCount} ${blockerCount === 1 ? "blocker" : "blockers"}`);
  if (merges > 0) parts.push(`${merges} ${merges === 1 ? "merge" : "merges"}`);
  if (actions > 0) parts.push(`${actions} ${actions === 1 ? "action" : "actions"}`);
  if (plans > 0) parts.push(`${plans} ${plans === 1 ? "plan" : "plans"}`);
  if (proofs > 0) parts.push(`${proofs} ${proofs === 1 ? "proof" : "proofs"}`);
  if (questions > 0) parts.push(`${questions} ${questions === 1 ? "question" : "questions"}`);
  if (prompts > 0) parts.push(`${prompts} ${prompts === 1 ? "prompt" : "prompts"}`);
  return parts.join(" · ");
}

export interface ProjectExpandProps {
  project: Projects[number];
  items: readonly OwnerItem[];
  lanes?: readonly Lane[];
  roster?: Agents | Roster;
  needs?: NeedsYou;
  deliverables?: Deliverables;
  boardData?: Board;
  boardTasks?: readonly BoardTask[];
  unfiled?: BoardAttachments | null;
  workstreams?: readonly Workstream[];
  scopes?: readonly ScopeChild[];
  onScope?: (key: string) => void;
  liveWorkstreamIds?: ReadonlySet<string>;
  phone?: boolean;
  now: number;
  cos: string;
  inlineAsks?: boolean;
  needsFirst?: boolean;
  onTalk?: (slug: string) => void;
  onInspectItem?: (itemId: string) => void;
  after?: () => void;
}

// Own arming root isolated to the asks list so arming ticks and sibling folds never re-render ProjectExpandBody.
const InlineAsks = memo(function InlineAsks({
  items,
  now,
  busy,
  after,
  onInspect,
}: {
  items: readonly OwnerItem[];
  now: number;
  busy: boolean;
  after: () => void;
  onInspect: (id: string) => void;
}) {
  const asksRef = useRef<HTMLDivElement>(null);
  const arming = useArming(asksRef);
  return (
    <div ref={asksRef} className="pe-asks" data-arm-root="">
      {items.map((item) => (
        <div key={item.id} data-expand-need={item.id}>
          <RailAskRow item={item} arming={arming} now={now} busy={busy} after={after} onInspect={onInspect} showProject={false} statusBadges />
        </div>
      ))}
    </div>
  );
});

/** Compact, opinionated inline expanded card body: Now -> Needs -> Thread Flow -> Waits -> PRs -> Deliverable -> Talk. */
export const ProjectExpandBody = memo(function ProjectExpandBody({
  project,
  items,
  lanes,
  roster,
  needs,
  deliverables,
  boardData,
  boardTasks,
  unfiled,
  workstreams: givenWorkstreams,
  scopes,
  onScope,
  liveWorkstreamIds,
  phone = false,
  now,
  cos,
  inlineAsks = false,
  needsFirst = false,
  onTalk,
  onInspectItem,
  after,
}: ProjectExpandProps) {
  const nav = useBbNavigate();

  // Lazy-read projectHistory only while this single card is expanded (no polling; refetches only on matching notice)
  const histQuery = useDetailQuery({ contract: rpcContract, method: "projectHistory", input: { slug: project.slug } });
  const histRefetch = useRef(histQuery.refetch);
  histRefetch.current = histQuery.refetch;
  useChangeNotice(
    useCallback((n: unknown) => void (touches(n, "projectHistory") && histRefetch.current()), []),
  );

  const projectLanes = useMemo<readonly Lane[]>(() => {
    if (lanes) return lanes;
    if (!roster?.length) return [];
    const first = roster[0]!;
    if ("engineStatus" in first) {
      return buildLanes(roster as Agents, needs).get(project.slug) ?? [];
    }
    return roster
      .filter((a) => a.project === project.slug)
      .map((a) => ({
        agent: {
          ...a,
          engineStatus: a.status,
          held: false,
          idleAt: null,
          title: null,
          lastReport: null,
          provider: null,
          xp: 0,
          xpThis: 0,
          xpNext: 100,
          model: null,
          usedTokens: null,
          contextWindow: null,
          branch: null,
          pr: null,
          flags: [],
        },
        state: a.status === "active" ? "working" : a.status === "error" ? "blocked" : a.status === "archived" || a.status === "stopped" ? "released" : "idle",
        since: null,
        activity: null,
        model: null,
        wait: null,
      }));
  }, [lanes, roster, needs, project.slug]);

  const workstreams = useMemo(
    () =>
      givenWorkstreams ??
      deriveWorkstreams({
        project,
        lanes: projectLanes,
        boardTasks,
        unfiled,
        items,
        scopeOpenedAt: scopes
          ? new Map(
              scopes
                .filter((s) => s.entry.task?.openedAt != null)
                .map((s) => [s.entry.task!.id, s.entry.task!.openedAt!] as const),
            )
          : undefined,
        now,
      }),
    [givenWorkstreams, project, projectLanes, boardTasks, unfiled, items, scopes, now],
  );

  const flow = useMemo(
    () =>
      buildThreadFlow({
        project,
        lanes: projectLanes,
        history: histQuery.data,
        deliverables,
        watchers: boardData?.watchers,
        boardTasks,
        workstreams,
        now,
        cos,
      }),
    [project, projectLanes, histQuery.data, deliverables, boardData?.watchers, boardTasks, workstreams, now, cos],
  );

  // 1. Now: one line on what the lead is doing now, with its step
  const st = project.status;
  const plan = st ? (project.plan ?? planOf(st, () => null)) : null;
  const stepHeadline = plan?.current
    ? stripMarkdown(plan.current.title)
    : plan && plan.total > 0 && plan.done >= plan.total
      ? planWords(plan)
      : st?.goal
        ? stripMarkdown(st.goal)
        : project.summary?.last?.text
          ? stripMarkdown(project.summary.last.text)
          : "No status from the lead yet.";
  const nowDetail = st?.update?.at
    ? stripMarkdown(st.update.at)
    : st?.update?.workingOn?.[0]
      ? stripMarkdown(st.update.workingOn[0])
      : null;
  const nowPct = plan && plan.total > 0 ? Math.min(100, Math.max(0, Math.round((plan.done / plan.total) * 100))) : null;
  const nowAge = st ? `${age(st.updatedAt, now)} ago` : null;

  // 2. Needs you
  const blockers = blockersOf(project);
  const openOwnerItem = (item: OwnerItem) => {
    if (onInspectItem) return onInspectItem(item.id);
    if (item.kind === "review") openInBb(nav, panel("deliverables", `[data-deliverable="${item.id}"], [data-tree-key="d:${item.id}"]`, item.id));
    else if (item.kind === "interaction") nav.toThread(item.prompt.threadId);
  };

  // 4. Waits (live + folded stale under 24h / 7d rule)
  const waits = project.summary?.waits ?? [];
  const staleWaits = project.summary?.staleWaits ?? [];

  // 5. Open PRs + handed off + latest merged
  const { rows: openPrs } = useMemo(() => prRows(project, [...projectLanes]), [project, projectLanes]);
  const handed = project.handedOff ?? [];
  const latestMerged = useMemo(
    () =>
      (project.prs ?? [])
        .filter((x) => x.state === "merged")
        .reduce<NonNullable<Projects[number]["prs"]>[number] | null>((best, pr) => (!best || pr.number > best.number ? pr : best), null),
    [project.prs],
  );

  const projectDeliverables = useMemo(
    () =>
      (deliverables ?? [])
        .filter((d) => d.project === project.slug && d.state !== "withdrawn")
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [deliverables, project.slug],
  );

  const canTalk = isLeadLive(project.lead);
  const busy = gate.lock !== null;
  const rankedItems = useMemo(() => [...items].sort((a, b) => compareUrgency(a, b, now)), [items, now]);
  const inspectById = (id: string) => {
    if (onInspectItem) return onInspectItem(id);
    const found = rankedItems.find((x) => x.id === id);
    if (found) openOwnerItem(found);
  };

  const needsCount = rankedItems.length + blockers.length;
  const needsSubtitle = formatNeedsYouMetrics(rankedItems, blockers.length);
  const waitsCount = waits.length + staleWaits.length;
  const waitsSubtitle = formatWaitsMetrics(waits, staleWaits);
  const prCount = openPrs.length + handed.length;
  const prSubtitle = formatOpenPrsMetrics(openPrs, handed.length);
  const deliverablesSubtitle = formatDeliverablesMetrics(projectDeliverables);
  const flowCount = Math.max(flow.threads.length, flow.lead?.outputs.length ?? 0, flow.resolvedCount);

  const needsSection =
    needsCount > 0 ? (
      <FoldSection
        projectSlug={project.slug}
        sectionId="needs"
        title="Needs you"
        icon={<Hand className="size-3" aria-hidden />}
        iconStatus="needs you"
        count={needsCount}
        subtitle={needsSubtitle}
        forceOpen={needsFirst}
        phone={phone}
        bar
        data-expand-section="needs"
      >
        {() =>
          inlineAsks ? (
            <div className="flex min-w-0 flex-col gap-1.5">
              {rankedItems.length > 0 ? (
                <InlineAsks items={rankedItems} now={now} busy={busy} after={after ?? (() => {})} onInspect={inspectById} />
              ) : null}
              {blockers.map((b, i) => (
                <div key={`blk-${i}`} className="pe-callout" data-expand-blocker={i} data-tone="bad">
                  <StatusBadge status="blocked" icon={<CircleAlert className="size-3 shrink-0" aria-hidden />}>
                    Blocked
                  </StatusBadge>
                  <span className="min-w-0 flex-1 font-medium text-foreground [overflow-wrap:anywhere]">{stripMarkdown(b)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex min-w-0 flex-col gap-1.5">
              {rankedItems.map((item) => {
                const title = stripMarkdown(item.kind === "card" ? item.card.title : item.title);
                const rec = stripMarkdown(itemRecommendation(item, now));
                const isCmd = item.kind === "action" && (item.action.action?.kind === "command" || item.action.action?.kind === "interactive");
                return (
                  <Button
                    key={item.id}
                    type="button"
                    variant="ghost"
                    className="pe-callout"
                    data-expand-need={item.id}
                    data-tone="warn"
                    onClick={() => openOwnerItem(item)}
                  >
                    <StatusBadge
                      status={item.kind === "review" ? "in review" : "needs you"}
                      icon={isCmd ? <Terminal className="size-3 shrink-0" aria-hidden /> : item.kind === "review" ? <PackageCheck className="size-3 shrink-0" aria-hidden /> : <Hand className="size-3 shrink-0" aria-hidden />}
                    >
                      {ITEM_KIND_LABEL[item.kind]}
                    </StatusBadge>
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">{title}</span>
                    {rec ? <span className="hidden min-w-0 max-w-52 shrink truncate text-xs text-muted-foreground md:inline">{rec}</span> : null}
                    <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground tabular-nums">{age(item.at, now)}</span>
                  </Button>
                );
              })}
              {blockers.map((b, i) => (
                <div key={`blk-${i}`} className="pe-callout" data-expand-blocker={i} data-tone="bad">
                  <StatusBadge status="blocked" icon={<CircleAlert className="size-3 shrink-0" aria-hidden />}>
                    Blocked
                  </StatusBadge>
                  <span className="min-w-0 flex-1 font-medium text-foreground [overflow-wrap:anywhere]">{stripMarkdown(b)}</span>
                </div>
              ))}
            </div>
          )
        }
      </FoldSection>
    ) : null;

  return (
    <div data-project-expand={project.slug} data-arm-root={inlineAsks ? "" : undefined}>
      <style href={styleHref("orch-project-expand", projectExpandCss)} precedence="default">
        {projectExpandCss}
      </style>

      {needsFirst ? needsSection : null}

      <section className={phone ? "pe-sec pe-now pe-now-flat" : "pe-sec pe-now"} data-expand-section="now" aria-label="Now">
        <div className="pe-head">
          <span className="pe-head-left">
            <span data-sec-icon={plan && plan.total > 0 && plan.done >= plan.total ? "running" : "building"} aria-hidden="true">
              <Activity className="size-3" aria-hidden />
            </span>
            <span>Now</span>
            {plan && plan.total > 0 ? (
              <Badge variant="secondary" className="pe-count tabular-nums">
                {plan.done}/{plan.total}
              </Badge>
            ) : null}
          </span>
          {nowAge ? <span className="pe-sub">{nowAge}</span> : null}
        </div>
        <p className="m-0 min-w-0 text-[13px] font-semibold leading-5 text-foreground [overflow-wrap:anywhere]">{stepHeadline}</p>
        {nowDetail && nowDetail !== stepHeadline ? (
          <p className="m-0 min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{nowDetail}</p>
        ) : null}
        {plan && plan.total > 0 && nowPct !== null ? (
          <div
            className="pe-progress-track"
            role="progressbar"
            aria-valuenow={plan.done}
            aria-valuemin={0}
            aria-valuemax={plan.total}
            aria-label={`${plan.done} of ${plan.total} steps done`}
            data-now-progress={`${plan.done}/${plan.total}`}
          >
            <div
              className="pe-progress-fill"
              data-complete={plan.done >= plan.total ? "true" : undefined}
              style={{ width: `${nowPct}%` }}
            />
          </div>
        ) : null}
      </section>

      <WorkstreamGroupedList slug={project.slug} workstreams={workstreams} liveIds={liveWorkstreamIds} phone={phone} onInspectItem={onInspectItem} onScope={onScope} scopes={scopes} />

      {needsFirst ? null : needsSection}

      <FoldSection
        projectSlug={project.slug}
        sectionId="thread-flow"
        title="Thread flow"
        icon={<GitFork className="size-3" aria-hidden />}
        iconStatus="planning"
        count={flowCount}
        badgeCount={flow.threads.length}
        subtitle={`${flow.threads.length} live${flow.resolvedCount > 0 ? ` · ${flow.resolvedCount} resolved` : ""}`}
        quiet={flow.threads.length === 0 && flow.resolvedCount === 0}
        phone={phone}
        bar
        data-expand-section="flow"
      >
        {() => <ThreadFlow model={flow} phone={phone} />}
      </FoldSection>

      {waitsCount > 0 ? (
        <FoldSection
          projectSlug={project.slug}
          sectionId="waits"
          title="Waiting on"
          icon={<Clock className="size-3" aria-hidden />}
          iconStatus="waiting"
          count={waitsCount}
          subtitle={waitsSubtitle}
          defaultOpen={false}
          phone={phone}
          bar
          data-expand-section="waits"
        >
          {() => (
            <>
              {waits.length > 0 ? (
                <div className="flex min-w-0 flex-col gap-1">
                  {waits.map((w, i) => {
                    const l = waitLine(w, now, cos);
                    return (
                      <div
                        key={`${w.kind}|${w.ref ?? i}`}
                        className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs"
                        data-wait-line={w.kind}
                        data-wait-source={w.source}
                      >
                        <span className="min-w-0 flex-1 text-foreground [overflow-wrap:anywhere]">
                          <span className="text-muted-foreground">Waiting on </span>
                          {l.text}
                          {l.note ? <strong className="font-semibold"> ({l.note})</strong> : null}
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">{l.tail}</span>
                      </div>
                    );
                  })}
                </div>
              ) : null}
              {staleWaits.length > 0 ? <FoldedStaleWaits staleWaits={staleWaits} now={now} cos={cos} projectSlug={project.slug} /> : null}
              <StaleWaitRule />
            </>
          )}
        </FoldSection>
      ) : null}

      <FoldSection
        projectSlug={project.slug}
        sectionId="prs"
        title="Open PRs"
        icon={<GitPullRequest className="size-3" aria-hidden />}
        iconStatus={prCount > 0 ? "in review" : "idle"}
        count={prCount}
        subtitle={prSubtitle}
        defaultOpen={false}
        quiet={prCount === 0}
        phone={phone}
        bar
        data-expand-section="prs"
      >
        {() => (
          <>
            {openPrs.length > 0 ? (
              <div className="flex min-w-0 flex-col gap-1">
                {openPrs.map((r) => {
                  const label = stripMarkdown(r.title ?? (r.waits[0] ? waitLine(r.waits[0], now, cos).text : "") ?? "");
                  return (
                    <Button
                      key={r.pr.url}
                      type="button"
                      variant="ghost"
                      className="pe-row"
                      data-expand-pr={r.pr.number}
                      onClick={() => openInBb(nav, { url: r.pr.url })}
                    >
                      <GitPullRequest className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="orch-mono shrink-0 text-xs font-semibold">#{r.pr.number}</span>
                      {label ? <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{label}</span> : <span className="flex-1" />}
                      {r.chips.length > 0 ? (
                        <span className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1">
                          {r.chips.map((c) => (
                            <StatusBadge key={c.word} status={statusForPrChip(c.word, c.tone)}>
                              {c.word}
                            </StatusBadge>
                          ))}
                        </span>
                      ) : null}
                    </Button>
                  );
                })}
              </div>
            ) : (
              <div className="pe-empty flex min-w-0 flex-wrap items-center justify-between gap-2">
                <span>No open PRs.</span>
                {latestMerged ? (
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    className="min-h-6 h-auto max-w-full gap-1.5 px-0 py-0.5 text-muted-foreground whitespace-normal [overflow-wrap:anywhere]"
                    data-expand-pr={latestMerged.number}
                    onClick={() => openInBb(nav, { url: latestMerged.url })}
                  >
                    <StatusBadge status="shipped" icon={<GitMerge className="size-3 shrink-0" aria-hidden />}>
                      merged
                    </StatusBadge>
                    <span>Latest merged: #{latestMerged.number}</span>
                  </Button>
                ) : null}
              </div>
            )}
            {handed.length > 0 ? (
              <div className="flex min-w-0 flex-col gap-1 pt-1">
                {handed.map((h) => (
                  <Button
                    key={`${h.pr}|${h.at}`}
                    type="button"
                    variant="ghost"
                    className="pe-row"
                    data-expand-handed={h.pr}
                    onClick={() => openInBb(nav, { url: h.pr })}
                  >
                    <GitPullRequest className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      #{h.pr.match(/\/pull\/(\d+)/)?.[1] ?? "PR"} · handed off to {waitWhoName(h.owner, cos)}
                    </span>
                    <StatusBadge status="waiting">handed off</StatusBadge>
                    <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground tabular-nums">{age(h.at, now)}</span>
                  </Button>
                ))}
              </div>
            ) : null}
          </>
        )}
      </FoldSection>

      {projectDeliverables.length > 0 ? (
        <FoldSection
          projectSlug={project.slug}
          sectionId="deliverable"
          title="Deliverables"
          icon={<PackageCheck className="size-3" aria-hidden />}
          iconStatus={projectDeliverables.some((d) => d.state === "review") ? "in review" : "shipped"}
          count={projectDeliverables.length}
          subtitle={deliverablesSubtitle}
          defaultOpen={false}
          phone={phone}
          bar
          data-expand-section="deliverable"
        >
          {() => (
            <div className="flex min-w-0 flex-col gap-1">
              {projectDeliverables.map((d) => {
                const delivState = statusForDeliverableState(d.state);
                const delivRev = shownRevision(d);
                const delivRevLabel = shownRevLabel(d);
                const delivProofs = !isPartial(d) ? (delivRev?.proof.length ?? 0) : 0;
                const delivMeta = [delivRevLabel, delivProofs ? `${delivProofs} ${delivProofs === 1 ? "proof" : "proofs"}` : null, `${age(d.updatedAt, now)} ago`].filter(Boolean).join(" · ");
                return (
                  <Button
                    key={d.id}
                    type="button"
                    variant="ghost"
                    className="pe-row items-start"
                    data-expand-deliverable={d.id}
                    onClick={() => {
                      if (onInspectItem) return onInspectItem(d.id);
                      openInBb(
                        nav,
                        panel("deliverables", `[data-deliverable="${d.id}"], [data-tree-key="d:${d.id}"]`, d.id),
                      );
                    }}
                  >
                    <PackageCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="min-w-0 max-w-full truncate text-xs font-medium text-foreground">{stripMarkdown(d.title)}</span>
                        <StatusBadge status={delivState.status}>
                          {delivState.label}
                        </StatusBadge>
                      </span>
                      {d.summary ? (
                        <span className="line-clamp-2 min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{stripMarkdown(d.summary)}</span>
                      ) : null}
                      {delivMeta ? <span className="min-w-0 text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">{delivMeta}</span> : null}
                    </span>
                  </Button>
                );
              })}
            </div>
          )}
        </FoldSection>
      ) : null}

      {canTalk && onTalk ? (
        <section className="pe-sec pe-talk" data-expand-section="talk" aria-label="Talk to lead">
          <div className="flex min-w-0 items-center justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-7 h-auto max-w-full py-1 whitespace-normal"
              data-expand-talk={project.slug}
              onClick={() => onTalk(project.slug)}
            >
              <MessageSquare className="size-3.5 shrink-0" aria-hidden />
              Talk to lead
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
});
