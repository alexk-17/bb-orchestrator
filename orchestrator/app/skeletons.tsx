import type { CSSProperties, ComponentProps, ReactNode } from "react";
import { Card, CardContent, CardHeader } from "./ui/card.tsx";
import { cn } from "./ui/utils.ts";
import { SKELETON_MOTION, pickSkeletonSheenIndices, useSkeletonDelay } from "./motion.ts";
import { capped } from "../core/content-width.ts";

export function Bone({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span aria-hidden className={cn("orch-skel-bone block shrink-0", className)} style={style} />;
}

export function ShimmerBox({
  live,
  className,
  children,
  ...props
}: ComponentProps<"div"> & { live: boolean; children: ReactNode }) {
  return (
    <div data-skeleton-shimmer={live ? "live" : "static"} className={className} {...props}>
      {children}
    </div>
  );
}

export function ReadStateSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
  rows = 2,
}: {
  delayMs?: number;
  phone?: boolean;
  rows?: number;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(rows, phone);
  if (!show) {
    return (
      <div role="status" aria-busy="true" data-skeleton-waiting="" className="flex flex-col gap-2">
        <span className="sr-only">Loading…</span>
      </div>
    );
  }
  return (
    <div role="status" aria-busy="true" data-skeleton-group="" className="flex flex-col gap-2">
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <ShimmerBox key={i} live={live.has(i)} className="rounded-md">
          <Bone className={i === 0 ? "h-4 w-48" : "h-4 w-72 max-w-full"} />
        </ShimmerBox>
      ))}
    </div>
  );
}

export function DeliverableCardBodySkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
  liveCount,
  nested = false,
}: {
  delayMs?: number;
  phone?: boolean;
  liveCount?: number;
  nested?: boolean;
}) {
  const { show } = useSkeletonDelay(!nested, delayMs);
  const live = pickSkeletonSheenIndices(liveCount ?? 3, phone);
  return (
    <div
      role={nested ? undefined : "status"}
      aria-busy={nested ? undefined : "true"}
      data-skeleton-group={!nested && show ? "" : undefined}
      data-skeleton-waiting={!nested && !show ? "" : undefined}
      className="grid gap-3"
    >
      <span className="sr-only">Loading…</span>
      <ShimmerBox live={live.has(0)} className="flex items-center gap-2 rounded-md">
        <Bone className="size-7 rounded-full" />
        <Bone className="h-3.5 w-28" />
        <Bone className="h-3.5 w-20" />
      </ShimmerBox>
      <ShimmerBox live={live.has(1)} className="grid gap-1.5 rounded-md">
        <Bone className="h-3.5 w-full" />
        <Bone className="h-3.5 w-5/6" />
      </ShimmerBox>
      <ShimmerBox live={live.has(2)} className="rounded-md">
        <Bone className="aspect-video w-full rounded-md" />
      </ShimmerBox>
      <div className="flex items-center gap-2 pt-1" aria-hidden>
        <Bone className="h-8 w-36 rounded-md" />
        <Bone className="h-8 w-28 rounded-md" />
      </div>
    </div>
  );
}

export function DeliverableCardSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
  live = true,
  bodyLiveCount = 0,
  nested = false,
}: {
  delayMs?: number;
  phone?: boolean;
  live?: boolean;
  bodyLiveCount?: number;
  nested?: boolean;
}) {
  const { show } = useSkeletonDelay(!nested, delayMs);
  return (
    <Card
      role="article"
      aria-busy={nested ? undefined : "true"}
      data-skeleton-group={!nested && show ? "" : undefined}
      data-skeleton-waiting={!nested && !show ? "" : undefined}
      className="gap-4 py-5"
    >
      <CardHeader className="px-5">
        <ShimmerBox live={live} className="flex flex-col gap-2 rounded-md">
          <div className="flex items-center justify-between gap-2">
            <Bone className="h-5 w-3/4" />
            <Bone className="h-5 w-20 rounded-full" />
          </div>
          <Bone className="h-3.5 w-1/3" />
        </ShimmerBox>
      </CardHeader>
      <CardContent className="px-5">
        <DeliverableCardBodySkeleton nested phone={phone} liveCount={bodyLiveCount} />
      </CardContent>
    </Card>
  );
}

