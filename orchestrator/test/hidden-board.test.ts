import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { after, test } from "node:test";
import React from "react";
import { QueryClient, QueryObserver } from "@tanstack/query-core";
import { cleanTsx, importTsx } from "./tsx-render.ts";
import * as sdk from "./sdk-app-stub.ts";
import { CHANGED_CHANNEL, rpcContract } from "../contract.ts";

after(() => {
  activeClient.clear();
  cleanTsx();
});

type Listener = () => void;
const docListeners = new Map<string, Set<Listener>>();
const winListeners = new Map<string, Set<Listener>>();
const rtListeners = new Map<string, Set<(payload: unknown) => void>>();
let isHidden = true;

function addL(map: Map<string, Set<Listener>>, type: string, fn: Listener) {
  let set = map.get(type);
  if (!set) map.set(type, (set = new Set()));
  set.add(fn);
}
function remL(map: Map<string, Set<Listener>>, type: string, fn: Listener) {
  map.get(type)?.delete(fn);
}
function fireL(map: Map<string, Set<Listener>>, type: string) {
  for (const fn of [...(map.get(type) ?? [])]) fn();
}
function setHidden(hidden: boolean) {
  isHidden = hidden;
  fireL(docListeners, "visibilitychange");
  if (!hidden) fireL(winListeners, "focus");
}
function emitRealtime(channel: string, payload: unknown) {
  for (const fn of [...(rtListeners.get(channel) ?? [])]) fn(payload);
}

let activeClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 50 } } });
const requests: string[] = [];

Object.assign(globalThis, {
  document: {
    get visibilityState() { return isHidden ? "hidden" : "visible"; },
    get hidden() { return isHidden; },
    addEventListener: (t: string, fn: Listener) => addL(docListeners, t, fn),
    removeEventListener: (t: string, fn: Listener) => remL(docListeners, t, fn),
  },
  window: {
    addEventListener: (t: string, fn: Listener) => addL(winListeners, t, fn),
    removeEventListener: (t: string, fn: Listener) => remL(winListeners, t, fn),
    requestAnimationFrame: (cb: () => void) => { cb(); return 1; },
    cancelAnimationFrame: () => {},
    requestIdleCallback: (cb: () => void) => { cb(); return 1; },
    cancelIdleCallback: () => {},
  },
  requestAnimationFrame: (cb: () => void) => { cb(); return 1; },
  cancelAnimationFrame: () => {},
  __bbPluginRuntime: {
    pluginSdkApp: {
      ...sdk,
      useRealtime(channel: string, handler: (payload: unknown) => void) {
        const ref = React.useRef(handler);
        ref.current = handler;
        React.useEffect(() => {
          const wrapped = (p: unknown) => ref.current(p);
          let set = rtListeners.get(channel);
          if (!set) rtListeners.set(channel, (set = new Set()));
          set.add(wrapped);
          return () => { set!.delete(wrapped); };
        }, [channel]);
      },
      experimental_useRpcQuery(options: { method: string; input?: unknown; enabled?: boolean }) {
        const client = activeClient;
        const key: readonly unknown[] = [options.method, options.input ?? null];
        const enabled = options.enabled ?? true;
        const opts = client.defaultQueryOptions<unknown, Error, unknown, unknown, readonly unknown[]>({
          queryKey: key,
          enabled,
          staleTime: 50,
          retry: false,
          queryFn: (): Promise<unknown> => {
            requests.push(options.method);
            return Promise.resolve({
              ok: true,
              method: options.method,
              model: "Neon",
              since: 1,
              now: 1,
              looked: null,
              counts: { shipped: 0, blocked: 0, new: 0, waiting: 0, dropped: 0 },
              merged: 0,
              approved: 0,
              releases: [],
              whose: { by: "tasked", login: null },
              dropped: [],
              github: { at: null, repos: 0, errors: [], pending: 0 },
              entries: [],
              posts: [],
              messages: [],
              picks: { shipped: [], blocked: [], new: [], waiting: [], merged: [] },
              moved: {},
              noTask: [],
              projects: [],
            });
          },
        });
        const obsRef = React.useRef<QueryObserver<unknown, Error, unknown, unknown, readonly unknown[]> | null>(null);
        const [, bump] = React.useReducer((x: number) => x + 1, 0);
        const obs = obsRef.current ?? (obsRef.current = new QueryObserver(client, opts));
        const result = obs.getOptimisticResult(opts);
        React.useEffect(() => {
          const unsub = obs.subscribe(() => bump());
          return unsub;
        }, [obs]);
        React.useEffect(() => {
          obs.setOptions(opts);
        }, [obs, JSON.stringify(key), enabled]);
        const refetch = React.useCallback(async () => {
          await obs.refetch();
        }, [obs]);
        return {
          data: result.data,
          error: result.error,
          isLoading: enabled && result.isLoading,
          isFetching: result.isFetching,
          refetch,
        };
      },
    },
  },
});

const internals = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: { H: unknown } })
  .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

