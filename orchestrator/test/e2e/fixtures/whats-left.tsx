import React, { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { WhatsLeftView } from "../../../app/whats-left.tsx";
import type { Projects } from "../../../contract.ts";

declare const fixture: {
  read: (method: string, input: unknown) => Promise<unknown>;
};

function useQuery({ method, input, enabled = true }: { method: string; input: unknown; enabled?: boolean }) {
  const key = JSON.stringify(input);
  const [answer, setAnswer] = useState<{ key: string; data?: unknown; error: { message: string } | null }>();
  const [isFetching, setFetching] = useState(false);
  const pending = useRef(new Map<string, Promise<void>>());
  const refetch = useCallback(() => {
    const active = pending.current.get(key);
    if (active) return active;
    setFetching(true);
    const read = fixture.read(method, JSON.parse(key)).then(
      (data) => setAnswer({ key, data, error: null }),
      () => setAnswer((last) => ({ key, data: last?.key === key ? last.data : undefined, error: { message: "Read failed" } })),
    ).finally(() => {
      pending.current.delete(key);
      setFetching(false);
    });
    pending.current.set(key, read);
    return read;
  }, [method, key]);
  useEffect(() => {
    if (enabled) void refetch();
  }, [enabled, refetch]);
  return { data: answer?.key === key ? answer.data : undefined, error: answer?.key === key ? answer.error : null, refetch, isFetching };
}

Object.assign(globalThis, {
  __bbPluginRuntime: {
    react: React,
    pluginSdkApp: {
      experimental_useRpcQuery: useQuery,
      useRealtime: (channel: string, receive: (payload: unknown) => void) => {
        useEffect(() => {
          const listener = (e: Event) => receive((e as CustomEvent).detail);
          window.addEventListener(channel, listener);
          return () => window.removeEventListener(channel, listener);
        }, [channel, receive]);
      },
    },
  },
});

const projects = ["kite-app", "pine-api", "w".repeat(40), ...Array.from({ length: 10 }, (_, i) => `made-up-${i}`)].map((slug) => ({ slug, archivedAt: null, monType: null })) as Projects;
createRoot(document.getElementById("root")!).render(<WhatsLeftView switcher={null} projects={projects} onTask={() => {}} />);
