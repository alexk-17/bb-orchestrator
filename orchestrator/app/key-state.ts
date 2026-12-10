import { createContext, useContext, useSyncExternalStore } from "react";
import type { Action, Arm, Gate } from "./keys.ts";

type Slice = { id: string | null; index: number };
export const keyState = {
  /** The selected card per pane and view, by selKey (each remembers its slot, so an answered card's slot is next). */
  sel: {} as Record<string, Slice>,
  /** Set by every number key, cleared when focus moves: while set, Enter and Space act only on its pick. */
  gate: null as Gate,
  arm: null as Arm,
  /** The line shown at the bottom of the page: the A hint, or why a key did nothing. */
  note: null as string | null,
  help: false,
};

export function clearGate() {
  if (!keyState.gate) return;
  keyState.gate = null;
  emitKeys();
}

/** The option a number key picked on this card revision, waiting for Enter. */
export const pickedOption = (card: string, rev: number | string): string | undefined => {
  const p = keyState.gate?.pick;
  return p && p.card === card && p.rev === String(rev) ? p.option : undefined;
};

let version = 0;
const listeners = new Set<() => void>();
export function emitKeys() {
  version++;
  for (const l of listeners) l();
}
export function onKeys(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export function useKeys(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => version,
    () => 0,
  );
}

/** The pane a view is drawn in (its id), so its keys and selection are its own. */
export const PaneContext = createContext("");
export const usePaneId = () => useContext(PaneContext);
export const selKey = (pane: string, view: string) => `${pane}/${view}`;
export const selOf = (pane: string, view: string): Slice => (keyState.sel[selKey(pane, view)] ??= { id: null, index: 0 });

/** A view whose selection is its address (Delivered): J/K go through `select`, and `selected` is what the address names. */
export type AddressSelection = { selected: () => string | null; select: (id: string) => void };
const addressed = new Map<string, AddressSelection>();
export function registerSelection(pane: string, s: AddressSelection): () => void {
  addressed.set(pane, s);
  return () => {
    if (addressed.get(pane) === s) addressed.delete(pane);
  };
}
export const selectionFor = (pane: string): AddressSelection | undefined => addressed.get(pane);

/** A view's own keys (O, A) on its selected row; true when it acted (the key is then swallowed). */
export type KeyHandler = (a: Action, row: HTMLElement | null) => boolean;
const handlers = new Map<string, KeyHandler>();
export function registerKeys(pane: string, h: KeyHandler): () => void {
  handlers.set(pane, h);
  return () => {
    if (handlers.get(pane) !== h) return;
    handlers.delete(pane);
  };
}
/** The focused pane's handler. */
export const handlerFor = (pane: string | undefined): KeyHandler | undefined => (pane ? handlers.get(pane) : undefined);

let noteTimer: ReturnType<typeof setTimeout> | undefined;
/** Say something at the bottom of the page for `ms`. */
export function say(text: string, ms = 2500) {
  keyState.note = text;
  emitKeys();
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => {
    keyState.note = null;
    emitKeys();
  }, ms);
}

/** A closed pane's selections go with it. */
export function dropPane(pane: string) {
  for (const k of Object.keys(keyState.sel)) if (k.startsWith(`${pane}/`)) delete keyState.sel[k];
}
