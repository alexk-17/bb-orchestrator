import type { Projects } from "../contract.ts";
import { projectRuns } from "./run-count.ts";
import { age } from "./lanes.ts";

export function RunnerDetail({ project, now }: { project?: Projects[number]; now: number }) {
  if (!project) return null;
  const runs = projectRuns(project, now);
  if (!runs.length) return null;
  return (
    <section aria-label="Run progress" data-runner-detail={project.slug} className="grid min-w-0 grid-cols-1 gap-2">
      {runs.map(({ runner, at, source, done, total, counts, percent, label }) => {
        const interrupted = runner?.phase === "failed" || runner?.phase === "cancelled";
        const tint = interrupted ? "var(--warning)" : "var(--success)";
        const name = runner?.id ?? source;
        return (
          <div key={name} className="grid min-w-0 grid-cols-1 gap-1.5 rounded-md border bg-card px-3 py-2.5 text-xs">
            <div className="flex items-baseline justify-between gap-2">
              <strong className="truncate" title={name}>{name}</strong>
              <span className="shrink-0 tabular-nums" style={{ color: tint }}>{label} · {percent}</span>
            </div>
            <div role="progressbar" aria-label={name} aria-valuenow={done} aria-valuemax={total} aria-valuetext={label + " · " + counts}
              className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div style={{ width: (100 * done / total) + "%", height: "100%", background: tint }} />
            </div>
            <div className="flex flex-wrap justify-between gap-x-2 tabular-nums text-muted-foreground">
              <span>{counts}</span>
              <time title={new Date(at).toLocaleString()}>{age(at, now)} ago</time>
            </div>
          </div>
        );
      })}
    </section>
  );
}
