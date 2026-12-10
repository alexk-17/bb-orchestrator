import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { BatchInbox } from "./batch-inbox.ts";
import { migrate, type Db } from "./db.ts";
import type { Agent, Item, Role } from "./model.ts";
import { classifyWakeItem, DEFAULT_LOW_WINDOW_MINUTES, lowWakeKinds, setWakeRuleTier } from "./wake-rules.ts";

export interface TraceAgent {
  address: string;
  role: Role;
  project: string | null;
}

export interface TraceMail {
  id: string;
  sender: string;
  recipient: string;
  kind: string;
  severity: "ACTION" | "INFO";
  needsReply: boolean;
  dueAt?: number | null;
  at: number;
  bytes: number;
  needsAck?: boolean;
  ref?: string | null;
  triggeredAction?: boolean;
}

export interface TraceWake {
  recipient: string;
  at: number;
  delivery: string;
  items: number;
  actionable: number;
  noAction?: boolean;
}

export interface RoleCostProfile {
  tokensPerWake: number;
  noActionTokensPerWake?: number;
}

export interface InboxTrace {
  version: 1;
  name: string;
  window: { from: number; to: number; hours: number };
  agents: TraceAgent[];
  costModel: Record<Role, RoleCostProfile>;
  mail: TraceMail[];
  recordedWakes?: TraceWake[];
}

export interface ReplayOptions {
  debounceMs?: number;
  gapMs?: number;
  retryMs?: number;
  lowWindowMs?: number;
  escalateMs?: number;
  policy?: "urgency" | "legacy";
  perHighItemLatency?: Map<string, number>;
}

