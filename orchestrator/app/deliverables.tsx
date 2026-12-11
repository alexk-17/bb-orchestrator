import { matchesAction } from "./action-cache.ts";
import { useActionDraft } from "./action-draft.ts";
import { ActionError, Sent } from "./action-feedback.tsx";
import { useDetailQuery } from "./detail-query.ts";
// Deliverables (docs/deliverables-plan.md): what leads hand the owner, each with its proof shown inline, newest first. The owner
// approves one, or requests changes in their own words and the lead re-delivers. Decided and withdrawn ones move to the
// past list below (past.ts, past-view.tsx), with the outputs that aren't any deliverable's proof under its Files filter. Writes go through the page's one write gate (store.ts): one at a time, every button off while one is in
// flight, and each write carries the revision the owner is looking at (a newer one is refused, never approved blind).
import { createContext, type ReactNode, useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Markdown, useBbNavigate, useSdk } from "@get-bb/plugin-sdk/app";
import { ArrowUpRight, FileText, GitPullRequest, Link2, X } from "lucide-react";
import { capped } from "../core/content-width.ts";
import { manualSectionOrder, sidebarOrder } from "../core/project-order.ts";
import { z } from "zod";
import { PROOF_ROUTE, WRITE_BASE, WRITES, rpcContract, type DeliverableRows, type Deliverables, type Outputs, type ProjectOrder, type approveBody, type requestChangesBody } from "../contract.ts";
import { touches } from "../change-notice.ts";
import { ItemGroup } from "./ui/item.tsx";
import { Button } from "./ui/button.tsx";
import { DeliverableCardBodySkeleton, DeliverableFilesSkeleton, DeliverablesListSkeleton, TextProofSkeleton } from "./skeletons.tsx";
import { useSettleIds, useSettleState, useSkeletonDelay } from "./motion.ts";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card.tsx";
import { CompactBar, ReplyField } from "./reply-composer.tsx";
import { cn } from "./ui/utils.ts";
import { useProjectName } from "./identity.ts";
import { Fold } from "./answer-ui.tsx";
import { AgentFace } from "./face.tsx";
import { personaName } from "./faces.ts";
import { Blocks } from "./blocks.tsx";
import { lessText, plainSummary, proofFiles } from "./less-text.ts";
import { FlatBlocks, GALLERY, Points, SHOT } from "./visual-blocks.tsx";
import { prKind } from "./palette.ts";
import { openInBb } from "./open-proof.ts";
import { ProofLink } from "./proof-link.tsx";
import { ImagePopout } from "./image-popout.tsx";
import { gate, useGate, write } from "./store.ts";
import { APPROVE_MS, pressApprove } from "./keys.ts";
import { keyState, say, emitKeys } from "./key-state.ts";
import { useViewKeys } from "./key-view.ts";
import { keyRowData } from "./answer-option.ts";
import { age } from "./lanes.ts";
import { useCoarsePointer, useTouchPhone } from "./phone.ts";
import { Btn, EmptyState, Kind, PageError, ReadState, Who, when } from "./ui.tsx";
import { FileFull, FoldedOutputs, OpenFolder } from "./files.tsx";
import { START, deliverablesTab, fold, offBoards, shownDeliverable, shownRevision, type FileItem, type View } from "./past.ts";
import { FilesAndWithdrawn, OFF_PAGE, PastControls, PastRows, STATE_WORD, type FoldersState } from "./past-view.tsx";
import { useElementWidth, usePaneFits } from "./panes.tsx";
import { useCardRead, useDeliverableIndex } from "./deliverable-prefetch.tsx";
import { isWide } from "./source.ts";
import { expand, isPartial } from "./deliverable-data.ts";

function DeliverableLead({ address }: { address: string }) {
  const touch = useCoarsePointer();
  return <Who address={address} nowrap={!touch} />;
}

type Deliverable = Deliverables[number];
type Proof = Deliverable["revisions"][number]["proof"][number];
type Output = Outputs[number];
type Query = { data: DeliverableRows | undefined; error: { message: string } | null; refetch: () => Promise<void> };

const TEXT_LINES = 200;
const DISK_AGAIN_GAP_MS = 1000;
export const proofSrc = (id: string) => `${WRITE_BASE}${PROOF_ROUTE}?id=${encodeURIComponent(id)}`;
/** A recorded output's file, through the same route and rules. */
export const outputSrc = (id: string) => `${WRITE_BASE}${PROOF_ROUTE}?output=${encodeURIComponent(id)}`;

export { inReview, inScope, onDeliverablesTab } from "./kit.ts";
import { onDeliverablesTab } from "./kit.ts";
import { useChangeNotice } from "./change-listener.ts";
import { spaced } from "./fresh-read.ts";
import { PhoneStep } from "./phone-steps.tsx";
import { ComposerDock } from "./composer-dock.tsx";
import { arriveScroll, keepScroll } from "./step-nav.ts";

/** A Markdown proof (a .md or .markdown file) is rendered the way bb renders a chat message, not shown as its source. */
const isMarkdown = (p: { path?: string | null; caption: string }) => /\.(md|markdown)$/i.test(p.path ?? "");

/**
 * A text proof: the first TEXT_LINES lines of the (already capped) file. A fixed-height box, so Approve never moves;
 * long lines wrap inside the card.
 */
