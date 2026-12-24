import { gates, type Project, type Pull } from "./gate-states.ts";

export function Gates({ project, pr, now }: { project: Project; pr: Pull; now: number }) {
  return (
    <ol aria-label={"PR #" + pr.number + " stages"} data-pr-stages="" className="flex min-w-0 list-none flex-wrap gap-1 p-0">
      {gates(project, pr, now).map((g) => (
        <li key={g.name} className="min-w-14 flex-1 rounded-md bg-muted/50 px-2 py-1.5 text-xs">
          <div className="font-medium">{g.name}</div>
          <div
            className={
              "truncate " + (g.tone === "ok" ? "text-(--success)" : g.tone === "warn" ? "text-(--warning-text)" : "text-muted-foreground")
            }
            title={g.state}
          >
            {g.tone === "ok" ? "✓ " : g.tone === "warn" ? "! " : ""}
            {g.state}
          </div>
        </li>
      ))}
    </ol>
  );
}
