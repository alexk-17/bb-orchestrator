import { z } from "zod";
import { tx, type Db } from "./db.ts";
import { EngineError } from "./model.ts";

function randomHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  globalThis.crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

export type UrgencyTier = "high" | "low";
export const URGENCY_TIERS = ["high", "low"] as const;

export const DEFAULT_LOW_WINDOW_MINUTES = 60;
export const MIN_LOW_WINDOW_MINUTES = 1;
export const MAX_LOW_WINDOW_MINUTES = 240;

export interface FixedWakeKindSpec {
  id: string;
  label: string;
  description: string;
}

export interface ConfigurableWakeKindSpec {
  id: ConfigurableWakeKind;
  label: string;
  description: string;
  defaultTier: UrgencyTier;
}

export const ALWAYS_HIGH_KINDS: readonly FixedWakeKindSpec[] = [
  { id: "decisions", label: "Decisions, answers & relays", description: "New questions, decision answers, deferred decisions, and decision relays (ref=d-…)." },
  { id: "owner_direct", label: "The owner's direct messages", description: "Direct messages from the owner to leads or the CoS, and owner action notices." },
  { id: "deliverables", label: "Deliverables", description: "Deliverable approvals, change requests, and next steps." },
  { id: "needs_reply_due", label: "Needs reply or due time", description: "Any message marked needs_reply=true or carrying a due_at deadline." },
  { id: "failures_stuck", label: "Failures & stuck alerts", description: "Host alarms, thread failures, prompt blocks, dead wakes, and stuck-inbox alerts." },
  { id: "thread_reports", label: "Thread reports & questions", description: "Thread reports (orch_report) and worker questions to their lead." },
] as const;

export const CONFIGURABLE_WAKE_KINDS = [
  { id: "message_action", label: "Explicit ACTION mail", description: "orch_send called with severity=\"ACTION\" (without needs_reply).", defaultTier: "high" },
  { id: "message_default", label: "Default mail (no severity)", description: "orch_send called with no severity and no needs_reply.", defaultTier: "low" },
  { id: "info_mail", label: "INFO mail", description: "Messages and general notices marked severity=\"INFO\".", defaultTier: "low" },
  { id: "ack_notice", label: "Ack notices", description: "Automatic acknowledgment receipts sent back to senders.", defaultTier: "low" },
  { id: "read_only_copy", label: "Read-only copies", description: "Read-only copies (lead-to-lead copies wait for the CoS's next wake).", defaultTier: "low" },
  { id: "turn_end", label: "Finished-a-turn notices", description: "Supervisor notices that a thread finished a turn.", defaultTier: "low" },
  { id: "status_echo", label: "Status echoes & passive notices", description: "Status reminders, stale-task checks, and passive system notices.", defaultTier: "low" },
] as const;

export type ConfigurableWakeKind = (typeof CONFIGURABLE_WAKE_KINDS)[number]["id"];
export const CONFIGURABLE_WAKE_KIND_IDS = CONFIGURABLE_WAKE_KINDS.map((k) => k.id) as [ConfigurableWakeKind, ...ConfigurableWakeKind[]];
const CONFIGURABLE_SET = new Set<string>(CONFIGURABLE_WAKE_KIND_IDS);
const ALWAYS_HIGH_SET = new Set<string>(ALWAYS_HIGH_KINDS.map((k) => k.id));

export const DEFAULT_TIERS: Readonly<Record<ConfigurableWakeKind, UrgencyTier>> = Object.fromEntries(
  CONFIGURABLE_WAKE_KINDS.map((k) => [k.id, k.defaultTier]),
) as Record<ConfigurableWakeKind, UrgencyTier>;

export interface WakeRulesState {
  lowWindowMinutes: number;
  tiers: Record<ConfigurableWakeKind, UrgencyTier>;
  updatedAt: number | null;
  updatedBy: string | null;
}

export interface WakeRuleHistoryEntry {
  seq: number;
  action: "set_tier" | "set_window" | "reset" | "propose" | "apply_proposal" | "dismiss_proposal";
  target: string;
  prev: unknown;
  next: unknown;
  note: string | null;
  by: string;
  at: number;
}

export interface WakeRuleProposal {
  id: string;
  target: string;
  proposedValue: string;
  reason: string;
  by: string;
  state: "open" | "applied" | "dismissed";
  createdAt: number;
  decidedAt: number | null;
  decidedBy: string | null;
}

export const wakeRuleTierBody = z.object({
  kind: z.enum(CONFIGURABLE_WAKE_KIND_IDS),
  tier: z.enum(URGENCY_TIERS),
}).strict();

