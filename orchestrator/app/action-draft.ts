import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { usePaneId } from "./key-state.ts";
import { gate } from "./store.ts";

export function saveUnmountedDraft(key: string, value: unknown, pane = "") {
  const lock = gate.lock;
  if (lock?.action && !lock.done) (lock.drafts ??= new Map()).set(JSON.stringify([pane, key]), value);
}

export function useActionDraft<T>(key: string, initial: T | (() => T)) {
  const pane = usePaneId();
  const slot = JSON.stringify([pane, key]);
  const readInitial = (): T => {
    const drafts = gate.error?.drafts;
    if (drafts?.has(slot)) return drafts.get(slot) as T;
    return typeof initial === "function" ? (initial as () => T)() : initial;
  };
  const [entry, setEntry] = useState<{ slot: string; value: T }>(() => ({ slot, value: readInitial() }));
  const value = entry.slot === slot ? entry.value : readInitial();
  if (entry.slot !== slot) setEntry({ slot, value });
  const setValue = useCallback(
    (next: T | ((prev: T) => T)) =>
      setEntry((cur) => {
        const base = cur.slot === slot ? cur.value : readInitial();
        return { slot, value: typeof next === "function" ? (next as (p: T) => T)(base) : next };
      }),
    [slot],
  );
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  }, [value]);
  useLayoutEffect(() => () => saveUnmountedDraft(key, latest.current, pane), [pane, key]);
  return [value, setValue] as const;
}
