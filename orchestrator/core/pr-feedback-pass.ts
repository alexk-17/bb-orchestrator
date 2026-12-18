// One pass of the opt-in PR feedback (core/pr-feedback.ts): read the pull requests the orchestrator tracks, judge what
// is new, and tell the thread that owns each one (or its project's lead). It runs in its own background service at the
// PR poll's interval, never inside the five-second clock, and when the setting is off the service reads nothing.
//
// Bounded on purpose:
//   - at most `max` pull requests a pass, oldest record first, so a long list is reached fairly instead of the same few
//     being read every time, with an overall deadline checked between pull requests;
//   - one host call per pull request (bounded host reads), never one per event;
//   - GitHub refusing a read for its rate limit starts the shared pause (core/gh-pause.ts): nothing more is read, every
//     pull request keeps the facts it had, and the pass resumes by itself when the pause ends;
//   - a read that did not answer is not an observation: the record is untouched, so the next pass asks again. That is
//     what keeps a retry from reporting a review twice, or an unreadable red check as red.
//
// Delivery:
//   - one digest per recipient per pass, however many pull requests or events it carries;
//   - an event for a pull request no live thread claims waits a grace hour (cache/core `routeOf`), then falls back to the
//     owning lead; the record keeps the clock and the held events, so a reload neither loses nor repeats one;
//   - the facts and the reports are written in one transaction, keyed by the events' own identities, so a retry, a
//     reload or a change of owner cannot deliver the same event twice.
import type { Engine } from "./engine.ts";
import { createGhPause, type GhPause } from "./gh-pause.ts";
import { CLAIM_GRACE_MS, feedbackEvents, mergeEvents, noticeOf, routeOf, type FbGroup, type FbNotice, type FbRecord, type FeedbackTarget } from "./pr-feedback.ts";
import { isRateLimitText, type FbRead, type FbReading } from "./pr-feedback-read.ts";

/** Pull requests read per pass. A tracked PR's own poll is minutes apart, so a longer list takes a few passes. */
export const FEEDBACK_MAX_PR = 6;

/** How long one pass may spend reading, checked between pull requests (each host read has its own bound). */
export const FEEDBACK_PASS_BUDGET_MS = 4 * 60_000;

export interface FeedbackIo {
  /** One pull request's facts (the host's `prs.feedback`: fixed read-only commands). Throws when no machine answers. */
  read(url: string, pass: string): Promise<FbReading>;
}