export interface LatencyStats {
  count: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

export interface WaitStats {
  count: number;
  p50Ms: number;
  maxMs: number;
}

export interface RoleReplayStats {
  role: Role;
  wakes: number;
  digests: number;
  extraPages: number;
  noActionWakes: number;
  itemsAcked: number;
  digestBytes: number;
  pageBytes: number;
  estimatedTokens: number;
  noActionTokens: number;
  wakesPerHour: number;
  noActionShare: number;
}

export interface RecordedComparison {
  recordedWakes: number;
  recordedNoActionWakes: number;
  replayWakes: number;
  replayNoActionWakes: number;
  recipientsCompared: number;
  wakeMismatches: number;
  noActionMismatches: number;
  mismatchedRecipients: number;
}

export interface ReplayTimings {
  totalMs: number;
  setupMs: number;
  ingestMs: number;
  flushMs: number;
  ackMs: number;
  scheduleMs: number;
}

export interface ReplayResult {
  traceName: string;
  windowHours: number;
  options: { debounceMs: number; gapMs: number; retryMs: number; lowWindowMs: number; policy: "urgency" | "legacy" };
  mailIngested: number;
  itemsAcked: number;
  wakes: number;
  digests: number;
  extraPages: number;
  noActionWakes: number;
  noActionShare: number;
  wakesPerHour: number;
  digestBytes: number;
  pageBytes: number;
  inboxOutputBytes: number;
  cosCopyBytes: number;
  highItemLatency: LatencyStats;
  cosDecisionLatency: LatencyStats;
  cosDecisionTimeoutBeforeDelivery: number;
  lowItemWait: WaitStats;
  estimatedTokens: number;
  noActionTokens: number;
  unreadActionableRemaining: number;
  errors: number;
  byRole: Record<Role, RoleReplayStats>;
  recordedWakes: number | null;
  recordedNoActionWakes: number | null;
  recordedComparison: RecordedComparison | null;
  timings: ReplayTimings;
}

export interface BenchmarkReport {
  traceName: string;
  runs: number;
  options: { debounceMs: number; gapMs: number; retryMs: number; lowWindowMs: number; policy: "urgency" | "legacy" };
  deterministic: boolean;
  baseline: ReplayResult;
  wallMs: { median: number; min: number; max: number; samples: number[] };
  limiter: { phase: string; sharePct: number; summary: string };
}

const ROLES: readonly Role[] = ["cos", "steward", "lead", "thread"];
const CURSOR_RE = /orch_ack\(through="([0-9a-f]{64})"\)/;

function roleOf(address: string): Role {
  if (address === "cos") return "cos";
  if (address === "steward") return "steward";
  if (address.startsWith("lead:")) return "lead";
  return "thread";
}

function projectOf(address: string): string | null {
  if (address.startsWith("lead:")) return address.slice(5);
  if (address.startsWith("thread:")) return address.split(":")[1] ?? null;
  return null;
}

function syntheticBody(bytes: number): string {
  const n = Math.max(0, Math.floor(bytes));
  if (n === 0) return "";
  return "x".repeat(n);
}

function emptyRoleStats(role: Role): RoleReplayStats {
  return {
    role,
    wakes: 0,
    digests: 0,
    extraPages: 0,
    noActionWakes: 0,
    itemsAcked: 0,
    digestBytes: 0,
    pageBytes: 0,
    estimatedTokens: 0,
    noActionTokens: 0,
    wakesPerHour: 0,
    noActionShare: 0,
  };
}

function compareRecorded(
  recorded: TraceWake[],
  replayByRecipient: Map<string, { wakes: number; noAction: number }>,
  replayWakes: number,
  replayNoActionWakes: number,
): RecordedComparison {
  const recByRecipient = new Map<string, { wakes: number; noAction: number }>();
  let recordedNoActionWakes = 0;
  for (const w of recorded) {
    const cur = recByRecipient.get(w.recipient) ?? { wakes: 0, noAction: 0 };
    cur.wakes++;
    if (w.noAction) {
      cur.noAction++;
      recordedNoActionWakes++;
    }
    recByRecipient.set(w.recipient, cur);
  }
  const allRecipients = new Set([...recByRecipient.keys(), ...replayByRecipient.keys()]);
  let wakeMismatches = 0;
  let noActionMismatches = 0;
  let mismatchedRecipients = 0;
  for (const r of allRecipients) {
    const rec = recByRecipient.get(r) ?? { wakes: 0, noAction: 0 };
    const rep = replayByRecipient.get(r) ?? { wakes: 0, noAction: 0 };
    const dw = Math.abs(rec.wakes - rep.wakes);
    const dn = Math.abs(rec.noAction - rep.noAction);
    wakeMismatches += dw;
    noActionMismatches += dn;
    if (dw > 0 || dn > 0) mismatchedRecipients++;
  }
  return {
    recordedWakes: recorded.length,
    recordedNoActionWakes,
    replayWakes,
    replayNoActionWakes,
    recipientsCompared: allRecipients.size,
    wakeMismatches,
    noActionMismatches,
    mismatchedRecipients,
  };
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p));
  return sorted[idx]!;
}

function measureCopyBytes(text: string): number {
  let total = 0;
  const blocks = text.split(/\n(?=\[)/);
  for (const b of blocks) {
    if (/^\[[^\]]+\] copy from /.test(b)) {
      total += Buffer.byteLength(b, "utf8");
    }
  }
  return total;
}

