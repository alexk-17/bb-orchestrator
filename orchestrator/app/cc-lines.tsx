// The command center's lines (2026-11-16, the v2 row), shared by the Projects row and the project page: the CSS and a
// wait line. Three type sizes (16 / 14 / 12), two weights (400 / 600), spacing in steps of 4, colour only on three dots:
// green (moving), red (blocked), amber (a wait older than 4 h). Every line starts on one left edge; dots hang in a 16 px
// gutter. 2026-11-17 (the shadcn pass): the dots are bb's success, destructive and warning tokens, and the tab's buttons,
// filters and confirm are app/ui's. On a narrow panel (a phone) every line wraps and nothing is cut; on a wide one a shortened line carries its
// full text as a title.
import { useRef, useState } from "react";
import { ChevronRight, Info } from "lucide-react";
import { styleHref } from "./style-href.ts";
import type { StaleReplyWait, SummaryWait } from "../contract.ts";
import { STALE_WAIT_RULE } from "../core/history.ts";
import { foldStaleWaits, waitLine } from "./command-center.ts";
import { FoldSection } from "./fold-section.tsx";
import { age } from "./lanes.ts";
import { useFoldPresence } from "./motion.ts";
import { FOLD_DEFAULT_LIMIT, useProjectFold } from "./pr-groups.ts";
import { RefText } from "./ref-text.tsx";
import { Button } from "./ui/button.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible.tsx";
import { cx } from "./ui.tsx";

export const ccCss = /* css */ `
[data-orch] .orch-cc {
  --cc-moving: var(--success);
  --cc-blocked: var(--destructive);
  --cc-old: var(--warning);
  --cc-edge: color-mix(in srgb, var(--foreground) 16%, transparent);
  container: orchcc / inline-size;
  font-size: 14px; line-height: 20px; font-weight: 400;
}
[data-orch] .orch-cc * { box-sizing: border-box; }
[data-orch] .orch-cc b, [data-orch] .orch-cc strong { font-weight: 600; }
/* the tab's own buttons start bare; a shadcn one (data-slot, 2026-11-17) keeps its look */
[data-orch] .orch-cc button:where(:not([data-slot])) { font: inherit; color: inherit; background: none; border: 0; padding: 0; margin: 0; cursor: pointer; text-align: start; }
[data-orch] .orch-cc ul { list-style: none; margin: 0; padding: 0; }
[data-orch] .orch-cc .muted { color: var(--orch-muted); }
[data-orch] .orch-cc .small { font-size: 12px; line-height: 16px; }
[data-orch] .orch-cc .bar { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: baseline; color: var(--orch-muted); }
[data-orch] .orch-cc .bar .right { margin-left: auto; }
[data-orch] .orch-cc .standing { font-size: 12px; line-height: 16px; margin-bottom: 16px; }
[data-orch] .orch-cc .group-h { margin: 24px 0 0; padding-bottom: 8px; font-size: 12px; line-height: 16px; font-weight: 400; color: var(--orch-muted); border-bottom: 1px solid var(--orch-line); }
[data-orch] .orch-cc .proj { position: relative; padding-block: 16px; border-bottom: 1px solid var(--orch-line); display: flex; flex-direction: column; gap: 4px; cursor: pointer; }
[data-orch] .orch-cc .ln { display: flex; align-items: baseline; gap: 8px; padding-left: 16px; position: relative; min-width: 0; }
[data-orch] .orch-cc .ln .tx { flex: 0 1 auto; min-width: 0; max-width: 576px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-orch] .orch-cc .ln .tail { margin-left: auto; flex: none; color: var(--orch-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
[data-orch] .orch-cc .lead { color: var(--orch-muted); }
[data-orch] .orch-cc .dot { position: absolute; left: 0; top: 6px; width: 8px; height: 8px; border-radius: 50%; }
[data-orch] .orch-cc .dot.moving { background: var(--cc-moving); }
[data-orch] .orch-cc .dot.blocked { background: var(--cc-blocked); }
[data-orch] .orch-cc .dot.old { background: var(--cc-old); }
[data-orch] .orch-cc .dot.none { box-shadow: inset 0 0 0 1px var(--orch-muted); }
[data-orch] .orch-cc .proj.headed { flex-direction: row; gap: 8px; align-items: flex-start; }
[data-orch] .orch-cc .proj.headed > .body { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
[data-orch] .orch-cc .proj.headed > .face { flex: none; width: 32px; height: 24px; display: flex; justify-content: center; align-items: center; }
[data-orch] .orch-cc .proj.headed > .face button { display: inline-flex; }
[data-orch] .orch-cc .proj.headed { padding-left: 8px; }
/* no left bar on a loud row (2026-11-16, the owner: "remove the vertical line"): its pill or red dot says it */
[data-orch] .orch-cc .who { color: var(--orch-muted); margin-left: 8px; }
[data-orch] .orch-cc .title { font-size: 16px; line-height: 24px; }
[data-orch] .orch-cc .title .tx { max-width: none; flex: 1 1 auto; }
/* under the contentWidth setting a project's lines run as wide as the column, not 576 px */
[data-orch][data-content-width] .orch-cc .ln .tx { max-width: none; }
[data-orch] .orch-cc .name { font-weight: 600; }
[data-orch] .orch-cc .name:hover { text-decoration: underline; text-underline-offset: 4px; }
[data-orch] .orch-cc .now { margin-left: 8px; }
[data-orch] .orch-cc .acts { display: flex; gap: 4px; flex: none; font-size: 14px; line-height: 20px; align-self: center; }
[data-orch] .orch-cc .unread { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--orch-ink); margin-left: 4px; vertical-align: 1px; }
[data-orch] .orch-cc .warn { color: var(--orch-ink); font-weight: 600; }
[data-orch] .orch-cc .quiet .proj { padding-block: 8px; }
[data-orch] .orch-cc .quiet .title { font-size: 14px; line-height: 20px; }
[data-orch] .orch-cc .quiet .now { color: var(--orch-muted); }
@container orchcc (max-width: 640px) {
  [data-orch] .orch-cc .bar .right { margin-left: 0; flex-basis: 100%; }
  [data-orch] .orch-cc .ln { display: block; }
  [data-orch] .orch-cc .ln .tx { white-space: normal; overflow: visible; max-width: none; }
  [data-orch] .orch-cc .ln .tail { margin-left: 0; white-space: normal; }
  [data-orch] .orch-cc .ln .tail::before { content: " · "; }
  [data-orch] .orch-cc .title { display: flex; flex-wrap: wrap; gap: 0 8px; }
  [data-orch] .orch-cc .title .tx { flex: 1 1 100%; order: 2; }
  [data-orch] .orch-cc .title .name { display: block; padding-right: 48px; line-height: 32px; }
  [data-orch] .orch-cc .title .now { display: block; margin-left: 0; }
  [data-orch] .orch-cc .title .acts { position: absolute; right: 0; top: 16px; }
  [data-orch] .orch-cc .quiet .title .acts { top: 8px; }
}
`;