export function DeliverableFilesSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
}: {
  delayMs?: number;
  phone?: boolean;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(2, phone);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="grid gap-2"
    >
      <span className="sr-only">Loading…</span>
      <ShimmerBox live={live.has(0)} className="rounded-md">
        <Bone className="aspect-video w-full rounded-md" />
      </ShimmerBox>
      <ShimmerBox live={live.has(1)} className="flex items-center gap-2 rounded-md py-1">
        <Bone className="h-4 w-56" />
        <Bone className="ml-auto h-4 w-16" />
      </ShimmerBox>
    </div>
  );
}

export function TextProofSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
}: {
  delayMs?: number;
  phone?: boolean;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(1, phone);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="m-0 min-h-24 min-w-0 max-w-full rounded-md bg-muted/50 p-2"
    >
      <span className="sr-only">Loading…</span>
      <ShimmerBox live={live.has(0)} className="grid gap-2 rounded-md">
        <Bone className="h-3 w-4/5" />
        <Bone className="h-3 w-3/4" />
        <Bone className="h-3 w-11/12" />
        <Bone className="h-3 w-2/3" />
      </ShimmerBox>
    </div>
  );
}

function CompactDeliverableSkeletonCard({ live }: { live: boolean }) {
  return (
    <Card role="article" data-skeleton-row="" className="gap-0 p-3">
      <ShimmerBox live={live} className="flex flex-col rounded-md">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex min-h-[56px] min-w-0 flex-1 flex-col gap-1.5">
            <Bone className="h-4 w-5/6" />
            <Bone className="h-4 w-2/3" />
            <Bone className="h-3 w-1/2" />
          </div>
          <Bone className="size-14 shrink-0 rounded-md" />
        </div>
        <div className="mt-1 flex min-h-[40px] flex-col gap-1.5 pt-0.5">
          <Bone className="h-3.5 w-full" />
          <Bone className="h-3.5 w-4/5" />
        </div>
        <div className="mt-3 flex min-h-11 items-center gap-2">
          <Bone className="h-9 w-28 rounded-md" />
          <Bone className="h-9 w-28 rounded-md" />
        </div>
      </ShimmerBox>
    </Card>
  );
}

