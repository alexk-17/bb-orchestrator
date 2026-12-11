import type { Db } from "./db.ts";
import { type Agent, type Decision, type Item, isPractice, iso, type Rule, type ScopingTask } from "./model.ts";
import type { OwnerWords } from "./owner.ts";
import { isStale, type LeadStatus, stepHeadline, waitsOf, waitTarget } from "./status.ts";
import { addressTask, REVIVE_DROPPED_MS, taskRow } from "./tasks.ts";
import { classifyWakeItem, type WakeRulesState } from "./wake-rules.ts";

export const RECOVERY_MAX_BYTES = 8192;
export const RECOVERY_EXPANDED_MAX_BYTES = 24_576;
export const RECENT_WORK_DAYS = 7;
const RECENT_WORK_MS = RECENT_WORK_DAYS * 86_400_000;
const QUIET_TASK_MS = 24 * 3_600_000;
const STALE_WAIT_MS = 6 * 3_600_000;
const HOST_ALARM_WINDOW_MS = 24 * 3_600_000;

export interface InboxOptions {
  expanded?: boolean;
}

export interface RecoveryPrRow {
  url: string | null;
  number: number | null;
  state: string | null;
  attention: string | null;
  checks: string | null;
  review: string | null;
  seenAt: number;
}

export interface RecoveryProjectRow {
  slug: string;
  priority: string;
  heldAt: number | null;
  archivedAt: number | null;
  mode: string;
}

export interface RecoveryWaitRow {
  id: string;
  owner: string;
  ref: string;
  prUrl: string;
  when: string;
  createdAt: number;
}

export interface RecoverySpawnMeta {
  title: string | null;
  model: string | null;
  provider: string | null;
  taskId: string | null;
}

export interface RecoveryViewContext {
  db: Db;
  now(): number;
  owner: OwnerWords;
  ago(ms: number): string;
  whenWord(when: string): string;
  wakeRules(): WakeRulesState;
  importPreview(id: string, max: number): string | null;
  project(slug: string): RecoveryProjectRow | null;
  projects(): RecoveryProjectRow[];
  agents(): Agent[];
  openTasks(slug: string): ScopingTask[];
  taskPlanner(taskId: string): Agent | null;
  directInForce(address: string): Item[];
  scopeLines(): string[];
  openWaits(address: string): RecoveryWaitRow[];
  liveRules(project: string | null): Rule[];
  allLiveRules(): Rule[];
  leadStatus(project: string): LeadStatus | null;
  leadStatuses(): Map<string, LeadStatus>;
  spawnMeta(agents: readonly Agent[]): Map<string, RecoverySpawnMeta>;
  openItems(address: string): Item[];
}

interface EntryPolicy {
  severity: "ACTION" | "INFO";
  needsReply: boolean;
  dueAt: number | null;
  explicitSeverity: boolean;
}

interface SectionLine {
  text: string;
  compact?: string;
  ownerDirect?: boolean;
}

interface ViewSection {
  header: string;
  lines: SectionLine[];
  footer?: string;
  hiddenBase: number;
  pointer?: (hidden: number) => string;
  priority: number;
  minKeep?: number;
}

const bytes = (s: string) => Buffer.byteLength(s, "utf8");
const flatOneLine = (s: string, max: number): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function stateWord(status: string): string {
  if (status === "active") return "running";
  if (status === "error") return "failed";
  return status;
}

function stateRank(status: string): number {
  if (status === "error") return 0;
  if (status === "active") return 1;
  if (status === "idle") return 2;
  if (status === "stopped") return 3;
  return 4;
}

function threadNumber(address: string): number {
  const m = /:(\d+)$/.exec(address);
  return m ? Number(m[1]) : 0;
}

function formatDue(dueAt: number, now: number, ago: (ms: number) => string): string {
  const diff = dueAt - now;
  const stamp = iso(dueAt).slice(0, 16).replace("T", " ") + "Z";
  return diff <= 0 ? `OVERDUE by ${ago(-diff)} (${stamp})` : `in ${ago(diff)} (${stamp})`;
}

function formatPr(pr: RecoveryPrRow): string {
  const head = pr.number != null ? `PR #${pr.number}` : (pr.url ?? "PR");
  const st = pr.state ?? "unknown";
  const parts: string[] = [st];
  if (st !== "merged" && st !== "closed") {
    if (pr.checks) parts.push(`checks ${pr.checks}`);
    if (pr.review && pr.review !== "none") parts.push(pr.review.replace(/_/g, " "));
  }
  return `${head} (${parts.join(", ")})`;
}

function prNumberFromUrl(url: string): string {
  const m = /\/pull\/(\d+)/.exec(url);
  return m ? `PR #${m[1]}` : url;
}

function loadItemPolicies(db: Db, openItems: readonly Item[]): { policies: Map<string, EntryPolicy>; dueAtById: Map<string, number> } {
  const policies = new Map<string, EntryPolicy>();
  const dueAtById = new Map<string, number>();
  if (!openItems.length) return { policies, dueAtById };
  const ids = [...new Set(openItems.map((it) => it.id))];
  const CHUNK = 400;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    const ph = slice.map(() => "?").join(",");
    for (const r of db
      .prepare(`SELECT item_id, severity, needs_reply, due_at, explicit_severity FROM inbox_entries WHERE item_id IN (${ph})`)
      .all(...slice) as { item_id: string; severity: string; needs_reply: number; due_at: number | null; explicit_severity: number }[]) {
      policies.set(r.item_id, {
        severity: r.severity === "ACTION" ? "ACTION" : "INFO",
        needsReply: r.needs_reply === 1,
        dueAt: r.due_at,
        explicitSeverity: r.explicit_severity === 1,
      });
      if (r.due_at !== null) {
        const prev = dueAtById.get(r.item_id);
        if (prev === undefined || r.due_at < prev) dueAtById.set(r.item_id, r.due_at);
      }
    }
    for (const r of db
      .prepare(`SELECT item_id, due_at FROM external_mail WHERE item_id IN (${ph}) AND due_at IS NOT NULL`)
      .all(...slice) as { item_id: string; due_at: number }[]) {
      const prev = dueAtById.get(r.item_id);
      if (prev === undefined || r.due_at < prev) dueAtById.set(r.item_id, r.due_at);
    }
  }
  return { policies, dueAtById };
}

function batchPrsByEnv(db: Db, envIds: readonly string[]): Map<string, RecoveryPrRow> {
  const out = new Map<string, RecoveryPrRow>();
  const uniq = [...new Set(envIds.filter(Boolean))];
  if (!uniq.length) return out;
  const CHUNK = 400;
  for (let i = 0; i < uniq.length; i += CHUNK) {
    const slice = uniq.slice(i, i + CHUNK);
    const ph = slice.map(() => "?").join(",");
    for (const r of db
      .prepare(
        `SELECT environment_id, url, number, state, attention, checks, sig, seen_at
         FROM prs WHERE environment_id IN (${ph})
         ORDER BY state IN ('open','draft') DESC, number DESC, seen_at DESC`,
      )
      .all(...slice) as { environment_id: string; url: string | null; number: number | null; state: string | null; attention: string | null; checks: string | null; sig: string; seen_at: number }[]) {
      if (out.has(r.environment_id)) continue;
      out.set(r.environment_id, {
        url: r.url,
        number: r.number,
        state: r.state,
        attention: r.attention,
        checks: r.checks,
        review: r.sig.startsWith("v2|") ? r.sig.split("|")[4] || null : null,
        seenAt: r.seen_at,
      });
    }
  }
  return out;
}

function batchPrsByUrl(db: Db, urls: readonly string[]): Map<string, RecoveryPrRow> {
  const out = new Map<string, RecoveryPrRow>();
  const bare = [...new Set(urls.map((u) => u.replace(/\/+$/, "")).filter(Boolean))];
  if (!bare.length) return out;
  const CHUNK = 400;
  for (let i = 0; i < bare.length; i += CHUNK) {
    const slice = bare.slice(i, i + CHUNK);
    const ph = slice.map(() => "?").join(",");
    for (const r of db
      .prepare(`SELECT url, number, state, attention, checks, sig, seen_at FROM pr_readings WHERE url IN (${ph})`)
      .all(...slice) as { url: string; number: number | null; state: string | null; attention: string | null; checks: string | null; sig: string; seen_at: number }[]) {
      out.set(r.url, {
        url: r.url,
        number: r.number,
        state: r.state,
        attention: r.attention,
        checks: r.checks,
        review: r.sig.split("|")[4] || null,
        seenAt: r.seen_at,
      });
    }
    const missing = slice.filter((u) => !out.has(u));
    if (!missing.length) continue;
    const mph = missing.map(() => "?").join(",");
    for (const r of db
      .prepare(`SELECT url, number, state, attention, checks, sig, seen_at FROM prs WHERE url IN (${mph}) ORDER BY seen_at DESC`)
      .all(...missing) as { url: string; number: number | null; state: string | null; attention: string | null; checks: string | null; sig: string; seen_at: number }[]) {
      if (out.has(r.url)) continue;
      out.set(r.url, {
        url: r.url,
        number: r.number,
        state: r.state,
        attention: r.attention,
        checks: r.checks,
        review: r.sig.startsWith("v2|") ? r.sig.split("|")[4] || null : null,
        seenAt: r.seen_at,
      });
    }
  }
  return out;
}