const OLD_TITLE = "waited on for more than 4 hours";
const SOURCE_TITLE = { lead: "lead said: from the lead's own status", live: "live: read from cards, mail and pull requests just now" } as const;

/** One "Waiting on" line: the amber dot when old, the words, then its age and source. */
export function WaitLineView({ w, now, cos }: { w: SummaryWait; now: number; cos: string }) {
  const l = waitLine(w, now, cos);
  const full = `Waiting on ${l.text}${l.note ? ` (${l.note})` : ""}`;
  return (
    <div className="ln" data-wait-line={w.kind} data-wait-source={w.source}>
      {l.old ? <i className="dot old" title={OLD_TITLE} /> : null}
      <span className="tx" title={full}>
        <span className="lead">Waiting on</span>{" "}
        <RefText text={l.text} exact={w.ref} />
        {l.note ? <b className="warn"> ({l.note})</b> : null}
      </span>
      <span className="tail" title={SOURCE_TITLE[l.source]}>
        {l.tail}
      </span>
    </div>
  );
}

function useStaleFold(projectSlug: string | undefined, id: string): [boolean, (next: boolean) => void] {
  const [local, setLocal] = useState(false);
  const [persisted, setPersisted] = useProjectFold(projectSlug ?? "", id, false);
  return projectSlug ? [persisted, setPersisted] : [local, setLocal];
}

