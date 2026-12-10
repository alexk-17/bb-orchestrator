import { memo, useCallback, useMemo, useRef } from "react";
import { useBbNavigate } from "@get-bb/plugin-sdk/app";
import { useDetailQuery } from "./detail-query.ts";
import { CircleAlert, GitPullRequest, Hand, MessageSquare, PackageCheck, Terminal } from "lucide-react";
import { rpcContract, type Agents, type Board, type BoardAttachments, type BoardTask, type Deliverables, type NeedsYou, type Projects, type Roster } from "../contract.ts";
import { deriveWorkstreams, type Workstream } from "../core/workstreams.ts";
import { touches } from "../change-notice.ts";
import { stripMarkdown } from "../core/owner.ts";
import { planOf, planWords } from "../core/status.ts";
import { useChangeNotice } from "./change-listener.ts";
import { FoldedStaleWaits, StaleWaitRule } from "./cc-lines.tsx";
import { blockersOf, waitLine, waitWhoName } from "./command-center.ts";
import { isPartial } from "./deliverable-data.ts";
import { FoldSection } from "./fold-section.tsx";
import { prRows, type ScopeChild } from "./kit.ts";
import { age, buildLanes, type Lane } from "./lanes.ts";
import { openInBb } from "./open-proof.ts";
import type { OwnerItem } from "./owner-queue.ts";
import { KIND_TONES, css } from "./palette.ts";
import { shownRevLabel, shownRevision } from "./past.ts";
import { isLeadLive, itemRecommendation } from "./projects-model.ts";
import { compareUrgency } from "./needs-you-groups.ts";
import { useArming } from "./needs-you.tsx";
import { RailAskRow } from "./projects-rail.tsx";
import { panel } from "./refs.ts";
import { gate } from "./store.ts";
import { styleHref } from "./style-href.ts";
import { ThreadFlow, buildThreadFlow } from "./thread-flow.tsx";
import { WorkstreamGroupedList } from "./workstream-lines.tsx";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";

const ITEM_KIND_LABEL: Record<OwnerItem["kind"], string> = { card: "Ask", review: "Proof", action: "Action", interaction: "Prompt" };
const DELIV_STATE_LABEL: Record<string, { word: string; tone: "asked" | "ok" | "warn" | "quiet" }> = {
  review: { word: "In review", tone: "asked" },
  approved: { word: "Approved", tone: "ok" },
  changes: { word: "Changes asked", tone: "warn" },
  withdrawn: { word: "Withdrawn", tone: "quiet" },
};