function branchMeta(db: Db, agents: readonly Agent[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!agents.length) return out;
  const CHUNK = 400;
  const tids = [...new Set(agents.map((a) => a.threadId))];
  const byThread = new Map<string, { at: number; label: string }>();
  for (let i = 0; i < tids.length; i += CHUNK) {
    const slice = tids.slice(i, i + CHUNK);
    const ph = slice.map(() => "?").join(",");
    for (const r of db
      .prepare(
        `SELECT thread_id, created_at,
           json_extract(body, '$.branch') AS branch,
           json_extract(body, '$.environment.workspace.baseBranch.name') AS base_branch
         FROM spawn_intents WHERE thread_id IN (${ph})`,
      )
      .all(...slice) as { thread_id: string; created_at: number; branch: string | null; base_branch: string | null }[]) {
      const label = r.branch?.trim() ? `branch ${r.branch.trim()}` : r.base_branch?.trim() ? `base ${r.base_branch.trim()}` : "";
      if (!label) continue;
      const prev = byThread.get(r.thread_id);
      if (!prev || r.created_at > prev.at) byThread.set(r.thread_id, { at: r.created_at, label });
    }
  }
  for (const a of agents) {
    const hit = byThread.get(a.threadId);
    if (hit) out.set(a.threadId, hit.label);
  }
  return out;
}

function lastReportsByAddress(db: Db, addresses: readonly string[]): Map<string, { title: string; at: number; kind: string; ref: string | null }> {
  const out = new Map<string, { title: string; at: number; kind: string; ref: string | null }>();
  if (!addresses.length) return out;
  const CHUNK = 400;
  for (let i = 0; i < addresses.length; i += CHUNK) {
    const slice = addresses.slice(i, i + CHUNK);
    const ph = slice.map(() => "?").join(",");
    for (const r of db
      .prepare(`SELECT from_address, title, at, kind, ref FROM board WHERE from_address IN (${ph}) AND kind IN ('report', 'pr') ORDER BY at DESC`)
      .all(...slice) as { from_address: string; title: string; at: number; kind: string; ref: string | null }[]) {
      if (!out.has(r.from_address)) out.set(r.from_address, { title: r.title, at: r.at, kind: r.kind, ref: r.ref });
    }
  }
  return out;
}

function dueMailTimers(ctx: RecoveryViewContext, openItems: readonly Item[], dueAtById: ReadonlyMap<string, number>): { dueAt: number; line: string }[] {
  if (!dueAtById.size) return [];
  const byId = new Map(openItems.map((it) => [it.id, it]));
  const now = ctx.now();
  return [...dueAtById.entries()]
    .sort((x, y) => x[1] - y[1])
    .map(([id, dueAt]) => {
      const it = byId.get(id)!;
      return {
        dueAt,
        line: `- mail due ${formatDue(dueAt, now, ctx.ago)}: ${id} from ${it.sender}: ${flatOneLine(ctx.importPreview(id, 90) ?? it.body, 90)}`,
      };
    });
}

function ownerActionDeadlineTimers(ctx: RecoveryViewContext, a: Agent): { dueAt: number; line: string }[] {
  type Row = { project: string; key: string; title: string; state: string; due_at: number; stale: number };
  let rows: Row[];
  if (a.role === "lead" && a.project) {
    rows = ctx.db
      .prepare(
        `SELECT project, key, title, state, due_at, stale FROM owner_actions
         WHERE project = ? AND state IN ('requested','accepted','agent') AND due_at IS NOT NULL
         ORDER BY due_at ASC`,
      )
      .all(a.project) as Row[];
  } else if (a.role === "cos" || a.role === "steward") {
    rows = ctx.db
      .prepare(
        `SELECT o.project, o.key, o.title, o.state, o.due_at, o.stale
         FROM owner_actions o LEFT JOIN projects p ON p.slug = o.project
         WHERE (p.archived_at IS NULL OR p.slug IS NULL) AND o.state IN ('requested','accepted','agent') AND o.due_at IS NOT NULL
         ORDER BY o.due_at ASC`,
      )
      .all() as Row[];
  } else {
    rows = ctx.db
      .prepare(
        `SELECT project, key, title, state, due_at, stale FROM owner_actions
         WHERE requester = ? AND state IN ('requested','accepted','agent') AND due_at IS NOT NULL
         ORDER BY due_at ASC`,
      )
      .all(a.address) as Row[];
  }
  const now = ctx.now();
  return rows.map((r) => {
    const scope = a.project === r.project || !r.project ? "" : `[${r.project}] `;
    return {
      dueAt: r.due_at,
      line: `- action for ${ctx.owner.name} due ${formatDue(r.due_at, now, ctx.ago)}: ${scope}${r.key} ${JSON.stringify(flatOneLine(r.title, 70))} (${r.state}${r.stale ? ", stale" : ""})`,
    };
  });
}

function alarmTimers(ctx: RecoveryViewContext, a: Agent, openItems: readonly Item[]): { sortAt: number; line: string }[] {
  const out: { sortAt: number; line: string }[] = [];
  const now = ctx.now();
  for (const it of openItems) {
    if (it.kind !== "alarm") continue;
    out.push({
      sortAt: it.createdAt,
      line: `- alarm ${it.ref ?? it.id} (${ctx.ago(now - it.createdAt)} ago): ${flatOneLine(it.body, 100)}`,
    });
  }
  if (a.role === "steward" || a.role === "cos" || a.role === "lead") {
    const latest = ctx.db.prepare(`SELECT id, level, at, item_id FROM alarms ORDER BY rowid DESC LIMIT 1`).get() as
      | { id: string; level: string; at: number; item_id: string | null }
      | undefined;
    if (latest && latest.level !== "ok" && now - latest.at <= HOST_ALARM_WINDOW_MS && !openItems.some((it) => it.kind === "alarm" && (it.id === latest.item_id || it.ref === latest.id))) {
      out.push({
        sortAt: latest.at,
        line: `- host alarm ${latest.id}: ${latest.level} (${ctx.ago(now - latest.at)} ago)`,
      });
    }
  }
  return out;
}

