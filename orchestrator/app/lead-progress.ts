import { stripMarkdown } from "../core/owner.ts";
import type { DirectLine, Projects } from "../contract.ts";
import { planOf } from "../core/status.ts";
import { freshFor } from "../core/run-progress.ts";
import { runCount } from "./run-count.ts";
export { runCount } from "./run-count.ts";

type Project = Projects[number];
export const FRESH_FOR = freshFor;

export function leadProgress(p: Project, now: number) {
  const quiet = p.archivedAt != null || p.heldAt != null || !p.lead;
  const run = runCount(p, now);
  if (run) return {
    kind: run.runner?.phase === "failed" || run.runner?.phase === "cancelled" ? "interrupted" : "run", value: run.percent, ratio: run.done / run.total,
    title: run.label + " · " + run.counts,
  } as const;
  const plan = p.status && (p.plan ?? planOf(p.status, () => null));
  const waiting = p.summary?.motion === "waiting" || !!p.summary?.needsYou?.count || !!p.summary?.blockers?.length;
  const state = quiet ? "Paused" : waiting ? "Waiting" : p.summary?.motion === "moving" ? "Active" : "Idle";
  if (plan?.total && p.status) {
    const old = quiet || p.summary?.statusOutOfDate || now - p.status.updatedAt >= FRESH_FOR;
    const value = plan.done + "/" + plan.total;
    const label = quiet ? state : waiting ? "Waiting" : old ? "Last plan" : "Plan";
    return {
      kind: old ? "last" : waiting ? "waiting" : "plan", value, ratio: plan.done / plan.total,
      title: label + " · " + value + " steps" + (plan.current ? " · " + stripMarkdown(plan.current.title) : ""),
    } as const;
  }
  return { kind: waiting && !quiet ? "waiting" : "unknown", value: state, ratio: null, title: state + " · No count reported" } as const;
}

export function awaitingReply(line: DirectLine | null | undefined) {
  return (line?.messages ?? []).filter((m) =>
    m.state !== "dead" && (m.state !== "closed" ||
      (!m.note?.trim() && m.outcome !== "replied" && m.outcome !== "superseded" && m.outcome !== "cancelled")));
}