export const wakeRuleWindowBody = z.object({
  lowWindowMinutes: z.number().int().min(MIN_LOW_WINDOW_MINUTES).max(MAX_LOW_WINDOW_MINUTES),
}).strict();

export const wakeRuleProposalDecisionBody = z.object({
  id: z.string().trim().min(1).max(64),
  decision: z.enum(["apply", "dismiss"]),
}).strict();

export const wakeRuleResetBody = z.object({}).strict();

export interface WakeClassificationInput {
  kind: string;
  sender: string;
  recipient: string;
  ref?: string | null;
  body?: string;
  sendKey?: string | null;
  severity: string;
  explicitSeverity?: boolean;
  needsAck?: boolean;
  needsReply?: boolean;
  dueAt?: number | null;
}

export interface WakeClassification {
  tier: UrgencyTier;
  wakeKind: string;
  fixed: boolean;
  cosLeadCopy: boolean;
}

export function resolveWakeTier(wakeKind: string, rules: WakeRulesState = defaultWakeRules()): UrgencyTier {
  if (CONFIGURABLE_SET.has(wakeKind)) {
    const k = wakeKind as ConfigurableWakeKind;
    return rules.tiers[k] ?? DEFAULT_TIERS[k];
  }
  return "high";
}

export function lowWakeKinds(rules: WakeRulesState = defaultWakeRules()): ConfigurableWakeKind[] {
  return CONFIGURABLE_WAKE_KIND_IDS.filter((k) => (rules.tiers[k] ?? DEFAULT_TIERS[k]) === "low");
}

export function defaultWakeRules(): WakeRulesState {
  return {
    lowWindowMinutes: DEFAULT_LOW_WINDOW_MINUTES,
    tiers: { ...DEFAULT_TIERS },
    updatedAt: null,
    updatedBy: null,
  };
}