function depsChanged(a: unknown[] | undefined, b: unknown[] | undefined) {
  if (!a || !b || a.length !== b.length) return true;
  return a.some((v, i) => !Object.is(v, b[i]));
}

function mount(fn: () => unknown) {
  type EffectRec = { deps: unknown[] | undefined; fn: () => void | (() => void); cleanup?: void | (() => void); run: boolean };
  const slots: unknown[] = [];
  const effects: EffectRec[] = [];
  const storeUnsubs: (() => void)[] = [];
  let idx = 0;
  let unmounted = false;
  let scheduled = false;

  const schedule = () => {
    if (unmounted || scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (!unmounted) render();
    });
  };

  const dispatcher = {
    useState<T>(init: T | (() => T)) {
      const i = idx++;
      if (!(i in slots)) slots[i] = typeof init === "function" ? (init as () => T)() : init;
      const set = (next: T | ((prev: T) => T)) => {
        const val = typeof next === "function" ? (next as (p: T) => T)(slots[i] as T) : next;
        if (!Object.is(slots[i], val)) {
          slots[i] = val;
          schedule();
        }
      };
      return [slots[i], set];
    },
    useReducer<S, A>(reducer: (s: S, a: A) => S, init: S) {
      const i = idx++;
      if (!(i in slots)) slots[i] = init;
      const dispatch = (action: A) => {
        const val = reducer(slots[i] as S, action);
        if (!Object.is(slots[i], val)) {
          slots[i] = val;
          schedule();
        }
      };
      return [slots[i], dispatch];
    },
    useRef<T>(init: T) {
      const i = idx++;
      if (!(i in slots)) slots[i] = { current: init };
      return slots[i];
    },
    useMemo<T>(create: () => T, deps: unknown[] | undefined) {
      const i = idx++;
      const prev = slots[i] as { v: T; d: unknown[] | undefined } | undefined;
      if (!prev || depsChanged(prev.d, deps)) slots[i] = { v: create(), d: deps };
      return (slots[i] as { v: T }).v;
    },
    useCallback<T>(cb: T, deps: unknown[] | undefined) {
      return dispatcher.useMemo(() => cb, deps);
    },
    useEffect(cb: () => void | (() => void), deps?: unknown[]) {
      const i = idx++;
      const prev = slots[i] as EffectRec | undefined;
      if (!prev) {
        const rec: EffectRec = { deps, fn: cb, run: true };
        slots[i] = rec;
        effects.push(rec);
      } else if (depsChanged(prev.deps, deps)) {
        prev.deps = deps;
        prev.fn = cb;
        prev.run = true;
      }
    },
    useLayoutEffect(cb: () => void | (() => void), deps?: unknown[]) {
      dispatcher.useEffect(cb, deps);
    },
    useSyncExternalStore<T>(subscribe: (l: () => void) => () => void, getSnapshot: () => T) {
      const i = idx++;
      const snap = getSnapshot();
      if (!(i in slots)) {
        const rec = { snap, getSnapshot };
        slots[i] = rec;
        const unsub = subscribe(() => {
          const next = rec.getSnapshot();
          if (!Object.is(rec.snap, next)) {
            rec.snap = next;
            schedule();
          }
        });
        storeUnsubs.push(unsub);
      } else {
        (slots[i] as { snap: T; getSnapshot: () => T }).snap = snap;
        (slots[i] as { snap: T; getSnapshot: () => T }).getSnapshot = getSnapshot;
      }
      return snap;
    },
    useContext<T>(ctx: { _currentValue?: T }) {
      return ctx._currentValue;
    },
    useId() {
      return `id-${idx++}`;
    },
  };

  function render() {
    idx = 0;
    const prev = internals.H;
    internals.H = dispatcher;
    try {
      fn();
    } finally {
      internals.H = prev;
    }
    for (const e of effects) {
      if (!e.run) continue;
      e.run = false;
      if (typeof e.cleanup === "function") e.cleanup();
      e.cleanup = e.fn();
    }
  }

  render();
  return {
    rerender: render,
    unmount() {
      unmounted = true;
      for (const unsub of storeUnsubs) unsub();
      for (const e of effects) if (typeof e.cleanup === "function") e.cleanup();
    },
  };
}

const settle = async (ms = 20) => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, ms / 4));
};

const { BoardSince } = await importTsx<typeof import("../app/board-since.tsx")>("app/board-since.tsx");
const { useWorkBoard } = await importTsx<typeof import("../app/work-board.tsx")>("app/work-board.tsx");
const { HolderModel } = await importTsx<typeof import("../app/project-detail.tsx")>("app/project-detail.tsx");
const { DeliverableIndexProvider } = await importTsx<typeof import("../app/deliverable-prefetch.tsx")>("app/deliverable-prefetch.tsx");
const { CosReplies } = await importTsx<typeof import("../app/cos-replies.tsx")>("app/cos-replies.tsx");
const { useDetailQuery } = await import("../app/detail-query.ts");
const { useFreshRead } = await import("../app/fresh-read.ts");
const { pageVisibility } = await import("../app/deliverable-reads.ts");