export async function replayInbox(trace: InboxTrace, opts: ReplayOptions = {}): Promise<ReplayResult> {
  const policy = opts.policy ?? "urgency";
  const options = {
    debounceMs: opts.debounceMs ?? 2_000,
    gapMs: opts.gapMs ?? 120_000,
    retryMs: opts.retryMs ?? 600_000,
    lowWindowMs: opts.lowWindowMs ?? (policy === "legacy" ? 0 : DEFAULT_LOW_WINDOW_MINUTES * 60_000),
    policy,
  };

  const tStart = performance.now();
  const db = new DatabaseSync(":memory:");
  migrate(db as unknown as Db);

  const sortedMail = [...trace.mail].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const firstAt = sortedMail[0]?.at ?? trace.window.from;
  let now = firstAt;

  const batch = new BatchInbox(db as unknown as Db, () => now);
  if (policy === "legacy") {
    setWakeRuleTier(db as unknown as Db, "message_default", "high", "replay", firstAt);
    batch.refreshRules();
  }
  const activeRules = batch.wakeRules();
  const agents = new Map<string, Agent>();
  const registerAgent = (address: string, role?: Role, project?: string | null): Agent => {
    const existing = agents.get(address);
    if (existing) return existing;
    const r = role ?? roleOf(address);
    const p = project !== undefined ? project : projectOf(address);
    const a: Agent = {
      threadId: `sim-${address}`,
      address,
      role: r,
      project: p,
      parentThreadId: null,
      status: "idle",
      idleAt: firstAt,
      activeAt: null,
      environmentId: null,
      mon: null,
      monPin: null,
      flags: "",
    };
    agents.set(address, a);
    return a;
  };

  for (const a of trace.agents) registerAgent(a.address, a.role, a.project);
  for (const m of sortedMail) {
    if (m.recipient && m.recipient !== "person" && m.recipient !== "orchestrator") registerAgent(m.recipient);
  }

  const mailById = new Map<string, TraceMail>();
  const insertItem = db.prepare(
    `INSERT INTO items(id,recipient,sender,kind,ref,body,send_key,needs_ack,state,attempts,queued_message_id,created_at)
     VALUES(?,?,?,?,?,?,NULL,?,'pending',0,NULL,?)`,
  );
  const unreadIdsStmt = db.prepare(`SELECT item_id FROM inbox_entries WHERE recipient=? AND acked_at IS NULL ORDER BY seq`);
  const closeOutcomeStmt = db.prepare(
    `UPDATE items SET state='closed',closed_at=?,outcome=COALESCE(outcome,'done') WHERE id=? AND state!='closed'`,
  );
  const lowKinds = lowWakeKinds(activeRules);
  const highWakeSql = lowKinds.length ? `wake_kind NOT IN (${lowKinds.map((k) => `'${k}'`).join(",")})` : "1";
  const unreadActionableStmt = db.prepare(
    `SELECT COUNT(*) AS n FROM inbox_entries WHERE acked_at IS NULL AND (needs_reply=1 OR (${highWakeSql} AND (due_at IS NULL OR due_at<=?)) OR (due_at IS NOT NULL AND due_at<=?))`,
  );

  const byRole: Record<Role, RoleReplayStats> = {
    cos: emptyRoleStats("cos"),
    steward: emptyRoleStats("steward"),
    lead: emptyRoleStats("lead"),
    thread: emptyRoleStats("thread"),
  };
  const replayByRecipient = new Map<string, { wakes: number; noAction: number }>();

  let errors = 0;
  let mailIngested = 0;
  let itemsAcked = 0;
  let wakes = 0;
  let digests = 0;
  let extraPages = 0;
  let noActionWakes = 0;
  let digestBytes = 0;
  let pageBytes = 0;
  let inboxOutputBytes = 0;
  let cosCopyBytes = 0;
  let estimatedTokens = 0;
  let noActionTokens = 0;
  const escalateMs = opts.escalateMs ?? 5 * 60_000;
  const highLatencies: number[] = [];
  const cosDecisionLatencies: number[] = [];
  let cosDecisionTimeoutBeforeDelivery = 0;
  const cosDecisionArrived = new Map<string, number>();
  const lowWaits: number[] = [];
  const itemMeta = new Map<string, { tier: "high" | "low"; cosLeadCopy: boolean; readyAt: number; arrivedAt: number }>();

  let ingestMs = 0;
  let flushMs = 0;
  let ackMs = 0;
  let scheduleMs = 0;
  const setupMs = performance.now() - tStart;

  const delivered: Array<{ agent: Agent; text: string }> = [];
  const flushOpts = {
    debounceMs: options.debounceMs,
    retryMs: options.retryMs,
    gapMs: options.gapMs,
    lowWindowMs: options.lowWindowMs,
    agent: (address: string) => agents.get(address) ?? null,
    held: () => false,
    deliver: async (a: Agent, text: string) => {
      delivered.push({ agent: a, text });
      return { delivery: "sent" as const };
    },
    log: () => {},
  };

  let idx = 0;
  const maxEnd = Math.max(trace.window.to, sortedMail.at(-1)?.at ?? trace.window.to) + Math.max(options.debounceMs, options.gapMs, options.lowWindowMs) + 60_000;

  for (;;) {
    const tSched0 = performance.now();
    const nextMailAt = idx < sortedMail.length ? sortedMail[idx]!.at : null;
    const nextWakeAt = batch.nextDue(now, undefined, undefined, now, options.lowWindowMs);
    scheduleMs += performance.now() - tSched0;

    let nextAt: number | null = null;
    if (nextMailAt !== null && nextWakeAt !== null) nextAt = Math.min(nextMailAt, nextWakeAt);
    else nextAt = nextMailAt ?? nextWakeAt;
    if (nextAt === null || nextAt > maxEnd) break;

    now = nextAt;
    let shouldFlush = nextWakeAt !== null && nextWakeAt <= now;

    const tIng0 = performance.now();
    while (idx < sortedMail.length && sortedMail[idx]!.at <= now) {
      const m = sortedMail[idx++]!;
      if (!m.recipient || m.recipient === "person" || m.recipient === "orchestrator") continue;
      mailById.set(m.id, m);
      const dueAt = m.dueAt ?? null;
      const body = syntheticBody(m.bytes);
      const isOmittedAgentSend =
        policy === "urgency" && m.kind === "message" && m.sender !== "orchestrator" && m.severity === "ACTION" && !m.needsReply && dueAt === null && !m.ref?.startsWith("d-");
      const explicitSeverity = !isOmittedAgentSend;
      const rawNeedsAck = m.needsAck ?? (m.severity === "ACTION" && m.kind !== "notice" && m.kind !== "copy");
      const needsAck = isOmittedAgentSend ? false : rawNeedsAck;
      insertItem.run(m.id, m.recipient, m.sender, m.kind, m.ref ?? null, body, needsAck ? 1 : 0, m.at);
      const item: Item = {
        id: m.id,
        recipient: m.recipient,
        sender: m.sender,
        kind: m.kind as Item["kind"],
        ref: m.ref ?? null,
        body,
        sendKey: null,
        needsAck,
        state: "pending",
        attempts: 0,
        queuedMessageId: null,
        createdAt: m.at,
        deliveredAt: null,
        closedAt: null,
        outcome: null,
        note: null,
        deadAt: null,
        onBoard: false,
        about: null,
      };
      batch.record(item, { severity: m.severity, needsReply: m.needsReply, dueAt, explicitSeverity });
      const cls = classifyWakeItem(
        { kind: m.kind, sender: m.sender, recipient: m.recipient, ref: m.ref ?? null, body, sendKey: null, severity: m.severity, explicitSeverity, needsAck, needsReply: m.needsReply, dueAt },
        activeRules,
      );
      const readyAt = !m.needsReply && dueAt !== null && dueAt > m.at ? dueAt : m.at;
      itemMeta.set(m.id, { tier: cls.tier, cosLeadCopy: cls.cosLeadCopy, readyAt, arrivedAt: m.at });
      if (m.recipient === "cos" && m.kind === "decision.new") cosDecisionArrived.set(m.id, m.at);
      mailIngested++;
      if (m.needsReply || (cls.tier === "high" && (dueAt === null || dueAt <= now || m.severity !== "INFO"))) {
        shouldFlush = true;
      }
    }
    ingestMs += performance.now() - tIng0;

    if (!shouldFlush) continue;

    delivered.length = 0;
    const tFlush0 = performance.now();
    await batch.flush(flushOpts);
    flushMs += performance.now() - tFlush0;

    if (!delivered.length) continue;

    const tAck0 = performance.now();
    for (const d of delivered) {
      const a = d.agent;
      const role = a.role;
      const rs = byRole[role];
      const bytes = Buffer.byteLength(d.text, "utf8");
      const hasDigest = d.text.includes("This is your digest:");
      wakes++;
      rs.wakes++;
      if (hasDigest) {
        digests++;
        rs.digests++;
      }
      digestBytes += bytes;
      rs.digestBytes += bytes;
      if (role === "cos") cosCopyBytes += measureCopyBytes(d.text);

      // Measure orch_inbox() listing output bytes for this wake's inbox state.
      const listPage = batch.read(a);
      inboxOutputBytes += Buffer.byteLength(JSON.stringify(listPage), "utf8");

      const unreadBefore = unreadIdsStmt.all(a.address) as { item_id: string }[];
      let wakeTriggeredAction = false;
      for (const u of unreadBefore) {
        const m = mailById.get(u.item_id);
        if (m && m.triggeredAction !== false && (m.severity !== "INFO" || m.needsReply || (m.dueAt != null && m.dueAt <= now) || m.kind.startsWith("deliverable."))) {
          wakeTriggeredAction = true;
          break;
        }
      }

      const cursorMatch = CURSOR_RE.exec(d.text);
      let ackedHere = 0;
      if (cursorMatch) {
        ackedHere += batch.ack(a, cursorMatch[1]!);
      }

      // Drain remaining unread pages when a burst exceeds WAKE_DIGEST_CAP or an item exceeds INBOX_READ_BUDGET.
      for (let guard = 0; guard < 128; guard++) {
        const remaining = unreadIdsStmt.all(a.address) as { item_id: string }[];
        if (!remaining.length) break;
        const page = batch.read(a);
        extraPages++;
        rs.extraPages++;
        const fetchedBytes = Buffer.byteLength(page.text, "utf8");
        pageBytes += fetchedBytes;
        rs.pageBytes += fetchedBytes;
        inboxOutputBytes += Buffer.byteLength(JSON.stringify(page), "utf8");
        if (role === "cos") cosCopyBytes += measureCopyBytes(page.text);
        if (page.cursor) {
          ackedHere += batch.ack(a, page.cursor);
          continue;
        }
        const firstId = remaining[0]!.item_id;
        const m = mailById.get(firstId);
        if (!m) {
          errors++;
          break;
        }
        const body = syntheticBody(m.bytes);
        const totalParts = Math.max(1, Math.ceil(Math.max(1, body.length) / 4096));
        const stubItem: Item = {
          id: m.id,
          recipient: m.recipient,
          sender: m.sender,
          kind: m.kind as Item["kind"],
          ref: m.ref ?? null,
          body,
          sendKey: null,
          needsAck: Boolean(m.needsAck),
          state: "pending",
          attempts: 0,
          queuedMessageId: null,
          createdAt: m.at,
          deliveredAt: null,
          closedAt: null,
          outcome: null,
          note: null,
          deadAt: null,
          onBoard: false,
          about: null,
        };
        for (let part = 1; part <= totalParts; part++) {
          const partText = batch.readItem(a, stubItem, body, body, part);
          const partBytes = Buffer.byteLength(partText, "utf8");
          pageBytes += partBytes;
          rs.pageBytes += partBytes;
          inboxOutputBytes += partBytes;
        }
      }

      for (const u of unreadBefore) {
        const decArrived = cosDecisionArrived.get(u.item_id);
        if (decArrived !== undefined) {
          const lat = Math.max(0, now - decArrived);
          cosDecisionLatencies.push(lat);
          if (lat >= escalateMs) cosDecisionTimeoutBeforeDelivery++;
          cosDecisionArrived.delete(u.item_id);
        }
        const meta = itemMeta.get(u.item_id);
        if (meta) {
          if (meta.tier === "high") {
            const lat = Math.max(0, now - meta.readyAt);
            highLatencies.push(lat);
            opts.perHighItemLatency?.set(u.item_id, lat);
          } else if (!meta.cosLeadCopy) {
            lowWaits.push(Math.max(0, now - meta.arrivedAt));
          }
          itemMeta.delete(u.item_id);
        }
        closeOutcomeStmt.run(now, u.item_id);
      }

      itemsAcked += ackedHere;
      rs.itemsAcked += ackedHere;

      const cost = trace.costModel[role];
      const isNoAction = !wakeTriggeredAction;
      const wakeCost = isNoAction ? (cost.noActionTokensPerWake ?? cost.tokensPerWake) : cost.tokensPerWake;
      if (isNoAction) {
        noActionWakes++;
        rs.noActionWakes++;
        noActionTokens += wakeCost;
        rs.noActionTokens += wakeCost;
      }
      estimatedTokens += wakeCost;
      rs.estimatedTokens += wakeCost;

      const recStats = replayByRecipient.get(a.address) ?? { wakes: 0, noAction: 0 };
      recStats.wakes++;
      if (isNoAction) recStats.noAction++;
      replayByRecipient.set(a.address, recStats);
    }
    ackMs += performance.now() - tAck0;
  }

  const unreadRem = (unreadActionableStmt.get(now, now) as { n: number }).n;
  db.close();

  for (const [, arrivedAt] of cosDecisionArrived) {
    if (now - arrivedAt >= escalateMs) cosDecisionTimeoutBeforeDelivery++;
  }
  highLatencies.sort((a, b) => a - b);
  cosDecisionLatencies.sort((a, b) => a - b);
  lowWaits.sort((a, b) => a - b);
  const highItemLatency: LatencyStats = {
    count: highLatencies.length,
    p50Ms: percentile(highLatencies, 0.5),
    p95Ms: percentile(highLatencies, 0.95),
    maxMs: highLatencies.length ? highLatencies.at(-1)! : 0,
  };
  const cosDecisionLatency: LatencyStats = {
    count: cosDecisionLatencies.length,
    p50Ms: percentile(cosDecisionLatencies, 0.5),
    p95Ms: percentile(cosDecisionLatencies, 0.95),
    maxMs: cosDecisionLatencies.length ? cosDecisionLatencies.at(-1)! : 0,
  };
  const lowItemWait: WaitStats = {
    count: lowWaits.length,
    p50Ms: percentile(lowWaits, 0.5),
    maxMs: lowWaits.length ? lowWaits.at(-1)! : 0,
  };

  const hours = trace.window.hours > 0 ? trace.window.hours : Math.max(1, (trace.window.to - trace.window.from) / 3_600_000);
  for (const r of ROLES) {
    const rs = byRole[r];
    rs.wakesPerHour = rs.wakes / hours;
    rs.noActionShare = rs.wakes > 0 ? rs.noActionWakes / rs.wakes : 0;
  }

  const recordedComparison = trace.recordedWakes
    ? compareRecorded(trace.recordedWakes, replayByRecipient, wakes, noActionWakes)
    : null;

  const totalMs = performance.now() - tStart;
  return {
    traceName: trace.name,
    windowHours: hours,
    options,
    mailIngested,
    itemsAcked,
    wakes,
    digests,
    extraPages,
    noActionWakes,
    noActionShare: wakes > 0 ? noActionWakes / wakes : 0,
    wakesPerHour: wakes / hours,
    digestBytes,
    pageBytes,
    inboxOutputBytes,
    cosCopyBytes,
    highItemLatency,
    cosDecisionLatency,
    cosDecisionTimeoutBeforeDelivery,
    lowItemWait,
    estimatedTokens,
    noActionTokens,
    unreadActionableRemaining: unreadRem,
    errors,
    byRole,
    recordedWakes: recordedComparison ? recordedComparison.recordedWakes : null,
    recordedNoActionWakes: recordedComparison ? recordedComparison.recordedNoActionWakes : null,
    recordedComparison,
    timings: { totalMs, setupMs, ingestMs, flushMs, ackMs, scheduleMs },
  };
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1]! + s[mid]!) / 2 : s[mid]!;
}