function TextProof({ id, markdown }: { id: string; markdown: boolean }) {
  const [text, setText] = useState<{ lines: string[]; more: number } | { error: string } | null>(null);
  useEffect(() => {
    let live = true;
    fetch(proofSrc(id))
      .then(async (r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((t) => {
        const all = t.split("\n");
        if (live) setText({ lines: all.slice(0, TEXT_LINES), more: Math.max(0, all.length - TEXT_LINES) });
      })
      .catch((e: unknown) => live && setText({ error: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
  }, [id]);
  if (text && "error" in text) return <p className="orch-danger m-0 text-xs">Can't show this file: {text.error}</p>;
  return (
    <>
      {!text ? (
        <TextProofSkeleton />
      ) : markdown ? (
        <div data-skeleton-reveal="" className="max-h-96 min-w-0 max-w-full overflow-x-hidden overflow-y-auto rounded-md bg-muted/50 p-3 text-sm [overflow-wrap:anywhere]">
          <Markdown content={text.lines.join("\n")} />
        </div>
      ) : (
        <pre data-skeleton-reveal="" className="orch-mono m-0 max-h-64 min-w-0 max-w-full overflow-auto rounded-md bg-muted/50 p-2 text-xs whitespace-pre-wrap [overflow-wrap:anywhere]">{text.lines.join("\n")}</pre>
      )}
      {text && text.more > 0 ? <p className="m-0 text-xs text-muted-foreground">{text.more} more lines not shown.</p> : null}
    </>
  );
}

/** A PR's number from its URL, for a PR pr-watch doesn't follow (it shows no live state then, but still says which). */
const prNumber = (url: string | null | undefined) => url?.match(/\/pull\/(\d+)/)?.[1] ?? null;

export function ProofView({ p }: { p: Proof }) {
  const navigate = useBbNavigate();
  const [unopened, setUnopened] = useState(false);
  const prSettling = useSettleState(p.kind === "pr" ? p.id : null, p.kind === "pr" ? (p.pr?.state ?? null) : null);
  const caption = <figcaption className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.caption}</figcaption>;
  // every kind opens as a bb pane (open-proof.ts); a file's fallback is the proof route in a new tab
  const file = p.kind === "image" || p.kind === "video" || p.kind === "text" ? proofSrc(p.id) : undefined;
  const openLink = (
    <ProofLink open={p} fallback={file} className="text-xs font-medium text-inherit underline-offset-2 hover:underline">
      Open ↗
    </ProofLink>
  );
  if (p.kind === "image")
    return (
      <figure className="m-0" data-proof={p.id}>
        {/* one click pops it out full size (image-popout.tsx); a right-click opens it in bb's side panel or a new tab */}
        <ImagePopout src={proofSrc(p.id)} caption={p.caption} sidePanel={() => openInBb(navigate, p)} className={cn(SHOT, "inline-block max-w-full")}>
          <img src={proofSrc(p.id)} alt={p.caption} loading="lazy" decoding="async" className="block h-auto max-h-80 w-auto max-w-full" />
        </ImagePopout>
        {caption}
      </figure>
    );
  if (p.kind === "video")
    return (
      <figure className="m-0" data-proof={p.id}>
        <video src={proofSrc(p.id)} controls preload="metadata" className={cn(SHOT, "block h-64 w-full")} />
        <div className="flex items-baseline gap-2">
          {openLink}
          {caption}
        </div>
      </figure>
    );
  if (p.kind === "text")
    return (
      <figure className="m-0 min-w-0 max-w-full" data-proof={p.id}>
        <TextProof id={p.id} markdown={isMarkdown(p)} />
        <div className="flex items-baseline gap-2">
          {openLink}
          {caption}
        </div>
      </figure>
    );
  if (p.kind === "pr")
    return (
      <div className="flex flex-wrap items-center gap-2" data-proof={p.id}>
        <ProofLink open={p} className="no-underline">
          <Kind of="pr" group={p.pr ? prKind(p.pr) : undefined} data-settle={prSettling ? "badge-glow" : undefined}>
            {p.pr ? `PR${p.pr.number ? ` #${p.pr.number}` : ""} · ${p.pr.state ?? "?"}${p.pr.attention && p.pr.attention !== "none" && p.pr.attention !== p.pr.state ? ` · ${p.pr.attention.replace(/_/g, " ")}` : ""}${p.pr.checks ? ` · checks ${p.pr.checks}` : ""}` : `PR${prNumber(p.url) ? ` #${prNumber(p.url)}` : ""}`}
          </Kind>
        </ProofLink>
        <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.caption}</span>
      </div>
    );
  // a doc or a link: a file in bb's preview pane on its host, a URL in bb's browser pane
  return (
    <div className="flex flex-wrap items-center gap-2" data-proof={p.id}>
      {p.url ? (
        <ProofLink open={p} className="font-medium text-inherit underline-offset-2 hover:underline [overflow-wrap:anywhere]">
          {p.kind === "doc" ? "Open doc" : "Open link"} ↗
        </ProofLink>
      ) : (
        <Btn onClick={() => setUnopened(!openInBb(navigate, p))}>Open doc</Btn>
      )}
      <Kind of={p.kind} />
      <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.caption}</span>
      {unopened ? (
        <span role="alert" className="orch-danger text-xs">
          bb couldn't open this file here.
        </span>
      ) : null}
    </div>
  );
}

function proofFileAction(kind: Proof["kind"]): string {
  if (kind === "doc") return "Open doc";
  if (kind === "pr") return "Open PR";
  if (kind === "link") return "Open link";
  return "Open";
}

function proofFilePrSub(p: Proof): string | null {
  if (p.kind !== "pr") return null;
  if (p.pr) {
    return `PR${p.pr.number ? ` #${p.pr.number}` : ""} · ${p.pr.state ?? "?"}${p.pr.attention && p.pr.attention !== "none" && p.pr.attention !== p.pr.state ? ` · ${p.pr.attention.replace(/_/g, " ")}` : ""}${p.pr.checks ? ` · checks ${p.pr.checks}` : ""}`;
  }
  const n = prNumber(p.url);
  return n ? `PR #${n}` : null;
}

function ProofFileRow({ p, flat }: { p: Proof; flat: boolean }) {
  const navigate = useBbNavigate();
  const [unopened, setUnopened] = useState(false);
  const Icon = p.kind === "pr" ? GitPullRequest : p.kind === "link" ? Link2 : FileText;
  const action = proofFileAction(p.kind);
  const label = p.caption.trim() || p.path?.split("/").filter(Boolean).pop() || p.url || action;
  const sub = proofFilePrSub(p);
  const fallback = p.kind === "text" ? proofSrc(p.id) : undefined;
  const rowClass = cn(
    "flex h-auto min-h-11 w-full max-w-full min-w-0 shrink items-center justify-start gap-2.5 rounded-none py-2.5 text-start font-normal whitespace-normal no-underline",
    flat ? "px-4" : "px-3",
  );
  const inner = (
    <>
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] leading-[18px] font-medium text-foreground [overflow-wrap:anywhere]">{label}</span>
        {sub ? <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{sub}</span> : null}
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium whitespace-nowrap text-muted-foreground">
        {action}
        <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
      </span>
    </>
  );
  return (
    <div data-proof={p.id} data-proof-kind={p.kind} className="min-w-0">
      {p.url || fallback ? (
        <Button variant="ghost" asChild className={rowClass}>
          <ProofLink open={p} fallback={fallback} title={p.path ?? p.url ?? undefined}>
            {inner}
          </ProofLink>
        </Button>
      ) : (
        <Button type="button" variant="ghost" className={rowClass} title={p.path ?? undefined} onClick={() => setUnopened(!openInBb(navigate, p))}>
          {inner}
        </Button>
      )}
      {unopened ? (
        <span role="alert" className={cn("orch-danger block pb-2 text-xs", flat ? "px-4" : "px-3")}>
          bb couldn't open this file here.
        </span>
      ) : null}
    </div>
  );
}

export function ProofFileList({ files }: { files: readonly Proof[] }) {
  const flat = useContext(FlatBlocks);
  if (files.length === 0) return null;
  if (flat) {
    return (
      <section aria-label="Files" data-proof-files="" className="mt-3 min-w-0">
        <div className="divide-y border-y">
          {files.map((p) => (
            <ProofFileRow key={p.id} p={p} flat />
          ))}
        </div>
      </section>
    );
  }
  return (
    <Card role="region" aria-label="Files" data-proof-files="" className="mt-3 gap-0 overflow-hidden py-0">
      <div className="divide-y">
        {files.map((p) => (
          <ProofFileRow key={p.id} p={p} flat={false} />
        ))}
      </div>
    </Card>
  );
}

/**
 * The next-action box, then Request changes and the primary button. Empty box: "Done, nothing more" approves and the
 * lead does nothing further. Words in it: "Send to lead" approves and hands the lead those words as an item they must
 * act on and report back on. Request changes opens its own field; the next box's words are never sent as a change
 * request. Off while any write runs. The change box is the compact bar (reply-composer.tsx): one bordered field,
 * focused, with a 32 px Cancel (an X) and Send back beside it; in the full card and the phone's closed one.
 */
/** Whether the pane still shows this proof, asked at the moment a decision is sent. Outside Delivered a card is its own proof. */
const ShowsProof = createContext<(id: string) => boolean>(() => true);

function Review({ d, refetchAll, compact = false, onDone }: { d: Deliverable; refetchAll: () => void; compact?: boolean; onDone?: () => void }) {
  const shows = useContext(ShowsProof);
  const stale = () => {
    if (shows(d.id)) return false;
    say("This proof is no longer the one shown: nothing was sent");
    return true;
  };
  const [asking, setAsking] = useActionDraft(`review:${d.id}@${d.rev}:asking`, false);
  const [text, setText] = useActionDraft(`review:${d.id}@${d.rev}:text`, "");
  const [next, setNext] = useActionDraft(`review:${d.id}@${d.rev}:next`, "");
  const busy = gate.lock !== null;
  const action = next.trim();
  const approve = async () => {
    if (stale()) return;
    const body: z.input<typeof approveBody> = { id: d.id, rev: d.rev, note: null, next: action || null };
    await write(WRITES.approve, body, {
      kind: "other",
      where: d.id,
      project: d.project,
      after: refetchAll,
      onSuccess: () => {
        setNext("");
        onDone?.();
      },
    });
  };
  const sendBack = async () => {
    if (stale()) return;
    const body: z.input<typeof requestChangesBody> = { id: d.id, rev: d.rev, text: text.trim() };
    await write(WRITES.requestChanges, body, {
      kind: "other",
      where: d.id,
      project: d.project,
      after: refetchAll,
      onSuccess: () => {
        setAsking(false);
        setText("");
        onDone?.();
      },
    });
  };
  // compact (a phone's closed card): the two answers on one row with 44 px targets; a next move is written in the opened
  // card. Request changes opens the same change box as the full card
  if (compact && !asking)
    return (
      <div className="mt-2 grid gap-2">
        <div className="grid grid-cols-2 gap-2" data-review-row="">
          <Btn className="h-11 w-full px-2 text-[14px]" data-changes={d.id} disabled={busy} onClick={() => setAsking(true)}>
            Request changes
          </Btn>
          <Btn tone="primary" className="h-11 w-full px-2 text-[14px]" data-approve={d.id} disabled={busy} onClick={() => void approve()}>
            Done, nothing more
          </Btn>
        </div>
        <ActionError id={d.id} rev={d.rev} />
        {!gate.error?.retry ? <PageError where={d.id} rev={d.rev} /> : null}
      </div>
    );
  return (
    <div className="mt-3 grid gap-2">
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
                  if (!busy && text.trim()) void sendBack();
                }
              }}
              maxLength={4000}
              placeholder="What to change?"
              data-changes-text={d.id}
            />
          }
          actions={
            <>
              <Btn tone="ghost" size="sm" className="text-muted-foreground" aria-label="Cancel" title="Cancel" disabled={busy} onClick={() => setAsking(false)} icon={<X aria-hidden />} />
              <Btn tone="primary" data-changes-send={d.id} disabled={busy || !text.trim()} onClick={() => void sendBack()}>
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
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                if (!busy && action) void approve();
              }
            }}
            maxLength={4000}
            // one line to start, up to about four as it fills; the field sizes to the placeholder, which fits one line on a
            // 360 px phone
            className="max-h-28"
            placeholder="Next move? (optional)"
            data-next-text={d.id}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Btn data-changes={d.id} disabled={busy} onClick={() => setAsking(true)}>
              Request changes
            </Btn>
            {/* enabled while empty: "Done, nothing more" closes it with no next move */}
            <Btn
              tone="primary"
              data-approve={d.id}
              data-next-send={action ? d.id : undefined}
              title={action ? "Approve, and the lead does this next" : "Closes it; the lead does nothing further"}
              disabled={busy}
              onClick={() => void approve()}
            >
              {action ? "Send to lead" : "Done, nothing more"}
            </Btn>
          </div>
          {/* the one muted line, besides the button's title: a phone has no hover. Mounted always; only its words change */}
          <p data-approve-hint="" className="m-0 text-right text-xs text-muted-foreground">
            {action ? "Approves it; the lead does this and reports back" : "Closes it; the lead does nothing further"}
          </p>
        </>
      )}
      <ActionError id={d.id} rev={d.rev} />
      {!gate.error?.retry ? <PageError where={d.id} rev={d.rev} /> : null}
    </div>
  );
}