export function DeliverablesListSkeleton({
  wide,
  coarse,
  phone,
  delayMs = SKELETON_MOTION.delayMs,
}: {
  wide: boolean;
  coarse: boolean;
  phone: boolean;
  delayMs?: number;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(wide ? 6 : 3, phone);
  const wrapAttr = show ? { "data-skeleton-group": "" } : { "data-skeleton-waiting": "" };

  if (!wide) {
    return (
      <div
        role="status"
        aria-busy="true"
        className="flex flex-col gap-4 pb-8"
        data-layout="column"
        style={{ maxWidth: capped(768), marginInline: "auto" }}
        {...wrapAttr}
      >
        <span className="sr-only">Loading the deliverables…</span>
        {[0, 1].map((i) => (
          <CompactDeliverableSkeletonCard key={i} live={live.has(i)} />
        ))}
        <div data-skeleton-heading="" className="flex h-6 items-center">
          <Bone className="h-4 w-24" />
        </div>
        <ShimmerBox live={live.has(2)} className="rounded-md">
          <Bone className="h-9 w-full rounded-md" />
        </ShimmerBox>
        <div className="grid gap-1.5">
          {[0, 1, 2].map((i) => (
            <ShimmerBox key={i} live={live.has(i + 3)} className="flex h-10 items-center justify-between gap-3 rounded-md px-2">
              <Bone className="h-3.5 w-3/5" />
              <Bone className="h-5 w-16 rounded-full" />
            </ShimmerBox>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-busy="true"
      className={coarse ? "flex min-h-0 flex-1 flex-col" : "pb-8"}
      data-layout="list-detail"
      {...wrapAttr}
    >
      <span className="sr-only">Loading the deliverables…</span>
      <div
        className={
          coarse
            ? "grid min-h-0 flex-1 grid-cols-[minmax(300px,360px)_minmax(0,1fr)] items-stretch gap-4 overflow-hidden"
            : "grid grid-cols-[minmax(340px,420px)_minmax(0,1fr)] items-start gap-6"
        }
      >
        <nav
          className={coarse ? "flex min-h-0 min-w-0 flex-col gap-6 overflow-y-auto pb-8" : "flex min-w-0 flex-col gap-6"}
          aria-label="Deliverables"
        >
          <section aria-label="In review">
            <div data-skeleton-heading="" className="mb-2 flex h-6 items-center">
              <Bone className="h-4 w-28" />
            </div>
            <div className="grid gap-0.5">
              {[0, 1].map((i) => (
                <ShimmerBox
                  key={i}
                  live={live.has(i)}
                  data-skeleton-row=""
                  className="flex h-[54px] flex-col justify-center gap-0.5 rounded-md p-2"
                >
                  <Bone className="h-5 w-4/5" />
                  <Bone className="h-4 w-3/5" />
                </ShimmerBox>
              ))}
            </div>
          </section>
          <section className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-label="Decided">
            <div className="flex h-6 items-center">
              <Bone className="h-4 w-24" />
            </div>
            <ShimmerBox live={live.has(2)} className="rounded-md">
              <Bone className="h-9 w-full rounded-md" />
            </ShimmerBox>
            <div className="grid gap-1">
              {[0, 1, 2, 3].map((i) => (
                <ShimmerBox key={i} live={i < 2 && live.has(i + 3)} className="flex h-10 items-center justify-between gap-3 rounded-md px-2">
                  <Bone className="h-3.5 w-3/5" />
                  <Bone className="h-5 w-16 rounded-full" />
                </ShimmerBox>
              ))}
            </div>
          </section>
        </nav>
        <div data-skeleton-detail="" className={coarse ? "flex min-h-0 min-w-0 flex-col overflow-hidden" : "min-w-0"}>
          <DeliverableCardSkeleton nested phone={phone} live={live.has(5)} bodyLiveCount={0} />
        </div>
      </div>
    </div>
  );
}

export function TwoPaneDeliveredListSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
}: {
  delayMs?: number;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(4, true);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="flex min-w-0 flex-col pb-8"
      data-deliverables-list=""
    >
      <span className="sr-only">Loading the deliverables…</span>
      <div className="flex h-9 items-center px-4 pt-3.5 pb-1.5">
        <Bone className="h-3.5 w-24" />
      </div>
      <div className="divide-y border-y">
        {[0, 1].map((i) => (
          <ShimmerBox key={i} live={live.has(i)} data-skeleton-row="" className="flex min-h-14 flex-col justify-center gap-1 px-4 py-2.5">
            <Bone className="h-4 w-4/5" />
            <Bone className="h-3 w-1/2" />
          </ShimmerBox>
        ))}
      </div>
      <div className="flex h-9 items-center px-4 pt-3.5 pb-1.5">
        <Bone className="h-3.5 w-20" />
      </div>
      <div className="divide-y border-y">
        {[0, 1, 2].map((i) => (
          <ShimmerBox key={i} live={live.has(i + 2)} className="flex min-h-14 flex-col justify-center gap-1 px-4 py-2.5">
            <Bone className="h-4 w-3/4" />
            <Bone className="h-3 w-2/5" />
          </ShimmerBox>
        ))}
      </div>
    </div>
  );
}

export function PastRowsSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
  rows = 3,
}: {
  delayMs?: number;
  phone?: boolean;
  rows?: number;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(rows, phone);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="grid gap-1.5"
    >
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <ShimmerBox key={i} live={live.has(i)} className="flex h-10 items-center justify-between gap-3 rounded-md px-2">
          <Bone className="h-3.5 w-3/5" />
          <Bone className="h-5 w-16 rounded-full" />
        </ShimmerBox>
      ))}
    </div>
  );
}

