import { constrain } from "./panel-size.ts";
import { Divider, usePanelSize, SizedSection } from "./panel-resize.tsx";
import { projectColor } from "./project-pill.tsx";
import { PoolErrors, UsageShortcut } from "./provider-credit.tsx";
import type { OwnerItem } from "./owner-queue.ts";
import { VisualButton } from "./ui/visual-button.tsx";
import { Guide, RecordedRun, previewSession } from "./visual-session.tsx";
import { useMinute } from "./status-bar.tsx";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronRight, PanelRight, X, FlaskConical, ChevronDown, EyeOff } from "lucide-react";
import { rpcContract, type Projects } from "../contract.ts";
import { useDetailQuery } from "./detail-query.ts";
import { projectDisplayName, useIdentity } from "./identity.ts";
import { proposal, updates, planRow, projectMatcher, type Update } from "./visual-updates.ts";
import { ScopeEditor } from "./scope-proposal.tsx";
import { ActivityFeed } from "./activity-feed.tsx";
import { LiveContext, Draft, actionClass } from "./chat-widgets.tsx";
import { useDisplay, useRecentChat, fingerprint } from "./chat-state.ts";

export type ChatProjects = {
  projects?: Projects;
  items?: OwnerItem[];
  onProject?: (slug: string) => void;
  onChat?: (slug: string) => void;
  onDecision?: (id: string) => void;
};
export function Tickets({ slug }: { slug: string }) {
  const q = useDetailQuery({ contract: rpcContract, method: "pathways", input: { slug } });
  if (!q.data) return <p>{q.error ? "Tickets unavailable" : "Reading tickets…"}</p>;
  const map = q.data.map;
  if (!map || map.source !== "linear") return <p>No Linear project connected.</p>;
  const tickets = map.tickets.filter((t) => t.displayState !== "done");
  return tickets.length ? (
    <ul className="grid gap-2">
      {tickets.map((t) => (
        <li key={t.identifier} className="min-w-0 [overflow-wrap:anywhere]">
          <span className="text-muted-foreground">
            {t.identifier} · {t.state.name}
          </span>
          <div>{t.title}</div>
        </li>
      ))}
    </ul>
  ) : (
    <p>No open tickets.</p>
  );
}

function Compare({ slug, threadId }: { slug: string; threadId: string }) {
  const [options, setOptions] = useState(["Baseline", "Candidate"]);
  const p = proposal({ project: slug, options: options.join("|"), cases: "100" });
  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <Draft
        threadId={threadId}
        text={
          "Propose two or three concrete experiments for " +
          slug +
          " with a control, cost, sample size and acceptance criteria. Include an editable scope. Do not start any work."
        }
      >
        Draft a request for a proposal
      </Draft>
      <span className="text-muted-foreground">Or sketch a comparison here. These are editable placeholders.</span>
      {options.map((value, i) => (
        <label key={i} className="flex items-center gap-1.5">
          {String.fromCharCode(65 + i)}
          <input
            aria-label={"Option " + (i + 1)}
            className="min-w-0 flex-1 rounded-md border bg-background p-1.5"
            value={value}
            maxLength={48}
            onChange={(e) => setOptions(options.map((v, j) => (j === i ? e.target.value : v)))}
          />
          {options.length > 2 && (
            <VisualButton type="button" aria-label={"Remove option " + (i + 1)} onClick={() => setOptions(options.filter((_, j) => j !== i))}>
              <X size={13} />
            </VisualButton>
          )}
        </label>
      ))}
      {options.length < 4 && (
        <VisualButton type="button" className={actionClass} onClick={() => setOptions([...options, ""])}>
          + Add option
        </VisualButton>
      )}
      {p && options.every((v) => !v.includes("|")) ? (
        <ScopeEditor proposal={p} threadId={threadId} />
      ) : (
        <p>Use two to four different short labels.</p>
      )}
    </div>
  );
}

const sections = ["Attention", "My requests", "Runs", "PRs", "Scoping", "Results", "Reviews", "Plan"] as const;
const category = (r: Update) => ({ decision: 0, blocked: 0, request: 1, run: 2, pr: 3, scope: 4, result: 5, review: 6, plan: 7 })[r.kind];

