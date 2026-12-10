import { WRITES, type Board, type BoardTask, type Card, type Deliverables, type NeedsYou, type Projects, type Watchers } from "../contract.ts";
export {
  WORKSTREAM_STAGES,
  deriveWorkstreams,
  formatStageSummary,
  groupWorkstreams,
  notStartedTasks,
  summarizeStages,
  type Workstream,
  type WorkstreamGroup,
  type WorkstreamStage,
} from "../core/workstreams.ts";
import { KEY_STEP, storage } from "./column-widths.ts";
import { where, type TargetLike } from "./keys.ts";
import type { ScopeChild } from "./kit.ts";
import type { OwnerItem } from "./owner-queue.ts";
import type { DockSheet } from "./projects-rail.tsx";

export const WIDE_RAIL_MIN = 860;
export const isWideRail = (width: number): boolean => width === 0 || width >= WIDE_RAIL_MIN;

export const PROJECTS_RAIL_KEY = "orchestrator.projects.rail.v1";
export const PROJECTS_RAIL_DEFAULT = 348;
export const PROJECTS_RAIL_MIN = 280;
export const PROJECTS_MAIN_MIN = 420;
export const PROJECTS_HANDLE_WIDTH = 8;
export const PROJECTS_RAIL_WIDE_SHARE = 0.6;
const PROJECTS_RAIL_STORED_MAX = 10000;

export type RailState = { width: number; restore: number };

function parseRailNum(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return Math.round(Math.min(PROJECTS_RAIL_STORED_MAX, Math.max(PROJECTS_RAIL_MIN, raw)));
}

export function projectsRailMax(containerWidth: number): number | null {
  if (!(containerWidth > 0)) return null;
  return Math.max(PROJECTS_RAIL_MIN, Math.floor(containerWidth - PROJECTS_MAIN_MIN - PROJECTS_HANDLE_WIDTH));
}

export function clampRailWidth(width: number, containerWidth = 0): number {
  const floor = Math.max(PROJECTS_RAIL_MIN, width);
  const max = projectsRailMax(containerWidth);
  return Math.round(max === null ? floor : Math.min(max, floor));
}

export function wideRailWidth(containerWidth: number): number {
  if (!(containerWidth > 0)) return PROJECTS_RAIL_DEFAULT;
  return clampRailWidth(Math.round(containerWidth * PROJECTS_RAIL_WIDE_SHARE), containerWidth);
}

export function isRailWidened(width: number, containerWidth: number): boolean {
  if (!(containerWidth > 0)) return false;
  return clampRailWidth(width, containerWidth) >= wideRailWidth(containerWidth);
}

export function setRailWidth(prev: RailState, nextWidth: number, containerWidth: number): RailState {
  const width = clampRailWidth(nextWidth, containerWidth);
  if (!isRailWidened(width, containerWidth)) return { width, restore: width };
  const preset = wideRailWidth(containerWidth);
  const prevShown = clampRailWidth(prev.width, containerWidth);
  const restore =
    prevShown < preset
      ? prevShown
      : clampRailWidth(prev.restore, containerWidth) < preset
        ? prev.restore
        : PROJECTS_RAIL_DEFAULT;
  return { width, restore };
}

export function toggleRailWidth(state: RailState, containerWidth: number): RailState {
  if (!(containerWidth > 0)) return state;
  const preset = wideRailWidth(containerWidth);
  const shown = clampRailWidth(state.width, containerWidth);
  if (shown >= preset) {
    const candidate = clampRailWidth(state.restore, containerWidth);
    const next = candidate < preset ? candidate : PROJECTS_RAIL_DEFAULT;
    return { width: next, restore: next };
  }
  return { width: preset, restore: shown };
}

