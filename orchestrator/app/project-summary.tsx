import { Divider, usePanelSize, SizedSection } from "./panel-resize.tsx";
import { projectColor, ProjectPulls } from "./project-pill.tsx";
import { ArrowLeft, ArrowUpRight, MessageCircle } from "lucide-react";
import { useState, useRef } from "react";
import type { Projects } from "../contract.ts";
import { projectDisplayName, useIdentity } from "./identity.ts";
import { leadChatView } from "./lead-chat.ts";
import { LeadMeter } from "./lead-meter.tsx";
import { ProjectBrief } from "./project-brief-view.tsx";
import { useMinute } from "./status-bar.tsx";
import { type OwnerItem } from "./owner-queue.ts";
import { Button } from "./ui/button.tsx";
import { Tickets } from "./chat-activity.tsx";
import { stripMarkdown } from "../core/owner.ts";
import { age } from "./lanes.ts";

export function ProjectSummary({
  slug,
  projects,
  items,
  open,
  back,
  chat,
  details,
}: {
  slug: string;
  projects?: Projects;
  items: OwnerItem[];
  open: (id: string) => void;
  back: () => void;
  chat: () => void;
  details: () => void;
}) {
  const now = useMinute();
  const size = usePanelSize("summary");
  const panel = useRef<HTMLDivElement>(null);
  const [tickets, showTickets] = useState(false);
  const { projectNames } = useIdentity();
  const p = projects?.find((p) => p.slug === slug);
  if (!p) return <div className="p-5 text-sm">{projects ? "Project unavailable" : "Loading project…"}</div>;
  const pending = items.filter((i) => i.project === slug);
  const last = p.status?.updatedAt;
  return (
    <div data-focus-project={slug} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div ref={panel} className="mx-auto flex min-w-0 max-w-full" style={{ width: (size.value ?? 800) + 8 }}>
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-4 p-5">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={back}>
              <ArrowLeft />
              Chief of Staff
            </Button>
            <Button type="button" className="ml-auto" size="sm" variant="outline" onClick={details}>
              Full project <ArrowUpRight />
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={p.heldAt != null || p.archivedAt != null || leadChatView(p.lead).kind !== "thread"}
              onClick={chat}
            >
              <MessageCircle />
              Talk to lead
            </Button>
          </div>
          <div className="grid min-w-0 grid-cols-1 gap-2 rounded-xl border bg-card p-4">
            <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
              <span>Project summary · Lead {p.lead?.status ?? "unavailable"}</span>
              <span>{last ? "Plan updated " + age(last, now) + " ago" : "No plan timestamp"}</span>
            </div>
            <h1 style={{ color: projectColor(p) }} className="text-lg font-semibold [overflow-wrap:anywhere]">
              {projectDisplayName(p, projectNames)}
            </h1>
            {p.status?.goal && <p className="text-sm text-muted-foreground">{stripMarkdown(p.status.goal)}</p>}
            <LeadMeter project={p} now={now} accent />
          </div>
          <ProjectBrief project={p} now={now} />
          <ProjectPulls project={p} />
          {pending.length > 0 && (
            <SizedSection id="pending" label="waiting for you">
              <section className="grid min-w-0 grid-cols-1 gap-2">
                <h2 className="text-sm font-medium">Waiting for you · {pending.length}</h2>
                {pending.map((i) => (
                  <Button
                    key={i.id}
                    type="button"
                    variant="outline"
                    className="h-auto justify-start gap-3 py-2 text-left text-xs"
                    onClick={() => open(i.id)}
                  >
                    <span className="shrink-0 text-(--warning-text)">
                      {i.kind === "review" ? "Review" : i.kind === "action" ? "Action" : "Decision"}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{stripMarkdown(i.title)}</span>
                    <span className="text-muted-foreground">{age(i.at, now)} ago</span>
                    <ArrowUpRight />
                  </Button>
                ))}
              </section>
            </SizedSection>
          )}
          <Button type="button" variant="outline" className="justify-start text-xs" aria-expanded={tickets} onClick={() => showTickets(!tickets)}>
            Linear tickets {tickets ? "−" : "+"}
          </Button>
          {tickets && (
            <SizedSection id="tickets" label="tickets">
              <div className="text-sm">
                <Tickets slug={slug} />
              </div>
            </SizedSection>
          )}
        </div>
        <Divider
          size={size}
          label="project summary"
          min={400}
          max={1400}
          initial={800}
          x
          centered
          measure={() => (panel.current ? panel.current.clientWidth - 8 : undefined)}
        />
      </div>
    </div>
  );
}
