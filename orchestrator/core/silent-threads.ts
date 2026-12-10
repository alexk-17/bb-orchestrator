import type { Engine } from "./engine.ts";

export const SILENT_CHECK_MS = 5 * 60_000;
export const SILENT_THRESHOLD_MS = 30 * 60_000;
export const SILENT_CALL_TIMEOUT_MS = 10_000;

export type SilentActivityRead =
  | { kind: "event"; at: number; seq: number | null }
  | { kind: "empty" }
  | { kind: "unknown" };

export interface SilentThreadState {
  status: string;
  archivedAt: number | null;
}

export interface SilentCheckOptions {
  engine: Engine;
  now(): number;
  lastActivity(threadId: string, signal?: AbortSignal): Promise<SilentActivityRead>;
  confirmActive?(threadId: string, signal?: AbortSignal): Promise<SilentThreadState | null>;
  intervalMs?: number;
  thresholdMs?: number;
  callTimeoutMs?: number;
  log?: (msg: string) => void;
}

function runWithTimeout<T>(fn: (sig: AbortSignal) => Promise<T>, timeoutMs: number, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) return Promise.reject(new Error("aborted"));
  const ac = new AbortController();
  const onAbort = () => ac.abort(signal?.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      signal?.removeEventListener("abort", onStop);
      cb();
    };
    const timer = setTimeout(() => {
      const err = new Error(`timed out after ${timeoutMs}ms`);
      ac.abort(err);
      finish(() => reject(err));
    }, timeoutMs);
    const onStop = () => finish(() => reject(new Error("aborted")));
    signal?.addEventListener("abort", onStop, { once: true });
    Promise.resolve()
      .then(() => fn(ac.signal))
      .then(
        (v) => finish(() => resolve(v)),
        (e: unknown) => finish(() => reject(e)),
      );
  });
}

export async function checkSilentThreads(opts: SilentCheckOptions, signal?: AbortSignal): Promise<number> {
  const thresholdMs = opts.thresholdMs ?? SILENT_THRESHOLD_MS;
  const callTimeoutMs = opts.callTimeoutMs ?? SILENT_CALL_TIMEOUT_MS;
  const startNow = opts.now();
  const candidates = opts.engine.agents().filter((a) => {
    if (a.role !== "thread" || a.status !== "active" || !a.project) return false;
    if (typeof a.activeAt === "number" && a.activeAt > 0 && startNow - a.activeAt <= thresholdMs) return false;
    const proj = opts.engine.project(a.project);
    if (proj?.heldAt !== null && proj?.heldAt !== undefined) return false;
    if (proj?.archivedAt !== null && proj?.archivedAt !== undefined) return false;
    const lead = opts.engine.agentByAddress(`lead:${a.project}`);
    return !!lead && lead.status !== "archived";
  });

  let flagged = 0;
  for (const a of candidates) {
    if (signal?.aborted) return flagged;
    let read: SilentActivityRead;
    try {
      read = await runWithTimeout((sig) => opts.lastActivity(a.threadId, sig), callTimeoutMs, signal);
    } catch (e) {
      if (!signal?.aborted) opts.log?.(`silent-threads ${a.address}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    if (signal?.aborted) return flagged;
    const cur = opts.engine.agentByThread(a.threadId);
    if (!cur || cur.role !== "thread" || cur.address !== a.address || cur.status !== "active") continue;
    if (read.kind === "unknown") continue;

    const turnAt = typeof cur.activeAt === "number" && cur.activeAt > 0 ? cur.activeAt : null;
    let activity: { at: number; seq: number | null } | null = null;
    if (read.kind === "empty") {
      if (turnAt !== null) activity = { at: turnAt, seq: null };
    } else if (Number.isFinite(read.at) && read.at > 0) {
      activity = turnAt !== null && turnAt > read.at ? { at: turnAt, seq: null } : { at: read.at, seq: read.seq };
    }
    if (!activity) continue;

    const now = opts.now();
    if (now - activity.at <= thresholdMs) {
      opts.engine.clearSilentFlag(cur.threadId);
      continue;
    }
    if (opts.engine.isSilentFlagged(cur.threadId, activity)) continue;

    if (opts.confirmActive) {
      const beforeStatus = cur.status;
      const beforeActiveAt = cur.activeAt;
      let live: SilentThreadState | null;
      try {
        live = await runWithTimeout((sig) => opts.confirmActive!(cur.threadId, sig), callTimeoutMs, signal);
      } catch (e) {
        if (!signal?.aborted) opts.log?.(`silent-threads confirm ${a.address}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
      if (signal?.aborted) return flagged;
      if (!live) continue;
      const after = opts.engine.agentByThread(cur.threadId);
      if (!after || after.role !== "thread" || after.address !== a.address || after.status !== beforeStatus || after.activeAt !== beforeActiveAt) {
        continue;
      }
      const next = live.archivedAt ? "archived" : live.status;
      if (next !== "active") {
        if ((next === "archived" || ["idle", "error", "stopped"].includes(next)) && after.status !== next) {
          opts.engine.setStatus(cur.threadId, next);
        }
        continue;
      }
    }

    if (opts.engine.recordSilentActivity(cur.threadId, cur.address, activity, opts.now(), thresholdMs)) flagged++;
  }
  return flagged;
}

export function createSilentThreadChecker(opts: SilentCheckOptions): (signal?: AbortSignal) => Promise<number> {
  const intervalMs = opts.intervalMs ?? SILENT_CHECK_MS;
  let lastCheckedAt = -Infinity;
  let running = false;
  return async (signal?: AbortSignal): Promise<number> => {
    if (running || signal?.aborted) return 0;
    const t = opts.now();
    if (t - lastCheckedAt < intervalMs) return 0;
    lastCheckedAt = t;
    running = true;
    try {
      return await checkSilentThreads(opts, signal);
    } finally {
      running = false;
    }
  };
}