function formatOpenItemLines(
  ctx: RecoveryViewContext,
  a: Agent,
  items: readonly Item[],
  rules: WakeRulesState,
  policies: ReadonlyMap<string, EntryPolicy>,
  dueAtById: ReadonlyMap<string, number>,
  newestFirstHigh = false,
): { lines: SectionLine[]; highCount: number } {
  const ownerDirect: { createdAt: number; line: SectionLine }[] = [];
  const high: { createdAt: number; line: SectionLine }[] = [];
  const low: SectionLine[] = [];
  const cosCopies = new Map<string, { ids: string[] }>();
  for (const it of items) {
    if (it.kind === "owner.message") {
      const full = `- direct message ${it.id} from ${ctx.owner.Name}${it.ref ? ` (a follow-up of ${it.ref})` : ""} [needs ack with a note; not an approval]: ${it.body}`;
      const compact = `- direct message ${it.id} from ${ctx.owner.Name} [needs ack]: ${flatOneLine(it.body, 180)} [orch_inbox(id=${JSON.stringify(it.id)})]`;
      ownerDirect.push({ createdAt: it.createdAt, line: { text: full, compact: bytes(full) > bytes(compact) ? compact : undefined, ownerDirect: true } });
      continue;
    }
    if (it.kind === "owner.cos") {
      const full = `- ${ctx.owner.Name}'s message ${it.id} [answer with orch_reply_owner(ref=${it.id}, text)]: ${it.body}`;
      const compact = `- ${ctx.owner.Name}'s message ${it.id} [orch_reply_owner]: ${flatOneLine(it.body, 180)} [orch_inbox(id=${JSON.stringify(it.id)})]`;
      ownerDirect.push({ createdAt: it.createdAt, line: { text: full, compact: bytes(full) > bytes(compact) ? compact : undefined, ownerDirect: true } });
      continue;
    }
    const pol = policies.get(it.id);
    const dueAt = pol?.dueAt ?? dueAtById.get(it.id) ?? null;
    const severity = pol?.severity ?? (it.needsAck || it.kind === "alarm" || it.kind === "decision.new" || dueAt !== null ? "ACTION" : "INFO");
    const cls = classifyWakeItem(
      {
        kind: it.kind,
        sender: it.sender,
        recipient: it.recipient,
        ref: it.ref,
        body: it.body,
        sendKey: it.sendKey,
        severity,
        explicitSeverity: pol?.explicitSeverity ?? false,
        needsAck: it.needsAck,
        needsReply: pol?.needsReply ?? false,
        dueAt,
      },
      rules,
    );
    if (a.role === "cos" && it.kind === "copy" && cls.tier === "low") {
      const pair = it.body.match(/^\(copy of [a-z0-9-]+ to ([^)]+)\)/);
      const conv = pair ? [it.sender, pair[1]!.trim()].sort().join(" <-> ") : it.sender;
      const cur = cosCopies.get(conv);
      cosCopies.set(conv, { ids: cur ? [...cur.ids, it.id] : [it.id] });
      continue;
    }
    const idLabel = it.ref && it.kind.startsWith("decision") ? it.ref : it.id;
    const refLabel = it.ref && !it.kind.startsWith("decision") ? ` (re ${it.ref})` : "";
    if (cls.tier === "high") {
      const text = ctx.importPreview(it.id, 4000) ?? it.body;
      const full = `- ${it.kind} ${idLabel}${refLabel} from ${it.sender}${it.needsAck ? " [needs ack]" : ""}: ${text}`;
      const preview = flatOneLine(ctx.importPreview(it.id, 160) ?? it.body, 160);
      const compact = `- ${it.kind} ${idLabel}${refLabel} from ${it.sender}${it.needsAck ? " [needs ack]" : ""}: ${preview} [orch_inbox(id=${JSON.stringify(it.id)})]`;
      high.push({ createdAt: it.createdAt, line: { text: full, compact: bytes(full) > bytes(compact) ? compact : undefined } });
    } else {
      const flat = flatOneLine(ctx.importPreview(it.id, 100) ?? it.body, 100);
      low.push({ text: `- ${it.kind} ${idLabel}${refLabel} from ${it.sender} [low]: ${flat}` });
    }
  }
  for (const [conv, info] of cosCopies) {
    const latest = info.ids.at(-1)!;
    const shownIds = info.ids.length > 1 ? (info.ids.length <= 5 ? ` (${info.ids.join(", ")})` : ` (${info.ids.slice(-3).join(", ")}, +${info.ids.length - 3})`) : "";
    low.push({ text: `- copy from ${conv}: ${plural(info.ids.length, "copy").replace("copys", "copies")}${shownIds}; orch_inbox(id="${latest}")` });
  }
  ownerDirect.sort((x, y) => y.createdAt - x.createdAt);
  if (newestFirstHigh) high.sort((x, y) => y.createdAt - x.createdAt);
  const orderedHigh = [...ownerDirect.map((x) => x.line), ...high.map((x) => x.line)];
  return { lines: [...orderedHigh, ...low], highCount: orderedHigh.length };
}

function buildStatusSection(ctx: RecoveryViewContext, status: LeadStatus): ViewSection {
  const now = ctx.now();
  const stale = isStale(status, now);
  const formatStep = (st: LeadStatus["steps"][number]): SectionLine => {
    const mark = st.state === "current" ? "* [current]" : `[${st.state}]`;
    const id = st.id ? `${st.id} ` : "";
    const block = st.blocker ? ` — blocker: ${st.blocker}${st.ownerBlocker ? ` (${ctx.owner.name})` : ""}` : "";
    return { text: `- ${mark} ${id}${JSON.stringify(st.title)}${block}` };
  };

  const essential: SectionLine[] = [];
  if (status.goal) essential.push({ text: `- Goal: ${status.goal}` });
  for (const st of status.steps) {
    if (st.state === "current") essential.push(formatStep(st));
  }
  if (status.blockers.length) {
    essential.push({ text: `- Blockers: ${status.blockers.map((b) => JSON.stringify(b)).join("; ")}` });
  }
  const waits = waitsOf(status);
  if (waits.length) {
    const ws = waits.map((w) => {
      const target = waitTarget(w, ctx.owner.name) ?? w.kind;
      const detail = w.label ? ` ${JSON.stringify(flatOneLine(w.label, 60))}` : w.ref && !target.includes(w.ref) ? ` (${w.ref})` : "";
      return `${target}${detail} (${ctx.ago(now - w.since)})`;
    });
    essential.push({ text: `- Waiting on: ${ws.join("; ")}` });
  }

  const secondary: SectionLine[] = [];
  const blockedNext = status.steps.filter((st) => st.state === "next" && st.blocker);
  const plainNext = status.steps.filter((st) => st.state === "next" && !st.blocker);
  const finished = status.steps.filter((st) => st.state === "done" || st.state === "skipped");
  for (const st of [...blockedNext, ...plainNext]) secondary.push(formatStep(st));
  if (status.update) {
    const u = status.update;
    const parts: string[] = [];
    if (u.workingOn.length) parts.push(`working_on: ${u.workingOn.join(" | ")}`);
    if (u.at) parts.push(`at: ${u.at}`);
    if (u.needs) parts.push(`needs: ${u.needs}`);
    secondary.push({ text: `- Update (${ctx.ago(now - u.updateAt)} ago): ${parts.join("; ")}` });
  }
  for (const st of finished) secondary.push(formatStep(st));

  const currentStep = status.steps.find((st) => st.state === "current");
  const nextStep = plainNext[0] ?? blockedNext[0];
  const footer = currentStep
    ? `Resume current step ${currentStep.id ? `${currentStep.id} ` : ""}${JSON.stringify(flatOneLine(currentStep.title, 80))}.`
    : nextStep
      ? `Resume with next step ${nextStep.id ? `${nextStep.id} ` : ""}${JSON.stringify(flatOneLine(nextStep.title, 80))}.`
      : undefined;

  return {
    header: `Published status (${ctx.ago(now - status.updatedAt)} ago${stale ? ", STALE" : ""}):`,
    lines: [...essential, ...secondary],
    footer,
    hiddenBase: 0,
    pointer: (n) => `- +${n} more status ${n === 1 ? "line" : "lines"}: orch_inbox(recovery=true)`,
    priority: 4,
    minKeep: essential.length,
  };
}

function unfiledSummary(raw: string | null): string {
  if (!raw) return "";
  try {
    const u = JSON.parse(raw) as { threads?: unknown[]; deliverables?: unknown[]; cards?: unknown[] };
    const parts: string[] = [];
    if (u.threads?.length) parts.push(plural(u.threads.length, "thread"));
    if (u.deliverables?.length) parts.push(plural(u.deliverables.length, "deliverable"));
    if (u.cards?.length) parts.push(plural(u.cards.length, "card"));
    return parts.length ? `${parts.join(", ")} unfiled` : "";
  } catch {
    return "";
  }
}

function taskLastActivityById(db: Db, project: string, taskIds: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!taskIds.length) return out;
  const bump = (id: string | null, at: number | null) => {
    if (!id || at === null || !Number.isFinite(at)) return;
    const prev = out.get(id);
    if (prev === undefined || at > prev) out.set(id, at);
  };
  const CHUNK = 400;
  for (let i = 0; i < taskIds.length; i += CHUNK) {
    const slice = taskIds.slice(i, i + CHUNK);
    const ph = slice.map(() => "?").join(",");
    for (const r of db
      .prepare(`SELECT task, MAX(at) AS at FROM task_moves WHERE task IN (${ph}) GROUP BY task`)
      .all(...slice) as { task: string; at: number | null }[]) {
      bump(r.task, r.at);
    }
    for (const r of db
      .prepare(
        `SELECT s.task,
                MAX(s.created_at) AS spawn_at,
                MAX(COALESCE(a.active_at, 0)) AS active_at,
                MAX(COALESCE(a.idle_at, 0)) AS idle_at,
                MAX(COALESCE(a.retired_at, 0)) AS retired_at,
                MAX(COALESCE(b.at, 0)) AS board_at
         FROM spawns s
         LEFT JOIN agents a ON a.thread_id = s.thread_id
         LEFT JOIN board b ON b.from_address = a.address AND b.project = ?
         WHERE s.task IN (${ph})
         GROUP BY s.task`,
      )
      .all(project, ...slice) as { task: string; spawn_at: number | null; active_at: number; idle_at: number; retired_at: number; board_at: number }[]) {
      bump(r.task, Math.max(r.spawn_at ?? 0, r.active_at, r.idle_at, r.retired_at, r.board_at));
    }
    for (const r of db
      .prepare(`SELECT json_extract(json, '$.task') AS task, MAX(updated_at) AS at FROM deliverables WHERE project = ? AND json_extract(json, '$.task') IN (${ph}) GROUP BY task`)
      .all(project, ...slice) as { task: string | null; at: number | null }[]) {
      bump(r.task, r.at);
    }
    for (const r of db
      .prepare(`SELECT json_extract(json, '$.orchestrator.task') AS task, MAX(updated_at) AS at FROM decisions WHERE project = ? AND json_extract(json, '$.orchestrator.task') IN (${ph}) GROUP BY task`)
      .all(project, ...slice) as { task: string | null; at: number | null }[]) {
      bump(r.task, r.at);
    }
  }
  return out;
}

