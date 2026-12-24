import type { Projects } from "../contract.ts";
import { fresh, measureSchema, measurement, type Runner } from "../core/run-progress.ts";

type Project = Projects[number];

function display(done: number, total: number, unit: string, at: number, source: string, minimum = false, runner?: Runner) {
  const percent = (minimum ? "≥" : "") + Math.floor(100 * done / total) + "%";
  const counts = (minimum ? "≥ " : "") + done + " / " + total + " " + unit;
  const phase = runner?.phase;
  const label = phase === "failed" ? "Failed" : phase === "cancelled" ? "Cancelled" :
    phase === "finished" ? "Finished" : phase === "running" && done === total ? "Finalizing" : "Run";
  return { done, total, at, percent, counts, source, label, runner };
}

// A live worker is independent of how old the lead's plan is. Keep concurrent
// attempts separate and prefer a running attempt over an older terminal one.
export function projectRuns(p: Project, now: number): ReturnType<typeof display>[] {
  if (p.archivedAt != null || p.heldAt != null || !p.lead) return [];
  const runs = (p.runs ?? []).filter(r => fresh(r.at, now) && r.done <= r.total &&
    (r.phase === "running" || r.at >= (p.status?.updatedAt ?? 0)));
  if (runs.length) {
    return runs.sort((a, b) => Number(b.phase === "running") - Number(a.phase === "running") || b.at - a.at || a.id.localeCompare(b.id))
      .map(r => display(r.done, r.total, r.unit, r.at, "Runner", false, r));
  }
  if (p.summary?.statusOutOfDate) return [];
  const message = p.reportedProgress;
  const update = p.status?.update;
  const fromMessage = !!message && message.at > (p.status?.updatedAt ?? 0);
  const at = fromMessage ? message.at : update?.updateAt;
  if (at == null || !fresh(at, now) || at < (p.status?.updatedAt ?? 0)) return [];
  const field = fromMessage ? message : update && "progress" in update ? update.progress : undefined;
  const text = !field && update ? measurement(update.at) : null;
  const result = measureSchema.safeParse(field ?? text);
  if (!result.success || result.data.done > result.data.total) return [];
  const { done, total, unit } = result.data;
  const minimum = fromMessage ? message.minimum : text?.minimum;
  if (minimum && done === total) return [];
  const source = fromMessage ? "Lead message" : field ? "Run checkpoint" : "Lead status";
  return [display(done, total, unit, at, source, minimum)];
}

export function runCount(p: Project, now: number) {
  return projectRuns(p, now)[0] ?? null;
}
