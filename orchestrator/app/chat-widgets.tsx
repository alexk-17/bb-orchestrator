import { projectColor, ProjectPill, tinted } from "./project-pill.tsx";
import { VisualButton } from "./ui/visual-button.tsx";
import { createContext, useContext, useState, type ReactNode } from "react";
import { useComposers, type ExperimentalMessageMetadataProps, type PluginMessageDirectiveProps } from "@get-bb/plugin-sdk/app";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  GitPullRequest,
  MessageCircle,
  X,
  Activity,
  ListChecks,
  FlaskConical,
  Clock3,
  ChartNoAxesColumn,
} from "lucide-react";
import { type Projects } from "../contract.ts";
import { Gates } from "./gates.tsx";
import { comparison, planRow, type Update } from "./visual-updates.ts";
import { leadChatView } from "./lead-chat.ts";
import { age } from "./lanes.ts";
import { LeadMeter } from "./lead-meter.tsx";
import { projectDisplayName, useIdentity } from "./identity.ts";
import { stripMarkdown } from "../core/owner.ts";

export type Workspace = {
  projects: Projects;
  now: number;
  rows: Update[];
  threadId: string;
  direct?: boolean;
  onProject?: (slug: string) => void;
  onChat?: (slug: string) => void;
  onScope: (slug: string) => void;
  tags?: Map<string, string[]>;
  onDecision?: (id: string) => void;
};
export const LiveContext = createContext<Workspace | null>(null);
export const actionClass =
  "inline-flex cursor-pointer items-center gap-1 rounded-md border bg-background/50 px-2 py-1 text-xs hover:bg-muted disabled:opacity-50";
export function Draft({ threadId, text, children, after }: { threadId: string; text: string; children: ReactNode; after?: () => void }) {
  const composers = useComposers().filter((c) => c.scope.kind === "thread" && c.scope.threadId === threadId);
  const [added, setAdded] = useState("");
  const target = composers.length === 1 ? composers[0] : null;
  const done = added === text && target?.text.includes(text);
  if (!target)
    return (
      <details>
        <summary className="cursor-pointer text-xs">Draft text</summary>
        <p className="select-text">{text}</p>
      </details>
    );
  return (
    <VisualButton
      type="button"
      className={actionClass}
      data-add-draft=""
      disabled={!!done || !text || target.isSubmitting}
      title="Append to this chat draft. Nothing is sent."
      onClick={() => {
        target.insert(text, { at: "end", block: true });
        setAdded(text);
        after?.();
        target.focus();
      }}
    >
      {done ? (
        <>
          <Check size={13} />
          In draft
        </>
      ) : (
        children
      )}
    </VisualButton>
  );
}

const icons = {
  review: ListChecks,
  decision: CircleAlert,
  blocked: CircleAlert,
  run: Activity,
  pr: GitPullRequest,
  request: Clock3,
  scope: FlaskConical,
  plan: ListChecks,
  result: ChartNoAxesColumn,
};
function followUp(row: Update) {
  const topic = row.slug ? "For " + row.slug + ", " : "";
  switch (row.kind) {
    case "run":
      return (
        topic +
        "summarize the latest verified checkpoint" +
        (row.ref ? " for run " + row.ref : "") +
        ", failures and next step. Do not start or restart work."
      );
    case "pr":
      return (
        topic +
        "verify review, DPR, CI, QA and merge status on the current head of PR #" +
        row.ref +
        ". Flag missing evidence. Do not merge or deploy."
      );
    case "request":
      return topic + "what is still outstanding on my request" + (row.at ? " from " + new Date(row.at).toISOString() : "") + "? Status only.";
    case "scope":
      return topic + "compare the smallest useful experiments, costs, sample sizes and acceptance criteria. Recommend one. Do not run anything.";
    case "blocked":
    case "decision":
      return topic + "explain the open dependency and recommend the safest next step with trade-offs. Do not approve anything or take action.";
    default:
      return topic + "summarize the latest verified result against its acceptance criteria. What would you do next? Status only.";
  }
}