export const projectExpandCss = `
[data-project-expand] {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding-top: 10px;
  border-top: 1px solid var(--border);
  --pe-done: ${css(KIND_TONES.done)};
  --pe-asked: ${css(KIND_TONES.asked)};
  --pe-merge: ${css(KIND_TONES.merge)};
  --pe-alarm: ${css(KIND_TONES.alarm)};
}
[data-project-expand] .pe-sec {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}
[data-project-expand] .pe-sec + .pe-sec {
  padding-top: 10px;
  border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent);
}
[data-project-expand] .pe-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 8px;
  font-size: 11.5px;
  line-height: 16px;
  font-weight: 600;
  color: var(--muted-foreground);
}
[data-project-expand] .pe-fold-btn {
  font-size: 11.5px;
  line-height: 16px;
  font-weight: 600;
  color: var(--muted-foreground);
}
[data-project-expand] .pe-fold-btn:hover {
  color: var(--foreground);
}
[data-project-expand] .pe-sub {
  font-weight: 400;
  color: var(--muted-foreground);
  opacity: 0.85;
  font-variant-numeric: tabular-nums;
  min-width: 0;
  overflow-wrap: anywhere;
}
[data-project-expand] .pe-row {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 34px;
  height: auto;
  padding: 5px 8px;
  border-radius: 6px;
  text-align: start;
  font-weight: 400;
  white-space: normal;
}
[data-project-expand] .pe-callout {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 34px;
  height: auto;
  padding: 6px 10px;
  border-radius: 7px;
  font-size: 12.5px;
  font-weight: 400;
  text-align: start;
  white-space: normal;
}
[data-project-expand] .pe-callout[data-tone="warn"] {
  background: color-mix(in oklch, var(--warning-text) 11%, transparent);
  border: 1px solid color-mix(in oklch, var(--warning-text) 28%, transparent);
  color: var(--warning-text);
}
[data-project-expand] .pe-callout[data-tone="bad"] {
  background: color-mix(in oklch, var(--orch-danger) 12%, transparent);
  border: 1px solid color-mix(in oklch, var(--orch-danger) 30%, transparent);
  color: var(--pe-alarm);
}
[data-project-expand] .pe-pill {
  height: auto;
  max-width: 100%;
  flex: 0 1 auto;
  white-space: normal;
  overflow-wrap: anywhere;
  border-color: var(--border);
  color: var(--muted-foreground);
}
[data-project-expand] .pe-pill[data-tone="ok"] {
  border-color: color-mix(in srgb, var(--pe-done) 32%, transparent);
  background: color-mix(in srgb, var(--pe-done) 11%, transparent);
  color: var(--pe-done);
}
[data-project-expand] .pe-pill[data-tone="warn"] {
  border-color: color-mix(in oklch, var(--warning-text) 32%, transparent);
  background: color-mix(in oklch, var(--warning-text) 12%, transparent);
  color: var(--warning-text);
}
[data-project-expand] .pe-pill[data-tone="bad"] {
  border-color: color-mix(in oklch, var(--orch-danger) 34%, transparent);
  background: color-mix(in oklch, var(--orch-danger) 12%, transparent);
  color: var(--pe-alarm);
}
[data-project-expand] .pe-pill[data-tone="asked"] {
  border-color: color-mix(in srgb, var(--pe-asked) 32%, transparent);
  background: color-mix(in srgb, var(--pe-asked) 12%, transparent);
  color: var(--pe-asked);
}
[data-project-expand] .pe-pill[data-tone="merge"] {
  border-color: color-mix(in srgb, var(--pe-merge) 35%, transparent);
  background: color-mix(in srgb, var(--pe-merge) 12%, transparent);
  color: var(--pe-merge);
}
[data-project-expand] .pe-asks {
  border-top: 1px solid var(--border);
  min-width: 0;
}
[data-project-expand] .pe-asks > [data-expand-need]:last-child .p-rail-ask {
  border-bottom: 0;
}
@media (pointer: coarse) {
  [data-project-expand] .pe-row,
  [data-project-expand] .pe-callout,
  [data-project-expand] .pe-fold-btn,
  [data-project-expand] [data-expand-talk] {
    min-height: 44px;
  }
}
`;

export interface ProjectExpandProps {
  project: Projects[number];
  items: readonly OwnerItem[];
  lanes?: readonly Lane[];
  roster?: Agents | Roster;
  needs?: NeedsYou;
  deliverables?: Deliverables;
  boardData?: Board;
  boardTasks?: readonly BoardTask[];
  unfiled?: BoardAttachments | null;
  workstreams?: readonly Workstream[];
  scopes?: readonly ScopeChild[];
  onScope?: (key: string) => void;
  liveWorkstreamIds?: ReadonlySet<string>;
  phone?: boolean;
  now: number;
  cos: string;
  inlineAsks?: boolean;
  needsFirst?: boolean;
  onTalk?: (slug: string) => void;
  onInspectItem?: (itemId: string) => void;
  after?: () => void;
}

const chipTone = (tone: string): "ok" | "warn" | "bad" | "merge" | "quiet" =>
  tone === "good" ? "ok" : tone === "blocked" ? "bad" : tone === "warn" ? "warn" : tone === "info" ? "merge" : "quiet";

// Own arming root isolated to the asks list so arming ticks and sibling folds never re-render ProjectExpandBody.
const InlineAsks = memo(function InlineAsks({
  items,
  now,
  busy,
  after,
  onInspect,
}: {
  items: readonly OwnerItem[];
  now: number;
  busy: boolean;
  after: () => void;
  onInspect: (id: string) => void;
}) {
  const asksRef = useRef<HTMLDivElement>(null);
  const arming = useArming(asksRef);
  return (
    <div ref={asksRef} className="pe-asks" data-arm-root="">
      {items.map((item) => (
        <div key={item.id} data-expand-need={item.id}>
          <RailAskRow item={item} arming={arming} now={now} busy={busy} after={after} onInspect={onInspect} showProject={false} />
        </div>
      ))}
    </div>
  );
});

