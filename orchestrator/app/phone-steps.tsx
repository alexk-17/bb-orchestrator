import { matchesAction } from "./action-cache.ts";
import { useActionDraft } from "./action-draft.ts";
import { ActionError, Sent } from "./action-feedback.tsx";
import { memo, useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { Markdown, useBbNavigate } from "@get-bb/plugin-sdk/app";
import type { z } from "zod";
import { ChevronDown, ChevronLeft, Clock, X } from "lucide-react";
import { WRITES, type Card, type Deliverables, type Preset, type approveBody, type requestChangesBody } from "../contract.ts";
import type { OwnerItem } from "./owner-queue.ts";
import { Blocks, untickedText } from "./blocks.tsx";
import { MoreBody, OtherBox, Options } from "./answer-ui.tsx";
import { cardBlockOrder, lessText, sameText } from "./less-text.ts";
import { type Picks, picksFor, togglePick } from "./unticked.ts";
import { cardActions, OwnerInteraction, useArming } from "./needs-you.tsx";
import { OwnerActionRow } from "./owner-actions.tsx";
import { ixKey } from "./question-card.tsx";
import { ProofView, Settled, StateChip, History, useWhole } from "./deliverables.tsx";
import { FlatBlocks, GALLERY, Points } from "./visual-blocks.tsx";
import { CompactBar, ReplyField } from "./reply-composer.tsx";
import { ComposerDock } from "./composer-dock.tsx";
import { usePaneFits } from "./panes.tsx";
import { changed, gate, gone, useGate, write, type Lock } from "./store.ts";
import { FoldRow } from "./fold-row.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu.tsx";
import { Skeleton } from "./ui/skeleton.tsx";
import { cn } from "./ui/utils.ts";
import { Btn, Kind, PageError, Tag, ago, when } from "./ui.tsx";

type Proof = Deliverables[number];

export function StepHeader({ title, onBack, children }: { title: string; onBack?: () => void; children?: ReactNode }) {
  return (
    <header className={cn("sticky top-0 z-10 flex min-h-11 items-center gap-1 border-b bg-background px-1", !onBack && "pl-4")} data-step-header="">
      {onBack ? <Btn tone="ghost" className="size-11 shrink-0 text-muted-foreground" aria-label="Back" data-back="" onClick={onBack} icon={<ChevronLeft aria-hidden />} /> : null}
      <span className="min-w-0 flex-1 truncate text-sm font-semibold" data-step-title="">
        {title}
      </span>
      {children}
    </header>
  );
}

/** Back runs once the step's own write lands well; a failed one leaves the screen as it is. */
function useLanded(done: () => void, cardId?: string) {
  useGate();
  const [lock, setLock] = useState<Lock | null>(null);
  const fired = useRef(false);
  const landed = !!lock && lock.done && lock.ok === true;
  useEffect(() => {
    const now = gate.lock;
    if (cardId && now && now !== lock && (now.cardId === cardId || now.action?.id === cardId)) setLock(now);
  });
  useEffect(() => {
    if (landed && !fired.current) {
      fired.current = true;
      done();
    }
  }, [landed, done]);
  const track = (start: () => void) => {
    const before = gate.lock;
    start();
    if (gate.lock && gate.lock !== before) setLock(gate.lock);
  };
  return { lock, track, writing: !!lock && !lock.done };
}

function Meta({ children }: { children: ReactNode }) {
  return <p className="m-0 mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{children}</p>;
}

function AskNoteDock({ draftKey, noteRef, disabled, onSend }: { draftKey: string; noteRef: MutableRefObject<string>; disabled: boolean; onSend: (text: string) => void }) {
  const [note, setNote] = useActionDraft(draftKey, "");
  noteRef.current = note;
  const change = (v: string) => {
    noteRef.current = v;
    setNote(v);
  };
  return (
    <ComposerDock data-step-bar="" data-other="">
      <OtherBox value={note} onChange={change} disabled={disabled} onSend={() => onSend(note)} placeholder="Another answer, or a question…" />
    </ComposerDock>
  );
}

export function AskStep({ card, presets, arming, refetchAll, done, onBack, header = true }: { card: Card; presets: Preset[]; arming: ReturnType<typeof useArming>; refetchAll: () => void; done: () => void; onBack?: () => void; header?: boolean }) {
  const act = cardActions(arming, refetchAll);
  const { lock, track, writing } = useLanded(done, card.id);
  const slot = `card:${card.id}@${card.rev}`;
  const noteRef = useRef("");
  const [picked, setPicked] = useState<string | null>(null);
  const [picks, setPicks] = useActionDraft<Picks>(slot + ":picks", () => ({ revised: card.revised ?? 0, off: new Map() }));
  const unticked = picksFor(picks, card.revised);
  const toggle = (block: number, item: number) => setPicks((p) => togglePick(p, card.revised, block, item));
  const withLists = (n: string) => [n.trim(), untickedText(card.blocks, unticked)].filter(Boolean).join("\n\n");
  const order = cardBlockOrder(card.blocks);
  const shown = [...order.lead, ...order.after].sort((a, b) => a - b);
  const [moreOpen, setMoreOpen] = useActionDraft(slot + ":more", false);
  const busy = gate.lock !== null;
  const mine = lock && lock.ok !== false ? lock : null;
  const matchesError = gate.error?.where === card.id && (gate.error.rev === undefined || gate.error.rev === card.rev);
  const notice = busy ? null : (changed.get(card.id) ?? (matchesError ? gate.error!.message : null));
  const answer = (option: string | null, text: string) => {
    setPicked(option);
    track(() => act.answer(card, "cards", option, withLists(text)));
  };
  const hasMore = !!card.context || order.more.length > 0;
  if (matchesAction(gate.lock?.action, card.id, card.rev)) {
    return (
      <>
        {header ? <StepHeader title={card.project ?? "No project"} onBack={onBack} /> : null}
        <div className="px-4 pt-4">
          <Sent />
        </div>
      </>
    );
  }
  return (
    <>
      {header ? (
        <StepHeader title={card.project ?? "No project"} onBack={onBack}>
          {presets.length > 0 && !card.deferred ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Btn tone="ghost" className="size-11 shrink-0 text-muted-foreground" data-defer="" aria-label="Defer" title="Defer" disabled={busy} icon={<Clock aria-hidden />} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label="Defer until">
                {presets.map((p) => (
                  <DropdownMenuItem key={p.id} disabled={busy} data-preset={p.id} onSelect={() => track(() => act.defer(card, p.id))}>
                    {p.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </StepHeader>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto pb-6">
        <div className="px-4 pt-3">
          <h1 className="m-0 text-base leading-6 font-semibold [overflow-wrap:anywhere]">{card.title}</h1>
          <Meta>
            {card.escalated ? <Kind of="escalated" group="deferred" data-escalated="">CoS didn't triage</Kind> : null}
            {card.merge ? <Kind of="merge" data-merge="">Merge</Kind> : null}
            {card.revised ? <span data-revised="">rev {card.revised + 1} ·</span> : null}
            {card.returnedAt ? <Tag>Back</Tag> : null}
            {card.queued ? <Tag data-queued="">{`+${card.queued} next from ${card.asker}`}</Tag> : null}
            <span data-mark={mine ? "" : undefined} className={cn(mine && "font-medium text-foreground")}>
              {mine ? (mine.kind === "defer" ? "Deferred" : mine.done ? "Answered ✓" : "Sending…") : ago(Date.parse(card.askedAt), Date.now())}
            </span>
          </Meta>
          <ActionError id={card.id} rev={card.rev} />
          {notice && !(matchesError && gate.error?.retry) ? (
            <p role="status" data-notice="" className="orch-danger m-0 mt-2 text-xs">
              {notice}
            </p>
          ) : null}
          {sameText(card.question, card.title) ? null : (
            <p data-question-text="" className="m-0 mt-2.5 text-[15px] leading-[22px] whitespace-pre-wrap [overflow-wrap:anywhere]">
              {card.question}
            </p>
          )}
          {order.line ? (
            <p data-card-line="" className="m-0 mt-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
              {order.line}
            </p>
          ) : null}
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
        </div>
        <Options
          flat
          label="Answers"
          disabled={busy || !arming.isArmed(card.id, card.rev)}
          options={card.options.map((o) => ({
            key: o.id,
            label: o.recommended ? o.label.replace(/\s*\(recommended\)\s*$/i, "") : o.label,
            detail: o.detail,
            recommended: o.recommended,
            busy: writing && picked === o.id,
            data: { "data-recommended": o.recommended ? "true" : undefined },
            answer: { option: o.id, armed: arming.isArmed(card.id, card.rev) },
            onPick: () => answer(o.id, noteRef.current),
          }))}
        />
        <Blocks blocks={card.blocks} prs={card.prs} prSize={card.prSize ?? null} busy={busy} draftKey={slot} onPaste={(v) => track(() => act.secret(card, "cards", v))} unticked={unticked} onToggle={toggle} only={shown} />
        {hasMore ? (
          <div className="mt-3.5 border-y">
            <Btn tone="ghost" className="h-auto min-h-11 w-full justify-start gap-2 rounded-none px-4 py-3 font-medium" data-more="" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
              <span className="flex-1 text-start">More</span>
              <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", moreOpen && "rotate-180")} aria-hidden />
            </Btn>
          </div>
        ) : null}
        {hasMore && moreOpen ? (
          <section data-context="" data-open="" className="pb-3">
            {card.context ? (
              <div className="px-4 pt-3">
                <MoreBody markdown={card.context} />
              </div>
            ) : null}
            <Blocks blocks={card.blocks} prs={card.prs} prSize={card.prSize ?? null} only={order.more} />
          </section>
        ) : null}
      </div>
      {card.allowText ? (
        <AskNoteDock draftKey={slot + ":note"} noteRef={noteRef} disabled={busy || !arming.isArmed(card.id, card.rev)} onSend={(text) => answer(null, text)} />
      ) : null}
    </>
  );
}

const ProofBody = memo(function ProofBody({ d, proofId, showProject, extra }: { d: Proof; proofId: string; showProject: boolean; extra?: ReactNode }) {
  const latest = d.revisions.find((r) => r.rev === d.rev) ?? d.revisions[d.revisions.length - 1];
  const files = latest?.proof ?? [];
  const media = files.filter((p) => p.kind === "image" || p.kind === "video");
  const rest = files.filter((p) => p.kind !== "image" && p.kind !== "video");
  const short = latest ? lessText(latest) : null;
  const review = d.state === "review";
  const restProof =
    rest.length > 0 ? (
      <div className="grid gap-3 px-4 pt-3">
        {rest.map((p) => (
          <ProofView key={p.id} p={p} />
        ))}
      </div>
    ) : null;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto pb-6">
      <div className="px-4 pt-3">
        <h1 className="m-0 text-base leading-6 font-semibold [overflow-wrap:anywhere]">{d.title}</h1>
        <Meta>
          <StateChip d={d} />
          {showProject ? <span>{d.project ?? "No project"} ·</span> : null}
          <span>{when(d.updatedAt)}</span>
        </Meta>
        <div data-summary="" className="orch-md mt-2.5 min-w-0 [overflow-wrap:anywhere]">
          <Markdown content={latest?.summary ?? d.summary} />
        </div>
      </div>
      {media.length > 0 ? (
        <div data-gallery="" className={cn("mt-3 grid gap-3 px-4", media.length > 1 && GALLERY)}>
          {media.map((p) => (
            <ProofView key={p.id} p={p} />
          ))}
        </div>
      ) : null}
      {short && latest ? (
        <>
          <Blocks blocks={latest.blocks} prs={latest.prs} only={short.visual} />
          <Points points={latest.points} />
          {short.parts.includes("details") ? (
            <FoldRow label={short.detailsLabel} data-details="">
              <Blocks blocks={latest.blocks} prs={latest.prs} only={short.rest} />
              {restProof}
            </FoldRow>
          ) : null}
        </>
      ) : (
        <>
          <Blocks blocks={latest?.blocks ?? []} prs={latest?.prs ?? []} />
          {restProof}
        </>
      )}
      <History d={d} />
      {review ? null : (
        <div className="px-4">
          <Settled d={d} />
        </div>
      )}
      <div className="px-4">
        <ActionError id={proofId} rev={d.rev} />
        {!gate.error?.retry ? <PageError where={proofId} rev={d.rev} /> : null}
      </div>
      {extra}
    </div>
  );
});

export function ProofStep({ proof, arming, refetchAll, done, onBack, extra, dock, header = true }: { proof: Proof; arming?: Pick<ReturnType<typeof useArming>, "check" | "isArmed">; refetchAll: () => void; done: () => void; onBack?: () => void; extra?: ReactNode; dock?: ReactNode; header?: boolean }) {
  const d = useWhole(proof);
  const { track } = useLanded(done, proof.id);
  const [asking, setAsking] = useActionDraft(`review:${proof.id}@${proof.rev}:asking`, false);
  const [text, setText] = useActionDraft(`review:${proof.id}@${proof.rev}:text`, "");
  const [next, setNext] = useActionDraft(`review:${proof.id}@${proof.rev}:next`, "");
  const busy = gate.lock !== null;
  const armed = arming ? arming.isArmed(proof.id, proof.rev) : true;
  const action = next.trim();
  const send = (path: string, body: unknown, kind: "approve" | "changes") => {
    if (arming && !arming.check(proof.id, proof.rev)) return;
    track(() => {
      void write(path, body, {
        kind: "other",
        where: proof.id,
        project: proof.project,
        after: refetchAll,
        onSuccess: () => {
          gone.set(`${proof.id}@${proof.rev}`, "both");
          if (kind === "approve") setNext("");
          else {
            setAsking(false);
            setText("");
          }
        },
      });
    });
  };
  const approve = () => send(WRITES.approve, { id: proof.id, rev: proof.rev, note: null, next: action || null } satisfies z.input<typeof approveBody>, "approve");
  const sendBack = () => send(WRITES.requestChanges, { id: proof.id, rev: proof.rev, text: text.trim() } satisfies z.input<typeof requestChangesBody>, "changes");
  const head = header && onBack ? <StepHeader title={proof.project ?? "No project"} onBack={onBack} /> : null;
  if (matchesAction(gate.lock?.action, proof.id, proof.rev)) {
    return (
      <>
        {head}
        <div className="px-4 pt-4">
          <Sent />
        </div>
      </>
    );
  }
  if (!d)
    return (
      <>
        {head}
        <div className="min-h-0 flex-1 overflow-y-auto pb-6">
          <div className="grid gap-3 px-4 pt-3" role="status" aria-busy="true">
            <span className="sr-only">Loading…</span>
            <h1 className="m-0 text-base leading-6 font-semibold [overflow-wrap:anywhere]">{proof.title}</h1>
            <Skeleton className="h-4 w-56" />
            <Skeleton className="aspect-video w-full" />
          </div>
        </div>
      </>
    );
  const review = d.state === "review";
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-deliverable={review ? d.id : undefined}>
      {head}
      <ProofBody d={d} proofId={proof.id} showProject={!onBack} extra={extra} />
      {review ? (
        <ComposerDock data-step-bar="">
          {asking ? (
            <CompactBar
              field={
                <ReplyField
                  autoFocus
                  aria-label="What to change"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      if (!busy && armed && text.trim()) sendBack();
                    }
                  }}
                  maxLength={4000}
                  placeholder="What to change?"
                  data-changes-text={proof.id}
                />
              }
              actions={
                <>
                  <Btn tone="ghost" className="size-11 text-muted-foreground" aria-label="Cancel" title="Cancel" disabled={busy} onClick={() => setAsking(false)} icon={<X aria-hidden />} />
                  <Btn tone="primary" className="min-h-11" data-changes-send={proof.id} disabled={busy || !armed || !text.trim()} onClick={sendBack}>
                    Send back
                  </Btn>
                </>
              }
            />
          ) : (
            <>
              <ReplyField
                aria-label="Next move"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    if (!busy && armed && action) approve();
                  }
                }}
                maxLength={4000}
                placeholder="Next move? (optional)"
                data-next-text={proof.id}
              />
              <div className="mt-2 grid grid-cols-2 gap-2" data-review-row="">
                <Btn className="h-11 w-full px-2" data-changes={proof.id} disabled={busy || !armed} onClick={() => setAsking(true)}>
                  Request changes
                </Btn>
                <Btn tone="primary" className="h-11 w-full px-2" data-approve={proof.id} data-next-send={action ? proof.id : undefined} disabled={busy || !armed} onClick={approve}>
                  {action ? "Send to lead" : "Done, nothing more"}
                </Btn>
              </div>
            </>
          )}
        </ComposerDock>
      ) : (
        dock ?? null
      )}
    </div>
  );
}

export function PhoneStep({ item, presets, refetchAll, onBack, onDone, extra, dock, header = true, fits }: { item: OwnerItem; presets: Preset[]; refetchAll: () => void; onBack?: () => void; onDone?: () => void; extra?: ReactNode; dock?: ReactNode; header?: boolean; fits?: boolean }) {
  const fit = fits ?? !!onBack;
  usePaneFits(fit);
  const root = useRef<HTMLDivElement>(null);
  const arming = useArming(root);
  const navigate = useBbNavigate();
  const done = onDone ?? onBack ?? (() => {});
  useLanded(done, item.kind === "interaction" ? ixKey(item.prompt) : undefined);
  const id = item.kind === "card" ? item.card.id : item.kind === "review" ? item.proof.id : item.kind === "action" ? item.action.id : item.id;
  const sentId = item.kind === "interaction" ? ixKey(item.prompt) : id;
  const rev = item.kind === "card" ? item.card.rev : item.kind === "review" ? item.proof.rev : item.kind === "action" ? item.action.rev : 0;
  const sentHere = matchesAction(gate.lock?.action, sentId, item.kind === "interaction" ? undefined : rev);
  const body =
    item.kind === "card" ? (
      <AskStep card={item.card} presets={presets} arming={arming} refetchAll={refetchAll} done={done} onBack={onBack} header={header} />
    ) : item.kind === "review" ? (
      <ProofStep proof={item.proof} arming={arming} refetchAll={refetchAll} done={done} onBack={onBack} extra={extra} dock={dock} header={header} />
    ) : item.kind === "action" ? (
      <>
        {header ? <StepHeader title={item.action.project || "No project"} onBack={onBack} /> : null}
        <OwnerActionRow key={`${item.action.id}@${item.action.rev}`} step row={item.action} now={Date.now()} check={arming.check} isArmed={arming.isArmed} refetch={refetchAll} moved={done} />
      </>
    ) : (
      <>
        {header ? <StepHeader title={item.project ?? "No project"} onBack={onBack} /> : null}
        <div className="min-h-0 flex-1 overflow-y-auto pb-6">
          <div className="px-4 pt-3">
            <OwnerInteraction prompt={item.prompt} arming={arming} refetchAll={refetchAll} />
          </div>
          <div className="px-4 pt-3">
            <Btn tone="ghost" className="min-h-11 px-0 text-muted-foreground" onClick={() => navigate.toThread(item.prompt.threadId)}>
              Open the thread
            </Btn>
          </div>
        </div>
      </>
    );
  return (
    <div ref={root} data-fits-pane={fit ? "" : undefined} className={cn(fit && "mx-[calc(var(--orch-pane-pad,1rem)*-1)] mt-[calc(var(--orch-pane-pad,1rem)*-1)]", "flex min-h-0 min-w-0 flex-1 flex-col")} data-step={item.kind}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-card={sentHere ? undefined : id} data-rev={rev}>
        <FlatBlocks.Provider value={true}>{body}</FlatBlocks.Provider>
      </div>
    </div>
  );
}
