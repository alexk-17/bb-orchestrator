import { useCallback, useRef, useState } from "react";
import { BOARD_COLUMNS, BOARD_GROUPS, type BoardColumn, type BoardGroup, type BoardLanes } from "../contract.ts";
import { storage } from "./column-widths.ts";
import { foldWord, groupWord, lanesWord, useViewPrefs } from "./view-pref.ts";

export const boardOf = (project: string | null) => project ?? "-";
export const foldCopyKey = (board: string) => `orchestrator.work-board.folded.v1:${board}`;
export const FOLDED_FIRST: readonly BoardColumn[] = ["shipped"];

export const foldsOf = (v: readonly unknown[]): Set<BoardColumn> => new Set(BOARD_COLUMNS.filter((c) => v.includes(c)));

export function loadFoldCopy(board: string, store: Pick<Storage, "getItem"> | null = storage()): Set<BoardColumn> | null {
  try {
    const raw = store?.getItem(foldCopyKey(board));
    if (raw == null) return null;
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? foldsOf(v) : null;
  } catch {
    return null;
  }
}

export function saveFoldCopy(board: string, folded: Set<BoardColumn>, store: Pick<Storage, "setItem"> | null = storage()) {
  try {
    store?.setItem(foldCopyKey(board), JSON.stringify(BOARD_COLUMNS.filter((c) => folded.has(c))));
  } catch {
    // blocked storage: the plugin's copy still holds it
  }
}

export function resolveFolds(k: { mine: Set<BoardColumn> | undefined; server: readonly unknown[] | null | undefined; copy: Set<BoardColumn> | null }): Set<BoardColumn> {
  if (k.mine) return k.mine;
  if (k.server) return foldsOf(k.server);
  return k.copy ?? new Set(FOLDED_FIRST);
}

export function drawnFolds(folded: Set<BoardColumn>, cols: readonly { column: BoardColumn; tasks: readonly unknown[]; rows?: readonly unknown[] }[], picking: boolean): Set<BoardColumn> {
  if (!picking) return folded;
  return new Set([...folded].filter((c) => {
    const x = cols.find((y) => y.column === c);
    return !x || x.tasks.length + (x.rows?.length ?? 0) === 0;
  }));
}

export function boardRows<T>(cols: readonly T[], layout: "six" | "three"): T[][] {
  return layout === "six" ? [[...cols]] : [cols.slice(0, 3), cols.slice(3)];
}

export function useFolded(project: string | null) {
  const board = boardOf(project);
  const { prefs, own, keep } = useViewPrefs();
  const [mine, setMine] = useState<ReadonlyMap<string, Set<BoardColumn>>>(() => new Map());
  const copies = useRef(new Map<string, Set<BoardColumn> | null>());
  if (!copies.current.has(board)) copies.current.set(board, loadFoldCopy(board));
  const server = foldWord(prefs, own, board);
  const folded = resolveFolds({ mine: mine.get(board), server, copy: copies.current.get(board) ?? null });
  const toggle = useCallback(
    (c: BoardColumn) => {
      const next = new Set(folded);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      setMine((m) => new Map(m).set(board, next));
      saveFoldCopy(board, next);
      keep({ board, folded: BOARD_COLUMNS.filter((x) => next.has(x)) });
    },
    [board, folded, keep],
  );
  return { folded, toggle };
}

export const GROUP_COPY_KEY = "orchestrator.work-board.group.v1";
export const LANES_COPY_KEY = "orchestrator.work-board.lanes.v1";
export const NO_LANE_OPEN: BoardLanes = { open: null, quiet: false };

export function loadGroupCopy(store: Pick<Storage, "getItem"> | null = storage()): BoardGroup | null {
  try {
    const v = store?.getItem(GROUP_COPY_KEY);
    return (BOARD_GROUPS as readonly unknown[]).includes(v) ? (v as BoardGroup) : null;
  } catch {
    return null;
  }
}

export function loadLanesCopy(store: Pick<Storage, "getItem"> | null = storage()): BoardLanes | null {
  try {
    const raw = store?.getItem(LANES_COPY_KEY);
    if (raw == null) return null;
    const v = JSON.parse(raw) as { open?: unknown; quiet?: unknown } | null;
    if (!v || (v.open !== null && (typeof v.open !== "string" || v.open.length > 64)) || typeof v.quiet !== "boolean") return null;
    return { open: v.open || null, quiet: v.quiet };
  } catch {
    return null;
  }
}

function saveCopy(key: string, value: string, store: Pick<Storage, "setItem"> | null) {
  try {
    store?.setItem(key, value);
  } catch {
    // blocked storage: the plugin's copy still holds it
  }
}
export const saveGroupCopy = (g: BoardGroup, store: Pick<Storage, "setItem"> | null = storage()) => saveCopy(GROUP_COPY_KEY, g, store);
export const saveLanesCopy = (l: BoardLanes, store: Pick<Storage, "setItem"> | null = storage()) => saveCopy(LANES_COPY_KEY, JSON.stringify(l), store);

/** The plugin's word (this page's unsaved pick until a read holds it), then this browser's copy; Project and no lane open by default. */
export function resolvePick<T>(k: { server: T | null | undefined; copy: T | null }, fallback: T): T {
  return k.server || (k.copy ?? fallback);
}

export function useBoardGroup() {
  const { prefs, own, keep } = useViewPrefs();
  const [copy, setCopy] = useState(loadGroupCopy);
  const group = resolvePick({ server: groupWord(prefs, own), copy }, "project");
  const pick = useCallback(
    (g: BoardGroup) => {
      setCopy(g);
      saveGroupCopy(g);
      keep({ boardGroup: g });
    },
    [keep],
  );
  return { group, pick };
}

export function useLaneState() {
  const { prefs, own, keep } = useViewPrefs();
  const [copy, setCopy] = useState(loadLanesCopy);
  const lanes = resolvePick({ server: lanesWord(prefs, own), copy }, NO_LANE_OPEN);
  const set = useCallback(
    (l: BoardLanes) => {
      setCopy(l);
      saveLanesCopy(l);
      keep({ lanes: l });
    },
    [keep],
  );
  return { lanes, set };
}