export function loadRailState(store: Pick<Storage, "getItem"> | null = storage()): RailState {
  try {
    const raw = store?.getItem(PROJECTS_RAIL_KEY) ?? null;
    if (raw === null) return { width: PROJECTS_RAIL_DEFAULT, restore: PROJECTS_RAIL_DEFAULT };
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return { width: PROJECTS_RAIL_DEFAULT, restore: PROJECTS_RAIL_DEFAULT };
    const rec = v as Record<string, unknown>;
    const width = parseRailNum(rec.rail) ?? PROJECTS_RAIL_DEFAULT;
    const restore = parseRailNum(rec.restore) ?? PROJECTS_RAIL_DEFAULT;
    return { width, restore };
  } catch {
    return { width: PROJECTS_RAIL_DEFAULT, restore: PROJECTS_RAIL_DEFAULT };
  }
}

export function saveRailState(state: RailState | null, store: Pick<Storage, "setItem" | "removeItem"> | null = storage()): void {
  try {
    if (state === null) {
      store?.removeItem(PROJECTS_RAIL_KEY);
      return;
    }
    const width = parseRailNum(state.width) ?? PROJECTS_RAIL_DEFAULT;
    const restore = parseRailNum(state.restore) ?? PROJECTS_RAIL_DEFAULT;
    const keepRestore = restore !== PROJECTS_RAIL_DEFAULT && restore !== width;
    if (width === PROJECTS_RAIL_DEFAULT && !keepRestore) {
      store?.removeItem(PROJECTS_RAIL_KEY);
      return;
    }
    const payload = keepRestore ? { rail: width, restore } : { rail: width };
    store?.setItem(PROJECTS_RAIL_KEY, JSON.stringify(payload));
  } catch {
    // blocked storage: this visit only
  }
}

export function loadRailWidth(store?: Pick<Storage, "getItem"> | null): number {
  return loadRailState(store).width;
}

export function saveRailWidth(width: number | null, store?: Pick<Storage, "setItem" | "removeItem"> | null): void {
  if (width === null) {
    saveRailState(null, store);
    return;
  }
  const parsed = parseRailNum(width) ?? PROJECTS_RAIL_DEFAULT;
  saveRailState({ width: parsed, restore: parsed }, store);
}

export function stepRailWidth(current: number, key: string, containerWidth = 0): number | null {
  if (key === "ArrowLeft") return clampRailWidth(current + KEY_STEP, containerWidth);
  if (key === "ArrowRight") return clampRailWidth(current - KEY_STEP, containerWidth);
  if (key === "Home") return PROJECTS_RAIL_MIN;
  if (key === "End") return projectsRailMax(containerWidth);
  return null;
}

