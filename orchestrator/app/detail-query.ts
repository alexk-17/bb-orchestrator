import { useCallback, useRef, useSyncExternalStore } from "react";
import { experimental_useRpcQuery, type ExperimentalRpcQueryOptions, type PluginRpcContract } from "@get-bb/plugin-sdk/app";

const visible = () => typeof document === "undefined" || document.visibilityState !== "hidden";
const subscribe = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed);
  window.addEventListener("focus", changed);
  return () => {
    document.removeEventListener("visibilitychange", changed);
    window.removeEventListener("focus", changed);
  };
};

export function usePageVisible() {
  return useSyncExternalStore(subscribe, visible, visible);
}

export function useDetailQuery<C extends PluginRpcContract, M extends keyof C & string>(options: ExperimentalRpcQueryOptions<C, M>) {
  const shown = usePageVisible();
  const q = experimental_useRpcQuery({ ...options, enabled: shown && (options.enabled ?? true) });
  const latest = useRef(q.refetch);
  latest.current = q.refetch;
  const refetch = useCallback(() => visible() ? latest.current() : Promise.resolve(), []);
  return { ...q, refetch };
}