export function LiveCard({ row, hide }: { row: Update; hide: () => void }) {
  const ctx = useContext(LiveContext)!;
  const p = ctx.projects.find((x) => x.slug === row.slug);
  const { projectNames } = useIdentity();
  const Icon = icons[row.kind];
  const name = p ? projectDisplayName(p, projectNames) : row.slug || "Chief of Staff";
  const { run, card } = row;
  const pick = card?.options.find((o) => o.recommended);
  const tint =
    row.priority < 2 || run?.runner?.phase === "cancelled"
      ? "var(--warning-text)"
      : row.kind === "run" || row.kind === "result"
        ? "var(--success)"
        : "var(--primary)";
  const [expanded, setExpanded] = useState(false);
  return (
    <section
      data-chat-update={row.label}
      data-live-card={row.kind}
      style={
        p
          ? {
              borderColor: tinted(projectColor(p), 32),
              backgroundImage: "linear-gradient(120deg, " + tinted(projectColor(p), 7) + ", transparent 75%)",
            }
          : undefined
      }
      className="grid min-w-0 grid-cols-1 gap-2 rounded-xl border bg-card px-3 py-2.5 text-xs text-card-foreground"
    >
      <div className="flex min-w-0 items-center gap-2">
        <strong className="inline-flex shrink-0 items-center gap-1.5" style={{ color: tint }}>
          <Icon size={14} />
          {row.label}
        </strong>
        {p ? <ProjectPill project={p} select={() => ctx.onProject?.(p.slug)} /> : <span className="min-w-0 truncate">{name}</span>}
        <span
          className="ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground"
          title={row.at ? new Date(row.at).toLocaleString() : undefined}
        >
          {row.at ? age(row.at, ctx.now) + " ago" : ""}
        </span>
        <VisualButton type="button" className="rounded p-1 hover:bg-muted" aria-label={"Hide " + row.label + " for " + name} onClick={hide}>
          <X size={13} />
        </VisualButton>
      </div>
      {run ? (
        <>
          <div className="flex flex-wrap items-baseline gap-2">
            <strong className="text-lg tabular-nums">{run.counts}</strong>
            <span className="truncate text-muted-foreground">
              {run.runner?.id || run.source} · {p?.lead?.status}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={name + " run"}
            aria-valuenow={run.done}
            aria-valuemax={run.total}
            aria-valuetext={run.counts}
            className="h-2 overflow-hidden rounded bg-muted"
          >
            <div style={{ width: (100 * run.done) / run.total + "%", background: tint }} className="h-full rounded motion-safe:transition-all" />
          </div>
        </>
      ) : (
        <VisualButton
          type="button"
          title={row.detail}
          aria-expanded={expanded}
          className={"text-left text-[13px] leading-5 [overflow-wrap:anywhere] " + (expanded ? "" : "line-clamp-2")}
          onClick={() => setExpanded(!expanded)}
        >
          {row.detail}
        </VisualButton>
      )}
      {p && row.pr && <Gates project={p} pr={row.pr} now={ctx.now} />}
      {p && row.kind === "plan" && <LeadMeter project={p} now={ctx.now} />}
      {pick && (
        <div className="rounded-md bg-muted/60 px-2 py-1.5 [overflow-wrap:anywhere]">
          <strong>Recommended · </strong>
          {stripMarkdown(pick.label)}
          {pick.detail && " — " + stripMarkdown(pick.detail)}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {(row.kind === "decision" || row.kind === "review") && row.ref && ctx.onDecision && (
          <VisualButton type="button" className={actionClass} onClick={() => ctx.onDecision?.(row.ref!)}>
            {row.kind === "review" ? "Open review" : row.label === "Action" ? "View action" : "Review decision"} <ArrowUpRight size={12} />
          </VisualButton>
        )}
        {p && row.kind === "scope" && (
          <VisualButton type="button" className={actionClass} onClick={() => ctx.onScope(p.slug)}>
            Compare plans
          </VisualButton>
        )}
        <Draft threadId={ctx.threadId} text={followUp(row)}>
          {row.kind === "scope"
            ? "Draft proposal request"
            : row.kind === "pr"
              ? "Draft gate check"
              : row.kind === "run" || row.kind === "result"
                ? "Draft results request"
                : "Draft follow-up"}
        </Draft>
        {p && p.heldAt == null && leadChatView(p.lead).kind === "thread" && !ctx.direct && ctx.onChat && (
          <VisualButton type="button" className={actionClass} onClick={() => ctx.onChat?.(p.slug)}>
            <MessageCircle size={12} />
            Ask lead
          </VisualButton>
        )}
        {p && (
          <VisualButton
            type="button"
            className="ml-auto flex items-center gap-1 text-muted-foreground hover:text-foreground"
            onClick={() => ctx.onProject?.(p.slug)}
          >
            Summary <ArrowUpRight size={12} />
          </VisualButton>
        )}
      </div>
    </section>
  );
}

export function LiveDirective({ attributes: a, message, source }: PluginMessageDirectiveProps) {
  const ctx = useContext(LiveContext);
  const [closed, setClosed] = useState(false);
  if (!ctx || ctx.threadId !== message.threadId) return <code>{source}</code>;
  const p = ctx.projects.find((p) => p.slug === a.project);
  if (!p || !["run", "decision", "pr", "plan", "result", "request", "blocked", "scope"].includes(a.kind)) return <code>{source}</code>;
  const row = a.kind === "plan" ? planRow(p) : ctx.rows.find((r) => r.kind === a.kind && r.slug === p.slug && (!a.ref || a.ref === r.ref));
  if (!row)
    return (
      <span className="text-xs text-muted-foreground">
        {p.slug} · No current {a.kind} update
      </span>
    );
  return closed ? (
    <VisualButton className={actionClass} type="button" onClick={() => setClosed(false)}>
      <ChevronDown size={13} />
      {p.slug} · {row.label}
    </VisualButton>
  ) : (
    <LiveCard key={row.key} row={row} hide={() => setClosed(true)} />
  );
}

export function ResultDirective({ attributes, source, message }: PluginMessageDirectiveProps) {
  const data = comparison(attributes);
  const [closed, setClosed] = useState(false);
  if (!data) return <code>{source}</code>;
  return (
    <section className="my-2 grid min-w-0 grid-cols-1 gap-2 rounded-lg border bg-card p-3 text-xs" data-comparison="">
      <VisualButton type="button" className="flex justify-between gap-2" aria-expanded={!closed} onClick={() => setClosed(!closed)}>
        <strong className="truncate">
          {data.project} · {data.metric}
        </strong>
        {closed ? "Show" : "Hide"}
      </VisualButton>
      {!closed && (
        <>
          {data.choices.map((choice, i) => (
            <div key={choice} className="grid min-w-0 grid-cols-[30%_1fr_auto] items-center gap-2">
              <span className="truncate" title={choice}>
                {choice}
              </span>
              <div className="h-2 rounded bg-muted">
                <div className="h-full rounded bg-primary" style={{ width: (data.numbers[i] / data.max) * 100 + "%" }} />
              </div>
              <span className="tabular-nums">
                {data.numbers[i]} {data.unit}
              </span>
            </div>
          ))}
          <div>
            <Draft
              threadId={message.threadId}
              text={
                "For " + data.project + ", explain the comparison, sample size and uncertainty for " + data.metric + ". Do not start more runs."
              }
            >
              Draft analysis request
            </Draft>
          </div>
        </>
      )}
    </section>
  );
}

export function AutoTag({ message }: ExperimentalMessageMetadataProps) {
  const ctx = useContext(LiveContext);
  const [active, setActive] = useState("");
  if (!ctx || message.role !== "assistant" || message.threadId !== ctx.threadId) return null;
  const tags = ctx.tags?.get(message.id);
  if (!tags?.length) return null;
  const p = ctx.projects.find((x) => x.slug === active);
  const row = p && (ctx.rows.find((x) => x.slug === p.slug) ?? planRow(p));
  return (
    <div data-context-tags="" className="my-1 grid min-w-0 gap-1">
      <div className="flex flex-wrap gap-1">
        {tags.map((slug) => {
          const project = ctx.projects.find((x) => x.slug === slug);
          return project ? (
            <ProjectPill key={slug} project={project} expanded={active === slug} select={() => setActive(active === slug ? "" : slug)} />
          ) : null;
        })}
      </div>
      {row ? (
        <LiveCard key={row.key} row={row} hide={() => setActive("")} />
      ) : p ? (
        <VisualButton className={actionClass} type="button" onClick={() => ctx.onProject?.(p.slug)}>
          Open project summary
        </VisualButton>
      ) : null}
    </div>
  );
}
