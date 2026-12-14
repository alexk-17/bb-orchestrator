import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useDetailQuery } from "./detail-query.ts";
import { ChevronRight, Search, X } from "lucide-react";
import { rpcContract, type Agents, type Board, type DeliverableRows, type Deliverables, type NeedsYou, type Projects, type Scope } from "../contract.ts";
import { touches } from "../change-notice.ts";
import { sectionColor } from "./accent.ts";
import { useChangeNotice } from "./change-listener.ts";
import { expand } from "./deliverable-data.ts";
import { useDeliverableIndex } from "./deliverable-prefetch.tsx";
import { DesktopProjects, ProjectAvatar, desktopCss } from "./desktop-projects.tsx";
import { ChatBody, Composer, directCss, markSeen } from "./direct-line.tsx";
import { ComposerDock } from "./composer-dock.tsx";
import { sidebarFace } from "./faces.ts";
import { onDeliverablesTab } from "./kit.ts";
import { buildLanes } from "./lanes.ts";
import { MoveSkeleton } from "./move-projects.tsx";
import { scopeCardItems, scopeReviews, type OwnerAsk, type ProjectReview } from "./owner-queue.ts";
import { usePaneFits } from "./panes.tsx";
import { START, deliverablesTab, offBoards, shownDeliverable, type View } from "./past.ts";
import { FilesAndWithdrawn, OFF_PAGE, PastControls, PastRows, STATE_WORD, type FoldersState } from "./past-view.tsx";
import { PhoneStep } from "./phone-steps.tsx";
import { ProjectPins, pinsCss } from "./pins.tsx";
import { PathwaysPart } from "./pathways.tsx";
import { ProjectExpandBody } from "./project-expand.tsx";
import { ProjectMoreMenu } from "./project-menu.tsx";
import { isProjectRunning, projectBuilderLine, projectFlagPill, projectMotionDot, projectStepsFreshness } from "./projects-model.ts";
import { foldDrawerMotionCss, isProjectLive, settleMotionCss, useDetailPresence, useSettleState, useSkeletonDelay } from "./motion.ts";
import { DeliverableCardSkeleton, TwoPaneDeliveredListSkeleton } from "./skeletons.tsx";
import { workstreamCss } from "./workstream-lines.tsx";
import { ExtraSheetPanel, SheetBackButton, railCss } from "./projects-rail.tsx";
import { RefsContext, type SharedRefs } from "./ref-text.tsx";
import { HairlineLoader, StatusBadge } from "./status-badge.tsx";
import { useMinute } from "./status-bar.tsx";
import { gate, gone, useGate } from "./store.ts";
import { ixKey } from "./question-card.tsx";
import { styleHref } from "./style-href.ts";
import { listPaneWidth, nextAskAfter, nextDeliverableAfter, orderedProjectItems, resolveProjectsSelection, selectHow } from "./two-pane-model.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Btn, EmptyState, Kind, ReadState, ago, when } from "./ui.tsx";
import { projectDisplayName, useIdentity } from "./identity.ts";

const twoPaneCss = foldDrawerMotionCss + settleMotionCss + /* css */ `
[data-orch] .orch-pane__scroll[data-two-flush] > div { padding: 0; }
[data-orch] .orch-two-pane[data-fits-pane] { flex-direction: row; }
[data-orch] .orch-two-pane { --orch-pane-pad: 0px; }
[data-orch] .orch-two-list { width: var(--orch-list-w, 320px); }
[data-orch] .orch-two-pane .orch-pane__scroll { scrollbar-gutter: auto; }
[data-orch] .p-two-detail { padding: 14px 16px 24px; display: flex; flex-direction: column; gap: 10px; min-width: 0; }
[data-orch] .p-two-detail-head { display: flex; align-items: center; gap: 10px; min-width: 0; }
[data-orch] .p-two-detail-head [data-more] { min-height: 44px; min-width: 44px; }
[data-orch] .p-two-talk[data-desktop-projects],
[data-orch] [data-project-detail][data-desktop-projects][data-in-two-pane] { display: flex; flex-direction: column; flex: 1 1 0; min-height: 0; height: 100%; min-width: 0; overflow: hidden; }
[data-orch] .p-two-talk .p-sheet-body { flex: 1 1 0; min-height: 0; overflow: hidden; display: flex; flex-direction: column; }
[data-orch] .p-two-talk .p-sheet-body .k-chat__log { flex: 1 1 0; min-height: 0; max-height: none; overflow-y: auto; }
[data-orch] .p-two-talk .p-sheet-body .k-leadthread { flex: 1 1 0; min-height: 0; height: 100%; }
[data-orch] .p-two-extra { display: flex; flex-direction: column; min-width: 0; min-height: 100%; }
`;

