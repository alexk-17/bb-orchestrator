import { useCallback, useSyncExternalStore } from "react";
import { projectTitle } from "../core/model.ts";
import { storage } from "./column-widths.ts";

export type GroupKey = string | null;
export type PrGroup<T> = { key: GroupKey; name: string; prs: T[] };

export const GROUPS_KEY = "orchestrator.open-prs.groups.v1";
export const PROJECT_FOLDS_KEY_PREFIX = "orchestrator.project.sections.v1:";
export const FOLD_DEFAULT_LIMIT = 10;
export const UNASSIGNED = "Unassigned";

export const projectFoldsKey = (slug: string) => `${PROJECT_FOLDS_KEY_PREFIX}${slug}`;
export const defaultSectionOpen = (count: number) => count <= FOLD_DEFAULT_LIMIT;

export function resolveFoldOpen(stored: ReadonlySet<GroupKey>, id: string, defaultOpen: boolean): boolean {
  if (stored.has(`o:${id}`)) return true;
  if (stored.has(`c:${id}`)) return false;
  return defaultOpen;
}

export function withFoldOpen(stored: ReadonlySet<GroupKey>, id: string, open: boolean): Set<GroupKey> {
  const next = new Set(stored);
  next.delete(open ? `c:${id}` : `o:${id}`);
  next.add(open ? `o:${id}` : `c:${id}`);
  return next;
}

export function groupPrs<T extends { project: string | null }>(sorted: readonly T[]): PrGroup<T>[] {
  const by = new Map<GroupKey, T[]>();
  for (const p of sorted) {
    const k = p.project || null;
    const g = by.get(k);
    if (g) g.push(p);
    else by.set(k, [p]);
  }
  const named = [...by].filter((e): e is [string, T[]] => e[0] !== null).map(([key, prs]) => ({ key, name: projectTitle(key), prs }));
  named.sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  const none = by.get(null);
  return none ? [...named, { key: null, name: UNASSIGNED, prs: none }] : named;
}

function parseCollapsedRaw(raw: string | null): Set<GroupKey> {
  try {
    const v = JSON.parse(raw ?? "[]") as unknown;
    if (!Array.isArray(v)) return new Set();
    return new Set(v.filter((k): k is GroupKey => k === null || (typeof k === "string" && k !== "")));
  } catch {
    return new Set();
  }
}

export function loadCollapsed(key: string, store: Pick<Storage, "getItem"> | null = storage()): Set<GroupKey> {
  try {
    return parseCollapsedRaw(store?.getItem(key) ?? null);
  } catch {
    return new Set();
  }
}

export function saveCollapsed(key: string, collapsed: Set<GroupKey>, store: Pick<Storage, "setItem" | "removeItem"> | null = storage()) {
  try {
    if (collapsed.size) store?.setItem(key, JSON.stringify([...collapsed]));
    else store?.removeItem(key);
  } catch {
    // Blocked storage: keep in-memory state for this visit only.
  }
}

const BLOCKED = Symbol("blocked");
type RawState = string | null | typeof BLOCKED;
type StoreEntry = {
  raw: RawState;
  value: Set<GroupKey>;
  listeners: Set<() => void>;
  byId: Map<string, Set<() => void>>;
};
const browserStores = new Map<string, StoreEntry>();
const latchedDefaults = new Map<string, boolean>();
const EMPTY_SET: Set<GroupKey> = new Set();

function readRaw(key: string): RawState {
  try {
    const s = storage();
    return s ? s.getItem(key) : BLOCKED;
  } catch {
    return BLOCKED;
  }
}

function entryOf(key: string): StoreEntry {
  let e = browserStores.get(key);
  if (!e) {
    const raw = readRaw(key);
    e = { raw, value: raw === BLOCKED ? new Set() : parseCollapsedRaw(raw), listeners: new Set(), byId: new Map() };
    browserStores.set(key, e);
  }
  return e;
}

function syncEntry(key: string): StoreEntry {
  const e = entryOf(key);
  const raw = readRaw(key);
  if (raw !== BLOCKED && raw !== e.raw) {
    e.raw = raw;
    e.value = parseCollapsedRaw(raw);
  }
  return e;
}

function snapshotOf(key: string): Set<GroupKey> {
  if (typeof window === "undefined") return EMPTY_SET;
  return syncEntry(key).value;
}

function subscribeKey(key: string, cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const e = entryOf(key);
  e.listeners.add(cb);
  return () => {
    e.listeners.delete(cb);
  };
}

function subscribeSection(key: string, id: string, cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const e = entryOf(key);
  let set = e.byId.get(id);
  if (!set) {
    set = new Set();
    e.byId.set(id, set);
  }
  set.add(cb);
  return () => {
    set.delete(cb);
    if (set.size === 0) e.byId.delete(id);
  };
}

function updateKey(key: string, fn: (was: Set<GroupKey>) => Set<GroupKey>, onlyId?: string) {
  if (typeof window === "undefined") return;
  const e = syncEntry(key);
  const next = fn(e.value);
  saveCollapsed(key, next);
  e.value = next;
  e.raw = readRaw(key);
  if (onlyId !== undefined) {
    const subs = e.byId.get(onlyId);
    if (subs) for (const cb of subs) cb();
    for (const cb of e.listeners) cb();
    return;
  }
  for (const cb of e.listeners) cb();
  for (const subs of e.byId.values()) for (const cb of subs) cb();
}

export function latchFoldDefault(
  latches: Map<string, boolean>,
  slug: string,
  id: string,
  defaultOpen: boolean,
  count?: number | null,
): boolean {
  const latchKey = `${slug}\0${id}`;
  const existing = latches.get(latchKey);
  if (existing !== undefined) return existing;
  if (count === undefined || count === null || count > 0) {
    latches.set(latchKey, defaultOpen);
  }
  return defaultOpen;
}

export function useCollapsed(key: string) {
  const collapsed = useSyncExternalStore(
    useCallback((cb) => subscribeKey(key, cb), [key]),
    useCallback(() => snapshotOf(key), [key]),
    () => EMPTY_SET,
  );
  const update = useCallback((fn: (was: Set<GroupKey>) => Set<GroupKey>) => updateKey(key, fn), [key]);
  const toggle = useCallback(
    (k: GroupKey) =>
      updateKey(key, (was) => {
        const next = new Set(was);
        if (next.has(k)) next.delete(k);
        else next.add(k);
        return next;
      }),
    [key],
  );
  return { collapsed, toggle, update };
}

export function useProjectFold(
  slug: string,
  id: string,
  defaultOpen: boolean,
  count?: number | null,
): [boolean, (open: boolean) => void] {
  const key = slug ? projectFoldsKey(slug) : "";
  const effectiveDefault =
    !slug || typeof window === "undefined" ? defaultOpen : latchFoldDefault(latchedDefaults, slug, id, defaultOpen, count);
  const open = useSyncExternalStore(
    useCallback((cb) => (key ? subscribeSection(key, id, cb) : () => {}), [key, id]),
    useCallback(() => (key ? resolveFoldOpen(snapshotOf(key), id, effectiveDefault) : defaultOpen), [key, id, effectiveDefault, defaultOpen]),
    () => (key ? resolveFoldOpen(loadCollapsed(key), id, defaultOpen) : defaultOpen),
  );
  const setOpen = useCallback(
    (nextOpen: boolean) => {
      if (key) updateKey(key, (was) => withFoldOpen(was, id, nextOpen), id);
    },
    [key, id],
  );
  return [open, setOpen];
}
