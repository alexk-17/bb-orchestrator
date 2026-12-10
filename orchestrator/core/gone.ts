import type { Engine } from "./engine.ts";
import type { Agent } from "./model.ts";

/** How often the clock looks up every live agent's thread, so a second not-found can come. */
export const GONE_CHECK_MS = 10 * 60_000;

/** bb's own "no such thread": its SDK error's code, or HTTP 404. Nothing else is a not-found. */
export function isThreadGone(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const r = e as { code?: unknown; status?: unknown };
  return r.code === "thread_not_found" || r.status === 404;
}

/**
 * Look up each agent's bb thread; returns the threads bb gave, by thread id. A found thread clears an earlier
 * not-found. A not-found counts only in a pass where bb found at least one thread: a bb that comes up answering
 * not-found for every thread retires nobody.
 */
export async function lookThreads<T extends { status?: string; archivedAt?: number | null }>(
  engine: Engine,
  agents: Agent[],
  get: (threadId: string) => Promise<T>,
  signal?: AbortSignal,
  syncStatus = false,
): Promise<Map<string, T>> {
  const found = new Map<string, T>();
  const missing: string[] = [];
  for (const a of agents) {
    if (signal?.aborted) return found;
    const before = engine.agentByThread(a.threadId);
    try {
      const thread = await get(a.threadId);
      if (signal?.aborted) return found;
      found.set(a.threadId, thread);
      const next = thread.archivedAt ? "archived" : thread.status;
      engine.threadFound(a.threadId, next);
      if (syncStatus && before && next) {
        const cur = engine.agentByThread(a.threadId);
        if (
          cur &&
          cur.status === before.status &&
          cur.activeAt === before.activeAt &&
          cur.status !== next &&
          !(cur.status === "stopped" && !thread.archivedAt)
        ) {
          engine.setStatus(a.threadId, next);
        }
      }
    } catch (e) {
      if (isThreadGone(e)) missing.push(a.threadId);
    }
  }
  if (found.size > 0) for (const id of missing) engine.threadNotFound(id);
  return found;
}
