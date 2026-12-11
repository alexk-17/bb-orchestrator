import { matchesAction } from "./action-cache.ts";
import { useActionDraft } from "./action-draft.ts";
import { ActionError, Sent } from "./action-feedback.tsx";
import { interactionItemId, type OwnerAsk } from "./owner-queue.ts";
import { DeliverableCard } from "./deliverables.tsx";
import { styleHref } from "./style-href.ts";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Markdown, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { cardAnswer, WRITES, type Card, type Deliverables, type NeedsYou, type Preset, type deferBody, type interactionAnswerBody, type returnBody, type secretBody } from "../contract.ts";
import { Blocks, untickedText } from "./blocks.tsx";
import { type Picks, picksFor, togglePick } from "./unticked.ts";
import { QuestionCard, ixKey } from "./question-card.tsx";
import { useProjectName } from "./identity.ts";
import { Details, META, MoreBody, OtherBox, Options, WHEN, answerCss } from "./answer-ui.tsx";
import { cardBlockOrder, sameText } from "./less-text.ts";
import type { Answers } from "../interactions.ts";
import type { z } from "zod";
import { ARM_MS, armedAll, cardsIn, flushArmingOnInput, fold, framePass, onScrollWithin, type Seen } from "./gate.ts";
import { pickedOption, say, useKeys } from "./key-state.ts";
import { keyRowData } from "./answer-option.ts";
import { useViewKeys } from "./key-view.ts";
import { changed, gate, gone, pruneGone, useGate, write, type Hide, type WriteKind } from "./store.ts";
import { KIND_TONES, css } from "./palette.ts";
import { ACCENT, accentTone, accentVars } from "./accent.ts";
import { ChevronDown, ChevronRight, CircleAlert, CircleCheck, Clock, PenLine } from "lucide-react";
import { Badge } from "./ui/badge.tsx";
import { Card as Frame } from "./ui/card.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu.tsx";
import { Item, ItemGroup } from "./ui/item.tsx";
import { cn } from "./ui/utils.ts";
import { useTouchPhone } from "./phone.ts";
import { AgentFace, type Face } from "./face.tsx";
import { Btn, EmptyState, Kind, ReadState, Section, Tag, Who, ago, when } from "./ui.tsx";
import { NeedsYouListSkeleton } from "./skeletons.tsx";
import { useSkeletonDelay } from "./motion.ts";
import { OwnerActionList } from "./owner-actions.tsx";

/** The device's zone, which the server works the defer presets out in. One value, so every read shares a cache entry. */
export const ZONE: string = (() => {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return z && z.length <= 64 ? z : "UTC";
  } catch {
    return "UTC";
  }
})();

export function via(): "phone" | "desktop" {
  try {
    return window.matchMedia("(pointer: coarse)").matches ? "phone" : "desktop";
  } catch {
    return "desktop";
  }
}

export type List = "cards" | "deferred";

function visible(v: NeedsYou): NeedsYou {
  if (gone.size === 0) return v;
  const keep = (list: List) => (c: Card) => {
    const h = gone.get(`${c.id}@${c.rev}`);
    return !h || (h !== "both" && h !== list);
  };
  return { ...v, cards: v.cards.filter(keep("cards")), deferred: v.deferred.filter(keep("deferred")), interactions: v.interactions.filter((i) => !gone.has(`${ixKey(i)}@0`)) };
}

// at load, so it runs before any key or press handler the page adds later
if (typeof window !== "undefined") flushArmingOnInput(window);