function resetEnv(hidden: boolean) {
  isHidden = hidden;
  pageVisibility(!hidden);
  requests.length = 0;
  activeClient.clear();
  activeClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 50 } } });
}

test("mounting the board and its Since strip in a hidden window requests neither detail, and focusing requests each once", async (t) => {
  resetEnv(true);
  const m1 = mount(() => useWorkBoard());
  const m2 = mount(() => BoardSince({ project: null }));
  t.after(() => { m1.unmount(); m2.unmount(); });
  await settle();
  assert.deepEqual(requests, [], "hidden mount must request neither workBoard nor boardSince");

  setHidden(false);
  await settle();
  assert.deepEqual([...requests].sort(), ["boardSince", "workBoard"], "focus triggers one read each");
  m1.unmount();
  m2.unmount();

  resetEnv(false);
  const v1 = mount(() => useWorkBoard());
  const v2 = mount(() => BoardSince({ project: null }));
  t.after(() => { v1.unmount(); v2.unmount(); });
  await settle();
  assert.deepEqual([...requests].sort(), ["boardSince", "workBoard"], "visible mount must request both");
});

test("visible work board, Since strip, and holder model refetch on reconnect", async (t) => {
  resetEnv(false);
  const m1 = mount(() => useWorkBoard());
  const m2 = mount(() => BoardSince({ project: null }));
  const m3 = mount(() => HolderModel({ threadId: "T-1" }));
  t.after(() => { m1.unmount(); m2.unmount(); m3.unmount(); });
  await settle();
  assert.deepEqual([...requests].sort(), ["agentDetail", "boardSince", "workBoard"]);

  requests.length = 0;
  await activeClient.invalidateQueries();
  await settle();
  assert.deepEqual([...requests].sort(), ["agentDetail", "boardSince", "workBoard"], "active visible queries must refetch on reconnect");
});

test("deliverable index with a change notice held while hidden refreshes once on focus", async (t) => {
  resetEnv(false);
  const m = mount(() => DeliverableIndexProvider({ children: null }));
  t.after(() => m.unmount());
  await settle();
  assert.deepEqual(requests, ["deliverableIndex"]);

  setHidden(true);
  requests.length = 0;
  emitRealtime(CHANGED_CHANNEL, { tables: ["deliverables"] });
  await settle(70);
  assert.deepEqual(requests, [], "no reads while hidden");

  setHidden(false);
  await settle(60);
  assert.deepEqual(requests, ["deliverableIndex"], "focus after hidden notice must issue one read, not two");

  setHidden(true);
  requests.length = 0;
  emitRealtime(CHANGED_CHANNEL, { tables: ["deliverables"] });
  await settle(10);
  assert.deepEqual(requests, [], "no reads while hidden (fresh cache)");
  setHidden(false);
  await settle(40);
  assert.deepEqual(requests, ["deliverableIndex"], "fresh cache + hidden notice must still issue one read on focus");
});

test("useFreshRead + useDetailQuery (alerts MorePages and AlertPane) with a notice held while hidden refreshes once on focus", async (t) => {
  resetEnv(false);
  const m1 = mount(() => {
    const page = useDetailQuery({ contract: rpcContract, method: "feed", input: { cursor: "c1", filter: "alerts" }, enabled: true });
    useFreshRead("feed", page, { on: true, key: "alerts c1" });
  });
  const m2 = mount(() => {
    const thread = useDetailQuery({ contract: rpcContract, method: "feedThread", input: { about: "a1", before: null }, enabled: true });
    useFreshRead("feedThread", thread, { on: true });
  });
  t.after(() => { m1.unmount(); m2.unmount(); });
  await settle();
  assert.deepEqual([...requests].sort(), ["feed", "feedThread"]);

  setHidden(true);
  requests.length = 0;
  emitRealtime(CHANGED_CHANNEL, { tables: ["decisions"] });
  await settle(70);
  assert.deepEqual(requests, [], "no reads while hidden");

  setHidden(false);
  await settle(950);
  assert.deepEqual([...requests].sort(), ["feed", "feedThread"], "focus after hidden notice must refresh each once, not again after 800ms debounce");
});

test("mounting sibling detail views in a hidden window requests no detail", async (t) => {
  resetEnv(true);
  const m = mount(() => CosReplies({ agents: [], refetchAll: () => {} }));
  t.after(() => m.unmount());
  await settle();
  assert.deepEqual(requests, []);
});

test("every detail view routes RPC queries through useDetailQuery", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === "dist" || entry === "test") continue;
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) files.push(full);
    }
  };
  walk(root);
  const direct = new Map<string, number>();
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    const calls = [...src.matchAll(/\bexperimental_useRpcQuery\s*\(/g)].length;
    if (calls > 0) direct.set(relative(root, file), calls);
  }
  assert.deepEqual(Object.fromEntries([...direct.entries()].sort()), {
    "app.tsx": 1,
    "app/detail-query.ts": 1,
  });
});
