import { useRef, useState, type CSSProperties } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { ChevronRight, CircleAlert, Clock, GitMerge, GitPullRequest, PackageCheck, RotateCcw } from "lucide-react";
import type { Board, BoardTask, Deliverables, ProjectHistory, Projects } from "../contract.ts";
import { providerWord } from "../core/history.ts";
import { stripMarkdown } from "../core/owner.ts";
import type { Workstream, WorkstreamStage } from "../core/workstreams.ts";
import { waitWhoName } from "./command-center.ts";
import { KIND_TONES, ROLE_TONES, css } from "./palette.ts";
import { modelLabel, type Lane } from "./lanes.ts";
import { openInBb } from "./open-proof.ts";
import { panel } from "./refs.ts";
import { HairlineLoader, StatusBadge, statusBadgeCss, statusForFlowState, statusForPrChip, statusForStage } from "./status-badge.tsx";
import { styleHref } from "./style-href.ts";
import { motionCss, pickAmberBadgeIds, pickLiveHairlineKeys, pickLiveThreadDotKeys, pulseForState, useFoldPresence, useSettleIds, useSkeletonDelay } from "./motion.ts";
import { ThreadFlowSkeleton } from "./skeletons.tsx";
import { Button } from "./ui/button.tsx";

export type FlowState = "blocked" | "waiting" | "running" | "idle" | "done";

export interface FlowOutputNode {
  id: string;
  kind: "pr-open" | "pr-merged" | "pr-handed" | "deliverable";
  label: string;
  sub: string;
  tone: "merge" | "ok" | "warn" | "bad" | "asked" | "quiet";
  waiting: boolean;
  url?: string;
  deliverableId?: string;
}

export interface FlowThreadDep {
  toAddress: string;
  toNum: string;
  label: string;
  blocked: boolean;
}

export interface FlowThreadNode {
  address: string;
  num: string;
  threadId: string;
  title: string;
  tooltip: string | null;
  state: FlowState;
  stage?: WorkstreamStage;
  backTo?: boolean;
  waitLabel: string | null;
  model: string | null;
  outputs: FlowOutputNode[];
  threadDeps: FlowThreadDep[];
}

export interface FlowLeadNode {
  address: string;
  threadId: string;
  name?: string | null;
  state: FlowState;
  model: string | null;
  outputs: FlowOutputNode[];
}

export interface FlowResolvedNode {
  address: string;
  num: string;
  threadId: string;
  mergedPr: number | null;
}

export interface ThreadFlowModel {
  lead: FlowLeadNode | null;
  threads: FlowThreadNode[];
  resolvedCount: number;
  resolvedRecent: FlowResolvedNode[];
}

export const FLOW_DEFAULT_SHOWN = 8;
export const FLOW_IDLE_FOLD_MS = 24 * 3_600_000;

/** Clean a short thread/task title: strip markdown, parenthetical/bare git SHAs, and version+hash tokens. */
export function cleanNodeTitle(raw: string | null | undefined): string {
  if (!raw) return "";
  let s = stripMarkdown(raw).replace(/\s+/g, " ").trim();
  if (!s) return "";
  s = s.replace(/\bv?\d+\.\d+\.\d+\s*\([0-9a-f]{7,40}\)/gi, "");
  s = s.replace(/\s*\([0-9a-f]{7,40}\)/gi, "");
  s = s.replace(/\b(?:head|commit|sha|rev)\s+[0-9a-f]{7,40}\b/gi, "");
  s = s.replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/gi, "");
  s = s.replace(/\s*\(\s*\)/g, "");
  s = s.replace(/\s{2,}/g, " ").replace(/[\s,;:·—-]+$/g, "").replace(/^[\s,;:·—-]+/g, "").trim();
  return s;
}

