import { useDetailQuery } from "./detail-query.ts";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { ExperimentalThreadRowMetadataProps } from "@get-bb/plugin-sdk/app";
import { LeadMeter } from "./lead-meter.tsx";
import { useProgressProjects } from "./progress-projects.tsx";
import { rpcContract } from "../contract.ts";
import { touches } from "../change-notice.ts";
import { RowLine } from "./row-line.tsx";
import { useChangeNotice, useVisibleRefresh } from "./change-listener.ts";
import { pickLiveRosterThreadIds } from "./motion.ts";
import { useTouchPhone } from "./phone.ts";
import { mountRowIcons, type RowData, type RowIconsController } from "./row-icons.ts";

export type { RowData } from "./row-icons.ts";

const liveRosterCache = new WeakMap<RowData, { desktop?: Set<string>; phone?: Set<string> }>();

function liveRosterIdsFor(data: RowData, phone: boolean): Set<string> {
  let entry = liveRosterCache.get(data);
  if (!entry) {
    entry = {};
    liveRosterCache.set(data, entry);
  }
  const key = phone ? "phone" : "desktop";
  if (!entry[key]) entry[key] = pickLiveRosterThreadIds(data.values(), phone);
  return entry[key]!;
}

export function useRowData(): RowData {
  const q = useDetailQuery({ contract: rpcContract, method: "agents", input: null });
  const projects = useProgressProjects(!!q.data?.some(a => a.role === "lead"));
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
  const map = useMemo<RowData>(() => {
    const byLead = new Map(projects.map(p => [p.lead!.threadId, p]));
    return new Map((q.data ?? []).map((a) => {
      const project = byLead.get(a.threadId);
      return [a.threadId, a.role === "lead" && project && project.slug === a.project ? { ...a, progressProject: project } : a];
    }));
  }, [q.data, projects]);
  useRowIcons(map);
  return map;
}

function useRowIcons(map: RowData): void {
  const ctrl = useRef<RowIconsController | null>(null);
  useEffect(() => {
    const c = mountRowIcons(document, map);
    ctrl.current = c;
    return () => {
      ctrl.current = null;
      c.dispose();
    };
  }, []);
  useEffect(() => {
    ctrl.current?.update(map);
  }, [map]);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const sync = () => document.documentElement.toggleAttribute("data-motion-paused", document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
}

export function RowMeta({ thread, data }: ExperimentalThreadRowMetadataProps<RowData>) {
  const phone = useTouchPhone();
  const a = data?.get(thread.id);
  const live = !!(a && data && liveRosterIdsFor(data, phone).has(thread.id));
  if (a?.progressProject) {
    return (
      <span style={{ display: "flex", gap: 6, alignItems: "center", minWidth: 0, width: "100%" }}>
        <span style={{ minWidth: 0, flex: 1, overflow: "hidden" }}><RowLine a={a} live={live} /></span>
        <LeadMeter project={a.progressProject} compact now={Date.now()} />
      </span>
    );
  }
  return a ? <RowLine a={a} live={live} /> : null;
}
