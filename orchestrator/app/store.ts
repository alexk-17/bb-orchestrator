// Module level, so a tab switch mid-write loses nothing and a pointer released while the panel is gone still counts.
import { actions, beginAction, publishCache, type Action, type ActionPatch } from "./action-cache.ts";
import { timeAction } from "./action-timing.ts";
import { useSyncExternalStore } from "react";
import { WRITE_BASE } from "../contract.ts";
import { releaseAt } from "./gate.ts";

export type Outcome = { ok: true; result?: unknown; patch?: ActionPatch } | { ok: false; kind: string; message: string };
export type WriteKind = "answer" | "defer" | "return" | "other";
export type Hide = "both" | "cards" | "deferred";
export type Lock = {
  drafts?: Map<string, unknown>;
  action?: Action;
  timing?: ReturnType<typeof timeAction>;
  cardId: string | null;
  kind: WriteKind;
  done: boolean;
  doneAt: number;
  ok: boolean | null;
};

export const gate = {
  lock: null as Lock | null,
  pointerDown: false,
  lastReleaseAt: Number.NEGATIVE_INFINITY,
  error: null as { drafts?: Map<string, unknown>; where: string; rev?: number; message: string; retry?: () => Promise<unknown> } | null,
};
export const gone = new Map<string, Hide>();
export const changed = new Map<string, string>();

let version = 0;
const listeners = new Set<() => void>();
export function refreshActions() {
  version++;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
export function useGate(): number {
  return useSyncExternalStore(subscribe, () => version, () => version);
}

let pressSeq = 0;
let installed = false;
function onRelease() {
  if (!gate.pointerDown) return;
  gate.lastReleaseAt = performance.now();
  const seq = ++pressSeq;
  // a task later, so the click that follows this release is handled against the list as it was drawn
  setTimeout(() => {
    if (seq !== pressSeq) return;
    gate.pointerDown = false;
    if (!gate.lock) refreshActions();
    tryUnlock();
  }, 0);
}
export function pointerPressed() {
  if (!installed && typeof window !== "undefined") {
    window.addEventListener("pointerup", onRelease, true);
    window.addEventListener("pointercancel", onRelease, true);
    installed = true;
  }
  pressSeq++;
  gate.pointerDown = true;
}

let unlockTimer: ReturnType<typeof setTimeout> | undefined;
function tryUnlock() {
  clearTimeout(unlockTimer);
  const lock = gate.lock;
  if (!lock) return;
  const at = releaseAt(lock, gate.pointerDown, gate.lastReleaseAt);
  if (at === null) return;
  const wait = at - performance.now();
  if (wait > 0) {
    unlockTimer = setTimeout(tryUnlock, wait);
    return;
  }
  gate.lock = null;
  refreshActions();
}

const TIMEOUT_MS = 30_000;
async function post(path: string, body: unknown, requestKey?: string): Promise<Outcome> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(WRITE_BASE + path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(requestKey ? { "idempotency-key": requestKey } : {}) },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
    }
    if (json && typeof json === "object" && "ok" in json) {
      if ((json as { ok: unknown }).ok === true) return { ok: true, result: (json as { result?: unknown }).result, patch: (json as { patch?: ActionPatch }).patch };
      const e = (json as { error?: { kind?: unknown; message?: unknown } }).error;
      return { ok: false, kind: typeof e?.kind === "string" ? e.kind : "error", message: typeof e?.message === "string" ? e.message : `HTTP ${res.status}` };
    }
    return { ok: false, kind: "error", message: `Unexpected answer from the server (HTTP ${res.status})` };
  } catch (e) {
    const aborted = e instanceof DOMException && e.name === "AbortError";
    return { ok: false, kind: "network", message: aborted ? "No response after 30 seconds." : e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

export function stage(path: string, body: unknown): Promise<Outcome> {
  return post(path, body);
}

export function keepPref(path: string, body: unknown): Promise<Outcome> {
  return post(path, body);
}

export type WriteOptions = {
  card?: { id: string; rev: number; hide: Hide };
  kind: WriteKind;
  where?: string;
  project?: string | null;
  retry?: (requestKey?: string) => Promise<unknown>;
  requestKey?: string;
  prepare?: () => Promise<unknown>;
  onSuccess?: () => void;
  after: () => void;
};

/** What this page wrote about (card ids, or a write's `where`), marked at send: a pushed refresh can beat the write's own response. */
const handled = new Set<string>();
export const handledHere = (id: string) => handled.has(id);

export async function write(path: string, body: unknown, opts: WriteOptions): Promise<Outcome | null> {
  if (gate.lock) return null;
  const lock: Lock = { cardId: opts.card?.id ?? null, kind: opts.kind, done: false, doneAt: 0, ok: null };
  for (const id of [opts.card?.id, opts.where]) if (id) handled.add(id);
  const action = beginAction(path, body, opts.project, opts.where);
  if (action) {
    lock.action = action;
    if (!opts.requestKey) lock.timing = timeAction(action.kind);
  }
  // Set before any await: a second click in the same tick must find it.
  gate.lock = lock;
  gate.error = null;
  if (action) publishCache();
  refreshActions();
  const requestKey =
    opts.requestKey ??
    (action ? Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("") : undefined);
  let out: Outcome;
  try {
    out = await post(path, opts.prepare ? await opts.prepare() : body, requestKey);
  } catch (e) {
    out = { ok: false, kind: "error", message: e instanceof Error ? e.message : String(e) };
  }
  lock.timing?.finished();
  lock.done = true;
  lock.ok = out.ok;
  lock.doneAt = performance.now();
  const card = opts.card;
  let refetch = !action;
  if (action) {
    if (out.ok) {
      delete lock.drafts;
      changed.delete(action.id);
      actions.complete(action, out.result, out.patch);
      opts.onSuccess?.();
    } else if (out.kind === "conflict") {
      actions.cancel(action);
      changed.set(action.id, "This changed before your click reached it. Read it again.");
      gate.error = { where: action.id, rev: action.rev, message: out.message };
      gate.lock = null;
      refetch = true;
    } else {
      actions.cancel(action);
      gate.error = {
        drafts: lock.drafts,
        where: action.id,
        rev: action.rev,
        message: out.message,
        retry: () => (opts.retry ? opts.retry(requestKey) : write(path, body, { ...opts, requestKey })),
      };
      gate.lock = null;
    }
  } else if (out.ok) {
    if (card) {
      gone.set(`${card.id}@${card.rev}`, card.hide);
      changed.delete(card.id);
    }
    opts.onSuccess?.();
  } else if (out.kind === "conflict" && card) {
    changed.set(card.id, "This changed before your click reached it. Read it again.");
  } else {
    gate.error = { where: card?.id ?? opts.where ?? "page", rev: card?.rev, message: out.message };
  }
  if (action) publishCache();
  refreshActions();
  if (refetch) opts.after();
  tryUnlock();
  return out;
}

/** A message on a page's error line, for an outcome that came back ok but did nothing. */
export function showError(where: string, message: string) {
  gate.error = { where, message };
  refreshActions();
}

export function pruneGone(cards: ReadonlySet<string>, deferred: ReadonlySet<string>) {
  let any = false;
  for (const [key, hide] of gone) {
    const listed = (hide !== "deferred" && cards.has(key)) || (hide !== "cards" && deferred.has(key));
    if (!listed) {
      gone.delete(key);
      any = true;
    }
  }
  if (any) refreshActions();
}