export function classifyWakeItem(input: WakeClassificationInput, rules: WakeRulesState = defaultWakeRules()): WakeClassification {
  const { kind, sender, recipient, ref = null, body = "", sendKey = null, severity, explicitSeverity = false, needsAck = false, needsReply = false, dueAt = null } = input;
  const cosLeadCopy = recipient === "cos" && kind === "copy" && sender.startsWith("lead:");

  // Always-high invariants are fixed and never overridden by configurable rules.
  if (kind === "decision.new" || kind === "decision.answer" || kind === "decision.deferred") {
    return { tier: "high", wakeKind: "decisions", fixed: true, cosLeadCopy: false };
  }
  if ((kind === "message" || kind === "copy") && typeof ref === "string" && ref.startsWith("d-")) {
    return { tier: "high", wakeKind: "decisions", fixed: true, cosLeadCopy: false };
  }
  if (kind === "owner.message" || kind === "owner.cos" || (sender === "person" && (kind === "notice" || kind === "copy"))) {
    return { tier: "high", wakeKind: "owner_direct", fixed: true, cosLeadCopy: false };
  }
  if (kind === "deliverable.approved" || kind === "deliverable.changes" || kind === "deliverable.next") {
    return { tier: "high", wakeKind: "deliverables", fixed: true, cosLeadCopy: false };
  }
  if (needsReply || dueAt != null) {
    return { tier: "high", wakeKind: "needs_reply_due", fixed: true, cosLeadCopy: false };
  }
  if (kind === "message" && needsAck && sender === "orchestrator") {
    return { tier: "high", wakeKind: "needs_reply_due", fixed: true, cosLeadCopy: false };
  }
  if (kind === "alarm") {
    return { tier: "high", wakeKind: "failures_stuck", fixed: true, cosLeadCopy: false };
  }
  if (kind === "notice" && severity === "ACTION") {
    const wakeKind = sender.startsWith("thread:") ? "thread_reports" : "failures_stuck";
    return { tier: "high", wakeKind, fixed: true, cosLeadCopy: false };
  }

  let configurable: ConfigurableWakeKind = "info_mail";
  if (kind === "copy") {
    configurable = "read_only_copy";
  } else if (kind === "notice") {
    if (sendKey?.startsWith("acknote:") || /\backed your\b/i.test(body)) configurable = "ack_notice";
    else if (/\bfinished a turn\b/i.test(body)) configurable = "turn_end";
    else if (sender === "orchestrator" || /status on the project page|stale|role's orchestrator tools|daily stale-thread/i.test(body)) configurable = "status_echo";
    else configurable = "info_mail";
  } else if (kind === "message") {
    if (explicitSeverity && severity === "INFO") configurable = "info_mail";
    else if (needsAck || (explicitSeverity && severity === "ACTION")) configurable = "message_action";
    else configurable = "message_default";
  }

  const tier = resolveWakeTier(configurable, rules);
  return { tier, wakeKind: configurable, fixed: false, cosLeadCopy };
}

export function ensureWakeRuleTables(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS wake_rules (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      updated_by TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS wake_rule_history (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      action TEXT NOT NULL CHECK (action IN ('set_tier', 'set_window', 'reset', 'propose', 'apply_proposal', 'dismiss_proposal')),
      target TEXT NOT NULL,
      prev_json TEXT,
      next_json TEXT,
      note TEXT,
      by_address TEXT NOT NULL,
      at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS wake_rule_history_at ON wake_rule_history (at, seq);
    CREATE TABLE IF NOT EXISTS wake_rule_proposals (
      id TEXT PRIMARY KEY,
      target TEXT NOT NULL,
      proposed_value TEXT NOT NULL,
      reason TEXT NOT NULL,
      by_address TEXT NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('open', 'applied', 'dismissed')),
      created_at INTEGER NOT NULL,
      decided_at INTEGER,
      decided_by TEXT
    );
    CREATE INDEX IF NOT EXISTS wake_rule_proposals_state ON wake_rule_proposals (state, created_at);
  `);
}

export function loadWakeRules(db: Db): WakeRulesState {
  const state = defaultWakeRules();
  const rows = db.prepare(`SELECT key, value, updated_at, updated_by FROM wake_rules`).all() as {
    key: string;
    value: string;
    updated_at: number;
    updated_by: string;
  }[];
  for (const r of rows) {
    if (r.key === "low_window_minutes") {
      const n = Number(r.value);
      if (Number.isInteger(n) && n >= MIN_LOW_WINDOW_MINUTES && n <= MAX_LOW_WINDOW_MINUTES) {
        state.lowWindowMinutes = n;
      }
    } else if (r.key.startsWith("tier:")) {
      const kind = r.key.slice(5);
      if (CONFIGURABLE_SET.has(kind) && (r.value === "high" || r.value === "low")) {
        state.tiers[kind as ConfigurableWakeKind] = r.value;
      }
    }
    if (state.updatedAt === null || r.updated_at > state.updatedAt) {
      state.updatedAt = r.updated_at;
      state.updatedBy = r.updated_by;
    }
  }
  return state;
}

function recordHistory(
  db: Db,
  action: WakeRuleHistoryEntry["action"],
  target: string,
  prev: unknown,
  next: unknown,
  note: string | null,
  by: string,
  at: number,
): void {
  db.prepare(
    `INSERT INTO wake_rule_history(action, target, prev_json, next_json, note, by_address, at) VALUES(?, ?, ?, ?, ?, ?, ?)`,
  ).run(action, target, prev === undefined ? null : JSON.stringify(prev), next === undefined ? null : JSON.stringify(next), note, by, at);
}

export function validateConfigurableTarget(target: string): void {
  if (target === "low_window_minutes") return;
  if (ALWAYS_HIGH_SET.has(target)) {
    throw new EngineError("forbidden", `${target} is always high and cannot be changed`);
  }
  if (!CONFIGURABLE_SET.has(target)) {
    throw new EngineError("invalid", `unknown wake rule kind: ${target}`);
  }
}

export function setWakeRuleTier(db: Db, kind: string, tier: UrgencyTier, by: string, now: number, note: string | null = null): WakeRulesState {
  validateConfigurableTarget(kind);
  if (kind === "low_window_minutes") throw new EngineError("invalid", "use setWakeWindowMinutes for low_window_minutes");
  if (tier !== "high" && tier !== "low") throw new EngineError("invalid", "tier must be high or low");
  return tx(db, () => {
    const before = loadWakeRules(db);
    const prev = before.tiers[kind as ConfigurableWakeKind];
    db.prepare(
      `INSERT INTO wake_rules(key, value, updated_at, updated_by) VALUES(?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
    ).run(`tier:${kind}`, tier, now, by);
    recordHistory(db, "set_tier", kind, prev, tier, note, by, now);
    return loadWakeRules(db);
  });
}