const LIST_ROW = "h-auto min-h-11 w-full justify-start gap-2 rounded-none px-4 py-2.5 text-start font-normal whitespace-normal";
const SECTION_LABEL = "m-0 flex items-center gap-1.5 px-4 pt-3.5 pb-1.5 text-xs font-semibold text-muted-foreground";

export function TwoPaneShell({
  view,
  width,
  list,
  detail,
  detailKey = null,
  fitDetail = false,
}: {
  view: string;
  width: number;
  list: ReactNode;
  detail: ReactNode;
  detailKey?: string | null;
  fitDetail?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const detailPaneRef = useRef<HTMLDivElement>(null);
  const stage = useDetailPresence(detailKey, { node: detail, fitDetail }, detailPaneRef);
  usePaneFits(true);
  useLayoutEffect(() => {
    const scroller = root.current?.closest(".orch-pane__scroll");
    if (!scroller) return;
    scroller.setAttribute("data-two-flush", "");
    return () => scroller.removeAttribute("data-two-flush");
  }, []);
  const listW = listPaneWidth(width);
  return (
    <div
      ref={root}
      data-two-pane={view}
      data-fits-pane=""
      className="orch-two-pane flex min-h-0 min-w-0 flex-1 overflow-hidden"
      style={{ "--orch-pane-pad": "0px", "--orch-list-w": `${listW}px` } as CSSProperties}
    >
      <style href={styleHref("orch-two-pane", twoPaneCss)} precedence="default">
        {twoPaneCss}
      </style>
      <div data-list-pane="" className="orch-two-list flex min-h-0 shrink-0 flex-col border-r">
        <div className="orch-pane__scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto">{list}</div>
      </div>
      <div ref={detailPaneRef} data-detail-pane="" className="orch-two-detail flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          data-detail-current=""
          data-detail-state={stage.currentPhase}
          className={fitDetail ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "orch-pane__scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto"}
        >
          {detail}
        </div>
        {stage.exiting ? (
          <div key={stage.exiting.key} data-detail-exit="" data-detail-state="closing" inert aria-hidden="true">
            <div className={stage.exiting.value.fitDetail ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "orch-pane__scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto"}>
              {stage.exiting.value.node}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

type ProjectsQuery = { data: Projects | undefined; error: { message: string } | null; refetch: () => Promise<void> };
type ScopeQuery = { data: Scope | undefined; error: { message: string } | null; refetch: () => Promise<void> };

export function TwoPaneProjects({
  width,
  target,
  detail,
  picked = null,
  needsProject = null,
  threads,
  queue,
  reviews,
  q,
  refetchAll,
  lanesFrom,
  needs,
  openCard,
  refs,
  scope,
  deliverables,
  boardData,
  onPick,
  onNeedsProject,
  onSelectAsk,
  onSelectProject,
  onClearSelection,
}: {
  width: number;
  target?: string;
  detail: string | null;
  picked?: string | null;
  needsProject?: string | null;
  threads?: ReadonlyMap<string, string>;
  queue: OwnerAsk[];
  reviews: ProjectReview[];
  q: ProjectsQuery;
  refetchAll: () => void;
  lanesFrom: Agents | undefined;
  needs: NeedsYou | undefined;
  openCard?: (selector: string) => void;
  refs: SharedRefs | null;
  scope: ScopeQuery;
  deliverables: Deliverables | undefined;
  boardData?: Board;
  onPick?: (slug: string | null, how?: "push" | "replace") => void;
  onNeedsProject?: (slug: string | null) => void;
  onSelectAsk: (id: string, how: "push" | "replace") => void;
  onSelectProject: (slug: string, how: "push" | "replace") => void;
  onClearSelection: () => void;
}) {
  useGate();
  const { cosTitle, projectNames } = useIdentity();
  const now = useMinute();
  const workBoard = useDetailQuery({ contract: rpcContract, method: "workBoard", input: {} });
  useChangeNotice((n) => {
    if (touches(n, "workBoard")) void workBoard.refetch();
  });
  const boardTasksByProject = useMemo(
    () => new Map((workBoard.data?.projects ?? []).map((p) => [p.slug, p.tasks.filter((t) => t.column !== "shipped")] as const)),
    [workBoard.data],
  );
  const unfiledByProject = useMemo(
    () => new Map((workBoard.data?.projects ?? []).map((p) => [p.slug, p.unfiled] as const)),
    [workBoard.data],
  );
  const [localTalkSlug, setLocalTalkSlug] = useState<string | null>(null);
  const [talkFromNeeds, setTalkFromNeeds] = useState(false);
  const [extraTab, setExtraTab] = useState<"deferred" | "triaging" | "done" | null>(null);
  const [needsFirst, setNeedsFirst] = useState(false);
  const [pinning, setPinning] = useState(false);

  const talkSlug = picked ?? localTalkSlug;

  const projects = q.data ?? [];
  const visibleQueue = gone.size === 0 ? queue : queue.filter((item) => {
    if (item.kind === "card") {
      const h = gone.get(`${item.card.id}@${item.card.rev}`);
      return !h || (h !== "both" && h !== "cards");
    }
    if (item.kind === "interaction") return !gone.has(`${ixKey(item.prompt)}@0`);
    if (item.kind === "action") return !gone.has(`${item.action.id}@${item.action.rev}`);
    return true;
  });
  const visibleReviews = gone.size === 0 ? reviews : reviews.filter((r) => !gone.has(`${r.proof.id}@${r.proof.rev}`));
  const visibleNeeds = gone.size === 0 || !needs?.actions ? needs : { ...needs, actions: needs.actions.filter((a) => !gone.has(`${a.id}@${a.rev}`)) };
  const visibleScope: Scope | undefined =
    gone.size === 0 || !scope.data
      ? scope.data
      : {
          ...scope.data,
          projects: scope.data.projects.map((p) => ({
            ...p,
            cards: p.cards.filter((c) => {
              const h = gone.get(`${c.id}@${c.rev}`);
              return !h || (h !== "both" && h !== "cards");
            }),
          })),
        };
  const visibleDeliverables =
    gone.size === 0 || !deliverables
      ? deliverables
      : deliverables.filter((d) => !(d.scope && d.state === "review" && gone.has(`${d.id}@${d.rev}`)));
  const scopeInfo = useMemo(() => {
    const sc = scopeCardItems(visibleScope);
    const scRevs = scopeReviews(visibleDeliverables);
    const byProject = new Map(sc.byProject);
    for (const r of scRevs) {
      if (!r.project) continue;
      byProject.set(r.project, [...(byProject.get(r.project) ?? []), r]);
    }
    const openedAt = new Map<string, Map<string, number>>();
    for (const sp of visibleScope?.projects ?? []) {
      const m = new Map<string, number>();
      for (const t of sp.tasks ?? []) {
        if (t.openedAt != null) m.set(t.id, t.openedAt);
      }
      if (m.size > 0) openedAt.set(sp.slug, m);
    }
    return { all: [...sc.all, ...scRevs], byProject, taskNames: sc.taskNames, openedAt };
  }, [visibleScope, visibleDeliverables]);
  const { asks, projects: orderedProjects } = useMemo(
    () => orderedProjectItems(projects, visibleQueue, visibleReviews, visibleNeeds),
    [projects, visibleQueue, visibleReviews, visibleNeeds],
  );
  const cleanTarget = target && target !== "all" ? target.replace(/^card:/, "") : null;
  const targetExtraTab: "deferred" | "triaging" | null = cleanTarget
    ? needs?.deferred?.some((c) => c.id === cleanTarget)
      ? "deferred"
      : needs?.triaging?.some((c) => c.id === cleanTarget)
        ? "triaging"
        : null
    : null;
  const shownExtraTab = extraTab ?? targetExtraTab;
  const hasExplicit = Boolean(cleanTarget || detail || picked);

  useEffect(() => {
    setLocalTalkSlug(null);
    setExtraTab(null);
    setPinning(false);
  }, [target, detail, picked]);

  const lastIndexRef = useRef(0);
  const drawnAsksRef = useRef(asks);
  const holdingTarget = gate.lock !== null || (cleanTarget !== null && gate.error?.where === cleanTarget && !asks.some((a) => a.id === cleanTarget));
  if (!holdingTarget) drawnAsksRef.current = asks;
  const visibleAsks = holdingTarget ? drawnAsksRef.current : asks;
  const selection = resolveProjectsSelection(visibleAsks, orderedProjects, target, detail, lastIndexRef.current);
  if (selection?.kind === "ask") {
    const idx = visibleAsks.findIndex((a) => a.id === selection.item.id);
    if (idx >= 0) lastIndexRef.current = idx;
  }

  const targetScopeItem =
    cleanTarget && !asks.some((a) => a.id === cleanTarget)
      ? scopeInfo.all.find((i) => i.id === cleanTarget)
      : undefined;

  const targetDeliverable =
    cleanTarget && !asks.some((a) => a.id === cleanTarget) && !targetScopeItem
      ? deliverables?.find((d) => d.id === cleanTarget && d.state !== "withdrawn")
      : undefined;

  useEffect(() => {
    if (gate.lock !== null || (cleanTarget !== null && gate.error?.where === cleanTarget)) return;
    if (!q.data || !needs || !deliverables || !cleanTarget) return;
    if (asks.some((a) => a.id === cleanTarget) || targetScopeItem || targetDeliverable || targetExtraTab !== null) return;
    const next = nextAskAfter(asks, cleanTarget, lastIndexRef.current);
    if (next) onSelectAsk(next.id, "replace");
    else onClearSelection();
  }, [q.data, needs, deliverables, cleanTarget, asks, targetScopeItem, targetDeliverable, targetExtraTab, onSelectAsk, onClearSelection, gate.lock, gate.error]);

  const handleSelectAsk = useCallback(
    (id: string) => {
      setLocalTalkSlug(null);
      setTalkFromNeeds(false);
      setExtraTab(null);
      onSelectAsk(id, selectHow(hasExplicit));
    },
    [onSelectAsk, hasExplicit],
  );
  const handleSelectProject = useCallback(
    (slug: string | null, opts?: { needsFirst?: boolean }) => {
      setLocalTalkSlug(null);
      setTalkFromNeeds(false);
      setExtraTab(null);
      setPinning(false);
      setNeedsFirst(Boolean(opts?.needsFirst));
      if (slug) onSelectProject(slug, selectHow(hasExplicit));
      else onClearSelection();
    },
    [onSelectProject, onClearSelection, hasExplicit],
  );
  const handleTalkProject = useCallback(
    (slug: string) => {
      const fromNeeds = Boolean(cleanTarget) || shownExtraTab !== null;
      setTalkFromNeeds(fromNeeds);
      setExtraTab(null);
      if (onPick) onPick(slug, selectHow(hasExplicit));
      else setLocalTalkSlug(slug);
    },
    [onPick, hasExplicit, cleanTarget, shownExtraTab],
  );
  const handleCloseTalk = useCallback(() => {
    setLocalTalkSlug(null);
    setTalkFromNeeds(false);
    if (picked && onPick) onPick(null, "replace");
  }, [picked, onPick]);
  const handleOpenExtra = useCallback((tab: "deferred" | "triaging" | "done") => {
    setLocalTalkSlug(null);
    if (picked && onPick) onPick(null, "replace");
    setExtraTab(tab);
  }, [picked, onPick]);
  const handleCloseExtra = useCallback(() => {
    setExtraTab(null);
    if (targetExtraTab) onClearSelection();
  }, [targetExtraTab, onClearSelection]);
  const advanceAfterAsk = useCallback(
    (answeredId: string) => {
      const next = nextAskAfter(asks, answeredId, lastIndexRef.current);
      if (next) onSelectAsk(next.id, selectHow(hasExplicit));
      else onClearSelection();
    },
    [asks, hasExplicit, onSelectAsk, onClearSelection],
  );

  const lanes = useMemo(() => buildLanes(lanesFrom, needs), [lanesFrom, needs]);

  const projectsLoading = !q.data && !q.error;
  const { reveal: projectsReveal } = useSkeletonDelay(projectsLoading);
  const selectedProject = selection?.kind === "project" ? selection.project : null;
  const selectedProjectPill = selectedProject
    ? projectFlagPill(selectedProject, [...asks.filter((i) => i.project === selectedProject.slug), ...(scopeInfo.byProject.get(selectedProject.slug) ?? [])])
    : null;
  const detailPillSettling = useSettleState(
    selectedProject ? `two-pane-pill:${selectedProject.slug}` : null,
    selectedProjectPill?.label ?? null,
  );

  if (!q.data) return q.error ? <ReadState q={q} what="the projects" /> : <MoveSkeleton inTwoPane />;

  const selectedKey = talkSlug ?? (selection?.kind === "ask" ? selection.item.id : selection?.kind === "project" ? selection.project.slug : null);
  const talkProject = talkSlug ? q.data.find((p) => p.slug === talkSlug) ?? null : null;
  const detailCss = desktopCss + railCss + directCss + workstreamCss + pinsCss;

  const listNode = (
    <DesktopProjects
      phone
      twoPane
      target={target}
      threads={threads}
      projects={q.data}
      scope={visibleScope}
      roster={lanesFrom}
      lanes={lanes}
      queue={queue}
      reviews={reviews}
      needs={needs}
      deliverables={deliverables}
      boardData={boardData}
      boardTasksByProject={boardTasksByProject}
      unfiledByProject={unfiledByProject}
      boardLoading={workBoard.data === undefined && !workBoard.error}
      reveal={projectsReveal}
      now={now}
      cos={cosTitle}
      after={refetchAll}
      openProject={(slug) => handleSelectProject(slug)}
      openCard={openCard}
      picked={picked}
      onPick={(slug) => (slug ? handleTalkProject(slug) : handleCloseTalk())}
      needsProject={needsProject}
      onNeedsProject={onNeedsProject}
      selected={selectedKey}
      onSelectProject={handleSelectProject}
      onSelectAsk={handleSelectAsk}
      onTalkProject={handleTalkProject}
      onOpenExtra={handleOpenExtra}
    />
  );

  const detailNode = talkProject ? (
    (() => {
      const lead = talkProject.lead ? lanesFrom?.find((a) => a.threadId === talkProject.lead!.threadId) : undefined;
      const items = asks.filter((i) => i.project === talkProject.slug);
      const tasks = boardTasksByProject.get(talkProject.slug);
      const dotTone = projectMotionDot(talkProject, items, tasks);
      const steps = projectStepsFreshness(talkProject, now);
      const working = talkProject.summary?.threads.working ?? 0;
      const canSend = !!talkProject.lead && !["archived", "stopped"].includes(talkProject.lead.status);
      const leadActive = Boolean(talkProject.summary?.leadWorking || talkProject.lead?.status === "active");
      const sub = [steps, working > 0 ? `${working} threads active` : ""].filter(Boolean).join(" · ");
      return (
        <div className="p-two-talk orch-cc relative" data-desktop-projects="" data-in-two-pane="" data-talk-sheet={talkProject.slug}>
          <style href={styleHref("desktop-projects-two-pane", detailCss)} precedence="default">
            {detailCss}
          </style>
          {leadActive ? <HairlineLoader tone="running" /> : null}
          <div className="p-sheet-head">
            {talkFromNeeds ? <SheetBackButton onBack={handleCloseTalk} /> : null}
            <ProjectAvatar
              slug={talkProject.slug}
              face={lead ? sidebarFace(lead) : null}
              color={sectionColor(talkProject.slug, lead?.monType ?? talkProject.monType)}
              dotTone={dotTone}
              live={isProjectLive(talkProject, lead)}
            />
            <div className="min-w-0 flex-1">
              <div className="p-sheet-title">
                {projectDisplayName(talkProject, projectNames)} · lead:{talkProject.slug}
              </div>
              <div className="p-sheet-sub">{sub}</div>
            </div>
            {talkFromNeeds ? null : (
              <Button type="button" variant="ghost" size="icon-xs" aria-label="Close" onClick={handleCloseTalk}>
                <X className="size-4" aria-hidden />
              </Button>
            )}
          </div>
          <div className="p-sheet-body">
            <ChatBody project={talkProject} now={now} cos={cosTitle} busy={gate.lock !== null} refetchAll={refetchAll} height="100%" />
          </div>
          <ComposerDock className="p-sheet-comp p-0">
            <Composer
              project={talkProject}
              now={now}
              cos={cosTitle}
              busy={gate.lock !== null}
              unavailable={!canSend}
              refetchAll={refetchAll}
              onFocus={() => markSeen(talkProject, refetchAll)}
              compact
            />
          </ComposerDock>
        </div>
      );
    })()
  ) : shownExtraTab ? (
    <div className="min-w-0" data-desktop-projects="" data-in-two-pane="">
      <style href={styleHref("desktop-projects-two-pane", detailCss)} precedence="default">
        {detailCss}
      </style>
      <ExtraSheetPanel
        tab={shownExtraTab}
        needs={needs}
        project={needsProject}
        now={now}
        cos={cosTitle}
        busy={gate.lock !== null}
        after={refetchAll}
        onClose={handleCloseExtra}
        inline
      />
    </div>
  ) : targetScopeItem ? (
    <PhoneStep
      key={targetScopeItem.id}
      item={targetScopeItem}
      presets={[]}
      refetchAll={refetchAll}
      onDone={onClearSelection}
    />
  ) : targetDeliverable ? (
    <PhoneStep
      key={targetDeliverable.id}
      item={{
        kind: "review",
        proof: targetDeliverable,
        project: targetDeliverable.project,
        at: targetDeliverable.updatedAt,
        title: targetDeliverable.title,
        id: targetDeliverable.id,
      }}
      presets={needs?.presets ?? []}
      refetchAll={refetchAll}
      onDone={onClearSelection}
    />
  ) : selection?.kind === "ask" ? (
    <PhoneStep
      key={selection.item.id}
      item={selection.item}
      presets={needs?.presets ?? []}
      refetchAll={refetchAll}
      onDone={() => advanceAfterAsk(selection.item.id)}
    />
  ) : selection?.kind === "project" ? (
    (() => {
      const p = selection.project;
      const lead = p.lead ? lanesFrom?.find((a) => a.threadId === p.lead!.threadId) : undefined;
      const items = [...asks.filter((i) => i.project === p.slug), ...(scopeInfo.byProject.get(p.slug) ?? [])];
      const tasks = boardTasksByProject.get(p.slug);
      const unfiled = unfiledByProject.get(p.slug);
      const dotTone = projectMotionDot(p, items, tasks);
      const pill = projectFlagPill(p, items);
      const canSend = !!p.lead && !["archived", "stopped"].includes(p.lead.status);
      const detailRunning = isProjectRunning(p);
      const projectColor = sectionColor(p.slug, lead?.monType ?? p.monType);
      return (
        <RefsContext.Provider value={refs}>
          <div className="relative flex min-h-0 flex-1 flex-col" data-desktop-projects="" data-in-two-pane="" data-project-detail={p.slug}>
            <style href={styleHref("desktop-projects-two-pane", detailCss)} precedence="default">
              {detailCss}
            </style>
            {detailRunning ? <HairlineLoader tone="build" /> : null}
            <div className="p-two-detail min-h-0 flex-1 overflow-y-auto">
              <div className="p-two-detail-head">
                <ProjectAvatar
                  slug={p.slug}
                  face={lead ? sidebarFace(lead) : null}
                  color={projectColor}
                  dotTone={dotTone}
                  live={isProjectLive(p, lead)}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold [overflow-wrap:anywhere]" style={{ color: projectColor }}>{projectDisplayName(p, projectNames)}</span>
                    {p.mode === "scoping" ? (
                      <StatusBadge status="scoping" className="p-pill" data-project-scoping={p.slug}>
                        Scoping
                      </StatusBadge>
                    ) : null}
                    {pill && !(p.mode === "scoping" && pill.label.toLowerCase() === "scoping") ? (
                      <Badge variant="outline" className="p-pill" data-tone={pill.tone} data-settle={detailPillSettling ? "badge-glow" : undefined}>
                        {pill.label}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="p-threads">{projectBuilderLine(p)}</div>
                </div>
                <ProjectMoreMenu project={p} busy={gate.lock !== null} refetchAll={refetchAll} now={now} narrow onPin={() => setPinning(true)} />
              </div>
              <ProjectPins slug={p.slug} now={now} busy={gate.lock !== null} pinning={pinning} setPinning={setPinning} />
              <ProjectExpandBody
                key={p.slug}
                project={p}
                items={items}
                lanes={lanes.get(p.slug)}
                roster={lanesFrom}
                needs={needs}
                deliverables={deliverables}
                boardData={boardData}
                boardTasks={tasks}
                unfiled={unfiled}
                boardLoading={workBoard.data === undefined && !workBoard.error}
                scopeOpenedAt={scopeInfo.openedAt.get(p.slug)}
                scopeTaskNames={scopeInfo.taskNames}
                now={now}
                cos={cosTitle}
                inlineAsks
                needsFirst={needsFirst}
                onTalk={handleTalkProject}
                onInspectItem={handleSelectAsk}
                after={refetchAll}
              />
              <PathwaysPart slug={p.slug} narrow bar />
            </div>
            {canSend ? (
              <ComposerDock data-project-composer={p.slug}>
                <Composer
                  project={p}
                  now={now}
                  cos={cosTitle}
                  busy={gate.lock !== null}
                  refetchAll={refetchAll}
                  onFocus={() => markSeen(p, refetchAll)}
                  compact
                />
              </ComposerDock>
            ) : null}
          </div>
        </RefsContext.Provider>
      );
    })()
  ) : (
    <div className="p-4">
      <EmptyState title="No projects yet" text="A project shows up here once a lead registers for it." icon={null} />
    </div>
  );

  const detailKey = talkProject
    ? `talk:${talkProject.slug}`
    : shownExtraTab
      ? `extra:${shownExtraTab}`
      : targetScopeItem
        ? `scope:${targetScopeItem.id}`
        : targetDeliverable
          ? `deliv:${targetDeliverable.id}`
          : selection?.kind === "ask"
            ? `ask:${selection.item.id}`
            : selection?.kind === "project"
              ? `project:${selection.project.slug}`
              : null;

  return <TwoPaneShell view="projects" width={width} list={listNode} detail={detailNode} detailKey={detailKey} fitDetail={Boolean(talkProject) || (!shownExtraTab && (selection?.kind === "ask" || selection?.kind === "project"))} />;
}

type DeliverablesQuery = { data: DeliverableRows | undefined; error: { message: string } | null; refetch: () => Promise<void> };

export function TwoPaneDelivered({
  width,
  q,
  item,
  files = false,
  initialFilter,
  refetchAll,
  onSelectItem,
  onClearItem,
}: {
  width: number;
  q: DeliverablesQuery;
  item?: string;
  files?: boolean;
  initialFilter?: View["filter"];
  refetchAll: () => void;
  onSelectItem: (id: string, how: "push" | "replace") => void;
  onClearItem?: () => void;
}) {
  useGate();
  const now = useMinute();
  const linkedId = item?.replace(/^deliverable:/, "");
  const hasExplicit = Boolean(linkedId);
  const [searching, setSearching] = useState(false);
  const [view, setView] = useState<View>({ ...START, filter: initialFilter ?? (files ? "files" : "decided") });
  const [revealId, setRevealId] = useState(linkedId);
  const lastReviewIndexRef = useRef(0);

  useEffect(() => {
    if (files) setView((v) => ({ ...v, filter: "files" }));
  }, [files]);

  const outputs = useDetailQuery({ contract: rpcContract, method: "outputs", input: null });
  const order = useDetailQuery({ contract: rpcContract, method: "projectOrder", input: null });
  const folders = useDetailQuery({ contract: rpcContract, method: "deliverableFolders", input: null });
  const latestOutputs = useRef({ outputs: outputs.refetch, order: order.refetch, folders: folders.refetch });
  latestOutputs.current = { outputs: outputs.refetch, order: order.refetch, folders: folders.refetch };
  const refetchOutputs = useCallback((n?: unknown) => {
    if (touches(n, "outputs")) void latestOutputs.current.outputs();
    if (touches(n, "projectOrder")) void latestOutputs.current.order();
    if (touches(n, "deliverableFolders")) void latestOutputs.current.folders();
  }, []);
  useChangeNotice(refetchOutputs);

  const index = useDeliverableIndex();
  const drawn = index.error !== null || index.data !== undefined;
  const data = useMemo(() => expand(q.data, index.data), [q.data, index.data]);
  const all = useMemo(() => (data ? data.filter(onDeliverablesTab) : []), [data]);

  const pick = useCallback(
    (id: string) => onSelectItem(id, selectHow(hasExplicit)),
    [onSelectItem, hasExplicit],
  );

  const drawnAllRef = useRef(all);
  const holdingDelivered = gate.lock !== null || (linkedId !== undefined && gate.error?.where === linkedId && !all.some((d) => d.id === linkedId));
  if (!holdingDelivered) drawnAllRef.current = all;

  useEffect(() => {
    if (gate.lock !== null || (linkedId !== undefined && gate.error?.where === linkedId)) return;
    if (!data || !drawn || !linkedId) return;
    if (all.some((d) => d.id === linkedId)) return;
    const fallback = shownDeliverable(all, null);
    if (fallback) onSelectItem(fallback.id, "replace");
    else onClearItem?.();
  }, [data, drawn, linkedId, all, onSelectItem, onClearItem, gate.lock, gate.error]);

  const loadingDelivered = !data || !drawn;
  const { reveal: deliveredReveal } = useSkeletonDelay(loadingDelivered);
  if (loadingDelivered) {
    if (q.error && !data) return <ReadState q={q} what="the deliverables" />;
    return (
      <TwoPaneShell
        view="deliverables"
        width={width}
        list={<TwoPaneDeliveredListSkeleton />}
        detail={
          <div className="p-4">
            <DeliverableCardSkeleton />
          </div>
        }
      />
    );
  }

  const linked = data.find((d) => d.id === linkedId);
  const listId = linked && onDeliverablesTab(linked) ? linked.id : null;
  const tab = deliverablesTab(all, offBoards(data, outputs.data ?? []), view, order.data ?? [], folders.data?.folders ?? {});
  const review = tab.review;
  const off = OFF_PAGE.includes(view.filter);
  const filesView = view.filter === "files";
  const visibleAll = holdingDelivered ? drawnAllRef.current : all;
  const shown = off && !filesView
    ? (tab.past.find((d) => d.id === listId) ?? tab.past[0] ?? null)
    : shownDeliverable(visibleAll, listId);

  const reviewIdx = shown ? review.findIndex((r) => r.d.id === shown.id) : -1;
  if (reviewIdx >= 0) lastReviewIndexRef.current = reviewIdx;

  const advanceDeliverable = (answeredId: string) => {
    const next = nextDeliverableAfter(
      review.map((r) => r.d.id),
      all.map((d) => d.id),
      answeredId,
      lastReviewIndexRef.current,
    );
    if (next) onSelectItem(next, selectHow(hasExplicit));
  };

  const filesState = { loaded: outputs.data !== undefined, error: outputs.error?.message ?? null };
  const foldersState: FoldersState = { data: folders.data, error: folders.error?.message ?? null };

  const showDeliverable = (id: string) => {
    setView(() => START);
    setRevealId(id);
    pick(id);
  };

  const listNode = (
    <div className="flex min-w-0 flex-col pb-8" data-deliverables-list="" data-skeleton-reveal={deliveredReveal ? "" : undefined}>
      <h1 className="sr-only">Delivered</h1>
      {off ? (
        <div className="flex flex-col gap-3 px-4 pt-3 [&_[data-slot=select-trigger]]:min-h-11 [&_button]:min-h-11 [&_input]:min-h-11">
          <PastControls tab={tab} view={view} setView={setView} />
          {!filesView ? (
            <div className="-mx-4 divide-y border-y">
              {tab.past.map((d) => {
                const on = shown?.id === d.id;
                return (
                  <Btn
                    key={d.id}
                    tone="ghost"
                    className={`${LIST_ROW}${on ? " bg-secondary" : ""}`}
                    aria-current={on ? "true" : undefined}
                    data-deliverable={d.id}
                    onClick={() => pick(d.id)}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="line-clamp-1 text-base leading-[22px] font-medium">{d.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {d.project ?? "No project"} · {when(d.updatedAt)}
                      </span>
                    </span>
                    <Kind of={d.state}>{STATE_WORD[d.state]}</Kind>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Btn>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <section aria-label="In review" data-group="in-review">
            <h2 className={SECTION_LABEL}>
              In review <Badge variant="secondary" className="tabular-nums">{review.length}</Badge>
            </h2>
            {review.length === 0 ? (
              <p className="m-0 border-y px-4 py-3 text-sm text-muted-foreground">Nothing to review.</p>
            ) : (
              <div className="divide-y border-y">
                {review.map(({ d }) => {
                  const on = shown?.id === d.id;
                  return (
                    <Btn
                      key={d.id}
                      tone="ghost"
                      className={`${LIST_ROW}${on ? " bg-secondary" : ""}`}
                      aria-current={on ? "true" : undefined}
                      data-deliverable={d.id}
                      data-review-row={d.id}
                      onClick={() => pick(d.id)}
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="line-clamp-2 text-base leading-[22px] font-medium [overflow-wrap:anywhere]">{d.title}</span>
                        <span className="text-xs text-muted-foreground">
                          {d.project ?? "No project"} · {ago(d.updatedAt, now)}
                          {d.rev > 1 ? ` · rev ${d.rev}` : ""}
                        </span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    </Btn>
                  );
                })}
              </div>
            )}
          </section>
          <section aria-label="Decided" data-group="decided">
            <h2 className={SECTION_LABEL}>Decided</h2>
            <div className="divide-y border-y">
              {tab.past.map((d) => {
                const on = shown?.id === d.id;
                return (
                  <Btn
                    key={d.id}
                    tone="ghost"
                    className={`${LIST_ROW}${on ? " bg-secondary" : ""}`}
                    aria-current={on ? "true" : undefined}
                    data-deliverable={d.id}
                    onClick={() => pick(d.id)}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="line-clamp-1 text-base leading-[22px] font-medium">{d.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {d.project ?? "No project"} · {when(d.updatedAt)}
                      </span>
                    </span>
                    <Kind of={d.state}>{STATE_WORD[d.state]}</Kind>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Btn>
                );
              })}
              <Btn
                tone="ghost"
                className={LIST_ROW}
                aria-expanded={searching}
                data-past-search-toggle=""
                onClick={() => setSearching((s) => !s)}
              >
                <span className="flex-1 text-sm text-muted-foreground">Search past deliverables</span>
                <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Btn>
            </div>
            {searching ? (
              <div className="border-b px-4 py-3 [&_[data-slot=select-trigger]]:min-h-11 [&_button]:min-h-11 [&_input]:min-h-11">
                <PastControls tab={tab} view={view} setView={setView} />
              </div>
            ) : null}
            <div className="px-2 pt-1 [&_button]:min-h-11">
              <FilesAndWithdrawn tab={tab} setView={setView} />
            </div>
          </section>
        </>
      )}
    </div>
  );

  const detailNode = filesView ? (
    <div className="p-4" data-detail="files">
      <PastRows
        revealId={revealId}
        onRevealed={() => setRevealId(undefined)}
        tab={tab}
        view={view}
        setView={setView}
        outputs={filesState}
        folders={foldersState}
        outputsAfter={refetchOutputs}
        refetchAll={refetchAll}
        onDeliverable={showDeliverable}
      />
    </div>
  ) : shown ? (
    <PhoneStep
      key={shown.id}
      item={{ kind: "review", proof: shown, project: shown.project, at: shown.updatedAt, title: shown.title, id: shown.id }}
      presets={[]}
      refetchAll={refetchAll}
      onDone={() => advanceDeliverable(shown.id)}
    />
  ) : off ? (
    <div className="p-4">
      <EmptyState title="No withdrawn deliverables" text="Withdrawn deliverables appear here." />
    </div>
  ) : (
    <div className="p-4">
      <EmptyState title="Nothing to review" text="Leads deliver finished work here with proof (orch_deliver). You approve it or send it back." />
    </div>
  );

  const detailKey = filesView ? "files" : shown ? `deliv:${shown.id}` : null;

  return <TwoPaneShell view="deliverables" width={width} list={listNode} detail={detailNode} detailKey={detailKey} fitDetail={!filesView && !!shown} />;
}