function ago(at: number, now: number): string {
  const s = Math.max(0, now - at) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

export type Project = Projects[number];
export type Deliverable = Deliverables[number];

export type PillTone = "merge" | "ok" | "warn" | "asked" | "quiet";

export type ProjectCallout = {
  tone: "warn" | "bad";
  kind: "dead" | "blocked" | "ask";
  title: string;
  detail: string;
  itemId?: string;
};

export type OffClockAction = {
  slug: string;
  kind: "resume" | "startLead" | "restore" | "open";
  label: string;
  reason: string;
};

export function isLeadLive(lead: Project["lead"]): boolean {
  return !!lead && !["stopped", "archived"].includes(lead.status);
}

export function hasBlocker(project: Project, tasks?: readonly BoardTask[]): boolean {
  const deadDirect = (project.direct?.messages ?? []).some((m) => m.state === "dead");
  const statusBlocked = (project.status?.blockers.length ?? 0) > 0;
  const taskBlocked = (tasks ?? []).some((t) => t.column === "blocked");
  return deadDirect || statusBlocked || taskBlocked;
}

export function projectMotionDot(project: Project, items: readonly OwnerItem[], tasks?: readonly BoardTask[]): "bad" | "warn" | "ok" {
  if (hasBlocker(project, tasks)) return "bad";
  if (items.length > 0) return "warn";
  return "ok";
}

export function projectInitials(slug: string): string {
  const parts = slug.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]!}${parts[1]![0]!}`.toUpperCase();
  return slug.replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase() || "PR";
}

export function projectBuilderLine(project: Project): string {
  const total = project.summary?.threads.total ?? project.threads;
  const working = project.summary?.threads.working ?? 0;
  if (!isLeadLive(project.lead)) return total > 0 ? `${total} ${total === 1 ? "thread" : "threads"}` : "no live lead";
  if (total === 0) return project.summary?.leadWorking ? "lead · active" : "lead · idle";
  const count = `lead + ${total} ${total === 1 ? "thread" : "threads"}`;
  return working > 0 ? `${count} · ${working} active` : count;
}

export function projectFlagPill(project: Project, items: readonly OwnerItem[], opts?: { skipPr?: boolean }): { label: string; tone: PillTone } | null {
  if (!opts?.skipPr) {
    const openPr = (project.prs ?? []).find((pr) => pr.state === "open");
    if (openPr) {
      if (openPr.checks === "failing") return { label: `PR #${openPr.number} · checks failing`, tone: "warn" };
      if (openPr.checks === "passing") return { label: `PR #${openPr.number} · checks ok`, tone: "merge" };
      if (openPr.checks === "pending" || openPr.checks === "running") return { label: `PR #${openPr.number} · checks running`, tone: "merge" };
      return { label: `PR #${openPr.number} · open`, tone: "merge" };
    }
    const mergedPr = (project.prs ?? []).find((pr) => pr.state === "merged");
    if (mergedPr) return { label: `PR #${mergedPr.number} · merged`, tone: "ok" };
  }

  const action = items.find((i): i is Extract<OwnerItem, { kind: "action" }> => i.kind === "action");
  if (action) {
    const kind = action.action.action?.kind ?? (action.action.url ? "link" : null);
    if (kind === "command" || kind === "interactive") return { label: "command ready", tone: "warn" };
    if (kind === "link") return { label: "sign-in needed", tone: "warn" };
    if (kind === "paste") return { label: "secret needed", tone: "warn" };
    return { label: "action needed", tone: "warn" };
  }
  const review = items.find((i) => i.kind === "review");
  if (review) return { label: "Proof in review", tone: "asked" };
  if (project.mode === "scoping") return { label: "scoping", tone: "quiet" };
  if (project.priority === "urgent" || project.priority === "high") return { label: project.priority, tone: "warn" };
  return null;
}

export function projectStatusLine(project: Project): string {
  const st = project.status;
  if (st?.update?.at) return st.update.at;
  if (st?.goal) return st.goal;
  if (project.summary?.last?.text) return project.summary.last.text;
  const current = st?.steps.find((s) => s.state === "current");
  if (current) return current.title;
  return "No lead update yet";
}

export function itemRecommendation(item: OwnerItem, now: number): string {
  if (item.kind === "card") {
    const rec = item.card.options.find((o) => o.recommended) ?? item.card.options[0];
    const pr = item.card.prs[0];
    const prPart = pr?.number ? `PR #${pr.number}${pr.checks === "passing" ? " passing" : ""}` : "";
    if (item.card.merge) return [prPart || "Merge decision", rec ? `Rec: ${rec.label}` : ""].filter(Boolean).join(" · ");
    if (rec) return [`Rec: ${rec.label}`, prPart].filter(Boolean).join(" · ");
    return item.card.statusAsk ? "Reply to lead status" : "Needs your answer";
  }
  if (item.kind === "action") {
    const a = item.action.action;
    if (a?.kind === "command" || a?.kind === "interactive") {
      const cmd = a.command.split(/\s+/).slice(0, 3).join(" ");
      return a.host ? `Runs ${cmd} on ${a.host}` : `Runs ${cmd}`;
    }
    if (a?.kind === "link" || item.action.url) {
      const url = a?.kind === "link" ? a.url : item.action.url!;
      try {
        const u = new URL(url);
        return `Opens ${u.host}${u.pathname === "/" ? "" : u.pathname}`;
      } catch {
        return "Link ready";
      }
    }
    if (a?.kind === "paste") return `Secrets form · ${a.name}`;
    if (a?.kind === "bb") return a.step;
    return item.action.manual || `Waiting ${ago(item.at, now)}`;
  }
  if (item.kind === "review") {
    const rev = item.proof.revisions[item.proof.revisions.length - 1];
    const count = rev?.proof.length ?? 0;
    return count > 0 ? `${count} ${count === 1 ? "item" : "items"} · ready to approve` : "Proof ready to review";
  }
  return `Waiting on thread · ${item.prompt.kind}`;
}