export function setWakeWindowMinutes(db: Db, minutes: number, by: string, now: number, note: string | null = null): WakeRulesState {
  if (!Number.isInteger(minutes) || minutes < MIN_LOW_WINDOW_MINUTES || minutes > MAX_LOW_WINDOW_MINUTES) {
    throw new EngineError("invalid", `window length must be an integer between ${MIN_LOW_WINDOW_MINUTES} and ${MAX_LOW_WINDOW_MINUTES} minutes`);
  }
  return tx(db, () => {
    const before = loadWakeRules(db);
    db.prepare(
      `INSERT INTO wake_rules(key, value, updated_at, updated_by) VALUES('low_window_minutes', ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
    ).run(String(minutes), now, by);
    recordHistory(db, "set_window", "low_window_minutes", before.lowWindowMinutes, minutes, note, by, now);
    return loadWakeRules(db);
  });
}

export function resetWakeRules(db: Db, by: string, now: number): WakeRulesState {
  return tx(db, () => {
    const before = loadWakeRules(db);
    db.prepare(`DELETE FROM wake_rules`).run();
    const after = loadWakeRules(db);
    recordHistory(db, "reset", "all", { lowWindowMinutes: before.lowWindowMinutes, tiers: before.tiers }, { lowWindowMinutes: after.lowWindowMinutes, tiers: after.tiers }, null, by, now);
    return after;
  });
}

export function listWakeRuleHistory(db: Db, limit = 30): WakeRuleHistoryEntry[] {
  const cap = Math.min(Math.max(Math.trunc(limit), 0), 100);
  if (cap === 0) return [];
  const rows = db
    .prepare(`SELECT seq, action, target, prev_json, next_json, note, by_address, at FROM wake_rule_history ORDER BY seq DESC LIMIT ?`)
    .all(cap) as {
    seq: number;
    action: WakeRuleHistoryEntry["action"];
    target: string;
    prev_json: string | null;
    next_json: string | null;
    note: string | null;
    by_address: string;
    at: number;
  }[];
  return rows.map((r) => ({
    seq: r.seq,
    action: r.action,
    target: r.target,
    prev: r.prev_json !== null ? JSON.parse(r.prev_json) : null,
    next: r.next_json !== null ? JSON.parse(r.next_json) : null,
    note: r.note,
    by: r.by_address,
    at: r.at,
  }));
}

export function proposeWakeRuleChange(
  db: Db,
  target: string,
  proposedValue: string,
  reason: string,
  by: string,
  now: number,
): WakeRuleProposal {
  validateConfigurableTarget(target);
  const why = reason.trim();
  if (!why || why.length > 400) throw new EngineError("invalid", "reason must be 1 to 400 characters");
  if (target === "low_window_minutes") {
    const n = Number(proposedValue);
    if (!Number.isInteger(n) || n < MIN_LOW_WINDOW_MINUTES || n > MAX_LOW_WINDOW_MINUTES) {
      throw new EngineError("invalid", `proposed window must be an integer between ${MIN_LOW_WINDOW_MINUTES} and ${MAX_LOW_WINDOW_MINUTES} minutes`);
    }
  } else if (proposedValue !== "high" && proposedValue !== "low") {
    throw new EngineError("invalid", "proposed tier must be high or low");
  }
  return tx(db, () => {
    const rules = loadWakeRules(db);
    const current = target === "low_window_minutes" ? String(rules.lowWindowMinutes) : rules.tiers[target as ConfigurableWakeKind];
    if (current === proposedValue) {
      throw new EngineError("invalid", `${target} is already ${proposedValue}`);
    }
    const id = `wrp-${randomHex(5)}`;
    db.prepare(
      `INSERT INTO wake_rule_proposals(id, target, proposed_value, reason, by_address, state, created_at)
       VALUES(?, ?, ?, ?, ?, 'open', ?)`,
    ).run(id, target, proposedValue, why, by, now);
    recordHistory(db, "propose", target, current, proposedValue, why, by, now);
    return {
      id,
      target,
      proposedValue,
      reason: why,
      by,
      state: "open",
      createdAt: now,
      decidedAt: null,
      decidedBy: null,
    };
  });
}

export function listWakeRuleProposals(db: Db, includeDecided = false): WakeRuleProposal[] {
  const rows = db
    .prepare(
      includeDecided
        ? `SELECT id, target, proposed_value, reason, by_address, state, created_at, decided_at, decided_by FROM wake_rule_proposals ORDER BY created_at DESC LIMIT 50`
        : `SELECT id, target, proposed_value, reason, by_address, state, created_at, decided_at, decided_by FROM wake_rule_proposals WHERE state='open' ORDER BY created_at DESC LIMIT 50`,
    )
    .all() as {
    id: string;
    target: string;
    proposed_value: string;
    reason: string;
    by_address: string;
    state: WakeRuleProposal["state"];
    created_at: number;
    decided_at: number | null;
    decided_by: string | null;
  }[];
  return rows.map((r) => ({
    id: r.id,
    target: r.target,
    proposedValue: r.proposed_value,
    reason: r.reason,
    by: r.by_address,
    state: r.state,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
    decidedBy: r.decided_by,
  }));
}

export function decideWakeRuleProposal(
  db: Db,
  id: string,
  decision: "apply" | "dismiss",
  by: string,
  now: number,
): { proposal: WakeRuleProposal; rules: WakeRulesState } {
  return tx(db, () => {
    const row = db
      .prepare(`SELECT id, target, proposed_value, reason, by_address, state, created_at, decided_at, decided_by FROM wake_rule_proposals WHERE id=?`)
      .get(id) as {
      id: string;
      target: string;
      proposed_value: string;
      reason: string;
      by_address: string;
      state: WakeRuleProposal["state"];
      created_at: number;
      decided_at: number | null;
      decided_by: string | null;
    } | undefined;
    if (!row) throw new EngineError("not_found", `no wake rule proposal ${id}`);
    if (row.state !== "open") throw new EngineError("bad_state", `proposal ${id} is already ${row.state}`);
    const nextState = decision === "apply" ? "applied" : "dismissed";
    db.prepare(`UPDATE wake_rule_proposals SET state=?, decided_at=?, decided_by=? WHERE id=?`).run(nextState, now, by, id);
    const before = loadWakeRules(db);
    if (decision === "apply") {
      if (row.target === "low_window_minutes") {
        const n = Number(row.proposed_value);
        db.prepare(
          `INSERT INTO wake_rules(key, value, updated_at, updated_by) VALUES('low_window_minutes', ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
        ).run(String(n), now, by);
        recordHistory(db, "apply_proposal", row.target, before.lowWindowMinutes, n, `${id}: ${row.reason}`, by, now);
      } else {
        validateConfigurableTarget(row.target);
        const prev = before.tiers[row.target as ConfigurableWakeKind];
        db.prepare(
          `INSERT INTO wake_rules(key, value, updated_at, updated_by) VALUES(?, ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, updated_by=excluded.updated_by`,
        ).run(`tier:${row.target}`, row.proposed_value, now, by);
        recordHistory(db, "apply_proposal", row.target, prev, row.proposed_value, `${id}: ${row.reason}`, by, now);
      }
    } else {
      const current = row.target === "low_window_minutes" ? before.lowWindowMinutes : before.tiers[row.target as ConfigurableWakeKind];
      recordHistory(db, "dismiss_proposal", row.target, current, row.proposed_value, `${id}: ${row.reason}`, by, now);
    }
    const rules = loadWakeRules(db);
    return {
      proposal: {
        id: row.id,
        target: row.target,
        proposedValue: row.proposed_value,
        reason: row.reason,
        by: row.by_address,
        state: nextState,
        createdAt: row.created_at,
        decidedAt: now,
        decidedBy: by,
      },
      rules,
    };
  });
}