// Green is for "done" only. "replied" (the lead answered the item with a reply that names it) says they answered, not
// that the next action was carried out, so it stays amber: an ack must not read as done when it isn't.
const NEXT_TONE: Record<string, "done" | "deferred" | "alarm" | "inactive"> = { done: "done", replied: "deferred", refused: "alarm", failed: "alarm", superseded: "inactive" };

/** "Next: forward to the team → done · "posted in #channel" · 12m": the owner's next action and how the lead closed it. */
export function NextLine({ n }: { n: NonNullable<Deliverable["next"]> }) {
  return (
    <p data-next={n.state} className="m-0 mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs [overflow-wrap:anywhere]">
      <span className="text-muted-foreground">Next:</span>
      <span className="font-medium">{n.text}</span>
      <span className="text-muted-foreground">→</span>
      {n.state === "closed" ? (
        <>
          <Kind of={n.outcome ?? "closed"} group={NEXT_TONE[n.outcome ?? ""] ?? "inactive"} data-next-outcome={n.outcome ?? ""}>
            {n.outcome ?? "closed"}
          </Kind>
          <span>
            {n.note ? <span data-next-note="">· “{n.note}” </span> : null}
            {n.closedAt ? <span className="text-muted-foreground">· {age(n.closedAt, Date.now())}</span> : null}
          </span>
        </>
      ) : n.state === "dead" ? (
        <Kind of="dead">not delivered</Kind>
      ) : (
        <Kind of="deferred" data-next-outcome="">with the lead</Kind>
      )}
    </p>
  );
}