export function NeedsYouListSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
}: {
  delayMs?: number;
  phone?: boolean;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(3, phone);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="flex flex-col gap-4 pb-8"
    >
      <span className="sr-only">Loading Needs you…</span>
      <section className="flex flex-col gap-3">
        <div className="flex h-5 items-center gap-2">
          <Bone className="size-4 rounded-full" />
          <Bone className="h-4 w-36" />
        </div>
        <div className="flex flex-col gap-3" data-list="cards">
          {[0, 1, 2].map((i) => (
            <Card key={i} data-skeleton-row="" className="gap-3 py-4">
              <CardHeader className="px-5">
                <ShimmerBox live={live.has(i)} className="flex flex-col gap-2 rounded-md">
                  <div className="flex items-center gap-2">
                    <Bone className="h-5 w-24 rounded-full" />
                    <Bone className="h-3.5 w-16" />
                  </div>
                  <Bone className="h-5 w-4/5" />
                </ShimmerBox>
              </CardHeader>
              <CardContent className="grid gap-2.5 px-5">
                <ShimmerBox live={live.has(i)} className="grid gap-2 rounded-md">
                  <Bone className="h-3.5 w-full" />
                  <Bone className="h-3.5 w-3/4" />
                  <div className="grid gap-2 pt-1">
                    <Bone className="h-10 w-full rounded-md" />
                    <Bone className="h-10 w-full rounded-md" />
                  </div>
                </ShimmerBox>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}

export function NeedsRailRowsSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
  maxSheens,
  nested = false,
}: {
  delayMs?: number;
  phone?: boolean;
  maxSheens?: number;
  nested?: boolean;
}) {
  const { show } = useSkeletonDelay(!nested, delayMs);
  const live = pickSkeletonSheenIndices(maxSheens ?? 3, phone);
  return (
    <div
      role={nested ? undefined : "status"}
      aria-busy={nested ? undefined : "true"}
      data-skeleton-group={!nested && show ? "" : undefined}
      data-skeleton-waiting={!nested && !show ? "" : undefined}
      className="flex min-w-0 flex-col gap-2"
    >
      <span className="sr-only">Loading Needs you…</span>
      <div className="p-rail-chips">
        <Bone className="h-6 w-12 rounded-full" />
        <Bone className="h-6 w-16 rounded-full" />
        <Bone className="h-6 w-16 rounded-full" />
      </div>
      <div className="p-grp-list">
        <div className="p-grp">
          <ShimmerBox live={live.has(0)} className="flex min-h-[40px] items-center justify-between gap-2 px-0.5 py-2">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <Bone className="h-3.5 w-3/5" />
              <Bone className="h-3 w-2/5" />
            </div>
            <Bone className="h-5 w-8 rounded-full" />
          </ShimmerBox>
          <div className="p-grp-items">
            {[0, 1].map((i) => (
              <ShimmerBox
                key={i}
                live={live.has(i + 1)}
                data-skeleton-row=""
                className="p-rail-ask"
              >
                <div className="p-rail-ask-body">
                  <Bone className="h-3 w-2/5" />
                  <Bone className="mt-1 h-4 w-11/12" />
                  <Bone className="mt-0.5 h-3.5 w-3/4" />
                </div>
                <Bone className="h-6 w-16 rounded-md" />
              </ShimmerBox>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function RailActivityRowsSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
  rows = 2,
  maxSheens,
  nested = false,
}: {
  delayMs?: number;
  phone?: boolean;
  rows?: number;
  maxSheens?: number;
  nested?: boolean;
}) {
  const { show } = useSkeletonDelay(!nested, delayMs);
  const live = pickSkeletonSheenIndices(maxSheens ?? rows, phone);
  return (
    <div
      role={nested ? undefined : "status"}
      aria-busy={nested ? undefined : "true"}
      data-skeleton-group={!nested && show ? "" : undefined}
      data-skeleton-waiting={!nested && !show ? "" : undefined}
      className="flex flex-col"
    >
      <span className="sr-only">Loading…</span>
      {Array.from({ length: rows }, (_, i) => (
        <ShimmerBox key={i} live={live.has(i)} className="p-motion-row">
          <Bone className="size-6 rounded-md" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <Bone className="h-3.5 w-3/4" />
            <Bone className="h-3 w-1/2" />
          </div>
          <Bone className="h-5 w-14 rounded-full" />
        </ShimmerBox>
      ))}
    </div>
  );
}

export function ChatLogSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
}: {
  delayMs?: number;
  phone?: boolean;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(3, phone);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="flex min-w-0 flex-col gap-3 p-3"
    >
      <span className="sr-only">Loading messages…</span>
      {[
        { mine: true, w1: "w-3/4", w2: "w-1/2" },
        { mine: false, w1: "w-4/5", w2: "w-2/3" },
        { mine: true, w1: "w-2/3", w2: "w-2/5" },
      ].map((m, i) => (
        <div key={i} className={cn("flex flex-col gap-1", m.mine ? "items-end" : "items-start")}>
          <ShimmerBox
            live={live.has(i)}
            data-skeleton-row=""
            className="flex w-4/5 max-w-[280px] flex-col gap-1.5 rounded-lg border px-3 py-2.5"
          >
            <Bone className={cn("h-3.5", m.w1)} />
            <Bone className={cn("h-3.5", m.w2)} />
          </ShimmerBox>
          <Bone className="h-3 w-20" />
        </div>
      ))}
    </div>
  );
}

export function ExtraSheetSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
}: {
  delayMs?: number;
  phone?: boolean;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(3, phone);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="flex flex-col gap-3"
    >
      <span className="sr-only">Loading…</span>
      {[0, 1, 2].map((i) => (
        <ShimmerBox key={i} live={live.has(i)} data-skeleton-row="" className="flex flex-col gap-1.5 border-b pb-3 last:border-b-0">
          <Bone className="h-3 w-24" />
          <Bone className="h-4 w-5/6" />
          <Bone className="h-3 w-36" />
        </ShimmerBox>
      ))}
    </div>
  );
}