function humanizeBranch(branch: string | null | undefined): string {
  if (!branch) return "";
  const base = branch.replace(/^[^/]+\//, "").replace(/-thr_[a-z0-9]+$/i, "");
  return cleanNodeTitle(base.replace(/[-_]+/g, " "));
}

const STATE_RANK: Record<FlowState, number> = { blocked: 0, waiting: 1, running: 2, idle: 3, done: 4 };
const STATE_LABEL: Record<FlowState, string> = { blocked: "blocked", waiting: "waiting", running: "running", idle: "idle", done: "done" };

const threadNumber = (address: string): string => {
  const m = /^thread:[^:]+:(\d+)$/.exec(address);
  return m ? `#${m[1]}` : address;
};

const prNumberFromUrl = (url: string): number | null => {
  const m = /\/pull\/(\d+)/.exec(url);
  return m ? Number(m[1]) : null;
};

function prStatusSub(pr: { state: string; checks: string | null; review: string | null; attention: string | null }): {
  sub: string;
  tone: FlowOutputNode["tone"];
  waiting: boolean;
} {
  if (pr.state === "merged") return { sub: "merged", tone: "merge", waiting: false };
  if (pr.state === "closed") return { sub: "closed", tone: "quiet", waiting: false };
  if (pr.checks === "failing" || pr.attention === "checks_failed") return { sub: "CI failing", tone: "bad", waiting: true };
  if (pr.attention === "conflicts") return { sub: "conflicts", tone: "bad", waiting: true };
  if (pr.attention === "changes_requested" || pr.review === "changes_requested") return { sub: "changes asked", tone: "bad", waiting: true };
  if (pr.attention === "review_requested" || pr.review === "review_required") return { sub: "in review", tone: "warn", waiting: true };
  if (pr.checks === "pending" || pr.checks === "running") return { sub: "CI running", tone: "warn", waiting: true };
  if (pr.attention === "ready_to_merge" || (pr.checks === "passing" && pr.review === "approved")) return { sub: "ready", tone: "ok", waiting: false };
  return { sub: "open", tone: "merge", waiting: false };
}

/** Builds a clean thread flow graph using only data the orchestrator already holds. */
export function buildThreadFlow({
  project,
  lanes,
  history,
  deliverables,
  watchers,
  boardTasks,
  workstreams,
  now = Date.now(),
  cos = "CoS",
}: {
  project: Projects[number];
  lanes: readonly Lane[];
  history?: ProjectHistory;
  deliverables?: Deliverables;
  watchers?: Board["watchers"];
  boardTasks?: readonly BoardTask[];
  workstreams?: readonly Workstream[];
  now?: number;
  cos?: string;
}): ThreadFlowModel {
  const liveLanes = lanes.filter((l) => l.state !== "released");
  const releasedThreadLanes = lanes.filter((l) => l.state === "released" && l.agent.role === "thread");
  const leadLane = liveLanes.find((l) => l.agent.role === "lead") ?? null;
  const threadLanes = liveLanes.filter((l) => l.agent.role === "thread");
  const candidateThreadSet = new Set(threadLanes.map((l) => l.agent.address));

  const taskTitleById = new Map<string, string>();
  const taskTitleByAddr = new Map<string, string>();
  const taskTitleByThread = new Map<string, string>();
  const taskTitleByPr = new Map<string, string>();
  const normUrl = (url: string) => url.replace(/\/+$/, "").toLowerCase();
  for (const t of boardTasks ?? []) {
    if (!t.title) continue;
    if (!taskTitleById.has(t.id)) taskTitleById.set(t.id, t.title);
    for (const th of t.threads) {
      if (!taskTitleByAddr.has(th.address)) taskTitleByAddr.set(th.address, t.title);
      if (!taskTitleByThread.has(th.threadId)) taskTitleByThread.set(th.threadId, t.title);
    }
    for (const p of t.prs) {
      const k = normUrl(p.url);
      if (!taskTitleByPr.has(k)) taskTitleByPr.set(k, t.title);
    }
  }
  const stepTitleById = new Map<string, string>();
  for (const s of project.status?.steps ?? []) {
    const id = (s as { id?: string }).id;
    if (id && s.title) stepTitleById.set(id, s.title);
  }

  const prMap = new Map<string, NonNullable<Projects[number]["prs"]>[number]>();
  for (const pr of project.prs ?? []) prMap.set(pr.url, pr);

  const histByAddr = new Map((history?.rows ?? []).map((r) => [r.address, r] as const));
  const depsByFrom = new Map<string, ProjectHistory["deps"]>();
  for (const d of history?.deps ?? []) {
    const list = depsByFrom.get(d.from);
    if (list) list.push(d);
    else depsByFrom.set(d.from, [d]);
  }
  const watcherByOwner = new Map<string, NonNullable<Board["watchers"]>["waits"]>();
  for (const w of watchers?.waits ?? []) {
    if (!w.ownerLive) continue;
    const list = watcherByOwner.get(w.owner);
    if (list) list.push(w);
    else watcherByOwner.set(w.owner, [w]);
  }

  const wsByAddr = new Map<string, Workstream>();
  for (const w of workstreams ?? []) {
    if (w.address && !wsByAddr.has(w.address)) wsByAddr.set(w.address, w);
  }

  const claimedPrUrls = new Set<string>();
  const staleIdleThreads: Array<FlowResolvedNode & { resolvedAt: number }> = [];
  const rawThreads: FlowThreadNode[] = [];

  for (const lane of threadLanes) {
    const a = lane.agent;
    const deps = depsByFrom.get(a.address) ?? [];
    const ownWatchers = watcherByOwner.get(a.address) ?? [];
    const histRow = histByAddr.get(a.address);

    const outputs: FlowOutputNode[] = [];
    const seenOut = new Set<string>();
    const pushPr = (url: string, fallbackNum: number | null, fallbackState = "open") => {
      if (seenOut.has(url)) return;
      seenOut.add(url);
      const pr = prMap.get(url);
      const num = pr?.number ?? fallbackNum ?? prNumberFromUrl(url);
      const st = pr ? pr.state : fallbackState;
      const meta = pr
        ? prStatusSub(pr)
        : st === "merged"
          ? { sub: "merged", tone: "merge" as const, waiting: false }
          : { sub: st, tone: "merge" as const, waiting: false };
      const watch = ownWatchers.find((w) => w.prUrl === url);
      outputs.push({
        id: `pr:${url}`,
        kind: st === "merged" ? "pr-merged" : "pr-open",
        label: num ? `#${num}` : "PR",
        sub: watch ? `waits: ${watch.when}` : meta.sub,
        tone: watch && meta.tone === "merge" ? "warn" : meta.tone,
        waiting: meta.waiting || !!watch,
        url,
      });
    };

    if (a.pr?.url) pushPr(a.pr.url, a.pr.number, a.pr.state ?? "open");
    for (const hp of histRow?.prs ?? []) {
      if (hp.state === "open" || hp.state === "merged") pushPr(hp.url, hp.number, hp.state);
    }
    for (const w of ownWatchers) {
      if (w.prUrl) pushPr(w.prUrl, prNumberFromUrl(w.prUrl), "open");
    }

    const threadDeps: FlowThreadDep[] = [];
    const seenDep = new Set<string>();
    let waitLabel: string | null = null;
    let hasBlockingDep = false;
    let hasWaitingDep = false;

    for (const d of deps) {
      if (d.on !== a.address && candidateThreadSet.has(d.on) && !seenDep.has(d.on)) {
        seenDep.add(d.on);
        threadDeps.push({
          toAddress: d.on,
          toNum: threadNumber(d.on),
          label: stripMarkdown(d.label),
          blocked: d.block,
        });
      }
      if (d.block) hasBlockingDep = true;
      else hasWaitingDep = true;
      if (!waitLabel) {
        if (d.on === "owner") waitLabel = "needs you";
        else if (candidateThreadSet.has(d.on)) waitLabel = `waits on ${threadNumber(d.on)}`;
        else if (d.kind === "ci") waitLabel = "CI";
        else if (d.kind === "review") waitLabel = "review";
        else if (d.kind === "pr") waitLabel = "PR";
        else if (d.kind === "reply") waitLabel = "waiting on reply";
      }
    }

    if (lane.wait?.on === "owner" && !waitLabel) waitLabel = "needs you";
    if (!waitLabel && outputs.some((o) => o.waiting)) {
      waitLabel = outputs.find((o) => o.waiting)?.sub ?? "waiting";
    }

    const isBlocked =
      lane.state === "blocked" ||
      a.status === "error" ||
      hasBlockingDep ||
      outputs.some((o) => o.tone === "bad");
    const isWaiting = !isBlocked && (lane.wait !== null || hasWaitingDep || ownWatchers.length > 0 || outputs.some((o) => o.waiting));
    const state: FlowState = isBlocked ? "blocked" : isWaiting ? "waiting" : lane.state === "working" ? "running" : "idle";

    const num = threadNumber(a.address);
    const idleSince = lane.since ?? a.idleAt ?? a.lastReportAt ?? null;
    if (state === "idle" && idleSince !== null && now - idleSince >= FLOW_IDLE_FOLD_MS) {
      const mergedPr =
        (a.pr?.state === "merged" ? a.pr.number : null) ??
        histRow?.prs.find((p) => p.state === "merged")?.number ??
        null;
      staleIdleThreads.push({
        address: a.address,
        num,
        threadId: a.threadId,
        mergedPr,
        resolvedAt: idleSince,
      });
      continue;
    }

    for (const out of outputs) {
      if (out.url) claimedPrUrls.add(out.url);
    }

    const ws = wsByAddr.get(a.address);
    const prTaskTitle = outputs.map((o) => (o.url ? taskTitleByPr.get(normUrl(o.url)) : undefined)).find(Boolean) ?? null;
    const stepTitle = a.taskId ? (taskTitleById.get(a.taskId) ?? stepTitleById.get(a.taskId) ?? null) : null;
    const taskTitle =
      ws?.taskTitle ??
      taskTitleByThread.get(a.threadId) ??
      taskTitleByAddr.get(a.address) ??
      stepTitle ??
      prTaskTitle ??
      a.scopeTask?.name ??
      null;
    const candidateTitles = [a.title, taskTitle, humanizeBranch(a.branch)];
    let title = "";
    for (const cand of candidateTitles) {
      const cleaned = cleanNodeTitle(cand);
      if (cleaned && cleaned !== num && cleaned !== a.address) {
        title = cleaned;
        break;
      }
    }
    const reportNote = a.lastReport ? stripMarkdown(a.lastReport) : "";
    const tooltip = title && reportNote ? `${title} — ${reportNote}` : reportNote || title || null;

    const histProvider = histRow?.holders[histRow.holders.length - 1]?.provider ?? null;
    const model =
      lane.model ??
      modelLabel(a.model, a.provider ?? histProvider) ??
      (histProvider ? providerWord(histProvider) : null);

    rawThreads.push({
      address: a.address,
      num,
      threadId: a.threadId,
      title,
      tooltip,
      state,
      ...(ws ? { stage: ws.stage, backTo: ws.backTo } : {}),
      waitLabel: state === "blocked" || state === "waiting" ? waitLabel : null,
      model,
      outputs,
      threadDeps,
    });
  }

  const liveThreadSet = new Set(rawThreads.map((t) => t.address));
  const threads: FlowThreadNode[] = rawThreads.map((t) => ({
    ...t,
    threadDeps: t.threadDeps.filter((d) => liveThreadSet.has(d.toAddress)),
  }));

  threads.sort((a, b) => {
    const sr = STATE_RANK[a.state] - STATE_RANK[b.state];
    if (sr !== 0) return sr;
    const na = Number(a.num.replace("#", "")) || 0;
    const nb = Number(b.num.replace("#", "")) || 0;
    return nb - na;
  });

  // Lead-owned outputs: open PRs not linked to a live thread, handed-off PRs, or latest deliverable
  const leadOutputs: FlowOutputNode[] = [];
  for (const pr of project.prs ?? []) {
    if (pr.state !== "open" || claimedPrUrls.has(pr.url)) continue;
    claimedPrUrls.add(pr.url);
    const meta = prStatusSub(pr);
    leadOutputs.push({
      id: `pr:${pr.url}`,
      kind: "pr-open",
      label: `#${pr.number}`,
      sub: meta.sub,
      tone: meta.tone,
      waiting: meta.waiting,
      url: pr.url,
    });
  }
  for (const ho of project.handedOff ?? []) {
    if (claimedPrUrls.has(ho.pr)) continue;
    claimedPrUrls.add(ho.pr);
    const num = prNumberFromUrl(ho.pr);
    leadOutputs.push({
      id: `ho:${ho.pr}`,
      kind: "pr-handed",
      label: num ? `#${num}` : "PR",
      sub: `handed to ${waitWhoName(ho.owner, cos)}`,
      tone: "quiet",
      waiting: false,
      url: ho.pr,
    });
  }
  const latestDeliverable =
    (deliverables ?? [])
      .filter((d) => d.project === project.slug && d.state !== "withdrawn")
      .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
  if (latestDeliverable) {
    const tone: FlowOutputNode["tone"] =
      latestDeliverable.state === "review"
        ? "asked"
        : latestDeliverable.state === "approved"
          ? "ok"
          : latestDeliverable.state === "changes"
            ? "warn"
            : "quiet";
    leadOutputs.push({
      id: `del:${latestDeliverable.id}`,
      kind: "deliverable",
      label: stripMarkdown(latestDeliverable.title),
      sub: latestDeliverable.state === "review" ? "In review" : latestDeliverable.state === "approved" ? "Approved" : latestDeliverable.state === "changes" ? "Changes" : latestDeliverable.state,
      tone,
      waiting: latestDeliverable.state === "review",
      deliverableId: latestDeliverable.id,
    });
  }

  const leadName = leadLane?.agent.persona?.name ?? project.lead?.persona?.name ?? null;
  const leadHistProvider = leadLane ? (histByAddr.get(leadLane.agent.address)?.holders.at(-1)?.provider ?? null) : null;
  const leadModel = leadLane
    ? (leadLane.model ??
      modelLabel(leadLane.agent.model, leadLane.agent.provider ?? leadHistProvider) ??
      (leadHistProvider ? providerWord(leadHistProvider) : null))
    : null;
  const leadInfo = leadLane
    ? {
        address: leadLane.agent.address,
        threadId: leadLane.agent.threadId,
        name: leadName,
        state: (leadLane.state === "blocked"
          ? "blocked"
          : leadLane.state === "working"
            ? "running"
            : leadLane.wait
              ? "waiting"
              : "idle") as FlowState,
        model: leadModel,
        outputs: leadOutputs,
      }
    : project.lead
      ? {
          address: project.lead.address,
          threadId: project.lead.threadId,
          name: leadName,
          state: (project.lead.status === "active" ? "running" : project.lead.status === "error" ? "blocked" : "idle") as FlowState,
          model: null,
          outputs: leadOutputs,
        }
      : null;

  const resolvedMap = new Map<string, FlowResolvedNode & { resolvedAt: number }>();
  for (const r of (history?.rows ?? []).filter((x) => x.role === "thread" && !x.live)) {
    const lastHolder = r.holders[r.holders.length - 1];
    const mergedPr = r.prs.find((p) => p.state === "merged")?.number ?? null;
    let resolveMarkAt: number | null = null;
    for (let i = r.marks.length - 1; i >= 0; i--) {
      if (r.marks[i]!.kind === "resolve") {
        resolveMarkAt = r.marks[i]!.at;
        break;
      }
    }
    const lastSegTo = lastHolder?.segments.length ? lastHolder.segments[lastHolder.segments.length - 1]!.to : null;
    const resolvedAt = resolveMarkAt ?? lastHolder?.to ?? lastSegTo ?? lastHolder?.from ?? 0;
    resolvedMap.set(r.address, {
      address: r.address,
      num: threadNumber(r.address),
      threadId: lastHolder?.threadId ?? "",
      mergedPr,
      resolvedAt,
    });
  }
  for (const l of releasedThreadLanes) {
    if (resolvedMap.has(l.agent.address)) continue;
    resolvedMap.set(l.agent.address, {
      address: l.agent.address,
      num: threadNumber(l.agent.address),
      threadId: l.agent.threadId,
      mergedPr: l.agent.pr?.state === "merged" ? l.agent.pr.number : null,
      resolvedAt: l.agent.idleAt ?? l.agent.lastReportAt ?? 0,
    });
  }
  for (const s of staleIdleThreads) {
    if (resolvedMap.has(s.address)) continue;
    resolvedMap.set(s.address, s);
  }
  const allResolved = [...resolvedMap.values()].sort(
    (a, b) => b.resolvedAt - a.resolvedAt || (Number(b.num.replace("#", "")) || 0) - (Number(a.num.replace("#", "")) || 0),
  );
  const resolvedRecent: FlowResolvedNode[] = allResolved.slice(0, 6).map(({ resolvedAt: _at, ...node }) => node);

  return {
    lead: leadInfo,
    threads,
    resolvedCount: allResolved.length,
    resolvedRecent,
  };
}

export const threadFlowCss = `
[data-thread-flow] {
  container-type: inline-size;
  container-name: tflow;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
  --tf-done: ${css(KIND_TONES.done)};
  --tf-lead: ${css(ROLE_TONES.lead)};
  --tf-asked: ${css(KIND_TONES.asked)};
  --tf-merge: ${css(KIND_TONES.merge)};
  --tf-alarm: ${css(KIND_TONES.alarm)};
}
[data-thread-flow] .tf-shell {
  display: grid;
  grid-template-columns: minmax(108px, 128px) 26px minmax(0, 1fr);
  align-items: stretch;
  min-width: 0;
}
[data-thread-flow] .tf-lead-col {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
}
[data-thread-flow] .tf-fan-col {
  position: relative;
  min-width: 0;
}
[data-thread-flow] .tf-fan-svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}
[data-thread-flow] .tf-rows-wrap {
  position: relative;
  display: flex;
  min-width: 0;
}
[data-thread-flow] .tf-dep-gutter {
  width: 18px;
  flex: none;
  position: relative;
}
[data-thread-flow] .tf-rows {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
}
[data-thread-flow] .tf-row {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) 28px minmax(0, 1fr);
  align-items: center;
  min-width: 0;
}
[data-thread-flow] .tf-row[data-no-out="true"] {
  grid-template-columns: minmax(0, 1fr);
}
[data-thread-flow] .tf-v-line {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
  min-width: 0;
  width: 100%;
}
[data-thread-flow] .tf-node {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: center;
  gap: 3px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 40px;
  height: auto;
  padding: 6px 9px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--foreground) 2.5%, var(--background));
  text-align: start;
  font-weight: 400;
  white-space: normal;
}
[data-thread-flow] .tf-node:hover {
  background: color-mix(in srgb, var(--foreground) 6%, var(--background));
}
[data-thread-flow] .tf-node[data-state="blocked"] {
  border-color: color-mix(in oklch, var(--orch-danger) 48%, transparent);
  background: color-mix(in oklch, var(--orch-danger) 10%, var(--background));
}
[data-thread-flow] .tf-node[data-state="waiting"] {
  border-color: color-mix(in oklch, var(--warning-text) 42%, transparent);
  background: color-mix(in oklch, var(--warning-text) 8%, var(--background));
}
[data-thread-flow] .tf-node[data-state="running"] {
  border-color: color-mix(in srgb, var(--tf-done) 38%, transparent);
}
[data-thread-flow] .tf-node-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 6px;
  width: 100%;
  min-width: 0;
}
[data-thread-flow] .tf-state-col {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  margin-left: auto;
  min-width: 78px;
  flex: none;
}
[data-thread-flow] .tf-out-badge {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  margin-left: auto;
  min-width: min(104px, 100%);
  max-width: 100%;
  flex: 0 1 auto;
}
[data-thread-flow] .tf-node-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  flex: 1 1 auto;
}
[data-thread-flow] .tf-node-head[data-has-title="true"] {
  min-width: min(224px, 100%);
  flex: 1 1 224px;
}
[data-thread-flow] .tf-node-title {
  min-width: 0;
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  color: var(--foreground);
}
[data-thread-flow] .tf-node-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 6px;
  min-width: 0;
  font-size: 11px;
  line-height: 15px;
  color: var(--muted-foreground);
}
[data-thread-flow] .tf-model {
  display: inline-flex;
  align-items: center;
  min-height: 20px;
  font-size: 11px;
  line-height: 18px;
  font-weight: 500;
  padding: 0 6px;
  border-radius: 9999px;
  background: color-mix(in srgb, var(--foreground) 7%, transparent);
  color: var(--muted-foreground);
  max-width: 100%;
  overflow-wrap: anywhere;
}
[data-thread-flow] .tf-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: none;
  background: var(--muted-foreground);
  opacity: 0.55;
}
[data-thread-flow] .tf-dot[data-state="running"] { background: var(--sb-running); opacity: 1; }
[data-thread-flow] .tf-dot[data-state="waiting"] { background: var(--sb-waiting); opacity: 1; }
[data-thread-flow] .tf-dot[data-state="blocked"] { background: var(--sb-blocked); opacity: 1; }
[data-thread-flow] .tf-edge-col {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
}
[data-thread-flow] .tf-out-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
[data-thread-flow] .tf-out-btn {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 6px;
  flex-shrink: 1;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 32px;
  height: auto;
  padding: 4px 8px;
  border-radius: 7px;
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--foreground) 2%, var(--background));
  font-size: 12px;
  line-height: 16px;
  font-weight: 400;
  text-align: start;
  white-space: normal;
}
[data-thread-flow] .tf-out-main {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: min(64px, 100%);
  max-width: 100%;
  flex: 1 1 68px;
}
[data-thread-flow] .tf-out-btn[data-tone="merge"] {
  border-color: color-mix(in srgb, var(--tf-merge) 35%, transparent);
  background: color-mix(in srgb, var(--tf-merge) 10%, var(--background));
}
[data-thread-flow] .tf-out-btn[data-tone="ok"] {
  border-color: color-mix(in srgb, var(--tf-done) 35%, transparent);
  background: color-mix(in srgb, var(--tf-done) 9%, var(--background));
}
[data-thread-flow] .tf-out-btn[data-tone="warn"] {
  border-color: color-mix(in oklch, var(--warning-text) 35%, transparent);
  background: color-mix(in oklch, var(--warning-text) 9%, var(--background));
}
[data-thread-flow] .tf-out-btn[data-tone="bad"] {
  border-color: color-mix(in oklch, var(--orch-danger) 40%, transparent);
  background: color-mix(in oklch, var(--orch-danger) 10%, var(--background));
}
[data-thread-flow] .tf-out-btn[data-tone="asked"] {
  border-color: color-mix(in srgb, var(--tf-asked) 35%, transparent);
  background: color-mix(in srgb, var(--tf-asked) 10%, var(--background));
}
[data-thread-flow] .tf-v-rail,
[data-thread-flow] .tf-v-elbow {
  display: none;
}
[data-thread-flow] .tf-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  min-width: 0;
}
@container tflow (max-width: 579px) {
  [data-thread-flow] .tf-shell {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  [data-thread-flow] .tf-fan-col,
  [data-thread-flow] .tf-dep-gutter,
  [data-thread-flow] .tf-edge-col {
    display: none;
  }
  [data-thread-flow] .tf-row {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
  }
  [data-thread-flow] .tf-v-line {
    grid-template-columns: 18px minmax(0, 1fr);
    align-items: stretch;
    gap: 0;
  }
  [data-thread-flow] .tf-v-rail {
    position: relative;
    display: block;
    width: 18px;
    min-height: 100%;
    overflow: visible;
  }
  [data-thread-flow] .tf-v-elbow {
    position: absolute;
    inset: 0;
    display: block;
    width: 18px;
    height: 100%;
    overflow: visible;
    color: var(--border);
  }
  [data-thread-flow] .tf-out-col {
    padding-left: 18px;
  }
}
[data-thread-flow][data-phone="true"] .tf-node,
[data-thread-flow][data-phone="true"] .tf-out-btn {
  border: 0;
  border-radius: 0;
  background: transparent;
  min-height: 44px;
  padding: 6px 4px;
}
[data-thread-flow][data-phone="true"] .tf-foot-btn {
  min-height: 44px;
}
[data-thread-flow][data-phone="true"] .tf-node[data-state="blocked"] {
  background: color-mix(in oklch, var(--orch-danger) 10%, transparent);
}
[data-thread-flow][data-phone="true"] .tf-node[data-state="waiting"] {
  background: color-mix(in oklch, var(--warning-text) 8%, transparent);
}
@media (pointer: coarse) {
  [data-thread-flow] .tf-node,
  [data-thread-flow] .tf-out-btn,
  [data-thread-flow] .tf-foot-btn {
    min-height: 44px;
  }
}
`;

function edgeStroke(state: FlowState): string {
  if (state === "blocked") return "var(--orch-danger)";
  if (state === "waiting") return "var(--warning-text)";
  if (state === "running") return "var(--tf-done)";
  return "var(--border)";
}

function outputStroke(out: FlowOutputNode): string {
  if (out.tone === "bad") return "var(--orch-danger)";
  if (out.tone === "warn") return "var(--warning-text)";
  if (out.tone === "merge") return "var(--tf-merge)";
  if (out.tone === "ok") return "var(--tf-done)";
  if (out.tone === "asked") return "var(--tf-asked)";
  return "var(--border)";
}

function outputStatus(out: FlowOutputNode) {
  return out.kind === "deliverable"
    ? out.sub.toLowerCase().includes("review")
      ? "in review"
      : out.sub.toLowerCase().includes("approved")
        ? "shipped"
        : out.sub.toLowerCase().includes("changes")
          ? "blocked"
          : "idle"
    : statusForPrChip(out.sub, out.tone);
}

function OutputButton({ out, pulseAmber = false, ciLive = false, settling = false }: { out: FlowOutputNode; pulseAmber?: boolean; ciLive?: boolean; settling?: boolean }) {
  const nav = useBbNavigate();
  const onClick = () => {
    if (out.url) openInBb(nav, { url: out.url });
    else if (out.deliverableId)
      openInBb(nav, panel("deliverables", `[data-deliverable="${out.deliverableId}"], [data-tree-key="d:${out.deliverableId}"]`, out.deliverableId));
  };
  const icon =
    out.kind === "pr-merged" ? (
      <GitMerge className="size-3.5 shrink-0" style={{ color: "var(--tf-merge)" }} aria-hidden />
    ) : out.kind === "deliverable" ? (
      <PackageCheck className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    ) : (
      <GitPullRequest className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
    );
  const outStatus = outputStatus(out);
  return (
    <Button
      type="button"
      variant="ghost"
      className="tf-out-btn"
      data-flow-node={out.kind}
      data-flow-output={out.id}
      data-tone={out.tone}
      data-settle={settling ? "row" : undefined}
      onClick={onClick}
    >
      <span className="tf-out-main">
        {icon}
        <span className="min-w-0 flex-1 truncate font-medium text-foreground" title={out.label}>
          {out.label}
        </span>
      </span>
      <span className="tf-out-badge">
        <StatusBadge
          status={outStatus}
          className="min-w-0 max-w-full shrink"
          labelClassName="min-w-0 truncate"
          title={out.sub}
          data-pulse={pulseAmber && pulseForState(outStatus) === "amber" ? "amber" : undefined}
          data-bar-live={!(pulseAmber && pulseForState(outStatus) === "amber") && ciLive ? "" : undefined}
          data-settle={settling ? "badge" : undefined}
        >
          {out.sub}
        </StatusBadge>
      </span>
    </Button>
  );
}

export function ThreadFlow({
  model,
  phone = false,
  loading = false,
  expectedRows,
}: {
  model: ThreadFlowModel;
  phone?: boolean;
  loading?: boolean;
  expectedRows?: number;
}) {
  const nav = useBbNavigate();
  const [showAll, setShowAll] = useState(false);
  const [showAllOutputs, setShowAllOutputs] = useState(false);
  const [showResolved, setShowResolved] = useState(false);
  const { show: showFlowSkeleton, reveal: revealFlow } = useSkeletonDelay(loading);
  const rootRef = useRef<HTMLDivElement>(null);
  const resolvedFoldRef = useRef<HTMLDivElement>(null);
  const resolvedFold = useFoldPresence(showResolved && model.resolvedRecent.length > 0, resolvedFoldRef, { phone });

  const visibleThreads = showAll ? model.threads : model.threads.slice(0, FLOW_DEFAULT_SHOWN);
  const liveDots = pickLiveThreadDotKeys(model.lead?.state === "running", visibleThreads, phone);
  const hiddenCount = Math.max(0, model.threads.length - visibleThreads.length);
  const leadOutputs = model.lead?.outputs ?? [];
  const visibleLeadOutputs = showAllOutputs ? leadOutputs : leadOutputs.slice(0, FLOW_DEFAULT_SHOWN);
  const settlingIds = useSettleIds(
    [
      ...(model.lead ? [{ id: "lead", state: model.lead.state }] : []),
      ...visibleThreads.map((t) => ({ id: `thread:${t.address}`, state: t.state })),
      ...visibleThreads.flatMap((t) =>
        t.outputs.map((o) => ({ id: `out:${t.address}:${o.id}`, state: o.kind === "pr-merged" ? "merged" : o.sub })),
      ),
      ...visibleLeadOutputs.map((o) => ({ id: `lead-out:${o.id}`, state: o.kind === "pr-merged" ? "merged" : o.sub })),
    ],
    rootRef,
    { phone },
  );
  const liveCiOutputs = pickLiveHairlineKeys(
    [...visibleThreads.flatMap((t) => t.outputs), ...visibleLeadOutputs]
      .filter((o) => o.sub === "CI running")
      .map((o) => o.id),
    phone,
  );
  const hiddenOutputsCount = Math.max(0, leadOutputs.length - visibleLeadOutputs.length);
  const hasLeadOutputs = leadOutputs.length > 0;
  const amberBadges = pickAmberBadgeIds(
    [
      ...(model.lead ? [{ id: "lead", status: statusForFlowState(model.lead.state), priority: 3 }] : []),
      ...visibleThreads.map((t) => ({ id: t.address, status: statusForFlowState(t.state), priority: 2 })),
      ...visibleThreads.flatMap((t) => t.outputs.map((o) => ({ id: `out:${t.address}:${o.id}`, status: outputStatus(o), priority: 1 }))),
      ...visibleLeadOutputs.map((o) => ({ id: `lead-out:${o.id}`, status: outputStatus(o), priority: 1 })),
    ],
    phone,
  );

  const totalRows = visibleThreads.length;
  const rowIndex = new Map(visibleThreads.map((t, i) => [t.address, i] as const));

  const depArcs: Array<{ fromIdx: number; toIdx: number; blocked: boolean }> = [];
  for (let i = 0; i < visibleThreads.length; i++) {
    for (const d of visibleThreads[i]!.threadDeps) {
      const targetIdx = rowIndex.get(d.toAddress);
      if (targetIdx !== undefined && targetIdx !== i) {
        depArcs.push({ fromIdx: i, toIdx: targetIdx, blocked: d.blocked });
      }
    }
  }

  const rowPct = (i: number) => (totalRows <= 1 ? 50 : ((i + 0.5) / totalRows) * 100);
  const anyRowHasOutput = visibleThreads.some((t) => t.outputs.length > 0);
  const styleText = motionCss + statusBadgeCss + threadFlowCss;

  return (
    <div ref={rootRef} data-thread-flow="" data-phone={phone ? "true" : undefined} className="min-w-0">
      <style href={styleHref("orch-thread-flow", styleText)} precedence="default">
        {styleText}
      </style>

      {showFlowSkeleton ? (
        <ThreadFlowSkeleton rows={expectedRows ?? Math.max(model.threads.length, 2)} phone={phone} delayMs={0} />
      ) : totalRows === 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-skeleton-reveal={revealFlow ? "" : undefined}>
          {model.lead ? (
            <Button
              type="button"
              variant="ghost"
              className="tf-node w-auto"
              data-flow-node="lead"
              data-state={model.lead.state}
              data-settle={settlingIds.has("lead") ? "row" : undefined}
              onClick={() => nav.toThread(model.lead!.threadId)}
            >
              {liveDots.has("lead") ? <HairlineLoader tone="running" /> : null}
              <span className="tf-node-top">
                <span className="tf-node-head">
                  <span className="tf-dot" data-state={model.lead.state} data-live={liveDots.has("lead") ? "" : undefined} aria-hidden />
                  <span className="text-xs font-semibold text-foreground">Lead</span>
                </span>
                {model.lead.model ? (
                  <span className="tf-model" data-flow-model={model.lead.model}>
                    {model.lead.model}
                  </span>
                ) : null}
                <span className="tf-state-col">
                  <StatusBadge
                    status={statusForFlowState(model.lead.state)}
                    data-pulse={amberBadges.has("lead") ? "amber" : undefined}
                    data-settle={settlingIds.has("lead") ? "badge" : undefined}
                  >
                    {STATE_LABEL[model.lead.state]}
                  </StatusBadge>
                </span>
              </span>
            </Button>
          ) : null}
          <span className="text-xs text-muted-foreground opacity-75">No live threads.</span>
        </div>
      ) : (
        <div className="tf-shell" data-skeleton-reveal={revealFlow ? "" : undefined}>
          <div className="tf-lead-col">
            {model.lead ? (
              <Button
                type="button"
                variant="ghost"
                className="tf-node"
                data-flow-node="lead"
                data-state={model.lead.state}
                data-settle={settlingIds.has("lead") ? "row" : undefined}
                onClick={() => nav.toThread(model.lead!.threadId)}
              >
                {liveDots.has("lead") ? <HairlineLoader tone="running" /> : null}
                <span className="tf-node-top">
                  <span className="tf-node-head">
                    <span className="tf-dot" data-state={model.lead.state} data-live={liveDots.has("lead") ? "" : undefined} aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-xs font-semibold text-foreground">Lead</span>
                  </span>
                </span>
                <span className="tf-node-meta">
                  <StatusBadge
                    status={statusForFlowState(model.lead.state)}
                    data-pulse={amberBadges.has("lead") ? "amber" : undefined}
                    data-settle={settlingIds.has("lead") ? "badge" : undefined}
                  >
                    {STATE_LABEL[model.lead.state]}
                  </StatusBadge>
                  {model.lead.model ? (
                    <span className="tf-model" data-flow-model={model.lead.model}>
                      {model.lead.model}
                    </span>
                  ) : null}
                </span>
              </Button>
            ) : (
              <div className="tf-node" data-state="idle">
                <span className="text-xs text-muted-foreground">No lead</span>
              </div>
            )}
          </div>

          <div className="tf-fan-col" aria-hidden="true">
            <svg className="tf-fan-svg" viewBox="0 0 26 100" preserveAspectRatio="none">
              {visibleThreads.map((t, i) => {
                const y = rowPct(i);
                const stroke = edgeStroke(t.state);
                const dashed = t.state === "waiting" ? "3 2" : undefined;
                return (
                  <path
                    key={t.address}
                    data-flow-edge="lead-thread"
                    d={`M 0 50 C 13 50, 13 ${y}, 26 ${y}`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={t.state === "blocked" || t.state === "waiting" ? 1.75 : 1.25}
                    strokeDasharray={dashed}
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </svg>
          </div>

          <div className="tf-rows-wrap">
            {depArcs.length > 0 ? (
              <div className="tf-dep-gutter" aria-hidden="true">
                <svg className="tf-fan-svg" viewBox="0 0 18 100" preserveAspectRatio="none">
                  {depArcs.map((arc, idx) => {
                    const y1 = rowPct(arc.fromIdx);
                    const y2 = rowPct(arc.toIdx);
                    const stroke = arc.blocked ? "var(--orch-danger)" : "var(--warning-text)";
                    return (
                      <g key={`${arc.fromIdx}-${arc.toIdx}-${idx}`} data-flow-edge="thread-dep">
                        <path
                          d={`M 18 ${y1} C 3 ${y1}, 3 ${y2}, 16 ${y2}`}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={1.5}
                          strokeDasharray="3 2"
                          vectorEffect="non-scaling-stroke"
                        />
                        <circle cx={16} cy={y2} r={2} fill={stroke} />
                      </g>
                    );
                  })}
                </svg>
              </div>
            ) : null}

            <div className="tf-rows">
              {visibleThreads.map((t, idx) => (
                <div key={t.address} className="tf-row" data-no-out={!anyRowHasOutput ? "true" : undefined} data-flow-row={t.address}>
                  <div className="tf-v-line">
                    <span className="tf-v-rail" aria-hidden="true">
                      <svg className="tf-v-elbow" width={18} aria-hidden="true">
                        <line x1={6} y1={-6} x2={6} y2={idx === visibleThreads.length - 1 ? "50%" : "100%"} stroke="currentColor" strokeWidth={1.5} />
                        <svg x="0" y="50%" width={18} height="1" overflow="visible">
                          <path d="M 6 -6 Q 6 0 12 0 L 18 0" fill="none" stroke="currentColor" strokeWidth={1.5} />
                        </svg>
                      </svg>
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      className="tf-node flex-1"
                      data-flow-node="thread"
                      data-flow-thread={t.address}
                      data-state={t.state}
                      data-settle={settlingIds.has(`thread:${t.address}`) ? "row" : undefined}
                      title={t.tooltip ?? undefined}
                      onClick={() => nav.toThread(t.threadId)}
                    >
                      {liveDots.has(t.address) ? <HairlineLoader tone="running" /> : null}
                      <span className="tf-node-top">
                        <span className="tf-node-head" data-has-title={t.title ? "true" : undefined}>
                          <span className="tf-dot" data-state={t.state} data-live={liveDots.has(t.address) ? "" : undefined} aria-hidden />
                          <span className="orch-mono shrink-0 text-xs font-semibold text-foreground">{t.num}</span>
                          {t.title ? (
                            <span className="tf-node-title" title={t.title}>
                              {t.title}
                            </span>
                          ) : null}
                        </span>
                        <span className="tf-state-col">
                          <StatusBadge
                            status={statusForFlowState(t.state)}
                            className="shrink-0"
                            data-pulse={amberBadges.has(t.address) ? "amber" : undefined}
                            data-settle={settlingIds.has(`thread:${t.address}`) ? "badge" : undefined}
                          >
                            {STATE_LABEL[t.state]}
                          </StatusBadge>
                        </span>
                      </span>
                      {t.stage || t.model || t.waitLabel || t.threadDeps.length > 0 ? (
                        <span className="tf-node-meta">
                          {t.stage ? (
                            <StatusBadge
                              status={statusForStage(t.stage)}
                              icon={t.backTo ? <RotateCcw className="size-3 shrink-0" aria-hidden /> : undefined}
                              data-flow-stage={t.stage}
                            >
                              {t.backTo ? `back to ${t.stage}` : t.stage}
                            </StatusBadge>
                          ) : null}
                          {t.model ? (
                            <span className="tf-model" data-flow-model={t.model}>
                              {t.model}
                            </span>
                          ) : null}
                          {t.waitLabel ? (
                            <span
                              className="inline-flex items-center gap-1 font-medium"
                              style={{ color: t.state === "blocked" ? "var(--tf-alarm)" : "var(--warning-text)" } as CSSProperties}
                            >
                              {t.state === "blocked" ? (
                                <CircleAlert className="size-3 shrink-0" aria-hidden />
                              ) : (
                                <Clock className="size-3 shrink-0" aria-hidden />
                              )}
                              <span className="[overflow-wrap:anywhere]">{t.waitLabel}</span>
                            </span>
                          ) : null}
                          {t.threadDeps.map((d) => (
                            <span
                              key={d.toAddress}
                              className="inline-flex items-center gap-1 font-medium"
                              style={{ color: d.blocked ? "var(--tf-alarm)" : "var(--warning-text)" } as CSSProperties}
                            >
                              ↳ waits on {d.toNum}
                            </span>
                          ))}
                        </span>
                      ) : null}
                    </Button>
                  </div>

                  {anyRowHasOutput ? (
                    <>
                      <div className="tf-edge-col" aria-hidden="true">
                        {t.outputs.length > 0 ? (
                          <svg width={28} height={24} viewBox="0 0 28 24">
                            <path
                              data-flow-edge="thread-output"
                              d="M 0 12 L 22 12 M 18 8 L 24 12 L 18 16"
                              fill="none"
                              stroke={outputStroke(t.outputs[0]!)}
                              strokeWidth={1.5}
                              strokeDasharray={t.outputs[0]!.waiting ? "3 2" : undefined}
                            />
                          </svg>
                        ) : null}
                      </div>
                      <div className="tf-out-col">
                        {t.outputs.map((out) => (
                          <OutputButton
                            key={out.id}
                            out={out}
                            pulseAmber={amberBadges.has(`out:${t.address}:${out.id}`)}
                            ciLive={liveCiOutputs.has(out.id)}
                            settling={settlingIds.has(`out:${t.address}:${out.id}`)}
                          />
                        ))}
                      </div>
                    </>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {hasLeadOutputs ? (
        <div className="flex min-w-0 flex-col gap-1.5 pt-1" data-flow-row="lead-outputs">
          <span className="text-[11px] font-medium text-muted-foreground">Project outputs ({leadOutputs.length})</span>
          <div className="grid min-w-0 grid-cols-1 gap-1.5 sm:grid-cols-2">
            {visibleLeadOutputs.map((out) => (
              <OutputButton
                key={out.id}
                out={out}
                pulseAmber={amberBadges.has(`lead-out:${out.id}`)}
                ciLive={liveCiOutputs.has(out.id)}
                settling={settlingIds.has(`lead-out:${out.id}`)}
              />
            ))}
          </div>
          {hiddenOutputsCount > 0 || showAllOutputs ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="tf-foot-btn min-h-7 h-auto max-w-full self-start py-1 text-muted-foreground whitespace-normal"
              data-flow-more-outputs=""
              onClick={() => setShowAllOutputs((v) => !v)}
            >
              {showAllOutputs ? "Show fewer outputs" : `+${hiddenOutputsCount} more ${hiddenOutputsCount === 1 ? "output" : "outputs"}`}
            </Button>
          ) : null}
        </div>
      ) : null}

      {hiddenCount > 0 || showAll || model.resolvedCount > 0 ? (
        <div className="tf-foot">
          {hiddenCount > 0 || showAll ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="tf-foot-btn min-h-7 h-auto max-w-full py-1 text-muted-foreground whitespace-normal"
              data-flow-more=""
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? "Show fewer threads" : `+${hiddenCount} more live ${hiddenCount === 1 ? "thread" : "threads"}`}
            </Button>
          ) : null}
          {model.resolvedCount > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="tf-foot-btn min-h-7 h-auto max-w-full py-1 text-muted-foreground whitespace-normal"
              aria-expanded={showResolved}
              data-flow-resolved-toggle=""
              onClick={() => setShowResolved((v) => !v)}
            >
              <ChevronRight className="size-3.5 shrink-0" data-fold-chevron="" data-open={showResolved ? "true" : "false"} aria-hidden />
              <span>+{model.resolvedCount} resolved</span>
            </Button>
          ) : null}
        </div>
      ) : null}

      {resolvedFold.mounted ? (
        <div ref={resolvedFoldRef} className="orch-fold-grid" data-fold-state={resolvedFold.phase}>
          <div className="orch-fold-inner">
            <div className="flex min-w-0 flex-wrap gap-1.5" data-flow-resolved-list="">
              {model.resolvedRecent.map((r) => (
                <Button
                  key={r.address}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="tf-foot-btn min-h-7 h-auto max-w-full py-1 text-muted-foreground whitespace-normal"
                  disabled={!r.threadId}
                  data-flow-resolved-node={r.address}
                  onClick={() => r.threadId && nav.toThread(r.threadId)}
                >
                  <span className="orch-mono">{r.num}</span>
                  {r.mergedPr ? <span>· #{r.mergedPr} merged</span> : <span>· done</span>}
                </Button>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
