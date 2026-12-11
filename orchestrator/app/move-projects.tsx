import { useCallback, useLayoutEffect, useRef, type CSSProperties } from "react";
import { touches } from "../change-notice.ts";
import { rpcContract } from "../contract.ts";
import { useChangeNotice } from "./change-listener.ts";
import { DesktopProjects, RAIL_WIDTH_VAR, desktopCss, type DesktopProjectsProps } from "./desktop-projects.tsx";
import { useDetailQuery } from "./detail-query.ts";
import { SKELETON_MOTION, motionCss, pickSkeletonSheenIndices, useSkeletonDelay } from "./motion.ts";
import { useElementWidth, usePaneFits } from "./panes.tsx";
import { useTouchPhone } from "./phone.ts";
import { isWideRail, loadRailState } from "./projects-model.ts";
import { railCss } from "./projects-rail.tsx";
import { Bone, NeedsRailRowsSkeleton, RailActivityRowsSkeleton, ShimmerBox } from "./skeletons.tsx";
import { useMinute } from "./status-bar.tsx";
import { styleHref } from "./style-href.ts";
import { Card } from "./ui/card.tsx";

export type MoveProjectsProps = Omit<DesktopProjectsProps, "boardTasksByProject" | "unfiledByProject" | "now" | "boardLoading"> & { now?: number };

export function MoveSkeleton({
  inTwoPane = false,
  delayMs = SKELETON_MOTION.delayMs,
}: {
  inTwoPane?: boolean;
  delayMs?: number;
}) {
  const phone = useTouchPhone();
  const [measuredWidth, measure] = useElementWidth();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const setRoot = useCallback(
    (el: HTMLDivElement | null) => {
      rootRef.current = el;
      measure(el);
    },
    [measure],
  );
  usePaneFits(!inTwoPane);
  useLayoutEffect(() => {
    if (inTwoPane) return;
    const scroller = rootRef.current?.closest<HTMLElement>(".orch-pane__scroll");
    if (!scroller) return;
    scroller.setAttribute("data-flush", "");
    return () => scroller.removeAttribute("data-flush");
  }, [inTwoPane]);
  const wide = !inTwoPane && !phone && isWideRail(measuredWidth);
  const railW = loadRailState().width;
  const { show } = useSkeletonDelay(true, delayMs);
  const cardLive = pickSkeletonSheenIndices(wide ? 3 : 1, !wide);
  const cssText = motionCss + desktopCss + railCss;

  return (
    <div
      ref={setRoot}
      className="min-w-0"
      style={{ [RAIL_WIDTH_VAR]: `${railW}px` } as CSSProperties}
      data-move-projects=""
      data-desktop-projects=""
      data-projects-skeleton=""
      data-fits-pane={inTwoPane ? undefined : ""}
      data-in-two-pane={inTwoPane ? "" : undefined}
      data-wide={wide || undefined}
      role="status"
      aria-busy="true"
    >
      <style href={styleHref("move-projects-skeleton", cssText)} precedence="default">
        {cssText}
      </style>
      <span className="sr-only">Loading the projects…</span>
      <div
        className={wide || inTwoPane ? "p-layout" : "p-layout orch-pane__scroll p-scroll"}
        data-skeleton-group={show ? "" : undefined}
        data-skeleton-waiting={show ? undefined : ""}
      >
        <div className="p-col-main">
          <div className={wide ? "orch-pane__scroll p-scroll" : "p-main-flow"}>
            <div className="p-main-pad">
              <div className="p-top-bar">
                <h1>Projects</h1>
                <div className="flex flex-wrap items-center gap-2">
                  <Bone className="h-4 w-56" />
                  <Bone className="h-7 w-20 rounded-md" />
                </div>
              </div>
              <div className="p-cards-list">
                {[0, 1, 2].map((i) => (
                  <Card key={i} className="p-card" data-skeleton-project-card="" aria-hidden>
                    <ShimmerBox live={cardLive.has(i)} className="flex min-w-0 flex-col gap-2 rounded-md">
                      <div className="p-head">
                        <Bone className="size-[30px] rounded-[7px]" />
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <Bone className="h-4 w-36" />
                          <Bone className="h-3 w-28" />
                        </div>
                        <Bone className="h-5 w-20 rounded-full" />
                      </div>
                      <Bone className="h-4 w-4/5" />
                      <div className="grid grid-cols-5 gap-1.5 pt-0.5">
                        {[0, 1, 2, 3, 4].map((s) => (
                          <div key={s} className="flex flex-col gap-1">
                            <Bone className="h-2.5 w-10" />
                            <Bone className="h-1.5 w-full rounded-full" />
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-col gap-1.5 pt-0.5">
                        {[0, 1, 2].map((r) => (
                          <div key={r} className="flex items-center gap-2">
                            <Bone className="h-4 w-16 rounded-full" />
                            <Bone className="h-3.5 flex-1" />
                            <Bone className="h-4 w-14 rounded-full" />
                          </div>
                        ))}
                      </div>
                      <div className="p-foot">
                        <Bone className="h-3.5 w-28" />
                        <Bone className="ml-auto h-6 w-24 rounded-md" />
                      </div>
                    </ShimmerBox>
                  </Card>
                ))}
              </div>
            </div>
          </div>
        </div>
        <aside className="p-col-rail" aria-label="Needs you and activity">
          <div className={wide ? "orch-pane__scroll p-scroll" : "p-rail-flow"}>
            <div className="p-stack-needs">
              <div className="p-rail-pad">
                <section className="p-rail-sec" data-rail-needs="">
                  <div className="p-rail-head">
                    <span className="p-rail-head-warn">Needs a word</span>
                    <Bone className="h-5 w-7 rounded-full" />
                  </div>
                  <div className="p-rail-sec-body">
                    <NeedsRailRowsSkeleton nested phone={!wide} maxSheens={2} />
                  </div>
                </section>
              </div>
            </div>
            <div className="p-stack-activity">
              <div className="p-rail-pad">
                <section className="p-rail-sec" data-rail-motion="">
                  <div className="p-rail-head">
                    <span>Also in motion</span>
                  </div>
                  <div className="p-rail-list">
                    <RailActivityRowsSkeleton nested phone={!wide} rows={2} maxSheens={wide ? 1 : 0} />
                  </div>
                </section>
              </div>
            </div>
          </div>
        </aside>
        {wide ? <div className="p-rail-handle" aria-hidden="true" /> : null}
      </div>
    </div>
  );
}

export function MoveProjects(live: MoveProjectsProps) {
  const tick = useMinute();
  const board = useDetailQuery({ contract: rpcContract, method: "workBoard", input: {} });
  useChangeNotice((n) => {
    if (touches(n, "workBoard")) void board.refetch();
  });
  const boardTasksByProject = new Map(
    (board.data?.projects ?? []).map((p) => [p.slug, p.tasks.filter((t) => t.column !== "shipped")] as const),
  );
  const unfiledByProject = new Map((board.data?.projects ?? []).map((p) => [p.slug, p.unfiled] as const));
  return (
    <DesktopProjects
      {...live}
      now={live.now ?? tick}
      boardTasksByProject={boardTasksByProject}
      unfiledByProject={unfiledByProject}
      boardLoading={board.data === undefined && !board.error}
    />
  );
}