/** Earlier revisions and the owner's feedback on each, folded under the card. */
export function History({ d }: { d: Deliverable }) {
  const flat = useContext(FlatBlocks);
  const earlier = d.revisions.filter((r) => r.rev < d.rev);
  if (earlier.length === 0 && d.feedback.length === 0) return null;
  return (
    <Fold label={`History (${d.revisions.length} revision${d.revisions.length === 1 ? "" : "s"})`} className="mt-3 text-xs" data-history="">
      <ol className={cn("m-0 mt-2 grid list-none gap-2 p-0", flat && "px-4 text-xs")}>
        {d.revisions.map((r) => (
          <li key={r.rev} className="rounded-md bg-muted/50 p-2">
            <div className="text-muted-foreground">
              rev {r.rev} · {when(r.at)} · {r.proof.length} proof
            </div>
            <div className="mt-1 min-w-0 [overflow-wrap:anywhere]"><Markdown content={r.summary} /></div>
            {d.feedback
              .filter((f) => f.rev === r.rev)
              .map((f) => (
                <p key={f.at} className="m-0 mt-1 flex flex-wrap items-center gap-1.5 [overflow-wrap:anywhere]">
                  <Kind of={f.outcome}>{f.outcome === "changes" ? "changes requested" : "approved"}</Kind>
                  <span className="text-muted-foreground">{when(f.at)}</span>
                  {f.text ? <span className="whitespace-pre-wrap">{f.text}</span> : null}
                </p>
              ))}
            {d.next?.rev === r.rev ? <NextLine n={d.next} /> : null}
          </li>
        ))}
      </ol>
    </Fold>
  );
}

/** A deliverable's title, its project and its state, as a shadcn card header. */
function Head({ d, settling = false }: { d: Deliverable; settling?: boolean }) {
  const projectName = useProjectName();
  return (
    <CardHeader className="px-5">
      <CardTitle role="heading" aria-level={3} className="text-base leading-6 [overflow-wrap:anywhere]">
        {d.title}
      </CardTitle>
      <CardDescription>{projectName(d.project)}</CardDescription>
      <CardAction>
        <StateChip d={d} settling={settling} />
      </CardAction>
    </CardHeader>
  );
}

/** "in review · rev 2" while it waits for the owner; afterwards its state (the wide tab's detail shows past ones too). */
export function StateChip({ d, settling = false }: { d: Deliverable; settling?: boolean }) {
  if (d.state !== "review")
    return (
      <Kind of={d.state} data-settle={settling ? "badge" : undefined}>
        {STATE_WORD[d.state]}
      </Kind>
    );
  return <Kind of="review">{d.rev > 1 ? `in review · rev ${d.rev}` : "in review"}</Kind>;
}

/** Where a past deliverable's review controls were: why it was withdrawn, and the owner's next action and its outcome. */
export function Settled({ d }: { d: Deliverable }) {
  if (!d.withdrawn && !d.next) return null;
  return (
    <div className="mt-3" data-settled={d.id}>
      {d.withdrawn ? (
        <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          Withdrawn {when(d.withdrawn.at)}
          {d.withdrawn.reason ? `: ${d.withdrawn.reason}` : ""}
        </p>
      ) : null}
      {d.next ? <NextLine n={d.next} /> : null}
    </div>
  );
}

/**
 * A deliverable whole: a list row in review is whole already, and so is the card Delivered shows on
 * its own (core/deliverables-view.ts shownWhole); any other is read with the `deliverable` read when its card draws,
 * and again on each change while it is shown (its PRs' live state). The row's
 * own fields (state, feedback, next) are the list's, which is never older; the revisions are the last whole ones seen,
 * so a card approved in place keeps drawing while it is read again. Null only before its first whole read.
 */
// the last whole read of each deliverable, kept across mounts: a card approved in place moves from the
// in-review card to the past one, a new component, and must not draw loading in between
const wholeSeen = new Map<string, Deliverable>();
export function useWhole(d: Deliverable): Deliverable | null {
  const need = isPartial(d);
  // read by its one owner at the app's root (deliverable-prefetch.tsx): drawn from the cached copy at once and read
  // again behind it on each opening, then after each notice that touches it (its PRs' live state)
  const data = useCardRead(d.id, need);
  const whole = need ? (data ?? wholeSeen.get(d.id) ?? null) : d;
  if (whole) wholeSeen.set(d.id, whole);
  return useMemo(() => {
    if (!need || !whole) return whole;
    if (d.state === "review" && !whole.revisions.some((r) => r.rev === d.rev)) return null;
    return { ...whole, ...d, revisions: whole.revisions };
  }, [need, whole, d]);
}

function CardLoading({ d }: { d: Deliverable }) {
  const phone = useTouchPhone();
  return (
    <Card role="article" data-shown={d.id} aria-busy="true" className="gap-4 py-5">
      <Head d={d} />
      <CardContent className="px-5">
        <DeliverableCardBodySkeleton phone={phone} />
      </CardContent>
    </Card>
  );
}

export function DeliverableCard(props: { d: Deliverable; refetchAll: () => void; outputs: Output[]; outputsAfter: () => void; closed?: boolean; onOpen?: (id: string) => void; dock?: boolean; onDone?: () => void; settling?: boolean }) {
  useGate();
  const whole = useWhole(props.d);
  const { reveal } = useSkeletonDelay(!whole);
  const ownSettling = useSettleState(props.d.id, props.d.state, undefined, { disabled: props.settling !== undefined });
  const settling = props.settling ?? ownSettling;
  if (matchesAction(gate.lock?.action, props.d.id, props.d.rev)) return <Sent />;
  return whole ? <WholeCard {...props} d={whole} reveal={reveal} settling={settling} /> : <CardLoading d={props.d} />;
}

function WholeCard({ d, refetchAll, outputs, outputsAfter, closed = false, onOpen, dock = false, onDone, reveal = false, settling = false }: { d: Deliverable; refetchAll: () => void; outputs: Output[]; outputsAfter: () => void; closed?: boolean; onOpen?: (id: string) => void; dock?: boolean; onDone?: () => void; reveal?: boolean; settling?: boolean }) {
  const latest = d.revisions.find((r) => r.rev === d.rev) ?? d.revisions[d.revisions.length - 1];
  const proof = latest?.proof ?? [];
  const media = proof.filter((p) => p.kind === "image" || p.kind === "video");
  const files = proofFiles(proof);
  const short = latest ? lessText(latest) : null;
  // `closed`: Delivered's own list on a phone starts each card closed; a tap opens it. Where a deliverable is already
  // the opened item (the feed's item, Scope, a past one) it is whole
  const phone = useTouchPhone();
  const [opened, setOpened] = useActionDraft(`review:${d.id}@${d.rev}:opened`, false);
  if (closed && phone && !opened) return <CompactCard d={d} summary={latest?.summary ?? d.summary} shot={media.find((m) => m.kind === "image") ?? null} refetchAll={refetchAll} onOpen={() => (onOpen ? onOpen(d.id) : setOpened(true))} settling={settling} />;
  if (short && latest) return <ShortCard d={d} rev={latest} layout={short} media={media} files={files} refetchAll={refetchAll} outputs={outputs} outputsAfter={outputsAfter} dock={dock} onDone={onDone} reveal={reveal} settling={settling} />;
  const card = (
    <Card role="article" data-deliverable={!dock && d.state === "review" ? d.id : undefined} {...(!dock && d.state === "review" ? keyRowData(d.id, null) : {})} data-shown={d.id} data-settle={settling ? "row" : undefined} className="gap-4 py-5">
      <Head d={d} settling={settling} />
      <CardContent className="px-5" data-skeleton-reveal={reveal ? "" : undefined}>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <AgentFace face={{ mon: d.leadMon, persona: d.leadPersona }} address={d.lead} size={28} />
          <DeliverableLead address={d.lead} />
          {d.leadPersona ? <span data-lead-persona="">{personaName(d.leadPersona)}</span> : null}
          <span>{when(d.updatedAt)}</span>
        </div>
        <div className="mt-2 min-w-0 [overflow-wrap:anywhere]"><Markdown content={d.summary} /></div>
        {media.length > 0 ? (
          <div data-gallery="" className={cn("mt-3 grid gap-3", media.length > 1 && GALLERY)}>
            {media.map((p) => (
              <ProofView key={p.id} p={p} />
            ))}
          </div>
        ) : null}
        <ProofFileList files={files} />
        <Blocks blocks={latest?.blocks ?? []} prs={latest?.prs ?? []} />
        {d.state === "review" ? (dock ? null : <Review d={d} refetchAll={refetchAll} onDone={onDone} />) : <Settled d={d} />}
        <History d={d} />
        <FoldedOutputs outputs={outputs} after={outputsAfter} />
      </CardContent>
    </Card>
  );
  if (!dock) return card;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-deliverable={d.state === "review" ? d.id : undefined} {...(d.state === "review" ? keyRowData(d.id, null) : {})}>
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">{card}</div>
      {d.state === "review" ? (
        <ComposerDock data-step-bar="">
          <Review d={d} refetchAll={refetchAll} onDone={onDone} />
        </ComposerDock>
      ) : null}
    </div>
  );
}