function buildLeadTaskReviewSection(ctx: RecoveryViewContext, a: Agent, status: LeadStatus | null, proj: RecoveryProjectRow | null, expanded: boolean): ViewSection | null {
  type BoardTaskRow = {
    id: string;
    title: string;
    state: string;
    created_at: number;
    dropped_at: number | null;
    col_at: number | null;
    hand_at: number | null;
    unfiled: string | null;
  };
  const rows = ctx.db
    .prepare(
      `SELECT id, title, state, created_at, dropped_at, col_at, hand_at, unfiled
       FROM tasks
       WHERE project = ? AND merged_into IS NULL AND state IN ('open', 'dropped')
       ORDER BY created_at ASC, id ASC`,
    )
    .all(a.project) as BoardTaskRow[];
  if (!rows.length && !status) return null;

  const now = ctx.now();
  const stepById = new Map<string, LeadStatus["steps"][number]>();
  for (const s of status?.steps ?? []) if (s.id) stepById.set(s.id, s);

  const unlistedOpen = rows.filter((r) => r.state === "open" && !stepById.has(r.id));
  const recentDropped = rows.filter(
    (r) =>
      r.state === "dropped" &&
      stepById.get(r.id)?.state !== "skipped" &&
      r.dropped_at !== null &&
      now - r.dropped_at <= REVIVE_DROPPED_MS,
  );
  const confirmedDrops = new Map<string, number>();
  if (recentDropped.length) {
    const CHUNK = 400;
    for (let i = 0; i < recentDropped.length; i += CHUNK) {
      const slice = recentDropped.slice(i, i + CHUNK).map((r) => r.id);
      const ph = slice.map(() => "?").join(",");
      for (const r of ctx.db
        .prepare(
          `SELECT task, MAX(at) AS at
           FROM task_moves
           WHERE task IN (${ph}) AND to_col = 'dropped' AND why = 'cos: confirm drop'
           GROUP BY task`,
        )
        .all(...slice) as { task: string; at: number }[]) {
        confirmedDrops.set(r.task, r.at);
      }
    }
  }
  const dropped = recentDropped
    .filter((r) => {
      const confirmedAt = confirmedDrops.get(r.id);
      return confirmedAt === undefined || confirmedAt < (r.dropped_at ?? 0);
    })
    .sort((x, y) => Number(!!y.unfiled) - Number(!!x.unfiled) || (y.dropped_at ?? y.created_at) - (x.dropped_at ?? x.created_at) || y.id.localeCompare(x.id));

  const activeOpenRows = rows.filter((r) => {
    if (r.state !== "open") return false;
    const st = stepById.get(r.id);
    return st?.state === "current" || st?.state === "next";
  });
  const candidateQuietRows = activeOpenRows.filter(
    (r) => now - Math.max(r.created_at, r.col_at ?? 0, r.hand_at ?? 0) > QUIET_TASK_MS,
  );
  const activityById = candidateQuietRows.length
    ? taskLastActivityById(ctx.db, a.project!, candidateQuietRows.map((r) => r.id))
    : new Map<string, number>();
  const quietOpen = candidateQuietRows
    .map((r) => {
      const lastAt = Math.max(r.created_at, r.col_at ?? 0, r.hand_at ?? 0, activityById.get(r.id) ?? 0);
      return { row: r, state: stepById.get(r.id)!.state, lastAt };
    })
    .filter((x) => now - x.lastAt > QUIET_TASK_MS)
    .sort((x, y) => x.lastAt - y.lastAt || x.row.id.localeCompare(y.row.id));

  const waits = status && !activeOpenRows.length && !proj?.heldAt ? waitsOf(status) : [];
  const staleWaits = waits
    .filter((w) => now - w.since > STALE_WAIT_MS)
    .sort((x, y) => x.since - y.since);
  const staleStatusLines: SectionLine[] =
    status && waits.length && !staleWaits.length && isStale(status, now)
      ? [{ text: `- [status stale ${ctx.ago(now - status.updatedAt)}, no active step] publish orch_status or clear the wait` }]
      : [];

  const lines: SectionLine[] = [
    ...unlistedOpen.map((t) => ({
      text: `- [open, not in status] ${t.id} ${JSON.stringify(flatOneLine(t.title, 65))} (opened ${ctx.ago(now - t.created_at)} ago)`,
    })),
    ...dropped.map((t) => {
      const uf = unfiledSummary(t.unfiled);
      const when = t.dropped_at ? `dropped ${ctx.ago(now - t.dropped_at)} ago` : "dropped earlier";
      return {
        text: `- [dropped] ${t.id} ${JSON.stringify(flatOneLine(t.title, 65))} (${when}${uf ? `; ${uf}` : ""})`,
      };
    }),
    ...quietOpen.map(({ row: t, state, lastAt }) => ({
      text: `- [${state}, quiet ${ctx.ago(now - lastAt)}] ${t.id} ${JSON.stringify(flatOneLine(t.title, 65))}`,
    })),
    ...staleWaits.map((w) => {
      const wt = waitTarget(w, ctx.owner.name);
      const target = w.ref ?? (wt && wt !== w.label ? wt : w.kind);
      const label = w.label && w.label !== target ? ` ${JSON.stringify(flatOneLine(w.label, 65))}` : "";
      return { text: `- [waiting ${ctx.ago(now - w.since)}, no active step] ${target}${label}` };
    }),
    ...staleStatusLines,
  ];
  if (!lines.length) return null;

  const cap = expanded ? 20 : 6;
  const shown = lines.slice(0, cap);
  return {
    header: `Dropped or gone quiet (${lines.length}):`,
    lines: shown,
    footer: !status ? "Publish orch_status to resume an open or restored task." : undefined,
    hiddenBase: Math.max(0, lines.length - shown.length),
    pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
    priority: 5,
    minKeep: 1,
  };
}

function buildLeadDeliverablesSection(ctx: RecoveryViewContext, a: Agent, cap: number): ViewSection | null {
  type DelivRow = {
    id: string;
    title: string;
    state: string;
    rev: number;
    updated_at: number;
    scope: number | null;
    next_item: string | null;
    next_at: string | null;
    next_text: string | null;
  };
  const where = `d.project = ? AND (d.state IN ('review','changes') OR (d.state = 'approved' AND json_extract(d.json, '$.next.item') IS NOT NULL AND (i.state IS NULL OR i.state NOT IN ('closed','dead'))))`;
  const join = `FROM deliverables d LEFT JOIN items i ON i.id = json_extract(d.json, '$.next.item') AND i.kind = 'deliverable.next'`;
  const rows = ctx.db
    .prepare(
      `SELECT d.id, d.title, d.state, d.rev, d.updated_at,
              json_extract(d.json, '$.scope') AS scope,
              json_extract(d.json, '$.next.item') AS next_item,
              json_extract(d.json, '$.next.at') AS next_at,
              json_extract(d.json, '$.next.text') AS next_text
       ${join}
       WHERE ${where}
       ORDER BY CASE d.state WHEN 'changes' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, d.updated_at DESC, d.id DESC
       LIMIT ?`,
    )
    .all(a.project, cap + 1) as DelivRow[];
  if (!rows.length) return null;
  const total =
    rows.length > cap
      ? (ctx.db.prepare(`SELECT COUNT(*) AS n ${join} WHERE ${where}`).get(a.project) as { n: number }).n
      : rows.length;
  const now = ctx.now();
  const shown = rows.slice(0, cap).map((d) => {
    if (d.state === "changes") {
      return { text: `- ${d.id} ${JSON.stringify(flatOneLine(d.title, 70))} (rev ${d.rev}, changes requested, ${ctx.ago(now - d.updated_at)} ago)` };
    }
    if (d.state === "approved" && d.next_item) {
      const nextAge = d.next_at ? ctx.ago(now - Date.parse(d.next_at)) : ctx.ago(now - d.updated_at);
      return {
        text: `- ${d.id} ${JSON.stringify(flatOneLine(d.title, 65))} (rev ${d.rev}, approved; unacked next ${d.next_item}, ${nextAge} ago: ${JSON.stringify(flatOneLine(d.next_text ?? "", 60))})`,
      };
    }
    return { text: `- ${d.id} ${JSON.stringify(flatOneLine(d.title, 70))} (rev ${d.rev}, in review${d.scope ? ", scoping" : ""}, ${ctx.ago(now - d.updated_at)} ago)` };
  });
  return {
    header: `Deliverables (${total}):`,
    lines: shown,
    hiddenBase: Math.max(0, total - shown.length),
    pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
    priority: 3,
    minKeep: 1,
  };
}

