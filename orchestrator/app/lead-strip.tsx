import { SizedSection } from "./panel-resize.tsx";
import { Button } from "./ui/button.tsx";
import { useState } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { projectDisplayName, useIdentity } from "./identity.ts";
import { PANEL_PATH } from "./open-proof.ts";
import { LeadMeter } from "./lead-meter.tsx";
import { runCount } from "./lead-progress.ts";
import { useProgressProjects } from "./progress-projects.tsx";

export function LeadStrip() {
  const projects = useProgressProjects();
  const nav = useBbNavigate();
  const { projectNames } = useIdentity();
  const [open, setOpen] = useState(false);
  const now = Date.now();
  if (!projects.length) return null;
  const runs = projects.flatMap((project) => {
    const run = runCount(project, now);
    return run ? [{ project, run }] : [];
  });
  const current = (runs.find((r) => r.run.runner?.phase === "running") ?? runs.find((r) => !r.run.runner && r.run.done < r.run.total) ?? runs[0])
    ?.project;
  return (
    <section className="shrink-0 border-b text-xs" aria-label="Lead progress">
      <Button
        type="button"
        variant="ghost"
        size="xs"
        aria-expanded={open}
        data-lead-toggle=""
        onClick={() => setOpen(!open)}
        className="flex justify-start min-h-9 w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-muted/50"
      >
        <span className="shrink-0 font-medium">
          Leads · {projects.length} {open ? "⌃" : "⌄"}
        </span>
        {current ? (
          <>
            <span className="min-w-0 truncate">{projectDisplayName(current, projectNames)}</span>
            <span className="min-w-0 flex-1">
              <LeadMeter project={current} now={now} />
            </span>
          </>
        ) : (
          <span className="truncate text-muted-foreground">Project progress</span>
        )}
      </Button>
      {open ? (
        <SizedSection id="lead-list" label="lead progress" limit="40vh">
          <div data-lead-list="" className="grid gap-1 px-2 pb-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 220px), 1fr))" }}>
            {projects.map((p) => (
              <Button
                variant="ghost"
                size="xs"
                key={p.slug}
                type="button"
                className="block h-auto min-w-0 rounded-md border p-2 text-left hover:bg-muted/60"
                onClick={() => nav.toPluginPanel(PANEL_PATH, { subPath: "projects/" + encodeURIComponent(p.slug) })}
              >
                <span className="mb-1 block truncate font-medium">{projectDisplayName(p, projectNames)}</span>
                <LeadMeter project={p} now={now} />
              </Button>
            ))}
          </div>
        </SizedSection>
      ) : null}
    </section>
  );
}