export function ChatActivity({
  projects = [],
  items = [],
  onProject,
  onChat,
  onDecision,
  children,
  width,
  threadId,
  direct = false,
}: ChatProjects & { children: ReactNode; width: number; threadId: string; direct?: boolean }) {
  const { projectNames } = useIdentity();
  const root = useRef<HTMLDivElement>(null);
  const railList = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState("");
  const [focus, setFocus] = useState("");
  const [group, setGroup] = useState(-1);
  const [scope, setScope] = useState(false);
  const [tools, setTools] = useState(false);
  const [tickets, setTickets] = useState(false);
  const display = useDisplay(threadId);
  const { lines, pending } = useRecentChat(threadId, direct ? (projects[0]?.slug ?? "") : "", projects);
  const now = useMinute();
  const active = useMemo(() => projects.filter((p) => p.lead && p.archivedAt == null), [projects]);
  const tags = useMemo(() => {
    const map = new Map<string, string[]>();
    const tagsFor = projectMatcher(active.map((p) => ({ ...p, name: projectDisplayName(p, projectNames) })));
    for (const l of lines)
      if (l.role === "assistant") {
        const slugs = tagsFor(l.text);
        if (slugs.length) map.set(l.id, slugs);
      }
    return map;
  }, [lines, active, projectNames]);
  const rows = useMemo(() => {
    const relevant = items.filter((i) => !direct || i.project === active[0]?.slug);
    const cards = relevant.flatMap((i) => (i.kind === "card" ? [i.card] : []));
    const base = updates(active, now, cards);
    for (const i of relevant) {
      if (base.some((r) => r.kind === "decision" && r.ref === i.id)) continue;
      if (i.project && projects.some((p) => p.slug === i.project && p.archivedAt != null)) continue;
      if (i.kind === "card" && i.card.deferred) continue;
      const review = i.kind === "review";
      const card = i.kind === "card" ? i.card : undefined;
      base.push({
        slug: i.project ?? "",
        kind: review ? "review" : "decision",
        label: review ? "Review" : i.kind === "action" ? "Action" : "Needs you",
        detail: i.title,
        priority: review ? 5 : 0,
        at: i.at,
        key: JSON.stringify([i.id, card?.rev ?? i.at]),
        ref: i.id,
        card,
      });
    }
    const extra = pending.filter(
      (r) => !base.some((x) => x.kind === "request" && x.slug === r.slug && x.detail === r.detail && Math.abs(x.at - r.at) < 60000),
    );
    const combined = [...base, ...extra].sort((a, b) => a.priority - b.priority || b.at - a.at);
    const plan = direct && active[0] && planRow(active[0]);
    if (plan && !combined.length) combined.push(plan);
    return combined;
  }, [active, now, items, pending, direct, projects]);
  const visible = rows.filter((row) => !display.muted.includes(fingerprint(row.key)));
  const matches = visible.filter((r) => group === -1 || category(r) === group);
  const current = matches.find((r) => r.key === focus) ?? matches[0];
  const colors = new Map(active.map((p) => [p.slug, projectColor(p)]));
  const name = (slug: string) => (slug ? projectDisplayName(active.find((p) => p.slug === slug) ?? slug, projectNames) : "Chief of Staff");
  const project = active.find((p) => p.slug === selected) ?? active.find((p) => p.slug === current?.slug) ?? active[0];
  const wide = width >= 835;
  const railWidth = usePanelSize("activity");
  const maxRail = Math.max(266, Math.min(680, width - 480));
  // Keep the selected item visible without scrolling the conversation or the entire page.
  useLayoutEffect(() => {
    const list = railList.current;
    if (list) list.scrollTop = 0;
  }, [group]);
  useLayoutEffect(() => {
    const list = railList.current;
    const row = list?.querySelector<HTMLElement>('[data-inbox-row][aria-pressed="true"]');
    if (!list || !row || scope || tickets) return;
    const rect = row.getBoundingClientRect();
    const view = list.getBoundingClientRect();
    if (rect.top < view.top) list.scrollTop += rect.top - view.top;
    else if (rect.bottom > view.bottom) list.scrollTop += rect.bottom - view.bottom;
  }, [current?.key, open, group]);
  function selectUpdate(key: string) {
    setFocus(key);
    if (!scope && !tickets) setSelected("");
  }
  const showScope = (slug: string) => {
    setOpen(true);
    if (railList.current) railList.current.scrollTop = 0;
    setSelected(slug);
    setScope(true);
    setTickets(false);
  };
  function choose(index: number) {
    setTools(false);
    setGroup(index);
    setFocus("");
    setSelected("");
    setScope(false);
    setTickets(false);
    display.collapse(false);
    if (wide && index !== -1 && visible.filter((x) => category(x) === index).length > 1) setOpen(true);
  }
  const archive = previewSession()?.recording;
  const recording = archive && active.some((p) => p.slug === archive.project) ? archive : undefined;
  const replay = group === 2 && recording && !current;
  const showArchive = recording && (focus === "replay" || replay);
  return (
    <LiveContext.Provider value={{ projects: active, now, rows, threadId, direct, onProject, onChat, onDecision, onScope: showScope, tags }}>
      <div className="relative flex min-h-0 min-w-0 flex-1" ref={root} data-visual-chat={threadId} data-guide-role={direct ? "lead" : "cos"}>
        <div className="isolate flex min-h-0 min-w-0 flex-1 flex-col">
          {!!active.length && (
            <div className="shrink-0 border-b px-3 py-1.5 text-xs" data-chat-updates="">
              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
                <VisualButton
                  type="button"
                  data-toggle-activity=""
                  className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1.5 font-medium hover:bg-muted"
                  aria-expanded={open}
                  onClick={() => setOpen(!open)}
                >
                  <PanelRight size={14} />
                  Activity · {visible.length}
                </VisualButton>
                {sections.map((label, i) => {
                  const count = visible.filter((r) => category(r) === i).length;
                  if (!count && i !== group && i !== 1 && i !== 2) return null;
                  return (
                    <VisualButton
                      type="button"
                      key={label}
                      aria-pressed={group === i}
                      data-update-filter={i}
                      onClick={() => choose(i === group ? -1 : i)}
                      className={
                        "rounded-md px-2 py-1 hover:bg-muted aria-pressed:bg-muted " +
                        (i === 0 ? "text-(--warning-text)" : "text-muted-foreground")
                      }
                    >
                      {label} <span className="tabular-nums">{count}</span>
                    </VisualButton>
                  );
                })}
                <div className="ml-auto flex items-center gap-2 text-muted-foreground">
                  {display.muted.length > 0 && (
                    <VisualButton type="button" onClick={display.restore}>
                      Restore
                    </VisualButton>
                  )}
                  {width < 670 && <UsageShortcut inline />}
                  <Guide threadId={threadId} role={direct ? "lead" : "cos"} />
                  {(visible.length > 0 || group !== -1) && (
                    <VisualButton
                      type="button"
                      className="flex items-center gap-1"
                      onClick={() => display.collapse(!display.collapsed)}
                      aria-label={display.collapsed ? "Show updates" : "Hide updates"}
                    >
                      {display.collapsed ? (
                        <>
                          <ChevronDown size={13} />
                          Show
                        </>
                      ) : (
                        <>
                          <EyeOff size={13} />
                          Hide
                        </>
                      )}
                    </VisualButton>
                  )}
                </div>
              </div>
              {!display.collapsed &&
                !showArchive &&
                current &&
                (current.priority <= 3 || group !== -1 || (direct && current.kind !== "plan") || !!focus) && (
                  <ActivityFeed
                    key={threadId + ":" + group}
                    rows={matches}
                    current={current}
                    title={sections[group] ?? "All activity"}
                    compact={group === -1}
                    select={selectUpdate}
                    hide={display.hide}
                  />
                )}
              {!display.collapsed && showArchive && (
                <div className="mx-auto mt-1 max-w-[736px] pb-1">
                  <SizedSection id="replay" label="recorded run" limit="40vh">
                    <RecordedRun data={recording} close={() => choose(-1)} />
                  </SizedSection>
                </div>
              )}
              {group !== -1 && !matches.length && !display.collapsed && (
                <VisualButton type="button" className="p-1.5 text-muted-foreground" onClick={() => choose(-1)}>
                  {group === 2
                    ? "No live run reported"
                    : group === 1
                      ? "No pending reply found in this chat or tracked requests"
                      : "No updates here"}{" "}
                  · Show all
                </VisualButton>
              )}
            </div>
          )}
          <PoolErrors root={root} />
          {children}
        </div>
        {open && !!active.length && (
          <>
            {wide && <Divider size={railWidth} label="activity panel" x reverse min={260} max={maxRail} initial={334} />}
            <aside
              style={wide ? { width: constrain(railWidth.value ?? 334, 260, maxRail) } : undefined}
              aria-label="Project activity"
              data-chat-rail=""
              className={
                "flex min-h-0 flex-col overflow-hidden border-l bg-background text-xs " + (wide ? "w-[334px] shrink-0" : "absolute inset-0 z-20")
              }
            >
              <div className="flex shrink-0 items-center justify-between border-b px-3 py-2">
                <strong>
                  {sections[group] ?? "Activity"} · {matches.length}
                </strong>
                {group !== -1 && (
                  <VisualButton type="button" className="text-muted-foreground" onClick={() => choose(-1)}>
                    All updates
                  </VisualButton>
                )}
                <VisualButton type="button" className="rounded-md p-2 hover:bg-muted" aria-label="Close activity" onClick={() => setOpen(false)}>
                  <X size={15} />
                </VisualButton>
              </div>
              <div
                ref={railList}
                data-activity-list=""
                tabIndex={0}
                role="region"
                aria-label="Activity list"
                className="grid min-h-0 min-w-0 flex-1 grid-cols-1 content-start gap-2 overflow-y-auto overscroll-contain p-3"
                style={{ scrollbarWidth: "thin" }}
              >
                {project && group !== -1 && (tools || scope || tickets) && (
                  <VisualButton
                    type="button"
                    className="py-1 text-left text-muted-foreground"
                    aria-expanded={true}
                    onClick={() => {
                      setTools(false);
                      setScope(false);
                      setTickets(false);
                    }}
                  >
                    Hide project tools
                  </VisualButton>
                )}
                {project && (group === -1 || tools || scope || tickets) && (
                  <>
                    {!direct && (
                      <select
                        aria-label="Project"
                        className="w-full min-w-0 rounded-md border bg-background p-2"
                        value={project.slug}
                        onChange={(e) => setSelected(e.target.value)}
                      >
                        {active.map((p) => (
                          <option key={p.slug} value={p.slug}>
                            {name(p.slug)}
                          </option>
                        ))}
                      </select>
                    )}
                    <VisualButton type="button" className="flex items-center gap-1 py-1" onClick={() => onProject?.(project.slug)}>
                      Project summary <ChevronRight size={14} />
                    </VisualButton>
                    <VisualButton type="button" className={actionClass} aria-expanded={scope} onClick={() => setScope(!scope)}>
                      <FlaskConical size={13} />
                      Compare experiments {scope ? "−" : "+"}
                    </VisualButton>
                    {scope && (
                      <SizedSection id="compare" label="experiment editor" limit="52vh">
                        <Compare key={project.slug} slug={project.slug} threadId={threadId} />
                      </SizedSection>
                    )}
                    <VisualButton type="button" className={actionClass} aria-expanded={tickets} onClick={() => setTickets(!tickets)}>
                      Linear tickets {tickets ? "−" : "+"}
                    </VisualButton>
                    {tickets && (
                      <SizedSection id="tickets" label="tickets">
                        <Tickets key={project.slug} slug={project.slug} />
                      </SizedSection>
                    )}
                  </>
                )}
                {project && group !== -1 && !tools && !scope && !tickets && (
                  <VisualButton
                    type="button"
                    className="flex items-center gap-1 py-1 text-muted-foreground"
                    aria-expanded={false}
                    onClick={() => setTools(true)}
                  >
                    Project tools <ChevronDown size={13} />
                  </VisualButton>
                )}
                {group === -1 && <div className="mt-1 border-t pt-2 text-muted-foreground">All updates</div>}
                {recording && (group === 2 || group === -1) && (
                  <VisualButton
                    type="button"
                    className={actionClass}
                    onClick={() => {
                      setFocus("replay");
                      display.collapse(false);
                      if (!wide) setOpen(false);
                    }}
                  >
                    Recorded · {recording.name} · Replay
                  </VisualButton>
                )}
                {matches.map((r) => (
                  <VisualButton
                    type="button"
                    key={r.key}
                    data-inbox-row={r.kind}
                    aria-pressed={r.key === current?.key}
                    className="grid min-w-0 grid-cols-1 gap-1 rounded-lg border px-2.5 py-2 text-left hover:bg-muted/60 aria-pressed:bg-muted"
                    onClick={() => {
                      setFocus(r.key);
                      setSelected(r.slug);
                      display.collapse(false);
                      if (!wide) setOpen(false);
                    }}
                  >
                    <div className="flex min-w-0 gap-2">
                      <b className={r.priority < 2 ? "shrink-0 text-(--warning-text)" : "shrink-0"}>{r.label}</b>
                      <span className="truncate text-muted-foreground" style={{ color: colors.get(r.slug) }}>
                        {name(r.slug)}
                      </span>
                    </div>
                    <span className="line-clamp-2 [overflow-wrap:anywhere]">{r.detail}</span>
                  </VisualButton>
                ))}
                {!matches.length && <span className="text-muted-foreground">No current updates.</span>}
                {display.muted.length > 0 && (
                  <VisualButton type="button" className={actionClass} onClick={display.restore}>
                    Restore hidden updates
                  </VisualButton>
                )}
              </div>
            </aside>
          </>
        )}
      </div>
    </LiveContext.Provider>
  );
}