export function projectCallout(
  project: Project,
  items: readonly OwnerItem[],
  now: number,
  tasks?: readonly BoardTask[],
): ProjectCallout | null {
  const dead = (project.direct?.messages ?? []).find((m) => m.state === "dead");
  if (dead) {
    return {
      tone: "bad",
      kind: "dead",
      title: "Delivery failed · Direct message unacked",
      detail: `${ago(dead.at, now)} · Resend in Talk to lead`,
    };
  }
  const blocker =
    project.status?.blockers[0] ??
    (tasks ?? []).find((t) => t.column === "blocked")?.why ??
    null;
  if (blocker) {
    const ageText = project.status?.updatedAt ? ago(project.status.updatedAt, now) : "";
    const asksText = items.length > 0 ? `${items.length} ${items.length === 1 ? "ask" : "asks"} open` : "";
    return {
      tone: "bad",
      kind: "blocked",
      title: `Blocked · ${blocker}`,
      detail: [ageText, asksText].filter(Boolean).join(" · "),
      itemId: items[0]?.id,
    };
  }
  const first = items[0];
  if (!first) return null;
  const extra = items.length > 1 ? `+${items.length - 1} more` : "";
  const rec = itemRecommendation(first, now);
  return {
    tone: "warn",
    kind: "ask",
    title: `Needs you · ${first.title}`,
    detail: [rec, extra].filter(Boolean).join(" · "),
    itemId: first.id,
  };
}

export function projectStepsFreshness(project: Project, now: number): string | null {
  const st = project.status;
  if (!st) return null;
  const total = st.steps.length;
  const done = st.steps.filter((s) => s.state === "done").length;
  const fresh = ago(st.updatedAt, now);
  return total > 0 ? `${done}/${total} steps · ${fresh}` : fresh;
}

export function partitionProjects(
  projects: readonly Project[],
  itemsByProject: ReadonlyMap<string, readonly OwnerItem[]>,
): { active: Project[]; scoping: Project[]; offClock: Project[] } {
  const active: Project[] = [];
  const scoping: Project[] = [];
  const offClock: Project[] = [];
  for (const p of projects) {
    if (p.archivedAt != null || p.heldAt != null || !isLeadLive(p.lead)) {
      offClock.push(p);
      continue;
    }
    if (p.mode === "scoping") {
      scoping.push(p);
      continue;
    }
    const items = itemsByProject.get(p.slug) ?? [];
    const hasOpenPr = (p.prs ?? []).some((pr) => pr.state === "open");
    if (p.summary?.motion === "quiet" && items.length === 0 && !hasOpenPr) {
      offClock.push(p);
      continue;
    }
    active.push(p);
  }
  return { active, scoping, offClock };
}

export function offClockActions(offClock: readonly Project[]): OffClockAction[] {
  return offClock.map((p) => {
    if (p.archivedAt != null) return { slug: p.slug, kind: "restore", label: "Bring back", reason: "archived" };
    if (p.heldAt != null) return { slug: p.slug, kind: "resume", label: "Resume", reason: "on hold" };
    if (!isLeadLive(p.lead)) return { slug: p.slug, kind: "startLead", label: "Start lead", reason: "no lead" };
    return { slug: p.slug, kind: "open", label: "Open", reason: "quiet" };
  });
}

