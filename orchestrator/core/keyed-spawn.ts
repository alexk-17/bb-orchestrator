import { randomUUID } from "node:crypto";
import type { Engine, SpawnIntent } from "./engine.ts";
import { EngineError } from "./model.ts";

/** Never replay an intent older than this: deleting a thread frees its key, so a replay could recreate it. */
export const INTENT_WINDOW_MS = 15 * 60_000;
/** The last replay starts by here, so a read by key at the window comes at least ATTEMPT_MARGIN_MS after any create of ours. */
export const REPLAY_STOP_MS = 10 * 60_000;
/** How long a create we sent may still be running in bb; a read by key answers 404 while it is. */
export const ATTEMPT_MARGIN_MS = 5 * 60_000;
/** After a keyed 201, how long a still-pending thread with an empty queue gets before its first message is ours to send. */
export const FIRST_MESSAGE_SETTLE_MS = 10_000;
const BACKOFF_MS = [2_000, 5_000, 15_000, 30_000, 60_000];
/** Registration tries before an intent whose thread bb made settles failed: about four minutes on BACKOFF_MS. */
export const FINISH_TRIES = 8;

export const intentKey = (address: string): string => `orch:${address}:${randomUUID()}`;

/** bb's create-idempotency capability, from `sdk.system.version()`. Anything but `true` there is unsupported. */
export function threadCreateIdempotency(version: unknown): boolean {
  return (version as { capabilities?: { threadCreateIdempotency?: unknown } } | null | undefined)?.capabilities?.threadCreateIdempotency === true;
}

export interface CreatedThread { id: string; status?: string; environmentId?: string | null; idempotencyKey?: string | null }

type Failure = "conflict" | "definite" | "unknown";

/** 409 thread_create_key_conflict: our key holds a thread already. Any other 4xx: bb refused and kept nothing. The rest: unknown. */
export function classify(e: unknown): Failure {
  const r = e as { status?: unknown; code?: unknown } | null;
  if (typeof r?.status !== "number") return "unknown";
  if (r.status === 409 && r.code === "thread_create_key_conflict") return "conflict";
  return r.status >= 400 && r.status < 500 ? "definite" : "unknown";
}

const conflictThread = (e: unknown): CreatedThread | null => {
  const t = (e as { body?: { details?: { thread?: CreatedThread } } }).body?.details?.thread;
  return t && typeof t.id === "string" ? t : null;
};

const notFound = (e: unknown): boolean => {
  const r = e as { status?: unknown; code?: unknown } | null;
  return r?.status === 404 || r?.code === "thread_not_found";
};

const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface IntentPorts {
  engine: Engine;
  now(): number;
  /** Resolves early (without throwing) when the plugin stops. */
  sleep(ms: number): Promise<void>;
  stopped(): boolean;
  create(body: Record<string, unknown>, key: string): Promise<CreatedThread>;
  byKey(key: string): Promise<CreatedThread>;
  get(threadId: string): Promise<CreatedThread>;
  queued(threadId: string): Promise<unknown[]>;
  sendFirst(threadId: string, body: Record<string, unknown>): Promise<void>;
  /** The kind's registration of `thread` for the intent, idempotent: every await it needs. Returns what the lead is told. */
  finish(it: SpawnIntent, thread: CreatedThread): Promise<string>;
  log(m: string): void;
}

export type IntentResult = { state: "done"; note: string } | { state: "failed"; note: string } | { state: "pending" } | { state: "released"; note: string };

/**
 * Drives every start intent to a settled state: replays its stored body under its key while young, reads by key once
 * past the window, and registers the thread a 201 or a key conflict names. One driver per key at a time.
 */
export class IntentRunner {
  private readonly outstanding = new Map<string, number>();
  private readonly driving = new Map<string, Promise<IntentResult>>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly finishFailures = new Map<string, number>();

  private readonly p: IntentPorts;

  constructor(p: IntentPorts) {
    this.p = p;
  }

  /** Run one pass now; when it ends pending, the runner keeps going on its own and the lead is told when it settles. */
  run(key: string, inline = false): Promise<IntentResult> {
    const cur = this.driving.get(key);
    if (cur) return cur.then(() => ({ state: "pending" }) as IntentResult);
    const run = this.pass(key, inline).finally(() => this.driving.delete(key));
    this.driving.set(key, run);
    return run;
  }

  /** Every pending intent, as on plugin start. */
  resumeAll(): void {
    for (const it of this.p.engine.pendingIntents()) this.background(it.key);
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }

  private later(key: string, ms: number): void {
    if (this.p.stopped()) return;
    const t = setTimeout(() => {
      this.timers.delete(t);
      this.background(key);
    }, ms);
    t.unref?.();
    this.timers.add(t);
  }

  /** A pass nobody awaits: one that throws is logged and tried again later, never left as an unhandled rejection. */
  private background(key: string): void {
    this.run(key).catch((e: unknown) => {
      try {
        this.p.log(`intent ${key}: pass failed: ${said(e)}`);
        this.later(key, BACKOFF_MS[BACKOFF_MS.length - 1]!);
      } catch {}
    });
  }