function buildLeadThreadsSection(ctx: RecoveryViewContext, a: Agent, liveAgents: readonly Agent[], cap: number): ViewSection | null {
  const live = liveAgents
    .filter((t) => t.role === "thread" && t.project === a.project && t.status !== "archived")
    .sort((x, y) => stateRank(x.status) - stateRank(y.status) || threadNumber(y.address) - threadNumber(x.address));
  if (!live.length) return null;
  const shownAgents = live.slice(0, cap);
  const meta = ctx.spawnMeta(shownAgents);
  const branches = branchMeta(ctx.db, shownAgents);
  const reports = lastReportsByAddress(ctx.db, shownAgents.map((t) => t.address));
  const prsByEnv = batchPrsByEnv(
    ctx.db,
    shownAgents.map((t) => t.environmentId ?? ""),
  );
  const fallbackUrls = shownAgents
    .filter((t) => !t.environmentId || !prsByEnv.has(t.environmentId))
    .map((t) => {
      const rep = reports.get(t.address);
      return rep?.kind === "pr" && rep.ref ? rep.ref : "";
    })
    .filter(Boolean);
  const prsByUrl = batchPrsByUrl(ctx.db, fallbackUrls);

  const openAsks = new Map<string, { id: string; title: string }[]>();
  for (const r of ctx.db
    .prepare(
      `SELECT origin, id, json_extract(json, '$.request.title') AS title
       FROM decisions WHERE project = ? AND state IN ('open','asked') ORDER BY updated_at DESC`,
    )
    .all(a.project) as { origin: string; id: string; title: string | null }[]) {
    const list = openAsks.get(r.origin) ?? [];
    list.push({ id: r.id, title: r.title ?? "" });
    openAsks.set(r.origin, list);
  }
  const now = ctx.now();
  const lines: SectionLine[] = shownAgents.map((t) => {
    const m = meta.get(t.threadId);
    const rep = reports.get(t.address);
    const pr =
      (t.environmentId ? prsByEnv.get(t.environmentId) : undefined) ??
      (rep?.kind === "pr" && rep.ref ? prsByUrl.get(rep.ref.replace(/\/+$/, "")) : undefined) ??
      null;
    const pm = [m?.provider, m?.model].filter(Boolean).join("/");
    const parts: string[] = [`${t.address} [${stateWord(t.status)}]`];
    if (m?.title) parts.push(JSON.stringify(flatOneLine(m.title, 60)));
    if (pm) parts.push(`(${pm})`);
    const prText = pr ? formatPr(pr) : rep?.kind === "pr" && rep.ref ? `${prNumberFromUrl(rep.ref)} (unread)` : branches.get(t.threadId) ?? null;
    if (prText) parts.push(`| ${prText}`);
    if (rep) parts.push(`| report: ${JSON.stringify(flatOneLine(rep.title, 55))} (${ctx.ago(now - rep.at)} ago)`);
    const asks = openAsks.get(t.address);
    if (asks?.length) {
      const first = asks[0]!;
      parts.push(`| ask: ${first.id} ${JSON.stringify(flatOneLine(first.title, 45))}${asks.length > 1 ? ` (+${asks.length - 1})` : ""}`);
    }
    return { text: `- ${parts.join(" ")}` };
  });
  return {
    header: `Live threads (${live.length}):`,
    lines,
    hiddenBase: Math.max(0, live.length - shownAgents.length),
    pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
    priority: 5,
    minKeep: 1,
  };
}