function identifyLimiter(timings: ReplayTimings[]): { phase: string; sharePct: number; summary: string } {
  const phases: Array<[string, string, number]> = [
    ["BatchInbox.flush()", "SQLite queries and digest assembly in BatchInbox.flush() on one core", median(timings.map((t) => t.flushMs))],
    ["ingest/record", "SQLite item inserts and BatchInbox.record() on one core", median(timings.map((t) => t.ingestMs))],
    ["ack/read", "cursor acknowledgement and multi-page inbox reads on one core", median(timings.map((t) => t.ackMs))],
    ["schedule", "BatchInbox.nextDue() timer scans on one core", median(timings.map((t) => t.scheduleMs))],
    ["setup", "in-memory SQLite schema migration", median(timings.map((t) => t.setupMs))],
  ];
  const total = Math.max(0.001, phases.reduce((acc, p) => acc + p[2], 0));
  phases.sort((a, b) => b[2] - a[2]);
  const [phase, desc, ms] = phases[0]!;
  const sharePct = (ms / total) * 100;
  return { phase, sharePct, summary: `bound by ${desc} (${sharePct.toFixed(1)}% of replay time)` };
}

function stripTimings(result: ReplayResult): Omit<ReplayResult, "timings"> {
  const { timings: _timings, ...rest } = result;
  return rest;
}