export type RailAskPolicy =
  | { mode: "one-click-answer"; label: string; optionId: string }
  | { mode: "one-click-action"; label: string }
  | { mode: "sheet"; label: string };

const PLAN_BLOCKS = new Set(["list", "steps", "decisions", "changes", "login", "command"]);
export const isPlanCard = (card: Card): boolean => card.blocks.some((b) => PLAN_BLOCKS.has(b.kind));

/** The longest option label the rail draws as a one-click button: 16 characters measure 104–116 px at its 11.5 px. */
export const RAIL_ONE_CLICK_MAX = 16;

export function railAskPolicy(item: OwnerItem): RailAskPolicy {
  if (item.kind === "review") return { mode: "sheet", label: "Review" };
  if (item.kind === "interaction") return { mode: "sheet", label: "Open" };
  if (item.kind === "action") {
    const canAct = (item.action.state === "requested" || item.action.state === "accepted") && !item.action.action_unavailable;
    const kind = item.action.action?.kind ?? (item.action.url ? "link" : null);
    if (canAct && (kind === "command" || kind === "interactive")) return { mode: "one-click-action", label: "Run" };
    if (canAct && (kind === "link" || kind === "bb")) return { mode: "one-click-action", label: "Open" };
    if (kind === "paste") return { mode: "sheet", label: "Paste" };
    return { mode: "sheet", label: "Open" };
  }
  const c = item.card;
  if (c.merge || isPlanCard(c)) return { mode: "sheet", label: "Review" };
  if (c.statusAsk || c.scopingDone || c.options.length === 0) return { mode: "sheet", label: "Reply" };
  const rec = c.options.find((o) => o.recommended) ?? c.options[0]!;
  if (rec.label.length > RAIL_ONE_CLICK_MAX) return { mode: "sheet", label: "Answer" };
  return { mode: "one-click-answer", label: rec.label, optionId: rec.id };
}

export function railItemKindLabel(item: OwnerItem): string {
  if (item.kind === "review") return "Proof";
  if (item.kind === "action") return "Action";
  if (item.kind === "interaction") return "Prompt";
  if (item.card.merge) return "Merge";
  if (item.card.scopingDone) return "Scoping";
  if (isPlanCard(item.card)) return "Plan";
  return "Question";
}

export type MotionItem =
  | { id: string; kind: "scoping"; slug: string; title: string; sub: string; badge: string; scopeKey: string }
  | { id: string; kind: "wait"; title: string; sub: string; badge: string; prUrl: string }
  | { id: string; kind: "job"; title: string; sub: string; badge: string };

export function deriveAlsoInMotion({
  scoping,
  scopeChildren,
  watchers,
}: {
  scoping: readonly Project[];
  scopeChildren?: ReadonlyMap<string, ScopeChild[]>;
  watchers?: Watchers;
}): MotionItem[] {
  const out: MotionItem[] = [];
  for (const p of scoping) {
    const tasks = p.tasks ?? [];
    const kids = scopeChildren?.get(p.slug) ?? [];
    const firstTask = tasks[0]?.name ?? kids[0]?.entry.task?.name;
    const count = tasks.length || kids.length;
    const sub = firstTask
      ? `${firstTask}${count > 0 ? ` · ${count} ${count === 1 ? "task" : "tasks"} open` : ""}`
      : p.status?.goal || "Working out the scope";
    out.push({
      id: p.slug,
      kind: "scoping",
      slug: p.slug,
      title: p.slug,
      sub,
      badge: "scoping",
      scopeKey: kids[0]?.entry.key ?? p.slug,
    });
  }
  for (const w of watchers?.waits ?? []) {
    const num = /\/pull\/(\d+)/.exec(w.prUrl)?.[1];
    const project = /^(?:lead|thread):([^:]+)/.exec(w.owner)?.[1] ?? w.owner;
    out.push({
      id: `wait:${w.id}`,
      kind: "wait",
      title: num ? `PR watch · #${num}` : `PR watch · ${w.about}`,
      sub: `${project} waits for ${num ? `#${num}` : w.about} ${w.when}`,
      badge: "PR wait",
      prUrl: w.prUrl,
    });
  }
  const jobs = (watchers?.jobs ?? []).filter((j) => !j.off).slice(0, 2);
  for (const j of jobs) {
    const badge = j.interval.toLowerCase().startsWith(j.kind) ? j.interval : `${j.kind} ${j.interval}`;
    out.push({
      id: `job:${j.id}`,
      kind: "job",
      title: j.what,
      sub: j.command ? j.command : badge,
      badge,
    });
  }
  return out;
}

