import { useCallback, useEffect, useMemo, useRef } from "react";
import { experimental_useRpcQuery } from "@get-bb/plugin-sdk/app";
import type { ExperimentalThreadRowMetadataProps } from "@get-bb/plugin-sdk/app";
import { rpcContract, type Roster } from "../contract.ts";
import { touches } from "../change-notice.ts";
import { rowIconCss } from "./faces.ts";
import { sectionCss } from "./accent.ts";
import { RowLine } from "./row-line.tsx";
import { useChangeNotice, useVisibleRefresh } from "./change-listener.ts";

type Agent = Roster[number];
export type RowData = Map<string, Agent>;

/** One agents query for the whole sidebar, refreshed when the orchestrator changes. */
export function useRowData(): RowData {
  const q = experimental_useRpcQuery({ contract: rpcContract, method: "agents", input: null });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refetch = useVisibleRefresh(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    void q.refetch();
  });
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  useChangeNotice(
    useCallback((n: unknown) => {
      if (!touches(n, "agents")) return;
      if (document.hidden) return;
      timer.current ??= setTimeout(() => {
        timer.current = null;
        void refetch();
      }, 15_000);
    }, [refetch]),
    { whileHidden: true },
  );
  const map = useMemo(() => new Map((q.data ?? []).map((a) => [a.threadId, a])), [q.data]);
  useRowIcons(map);
  return map;
}

/**
 * Requested 2026-11-13: "move the sprites to the claude icons". One stylesheet swaps each role agent's row icon for its
 * picture (faces.ts rowIconCss: its Pokémon, or with a personas pack its person, or the pair), and colours the sections.
 */
function useRowIcons(map: RowData): void {
  useEffect(() => {
    const id = "orch-row-icons";
    const el = (document.getElementById(id) as HTMLStyleElement | null) ?? Object.assign(document.createElement("style"), { id });
    if (!el.isConnected) document.head.appendChild(el);
    el.textContent = rowIconCss(map.values())
      .concat(sectionCss(map.values()))
      .join("\n");
  }, [map]);
  useEffect(() => () => document.getElementById("orch-row-icons")?.remove(), []);
}

export function RowMeta({ thread, data }: ExperimentalThreadRowMetadataProps<RowData>) {
  const a = data?.get(thread.id);
  return a ? <RowLine a={a} /> : null;
}