export async function runBenchmark(trace: InboxTrace, opts: ReplayOptions = {}, runs = 5): Promise<BenchmarkReport> {
  const count = Math.max(1, Math.floor(runs));
  const results: ReplayResult[] = [];
  for (let i = 0; i < count; i++) {
    results.push(await replayInbox(trace, opts));
  }
  const first = results[0]!;
  const baselineComparable = stripTimings(first);
  const deterministic = results.every((r) => isDeepStrictEqual(stripTimings(r), baselineComparable));
  const samples = results.map((r) => Number(r.timings.totalMs.toFixed(2)));
  const limiter = identifyLimiter(results.map((r) => r.timings));
  return {
    traceName: trace.name,
    runs: count,
    options: first.options,
    deterministic,
    baseline: first,
    wallMs: {
      median: Number(median(samples).toFixed(2)),
      min: Math.min(...samples),
      max: Math.max(...samples),
      samples,
    },
    limiter,
  };
}

function fmtInt(n: number): string {
  return Math.round(n).toLocaleString("en-US");
}

function fmtTok(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
}

function fmtMs(ms: number): string {
  if (ms >= 60_000) return `${(ms / 60_000).toFixed(2)}m`;
  if (ms >= 1_000) return `${(ms / 1_000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

export function formatBenchmarkReport(report: BenchmarkReport): string {
  const b = report.baseline;
  const lines = [
    `Inbox Replay Baseline (${report.traceName})`,
    `Options: policy=${report.options.policy} debounce=${report.options.debounceMs}ms gap=${report.options.gapMs}ms low_window=${Math.round(report.options.lowWindowMs / 60_000)}m retry=${report.options.retryMs}ms | runs=${report.runs} | deterministic=${report.deterministic}`,
    `Real work: mail=${fmtInt(b.mailIngested)} acked=${fmtInt(b.itemsAcked)} unread_actionable=${b.unreadActionableRemaining} errors=${b.errors}`,
    `Wakes: ${fmtInt(b.wakes)} (${b.wakesPerHour.toFixed(2)}/hr) | digests=${fmtInt(b.digests)} (${(b.digestBytes / 1e6).toFixed(2)} MB) | extra_pages=${fmtInt(b.extraPages)} (${(b.pageBytes / 1e6).toFixed(2)} MB)`,
    `No-action wakes: ${fmtInt(b.noActionWakes)} (${(b.noActionShare * 100).toFixed(1)}%) | est_tokens=${fmtTok(b.estimatedTokens)} (no_action=${fmtTok(b.noActionTokens)})`,
    `CoS copies: ${(b.cosCopyBytes / 1e6).toFixed(2)} MB | orch_inbox output: ${(b.inboxOutputBytes / 1e6).toFixed(2)} MB`,
    `High-item latency (${fmtInt(b.highItemLatency.count)}): p50=${fmtMs(b.highItemLatency.p50Ms)} p95=${fmtMs(b.highItemLatency.p95Ms)} max=${fmtMs(b.highItemLatency.maxMs)} | Low-item wait (${fmtInt(b.lowItemWait.count)}): p50=${fmtMs(b.lowItemWait.p50Ms)} max=${fmtMs(b.lowItemWait.maxMs)}`,
    `CoS decision.new (${fmtInt(b.cosDecisionLatency.count)}): p50=${fmtMs(b.cosDecisionLatency.p50Ms)} p95=${fmtMs(b.cosDecisionLatency.p95Ms)} max=${fmtMs(b.cosDecisionLatency.maxMs)} | timeout_before_delivery=${fmtInt(b.cosDecisionTimeoutBeforeDelivery)}`,
  ];
  if (b.recordedComparison) {
    const c = b.recordedComparison;
    lines.push(
      `Recorded vs replay: recorded=${fmtInt(c.recordedWakes)} (no-action=${fmtInt(c.recordedNoActionWakes)}) | wake_mismatches=${fmtInt(c.wakeMismatches)} no_action_mismatches=${fmtInt(c.noActionMismatches)} mismatched_recipients=${fmtInt(c.mismatchedRecipients)}/${fmtInt(c.recipientsCompared)}`,
    );
  }
  lines.push(
    `Timing: median ${report.wallMs.median} ms over ${report.runs} runs (range ${report.wallMs.min}–${report.wallMs.max} ms), ${report.limiter.summary}`,
    `By role:`,
  );
  for (const r of ROLES) {
    const s = b.byRole[r];
    lines.push(
      `  ${r.padEnd(8)} wakes=${String(s.wakes).padStart(6)} (${s.wakesPerHour.toFixed(2).padStart(6)}/hr) digests=${String(s.digests).padStart(6)} extra_pages=${String(s.extraPages).padStart(4)} no_action=${String(s.noActionWakes).padStart(5)} (${(s.noActionShare * 100).toFixed(1).padStart(5)}%) est_tokens=${fmtTok(s.estimatedTokens).padStart(7)}`,
    );
  }
  return lines.join("\n");
}

function defaultFixturePath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "..", "test", "fixtures", "inbox-trace.json");
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let tracePath = defaultFixturePath();
  let runs = 5;
  let debounceMs: number | undefined;
  let gapMs: number | undefined;
  let retryMs: number | undefined;
  let lowWindowMs: number | undefined;
  let policy: "urgency" | "legacy" | undefined;
  let json = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--trace" && args[i + 1]) tracePath = resolve(args[++i]!);
    else if (a === "--runs" && args[i + 1]) runs = Number(args[++i]!);
    else if (a === "--debounce-ms" && args[i + 1]) debounceMs = Number(args[++i]!);
    else if (a === "--gap-ms" && args[i + 1]) gapMs = Number(args[++i]!);
    else if (a === "--retry-ms" && args[i + 1]) retryMs = Number(args[++i]!);
    else if (a === "--low-window-min" && args[i + 1]) lowWindowMs = Number(args[++i]!) * 60_000;
    else if (a === "--legacy") policy = "legacy";
    else if (a === "--json") json = true;
  }

  const trace = JSON.parse(readFileSync(tracePath, "utf8")) as InboxTrace;
  const report = await runBenchmark(trace, { debounceMs, gapMs, retryMs, lowWindowMs, policy }, runs);
  console.log(json ? JSON.stringify(report, null, 2) : formatBenchmarkReport(report));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