/**
 * A deliverable closed on a phone: the title (two lines at most) beside a small square of its first screenshot, one
 * meta line, the summary in two lines, and the two answers. The title, the shot and the summary open the full card.
 */
function CompactCard({ d, summary, shot, refetchAll, onOpen, settling = false }: { d: Deliverable; summary: string; shot: Proof | null; refetchAll: () => void; onOpen: () => void; settling?: boolean }) {
  const projectName = useProjectName();
  return (
    <Card role="article" data-deliverable={d.state === "review" ? d.id : undefined} {...(d.state === "review" ? keyRowData(d.id, null) : {})} data-shown={d.id} data-layout="compact" data-settle={settling ? "row" : undefined} className="gap-0 p-3">
      <div className="flex min-w-0 items-start gap-3">
        <Button type="button" variant="ghost" className="block h-auto min-h-11 min-w-0 flex-1 p-0 text-left font-normal whitespace-normal hover:bg-transparent" onClick={onOpen} data-open-deliverable={d.id}>
          <span role="heading" aria-level={3} className="line-clamp-2 text-sm leading-5 font-semibold [overflow-wrap:anywhere]">
            {d.title}
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground" data-meta-line="">
            {projectName(d.project)} · <span data-compact-state={d.state} data-settle={settling ? "badge" : undefined}>{d.state === "review" ? (d.rev > 1 ? `in review · rev ${d.rev}` : "in review") : STATE_WORD[d.state]}</span> · {age(d.updatedAt, Date.now())} ago
          </span>
        </Button>
        {shot ? (
          <Button type="button" variant="ghost" className="size-14 shrink-0 overflow-hidden rounded-md border p-0" aria-label={`Open: ${shot.caption}`} onClick={onOpen} data-thumb={shot.id}>
            <img src={proofSrc(shot.id)} alt="" loading="lazy" decoding="async" className="size-full object-cover object-top" />
          </Button>
        ) : null}
      </div>
      <p className="m-0 mt-1 line-clamp-2 cursor-pointer text-sm text-muted-foreground [overflow-wrap:anywhere]" onClick={onOpen} data-summary-line="">
        {plainSummary(summary)}
      </p>
      {d.state === "review" ? <Review d={d} refetchAll={refetchAll} compact /> : <Settled d={d} />}
    </Card>
  );
}

/**
 * A past deliverable as the owner looks back at it: what its card said (summary, points, typed parts, how
 * it was settled), then its files as full items: images and videos inline at full width, the rest as rows with name,
 * kind and size, and Open folder; then its links and PRs, and its history.
 */
export function PastDeliverable(props: { d: Deliverable; files: FileItem[]; folders: FoldersState; refetchAll: () => void; outputsAfter: () => void; settling?: boolean }) {
  useGate();
  const whole = useWhole(props.d);
  const { reveal } = useSkeletonDelay(!whole);
  const ownSettling = useSettleState(props.d.id, props.d.state, undefined, { disabled: props.settling !== undefined });
  const settling = props.settling ?? ownSettling;
  if (matchesAction(gate.lock?.action, props.d.id, props.d.rev)) return <Sent />;
  return whole ? <PastWhole {...props} d={whole} reveal={reveal} settling={settling} /> : <CardLoading d={props.d} />;
}

function PastWhole({ d, files, folders, refetchAll, outputsAfter, reveal = false, settling = false }: { d: Deliverable; files: FileItem[]; folders: FoldersState; refetchAll: () => void; outputsAfter: () => void; reveal?: boolean; settling?: boolean }) {
  const phone = useTouchPhone();
  if (d.state === "review") return <DeliverableCard d={d} refetchAll={refetchAll} outputs={[]} outputsAfter={outputsAfter} settling={settling} />;
  const rev = shownRevision(d);
  const host = folders.data?.hostId ?? null;
  const folder = folders.data?.folders[d.id];
  const media = files.filter((f) => !f.missing && ((f.kind === "images" && f.proof?.kind === "image") || (f.kind === "videos" && f.proof?.kind === "video")));
  const rest = files.filter((f) => !media.includes(f));
  const links = (rev?.proof ?? []).filter((p) => p.url);
  return (
    <Card role="article" data-shown={d.id} data-past-detail={d.id} data-settle={settling ? "row" : undefined} className="gap-4 py-5">
      <Head d={d} settling={settling} />
      <CardContent className="grid gap-3 px-5" data-skeleton-reveal={reveal ? "" : undefined}>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <AgentFace face={{ mon: d.leadMon, persona: d.leadPersona }} address={d.lead} size={28} />
          <DeliverableLead address={d.lead} />
          {d.leadPersona ? <span data-lead-persona="">{personaName(d.leadPersona)}</span> : null}
          <span>{when(d.updatedAt)}</span>
        </div>
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <Markdown content={rev?.summary ?? d.summary} />
        </div>
        {rev && rev.points.length > 0 ? <Points points={rev.points} /> : null}
        <Blocks blocks={rev?.blocks ?? []} prs={rev?.prs ?? []} />
        <Settled d={d} />
        <section aria-label="Files" data-past-files={d.id} className="grid gap-3 border-t pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="m-0 text-sm font-semibold">
              Files <span className="font-normal text-muted-foreground tabular-nums">{files.length}</span>
            </h4>
            <OpenFolder folder={folder} host={host} />
          </div>
          {!folders.data && !folders.error ? (
            <DeliverableFilesSkeleton phone={phone} />
          ) : files.length === 0 ? (
            <p className="m-0 text-sm text-muted-foreground">No files: its proof is links only.</p>
          ) : (
            <>
              {media.map((f) => (
                <FileFull key={f.key} f={f} host={host} after={outputsAfter} />
              ))}
              {rest.length > 0 ? (
                <ItemGroup>
                  {rest.map((f) => (
                    <FileFull key={f.key} f={f} host={host} after={outputsAfter} />
                  ))}
                </ItemGroup>
              ) : null}
            </>
          )}
        </section>
        {links.length > 0 ? (
          <div className="grid gap-2" data-past-links="">
            {links.map((p) => (
              <ProofView key={p.id} p={p} />
            ))}
          </div>
        ) : null}
        <History d={d} />
      </CardContent>
    </Card>
  );
}

