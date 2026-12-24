import { ProjectPill, projectColor, tinted } from "./project-pill.tsx";
import { pullLabel } from "./project-links.ts";
import { VisualButton } from "./ui/visual-button.tsx";
import { ChatActivity, type ChatProjects } from "./chat-activity.tsx";
import { useState } from "react";
import { MessageCircle, Search, X, ArrowLeft, GitPullRequest } from "lucide-react";
import { ThreadChat } from "@get-bb/plugin-sdk/app";
import type { Projects } from "../contract.ts";
import { useMinute } from "./status-bar.tsx";
import { projectDisplayName, useIdentity } from "./identity.ts";
import { LeadMeter } from "./lead-meter.tsx";
import { leadChatView } from "./lead-chat.ts";
import { usePaneShown } from "./panes.tsx";
import { ChatLogSkeleton } from "./skeletons.tsx";
import { Button } from "./ui/button.tsx";

export type DirectoryProps = {
  projects?: Projects;
  current?: string;
  onOpen: (slug: string, view: "projects" | "chat") => void;
};

export function LeadDirectory({ projects, current, onOpen }: DirectoryProps) {
  const [query, setQuery] = useState("");
  const now = useMinute();
  const { projectNames } = useIdentity();
  const active = projects?.filter((p) => p.lead && p.archivedAt == null) ?? [];
  const rows = active.filter((p) => (projectDisplayName(p, projectNames) + " " + p.slug).toLowerCase().includes(query.trim().toLowerCase()));
  if (!active.length) return null;
  return (
    <section aria-label="Project leads" data-lead-directory="" className="mx-2 flex min-h-40 flex-1 flex-col gap-1 border-t pt-2">
      <style>{'[data-orch]:has([data-lead-directory]) [aria-label="Lead progress"]{display:none}'}</style>
      <div className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-muted-foreground">
        Leads <span className="tabular-nums">{active.length}</span>
      </div>
      <label className="mx-1 mb-1 flex items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 text-xs text-muted-foreground focus-within:border-ring">
        <Search className="size-3.5 shrink-0" />
        <input
          aria-label="Find a project"
          value={query}
          placeholder="Find a project"
          className="min-w-0 flex-1 bg-transparent text-foreground outline-none"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") setQuery("");
          }}
        />
        {query && (
          <VisualButton type="button" aria-label="Clear search" onClick={() => setQuery("")}>
            <X className="size-3.5" />
          </VisualButton>
        )}
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" data-lead-scroll="">
        {rows.map((p) => {
          const title = projectDisplayName(p, projectNames);
          const color = projectColor(p);
          const { refs, label, description } = pullLabel(p);
          return (
            <div
              key={p.slug}
              data-lead-row={p.slug}
              style={{ background: current === p.slug ? tinted(color, 13) : undefined }}
              data-selected={current === p.slug}
              className="mb-0.5 flex items-center gap-0.5 rounded-md pr-1 hover:bg-muted/60 data-[selected=true]:bg-muted"
            >
              <VisualButton
                type="button"
                title={[title, label, description].filter(Boolean).join("\n")}
                aria-label={"Project summary · " + title}
                data-lead-project={p.slug}
                className="min-w-0 flex-1 cursor-pointer rounded-md px-2 py-1.5 text-left"
                onClick={() => onOpen(p.slug, "projects")}
              >
                <span className="mb-1 flex min-w-0 items-center gap-1.5 text-xs font-medium">
                  <span
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                    title={p.lead?.status}
                    aria-label={p.lead?.status}
                  />
                  <span className="min-w-0 flex-1 truncate" data-lead-name="" style={{ color }}>
                    {title}
                  </span>
                  {refs.length > 0 && (
                    <span
                      data-lead-pulls={refs.length}
                      aria-label={label}
                      className="inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[10px] tabular-nums"
                      style={{ color, backgroundColor: tinted(color) }}
                    >
                      <GitPullRequest className="size-3" />
                      {refs.length}
                    </span>
                  )}
                </span>
                <LeadMeter project={p} now={now} compact />
              </VisualButton>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={"Chat with lead · " + title}
                title={"Chat with lead · " + title}
                data-lead-open={p.slug}
                className="shrink-0 text-muted-foreground hover:text-foreground"
                onClick={() => onOpen(p.slug, "chat")}
                disabled={leadChatView(p.lead).kind !== "thread" || p.heldAt != null}
              >
                <MessageCircle className="size-3.5" />
              </Button>
            </div>
          );
        })}
        {!rows.length && <p className="p-2 text-xs text-muted-foreground">No matching projects</p>}
      </div>
    </section>
  );
}

export function LeadThread({
  projects,
  slug,
  width,
  onProject,
  onBack,
  items,
  onDecision,
}: Pick<ChatProjects, "items" | "onDecision"> & {
  projects?: Projects;
  slug: string;
  width: number;
  onProject: () => void;
  onBack: () => void;
}) {
  const now = useMinute();
  const shown = usePaneShown();
  if (!shown) return null;
  if (!projects) return <ChatLogSkeleton />;
  const p = projects.find((row) => row.slug === slug && row.archivedAt == null);
  const target = p && p.heldAt == null && leadChatView(p.lead);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-lead-chat={slug}>
      <header className="flex min-h-12 flex-wrap items-center gap-2 border-b px-3 py-1 text-xs">
        <Button type="button" variant="ghost" size="icon-xs" title="Chief of Staff" aria-label="Chief of Staff" onClick={onBack}>
          <ArrowLeft />
        </Button>
        {p && (
          <>
            <div className="min-w-0 flex-1">
              <ProjectPill project={p} select={onProject} />
            </div>
            <span className="capitalize text-muted-foreground" data-live-status="">
              {p.lead?.status}
            </span>
            <div className="w-48 max-w-full">
              <LeadMeter project={p} now={now} accent />
            </div>
          </>
        )}
      </header>
      {p && target && target.kind === "thread" ? (
        <ChatActivity
          key={target.threadId}
          projects={[p]}
          direct
          items={items}
          onDecision={onDecision}
          width={width}
          onProject={onProject}
          threadId={target.threadId}
        >
          <ThreadChat key={target.threadId} threadId={target.threadId} variant={width >= 720 ? "full" : "compact"} className="min-h-0 flex-1" />
        </ChatActivity>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">This lead is unavailable. No message has been sent.</p>
      )}
    </div>
  );
}