export type TodayItem = { id: string; at: number; time: string; actor: string; text: string };

function formatHHMM(at: number): string {
  const d = new Date(at);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function deriveToday({
  boardData,
  deliverables,
  now,
}: {
  boardData?: Board;
  deliverables?: readonly Deliverable[];
  now: number;
}): TodayItem[] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const floor = start.getTime();
  const items: TodayItem[] = [];
  const seen = new Set<string>();
  const add = (id: string, at: number, actor: string, text: string) => {
    if (!Number.isFinite(at) || at < floor || seen.has(id)) return;
    seen.add(id);
    items.push({ id, at, time: formatHHMM(at), actor, text });
  };

  for (const d of deliverables ?? []) {
    if (d.state === "approved") {
      add(`del:${d.id}:approved`, d.updatedAt, "You", `approved ${d.project ? `${d.project} ` : ""}${d.title}`);
    } else if (d.state === "changes") {
      add(`del:${d.id}:changes`, d.updatedAt, d.project ?? "Deliverable", `${d.title} sent back for edits`);
    }
  }
  for (const dec of boardData?.decisions ?? []) {
    if (dec.state !== "answered") continue;
    const at = Date.parse(dec.updatedAt);
    const ans = dec.answer ? ` · ${dec.answer}` : "";
    add(`dec:${dec.id}`, at, "You", `answered ${dec.title}${ans}`);
  }
  for (const row of boardData?.rows ?? []) {
    if (row.at < floor) continue;
    const actor = row.project ?? (row.from ? row.from.replace(/^lead:/, "") : "Orchestrator");
    add(`row:${row.id}`, row.at, actor, row.title);
  }
  return items.sort((a, b) => b.at - a.at).slice(0, 8);
}

export function isTellLeadShortcut(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing?: boolean }): boolean {
  if (e.isComposing || e.altKey || e.shiftKey) return false;
  return (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
}

export function shouldOpenTellLead(
  e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing?: boolean; defaultPrevented?: boolean },
  ctx: { target: TargetLike; inDialog: boolean; inOwnRoot: boolean; paneFocused: boolean; inOtherPane?: boolean },
): boolean {
  if (e.defaultPrevented || !isTellLeadShortcut(e)) return false;
  if (where(ctx.target) === "text" || ctx.inDialog || ctx.inOtherPane) return false;
  return ctx.inOwnRoot || ctx.paneFocused;
}

export function shouldCloseSheetOnEscape(
  e: { key: string; defaultPrevented?: boolean },
  ctx: { inSheet: boolean; target: TargetLike },
): boolean {
  if (e.defaultPrevented || e.key !== "Escape") return false;
  if (!ctx.inSheet || where(ctx.target) === "text") return false;
  return true;
}

export function parseTellLeadQuery(raw: string): { filter: string; inlineText: string } {
  const idx = raw.indexOf(":");
  if (idx <= 0) return { filter: raw.trim(), inlineText: "" };
  return { filter: raw.slice(0, idx).trim(), inlineText: raw.slice(idx + 1).trim() };
}

export type TellLeadItem =
  | { id: string; kind: "lead"; slug: string; label: string; sub: string }
  | { id: string; kind: "cos"; slug: null; label: string; sub: string }
  | { id: string; kind: "resume" | "startLead" | "restore"; slug: string; label: string; sub: string };