/** A deliverable with points: pictures, then each decision and finding in a line; the rest closed. */
function ShortCard({ d, rev, layout, media, files, refetchAll, outputs, outputsAfter, dock = false, onDone, reveal = false, settling = false }: { d: Deliverable; rev: Deliverable["revisions"][number]; layout: NonNullable<ReturnType<typeof lessText>>; media: Proof[]; files: Proof[]; refetchAll: () => void; outputs: Output[]; outputsAfter: () => void; dock?: boolean; onDone?: () => void; reveal?: boolean; settling?: boolean }) {
  const part = (p: (typeof layout.parts)[number]) => {
    switch (p) {
      case "context":
        return (
          <p key={p} data-context-line="" className="m-0 mt-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">
            {rev.summary}
          </p>
        );
      case "media":
        return media.length > 0 ? (
          <div key={p} data-gallery="" className={cn("mt-3 grid gap-3", media.length > 1 && GALLERY)}>
            {media.map((m) => (
              <ProofView key={m.id} p={m} />
            ))}
          </div>
        ) : null;
      case "files":
        return <ProofFileList key={p} files={files} />;
      case "visuals":
        return <Blocks key={p} blocks={rev.blocks} prs={rev.prs} only={layout.visual} />;
      case "points":
        return (
          <div key={p} className="mt-3">
            <Points points={rev.points} />
          </div>
        );
      case "review":
        return d.state === "review" ? (dock ? null : <Review key={p} d={d} refetchAll={refetchAll} onDone={onDone} />) : <Settled key={p} d={d} />;
      case "details":
        return (
          <Fold key={p} label={layout.detailsLabel} data-details="" className="mt-3">
            <Blocks blocks={rev.blocks} prs={rev.prs} only={layout.rest} />
          </Fold>
        );
      case "history":
        return <History key={p} d={d} />;
    }
  };
  const card = (
    <Card role="article" data-deliverable={!dock && d.state === "review" ? d.id : undefined} {...(!dock && d.state === "review" ? keyRowData(d.id, null) : {})} data-shown={d.id} data-layout="short" data-settle={settling ? "row" : undefined} className="gap-4 py-5">
      <Head d={d} settling={settling} />
      <CardContent className="px-5" data-skeleton-reveal={reveal ? "" : undefined}>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <AgentFace face={{ mon: d.leadMon, persona: d.leadPersona }} address={d.lead} size={28} />
          <DeliverableLead address={d.lead} />
          {d.leadPersona ? <span data-lead-persona="">{personaName(d.leadPersona)}</span> : null}
          <span>{when(d.updatedAt)}</span>
        </div>
        {layout.parts.map(part)}
        <FoldedOutputs outputs={outputs} after={outputsAfter} />
      </CardContent>
    </Card>
  );
  if (!dock) return card;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden" data-deliverable={d.state === "review" ? d.id : undefined} {...(d.state === "review" ? keyRowData(d.id, null) : {})}>
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">{card}</div>
      {d.state === "review" ? (
        <ComposerDock data-step-bar="">
          <Review d={d} refetchAll={refetchAll} onDone={onDone} />
        </ComposerDock>
      ) : null}
    </div>
  );
}

/**
 * The projects in the viewer's sidebar order: bb's section list and the Thread list plugin's manualSectionOrder (the sidebar's own preference), read as
 * the viewer through the page's bb client, applied to the server's placing order. Read once per visit; the placing order if bb can't say.
 */
const anything = z.unknown();
function useSidebarOrder(place: ProjectOrder | undefined, saved = false): ProjectOrder {
  const sdk = useSdk();
  const [bbOrder, setBbOrder] = useState<{ sections: { id: string; name: string }[]; manual: string[] } | null>(null);
  useEffect(() => {
    let live = true;
    Promise.all([sdk.threadSections.list(), sdk.plugins.callRpc({ pluginId: "thread-list", method: "listPreferences", input: null, outputSchema: anything })])
      .then(([sections, prefs]) => live && setBbOrder({ sections: sections.map((s) => ({ id: s.id, name: s.name })), manual: manualSectionOrder(prefs) }))
      .catch(() => {}); // the placing order stands
    return () => {
      live = false;
    };
  }, [sdk]);
  return useMemo(() => {
    if (!place) return [];
    if (saved || !bbOrder) return place;
    const type = new Map(place.map((p) => [p.slug, p.monType] as const));
    return sidebarOrder(place.map((p) => p.slug), bbOrder.sections, bbOrder.manual).map((slug) => ({ slug, monType: type.get(slug) ?? null }));
  }, [place, bbOrder, saved]);
}

/**
 * The Deliverables tab: what waits for the owner on top;
 * below it every past deliverable and, under Files, the outputs that never became proof. `files`: opened from an old
 * Outputs link, so the list starts on Files.
 */
/** `item` is the pane's own address and the only source of which proof it shows; `onItem` changes this pane's address. */
function HistoryRows({ children }: { children: ReactNode }) {
  return useDeferredValue(children);
}

