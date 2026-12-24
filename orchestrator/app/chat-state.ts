import { useEffect, useState, useSyncExternalStore, useRef, useMemo } from "react";
import { useComposers, useSdk } from "@get-bb/plugin-sdk/app";
import { usePageVisible } from "./detail-query.ts";
import { reconcileTurns, type WatchedTurn, type ChatLine } from "./visual-updates.ts";
import { measurement, type Report } from "../core/run-progress.ts";
import type { Projects } from "../contract.ts";

type Observed = { requests: WatchedTurn[]; progress?: Report };
// Per-window cache. Keep open requests and counter values only, never the full transcript.
let observed = new Map<string, Observed>();
const listeners = new Set<() => void>();
function subscribe(callback: () => void) {
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
  };
}
const snapshot = () => observed;
function remember(thread: string, slug: string, lines: ChatLine[]) {
  const old = observed.get(thread);
  const requests = reconcileTurns(old?.requests ?? [], lines, slug);
  const latest = lines.filter((l) => l.role === "assistant").at(-1);
  const count = slug && latest && measurement(latest.text.trim());
  const progress = count && latest ? { ...count, at: latest.createdAt } : undefined;
  if (!old && !requests.length && !progress) return;
  if (JSON.stringify(old) === JSON.stringify({ requests, progress })) return;
  observed = new Map(observed);
  if (progress || requests.length) observed.set(thread, { requests, progress });
  else observed.delete(thread);
  listeners.forEach((f) => f());
}
export function useObservedProjects(projects: Projects | undefined) {
  const cache = useSyncExternalStore(subscribe, snapshot, snapshot);
  return useMemo(
    () =>
      projects?.map((p) => {
        const progress = p.lead && cache.get(p.lead.threadId)?.progress;
        return progress && progress.at > (p.reportedProgress?.at ?? 0) ? { ...p, reportedProgress: progress } : p;
      }),
    [projects, cache],
  );
}

// One bounded read for the displayed conversation, never a scan of all lead histories.
export function useRecentChat(threadId: string, slug: string, projects: Projects) {
  const { threads } = useSdk();
  const visible = usePageVisible();
  const current = useRef(projects);
  current.current = projects;
  const cache = useSyncExternalStore(subscribe, snapshot, snapshot);
  const pending = [...cache.entries()]
    .filter(([id]) => id === threadId || (!slug && projects.some((p) => p.lead?.threadId === id)))
    .flatMap(([, x]) => x.requests.map((w) => w.row));
  const sending = useComposers().some((c) => c.scope.kind === "thread" && c.scope.threadId === threadId && c.isSubmitting);
  const [view, setView] = useState<{ id: string; lines: ChatLine[] }>();
  useEffect(() => {
    if (!visible || sending) return;
    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let tag: string | undefined;
    let cursor = 0;
    async function read() {
      try {
        const page = await threads.timeline({ threadId, segmentLimit: "12", includeNestedRows: "false", afterTag: tag, signal: ctrl.signal });
        if (!ctrl.signal.aborted && "rows" in page) {
          tag = page.tag;
          const lines = page.rows.filter((r) => r.kind === "conversation");
          remember(threadId, slug, lines);
          setView({ id: threadId, lines });
        }
      } catch {
        /* Project and direct-message records are still available on older BB hosts. */
      }
      // While viewing the CoS, reconcile at most one other chat per tick, and only if it has an open turn.
      if (!slug && !ctrl.signal.aborted) {
        const waiting = current.current.filter((p) => p.lead && observed.get(p.lead.threadId)?.requests.length);
        if (waiting.length) {
          const p = waiting[cursor++ % waiting.length];
          const id = p.lead!.threadId;
          try {
            const recent = await threads.timeline({ threadId: id, segmentLimit: "12", includeNestedRows: "false", signal: ctrl.signal });
            if (!ctrl.signal.aborted)
              remember(
                id,
                p.slug,
                recent.rows.filter((r) => r.kind === "conversation"),
              );
          } catch {
            /* Retain the unanswered turn until we have evidence. */
          }
        }
      }
      if (!ctrl.signal.aborted) timer = setTimeout(read, observed.get(threadId)?.requests.length ? 5000 : 15000);
    }
    void read();
    return () => {
      ctrl.abort();
      clearTimeout(timer);
    };
  }, [threadId, slug, visible, sending, threads]);
  return { lines: view?.id === threadId ? view.lines : [], pending };
}

// Store only dismissal fingerprints, never project names or conversation text.
export function fingerprint(s: string) {
  let hash = 0;
  for (let i = 0; i < s.length; i++) hash = (Math.imul(hash, 31) + s.charCodeAt(i)) | 0;
  return hash.toString(36);
}
export function useDisplay(threadId: string) {
  const key = "bb:visual:v1:" + fingerprint(threadId);
  const [state, set] = useState<{ collapsed: boolean; muted: string[] }>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) || "null");
      if (Array.isArray(saved?.muted)) return saved;
    } catch {
      /* private windows can disable storage */
    }
    return { collapsed: false, muted: [] };
  });
  const save = (next: typeof state) => {
    set(next);
    try {
      sessionStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* keep in memory */
    }
  };
  return {
    ...state,
    collapse: (collapsed: boolean) => save({ ...state, collapsed }),
    hide: (id: string) => save({ ...state, muted: [...state.muted.slice(-99), fingerprint(id)] }),
    restore: () => save({ muted: [], collapsed: false }),
  };
}
