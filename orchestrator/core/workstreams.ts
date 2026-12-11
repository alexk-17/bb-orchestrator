import type { Agents, BoardAttachments, BoardTask, Card, Projects } from "../contract.ts";
import { BUSY_STATUSES } from "./attach-state.ts";
import { stripMarkdown } from "./owner.ts";
import { normTitle, type StepStage } from "./status.ts";

export const WORKSTREAM_STAGES = ["scoping", "planning", "building", "in review", "shipping"] as const;
export type WorkstreamStage = (typeof WORKSTREAM_STAGES)[number];
export type ConditionTone = "warn" | "bad" | "ok" | "muted";

export const LIVE_WINDOW_MS = 24 * 3_600_000;

export interface WorkstreamLane {
  agent: Agents[number];
  state: "waiting" | "blocked" | "released" | "working" | "idle";
  since: number | null;
  activity: string | null;
  wait: { on: "owner"; cardId: string | null; threadId: string | null } | { on: "ci" } | { on: "review" } | null;
}

export type WorkstreamOwnerItem =
  | { kind: "card"; id: string; project: string | null; at: number; title: string; card: Card }
  | { kind: "interaction"; id: string; project: string | null; at: number; title: string; prompt: { threadId: string; address: string; kind: string } }
  | { kind: "action"; id: string; project: string | null; at: number; title: string }
  | { kind: "review"; id: string; project: string | null; at: number; title: string };

export interface Workstream {
  id: string;
  stage: WorkstreamStage;
  backTo: boolean;
  title: string;
  taskId: string | null;
  taskTitle: string | null;
  taskColumn: BoardTask["column"] | null;
  threadId: string | null;
  address: string | null;
  actor: string;
  pr: { number: number | null; url: string; draft: boolean } | null;
  condition: string;
  conditionTone: ConditionTone;
  needsYou: boolean;
  blocked: boolean;
  failed: boolean;
  running: boolean;
  idle: boolean;
  itemId: string | null;
  scopeTaskId: string | null;
  since: number | null;
}

export interface WorkstreamGroup {
  key: string;
  taskId: string | null;
  title: string;
  meta: string;
  items: Workstream[];
}

interface PrInfo {
  url: string;
  number: number | null;
  state: string | null;
  checks: string | null;
  review: string | null;
  attention: string | null;
  seenAt: number | null;
  thread: string | null;
}

const STAGE_INDEX: Record<WorkstreamStage, number> = {
  scoping: 0,
  planning: 1,
  building: 2,
  "in review": 3,
  shipping: 4,
};

const normUrl = (url: string): string => url.replace(/\/+$/, "").toLowerCase();

const prNumberFromUrl = (url: string): number | null => {
  const m = /\/pull\/(\d+)/.exec(url);
  return m ? Number(m[1]) : null;
};

const threadNumber = (address: string | null): number => {
  if (!address) return Number.MAX_SAFE_INTEGER;
  const m = /^thread:[^:]+:(\d+)$/.exec(address);
  return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
};

const actorLabel = (address: string | null): string => {
  if (!address) return "lead";
  const m = /^thread:[^:]+:(\d+)$/.exec(address);
  if (m) return `thread ${m[1]}`;
  if (address.startsWith("lead:")) return "lead";
  return address;
};

function cleanTitle(raw: string | null | undefined): string {
  if (!raw) return "";
  return stripMarkdown(raw).replace(/\s+/g, " ").trim();
}