export function DeliverablesView({ q, refetchAll, item, onItem, onBoard, files = false, onStep, onBack }: { onBoard?: (id: string) => void; item?: string; onItem: (id: string) => void; q: Query; refetchAll: () => void; files?: boolean; onStep?: (id: string) => void; onBack?: () => void }) {
  useGate();
  const projectName = useProjectName();
  const root = useRef<HTMLDivElement | null>(null);
  // the pane's own width, not the window's: the board can sit in a split pane (Projects measures the same way)
  const [width, measure] = useElementWidth();
  const setRoot = useCallback(
    (el: HTMLDivElement | null) => {
      root.current = el;
      measure(el);
    },
    [measure],
  );
  const wide = isWide(width);
  const phone = useTouchPhone();
  const coarse = useCoarsePointer();
  usePaneFits(wide && coarse);
  const lastStep = useRef<string | null>(null);
  const linkedId = item?.replace(/^deliverable:/, "");
  const picked = linkedId ?? null;
  const [revealId, setRevealId] = useState(linkedId);
  // a pick in this list keeps the list as it is; a link from elsewhere opens the list fresh at its proof
  const ownPick = useRef(linkedId);
  const pick = useCallback((id: string) => {
    ownPick.current = id;
    onItem(id);
  }, [onItem]);
  const showing = useRef<(id: string) => boolean>(() => false);
  const lastShown = useRef<string | null>(null);
  const lastReviewIds = useRef<Set<string>>(new Set());
  const shows = useCallback((id: string) => showing.current(id), []);
  const outputs = useDetailQuery({ contract: rpcContract, method: "outputs", input: null });
  // the sidebar's project order, for the project filter
  const order = useDetailQuery({ contract: rpcContract, method: "projectOrder", input: null });
  const orderPref = useDetailQuery({ contract: rpcContract, method: "projectOrderPref", input: null });
  // every deliverable's own folder, listed: its files beside its proof, and a thread's notes
  const folders = useDetailQuery({ contract: rpcContract, method: "deliverableFolders", input: null });
  const latestOutputs = useRef({ outputs: outputs.refetch, order: order.refetch, orderPref: orderPref.refetch, folders: folders.refetch });
  latestOutputs.current = { outputs: outputs.refetch, order: order.refetch, orderPref: orderPref.refetch, folders: folders.refetch };
  const refetchOutputs = useCallback((n?: unknown) => {
    if (touches(n, "outputs")) void latestOutputs.current.outputs();
    if (touches(n, "projectOrder")) void latestOutputs.current.order();
    if (touches(n, "projectOrderPref")) void latestOutputs.current.orderPref();
    if (touches(n, "deliverableFolders")) void latestOutputs.current.folders();
  }, []);
  useChangeNotice(refetchOutputs);
  // the file lists read the disk too, which no notice names: read again on each opening, and when the page is shown or its window focused
  const cached = useRef({ outputs: outputs.data !== undefined, folders: folders.data !== undefined });
  useEffect(() => {
    if (cached.current.outputs) void latestOutputs.current.outputs();
    if (cached.current.folders) void latestOutputs.current.folders();
    const disk = spaced(() => {
      void latestOutputs.current.outputs();
      void latestOutputs.current.folders();
    }, DISK_AGAIN_GAP_MS);
    const back = () => document.visibilityState === "visible" && disk.call();
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
      disk.stop();
    };
  }, []);
  const sorted = useSidebarOrder(order.data, orderPref.data?.saved === true);
  const [view, setView] = useState<View>({ ...START, filter: files ? "files" : "decided" });
  useEffect(() => {
    if (files) setView((v) => ({ ...v, filter: "files" }));
  }, [files]);
  useEffect(() => {
    if (linkedId === ownPick.current) return;
    ownPick.current = linkedId;
    setView({ ...START, filter: files ? "files" : "decided" });
    setRevealId(linkedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedId]);
  // Search, Files and the rows' file counts read every revision (the index read). Delivered first draws once an index
  // is in, so counts and search don't change under the owner; if it fails, from the rows alone. Its owner reads it again
  // after a notice that touches it, and only then (deliverable-reads.ts): it is never judged against the list, which may
  // answer after it.
  // the app root's index read, kept warm at idle (deliverable-prefetch.tsx): a read of its own here would read it again
  const index = useDeliverableIndex();
  const drawn = index.error !== null || index.data !== undefined;
  const data = useMemo(() => expand(q.data, index.data), [q.data, index.data]);
  const linked = data?.find(d => d.id === linkedId);
  const listId = linked && onDeliverablesTab(linked) ? linked.id : null;
  const stepProof = phone && onStep && !wide && linked ? linked : null;
  lastStep.current = stepProof?.id ?? null;
  const place = phone && onStep ? (stepProof ? `proof:${stepProof.id}` : "delivered") : null;
  const placed = useRef<string | null>(null);
  useEffect(() => {
    const was = placed.current;
    placed.current = place;
    if (!place || was === null || was === place) return;
    arriveScroll(place, document.querySelector(`[data-deliverables-width]`));
  }, [place]);
  useEffect(() => {
    if (!drawn || !listId) return;
    const id = listId;
    root.current?.querySelector(`[data-deliverable="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center" });
  }, [drawn, listId]);
  // Keys: J/K select a deliverable; A, twice within APPROVE_MS, is "Done, nothing more". It clicks the card's own
  // button, so the page lock applies; with words in the next-move box the button is "Send to lead", which A never presses.
  // Only in-review cards carry data-deliverable, so J/K never select a past row. The selected card is the one the
  // pane's address names, so a link that changes the address moves the selection with it.
  useViewKeys((a, row) => {
    const id = row?.dataset.deliverable;
    if (a.t !== "approve" || !row || !id) return false;
    const btn = row.querySelector<HTMLButtonElement>(`[data-approve="${CSS.escape(id)}"]`);
    if (!btn || btn.disabled) {
      say("Can't close this one now");
      return true;
    }
    if (btn.hasAttribute("data-next-send")) {
      say("The next-move box has words: use Send to lead");
      return true;
    }
    const r = pressApprove(keyState.arm, id, performance.now());
    keyState.arm = r.arm;
    if (r.fire) {
      say("Closed", 1200);
      btn.click();
    } else {
      say("Press A again to close", APPROVE_MS);
      emitKeys();
    }
    return true;
  }, { selected: picked, select: pick });
  const loadingList = !data || !drawn;
  const { reveal: listReveal } = useSkeletonDelay(loadingList);
  const allOnTab = useMemo(() => (data ? data.filter(onDeliverablesTab) : []), [data]);
  const settlingDeliverableIds = useSettleIds(
    allOnTab.map((d) => ({ id: d.id, state: d.state })),
    root,
    { phone },
  );
  if (loadingList) {
    return (
      <div ref={setRoot} data-deliverables-width={width} data-fits-pane={wide && coarse ? "" : undefined} className={wide && coarse ? "flex min-h-0 flex-1 flex-col" : undefined}>
        {q.error && !data ? (
          <ReadState q={q} what="the deliverables" />
        ) : (
          <DeliverablesListSkeleton wide={wide} coarse={coarse} phone={phone} />
        )}
      </div>
    );
  }
  if (linkedId && !listId) {
    return <div ref={setRoot} data-deliverables-width={width}>
      {linked?.board ? <Btn onClick={() => onBoard?.(linked.board!.id)}>{linked.title} · Open Multiplayer</Btn>
        : <EmptyState title="Proof unavailable" text="This proof could not be found." />}
    </div>;
  }
  const all = allOnTab;
  const tab = deliverablesTab(all, offBoards(data, outputs.data ?? []), view, sorted, folders.data?.folders ?? {});
  const review = tab.review;
  const reviewAction = gate.lock?.action?.kind === "approve" || gate.lock?.action?.kind === "changes" ? gate.lock.action : null;
  const filesState = { loaded: outputs.data !== undefined, error: outputs.error?.message ?? null };
  const foldersState: FoldersState = { data: folders.data, error: folders.error?.message ?? null };
  const empty = <EmptyState title="Nothing to review" text="Leads deliver finished work here with proof (orch_deliver). You approve it or send it back." />;
  const nothing = <p className="m-0 text-sm text-muted-foreground">Nothing to review.</p>;
  const off = OFF_PAGE.includes(view.filter);
  const heading = off ? "Files and withdrawn" : view.filter === "decided" ? "Decided" : "Past deliverables";
  // a file's deliverable link: back to the list, with that deliverable picked (wide) or opened (narrow)
  const showDeliverable = (id: string) => {
    setView(() => START);
    setRevealId(id);
    pick(id);
  };
  const rows = (pick?: { id: string | null; on: (id: string) => void }) => (
    <HistoryRows>
      <PastRows revealId={revealId} onRevealed={() => setRevealId(undefined)} tab={tab} view={view} setView={setView} outputs={filesState} folders={foldersState} outputsAfter={refetchOutputs} refetchAll={refetchAll} pick={pick} onDeliverable={showDeliverable} settlingIds={settlingDeliverableIds} />
    </HistoryRows>
  );
  if (!wide) {
    if (!reviewAction) lastReviewIds.current = new Set(review.map((r) => r.d.id));
    const reviewingHere = !!reviewAction && (review.some((r) => r.d.id === reviewAction.id) || lastReviewIds.current.has(reviewAction.id));
    showing.current = (id) => review.some((r) => r.d.id === id);
    if (stepProof)
      return (
        <div ref={setRoot} data-deliverables-width={width} className="flex min-h-0 flex-1 flex-col">
          <PhoneStep key={stepProof.id} item={{ kind: "review", proof: stepProof, project: stepProof.project, at: stepProof.updatedAt, title: stepProof.title, id: stepProof.id }} presets={[]} refetchAll={refetchAll} onBack={onBack ?? (() => onItem(""))} />
        </div>
      );
    const open = onStep && phone ? (id: string) => {
      keepScroll("delivered", root.current);
      onStep(id);
    } : undefined;
    return (
      <ShowsProof.Provider value={shows}>
      <div ref={setRoot} data-deliverables-width={width} data-skeleton-reveal={listReveal ? "" : undefined}>
        <div className="flex flex-col gap-4 pb-8" data-layout="column" style={{ maxWidth: capped(768), marginInline: "auto" }}>
          <ReadState q={q} what="the deliverables" />
          {reviewingHere ? <Sent /> : null}
          {off ? null : review.length === 0 ? (phone ? nothing : empty) : review.map((r) => <DeliverableCard key={r.d.id} d={r.d} refetchAll={refetchAll} outputs={r.outputs} outputsAfter={refetchOutputs} closed onOpen={open} />)}
          <h2 className="m-0 text-base leading-6 font-semibold">{heading}</h2>
          <PastControls tab={tab} view={view} setView={setView} />
          {rows()}
          {off ? null : <FilesAndWithdrawn tab={tab} setView={setView} />}
        </div>
      </div>
      </ShowsProof.Provider>
    );
  }
  // wide: the list (in review on top, then the past deliverables) beside the picked deliverable; under Files, the files
  // take the detail's place
  const shown = shownDeliverable(all, picked);
  if (!reviewAction) lastShown.current = shown?.id ?? null;
  const reviewingHere = !!reviewAction && (shown?.id === reviewAction.id || picked === reviewAction.id || lastShown.current === reviewAction.id);
  const shownOutputs = shown ? (fold(all, outputs.data ?? []).byDeliverable.get(shown.id) ?? []) : [];
  const filesView = view.filter === "files";
  showing.current = (id) => !filesView && shown?.id === id;
  return (
    <ShowsProof.Provider value={shows}>
    <div ref={setRoot} data-deliverables-width={width} data-fits-pane={coarse ? "" : undefined} data-skeleton-reveal={listReveal ? "" : undefined} className={coarse ? "flex min-h-0 flex-1 flex-col" : undefined}>
      <div className={coarse ? "flex min-h-0 flex-1 flex-col" : "pb-8"} data-layout="list-detail">
        <ReadState q={q} what="the deliverables" />
        <div className={coarse ? "grid min-h-0 flex-1 grid-cols-[minmax(300px,360px)_minmax(0,1fr)] items-stretch gap-4 overflow-hidden" : "grid grid-cols-[minmax(340px,420px)_minmax(0,1fr)] items-start gap-6"}>
          <nav className={coarse ? "flex min-h-0 min-w-0 flex-col gap-6 overflow-y-auto pb-8" : "flex min-w-0 flex-col gap-6"} aria-label="Deliverables">
            <section aria-label="In review" hidden={off}>
              <h2 className="m-0 mb-2 text-base leading-6 font-semibold">In review · {review.length}</h2>
              {review.length === 0 ? (
                nothing
              ) : (
                <ul className="m-0 grid list-none gap-0.5 p-0" role="list">
                  {review.map(({ d }) => (
                    <li key={d.id}>
                      <Btn
                        tone="ghost"
                        className="h-auto w-full flex-col items-start gap-0.5 p-2 text-start font-normal whitespace-normal aria-[current=true]:bg-accent"
                        data-review-row={d.id}
                        aria-current={shown?.id === d.id || undefined}
                        onClick={() => pick(d.id)}
                      >
                        <span className="text-sm leading-5 font-semibold [overflow-wrap:anywhere]">{d.title}</span>
                        <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                          {projectName(d.project)} · {d.lead} · {age(d.updatedAt, Date.now())} ago{d.rev > 1 ? ` · rev ${d.rev}` : ""}
                        </span>
                      </Btn>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="grid grid-cols-[minmax(0,1fr)] gap-3" aria-label={heading}>
              <h2 className="m-0 text-base leading-6 font-semibold">{heading}</h2>
              <PastControls tab={tab} view={view} setView={setView} />
              {filesView ? null : rows({ id: shown?.id ?? null, on: pick })}
              {off ? null : <FilesAndWithdrawn tab={tab} setView={setView} />}
            </section>
          </nav>
          {filesView ? (
            <div className={coarse ? "min-h-0 min-w-0 overflow-y-auto pb-8" : "min-w-0"} data-detail="files">
              {rows()}
            </div>
          ) : (
            <div className={coarse ? "flex min-h-0 min-w-0 flex-col overflow-hidden" : "min-w-0"} data-detail={shown?.id ?? ""}>
              {reviewingHere ? (
                <Sent />
              ) : shown ? (
                shown.state === "review" ? (
                  <DeliverableCard key={shown.id} d={shown} refetchAll={refetchAll} outputs={shownOutputs} outputsAfter={refetchOutputs} dock={coarse} settling={settlingDeliverableIds.has(shown.id)} />
                ) : (
                  <div className={coarse ? "min-h-0 flex-1 overflow-y-auto pb-8" : undefined}>
                    <PastDeliverable key={shown.id} d={shown} files={tab.filesBy.get(shown.id) ?? []} folders={foldersState} refetchAll={refetchAll} outputsAfter={refetchOutputs} settling={settlingDeliverableIds.has(shown.id)} />
                  </div>
                )
              ) : (
                empty
              )}
            </div>
          )}
        </div>
      </div>
    </div>
    </ShowsProof.Provider>
  );
}
