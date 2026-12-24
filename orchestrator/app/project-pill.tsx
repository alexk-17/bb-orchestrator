import { SizedSection } from "./panel-resize.tsx";
import { createContext, useContext } from "react";
import { GitPullRequest } from "lucide-react";
import { UrlLink } from "@get-bb/plugin-sdk/app";
import { VisualButton } from "./ui/visual-button.tsx";
import type { Projects } from "../contract.ts";
import { projectDisplayName, useIdentity } from "./identity.ts";
import { sectionColor } from "./accent.ts";
import { pullLabel } from "./project-links.ts";
import { projectMatcher } from "./visual-updates.ts";

export const ReplyProjects = createContext<{ projects?: Projects; onProject?: (slug: string) => void }>({});
export const projectColor = (p: Projects[number]) => sectionColor(p.slug, p.monType);
export const tinted = (color: string, mix = 12) => "color-mix(in srgb, " + color + " " + mix + "%, transparent)";

export function ProjectPill({
  project: p,
  select,
  compact = false,
  expanded,
}: {
  project: Projects[number];
  select?: () => void;
  compact?: boolean;
  expanded?: boolean;
}) {
  const { projectNames } = useIdentity();
  const title = projectDisplayName(p, projectNames);
  const color = projectColor(p);
  const { refs, label, description } = pullLabel(p);
  const names = refs
    .slice(0, 2)
    .map((r) => "#" + r.number)
    .join(" ");
  return (
    <VisualButton
      type="button"
      data-project-tag={p.slug}
      data-pr-count={p.prs == null && !refs.length ? "unknown" : refs.length}
      className="inline-flex max-w-full min-w-0 items-center justify-start gap-1.5 rounded-md border px-2 py-1 text-[11px] font-semibold"
      style={{ color, backgroundColor: tinted(color, 12), borderColor: tinted(color, 25) }}
      title={[title, label, description].filter(Boolean).join("\n")}
      disabled={!select}
      aria-expanded={expanded}
      onClick={select}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-current" />
      <span className="max-w-[28ch] truncate">{title}</span>
      <span className="inline-flex shrink-0 items-center gap-1 border-l pl-1.5 tabular-nums" style={{ borderColor: tinted(color, 32) }}>
        <GitPullRequest size={12} />
        {label}
      </span>
      {!compact && names && (
        <span className="min-w-0 truncate font-normal tabular-nums">
          {names}
          {refs.length > 2 ? " +" + (refs.length - 2) : ""}
        </span>
      )}
    </VisualButton>
  );
}

export function ReplyTags({ text, compact = false }: { text: string; compact?: boolean }) {
  const { projects, onProject } = useContext(ReplyProjects);
  const { projectNames } = useIdentity();
  if (!projects) return null;
  const list = projects.filter((p) => p.lead && p.archivedAt == null).map((p) => ({ ...p, name: projectDisplayName(p, projectNames) }));
  const slugs = projectMatcher(list)(text, true);
  if (!slugs.length) return null;
  return (
    <span className={"flex min-w-0 gap-1 " + (compact ? "max-w-[44%]" : "flex-wrap")}>
      {slugs.slice(0, compact ? 1 : slugs.length).map((slug) => (
        <ProjectPill
          key={slug}
          project={list.find((p) => p.slug === slug)!}
          compact={compact}
          select={onProject ? () => onProject(slug) : undefined}
        />
      ))}
    </span>
  );
}

export function ProjectPulls({ project: p }: { project: Projects[number] }) {
  const { refs, label } = pullLabel(p);
  const color = projectColor(p);
  if (!refs.length) return null;
  return (
    <SizedSection id="pulls" label="linked pull requests">
      <section data-project-pulls={p.slug} className="grid min-w-0 grid-cols-1 gap-1.5 rounded-xl border bg-card px-4 py-3 text-xs">
        <strong className="mb-1 flex items-center gap-2" style={{ color }}>
          <GitPullRequest size={14} />
          {label} linked
        </strong>
        {refs.map((pr) => (
          <div className="flex min-w-0 items-center gap-2" key={pr.repository + "#" + pr.number}>
            {pr.url ? (
              <UrlLink className="truncate hover:underline" href={pr.url}>
                {pr.repository} #{pr.number}
              </UrlLink>
            ) : (
              <span>#{pr.number}</span>
            )}
            <span className="ml-auto shrink-0 rounded-md px-1.5 py-0.5 capitalize" style={{ color, backgroundColor: tinted(color) }}>
              {pr.state}
            </span>
          </div>
        ))}
      </section>
    </SizedSection>
  );
}