export function tellLeadItems(projects: readonly Project[], cos: string, rawQuery: string): TellLeadItem[] {
  const { filter } = parseTellLeadQuery(rawQuery);
  const q = filter.toLowerCase();
  const out: TellLeadItem[] = [];

  for (const p of projects) {
    if (p.archivedAt != null || p.heldAt != null || !isLeadLive(p.lead)) continue;
    out.push({
      id: `lead:${p.slug}`,
      kind: "lead",
      slug: p.slug,
      label: p.slug,
      sub: projectStatusLine(p),
    });
  }
  out.push({
    id: "cos",
    kind: "cos",
    slug: null,
    label: cos,
    sub: "Send a tracked message to the Chief of Staff",
  });

  const off = projects.filter((p) => p.archivedAt != null || p.heldAt != null || !isLeadLive(p.lead));
  for (const a of offClockActions(off)) {
    if (a.kind === "open") continue;
    out.push({
      id: `${a.kind}:${a.slug}`,
      kind: a.kind,
      slug: a.slug,
      label: `${a.label} · ${a.slug}`,
      sub: a.reason,
    });
  }

  if (!q) return out;
  return out.filter((item) =>
    item.label.toLowerCase().includes(q) ||
    (item.slug?.toLowerCase().includes(q) ?? false) ||
    item.sub.toLowerCase().includes(q) ||
    item.kind.toLowerCase().includes(q),
  );
}

export function tellLeadWrite(
  target: { kind: "lead"; slug: string } | { kind: "cos" } | { kind: "resume" | "startLead" | "restore"; slug: string },
  text = "",
): { path: string; body: Record<string, unknown>; where: string } {
  if (target.kind === "lead") {
    return { path: WRITES.directMessage, body: { slug: target.slug, text, followUp: null }, where: `lead:${target.slug}` };
  }
  if (target.kind === "cos") {
    return { path: WRITES.cosMessage, body: { text }, where: "cos" };
  }
  if (target.kind === "resume") {
    return { path: WRITES.hold, body: { slug: target.slug, held: false }, where: "projects" };
  }
  if (target.kind === "startLead") {
    return { path: WRITES.startLead, body: { slug: target.slug }, where: `lead:${target.slug}` };
  }
  return { path: WRITES.restoreProject, body: { slug: target.slug }, where: `lead:${target.slug}` };
}

/** The sheet as it can show: one whose ask, project or whole list has gone is closed, never an empty sheet over a hidden rail. */
export function liveSheet(sheet: DockSheet, items: readonly { id: string }[], projects: readonly { slug: string }[], needs?: Pick<NeedsYou, "deferred" | "triaging" | "actions">): DockSheet {
  if (sheet?.kind === "item" && !items.some((i) => i.id === sheet.id)) return null;
  if (sheet?.kind === "talk" && !projects.some((p) => p.slug === sheet.slug)) return null;
  if (sheet?.kind === "extra" && needs) {
    const left = sheet.tab === "deferred" ? needs.deferred.length : sheet.tab === "triaging" ? needs.triaging.length : (needs.actions ?? []).filter((a) => a.state === "done").length;
    if (left === 0) return null;
  }
  return sheet;
}

/**
 * Where focus goes once the sheet closes or a rail ask leaves: a place in the rail's full list of asks (so the ask that
 * took the answered one's place), "opener" for whatever opened a talk or list sheet, or null to leave focus alone.
 */
export function railFocusAt(was: DockSheet, now: DockSheet, ids: readonly string[], last: { id: string; at: number } | null): number | "opener" | null {
  if (was !== null && now === null) {
    if (was.kind !== "item") return "opener";
    const at = ids.indexOf(was.id);
    if (at >= 0) return at;
    return last?.id === was.id ? last.at : 0;
  }
  if (now === null && last && !ids.includes(last.id)) return last.at;
  return null;
}