function humanizeBranch(branch: string | null | undefined): string {
  if (!branch) return "";
  return cleanTitle(branch.replace(/^[^/]+\//, "").replace(/-thr_[a-z0-9]+$/i, "").replace(/[-_]+/g, " "));
}

export function shortAge(at: number, now: number): string {
  const s = Math.max(0, now - at) / 1000;
  if (s < 60) return "<1m";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 48 * 3600) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

function isChangesRequested(pr: Pick<PrInfo, "state" | "review" | "attention">): boolean {
  return pr.state === "open" && (pr.review === "changes_requested" || pr.attention === "changes_requested");
}

function isReadyToMerge(pr: Pick<PrInfo, "state" | "checks" | "review" | "attention">): boolean {
  if (pr.state !== "open" || isChangesRequested(pr)) return false;
  if (pr.attention === "ready_to_merge") return true;
  return (
    pr.checks === "passing" &&
    pr.review === "approved" &&
    pr.attention !== "conflicts" &&
    pr.attention !== "blocked"
  );
}

function isFailingChecks(pr: Pick<PrInfo, "checks" | "attention">): boolean {
  return pr.checks === "failing" || pr.attention === "checks_failed";
}

function mergePrInfo(cur: PrInfo | undefined, next: PrInfo): PrInfo {
  if (!cur) return next;
  const pick = (next.seenAt ?? 0) >= (cur.seenAt ?? 0) ? next : cur;
  const other = pick === next ? cur : next;
  return {
    url: pick.url,
    number: pick.number ?? other.number,
    state: pick.state ?? other.state,
    checks: pick.checks ?? other.checks,
    review: pick.review ?? other.review,
    attention: pick.attention ?? other.attention,
    seenAt: pick.seenAt ?? other.seenAt,
    thread: cur.thread ?? next.thread,
  };
}

function workstreamRank(w: Workstream): number {
  if (w.needsYou) return 0;
  if (w.blocked) return 1;
  if (w.backTo) return 2;
  if (w.running) return 3;
  if (!w.idle) return 4;
  return 5;
}

function derivePrCondition(
  pr: PrInfo,
  stage: WorkstreamStage,
  backTo: boolean,
  opts: {
    needsItem: { id: string; merge: boolean } | null;
    failed: boolean;
    working: boolean;
    taskBlocked: boolean;
    idleAt: number | null;
    now: number;
  },
): { condition: string; conditionTone: ConditionTone; needsYou: boolean; blocked: boolean; failed: boolean; running: boolean; idle: boolean } {
  if (opts.needsItem) {
    return {
      condition: opts.needsItem.merge ? "needs you · merge" : "needs you",
      conditionTone: "warn",
      needsYou: true,
      blocked: false,
      failed: false,
      running: false,
      idle: false,
    };
  }
  if (opts.failed) {
    return { condition: "failed", conditionTone: "bad", needsYou: false, blocked: true, failed: true, running: false, idle: false };
  }
  if (stage === "in review" && isFailingChecks(pr)) {
    return { condition: "checks failing", conditionTone: "bad", needsYou: false, blocked: true, failed: false, running: false, idle: false };
  }
  if (stage === "in review" && pr.attention === "conflicts") {
    return { condition: "conflicts", conditionTone: "bad", needsYou: false, blocked: true, failed: false, running: false, idle: false };
  }
  if (opts.working) {
    const label =
      stage === "building" && backTo
        ? "running · changes asked"
        : stage === "shipping" && pr.state === "merged"
          ? "running · verifying"
          : "running";
    return { condition: label, conditionTone: "ok", needsYou: false, blocked: false, failed: false, running: true, idle: false };
  }
  if (opts.taskBlocked && stage === "building") {
    return { condition: "blocked", conditionTone: "bad", needsYou: false, blocked: true, failed: false, running: false, idle: false };
  }
  if (stage === "building" && backTo) {
    return { condition: "changes asked", conditionTone: "muted", needsYou: false, blocked: false, failed: false, running: false, idle: false };
  }
  if (stage === "in review") {
    if (pr.checks === "pending" || pr.checks === "running") {
      return { condition: "checks running", conditionTone: "muted", needsYou: false, blocked: false, failed: false, running: false, idle: false };
    }
    return {
      condition: pr.seenAt != null ? `waiting on review ${shortAge(pr.seenAt, opts.now)}` : "waiting on review",
      conditionTone: "muted",
      needsYou: false,
      blocked: false,
      failed: false,
      running: false,
      idle: false,
    };
  }
  if (stage === "shipping") {
    return {
      condition: pr.state === "merged" ? "verifying" : "ready to merge",
      conditionTone: "muted",
      needsYou: false,
      blocked: false,
      failed: false,
      running: false,
      idle: false,
    };
  }
  return {
    condition: opts.idleAt != null ? `idle ${shortAge(opts.idleAt, opts.now)}` : "idle",
    conditionTone: "muted",
    needsYou: false,
    blocked: false,
    failed: false,
    running: false,
    idle: true,
  };
}

export function deriveWorkstreams({
  project,
  lanes = [],
  boardTasks = [],
  unfiled = null,
  items = [],
  scopeOpenedAt,
  now,
}: {
  project: Projects[number];
  lanes?: readonly WorkstreamLane[];
  boardTasks?: readonly BoardTask[];
  unfiled?: BoardAttachments | null;
  items?: readonly WorkstreamOwnerItem[];
  scopeOpenedAt?: ReadonlyMap<string, number>;
  now: number;
}): Workstream[] {
  const taskById = new Map<string, BoardTask>();
  const taskByThreadId = new Map<string, BoardTask>();
  const taskByAddress = new Map<string, BoardTask>();
  const taskByPrUrl = new Map<string, BoardTask>();
  const taskByCardId = new Map<string, BoardTask>();
  const shippedTaskIds = new Set<string>();

  for (const t of boardTasks) {
    taskById.set(t.id, t);
    if (t.state === "shipped" || t.column === "shipped") shippedTaskIds.add(t.id);
    for (const th of t.threads) {
      taskByThreadId.set(th.threadId, t);
      taskByAddress.set(th.address, t);
    }
    for (const p of t.prs) taskByPrUrl.set(normUrl(p.url), t);
    for (const c of t.cards) taskByCardId.set(c.id, t);
  }

  const steps = project.status?.steps ?? [];
  const stepById = new Map<string, (typeof steps)[number]>();
  const stepByNormTitle = new Map<string, (typeof steps)[number]>();
  for (const s of steps) {
    if (s.id) stepById.set(s.id, s);
    stepByNormTitle.set(normTitle(s.title), s);
  }

  const prByUrl = new Map<string, PrInfo>();
  const recordPr = (p: PrInfo) => {
    const k = normUrl(p.url);
    prByUrl.set(k, mergePrInfo(prByUrl.get(k), p));
  };
  for (const p of project.prs ?? []) {
    recordPr({ url: p.url, number: p.number, state: p.state, checks: p.checks, review: p.review, attention: p.attention, seenAt: p.seenAt ?? null, thread: null });
  }
  for (const t of boardTasks) {
    for (const p of t.prs) {
      recordPr({ url: p.url, number: p.number, state: p.state, checks: p.checks, review: p.review, attention: p.attention, seenAt: p.at, thread: p.thread });
    }
  }
  for (const p of unfiled?.prs ?? []) {
    recordPr({ url: p.url, number: p.number, state: p.state, checks: p.checks, review: p.review, attention: p.attention, seenAt: p.at, thread: p.thread });
  }
  for (const l of lanes) {
    const p = l.agent.pr;
    if (p?.url) {
      recordPr({ url: p.url, number: p.number ?? prNumberFromUrl(p.url), state: p.state, checks: p.checks, review: p.review, attention: p.attention, seenAt: p.seenAt ?? null, thread: l.agent.address });
    }
  }

  const cardItemById = new Map<string, Extract<WorkstreamOwnerItem, { kind: "card" }>>();
  const ownerItemByAddress = new Map<string, { id: string; merge: boolean; plan: boolean; at: number }>();
  const ownerItemByThreadId = new Map<string, { id: string; merge: boolean; plan: boolean; at: number }>();
  const mergeCardByPrUrl = new Map<string, { id: string; title: string; at: number }>();
  const waitingPlanCards = new Map<string, { id: string; title: string; at: number | null; taskId: string | null; asker: string | null }>();

  for (const item of items) {
    if (item.project && item.project !== project.slug) continue;
    if (item.kind === "card") {
      cardItemById.set(item.id, item);
      const isPlan = item.card.kind === "plan";
      const entry = { id: item.id, merge: item.card.merge, plan: isPlan, at: item.at };
      if (!ownerItemByAddress.has(item.card.origin)) ownerItemByAddress.set(item.card.origin, entry);
      if (!ownerItemByAddress.has(item.card.asker)) ownerItemByAddress.set(item.card.asker, entry);
      if (item.card.merge) {
        for (const bp of item.card.prs) {
          if (bp.url) mergeCardByPrUrl.set(normUrl(bp.url), { id: item.id, title: item.card.title, at: item.at });
        }
      }
      if (isPlan && !item.card.deferred) {
        const t = taskByCardId.get(item.id) ?? null;
        waitingPlanCards.set(item.id, { id: item.id, title: item.card.title, at: item.at, taskId: t?.id ?? null, asker: item.card.origin });
      }
    } else if (item.kind === "interaction") {
      const entry = { id: item.id, merge: false, plan: false, at: item.at };
      if (!ownerItemByThreadId.has(item.prompt.threadId)) ownerItemByThreadId.set(item.prompt.threadId, entry);
      if (!ownerItemByAddress.has(item.prompt.address)) ownerItemByAddress.set(item.prompt.address, entry);
    }
  }
  for (const t of boardTasks) {
    for (const c of t.cards) {
      if (c.scope) continue;
      if (c.kind === "plan" && c.ownerWaits && !c.deferred && !c.held && !waitingPlanCards.has(c.id)) {
        waitingPlanCards.set(c.id, { id: c.id, title: c.title, at: c.askedAt, taskId: t.id, asker: null });
      }
    }
  }
  for (const c of unfiled?.cards ?? []) {
    if (c.scope) continue;
    if (c.kind === "plan" && c.ownerWaits && !c.deferred && !c.held && !waitingPlanCards.has(c.id)) {
      waitingPlanCards.set(c.id, { id: c.id, title: c.title, at: c.askedAt, taskId: null, asker: null });
    }
  }

  const out: Workstream[] = [];
  const consumedThreads = new Set<string>();
  const consumedPrUrls = new Set<string>();
  const consumedCardIds = new Set<string>();
  const consumedTaskIds = new Set<string>();

  const threadLanes = lanes.filter((l) => l.agent.role === "thread");
  const laneByAddress = new Map(threadLanes.map((l) => [l.agent.address, l] as const));

  const isLaneReleased = (l: WorkstreamLane): boolean =>
    l.state === "released" ||
    l.agent.engineStatus === "stopped" ||
    l.agent.engineStatus === "archived" ||
    l.agent.status === "stopped" ||
    l.agent.status === "archived";

  const openScopeTasks = project.tasks ?? [];
  for (const st of openScopeTasks) {
    const scopeLanes = threadLanes.filter((l) => l.agent.scopeTask?.id === st.id);
    const planner =
      (st.planner ? laneByAddress.get(st.planner) : undefined) ??
      scopeLanes.find((l) => !isLaneReleased(l)) ??
      scopeLanes[0];
    if (planner) consumedThreads.add(planner.agent.address);
    for (const sl of scopeLanes) consumedThreads.add(sl.agent.address);
    const plannerReleased = planner ? isLaneReleased(planner) : true;
    const ownerWait = planner && !plannerReleased
      ? ownerItemByThreadId.get(planner.agent.threadId) ?? ownerItemByAddress.get(planner.agent.address) ?? null
      : null;
    const failed = !plannerReleased && (planner!.state === "blocked" || planner!.agent.status === "error");
    const working = !plannerReleased && (planner!.state === "working" || BUSY_STATUSES.has(planner!.agent.status));
    const openedAt = scopeOpenedAt?.get(st.id) ?? null;
    const title = (!plannerReleased ? cleanTitle(planner?.agent.title) : "") || cleanTitle(st.name) || st.name;
    let condition = openedAt != null ? `scope open ${shortAge(openedAt, now)}` : "scope open";
    let conditionTone: ConditionTone = "muted";
    let needsYou = false;
    let blocked = false;
    let running = false;
    if (ownerWait) {
      condition = "needs you";
      conditionTone = "warn";
      needsYou = true;
      consumedCardIds.add(ownerWait.id);
    } else if (failed) {
      condition = "failed";
      conditionTone = "bad";
      blocked = true;
    } else if (working) {
      condition = "running";
      conditionTone = "ok";
      running = true;
    }
    out.push({
      id: `scope:${st.id}`,
      stage: "scoping",
      backTo: false,
      title,
      taskId: null,
      taskTitle: st.name,
      taskColumn: null,
      threadId: !plannerReleased ? planner!.agent.threadId : null,
      address: !plannerReleased ? planner!.agent.address : (st.planner ?? null),
      actor: "planner",
      pr: null,
      condition,
      conditionTone,
      needsYou,
      blocked,
      failed,
      running,
      idle: false,
      itemId: ownerWait?.id ?? null,
      scopeTaskId: st.id,
      since: openedAt,
    });
  }

  interface ThreadCandidate {
    address: string;
    threadId: string;
    status: string;
    engineStatus: string;
    laneState: WorkstreamLane["state"];
    idleAt: number | null;
    lastReportAt: number | null;
    title: string | null;
    lastReport: string | null;
    branch: string | null;
    taskId: string | null;
    stage: StepStage | null;
    stageAt: number | null;
    prUrl: string | null;
    waitOwnerCardId: string | null;
    waitOwnerThreadId: string | null;
  }

  const candidates: ThreadCandidate[] = [];
  for (const l of threadLanes) {
    if (consumedThreads.has(l.agent.address)) continue;
    candidates.push({
      address: l.agent.address,
      threadId: l.agent.threadId,
      status: l.agent.status,
      engineStatus: l.agent.engineStatus,
      laneState: l.state,
      idleAt: l.agent.idleAt,
      lastReportAt: l.agent.lastReportAt ?? null,
      title: l.agent.title,
      lastReport: l.agent.lastReport,
      branch: l.agent.branch,
      taskId: l.agent.taskId ?? null,
      stage: l.agent.stage ?? null,
      stageAt: l.agent.stageAt ?? null,
      prUrl: l.agent.pr?.url ?? null,
      waitOwnerCardId: l.wait?.on === "owner" ? l.wait.cardId : null,
      waitOwnerThreadId: l.wait?.on === "owner" ? l.wait.threadId : null,
    });
  }
  const seenCandidateAddr = new Set([...consumedThreads, ...candidates.map((c) => c.address)]);
  const addBoardThreads = (list: readonly BoardTask["threads"][number][], taskId: string | null) => {
    for (const bt of list) {
      if (seenCandidateAddr.has(bt.address)) continue;
      seenCandidateAddr.add(bt.address);
      const status = !bt.live
        ? "stopped"
        : bt.state === "working"
          ? "active"
          : bt.state === "blocked"
            ? "error"
            : bt.state === "released"
              ? "stopped"
              : "idle";
      candidates.push({
        address: bt.address,
        threadId: bt.threadId,
        status,
        engineStatus: status,
        laneState: !bt.live ? "released" : bt.state === "unknown" ? "idle" : bt.state,
        idleAt: null,
        lastReportAt: null,
        title: null,
        lastReport: null,
        branch: null,
        taskId,
        stage: bt.live ? (bt.stage ?? null) : null,
        stageAt: bt.live ? (bt.stageAt ?? null) : null,
        prUrl: null,
        waitOwnerCardId: null,
        waitOwnerThreadId: null,
      });
    }
  };
  for (const t of boardTasks) addBoardThreads(t.threads, t.id);
  if (unfiled) addBoardThreads(unfiled.threads, null);

  for (const c of candidates) {
    const task =
      taskByThreadId.get(c.threadId) ??
      taskByAddress.get(c.address) ??
      (c.taskId ? taskById.get(c.taskId) : undefined) ??
      null;
    if (task && shippedTaskIds.has(task.id)) continue;

    const threadPrs: PrInfo[] = [];
    if (c.prUrl) {
      const p = prByUrl.get(normUrl(c.prUrl));
      if (p) threadPrs.push(p);
    }
    const attachedPrs = task ? task.prs : (unfiled?.prs ?? []);
    for (const bp of attachedPrs) {
      if (bp.thread !== c.address) continue;
      const k = normUrl(bp.url);
      if (threadPrs.some((x) => normUrl(x.url) === k)) continue;
      const info = prByUrl.get(k);
      if (info) threadPrs.push(info);
    }
    threadPrs.sort((a, b) => {
      const aOpen = a.state === "open" || a.state === "draft" ? 1 : 0;
      const bOpen = b.state === "open" || b.state === "draft" ? 1 : 0;
      if (aOpen !== bOpen) return bOpen - aOpen;
      return (b.number ?? 0) - (a.number ?? 0) || (b.seenAt ?? 0) - (a.seenAt ?? 0);
    });
    const pr = threadPrs[0] ?? null;

    const mergeCard = pr ? (mergeCardByPrUrl.get(normUrl(pr.url)) ?? null) : null;
    const directWait =
      ownerItemByThreadId.get(c.threadId) ??
      ownerItemByAddress.get(c.address) ??
      (c.waitOwnerCardId
        ? {
            id: c.waitOwnerCardId,
            merge: cardItemById.get(c.waitOwnerCardId)?.card.merge ?? false,
            plan: cardItemById.get(c.waitOwnerCardId)?.card.kind === "plan",
            at: cardItemById.get(c.waitOwnerCardId)?.at ?? now,
          }
        : null);
    const ownPlanCard = [...waitingPlanCards.values()].find((pc) => pc.asker === c.address) ?? (directWait?.plan ? waitingPlanCards.get(directWait.id) ?? null : null);
    const planCard = mergeCard ? null : ownPlanCard;

    const isReleased = c.laneState === "released" || c.engineStatus === "stopped" || c.engineStatus === "archived" || c.status === "stopped" || c.status === "archived";
    const working = !isReleased && (c.laneState === "working" || BUSY_STATUSES.has(c.status));
    const failed = !isReleased && (c.laneState === "blocked" || c.status === "error" || c.engineStatus === "error");
    const hasOpenPr = pr !== null && (pr.state === "open" || pr.state === "draft");
    const lastActive = c.idleAt != null && c.lastReportAt != null ? Math.max(c.idleAt, c.lastReportAt) : (c.idleAt ?? c.lastReportAt);
    const recentWork = !isReleased && (working || failed || lastActive === null || now - lastActive < LIVE_WINDOW_MS);

    const needsItem = mergeCard
      ? { id: mergeCard.id, merge: true }
      : directWait
        ? { id: directWait.id, merge: directWait.merge }
        : planCard
          ? { id: planCard.id, merge: false }
          : null;

    const declaredPlanning = !isReleased && c.stage === "planning";
    if (isReleased && !hasOpenPr && !needsItem) continue;
    if (!needsItem && !hasOpenPr && !declaredPlanning && !recentWork) continue;

    const statusStep =
      (task ? stepById.get(task.id) ?? stepByNormTitle.get(normTitle(task.title)) : undefined) ??
      (c.taskId ? stepById.get(c.taskId) : undefined);
    const stepPlanning =
      !isReleased &&
      (task?.step?.stage === "planning" || statusStep?.stage === "planning") &&
      (task?.step?.state ?? statusStep?.state) !== "done" &&
      (task?.step?.state ?? statusStep?.state) !== "skipped";
    const stepStageAt = task?.step?.stageAt ?? statusStep?.stageAt ?? project.status?.updatedAt ?? null;

    const hasPriorPrOrThread = Boolean(
      pr || (task && (task.prs.length > 0 || task.threads.length > 1)),
    );

    let stage: WorkstreamStage;
    let backTo = false;
    let saidAt: number | null = null;

    if (planCard) {
      stage = "planning";
      backTo = hasPriorPrOrThread;
      saidAt = planCard.at;
    } else if (declaredPlanning) {
      stage = "planning";
      backTo = hasPriorPrOrThread;
      saidAt = c.stageAt;
    } else if (stepPlanning) {
      stage = "planning";
      backTo = hasPriorPrOrThread;
      saidAt = stepStageAt;
    } else if (pr && pr.state === "merged") {
      stage = "shipping";
    } else if (pr && pr.state === "open") {
      if (isChangesRequested(pr)) {
        stage = "building";
        backTo = true;
      } else if (isReadyToMerge(pr) || mergeCard !== null) {
        stage = "shipping";
      } else {
        stage = "in review";
      }
    } else {
      stage = "building";
    }

    let cond: ReturnType<typeof derivePrCondition>;
    if (stage === "planning") {
      if (needsItem) {
        cond = { condition: "needs you", conditionTone: "warn", needsYou: true, blocked: false, failed: false, running: false, idle: false };
      } else if (failed) {
        cond = { condition: "failed", conditionTone: "bad", needsYou: false, blocked: true, failed: true, running: false, idle: false };
      } else if (working) {
        cond = { condition: "running", conditionTone: "ok", needsYou: false, blocked: false, failed: false, running: true, idle: false };
      } else {
        cond = {
          condition: saidAt != null ? `said ${shortAge(saidAt, now)} ago` : "planning",
          conditionTone: "muted",
          needsYou: false,
          blocked: false,
          failed: false,
          running: false,
          idle: false,
        };
      }
    } else if (pr && (pr.state === "open" || pr.state === "draft" || pr.state === "merged")) {
      cond = derivePrCondition(pr, stage, backTo, {
        needsItem,
        failed,
        working,
        taskBlocked: task?.column === "blocked",
        idleAt: c.idleAt,
        now,
      });
    } else if (needsItem) {
      cond = { condition: "needs you", conditionTone: "warn", needsYou: true, blocked: false, failed: false, running: false, idle: false };
    } else if (failed) {
      cond = { condition: "failed", conditionTone: "bad", needsYou: false, blocked: true, failed: true, running: false, idle: false };
    } else if (working) {
      cond = { condition: "running", conditionTone: "ok", needsYou: false, blocked: false, failed: false, running: true, idle: false };
    } else if (task?.column === "blocked") {
      cond = { condition: "blocked", conditionTone: "bad", needsYou: false, blocked: true, failed: false, running: false, idle: false };
    } else {
      cond = {
        condition: c.idleAt != null ? `idle ${shortAge(c.idleAt, now)}` : "idle",
        conditionTone: "muted",
        needsYou: false,
        blocked: false,
        failed: false,
        running: false,
        idle: true,
      };
    }

    const title =
      cleanTitle(c.title) ||
      cleanTitle(task?.title) ||
      cleanTitle(statusStep?.title) ||
      humanizeBranch(c.branch) ||
      cleanTitle(c.lastReport) ||
      c.address;

    const shownPr = pr && (pr.state === "open" || pr.state === "draft" || (pr.state === "merged" && stage === "shipping"))
      ? { number: pr.number ?? prNumberFromUrl(pr.url), url: pr.url, draft: pr.state === "draft" }
      : null;

    if (pr) consumedPrUrls.add(normUrl(pr.url));
    if (needsItem) consumedCardIds.add(needsItem.id);
    if (planCard) consumedCardIds.add(planCard.id);
    if (task) consumedTaskIds.add(task.id);

    out.push({
      id: `thread:${c.address}`,
      stage,
      backTo,
      title,
      taskId: task?.id ?? statusStep?.id ?? c.taskId,
      taskTitle: task?.title ?? statusStep?.title ?? null,
      taskColumn: task?.column ?? null,
      threadId: c.threadId,
      address: c.address,
      actor: actorLabel(c.address),
      pr: shownPr,
      ...cond,
      itemId: needsItem?.id ?? null,
      scopeTaskId: null,
      since: saidAt ?? pr?.seenAt ?? c.idleAt ?? null,
    });
  }

  for (const [k, pr] of prByUrl) {
    if (consumedPrUrls.has(k)) continue;
    if (pr.state !== "open" && pr.state !== "draft") continue;
    const task = taskByPrUrl.get(k) ?? null;
    if (task && shippedTaskIds.has(task.id)) continue;
    const mergeCard = mergeCardByPrUrl.get(k) ?? null;
    const stage: WorkstreamStage =
      pr.state === "draft"
        ? "building"
        : isChangesRequested(pr)
          ? "building"
          : isReadyToMerge(pr) || mergeCard !== null
            ? "shipping"
            : "in review";
    const backTo = pr.state === "open" && isChangesRequested(pr);
    const cond = derivePrCondition(pr, stage, backTo, {
      needsItem: mergeCard ? { id: mergeCard.id, merge: true } : null,
      failed: false,
      working: false,
      taskBlocked: task?.column === "blocked",
      idleAt: pr.seenAt,
      now,
    });
    if (mergeCard) consumedCardIds.add(mergeCard.id);
    if (task) consumedTaskIds.add(task.id);
    consumedPrUrls.add(k);
    const num = pr.number ?? prNumberFromUrl(pr.url);
    out.push({
      id: `pr:${k}`,
      stage,
      backTo,
      title: cleanTitle(mergeCard?.title) || cleanTitle(task?.title) || (num ? `PR #${num}` : "Pull request"),
      taskId: task?.id ?? null,
      taskTitle: task?.title ?? null,
      taskColumn: task?.column ?? null,
      threadId: null,
      address: pr.thread,
      actor: actorLabel(pr.thread),
      pr: { number: num, url: pr.url, draft: pr.state === "draft" },
      ...cond,
      itemId: mergeCard?.id ?? null,
      scopeTaskId: null,
      since: pr.seenAt,
    });
  }

  for (const pc of waitingPlanCards.values()) {
    if (consumedCardIds.has(pc.id)) continue;
    const task = pc.taskId ? (taskById.get(pc.taskId) ?? null) : null;
    if (task && shippedTaskIds.has(task.id)) continue;
    const backTo = Boolean(task && (task.threads.length > 0 || task.prs.length > 0));
    if (task) consumedTaskIds.add(task.id);
    consumedCardIds.add(pc.id);
    out.push({
      id: `plan:${pc.id}`,
      stage: "planning",
      backTo,
      title: cleanTitle(pc.title) || cleanTitle(task?.title) || "Plan",
      taskId: task?.id ?? null,
      taskTitle: task?.title ?? null,
      taskColumn: task?.column ?? null,
      threadId: null,
      address: pc.asker ?? project.lead?.address ?? null,
      actor: "lead",
      pr: null,
      condition: "needs you",
      conditionTone: "warn",
      needsYou: true,
      blocked: false,
      failed: false,
      running: false,
      idle: false,
      itemId: pc.id,
      scopeTaskId: null,
      since: pc.at,
    });
  }

  for (const s of steps) {
    if (s.stage !== "planning" || s.state === "done" || s.state === "skipped") continue;
    const task = (s.id ? taskById.get(s.id) : undefined) ?? boardTasks.find((t) => normTitle(t.title) === normTitle(s.title)) ?? null;
    if (task && (shippedTaskIds.has(task.id) || consumedTaskIds.has(task.id))) continue;
    if (s.id && consumedTaskIds.has(s.id)) continue;
    const backTo = Boolean(task && (task.threads.length > 0 || task.prs.length > 0));
    const blocked = Boolean(s.blocker || task?.column === "blocked");
    const saidAt = s.stageAt ?? project.status?.updatedAt ?? null;
    if (task) consumedTaskIds.add(task.id);
    out.push({
      id: `step:${task?.id ?? s.id ?? normTitle(s.title)}`,
      stage: "planning",
      backTo,
      title: cleanTitle(task?.title) || cleanTitle(s.title),
      taskId: task?.id ?? s.id ?? null,
      taskTitle: task?.title ?? s.title,
      taskColumn: task?.column ?? null,
      threadId: null,
      address: project.lead?.address ?? null,
      actor: "lead",
      pr: null,
      condition: blocked ? "blocked" : saidAt != null ? `said ${shortAge(saidAt, now)} ago` : "planning",
      conditionTone: blocked ? "bad" : "muted",
      needsYou: false,
      blocked,
      failed: false,
      running: false,
      idle: false,
      itemId: null,
      scopeTaskId: null,
      since: saidAt,
    });
  }

  if (out.length === 0 && project.mode === "scoping") {
    out.push({
      id: `scope-project:${project.slug}`,
      stage: "scoping",
      backTo: false,
      title: cleanTitle(project.status?.goal) || project.slug,
      taskId: null,
      taskTitle: project.slug,
      taskColumn: null,
      threadId: project.lead?.threadId ?? null,
      address: project.lead?.address ?? null,
      actor: "lead",
      pr: null,
      condition: "scoping",
      conditionTone: "muted",
      needsYou: false,
      blocked: false,
      failed: false,
      running: false,
      idle: false,
      itemId: null,
      scopeTaskId: null,
      since: project.status?.updatedAt ?? null,
    });
  }

  out.sort((a, b) => {
    const ra = workstreamRank(a);
    const rb = workstreamRank(b);
    if (ra !== rb) return ra - rb;
    const sa = STAGE_INDEX[a.stage] - STAGE_INDEX[b.stage];
    if (sa !== 0) return sa;
    const ta = threadNumber(a.address) - threadNumber(b.address);
    if (ta !== 0) return ta;
    return a.title.localeCompare(b.title);
  });

  return out;
}

export function summarizeStages(list: readonly Workstream[]): { stage: WorkstreamStage; count: number }[] {
  const counts = new Map<WorkstreamStage, number>();
  for (const w of list) counts.set(w.stage, (counts.get(w.stage) ?? 0) + 1);
  return WORKSTREAM_STAGES.flatMap((stage) => {
    const count = counts.get(stage) ?? 0;
    return count > 0 ? [{ stage, count }] : [];
  });
}

export function formatStageSummary(list: readonly Workstream[]): string {
  return summarizeStages(list)
    .map(({ stage, count }) => `${count} ${stage}`)
    .join(" · ");
}

export function groupWorkstreams(list: readonly Workstream[]): WorkstreamGroup[] {
  const groups = new Map<string, { key: string; taskId: string | null; title: string; isScope: boolean; items: Workstream[] }>();
  const noTask: Workstream[] = [];

  for (const w of list) {
    if (w.scopeTaskId) {
      const key = `scope:${w.scopeTaskId}`;
      const g = groups.get(key) ?? { key, taskId: null, title: w.taskTitle ?? w.title, isScope: true, items: [] };
      g.items.push(w);
      groups.set(key, g);
    } else if (w.taskId || w.taskTitle) {
      const key = w.taskId ? `task:${w.taskId}` : `title:${normTitle(w.taskTitle!)}`;
      const g = groups.get(key) ?? { key, taskId: w.taskId, title: w.taskTitle ?? w.title, isScope: false, items: [] };
      g.items.push(w);
      groups.set(key, g);
    } else {
      noTask.push(w);
    }
  }

  const metaOf = (g: { isScope: boolean; items: Workstream[] }): string => {
    if (g.isScope) return g.items.length === 1 ? "scope" : `${g.items.length} scope`;
    let threads = 0;
    let leadPrs = 0;
    let leadPlans = 0;
    let leadOther = 0;
    let other = 0;
    for (const i of g.items) {
      if (i.actor === "lead" || (i.address?.startsWith("lead:") ?? false)) {
        if (i.pr !== null) leadPrs++;
        else if (i.stage === "planning") leadPlans++;
        else leadOther++;
      } else if (i.threadId !== null || (i.address?.startsWith("thread:") ?? false)) threads++;
      else other++;
    }
    const parts: string[] = [];
    if (threads > 0) parts.push(threads === 1 ? "1 thread" : `${threads} threads`);
    if (leadPrs > 0) parts.push(leadPrs === 1 ? "1 lead PR" : `${leadPrs} lead PRs`);
    if (leadPlans > 0) parts.push(leadPlans === 1 ? "1 lead plan" : `${leadPlans} lead plans`);
    if (leadOther > 0) parts.push(leadOther === 1 ? "1 lead item" : `${leadOther} lead items`);
    if (other > 0) parts.push(other === 1 ? "1 item" : `${other} items`);
    return parts.join(" · ") || "0 items";
  };

  const result: WorkstreamGroup[] = [...groups.values()].map((g) => ({
    key: g.key,
    taskId: g.taskId,
    title: g.title,
    meta: metaOf(g),
    items: g.items,
  }));
  if (noTask.length > 0) {
    result.push({
      key: "no-task",
      taskId: null,
      title: "No task",
      meta: metaOf({ isScope: false, items: noTask }),
      items: noTask,
    });
  }
  return result;
}

export function notStartedTasks(boardTasks: readonly BoardTask[] | undefined, workstreams: readonly Workstream[]): BoardTask[] {
  if (!boardTasks?.length) return [];
  const activeTaskIds = new Set(workstreams.map((w) => w.taskId).filter((id): id is string => !!id));
  return boardTasks.filter((t) => t.state === "open" && t.column !== "shipped" && !activeTaskIds.has(t.id));
}