export function formatWakeRulesSummary(
  rules: WakeRulesState,
  proposals: readonly WakeRuleProposal[],
  history: readonly WakeRuleHistoryEntry[],
): string {
  const lines: string[] = [
    `Low-urgency batch window: ${rules.lowWindowMinutes} min`,
    `Configurable message kinds:`,
  ];
  for (const k of CONFIGURABLE_WAKE_KINDS) {
    lines.push(`- ${k.id}: ${rules.tiers[k.id]} (default ${k.defaultTier}) — ${k.label}`);
  }
  lines.push(`Always high (fixed):`);
  for (const k of ALWAYS_HIGH_KINDS) {
    lines.push(`- ${k.id}: high — ${k.label}`);
  }
  const open = proposals.filter((p) => p.state === "open");
  if (open.length) {
    lines.push(`Open proposals (${open.length}):`);
    for (const p of open) {
      lines.push(`- ${p.id}: ${p.target} -> ${p.proposedValue} (by ${p.by}): ${p.reason}`);
    }
  } else {
    lines.push(`Open proposals: none.`);
  }
  if (history.length) {
    lines.push(`Recent history (${history.length}):`);
    for (const h of history) {
      lines.push(`- #${h.seq} ${h.action} ${h.target}: ${JSON.stringify(h.prev)} -> ${JSON.stringify(h.next)} by ${h.by} at ${new Date(h.at).toISOString()}${h.note ? ` (${h.note})` : ""}`);
    }
  }
  return lines.join("\n");
}