/** Compact, opinionated inline expanded card body: Now -> Needs -> Thread Flow -> Waits -> PRs -> Deliverable -> Talk. */
export const ProjectExpandBody = memo(function ProjectExpandBody({
  project,
  items,
  lanes,
  roster,
  needs,
  deliverables,
  boardData,
  boardTasks,
  unfiled,
  workstreams: givenWorkstreams,
  scopes,
  onScope,
  liveWorkstreamIds,
  phone = false,
  now,
  cos,
  inlineAsks = false,
  needsFirst = false,
  onTalk,
  onInspectItem,
  after,
}: ProjectExpandProps) {
  const nav = useBbNavigate();

  // Lazy-read projectHistory only while this single card is expanded (no polling; refetches only on matching notice)
  const histQuery = useDetailQuery({ contract: rpcContract, method: "projectHistory", input: { slug: project.slug } });
  const histRefetch = useRef(histQuery.refetch);
  histRefetch.current = histQuery.refetch;
  useChangeNotice(
    useCallback((n: unknown) => void (touches(n, "projectHistory") && histRefetch.current()), []),
  );

  const projectLanes = useMemo<readonly Lane[]>(() => {
    if (lanes) return lanes;
    if (!roster?.length) return [];
    const first = roster[0]!;
    if ("engineStatus" in first) {
      return buildLanes(roster as Agents, needs).get(project.slug) ?? [];
    }
    return roster
      .filter((a) => a.project === project.slug)
      .map((a) => ({
        agent: {
          ...a,
          engineStatus: a.status,
          held: false,
          idleAt: null,
          title: null,
          lastReport: null,
          provider: null,
          xp: 0,
          xpThis: 0,
          xpNext: 100,
          model: null,
          usedTokens: null,
          contextWindow: null,
          branch: null,
          pr: null,
          flags: [],
        },
        state: a.status === "active" ? "working" : a.status === "error" ? "blocked" : a.status === "archived" || a.status === "stopped" ? "released" : "idle",
        since: null,
        activity: null,
        model: null,
        wait: null,
      }));
  }, [lanes, roster, needs, project.slug]);

  const workstreams = useMemo(
    () =>
      givenWorkstreams ??
      deriveWorkstreams({
        project,
        lanes: projectLanes,
        boardTasks,
        unfiled,
        items,
        scopeOpenedAt: scopes
          ? new Map(
              scopes
                .filter((s) => s.entry.task?.openedAt != null)
                .map((s) => [s.entry.task!.id, s.entry.task!.openedAt!] as const),
            )
          : undefined,
        now,
      }),
    [givenWorkstreams, project, projectLanes, boardTasks, unfiled, items, scopes, now],
  );

  const flow = useMemo(
    () =>
      buildThreadFlow({
        project,
        lanes: projectLanes,
        history: histQuery.data,
        deliverables,
        watchers: boardData?.watchers,
        boardTasks,
        workstreams,
        now,
        cos,
      }),
    [project, projectLanes, histQuery.data, deliverables, boardData?.watchers, boardTasks, workstreams, now, cos],
  );

  // 1. Now: one line on what the lead is doing now, with its step
  const st = project.status;
  const plan = st ? (project.plan ?? planOf(st, () => null)) : null;
  const stepHeadline = plan?.current
    ? stripMarkdown(plan.current.title)
    : plan && plan.total > 0 && plan.done >= plan.total
      ? planWords(plan)
      : st?.goal
        ? stripMarkdown(st.goal)
        : project.summary?.last?.text
          ? stripMarkdown(project.summary.last.text)
          : "No status from the lead yet.";
  const nowDetail = st?.update?.at
    ? stripMarkdown(st.update.at)
    : st?.update?.workingOn?.[0]
      ? stripMarkdown(st.update.workingOn[0])
      : null;
  const nowMeta = [plan && plan.total > 0 ? `${plan.done}/${plan.total}` : null, st ? `${age(st.updatedAt, now)} ago` : null].filter(Boolean).join(" · ");

  // 2. Needs you
  const blockers = blockersOf(project);
  const openOwnerItem = (item: OwnerItem) => {
    if (onInspectItem) return onInspectItem(item.id);
    if (item.kind === "review") openInBb(nav, panel("deliverables", `[data-deliverable="${item.id}"], [data-tree-key="d:${item.id}"]`, item.id));
    else if (item.kind === "interaction") nav.toThread(item.prompt.threadId);
  };

  // 4. Waits (live + folded stale under 24h / 7d rule)
  const waits = project.summary?.waits ?? [];
  const staleWaits = project.summary?.staleWaits ?? [];

  // 5. Open PRs + handed off + latest merged
  const { rows: openPrs } = useMemo(() => prRows(project, [...projectLanes]), [project, projectLanes]);
  const handed = project.handedOff ?? [];
  const latestMerged = useMemo(
    () =>
      (project.prs ?? [])
        .filter((x) => x.state === "merged")
        .reduce<NonNullable<Projects[number]["prs"]>[number] | null>((best, pr) => (!best || pr.number > best.number ? pr : best), null),
    [project.prs],
  );

  const projectDeliverables = useMemo(
    () =>
      (deliverables ?? [])
        .filter((d) => d.project === project.slug && d.state !== "withdrawn")
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [deliverables, project.slug],
  );

  const canTalk = isLeadLive(project.lead);
  const busy = gate.lock !== null;
  const rankedItems = useMemo(() => [...items].sort((a, b) => compareUrgency(a, b, now)), [items, now]);
  const inspectById = (id: string) => {
    if (onInspectItem) return onInspectItem(id);
    const found = rankedItems.find((x) => x.id === id);
    if (found) openOwnerItem(found);
  };

  const needsCount = rankedItems.length + blockers.length;
  const waitsCount = waits.length + staleWaits.length;
  const waitsSubtitle = [waits.length > 0 ? `${waits.length} live` : null, staleWaits.length > 0 ? `${staleWaits.length} folded` : null]
    .filter(Boolean)
    .join(" · ");
  const prCount = openPrs.length + handed.length;
  const prSubtitle = openPrs.length
    ? `${openPrs.length} open${handed.length ? ` · ${handed.length} handed off` : ""}`
    : handed.length
      ? `${handed.length} handed off`
      : "none open";
  const flowCount = Math.max(flow.threads.length, flow.lead?.outputs.length ?? 0, flow.resolvedCount);

  const needsSection =
    needsCount > 0 ? (
      <FoldSection
        projectSlug={project.slug}
        sectionId="needs"
        title="Needs you"
        count={needsCount}
        forceOpen={needsFirst}
        data-expand-section="needs"
      >
        {() =>
          inlineAsks ? (
            <div className="flex min-w-0 flex-col gap-1.5">
              {rankedItems.length > 0 ? (
                <InlineAsks items={rankedItems} now={now} busy={busy} after={after ?? (() => {})} onInspect={inspectById} />
              ) : null}
              {blockers.map((b, i) => (
                <div key={`blk-${i}`} className="pe-callout" data-expand-blocker={i} data-tone="bad">
                  <CircleAlert className="size-3.5 shrink-0" aria-hidden />
                  <Badge variant="outline" className="pe-pill" data-tone="bad">
                    Blocked
                  </Badge>
                  <span className="min-w-0 flex-1 font-medium text-foreground [overflow-wrap:anywhere]">{stripMarkdown(b)}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex min-w-0 flex-col gap-1.5">
              {rankedItems.map((item) => {
                const title = stripMarkdown(item.kind === "card" ? item.card.title : item.title);
                const rec = stripMarkdown(itemRecommendation(item, now));
                const isCmd = item.kind === "action" && (item.action.action?.kind === "command" || item.action.action?.kind === "interactive");
                return (
                  <Button
                    key={item.id}
                    type="button"
                    variant="ghost"
                    className="pe-callout"
                    data-expand-need={item.id}
                    data-tone="warn"
                    onClick={() => openOwnerItem(item)}
                  >
                    {isCmd ? <Terminal className="size-3.5 shrink-0" aria-hidden /> : item.kind === "review" ? <PackageCheck className="size-3.5 shrink-0" aria-hidden /> : <Hand className="size-3.5 shrink-0" aria-hidden />}
                    <Badge variant="outline" className="pe-pill" data-tone="warn">
                      {ITEM_KIND_LABEL[item.kind]}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">{title}</span>
                    {rec ? <span className="hidden min-w-0 max-w-52 shrink truncate text-xs text-muted-foreground md:inline">{rec}</span> : null}
                    <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground tabular-nums">{age(item.at, now)}</span>
                  </Button>
                );
              })}
              {blockers.map((b, i) => (
                <div key={`blk-${i}`} className="pe-callout" data-expand-blocker={i} data-tone="bad">
                  <CircleAlert className="size-3.5 shrink-0" aria-hidden />
                  <Badge variant="outline" className="pe-pill" data-tone="bad">
                    Blocked
                  </Badge>
                  <span className="min-w-0 flex-1 font-medium text-foreground [overflow-wrap:anywhere]">{stripMarkdown(b)}</span>
                </div>
              ))}
            </div>
          )
        }
      </FoldSection>
    ) : null;

  return (
    <div data-project-expand={project.slug} data-arm-root={inlineAsks ? "" : undefined}>
      <style href={styleHref("orch-project-expand", projectExpandCss)} precedence="default">
        {projectExpandCss}
      </style>

      {needsFirst ? needsSection : null}

      <section className="pe-sec" data-expand-section="now" aria-label="Now">
        <div className="pe-head">
          <span>Now</span>
          {nowMeta ? <span className="pe-sub">{nowMeta}</span> : null}
        </div>
        <p className="m-0 min-w-0 text-xs font-medium text-foreground [overflow-wrap:anywhere]">{stepHeadline}</p>
        {nowDetail && nowDetail !== stepHeadline ? (
          <p className="m-0 min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{nowDetail}</p>
        ) : null}
      </section>

      <WorkstreamGroupedList slug={project.slug} workstreams={workstreams} liveIds={liveWorkstreamIds} phone={phone} onInspectItem={onInspectItem} onScope={onScope} scopes={scopes} />

      {needsFirst ? null : needsSection}

      <FoldSection
        projectSlug={project.slug}
        sectionId="thread-flow"
        title="Thread flow"
        count={flowCount}
        subtitle={`${flow.threads.length} live${flow.resolvedCount > 0 ? ` · ${flow.resolvedCount} resolved` : ""}`}
        data-expand-section="flow"
      >
        {() => <ThreadFlow model={flow} phone={phone} />}
      </FoldSection>

      {waitsCount > 0 ? (
        <FoldSection
          projectSlug={project.slug}
          sectionId="waits"
          title="Waiting on"
          count={waitsCount}
          subtitle={waitsSubtitle}
          data-expand-section="waits"
        >
          {() => (
            <>
              {waits.length > 0 ? (
                <div className="flex min-w-0 flex-col gap-1">
                  {waits.map((w, i) => {
                    const l = waitLine(w, now, cos);
                    return (
                      <div
                        key={`${w.kind}|${w.ref ?? i}`}
                        className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs"
                        data-wait-line={w.kind}
                        data-wait-source={w.source}
                      >
                        <span className="min-w-0 flex-1 text-foreground [overflow-wrap:anywhere]">
                          <span className="text-muted-foreground">Waiting on </span>
                          {l.text}
                          {l.note ? <strong className="font-semibold"> ({l.note})</strong> : null}
                        </span>
                        <span className="shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">{l.tail}</span>
                      </div>
                    );
                  })}
                </div>
              ) : null}
              {staleWaits.length > 0 ? <FoldedStaleWaits staleWaits={staleWaits} now={now} cos={cos} projectSlug={project.slug} /> : null}
              <StaleWaitRule />
            </>
          )}
        </FoldSection>
      ) : null}

      <FoldSection
        projectSlug={project.slug}
        sectionId="prs"
        title="Open PRs"
        count={prCount}
        subtitle={prSubtitle}
        data-expand-section="prs"
      >
        {() => (
          <>
            {openPrs.length > 0 ? (
              <div className="flex min-w-0 flex-col gap-1">
                {openPrs.map((r) => {
                  const label = stripMarkdown(r.title ?? (r.waits[0] ? waitLine(r.waits[0], now, cos).text : "") ?? "");
                  return (
                    <Button
                      key={r.pr.url}
                      type="button"
                      variant="ghost"
                      className="pe-row"
                      data-expand-pr={r.pr.number}
                      onClick={() => openInBb(nav, { url: r.pr.url })}
                    >
                      <GitPullRequest className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      <span className="orch-mono shrink-0 text-xs font-semibold">#{r.pr.number}</span>
                      {label ? <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{label}</span> : <span className="flex-1" />}
                      {r.chips.length > 0 ? (
                        <span className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1">
                          {r.chips.map((c) => (
                            <Badge key={c.word} variant="outline" className="pe-pill" data-tone={chipTone(c.tone)}>
                              {c.word}
                            </Badge>
                          ))}
                        </span>
                      ) : null}
                    </Button>
                  );
                })}
              </div>
            ) : (
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>No open PRs.</span>
                {latestMerged ? (
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    className="min-h-6 h-auto max-w-full px-0 py-0.5 text-muted-foreground whitespace-normal [overflow-wrap:anywhere]"
                    data-expand-pr={latestMerged.number}
                    onClick={() => openInBb(nav, { url: latestMerged.url })}
                  >
                    Latest merged: #{latestMerged.number}
                  </Button>
                ) : null}
              </div>
            )}
            {handed.length > 0 ? (
              <div className="flex min-w-0 flex-col gap-1 pt-1">
                {handed.map((h) => (
                  <Button
                    key={`${h.pr}|${h.at}`}
                    type="button"
                    variant="ghost"
                    className="pe-row"
                    data-expand-handed={h.pr}
                    onClick={() => openInBb(nav, { url: h.pr })}
                  >
                    <GitPullRequest className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      #{h.pr.match(/\/pull\/(\d+)/)?.[1] ?? "PR"} · handed off to {waitWhoName(h.owner, cos)}
                    </span>
                    <span className="shrink-0 whitespace-nowrap text-xs text-muted-foreground tabular-nums">{age(h.at, now)}</span>
                  </Button>
                ))}
              </div>
            ) : null}
          </>
        )}
      </FoldSection>

      {projectDeliverables.length > 0 ? (
        <FoldSection
          projectSlug={project.slug}
          sectionId="deliverable"
          title="Deliverables"
          count={projectDeliverables.length}
          data-expand-section="deliverable"
        >
          {() => (
            <div className="flex min-w-0 flex-col gap-1">
              {projectDeliverables.map((d) => {
                const delivState = DELIV_STATE_LABEL[d.state] ?? { word: d.state, tone: "quiet" as const };
                const delivRev = shownRevision(d);
                const delivRevLabel = shownRevLabel(d);
                const delivProofs = !isPartial(d) ? (delivRev?.proof.length ?? 0) : 0;
                const delivMeta = [delivRevLabel, delivProofs ? `${delivProofs} ${delivProofs === 1 ? "proof" : "proofs"}` : null, `${age(d.updatedAt, now)} ago`].filter(Boolean).join(" · ");
                return (
                  <Button
                    key={d.id}
                    type="button"
                    variant="ghost"
                    className="pe-row items-start"
                    data-expand-deliverable={d.id}
                    onClick={() =>
                      openInBb(
                        nav,
                        panel("deliverables", `[data-deliverable="${d.id}"], [data-tree-key="d:${d.id}"]`, d.id),
                      )
                    }
                  >
                    <PackageCheck className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="min-w-0 max-w-full truncate text-xs font-medium text-foreground">{stripMarkdown(d.title)}</span>
                        <Badge variant="outline" className="pe-pill" data-tone={delivState.tone}>
                          {delivState.word}
                        </Badge>
                      </span>
                      {d.summary ? (
                        <span className="line-clamp-2 min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{stripMarkdown(d.summary)}</span>
                      ) : null}
                      {delivMeta ? <span className="min-w-0 text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere]">{delivMeta}</span> : null}
                    </span>
                  </Button>
                );
              })}
            </div>
          )}
        </FoldSection>
      ) : null}

      {/* 7. Talk to lead */}
      {canTalk && onTalk ? (
        <section className="pe-sec" data-expand-section="talk" aria-label="Talk to lead">
          <div className="flex min-w-0 items-center justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-7 h-auto max-w-full py-1 whitespace-normal"
              data-expand-talk={project.slug}
              onClick={() => onTalk(project.slug)}
            >
              <MessageSquare className="size-3.5 shrink-0" aria-hidden />
              Talk to lead
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
});