function StaleWaitGroup({
  g,
  now,
  phone,
  btnCls,
  projectSlug,
}: {
  g: ReturnType<typeof foldStaleWaits>["visible"][number];
  now: number;
  phone: boolean;
  btnCls: string;
  projectSlug?: string;
}) {
  const [open, setOpen] = useStaleFold(projectSlug, `stale:${g.who}`);
  const foldRef = useRef<HTMLDivElement>(null);
  const fold = useFoldPresence(open, foldRef, { phone });
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div data-stale-wait-group={g.who} className="min-w-0">
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className={btnCls} data-stale-wait-toggle={g.who} title={STALE_WAIT_RULE}>
            <ChevronRight className="size-3.5 shrink-0" data-fold-chevron="" data-open={open ? "true" : "false"} aria-hidden />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{g.summary}</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums">{age(g.newest, now)}</span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent ref={foldRef} forceMount={fold.mounted || undefined} className="orch-fold-grid" data-fold-state={fold.phase}>
          {fold.mounted ? (
            <div className="orch-fold-inner">
              <ul className={phone ? "m-0 list-none divide-y border-t p-0" : "m-0 flex list-none flex-col gap-1 py-1 pl-6 pr-2"}>
                {g.items.map((it) => (
                  <li
                    key={it.id}
                    data-stale-wait-row={it.id}
                    data-wait-stale="true"
                    className={phone ? "flex min-w-0 items-baseline justify-between gap-2 px-4 py-2 text-xs text-muted-foreground" : "flex min-w-0 items-baseline justify-between gap-2 text-xs text-muted-foreground"}
                  >
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{it.label}</span>
                    <span className="shrink-0 whitespace-nowrap tabular-nums">
                      {age(it.since, now)}
                      {it.expired ? " · >7d" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

function StaleWaitMany({
  visible,
  visibleCount,
  now,
  phone,
  btnCls,
  projectSlug,
}: {
  visible: ReturnType<typeof foldStaleWaits>["visible"];
  visibleCount: number;
  now: number;
  phone: boolean;
  btnCls: string;
  projectSlug?: string;
}) {
  const [open, setOpen] = useStaleFold(projectSlug, "stale:all");
  const foldRef = useRef<HTMLDivElement>(null);
  const fold = useFoldPresence(open, foldRef, { phone });
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div data-stale-wait-many="" className="min-w-0">
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className={btnCls} data-stale-wait-many-toggle="" title={STALE_WAIT_RULE}>
            <ChevronRight className="size-3.5 shrink-0" data-fold-chevron="" data-open={open ? "true" : "false"} aria-hidden />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {visibleCount} older {visibleCount === 1 ? "message" : "messages"} across {visible.length} recipients, no reply
            </span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent ref={foldRef} forceMount={fold.mounted || undefined} className="orch-fold-grid" data-fold-state={fold.phase}>
          {fold.mounted ? (
            <div className="orch-fold-inner">
              <div className={phone ? "flex min-w-0 flex-col divide-y border-t" : "flex min-w-0 flex-col gap-1 pl-4"}>
                {visible.map((g) => (
                  <StaleWaitGroup key={g.who} g={g} now={now} phone={phone} btnCls={btnCls} projectSlug={projectSlug} />
                ))}
              </div>
            </div>
          ) : null}
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

function StaleWaitArchived({
  expiredOnly,
  archivedCount,
  now,
  phone,
  btnCls,
  projectSlug,
}: {
  expiredOnly: ReturnType<typeof foldStaleWaits>["expiredOnly"];
  archivedCount: number;
  now: number;
  phone: boolean;
  btnCls: string;
  projectSlug?: string;
}) {
  const [open, setOpen] = useStaleFold(projectSlug, "stale:archived");
  const foldRef = useRef<HTMLDivElement>(null);
  const fold = useFoldPresence(open, foldRef, { phone });
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div data-stale-wait-archived="">
        <CollapsibleTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className={btnCls} data-stale-wait-archived-toggle="" title={STALE_WAIT_RULE}>
            <ChevronRight className="size-3.5 shrink-0" data-fold-chevron="" data-open={open ? "true" : "false"} aria-hidden />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {archivedCount} older {archivedCount === 1 ? "message" : "messages"} (&gt;7d), no reply
            </span>
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent ref={foldRef} forceMount={fold.mounted || undefined} className="orch-fold-grid" data-fold-state={fold.phase}>
          {fold.mounted ? (
            <div className="orch-fold-inner">
              <ul className={phone ? "m-0 list-none divide-y border-t p-0" : "m-0 flex list-none flex-col gap-1 py-1 pl-6 pr-2"}>
                {expiredOnly.flatMap((g) =>
                  g.items.map((it) => (
                    <li
                      key={it.id}
                      data-stale-wait-row={it.id}
                      data-wait-stale="true"
                      className={phone ? "flex min-w-0 items-baseline justify-between gap-2 px-4 py-2 text-xs text-muted-foreground" : "flex min-w-0 items-baseline justify-between gap-2 text-xs text-muted-foreground"}
                    >
                      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                        {g.displayWho}: {it.label}
                      </span>
                      <span className="shrink-0 whitespace-nowrap tabular-nums">{age(it.since, now)}</span>
                    </li>
                  )),
                )}
              </ul>
            </div>
          ) : null}
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

export function FoldedStaleWaits({
  staleWaits,
  now,
  cos,
  phone = false,
  projectSlug,
}: {
  staleWaits: readonly StaleReplyWait[] | undefined;
  now: number;
  cos: string;
  phone?: boolean;
  projectSlug?: string;
}) {
  const { visible, expiredOnly } = foldStaleWaits(staleWaits, cos);
  if (!visible.length && !expiredOnly.length) return null;
  const archivedCount = expiredOnly.reduce((n, g) => n + g.items.length, 0);
  const visibleCount = visible.reduce((n, g) => n + g.items.length, 0);
  const btnCls = phone
    ? "min-h-11 h-auto w-full max-w-full min-w-0 shrink justify-start gap-2 rounded-none px-4 py-2 text-start text-xs font-normal text-muted-foreground whitespace-normal"
    : "min-h-8 h-auto w-full max-w-full min-w-0 shrink justify-start gap-1.5 px-2 py-1.5 text-start text-xs font-normal text-muted-foreground whitespace-normal [@media(pointer:coarse)]:min-h-11";
  return (
    <div data-stale-waits="" className={phone ? "flex min-w-0 flex-col divide-y" : "flex min-w-0 flex-col gap-1"}>
      {visible.length > FOLD_DEFAULT_LIMIT ? (
        <StaleWaitMany visible={visible} visibleCount={visibleCount} now={now} phone={phone} btnCls={btnCls} projectSlug={projectSlug} />
      ) : (
        visible.map((g) => <StaleWaitGroup key={g.who} g={g} now={now} phone={phone} btnCls={btnCls} projectSlug={projectSlug} />)
      )}
      {expiredOnly.length ? (
        <StaleWaitArchived expiredOnly={expiredOnly} archivedCount={archivedCount} now={now} phone={phone} btnCls={btnCls} projectSlug={projectSlug} />
      ) : null}
    </div>
  );
}

export function StaleWaitRule() {
  return (
    <p className="m-0 flex min-w-0 items-start gap-1.5 pt-0.5 text-[11px] leading-4 text-muted-foreground" data-stale-wait-rule="" title={STALE_WAIT_RULE}>
      <Info className="mt-0.5 size-3 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{STALE_WAIT_RULE}</span>
    </p>
  );
}

export function AllWaits({
  waits,
  staleWaits,
  now,
  cos,
  showEmpty = false,
  projectSlug,
}: {
  waits: SummaryWait[];
  staleWaits?: readonly StaleReplyWait[];
  now: number;
  cos: string;
  showEmpty?: boolean;
  projectSlug?: string;
}) {
  const staleCount = staleWaits?.length ?? 0;
  const hasStale = staleCount > 0;
  if (!waits.length && !hasStale && !showEmpty) return null;
  const total = waits.length + staleCount;
  const subtitle = [waits.length > 0 ? `${waits.length} live` : null, staleCount > 0 ? `${staleCount} folded` : null].filter(Boolean).join(" · ");
  const body = () => (
    <div className="flex min-w-0 flex-col gap-1.5">
      {waits.length ? (
        <div className="flex min-w-0 flex-col gap-1">
          {waits.map((w, i) => (
            <WaitLineView key={`${w.kind}|${w.ref ?? i}`} w={w} now={now} cos={cos} />
          ))}
        </div>
      ) : !hasStale ? (
        <p className="m-0 text-xs text-muted-foreground" data-waits-empty="">
          Nothing waiting right now.
        </p>
      ) : null}
      <FoldedStaleWaits staleWaits={staleWaits} now={now} cos={cos} projectSlug={projectSlug} />
      <StaleWaitRule />
    </div>
  );
  if (projectSlug) {
    return (
      <div className="orch-cc min-w-0">
        <style href={styleHref("orch-cc", ccCss)} precedence="default">
          {ccCss}
        </style>
        <FoldSection
          variant="detail"
          projectSlug={projectSlug}
          sectionId="waits"
          title="Waiting on"
          count={total}
          subtitle={subtitle || undefined}
          data-all-waits={String(waits.length)}
        >
          {body}
        </FoldSection>
      </div>
    );
  }
  return (
    <section data-all-waits={waits.length} className={cx("orch-cc", "flex min-w-0 flex-col gap-1.5")}>
      <style href={styleHref("orch-cc", ccCss)} precedence="default">
        {ccCss}
      </style>
      {body()}
    </section>
  );
}
