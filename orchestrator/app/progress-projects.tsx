import { useEffect, useMemo, useRef, useState } from "react";
import { rpcContract } from "../contract.ts";
import { touches } from "../change-notice.ts";
import { useChangeNotice } from "./change-listener.ts";
import { useDetailQuery, usePageVisible } from "./detail-query.ts";
import { withPlans } from "./command-center.ts";
import { FRESH_FOR } from "./lead-progress.ts";

// One subscription for the whole list. Coalesce progress notices and expire
// old checkpoints locally even if the lead stops sending updates.
export function useProgressProjects(enabled = true) {
  const visible = usePageVisible();
  const projects = useDetailQuery({ contract: rpcContract, method: "projects", input: null, enabled });
  const plans = useDetailQuery({ contract: rpcContract, method: "plans", input: null, enabled });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshPlans = useRef(false);
  const [tick, setTick] = useState(0);
  useChangeNotice((n) => {
    if (!enabled) return;
    refreshPlans.current ||= touches(n, "plans");
    if (timer.current !== null || (!refreshPlans.current && !touches(n, "projects"))) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      void projects.refetch();
      if (refreshPlans.current) void plans.refetch();
      refreshPlans.current = false;
    }, 450);
  }, { refreshOnShow: true });
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    refreshPlans.current = false;
  }, [enabled]);
  const rows = useMemo(() => withPlans(projects.data, plans.data)?.filter(p => p.lead && p.archivedAt == null) ?? [], [projects.data, plans.data]);
  useEffect(() => {
    if (!enabled || !visible) return;
    const now = Date.now();
    const expires = rows.flatMap(p => [p.status?.updatedAt, p.status?.update?.updateAt, p.reportedProgress?.at, ...(p.runs ?? []).map(r => r.at)])
      .map(t => (t ?? 0) + FRESH_FOR).filter(t => t > now && t <= now + FRESH_FOR + 60_000);
    if (!expires.length) return;
    const id = setTimeout(() => setTick(x => x + 1), Math.min(...expires) - now + 1);
    return () => clearTimeout(id);
  }, [rows, tick, enabled, visible]);
  return rows;
}