function buildLeadRecentAndOlderSections(ctx: RecoveryViewContext, a: Agent, liveAgents: readonly Agent[], expanded: boolean): ViewSection[] {
  const now = ctx.now();
  const cut = now - RECENT_WORK_MS;
  const taskCap = expanded ? 25 : 4;
  const threadCap = expanded ? 25 : 4;

  const taskCounts = ctx.db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN shipped_at IS NOT NULL AND shipped_at >= ? THEN 1 ELSE 0 END), 0) AS recent_n,
         COALESCE(SUM(CASE WHEN shipped_at IS NULL OR shipped_at < ? THEN 1 ELSE 0 END), 0) AS older_n
       FROM tasks WHERE project = ? AND state = 'shipped'`,
    )
    .get(cut, cut, a.project) as { recent_n: number; older_n: number };
  const recentTasks = taskCounts.recent_n
    ? (ctx.db
        .prepare(`SELECT id, title, shipped_at FROM tasks WHERE project = ? AND state = 'shipped' AND shipped_at IS NOT NULL AND shipped_at >= ? ORDER BY shipped_at DESC, id DESC LIMIT ?`)
        .all(a.project, cut, taskCap) as { id: string; title: string; shipped_at: number }[])
    : [];
  const olderTasksCount = taskCounts.older_n;

  const liveAddrs = new Set(liveAgents.filter((x) => x.role === "thread" && x.project === a.project && x.status !== "archived").map((x) => x.address));
  type RetiredRow = { thread_id: string; address: string; status: string; retirement_kind: string | null; at: number };
  const closedThreads = (
    ctx.db
      .prepare(
        `SELECT address, thread_id, status, retirement_kind,
                COALESCE(retired_at, idle_at, created_at) AS at,
                MAX(rowid) AS max_rowid
         FROM agents
         WHERE project = ? AND role = 'thread' AND (retired_at IS NOT NULL OR status = 'archived')
         GROUP BY address
         ORDER BY at DESC`,
      )
      .all(a.project) as RetiredRow[]
  ).filter((r) => !liveAddrs.has(r.address));

  let recentThreadTotal = 0;
  let olderThreadTotal = 0;
  const shownRecentThreads: RetiredRow[] = [];
  const olderThreadList: RetiredRow[] = [];
  for (const r of closedThreads) {
    if (r.at >= cut) {
      recentThreadTotal++;
      if (shownRecentThreads.length < threadCap) shownRecentThreads.push(r);
    } else {
      olderThreadTotal++;
      if (expanded && olderThreadList.length < 20) olderThreadList.push(r);
    }
  }

  const olderTaskList =
    expanded && olderTasksCount
      ? (ctx.db
          .prepare(`SELECT id, title, shipped_at, created_at FROM tasks WHERE project = ? AND state = 'shipped' AND (shipped_at IS NULL OR shipped_at < ?) ORDER BY COALESCE(shipped_at, created_at) DESC, id DESC LIMIT 20`)
          .all(a.project, cut) as { id: string; title: string; shipped_at: number | null; created_at: number }[])
      : [];

  const needThreadMeta = [...shownRecentThreads, ...olderThreadList];
  const pseudoAgents = needThreadMeta.map((r) => ({ threadId: r.thread_id, address: r.address }) as Agent);
  const meta = ctx.spawnMeta(pseudoAgents);
  const reports = lastReportsByAddress(ctx.db, needThreadMeta.map((r) => r.address));
  const resolveReasons = new Map<string, string>();
  if (needThreadMeta.length) {
    const addrs = [...new Set(needThreadMeta.map((r) => r.address))];
    const ph = addrs.map(() => "?").join(",");
    for (const r of ctx.db
      .prepare(`SELECT address, value FROM events WHERE project = ? AND kind = 'resolve' AND address IN (${ph}) ORDER BY at DESC`)
      .all(a.project, ...addrs) as { address: string; value: string | null }[]) {
      if (!resolveReasons.has(r.address) && r.value) resolveReasons.set(r.address, r.value);
    }
  }

  const formatClosedThread = (r: RetiredRow): string => {
    const title = meta.get(r.thread_id)?.title ?? reports.get(r.address)?.title ?? null;
    const reason = resolveReasons.get(r.address);
    const kind = reason ? "resolved" : r.status === "archived" || r.retirement_kind === "observed_archive" ? "archived" : "resolved";
    const tPart = title ? ` ${JSON.stringify(flatOneLine(title, 55))}` : "";
    const rPart = reason ? `; ${flatOneLine(reason, 45)}` : "";
    return `- ${r.address}${tPart} (${kind} ${ctx.ago(now - r.at)} ago${rPart})`;
  };

  const sections: ViewSection[] = [];
  const recentLines: SectionLine[] = [
    ...recentTasks.map((t) => ({ text: `- task ${t.id} ${JSON.stringify(flatOneLine(t.title, 60))} (done ${ctx.ago(now - t.shipped_at)} ago)` })),
    ...shownRecentThreads.map((r) => ({ text: formatClosedThread(r) })),
  ];
  const hiddenRecent = Math.max(0, taskCounts.recent_n - recentTasks.length) + Math.max(0, recentThreadTotal - shownRecentThreads.length);
  const olderTotal = olderTasksCount + olderThreadTotal;

  if (recentLines.length || hiddenRecent > 0 || olderTotal > 0) {
    const counts = `${plural(taskCounts.recent_n, "done task")}, ${plural(recentThreadTotal, "resolved/archived thread")}`;
    const footer =
      !expanded && olderTotal > 0
        ? `Older work (>${RECENT_WORK_DAYS}d): ${plural(olderTasksCount, "done task")}, ${plural(olderThreadTotal, "resolved/archived thread")} — pull with orch_inbox(recovery=true).`
        : undefined;
    sections.push({
      header: `Recent work (last ${RECENT_WORK_DAYS}d: ${counts}):`,
      lines: recentLines,
      footer,
      hiddenBase: hiddenRecent,
      pointer: (n) => `- +${n} more recent: orch_inbox(recovery=true)`,
      priority: 8,
      minKeep: 0,
    });
  }

  if (expanded && olderTotal > 0) {
    const olderLines: SectionLine[] = [
      ...olderTaskList.map((t) => ({
        text: `- task ${t.id} ${JSON.stringify(flatOneLine(t.title, 60))} (done ${t.shipped_at ? `${ctx.ago(now - t.shipped_at)} ago` : "earlier"})`,
      })),
      ...olderThreadList.map((r) => ({ text: formatClosedThread(r) })),
    ];
    const hiddenOlder = Math.max(0, olderTasksCount - olderTaskList.length) + Math.max(0, olderThreadTotal - olderThreadList.length);
    sections.push({
      header: `Older work (>${RECENT_WORK_DAYS}d: ${plural(olderTasksCount, "done task")}, ${plural(olderThreadTotal, "resolved/archived thread")}):`,
      lines: olderLines,
      hiddenBase: hiddenOlder,
      pointer: (n) => `- +${n} more older in DB`,
      priority: 9,
      minKeep: 0,
    });
  }

  return sections;
}

function buildCosProjectsSection(ctx: RecoveryViewContext, liveAgents: readonly Agent[], cap: number): ViewSection | null {
  const projs = ctx.projects().filter((p) => !p.archivedAt);
  if (!projs.length) return null;
  const leads = new Map<string, Agent>();
  for (const ag of liveAgents) if (ag.role === "lead" && ag.project) leads.set(ag.project, ag);
  const statuses = ctx.leadStatuses();
  const ownerCards = new Map<string, number>();
  for (const r of ctx.db
    .prepare(`SELECT project, COUNT(*) AS n FROM decisions WHERE state = 'asked' AND project IS NOT NULL GROUP BY project`)
    .all() as { project: string; n: number }[]) {
    ownerCards.set(r.project, r.n);
  }
  const now = ctx.now();
  const shown = projs.slice(0, cap);
  const lines: SectionLine[] = shown.map((p) => {
    const lead = leads.get(p.slug);
    const st = statuses.get(p.slug) ?? null;
    const cards = ownerCards.get(p.slug) ?? 0;
    const tags = [
      p.priority !== "normal" ? p.priority : null,
      p.heldAt ? "ON HOLD" : null,
      p.mode === "scoping" ? "SCOPING" : null,
    ].filter(Boolean);
    const head = `${p.slug}${tags.length ? ` [${tags.join(", ")}]` : ""}`;
    const leadPart = lead ? `${lead.address} (${stateWord(lead.status)})` : "no lead";
    const stepPart = st ? stepHeadline(st) || "no steps" : "no status";
    const waits = st ? waitsOf(st) : [];
    const waitText = waits.length
      ? `waiting on ${waits.slice(0, 2).map((w) => waitTarget(w, ctx.owner.name) ?? w.kind).join(", ")}${waits.length > 2 ? ` +${waits.length - 2}` : ""}`
      : null;
    const cardPart = cards > 0 ? `${plural(cards, "card")} on ${ctx.owner.name}` : `0 cards on ${ctx.owner.name}`;
    const stalePart = st && isStale(st, now) ? `[STALE ${ctx.ago(now - st.updatedAt)}]` : null;
    return { text: `- ${head}: ${[leadPart, stepPart, waitText, cardPart, stalePart].filter(Boolean).join("; ")}` };
  });
  return {
    header: `Projects (${projs.length}):`,
    lines,
    hiddenBase: Math.max(0, projs.length - shown.length),
    pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
    priority: 4,
    minKeep: 1,
  };
}

function buildCosRecentSections(ctx: RecoveryViewContext, expanded: boolean): ViewSection[] {
  const now = ctx.now();
  const cut = now - RECENT_WORK_MS;
  const counts = ctx.db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN t.shipped_at IS NOT NULL AND t.shipped_at >= ? THEN 1 ELSE 0 END), 0) AS recent_n,
         COALESCE(SUM(CASE WHEN t.shipped_at IS NULL OR t.shipped_at < ? THEN 1 ELSE 0 END), 0) AS older_n
       FROM tasks t JOIN projects p ON p.slug = t.project
       WHERE p.archived_at IS NULL AND t.state = 'shipped'`,
    )
    .get(cut, cut) as { recent_n: number; older_n: number };
  const cap = expanded ? 25 : 4;
  const recentTasks = counts.recent_n
    ? (ctx.db
        .prepare(
          `SELECT t.id, t.project, t.title, t.shipped_at
           FROM tasks t JOIN projects p ON p.slug = t.project
           WHERE p.archived_at IS NULL AND t.state = 'shipped' AND t.shipped_at IS NOT NULL AND t.shipped_at >= ?
           ORDER BY t.shipped_at DESC, t.id DESC LIMIT ?`,
        )
        .all(cut, cap) as { id: string; project: string; title: string; shipped_at: number }[])
    : [];
  const sections: ViewSection[] = [];
  if (counts.recent_n || counts.older_n) {
    sections.push({
      header: `Recent shipped tasks (last ${RECENT_WORK_DAYS}d: ${counts.recent_n}):`,
      lines: recentTasks.map((t) => ({ text: `- [${t.project}] ${t.id} ${JSON.stringify(flatOneLine(t.title, 55))} (${ctx.ago(now - t.shipped_at)} ago)` })),
      footer: !expanded && counts.older_n > 0 ? `Older shipped tasks (>${RECENT_WORK_DAYS}d): ${counts.older_n} — pull with orch_inbox(recovery=true).` : undefined,
      hiddenBase: Math.max(0, counts.recent_n - recentTasks.length),
      pointer: (n) => `- +${n} more recent: orch_inbox(recovery=true)`,
      priority: 8,
      minKeep: 0,
    });
  }
  if (expanded && counts.older_n > 0) {
    const older = ctx.db
      .prepare(
        `SELECT t.id, t.project, t.title, t.shipped_at, t.created_at
         FROM tasks t JOIN projects p ON p.slug = t.project
         WHERE p.archived_at IS NULL AND t.state = 'shipped' AND (t.shipped_at IS NULL OR t.shipped_at < ?)
         ORDER BY COALESCE(t.shipped_at, t.created_at) DESC, t.id DESC LIMIT 20`,
      )
      .all(cut) as { id: string; project: string; title: string; shipped_at: number | null; created_at: number }[];
    sections.push({
      header: `Older shipped tasks (>${RECENT_WORK_DAYS}d: ${counts.older_n}):`,
      lines: older.map((t) => ({
        text: `- [${t.project}] ${t.id} ${JSON.stringify(flatOneLine(t.title, 55))} (${t.shipped_at ? `${ctx.ago(now - t.shipped_at)} ago` : "earlier"})`,
      })),
      hiddenBase: Math.max(0, counts.older_n - older.length),
      pointer: (n) => `- +${n} more older in DB`,
      priority: 9,
      minKeep: 0,
    });
  }
  return sections;
}

function renderSection(s: ViewSection, dropped: number, compacted: Set<number>): string[] {
  const out: string[] = [s.header];
  const kept = s.lines.length - dropped;
  for (let i = 0; i < kept; i++) {
    const line = s.lines[i]!;
    out.push(compacted.has(i) && line.compact ? line.compact : line.text);
  }
  const totalHidden = s.hiddenBase + dropped;
  if (totalHidden > 0 && s.pointer) out.push(s.pointer(totalHidden));
  if (s.footer) out.push(s.footer);
  return out;
}