export function ThreadFlowSkeleton({
  rows = 3,
  phone = false,
  delayMs = SKELETON_MOTION.delayMs,
}: {
  rows?: number;
  phone?: boolean;
  delayMs?: number;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const count = Math.max(1, Math.min(rows, 4));
  const live = pickSkeletonSheenIndices(count + 1, phone);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="tf-shell"
    >
      <span className="sr-only">Loading thread flow…</span>
      <div className="tf-lead-col">
        <ShimmerBox live={live.has(0)} className="tf-node" data-state="idle">
          <span className="tf-node-top">
            <span className="tf-node-head">
              <Bone className="size-2 rounded-full" />
              <Bone className="h-3.5 w-14" />
            </span>
          </span>
          <span className="tf-node-meta">
            <Bone className="h-5 w-16 rounded-full" />
          </span>
        </ShimmerBox>
      </div>
      <div className="tf-fan-col" aria-hidden="true" />
      <div className="tf-rows-wrap">
        <div className="tf-rows">
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="tf-row" data-no-out="true">
              <div className="tf-v-line">
                <span className="tf-v-elbow" aria-hidden="true" />
                <ShimmerBox live={live.has(i + 1)} data-skeleton-row="" className="tf-node flex-1" data-state="idle">
                  <span className="tf-node-top">
                    <span className="tf-node-head">
                      <Bone className="size-2 rounded-full" />
                      <Bone className="h-3.5 w-8" />
                      <Bone className="h-3.5 w-2/3" />
                    </span>
                    <span className="tf-state-col">
                      <Bone className="h-5 w-16 rounded-full" />
                    </span>
                  </span>
                  <span className="tf-node-meta">
                    <Bone className="h-4 w-20 rounded-full" />
                    <Bone className="h-4 w-16 rounded-full" />
                  </span>
                </ShimmerBox>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function WorkstreamRowsSkeleton({
  rows = 3,
  phone = false,
  delayMs = SKELETON_MOTION.delayMs,
}: {
  rows?: number;
  phone?: boolean;
  delayMs?: number;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const count = Math.max(1, Math.min(rows, 4));
  const live = pickSkeletonSheenIndices(count, phone);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="flex min-w-0 flex-col gap-1.5"
    >
      <span className="sr-only">Loading workstreams…</span>
      {Array.from({ length: count }, (_, i) => (
        <ShimmerBox key={i} live={live.has(i)} data-skeleton-row="" className="flex min-h-7 items-center gap-2 rounded-md px-1 py-1">
          <Bone className="h-5 w-16 rounded-full" />
          <Bone className="h-3.5 flex-1" />
          <Bone className="h-5 w-16 rounded-full" />
        </ShimmerBox>
      ))}
    </div>
  );
}

export function AlertRowsSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
  rows = 2,
}: {
  delayMs?: number;
  phone?: boolean;
  rows?: number;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(rows, phone);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="divide-y"
    >
      <span className="sr-only">Loading alerts…</span>
      {Array.from({ length: rows }, (_, i) => (
        <ShimmerBox key={i} live={live.has(i)} className="flex items-start gap-3 px-4 py-3">
          <Bone className={phone ? "size-6 rounded-full" : "size-8 rounded-full"} />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Bone className="h-3.5 w-40" />
            <Bone className="h-4 w-3/4" />
            <Bone className="h-3.5 w-11/12" />
          </div>
        </ShimmerBox>
      ))}
    </div>
  );
}

export function CosReplyRowsSkeleton({
  delayMs = SKELETON_MOTION.delayMs,
  phone = false,
}: {
  delayMs?: number;
  phone?: boolean;
}) {
  const { show } = useSkeletonDelay(true, delayMs);
  const live = pickSkeletonSheenIndices(2, phone);
  return (
    <div
      role="status"
      aria-busy="true"
      data-skeleton-group={show ? "" : undefined}
      data-skeleton-waiting={show ? undefined : ""}
      className="flex flex-col gap-2 py-1"
    >
      <span className="sr-only">Loading earlier messages…</span>
      {[0, 1].map((i) => (
        <ShimmerBox key={i} live={live.has(i)} className="flex flex-col gap-1 rounded-md">
          <Bone className="h-3 w-28" />
          <Bone className="h-8 w-4/5 rounded-lg" />
        </ShimmerBox>
      ))}
    </div>
  );
}