export function useArming(root: RefObject<HTMLElement | null>, enabled = true) {
  const seen = useRef(new Map<string, Seen[]>());
  const [, setTick] = useState(0);
  const rerender = useCallback(() => setTick((t) => t + 1), []);
  const measure = useCallback((): boolean => {
    const el = root.current;
    if (!enabled || !el || gate.lock) return false;
    const { next, restarted } = fold(seen.current, cardsIn(el), performance.now());
    seen.current = next;
    return restarted;
  }, [enabled, root]);
  const pass = useRef<ReturnType<typeof framePass> | null>(null);
  pass.current ??= framePass(() => {
    if (measure()) flushSync(rerender);
  }, { request: (cb) => requestAnimationFrame(cb), cancel: (id) => cancelAnimationFrame(id) });
  useLayoutEffect(() => {
    pass.current?.mark();
  });
  useEffect(() => () => pass.current?.dispose(), []);
  // a card above growing or shrinking (a note opened, text wrapping) moves the ones below without a render here
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (measure()) rerender();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure, rerender, root]);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    // clocks only, no render per scrolled frame: a click measures again before it counts
    return onScrollWithin(el, () => void measure());
  }, [measure, root]);
  useEffect(() => {
    const now = performance.now();
    let next = Number.POSITIVE_INFINITY;
    for (const copies of seen.current.values()) for (const s of copies) if (s.at + ARM_MS > now) next = Math.min(next, s.at + ARM_MS);
    if (next === Number.POSITIVE_INFINITY) return;
    const t = setTimeout(rerender, next - now + 5);
    return () => clearTimeout(t);
  });
  return {
    isArmed: (id: string, rev: number) => armedAll(seen.current.get(id), rev, performance.now()),
    /** For a click: measured again first, so a move not yet seen still drops it. */
    check: (id: string, rev: number) => {
      if (measure()) rerender();
      return armedAll(seen.current.get(id), rev, performance.now());
    },
  };
}

export type Act = {
  answer: (card: Card, list: List, option: string | null, note: string) => void;
  defer: (card: Card, preset: Preset["id"]) => void;
  bringBack: (card: Card) => void;
  /** A code pasted into a login block: it goes to the asker as a file path, never into the decision. */
  secret: (card: Card, list: List, value: string) => void;
};