function fitWithinBudget(intro: string[], sections: ViewSection[], maxBytes: number): string {
  const dropped = sections.map(() => 0);
  const compacted = sections.map(() => new Set<number>());
  const assemble = () => [...intro, ...sections.flatMap((s, i) => renderSection(s, dropped[i]!, compacted[i]!))].join("\n");

  let text = assemble();
  if (bytes(text) <= maxBytes) return text;

  const lowerOrder = sections
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.priority >= 3)
    .sort((a, b) => b.s.priority - a.s.priority);

  for (const { s, i } of lowerOrder) {
    const floor = s.minKeep ?? 0;
    while (s.lines.length - dropped[i]! > floor && bytes(text) > maxBytes) {
      dropped[i]!++;
      text = assemble();
    }
    if (bytes(text) <= maxBytes) return text;
  }

  for (let sIdx = 0; sIdx < sections.length && bytes(text) > maxBytes; sIdx++) {
    const s = sections[sIdx]!;
    if (s.priority < 1) continue;
    for (let i = s.lines.length - dropped[sIdx]! - 1; i >= 0 && bytes(text) > maxBytes; i--) {
      const line = s.lines[i]!;
      if (line.compact && !line.ownerDirect) {
        compacted[sIdx]!.add(i);
        text = assemble();
      }
    }
  }
  if (bytes(text) <= maxBytes) return text;

  for (const { s, i } of lowerOrder) {
    while (s.lines.length - dropped[i]! > 0 && bytes(text) > maxBytes) {
      dropped[i]!++;
      text = assemble();
    }
    if (bytes(text) <= maxBytes) return text;
  }

  for (let sIdx = 0; sIdx < sections.length && bytes(text) > maxBytes; sIdx++) {
    const s = sections[sIdx]!;
    if (s.priority !== 1) continue;
    while (s.lines.length - dropped[sIdx]! > 0 && bytes(text) > maxBytes) {
      const tail = s.lines[s.lines.length - dropped[sIdx]! - 1]!;
      if (tail.ownerDirect) break;
      dropped[sIdx]!++;
      text = assemble();
    }
    if (bytes(text) <= maxBytes) return text;
  }

  const criticalOrder = sections
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.priority <= 2)
    .sort((a, b) => b.s.priority - a.s.priority);

  for (const { s, i } of criticalOrder) {
    if (s.priority === 2) {
      while (s.lines.length - dropped[i]! > 0 && bytes(text) > maxBytes) {
        dropped[i]!++;
        text = assemble();
      }
      if (bytes(text) <= maxBytes) return text;
    }
  }
  for (const { s, i } of criticalOrder) {
    for (let li = s.lines.length - dropped[i]! - 1; li >= 0 && bytes(text) > maxBytes; li--) {
      if (s.lines[li]!.compact) {
        compacted[i]!.add(li);
        text = assemble();
      }
    }
    if (bytes(text) <= maxBytes) return text;
  }
  for (const { s, i } of criticalOrder) {
    while (s.lines.length - dropped[i]! > 0 && bytes(text) > maxBytes) {
      dropped[i]!++;
      text = assemble();
    }
    if (bytes(text) <= maxBytes) return text;
  }

  if (bytes(text) > maxBytes) {
    const suffix = "\n… [truncated; call orch_inbox(recovery=true)]";
    const limit = Math.max(0, maxBytes - bytes(suffix));
    let end = text.length;
    while (end > 0 && bytes(text.slice(0, end)) > limit) end = Math.max(0, end - Math.max(1, Math.ceil((bytes(text.slice(0, end)) - limit) / 2)));
    text = text.slice(0, end) + suffix;
  }
  return text;
}