export interface FeedbackPassResult {
  /** Pull requests the orchestrator tracks (before the per-pass bound). */
  targets: number;
  read: number;
  /** Pull requests whose new events were enqueued in this pass's digest. */
  reported: number;
  /** Pull requests whose events had to wait for a complete read (reviews whose inline comments did not arrive). */
  held: number;
  /** Pull requests whose events are waiting for a thread to claim them (the grace hour). */
  waiting: number;
  /** Reads that did not answer (a failure, or a rename). Counted, never treated as an observation. */
  failed: number;
  /** Reads skipped because GitHub's rate limit had paused them. */
  skipped: number;
  /** The log's own line, for the poll's summary. */
  note: string;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A pass id for the host's per-pass rules cache: unique per pass, and safe for the host contract's pattern. */
let passSeq = 0;
const newPassId = (now: number) => `p${now.toString(36)}-${(passSeq++).toString(36)}`;

/**
 * One pass. `pause` may be shared with a caller's other GitHub readers (the server keeps one); a private one is used
 * when none is given. Never throws: every failure is counted in the result and logged, so the service around it is safe.
 */
export async function prFeedbackPass(
  engine: Engine,
  io: FeedbackIo,
  opts: {
    now?: () => number;
    max?: number;
    pause?: GhPause;
    log?: (m: string) => void;
    stalledMinutes?: number;
    repeatHours?: number;
    graceMs?: number;
    signal?: AbortSignal;
    attempts?: Map<string, number>;
    targets?: FeedbackTarget[];
    /** The setting is still on: checked before anything is written. A false answer commits nothing. */
    enabled?: () => boolean;
    /** The pass's own time bound, checked between pull requests. */
    deadline?: number;
  } = {},
): Promise<FeedbackPassResult> {
  const now = opts.now ?? Date.now;
  const max = Math.max(1, opts.max ?? FEEDBACK_MAX_PR);
  const log = opts.log ?? (() => {});
  const pause = opts.pause ?? createGhPause({ now, log });
  const out: FeedbackPassResult = { targets: 0, read: 0, reported: 0, held: 0, waiting: 0, failed: 0, skipped: 0, note: "" };
  const targets = opts.targets ?? engine.feedbackTargets();
  const attempts = opts.attempts ?? new Map<string, number>();
  const targetKeys = new Set(targets.map((t) => t.url.toLowerCase()));
  for (const key of attempts.keys()) if (!targetKeys.has(key)) attempts.delete(key);
  out.targets = targets.length;
  if (!targets.length) return { ...out, note: "no tracked pull requests" };
  if (pause.active()) return { ...out, note: `GitHub's limit is paused for ${pause.words() ?? "a while"}: nothing read` };

  // The oldest record first: a PR read this pass moves to the back of the next one.
  const age = new Map<string, number>();
  for (const t of targets) age.set(t.url, Math.max(engine.prFeedbackRecord(t.url)?.updatedAt ?? 0, attempts.get(t.url.toLowerCase()) ?? 0));
  const ordered: FeedbackTarget[] = [...targets].sort((a, b) => (age.get(a.url)! - age.get(b.url)!) || a.url.localeCompare(b.url)).slice(0, max);
  const pass = newPassId(now());

  const records: { url: string; record: FbRecord | null }[] = [];
  const groups = new Map<string, { url: string; group: FbGroup }[]>();
  for (const t of ordered) {
    if (opts.signal?.aborted) break;
    if (opts.deadline !== undefined && now() > opts.deadline) break;
    if (pause.active()) {
      out.skipped++;
      continue;
    }
    attempts.set(t.url.toLowerCase(), now());
    let reading: FbReading;
    try {
      reading = await io.read(t.url, pass);
    } catch (e) {
      reading = { outcome: "unavailable", message: errText(e) };
    }
    if (opts.signal?.aborted) break;
    if (reading.outcome !== "available") {
      out.failed++;
      const message = reading.message ?? "";
      if (isRateLimitText(message)) {
        pause.trip(message);
        continue;
      }
      log(`pr feedback: ${t.url}: ${message.replace(/\s+/g, " ").slice(0, 160)}`);
      continue;
    }
    pause.ok();
    out.read++;
    const read: FbRead = reading.read;
    if (read.state !== "OPEN") {
      // merged or closed: it is done being tracked, so nothing about it is kept
      records.push({ url: t.url, record: null });
      continue;
    }
    const prev = engine.prFeedbackRecord(t.url);
    const { events, record } = feedbackEvents(prev, read, now(), { active: t.active, ...(opts.stalledMinutes !== undefined ? { stalledMinutes: opts.stalledMinutes } : {}), ...(opts.repeatHours !== undefined ? { repeatHours: opts.repeatHours } : {}) });
    const route = routeOf(t, prev, now(), opts.graceMs ?? CLAIM_GRACE_MS);
    record.claimSince = route.claimSince;
    // Events held for a claim ride with this pass's events, without ever repeating one.
    const merged = mergeEvents([prev?.pending?.events ?? [], events]);
    if (route.recipient === null) {
      record.pending = { since: prev?.pending?.since ?? now(), events: merged };
    } else {
      delete record.pending;
      if (merged.length > 0) groups.set(route.recipient, [...(groups.get(route.recipient) ?? []), { url: t.url, group: { read, events: merged } }]);
    }
    records.push({ url: t.url, record });
  }

  // One transaction: every kept fact and every digest, or none of them. A settings change or a stop before this point
  // leaves the pass unrecorded, and the next pass reads the same state again.
  if (opts.signal?.aborted) return { ...out, note: `${out.read} read, nothing kept (the pass stopped)` };
  if (!(opts.enabled?.() ?? true)) return { ...out, note: `${out.read} read, nothing kept (the setting is off)` };
  const notices: FbNotice[] = [];
  const delivered: string[] = [];
  for (const [recipient, list] of groups) {
    // The owner may have retired while this pass read GitHub: its events go back to the hold, never to an address
    // nobody reads, and the next pass routes them again.
    if (!engine.agentByAddress(recipient)) {
      for (const { url, group } of list) {
        const record = records.find((r) => r.url === url)?.record;
        if (record) record.pending = { since: record.claimSince ?? now(), events: mergeEvents([record.pending?.events ?? [], group.events]) };
      }
      continue;
    }
    const notice = noticeOf(recipient, list.map((x) => x.group), now());
    if (notice === null) continue;
    notices.push(notice);
    delivered.push(...list.map((x) => x.url));
  }
  engine.prFeedbackApply(records, notices);
  out.reported = delivered.length;
  out.waiting = records.filter((r) => r.record?.pending !== undefined).length;
  out.held = records.filter((r) => (r.record?.held.length ?? 0) > 0).length;
  return { ...out, note: `${out.read} read, ${out.reported} reported, ${out.held} waiting for a complete read${out.waiting ? `, ${out.waiting} waiting for a claim` : ""}${out.failed ? `, ${out.failed} failed` : ""}` };
}