  private async pass(key: string, inline: boolean): Promise<IntentResult> {
    const { engine } = this.p;
    for (let tries = 0; ; tries++) {
      const it = engine.intent(key);
      if (!it || it.state !== "pending") return { state: "pending" };
      if (this.p.stopped()) return { state: "pending" };
      const age = this.p.now() - it.createdAt;
      if (age >= INTENT_WINDOW_MS) return this.settleByKey(it, inline);
      if (age >= REPLAY_STOP_MS) {
        this.later(key, INTENT_WINDOW_MS - age);
        return { state: "pending" };
      }
      engine.intentAttempt(key);
      this.outstanding.set(key, (this.outstanding.get(key) ?? 0) + 1);
      let thread: CreatedThread | null = null;
      let failure: unknown = null;
      try {
        thread = await this.p.create(it.body, key);
      } catch (e) {
        failure = e;
      } finally {
        this.outstanding.set(key, this.outstanding.get(key)! - 1);
      }
      if (thread) return this.adopt(it, thread, inline);
      const kind = classify(failure);
      if (kind === "conflict") {
        const held = conflictThread(failure);
        if (held) return this.adopt(it, held, inline);
        this.later(key, BACKOFF_MS[0]!);
        return { state: "pending" };
      }
      if (kind === "definite") {
        const note = `bb refused the start: ${said(failure)}`;
        engine.intentSettle(key, "failed", note, inline ? null : `The start of ${it.address} failed: ${said(failure)}. Nothing was kept; retry the plan if you still want it.`);
        return { state: "failed", note };
      }
      this.p.log(`intent ${key}: create try ${tries + 1}: ${said(failure)}`);
      const wait = BACKOFF_MS[Math.min(tries, BACKOFF_MS.length - 1)]!;
      if (inline) {
        this.later(key, wait);
        return { state: "pending" };
      }
      await this.p.sleep(wait);
    }
  }

  private async settleByKey(it: SpawnIntent, inline: boolean): Promise<IntentResult> {
    const since = it.lastAttemptAt === null ? Infinity : this.p.now() - it.lastAttemptAt;
    if ((this.outstanding.get(it.key) ?? 0) > 0 || since < ATTEMPT_MARGIN_MS) {
      this.later(it.key, Math.max(1_000, ATTEMPT_MARGIN_MS - (Number.isFinite(since) ? since : 0)));
      return { state: "pending" };
    }
    let thread: CreatedThread;
    try {
      thread = await this.p.byKey(it.key);
    } catch (e) {
      if (!notFound(e)) {
        this.p.log(`intent ${it.key}: read by key: ${said(e)}`);
        this.later(it.key, 60_000);
        return { state: "pending" };
      }
      if ((this.outstanding.get(it.key) ?? 0) > 0) {
        this.later(it.key, 60_000);
        return { state: "pending" };
      }
      const note = "no bb thread holds its key: the start didn't happen";
      this.p.engine.intentSettle(it.key, "released", note, `The start of ${it.address} didn't happen: bb has no thread for it. Its role and plan slot are free; retry the plan if you still want it.`);
      return { state: "released", note };
    }
    return this.adopt(it, thread, inline);
  }

  private async adopt(it: SpawnIntent, thread: CreatedThread, inline: boolean): Promise<IntentResult> {
    const { engine } = this.p;
    engine.intentThread(it.key, thread.id);
    let note: string;
    try {
      note = await this.p.finish(it, thread);
      await this.firstMessage(it, thread);
    } catch (e) {
      if (e instanceof EngineError) {
        this.finishFailures.delete(it.key);
        const note = `bb made ${thread.id} but it can't take ${it.address}: ${e.message}`;
        engine.intentSettle(it.key, "failed", note, inline ? null : `The start of ${it.address} failed: ${note}. Archive ${thread.id} in bb if it is still there.`);
        return { state: "failed", note };
      }
      const tries = (this.finishFailures.get(it.key) ?? 0) + 1;
      this.p.log(`intent ${it.key}: registering ${thread.id}, try ${tries}: ${said(e)}`);
      if (tries >= FINISH_TRIES) {
        this.finishFailures.delete(it.key);
        const note = `bb made ${thread.id} but starting or registering it as ${it.address} failed ${tries} times: ${said(e)}`;
        engine.intentSettle(it.key, "failed", note, inline ? null : `The start of ${it.address} failed: ${note}. Archive ${thread.id} in bb if it is still there.`);
        return { state: "failed", note };
      }
      this.finishFailures.set(it.key, tries);
      this.later(it.key, BACKOFF_MS[Math.min(tries - 1, BACKOFF_MS.length - 1)]!);
      return { state: "pending" };
    }
    this.finishFailures.delete(it.key);
    engine.intentSettle(it.key, "done", note, inline ? null : note);
    return { state: "done", note };
  }

  /**
   * bb's client rule: a keyed 201 can name a pending thread a crash left with no message; it gets its first one from us,
   * once. bb leaves a thread pending with its first message queued while the concurrency limit holds it: that one is fine.
   */
  private async firstMessage(it: SpawnIntent, thread: CreatedThread): Promise<void> {
    if (it.firstSent || this.p.engine.intent(it.key)?.firstSent) return;
    const unsent = async () => (await this.p.get(thread.id)).status === "pending" && (await this.p.queued(thread.id)).length === 0;
    if (thread.status !== undefined && thread.status !== "pending") return;
    if (!(await unsent())) return;
    await this.p.sleep(FIRST_MESSAGE_SETTLE_MS);
    if (!(await unsent())) return;
    // a message queued and drained between the two reads above shows only as a status past pending
    if ((await this.p.get(thread.id)).status !== "pending") return;
    await this.p.sendFirst(thread.id, it.body);
    this.p.engine.intentFirstSent(it.key);
  }
}