export function CardView({ card, list, presets, isArmed, act, mon, monType = null }: { card: Card; list: List; presets: Preset[]; isArmed: boolean; act: Act; mon: Face | null; monType?: string | null }) {
  const projectName = useProjectName();
  const phone = useTouchPhone();
  const slot = `card:${card.id}@${card.rev}`;
  const [note, setNote] = useActionDraft(slot + ":note", "");
  // kept for the revision they were picked on (app/unticked.ts): a revision may reorder or replace the list's items
  const [picks, setPicks] = useActionDraft<Picks>(slot + ":picks", () => ({ revised: card.revised ?? 0, off: new Map() }));
  const unticked = picksFor(picks, card.revised);
  const toggle = (block: number, item: number) => setPicks((p) => togglePick(p, card.revised, block, item));
  const withLists = (n: string) => [n.trim(), untickedText(card.blocks, unticked)].filter(Boolean).join("\n\n");
  const order = cardBlockOrder(card.blocks);
  useKeys();
  // the answer a number key picked, waiting for Enter (keys.ts); a card that changed rev starts without one
  const picked = pickedOption(card.id, card.rev);

  const lock = gate.lock;
  const busy = lock !== null; // a write anywhere on the page turns every write off
  const mine = lock && lock.cardId === card.id && lock.ok !== false ? lock : null;
  const state = mine?.kind === "answer" ? "answered" : mine?.kind === "defer" || card.deferred ? "deferred" : "open";
  const mark = mine?.kind === "answer" ? "Answered ✓" : mine?.kind === "defer" ? "Deferred" : mine?.kind === "return" ? "Bringing back" : null;
  const markColor = mine ? css(KIND_TONES[mine.kind === "answer" ? "done" : mine.kind === "defer" ? "deferred" : "asked"]) : undefined;
  // notices change the card's height, so they show only while nothing holds the page
  const matchesError = gate.error?.where === card.id && (gate.error.rev === undefined || gate.error.rev === card.rev);
  const notice = busy ? null : (changed.get(card.id) ?? (matchesError ? gate.error!.message : null));

  const footer =
    list === "deferred" ? (
      <Btn data-return="" className={phone ? "h-11" : undefined} disabled={busy} onClick={() => act.bringBack(card)}>
        Bring back
      </Btn>
    ) : presets.length > 0 ? (
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          {phone ? (
            <Btn tone="ghost" className="relative z-10 -my-2.5 -mr-2 size-11 shrink-0 text-muted-foreground" data-defer="" aria-label="Defer" title="Defer" disabled={busy} icon={<Clock aria-hidden />} />
          ) : (
            <Btn tone="ghost" data-defer="" disabled={busy}>
              Defer
              <ChevronDown aria-hidden />
            </Btn>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label="Defer until">
          {presets.map((p) => (
            <DropdownMenuItem key={p.id} disabled={busy} data-preset={p.id} onSelect={() => act.defer(card, p.id)}>
              {p.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    ) : null;

  const [moreOpen, setMoreOpen] = useActionDraft(slot + ":more", false);
  const hasMore = !!card.context || order.more.length > 0;
  const [otherOpen, setOtherOpen] = useActionDraft(slot + ":other", false);
  const otherWrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (otherOpen) otherWrap.current?.querySelector("textarea")?.focus();
  }, [otherOpen]);
  const showOther = card.allowText && (!phone || otherOpen || note !== "");
  const time = (
    // one fixed slot: the mark replaces the time, so marking moves nothing (on a phone, at the end of the meta line)
    <span data-mark={mark ? "" : undefined} className={cn(WHEN, "ml-auto", phone && "w-20", mark && "font-medium")} style={{ color: markColor }}>
      {mark ?? (phone ? ago(Date.parse(card.askedAt), Date.now()) : when(card.askedAt))}
    </span>
  );
  const details =
    hasMore ? (
      <Details markdown={card.context ?? ""}>
        <Blocks blocks={card.blocks} prs={card.prs} prSize={card.prSize ?? null} only={order.more} />
      </Details>
    ) : null;

  if (matchesAction(lock?.action, card.id, card.rev)) return <Sent />;
  return (
    <Frame role="article" data-card={card.id} data-rev={card.rev} {...keyRowData(card.id, card.id)} data-asker={card.asker} data-state={state} data-accent={monType ?? undefined} aria-busy={busy || undefined} className={cn("gap-0 p-4", mine && "opacity-80")} style={accentVars(monType)}>
          <header className={cn("flex flex-wrap items-start", phone ? "gap-2" : "gap-3")}>
            <AgentFace face={mon} address={card.origin} size={phone ? 20 : 28} />
            <div className={cn("min-w-0 flex-[1_1_12rem]", phone && hasMore && "cursor-pointer")} onClick={phone && hasMore ? (e) => ((e.target as HTMLElement).closest("button, a") ? undefined : setMoreOpen((o) => !o)) : undefined}>
              <h4 className="m-0 text-sm leading-5 font-semibold [overflow-wrap:anywhere]">{card.title}</h4>
              <p className={META}>
                <span className="max-w-full truncate" title={card.project ? projectName(card.project) : undefined} style={accentTone(monType) ? { color: ACCENT, fontWeight: 600 } : undefined}>{card.project ? projectName(card.project) : "no project"}</span>
                <span aria-hidden data-origin-lead={card.origin === `lead:${card.project}` && card.asker === card.origin ? "" : undefined}>·</span>
                <span className="orch-mono max-w-full truncate" title={card.origin} data-origin-lead={card.origin === `lead:${card.project}` && card.asker === card.origin ? "" : undefined}>{card.origin}</span>
                {card.asker !== card.origin ? (
                  <>
                    <span aria-hidden>via</span>
                    <span className="orch-mono max-w-full truncate" title={card.asker}>{card.asker}</span>
                  </>
                ) : null}
                {card.escalated ? (
                  <Kind of="escalated" group="deferred" data-escalated="">
                    CoS didn't triage
                  </Kind>
                ) : null}
                {card.merge ? (
                  <Kind of="merge" data-merge="">
                    Merge
                  </Kind>
                ) : null}
                {card.revised ? (
                  <Badge variant="outline" className="bg-muted text-muted-foreground" data-revised="" title="Its asker revised it">
                    rev {card.revised + 1}
                  </Badge>
                ) : null}
                {card.returnedAt ? <Tag>Back</Tag> : null}
                {card.queued ? <Tag data-queued="">{`+${card.queued} next from ${card.asker}`}</Tag> : null}
                {list === "deferred" ? <Tag>{card.deferredUntil ? `Deferred until ${when(card.deferredUntil)}` : "Deferred until you bring it back"}</Tag> : null}
                {phone ? time : null}
                {phone && hasMore ? (
                  <Btn tone="ghost" size="sm" className="relative z-10 -my-3 -mr-2 size-11 shrink-0 text-muted-foreground" data-more="" aria-label={moreOpen ? "Less" : "More"} aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)} icon={<ChevronRight className={cn("transition-transform", moreOpen && "rotate-90")} aria-hidden />} />
                ) : null}
              </p>
            </div>
            {phone ? (list === "deferred" ? null : footer) : time}
          </header>
          {matchesError && gate.error?.retry ? (
            <ActionError id={card.id} rev={card.rev} />
          ) : notice ? (
            <p role="status" data-notice="" className="orch-danger m-0 mt-2 text-xs">
              {notice}
            </p>
          ) : null}
          <Blocks blocks={card.blocks} prs={card.prs} prSize={card.prSize ?? null} only={order.lead} />
          {phone && sameText(card.question, card.title) ? null : (
            <p data-question-text="" className="m-0 mt-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
              {card.question}
            </p>
          )}
          {card.scopingDone ? (
            <div data-scoping-done="" className="mt-2 rounded-md border p-3 text-sm">
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <Markdown content={card.scopingDone.summary} />
              </div>
              <p className="m-0 mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                Written in <span className="orch-mono">{card.scopingDone.projectMd}</span>
              </p>
            </div>
          ) : null}
          {order.line ? (
            <p data-card-line="" className="m-0 mt-1 truncate text-sm text-muted-foreground" title={order.line}>
              {order.line}
            </p>
          ) : null}
          {phone ? (
            hasMore && moreOpen ? (
              <div className="mt-2" data-context="" data-open="">
                <MoreBody markdown={card.context ?? ""}>
                  <Blocks blocks={card.blocks} prs={card.prs} prSize={card.prSize ?? null} only={order.more} />
                </MoreBody>
              </div>
            ) : null
          ) : (
            details
          )}
          <Blocks blocks={card.blocks} prs={card.prs} busy={busy} draftKey={slot} onPaste={(v) => act.secret(card, list, v)} unticked={unticked} onToggle={toggle} only={order.after} />

          <Options
            disabled={busy}
            options={card.options.map((o) => ({
              key: o.id,
              label: o.label,
              detail: o.detail,
              recommended: o.recommended,
              pressed: picked ? picked === o.id : undefined,
              data: { "data-recommended": o.recommended ? "true" : undefined },
              answer: { option: o.id, armed: isArmed },
              onPick: () => act.answer(card, list, o.id, withLists(note)),
            }))}
            tall={phone}
            extra={
              phone && ((card.allowText && !showOther) || list === "deferred") ? (
                <>
                  {card.allowText && !showOther ? (
                    <Btn tone="ghost" className="h-11 gap-1 px-1.5 text-muted-foreground" data-other-open="" onClick={() => setOtherOpen(true)} icon={<PenLine aria-hidden />}>
                      Other
                    </Btn>
                  ) : null}
                  {list === "deferred" ? footer : null}
                </>
              ) : undefined
            }
          />

          {showOther ? (
            phone ? (
              <div ref={otherWrap} data-other="">
                <OtherBox value={note} onChange={setNote} disabled={busy} onSend={() => act.answer(card, list, null, withLists(note))} placeholder="Other: your own answer, or a note to go with an option. ⌘↵ sends" />
              </div>
            ) : (
              <OtherBox
                value={note}
                onChange={setNote}
                disabled={busy}
                onSend={() => act.answer(card, list, null, withLists(note))}
                placeholder="Other: your own answer, or a note to go with an option. ⌘↵ sends"
              />
            )
          ) : null}

          {phone ? null : (
            <footer className="mt-2 flex items-center gap-2">
              <span className="ml-auto" />
              {footer}
            </footer>
          )}
    </Frame>
  );
}

export function cardActions(arming: ReturnType<typeof useArming>, refetchAll: () => void): Act {
  const send = (card: Card, kind: WriteKind, hide: Hide, path: string, body: unknown) => {
    if (gate.lock) return;
    if (kind !== "return" && !arming.check(card.id, card.rev)) return;
    void write(path, body, { card: { id: card.id, rev: card.rev, hide }, kind, project: card.project, after: refetchAll });
  };
  return {
    answer(card, _list, option, note) {
      const body = cardAnswer(card, option, note.trim() ? note : null, via());
      send(card, "answer", "both", WRITES.answer, body);
    },
    defer(card, preset) {
      const body: z.input<typeof deferBody> = { id: card.id, rev: card.rev, preset, zone: ZONE, via: via() };
      send(card, "defer", "cards", WRITES.defer, body);
    },
    secret(card, _list, value) {
      const body: z.input<typeof secretBody> = { id: card.id, rev: card.rev, value, via: via() };
      send(card, "answer", "both", WRITES.secret, body);
    },
    bringBack(card) {
      const body: z.input<typeof returnBody> = { id: card.id, rev: card.rev };
      send(card, "return", "deferred", WRITES.return, body);
    },
  };
}

export function OwnerProof({ proof, arming, refetchAll, dock = false, onDone }: {
  proof: Deliverables[number];
  arming: ReturnType<typeof useArming>;
  refetchAll: () => void;
  dock?: boolean;
  onDone?: () => void;
}) {
  return (
    <fieldset className={cn("m-0 min-w-0 border-0 p-0", dock && "flex min-h-0 flex-1 flex-col")} data-card={proof.id} data-rev={proof.rev}
      disabled={!arming.isArmed(proof.id, proof.rev)}
      onClickCapture={(e) => { if (!arming.check(proof.id, proof.rev)) { e.preventDefault(); e.stopPropagation(); } }}>
      <DeliverableCard d={proof} outputs={[]} outputsAfter={refetchAll} refetchAll={refetchAll} dock={dock} onDone={onDone} />
    </fieldset>
  );
}

export function OwnerInteraction({ prompt: i, arming, refetchAll, mon = null }: {
  prompt: NeedsYou["interactions"][number];
  arming: ReturnType<typeof useArming>;
  refetchAll: () => void;
  mon?: Face | null;
}) {
  const navigate = useBbNavigate();
  const answer = (answers: Answers) => {
    if (gate.lock) return;
    const key = ixKey(i);
    if (!arming.check(key, 0)) return;
    const body: z.input<typeof interactionAnswerBody> = { threadId: i.threadId, interactionId: i.id, answers };
    void write(WRITES.interactionAnswer, body, { card: { id: key, rev: 0, hide: "both" }, kind: "answer", where: interactionItemId(i), project: i.address.split(":")[1], after: refetchAll });
  };
  if (matchesAction(gate.lock?.action, ixKey(i))) return <Sent />;
  return i.questions.length ? (
    <>
      <ActionError id={ixKey(i)} />
      <QuestionCard ix={i} isArmed={arming.isArmed(ixKey(i), 0)} mon={mon} onSend={answer} onOpen={() => navigate.toThread(i.threadId)} />
    </>
  ) : (
    <Btn onClick={() => navigate.toThread(i.threadId)}>Open thread · {i.title}</Btn>
  );
}

type Query = { data: NeedsYou | undefined; error: { message: string } | null; refetch: () => Promise<void> };

export function NeedsYouView({ queue, q, refetchAll, mons, threads, accents }: { queue: OwnerAsk[]; q: Query; refetchAll: () => void; mons: ReadonlyMap<string, Face>; threads: ReadonlyMap<string, string>; accents?: ReadonlyMap<string, string | null> }) {
  useGate();
  const navigate = useBbNavigate();
  const projectName = useProjectName();
  const phone = useTouchPhone();
  const live = q.data;
  // no reflow under a pressed pointer or while a write holds the page: draw what was drawn last
  const frozen = gate.pointerDown || gate.lock !== null;
  const last = useRef<NeedsYou | undefined>(undefined);
  const lastQueue = useRef(queue);
  const shownQueue = frozen ? lastQueue.current : queue;
  const view = frozen && last.current ? last.current : live ? visible(live) : undefined;
  useLayoutEffect(() => {
    last.current = view;
    lastQueue.current = shownQueue;
  });
  useEffect(() => {
    if (live) pruneGone(new Set([...live.cards.map((c) => `${c.id}@${c.rev}`), ...live.interactions.map((i) => `${ixKey(i)}@0`)]), new Set(live.deferred.map((c) => `${c.id}@${c.rev}`)));
  }, [live]);

  const root = useRef<HTMLDivElement>(null);
  const arming = useArming(root);
  useViewKeys((a, row) => {
    if (a.t === "open" && row) {
      const thread = row.dataset.thread ?? threads.get(row.dataset.asker ?? "");
      if (thread) navigate.toThread(thread);
      else say("No thread to open for this card");
      return true;
    }
    if (a.t === "approve") {
      say("A closes a deliverable: use it in Deliverables");
      return true;
    }
    return false;
  });

  const act = cardActions(arming, refetchAll);
  const { reveal } = useSkeletonDelay(!view && !q.error);

  if (!view) {
    return (
      <div ref={root}>
        {q.error ? <ReadState q={q} what="Needs you" /> : <NeedsYouListSkeleton phone={phone} />}
      </div>
    );
  }

  const n = queue.length;
  const questions = view.interactions.filter((i) => i.questions.length > 0);
  const prompts = view.interactions.filter((i) => i.questions.length === 0);
  return (
    <div ref={root} className="flex flex-col gap-4 pb-8" data-skeleton-reveal={reveal ? "" : undefined}>
      <style href={styleHref("orch-answer", answerCss)} precedence="default">
        {answerCss}
      </style>
      <section className="flex flex-col gap-3" aria-label="Needs you">
        {n > 0 ? (
          <h3 className={phone && !q.error ? "sr-only" : "m-0 flex items-center gap-2 text-sm font-semibold"}>
            <CircleAlert className="size-4 text-(--warning-text)" aria-hidden />
            <span data-count={String(n)}>{`${n} ${n === 1 ? "needs" : "need"} your input`}</span>
            {q.error ? <span className="orch-danger ml-auto text-xs font-normal">Stale: {q.error.message}</span> : null}
          </h3>
        ) : (
          <EmptyState title={<span data-count="0">All caught up</span>} text="Nothing waiting on you – new decisions show up here." icon={<CircleCheck />} action={q.error ? <span className="orch-danger text-xs">Stale: {q.error.message}</span> : undefined} />
        )}
        <div className="flex flex-col gap-3" data-list="cards">
          {view.cards.map((c) => (
            <CardView key={c.id} card={c} list="cards" presets={view.presets} isArmed={arming.isArmed(c.id, c.rev)} act={act} mon={mons.get(c.origin) ?? null} monType={c.project ? (accents?.get(c.project) ?? null) : null} />
          ))}
          {questions.map((i) => (
            <OwnerInteraction key={i.id} prompt={i} arming={arming} refetchAll={refetchAll} mon={mons.get(i.address) ?? null} />
          ))}
          {view.cards.length + questions.length === 0 && prompts.length > 0 ? <p className="m-0 text-sm text-muted-foreground">No cards to answer: the threads below wait on you.</p> : null}
        </div>
      </section>

      <OwnerActionList actions={view.actions ?? []} check={arming.check} isArmed={arming.isArmed} refetch={refetchAll} />

      {prompts.length > 0 ? (
        <Section title="Waiting on an agent" count={prompts.length}>
          <ItemGroup className="divide-y">
            {prompts.map((i) => (
              <div key={i.id} role="listitem" data-interaction={i.threadId}>
                <Btn tone="ghost" className="h-auto min-h-9 w-full flex-wrap justify-start gap-x-3 gap-y-1 px-1 py-2 text-left font-normal" onClick={() => navigate.toThread(i.threadId)} title={i.threadId}>
                  <Who address={i.address} nowrap />
                  <span className="min-w-0 flex-1 truncate">{i.title}</span>
                  <Tag>{i.kind}</Tag>
                  {i.since ? <span className="text-xs text-muted-foreground">{when(i.since)}</span> : null}
                </Btn>
              </div>
            ))}
          </ItemGroup>
        </Section>
      ) : null}

      {view.triaging.length > 0 ? (
        <Section title="Being triaged by the CoS" count={view.triaging.length}>
          <ItemGroup className="divide-y">
            {view.triaging.map((t) => (
              <Item key={t.id} role="listitem" size="sm" data-triaging={t.id} className="gap-x-3 gap-y-1 rounded-none px-0 py-2">
                <Kind of="open">triaging</Kind>
                <span className="min-w-0 flex-1">{t.title}</span>
                <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                  {t.project ? projectName(t.project) : "no project"} · <Who address={t.origin} nowrap />
                </span>
                <span className="text-xs text-muted-foreground">due {when(t.dueAt)}</span>
              </Item>
            ))}
          </ItemGroup>
        </Section>
      ) : null}

      {view.deferred.length > 0 ? (
        <section className="flex flex-col gap-3" aria-label="Deferred">
          <h3 className="m-0 flex items-center gap-2 text-sm font-semibold">
            Deferred
            <Tag>{view.deferred.length}</Tag>
          </h3>
          <div className="flex flex-col gap-3" data-list="deferred">
            {view.deferred.map((c) => (
              <CardView key={c.id} card={c} list="deferred" presets={view.presets} isArmed={arming.isArmed(c.id, c.rev)} act={act} mon={mons.get(c.origin) ?? null} monType={c.project ? (accents?.get(c.project) ?? null) : null} />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
