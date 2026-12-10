import { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { actions, cacheVersion, publishCache, registerRead, subscribeCache, type Read } from "./action-cache.ts";

export function readAttempt(read: Read) {
  let current: { since: number; pending: boolean } | undefined;
  const start = (pending = false, since = actions.readStarted()) => (current = { since, pending });
  const finish = (attempt: ReturnType<typeof start>, success: boolean) => {
    if (attempt !== current) return;
    current = undefined;
    if (success && actions.readFinished(read, attempt.since)) publishCache();
  };
  return {
    async refetch(run: () => Promise<void>, joinsInitial = false) {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return run();
      const attempt = start(true, joinsInitial ? current?.since : undefined);
      try {
        await run();
      } finally {
        if (current === attempt) {
          attempt.pending = false;
          if (actions.affects(read)) publishCache();
        }
      }
    },
    observe(fetching: boolean, success: boolean) {
      if (fetching && !current) start();
      else if (!fetching && current && !current.pending) finish(current, success);
    },
  };
}

const trackers = new Map<Read, { tracker: ReturnType<typeof readAttempt>; users: number }>();

export function useActionQuery<T, Q extends { data: T | undefined; isFetching: boolean; error: unknown; refetch(): Promise<void> }>(
  read: Read,
  query: Q,
  project: (data: T, read: Read) => T,
  enabled = true,
) {
  const version = useSyncExternalStore(subscribeCache, cacheVersion, () => 0);
  const ref = useRef<ReturnType<typeof readAttempt> | null>(null);
  useLayoutEffect(() => {
    if (!enabled) return;
    const shared = trackers.get(read) ?? { tracker: readAttempt(read), users: 0 };
    shared.users++;
    trackers.set(read, shared);
    ref.current = shared.tracker;
    const leave = registerRead(read);
    return () => {
      leave();
      ref.current = null;
      if (!--shared.users) trackers.delete(read);
    };
  }, [read, enabled]);
  useLayoutEffect(() => {
    ref.current?.observe(query.isFetching, query.error == null && query.data !== undefined);
  }, [enabled, read, query.isFetching, query.data, query.error, version]);
  const refetch = useCallback(
    () => ref.current?.refetch(query.refetch, query.isFetching && query.data === undefined) ?? query.refetch(),
    [query.refetch, query.isFetching, query.data],
  );
  const data = useMemo(
    () => (!enabled || query.data === undefined ? query.data : project(query.data, read)),
    [enabled, read, project, query.data, version],
  );
  return { ...query, refetch, data };
}
