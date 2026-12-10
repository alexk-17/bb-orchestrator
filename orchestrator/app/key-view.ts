import { useEffect, useRef } from "react";
import type { Action } from "./keys.ts";
import { registerKeys, registerSelection, useKeys, usePaneId } from "./key-state.ts";

/**
 * A view's own keys (O, A) on the row the key layer has selected. J/K, 1–4 and Enter are key-layer.ts's alone.
 * `address`: the view's selection is its address, so J/K change the address and the address picks the row.
 */
export function useViewKeys(more: (a: Action, row: HTMLElement | null) => boolean, address?: { selected: string | null; select: (id: string) => void }) {
  useKeys();
  const pane = usePaneId();
  const ref = useRef(more);
  ref.current = more;
  const at = useRef(address);
  at.current = address;
  const addressed = !!address;
  useEffect(() => registerKeys(pane, (a, row) => ref.current(a, row)), [pane]);
  useEffect(() => (addressed ? registerSelection(pane, { selected: () => at.current?.selected ?? null, select: (id) => at.current?.select(id) }) : undefined), [pane, addressed]);
}