export function buildRecoveryView(ctx: RecoveryViewContext, a: Agent, opts: InboxOptions = {}): { text: string; count: number } {
  const expanded = opts.expanded === true;
  const maxBytes = expanded ? RECOVERY_EXPANDED_MAX_BYTES : RECOVERY_MAX_BYTES;
  const now = ctx.now();
  const items = ctx.openItems(a.address);
  const { policies, dueAtById } = loadItemPolicies(ctx.db, items);
  const mine = (
    ctx.db
      .prepare(`SELECT json FROM decisions WHERE (asker = ? OR origin = ?) AND state IN ('open','asked','answered','merged') ORDER BY id`)
      .all(a.address, a.address) as { json: string }[]
  ).map((r) => JSON.parse(r.json) as Decision);
  const owed: Decision[] =
    a.role === "cos"
      ? (ctx.db.prepare(`SELECT json FROM decisions WHERE state = 'open' AND at_level = 'cos' ORDER BY id`).all() as { json: string }[]).map((r) => JSON.parse(r.json))
      : a.role === "lead"
        ? (ctx.db.prepare(`SELECT json FROM decisions WHERE state = 'open' AND at_level = 'lead' AND project = ? ORDER BY id`).all(a.project) as { json: string }[]).map((r) => JSON.parse(r.json))
        : [];

  const intro: string[] = [`You are ${a.address}.`];
  const sections: ViewSection[] = [];
  const proj = a.project ? ctx.project(a.project) : null;

  if (proj && a.role === "lead") {
    intro.push(
      `Project ${proj.slug}: priority ${proj.priority}${proj.heldAt ? `, ON HOLD since ${iso(proj.heldAt)} (mail waits; no new threads)` : ""}${proj.mode === "scoping" ? `, SCOPING with ${ctx.owner.name}: your cards and deliverables go only to the project's card in Projects (no CoS triage, no standing rule); ask ${ctx.owner.name} there, start no build threads (read-only investigation is fine), and when the goal, constraints and first plan are in PROJECT.md, propose the end with orch_ask(scoping_done={summary, project_md})` : ""}.`,
    );
  }

  if (a.role === "thread") {
    const meta = ctx.spawnMeta([a]).get(a.threadId);
    if (meta?.title) {
      const pm = [meta.provider, meta.model].filter(Boolean).join("/");
      intro.push(`Brief: ${JSON.stringify(meta.title)}${pm ? ` (${pm})` : ""}.`);
    }
    const tid = addressTask(ctx.db, a.address);
    if (tid) {
      const t = taskRow(ctx.db, tid);
      const step = a.project ? ctx.leadStatus(a.project)?.steps.find((s) => s.id === tid) : undefined;
      const blocker = step?.blocker ? `; blocker: ${step.blocker}` : "";
      intro.push(t ? `Task: ${t.id} ${JSON.stringify(t.title)} (${t.state}${blocker}).` : `Task: ${tid}.`);
      if (t && t.state === "open") intro.push(`Resume your current task ${t.id} ${JSON.stringify(flatOneLine(t.title, 80))}.`);
    }
    const rep = lastReportsByAddress(ctx.db, [a.address]).get(a.address);
    if (rep) {
      intro.push(`Last report: ${JSON.stringify(rep.title)} (${ctx.ago(now - rep.at)} ago${rep.ref ? `; ${rep.ref}` : ""}).`);
    }
  }

  const scopingTasks = proj && a.role === "lead" ? ctx.openTasks(proj.slug) : [];
  if (scopingTasks.length) {
    intro.push(
      `Open scoping tasks (${scopingTasks.length}): ${scopingTasks
        .map((t) => {
          const by = ctx.taskPlanner(t.id);
          return `${t.id} ${JSON.stringify(t.name)} (planned by ${by ? `its scoping thread ${by.address}` : "you"})`;
        })
        .join(", ")}. What you file with scope_task=<id> (orch_ask, orch_forward, orch_deliver) goes only to the project's card in Projects under that task; orch_ask(scoping_done={summary, doc, task}) proposes closing one.`,
    );
  }

  const wakeRules = ctx.wakeRules();
  const itemCap = expanded ? 15 : 8;

  if (a.role === "thread" && a.project) {
    const leadAddr = `lead:${a.project}`;
    const fromLead = items.filter((it) => it.sender === leadAddr);
    const otherItems = items.filter((it) => it.sender !== leadAddr);
    if (fromLead.length) {
      const fmt = formatOpenItemLines(ctx, a, fromLead, wakeRules, policies, dueAtById, true);
      const shown = fmt.lines.slice(0, expanded ? 12 : 6);
      sections.push({
        header: `Open messages from ${leadAddr} (${fromLead.length}):`,
        lines: shown,
        hiddenBase: Math.max(0, fmt.lines.length - shown.length),
        pointer: (n) => `- +${n} more: orch_inbox()`,
        priority: 1,
        minKeep: 1,
      });
    }
    if (otherItems.length) {
      const fmt = formatOpenItemLines(ctx, a, otherItems, wakeRules, policies, dueAtById);
      const shown = fmt.lines.slice(0, itemCap);
      sections.push({
        header: `Open items (${otherItems.length}); use orch_inbox(id=<item id>) for full text and references:`,
        lines: shown,
        hiddenBase: Math.max(0, fmt.lines.length - shown.length),
        pointer: (n) => `- +${n} more: orch_inbox()`,
        priority: 2,
        minKeep: 1,
      });
    } else if (!fromLead.length) {
      sections.push({ header: "No open items.", lines: [], hiddenBase: 0, priority: 1 });
    }
  } else if (items.length) {
    const fmt = formatOpenItemLines(ctx, a, items, wakeRules, policies, dueAtById);
    const shown = fmt.lines.slice(0, itemCap);
    sections.push({
      header: `Open items (${items.length}); use orch_inbox(id=<item id>) for full text and references:`,
      lines: shown,
      hiddenBase: Math.max(0, fmt.lines.length - shown.length),
      pointer: (n) => `- +${n} more: orch_inbox()`,
      priority: 1,
      minKeep: 1,
    });
  } else {
    sections.push({ header: "No open items.", lines: [], hiddenBase: 0, priority: 1 });
  }

  if (a.role === "lead") {
    const force = ctx.directInForce(a.address);
    if (force.length) {
      const cap = expanded ? 10 : 5;
      const shown = force.slice(0, cap).map((it) => {
        const full = `- ${it.id}${it.ref ? ` (a follow-up of ${it.ref})` : ""}, ${ctx.ago(now - it.createdAt)} ago, ${it.state === "closed" ? `acked ${it.outcome}${it.note ? `: ${JSON.stringify(it.note.slice(0, 200))}` : ""}` : `${it.state}, not acked`}: ${JSON.stringify(it.body)}`;
        const compact = `- ${it.id}, ${ctx.ago(now - it.createdAt)} ago: ${JSON.stringify(flatOneLine(it.body, 200))} [orch_inbox(id=${JSON.stringify(it.id)})]`;
        return { text: full, compact: bytes(full) > bytes(compact) ? compact : undefined, ownerDirect: true };
      });
      sections.push({
        header: `${ctx.owner.Name}'s direct messages still in force (48 h; each wins on its point over a CoS instruction, earlier or later, until ${ctx.owner.name}'s own later word changes it; none is an approval) (${force.length}):`,
        lines: shown,
        hiddenBase: Math.max(0, force.length - shown.length),
        pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
        priority: 0,
        minKeep: shown.length,
      });
    }
  }

  if (owed.length) {
    const cap = expanded ? 20 : 8;
    const shown = owed.slice(0, cap).map((d) => ({
      text: `- ${d.id} ${JSON.stringify(d.request.title)} from ${d.orchestrator.origin}${d.orchestrator.action === "merge" ? " [merge card]" : ""}${d.orchestrator.triage.due_at ? `, goes to ${ctx.owner.name} at ${d.orchestrator.triage.due_at}` : ""}`,
    }));
    sections.push({
      header: a.role === "cos" ? `Waiting for your triage (${owed.length}):` : `Your threads' questions waiting for you (${owed.length}):`,
      lines: shown,
      hiddenBase: Math.max(0, owed.length - shown.length),
      pointer: (n) => `- +${n} more: ${a.role === "cos" ? "orch_needs_you()" : "orch_inbox(recovery=true)"}`,
      priority: 2,
      minKeep: shown.length,
    });
  }

  if (a.role === "cos") {
    const scope = ctx.scopeLines();
    if (scope.length) {
      const cap = expanded ? 25 : 10;
      const body = scope.slice(1);
      const shown = body.slice(0, cap).map((l) => ({ text: l }));
      sections.push({
        header: scope[0]!,
        lines: shown,
        hiddenBase: Math.max(0, body.length - shown.length),
        pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
        priority: 3,
        minKeep: 1,
      });
    }
  }

  if (a.role === "lead") {
    const deliv = buildLeadDeliverablesSection(ctx, a, expanded ? 20 : 8);
    if (deliv) sections.push(deliv);
  }

  if (mine.length) {
    const ordered = [...mine].sort((x, y) => Number(y.state === "answered") - Number(x.state === "answered") || x.id.localeCompare(y.id));
    const cap = expanded ? 20 : 8;
    const shown = ordered.slice(0, cap).map((d) => ({
      text: `- ${d.id} ${JSON.stringify(d.request.title)}: ${d.state}${d.state === "answered" ? ` (${d.answer?.label ?? d.answer?.text})${d.orchestrator.asker === a.address ? " — ack it" : ""}` : ""}`,
    }));
    sections.push({
      header: `Your own decisions (${mine.length}):`,
      lines: shown,
      hiddenBase: Math.max(0, mine.length - shown.length),
      pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
      priority: 3,
      minKeep: 1,
    });
  }

  const timerLines = [
    ...alarmTimers(ctx, a, items).map((x) => ({ sort: x.sortAt - 1e15, line: x.line })),
    ...dueMailTimers(ctx, items, dueAtById).map((x) => ({ sort: x.dueAt, line: x.line })),
    ...ownerActionDeadlineTimers(ctx, a).map((x) => ({ sort: x.dueAt, line: x.line })),
  ].sort((x, y) => x.sort - y.sort);
  if (timerLines.length) {
    const cap = expanded ? 20 : 8;
    const shown = timerLines.slice(0, cap).map((x) => ({ text: x.line }));
    sections.push({
      header: `Timers (${timerLines.length}):`,
      lines: shown,
      hiddenBase: Math.max(0, timerLines.length - shown.length),
      pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
      priority: 3,
      minKeep: 1,
    });
  }

  const waits = ctx.openWaits(a.address);
  if (waits.length) {
    const cap = expanded ? 20 : 8;
    const shown = waits.slice(0, cap).map((w) => ({
      text: `- ${w.ref}: until ${w.prUrl} is ${ctx.whenWord(w.when)} (bound ${ctx.ago(now - w.createdAt)} ago)`,
    }));
    sections.push({
      header: `Waiting on PRs (${waits.length}):`,
      lines: shown,
      hiddenBase: Math.max(0, waits.length - shown.length),
      pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
      priority: 3,
      minKeep: 1,
    });
  }

  const liveAgents = a.role === "lead" || a.role === "cos" ? ctx.agents() : [];

  if (a.role === "lead" && a.project) {
    const st = ctx.leadStatus(a.project);
    if (st) sections.push(buildStatusSection(ctx, st));
    const reviewTasks = buildLeadTaskReviewSection(ctx, a, st, proj, expanded);
    if (reviewTasks) sections.push(reviewTasks);
    const threads = buildLeadThreadsSection(ctx, a, liveAgents, expanded ? 25 : 10);
    if (threads) sections.push(threads);
    sections.push(...buildLeadRecentAndOlderSections(ctx, a, liveAgents, expanded));
  }

  if (a.role === "cos") {
    const projectsSec = buildCosProjectsSection(ctx, liveAgents, expanded ? 50 : 20);
    if (projectsSec) sections.push(projectsSec);
    sections.push(...buildCosRecentSections(ctx, expanded));
  }

  if (a.role === "lead" || a.role === "cos") {
    const rules = ctx.liveRules(a.project).filter((r) => !isPractice(r));
    if (rules.length) {
      const cap = expanded ? 20 : 8;
      const shown = rules.slice(0, cap).map((r) => ({
        text: `- ${r.id} (${r.project ?? "all projects"}; ${r.kinds.join("/")}${r.match ? "; settles the cards it matches by itself" : ""}): ${JSON.stringify(r.text)}`,
      }));
      sections.push({
        header: "Standing rules you may cite:",
        lines: shown,
        hiddenBase: Math.max(0, rules.length - shown.length),
        pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
        priority: 7,
        minKeep: 1,
      });
    }
  }

  if (a.role === "lead" || a.role === "cos" || a.role === "thread") {
    const practices = (a.role === "cos" ? ctx.allLiveRules() : ctx.liveRules(a.project)).filter(isPractice);
    if (practices.length) {
      const cap = expanded ? 20 : 8;
      const shown = practices.slice(0, cap).map((r) => ({
        text: `- ${r.id} (${r.project ?? "all projects"}): ${JSON.stringify(r.text)}`,
      }));
      sections.push({
        header: `Standing practices from ${ctx.owner.name} (follow each one that applies to your work; they settle no card):`,
        lines: shown,
        hiddenBase: Math.max(0, practices.length - shown.length),
        pointer: (n) => `- +${n} more: orch_inbox(recovery=true)`,
        priority: 6,
        minKeep: 1,
      });
    }
  }

  return { text: fitWithinBudget(intro, sections, maxBytes), count: items.length + owed.length };
}
