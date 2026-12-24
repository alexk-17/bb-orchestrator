import { useDetailQuery } from "./detail-query.ts";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import type { z } from "zod";
import { awaitingReply } from "./lead-progress.ts";
import { Markdown, ThreadChat } from "@get-bb/plugin-sdk/app";
import { WRITES, rpcContract, type Projects, type directSeenBody, type resendBody } from "../contract.ts";
import { touches } from "../change-notice.ts";
import { chatOrder, chatPreview, directState, followUpOf, seenUpTo } from "./command-center.ts";
import { directWrite, imageWrite, leadChatView, messageStates } from "./lead-chat.ts";
import { cosModifier, cosRef } from "../core/owner.ts";
import { admit, canSend, imageFiles } from "./lead-images.ts";
import { AttachButton, ImageThumbs, attached, base64, useDrop, type Attached } from "./image-attach.tsx";
import { Input } from "./ui/input.tsx";
import { CompactBar, ReplyField, ReplyHint } from "./reply-composer.tsx";
import { age } from "./lanes.ts";
import { INLINE_LINK } from "./ref-text.tsx";
import { firstScroller, useStickBottom } from "./stick-bottom.ts";
import { usePaneShown } from "./panes.tsx";
import { gate, stage, write, type Outcome } from "./store.ts";
import { Btn, when } from "./ui.tsx";
import { ChatLogSkeleton } from "./skeletons.tsx";
import { useSkeletonDelay } from "./motion.ts";
import { Button } from "./ui/button.tsx";
import { Card } from "./ui/card.tsx";
import { Checkbox } from "./ui/checkbox.tsx";
import { Label } from "./ui/label.tsx";
import { cn } from "./ui/utils.ts";
import { ChevronRight, Image as ImageIcon } from "lucide-react";
import { useChangeNotice } from "./change-listener.ts";

type Project = Projects[number];
const MAX = 4000;

export const directCss = /* css */ `
/* the chat's card: app/ui's Card with no padding or gap of its own; its zones (head, transcript, composer) split by a hairline */
[data-orch] .orch-cc .k-chatcard > * + *, [data-orch] .orch-cc .k-chat > * + * { border-top: 1px solid var(--border); }
[data-orch] .orch-cc .k-chat { display: flex; flex-direction: column; min-width: 0; }
[data-orch] .orch-cc .k-chat__dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--k-need); }
[data-orch] .orch-cc .k-chat__bar { display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 48px; padding: 8px 16px; }
[data-orch] .orch-cc .k-chat__bar h3 { margin: 0; }
[data-orch] .orch-cc .k-chat__bar .tail { margin-left: auto; }
/* the lead's own thread: the host's transcript in a zone of a fixed height, which it fills and scrolls inside */
[data-orch] .orch-cc .k-leadthread { position: relative; display: flex; flex-direction: column; height: var(--k-leadthread-h, 480px); min-height: 0; overflow: hidden; }
[data-orch] .orch-cc .k-leadthread > * { flex: 1 1 auto; min-height: 0; }
[data-orch] .orch-cc .k-leadthread__note { margin: 0 0 8px; font-size: 12px; line-height: 16px; color: var(--muted-foreground); }
/* the chat log: the owner's messages on the right in a tint, the lead's on the left in a hairline */
[data-orch] .orch-cc .k-chat__log { display: flex; flex-direction: column; gap: 12px; max-height: 480px; overflow-y: auto; padding: 12px 16px; }
[data-orch] .orch-cc .k-chat__pair { display: flex; flex-direction: column; gap: 8px; }
[data-orch] .orch-cc .k-echo { flex: none; padding: 0 16px 12px; }
[data-orch] .orch-cc .k-echo[hidden] { display: none; }
[data-orch] .orch-cc .k-msg { max-width: min(640px, 85%); min-width: 0; padding: 8px 12px; border-radius: var(--radius); overflow-wrap: anywhere; }
[data-orch] .orch-cc .k-msg[data-from="you"] { align-self: flex-end; background: var(--muted); }
[data-orch] .orch-cc .k-msg[data-from="lead"] { align-self: flex-start; padding-inline: 0; }
[data-orch] .orch-cc .k-msg__b > :first-child { margin-top: 0; }
[data-orch] .orch-cc .k-msg__b > :last-child { margin-bottom: 0; }
[data-orch] .orch-cc .k-msg__who, [data-orch] .orch-cc .k-msg__re { font-size: 12px; line-height: 16px; font-weight: 500; color: var(--muted-foreground); }
[data-orch] .orch-cc .k-msg__re { font-weight: 400; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-orch] .orch-cc .k-msg__meta { margin-top: 4px; font-size: 12px; line-height: 16px; color: var(--muted-foreground); }
[data-orch] .orch-cc .k-msg__imgs { display: flex; align-items: center; gap: 4px; margin-top: 4px; font-size: 12px; line-height: 16px; color: var(--muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[data-orch] .orch-cc .k-msg__new { color: var(--k-need); font-weight: 600; }
[data-orch] .orch-cc .k-chat__older { align-self: center; }
/* "Jump to latest": shows once the owner scrolls up; shadcn's outline button at its 24 px size over the
   transcript's bottom edge, held in the log's view by sticky, and over the host's transcript (outside its DOM) by the box */
[data-orch] .orch-cc .k-jump { flex: none; align-self: center; height: 24px; }
[data-orch] .orch-cc .k-chat__log > .k-jump { position: sticky; bottom: 0; }
[data-orch] .orch-cc .k-leadthread > .k-jump { position: absolute; bottom: 8px; left: 50%; transform: translateX(-50%); }
[data-orch] .orch-cc .k-chat__empty { margin: 0; font-size: 12px; line-height: 16px; color: var(--muted-foreground); }
/* the composer is reply-composer.tsx's CompactBar, the
   one bar every message box draws: the text area with attach and Send beside it, at its last line while it grows; under
   them the thumbnails and a refusal (image-attach.tsx), then, only when there is something to say, the follow-up switch
   and one quiet line (always mounted: hidden, so a keystroke adds no element), a dead message's warning in the need colour */
[data-orch] .orch-cc .k-composer__meta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; min-width: 0; font-size: 12px; line-height: 16px; color: var(--muted-foreground); }
[data-orch] .orch-cc .k-composer__meta[hidden] { display: none; }
[data-orch] .orch-cc .k-composer__hint { min-width: 0; }
[data-orch] .orch-cc .k-composer__hint .warn { color: var(--k-need); font-weight: 600; }
`;

/**
 * The owner opened the project (a click on it, Details, or the composer focused): the answers it shows are seen (an
 * explicit write, never a render), up to the newest one drawn, so an answer that came in after the page drew stays new.
 */
export function markSeen(project: Project, refetchAll: () => void) {
  const upTo = seenUpTo(project.direct);
  if (upTo === null) return;
  const body: z.input<typeof directSeenBody> = { slug: project.slug, upTo };
  void write(WRITES.directSeen, body, { kind: "other", where: `lead:${project.slug}`, after: refetchAll });
}

/** The same mark once a message of the owner's is through: outside the page's write lock, which that send still holds while it settles. */
export function markSeenAfterSend(project: Project, refetchAll: () => void): Promise<void> {
  const upTo = seenUpTo(project.direct);
  if (upTo === null) return Promise.resolve();
  const body: z.input<typeof directSeenBody> = { slug: project.slug, upTo };
  return stage(WRITES.directSeen, body).then((out) => {
    if (out.ok) refetchAll();
  });
}

/** Chats left open, by project: a new selection or a resize remounts the detail, and the log stays as the owner left it. */
const openChats = new Set<string>();
const PAGE = 30;

/**
 * The direct line as a chat: a collapsible log on the project, the composer under it. Collapsed, one line
 * with the last exchange and a dot while the lead's reply is unread; it starts open while one is. Opening it is the
 * explicit act that marks the replies seen (markSeen), never a render. The log reads its own history (directHistory),
 * so the Projects read stays light; "Older" pages back with a before-cursor.
 */
export function ChatLog({ project, now, cos, busy, refetchAll, onPick, startOpen = false }: { project: Project; now: number; cos: string; busy: boolean; refetchAll: () => void; onPick: () => void; startOpen?: boolean }) {
  const slug = project.slug;
  const [open, setOpen] = useState(() => startOpen || openChats.has(slug) || !!project.direct?.unread);
  const toggle = () => {
    const next = !open;
    if (next) {
      openChats.add(slug);
      onPick();
      markSeen(project, refetchAll);
    } else openChats.delete(slug);
    setOpen(next);
  };
  const pre = chatPreview(project.direct);
  return (
    <section className="k-chat" data-chat={slug} data-open={open ? "true" : "false"}>
      {/* the whole row opens and closes the chat; the card clips what leaves it, so the keyboard ring is drawn inside */}
      <Button
        type="button"
        variant="ghost"
        className="k-chat__head h-auto min-h-12 w-full justify-start gap-3 rounded-none px-4 py-3 text-left font-normal whitespace-normal focus-visible:ring-inset"
        aria-expanded={open}
        data-chat-toggle={slug}
        onClick={toggle}
      >
        <ChevronRight aria-hidden className={`text-muted-foreground transition-transform${open ? " rotate-90" : ""}`} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-semibold">Chat with lead</span>
          {!open && pre ? (
            <span className="truncate text-xs text-muted-foreground" data-chat-preview="" title={pre.lead ? `You: ${pre.you}\nLead: ${pre.lead}` : `You: ${pre.you}`}>
              You: {pre.you}
              {pre.lead ? ` · Lead: ${pre.lead}` : ""}
            </span>
          ) : null}
        </span>
        {pre?.unread ? <span className="k-chat__dot" data-chat-unread="" role="img" aria-label="New reply from the lead" /> : null}
      </Button>
      {open ? <ChatBody project={project} now={now} cos={cos} busy={busy} refetchAll={refetchAll} /> : null}
    </section>
  );
}

/** The chat's card: app/ui's Card, its children the zones (a head, the transcript, the composer). */
export function ChatCard({ slug, children, ...rest }: { slug: string; children: ReactNode; [data: `data-${string}`]: string | undefined }) {
  return (
    <Card className="k-chatcard gap-0 overflow-hidden py-0" data-direct-line={slug} {...rest}>
      {children}
    </Card>
  );
}

/** The chat itself: the lead's live thread, else the direct-message log (lead-chat.ts leadChatView). */
export function ChatBody({ project, now, cos, busy, refetchAll, height }: { project: Project; now: number; cos: string; busy: boolean; refetchAll: () => void; height?: string }) {
  const view = leadChatView(project.lead);
  if (view.kind === "thread") return <ThreadBox threadId={view.threadId} label={`lead:${project.slug}`} height={height} note={`The ${project.slug} lead's own thread.`} />;
  return <ChatPages project={project} now={now} cos={cos} busy={busy} refetchAll={refetchAll} />;
}

/**
 * One agent's bb thread as the Chat tab draws it, transcript only (the host's ThreadChat, variant timeline), in a box of
 * a fixed height that it fills and scrolls inside. No composer of its own: one there would send untracked.
 */
export function ThreadBox(p: { threadId: string; label: string; height?: string; note?: ReactNode }) {
  return usePaneShown() ? <ThreadBoxShown {...p} /> : null;
}

function ThreadBoxShown({ threadId, label, height, note }: { threadId: string; label: string; height?: string; note?: ReactNode }) {
  // the host draws the transcript and its scroller (no hook of ours on it, and no follow of its own): found under the box,
  // each message a row of its timeline list. Kept to the bottom from outside, on every mount: a remount resets it to the top
  const stick = useStickBottom<HTMLDivElement>({ items: "[data-timeline-items] > *", find: firstScroller, reset: threadId });
  return (
    <div ref={stick.ref} className="k-leadthread" data-thread-box={threadId} role="region" aria-label={`${label}'s thread`} style={height ? ({ "--k-leadthread-h": height } as CSSProperties) : undefined}>
      <ThreadChat threadId={threadId} variant="timeline" layout="contained" className="min-h-0 flex-1" leadingContent={note ? <p className="k-leadthread__note">{note}</p> : undefined} />
      {stick.away ? <JumpToLatest onJump={stick.jump} /> : null}
    </div>
  );
}

const JUMP = "k-jump bg-background shadow-xs [&:is(.dark_*)]:bg-background [&:is(.dark_*)]:hover:bg-accent";
/** Shows while the owner reads above the newest message: back to it, and following it again. */
function JumpToLatest({ onJump }: { onJump: () => void }) {
  return (
    // opaque in both themes: it floats over the messages, and the outline variant's dark fill and hover are
    // 30% and 50% see-through, so its label ran into the text under it; bb's background and accent tokens, solid
    <Button type="button" variant="outline" size="xs" className={JUMP} data-jump-latest="" onClick={onJump}>
      Jump to latest
    </Button>
  );
}

/** The pages of the log, oldest at the top: the newest page, then each older one the owner asked for. */
function ChatPages({ project, now, cos, busy, refetchAll }: { project: Project; now: number; cos: string; busy: boolean; refetchAll: () => void }) {
  const [cursors, setCursors] = useState<number[]>([]);
  // the log is the scroller; each exchange a message. An older page loading above keeps the one being read in place
  const stick = useStickBottom<HTMLDivElement>({ items: "[data-chat-msg]", reset: project.slug });
  const pages = [null, ...cursors];
  return (
    <div className="k-chat__log" ref={stick.ref} role="log" aria-label={`Chat with the ${project.slug} lead`}>
      {pages
        .map((before, i) => (
          <ChatPage
            key={before ?? "latest"}
            project={project}
            before={before}
            now={now}
            cos={cos}
            busy={busy}
            refetchAll={refetchAll}
            oldest={i === pages.length - 1}
            onOlder={(at) => setCursors((c) => (c.includes(at) ? c : [...c, at]))}
          />
        ))
        .reverse()}
      {stick.away ? <JumpToLatest onJump={stick.jump} /> : null}
    </div>
  );
}

function ChatPage({ project, before, now, cos, busy, refetchAll, oldest, onOlder }: { project: Project; before: number | null; now: number; cos: string; busy: boolean; refetchAll: () => void; oldest: boolean; onOlder: (at: number) => void }) {
  const q = useDetailQuery({ contract: rpcContract, method: "directHistory", input: { slug: project.slug, before, limit: PAGE } });
  const again = useRef(q.refetch);
  again.current = q.refetch;
  const latest = before === null;
  // the newest page follows the line live (a send, the lead's ack); older pages don't change
  useChangeNotice((n) => latest && touches(n, "directHistory") && void again.current());
  const ms = chatOrder(q.data?.messages ?? []);
  const { reveal } = useSkeletonDelay(!q.data && !q.error && latest);
  if (!q.data) return latest ? (q.error ? <p className="k-chat__empty">{`Can't read the chat: ${q.error.message}`}</p> : <ChatLogSkeleton />) : oldest ? <Btn tone="ghost" size="sm" className="k-chat__older" disabled>Older messages</Btn> : null;
  const texts = new Map(ms.map((m) => [m.id, m.text]));
  return (
    <>
      {oldest && q.data.more && ms[0] ? (
        <Btn tone="ghost" size="sm" className="k-chat__older" data-chat-older="" onClick={() => onOlder(ms[0]!.at)}>
          Older messages
        </Btn>
      ) : null}
      {latest && ms.length === 0 ? <p className="k-chat__empty" data-skeleton-reveal={reveal ? "" : undefined}>No messages yet. Write to the lead below.</p> : null}
      {ms.map((m) => {
        const st = directState(m, cos);
        return (
          <div key={m.id} className="k-chat__pair" data-chat-msg={m.id} data-direct-state={m.state} data-skeleton-reveal={reveal ? "" : undefined}>
            <div className="k-msg text-sm" data-from="you">
              {m.followUp ? (
                <div className="k-msg__re" title={texts.get(m.followUp) ?? undefined}>
                  ↳ follow-up{texts.has(m.followUp) ? ` of “${(texts.get(m.followUp) ?? "").slice(0, 60)}”` : ""}
                </div>
              ) : null}
              {m.text ? (
                <div className="k-msg__b">
                  <Markdown content={m.text} />
                </div>
              ) : null}
              {m.images?.length ? (
                <div className="k-msg__imgs" data-chat-images={m.images.length} title={m.images.map((i) => i.name).join("\n")}>
                  <ImageIcon aria-hidden className="size-3" /> {m.images.length === 1 ? "1 image" : `${m.images.length} images`}: {m.images.map((i) => i.name).join(", ")}
                </div>
              ) : null}
              <div className="k-msg__meta">
                <span title={when(m.at)}>{age(m.at, now)} ago</span> · {st.dead ? <b className="warn">{st.word}</b> : <span data-chat-state="">{st.word}</span>}
                {st.dead ? (
                  <>
                    {" · "}
                    <Button type="button" variant="link" className={RESEND} data-direct-resend={m.id} disabled={busy} onClick={() => resend(project.slug, m.id, refetchAll)}>
                      Resend
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
            {m.note ? (
              <div className="k-msg text-sm" data-from="lead" data-chat-note={m.id}>
                <div className="k-msg__who">lead:{project.slug}</div>
                <div className="k-msg__b">
                  <Markdown content={m.note} />
                </div>
                {m.answeredAt ? (
                  <div className="k-msg__meta">
                    <span title={when(m.answeredAt)}>{age(m.answeredAt, now)} ago</span>
                    {m.unread ? <b className="k-msg__new"> · new</b> : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
}

type Draft = { text: string; followUp: { id: string; text: string } | null; follow: boolean; sending: string | null; images: Attached[] };
/**
 * `images`: the draft's screenshots; a send that failed after staging them sends the same ids again, not
 * the files. `refused`: the line under the field saying why a file stayed out, by project; `staging`: projects whose
 * images are on their way.
 */
const refused = new Map<string, string>();
const staging = new Set<string>();
const drafts = new Map<string, Draft>();
export const hasDraft = (key: string) => drafts.has(key);
const sentLast = new Map<string, { id: string; text: string }>();
const listeners = new Map<string, Set<() => void>>();
const versions = new Map<string, number>();
const changed = (key: string) => {
  versions.set(key, (versions.get(key) ?? 0) + 1);
  listeners.get(key)?.forEach((notify) => notify());
};
const subscribe = (key: string, notify: () => void) => {
  const group = listeners.get(key) ?? new Set();
  group.add(notify);
  listeners.set(key, group);
  return () => {
    group.delete(notify);
    if (!group.size) {
      listeners.delete(key);
      versions.delete(key);
    }
  };
};
const setDraft = (slug: string, d: Draft | null) => {
  if (d) drafts.set(slug, d);
  else drafts.delete(slug);
  changed(slug);
};
const setRefused = (slug: string, why: string | null) => {
  if (why) refused.set(slug, why);
  else refused.delete(slug);
  changed(slug);
};
const setStaging = (slug: string, on: boolean) => {
  if (on) staging.add(slug);
  else staging.delete(slug);
  changed(slug);
};

/**
 * The owner's latest message to a lead, from the moment Send is pressed until the transcript shows it: `id` once the
 * server took it, `failed` with why when it didn't. By project; the Talk to lead sheet draws it (SentEcho).
 */
type Echo = { send: number; text: string; id: string | null; failed: string | null; arrived: boolean; known: Set<string> | null; owed: number };
const echoes = new Map<string, Echo>();
let sends = 0;
// its own key: a keystroke in the composer never re-renders the echo
const echoKey = (slug: string) => `echo:${slug}`;
/** A send starts: its echo shows. Returns the send's own number, which its outcome names. */
export function echoSending(slug: string, text: string): number {
  const send = ++sends;
  // the same words still on their way from the send before: that entry lands first and isn't this one
  const prev = echoes.get(slug);
  const owed = prev && !prev.arrived && !prev.failed && echoNorm(prev.text) === echoNorm(text) ? prev.owed + 1 : 0;
  echoes.set(slug, { send, text, id: null, failed: null, arrived: false, known: owed ? (prev?.known ?? null) : null, owed });
  changed(echoKey(slug));
  return send;
}
/**
 * The send's outcome. A failure always shows with its words, even after the sheet that showed the echo has closed,
 * unless a newer send owns the echo. `restore`: a send from outside the sheet also puts its words back in the draft.
 */
export function echoResult(slug: string, send: number, text: string, out: Outcome | null, restore = false) {
  const failed = out?.ok ? null : out ? out.message : "another change was still saving";
  if (failed && restore && !drafts.get(slug)?.text) setDraft(slug, { text, followUp: null, follow: true, sending: null, images: [] });
  const e = echoes.get(slug);
  if (e && e.send !== send) return;
  if (failed) echoes.set(slug, { send, text, id: null, failed, arrived: false, known: null, owed: 0 });
  else if (e) echoes.set(slug, { ...e, id: out?.ok && typeof out.result === "string" ? out.result : null });
  else return;
  changed(echoKey(slug));
}
/** The sheet closed: its echo goes, but a failure stays until the next send. */
export function echoDrop(slug: string) {
  if (!echoes.get(slug) || echoes.get(slug)?.failed) return;
  echoes.delete(slug);
  changed(echoKey(slug));
}
function echoArrived(slug: string, send: number) {
  const e = echoes.get(slug);
  if (e?.send !== send || e.arrived || e.failed) return;
  echoes.set(slug, { ...e, arrived: true });
  changed(echoKey(slug));
}

const echoFlat = (s: string) => s.replace(/[*_`~#>[\]()|]/g, "").replace(/\s+/g, " ").trim();
/** Text as a transcript shows it, markdown marks and spacing aside, so the sent words match their rendered entry. */
export const echoNorm = (s: string) => echoFlat(s).slice(0, 80);
/** Whether a transcript entry's text holds the sent words (their first 80 characters: a long entry may be cut). */
export const echoIn = (entry: string, text: string) => {
  const want = echoNorm(text);
  return !!want && echoFlat(entry).includes(want);
};

/** The transcript as drawn: its rows, by the timeline's own keys, and whether its last row is in view. */
export type TranscriptView = { end: boolean; rows: { key: string; text: string }[] };
/**
 * One look at the transcript for a send's entry. The rows in view are the baseline at the first look with the end
 * drawn: the timeline is windowed, so while history loads or the window sits higher up, an old copy of the words could
 * come into view and pass for the new entry. After it, a row not in the baseline that holds the words is the arrival,
 * one more than `owed` (entries of an earlier send of the same words, still on their way).
 */
export function echoLook(known: Set<string> | null, owed: number, view: TranscriptView, text: string): { known: Set<string> | null; arrived: boolean } {
  if (!view.end) return { known, arrived: false };
  if (known === null) return { known: new Set(view.rows.map((r) => r.key)), arrived: false };
  return { known, arrived: view.rows.filter((r) => !known.has(r.key) && echoIn(r.text, text)).length > owed };
}
const rowKeys = new WeakMap<Element, string>();
let rowSeq = 0;
// bb's timeline (ThreadChat) marks each row with its item's key and fills the rows out of the window with spacers
function transcriptView(box: Element): TranscriptView {
  const list = box.querySelector("[data-timeline-items]");
  const last = list?.lastElementChild;
  if (!list || !last || last.hasAttribute("data-timeline-window-spacer")) return { end: false, rows: [] };
  const rows: TranscriptView["rows"] = [];
  for (const el of Array.from(list.children)) {
    if (el.hasAttribute("data-timeline-window-spacer")) continue;
    let key = el.getAttribute("data-timeline-window-key") ?? rowKeys.get(el);
    if (!key) rowKeys.set(el, (key = `row${++rowSeq}`));
    rows.push({ key, text: el.textContent ?? "" });
  }
  return { end: true, rows };
}
// the transcript normally replaces the echo; a delivered message the match missed still steps aside after this
const DELIVERED_GRACE_MS = 5000;

/**
 * Whether the echo still shows: from Send until the real entry is there (the transcript shows the words once more, the
 * log lists the message, or it is closed); a failed send stays, with its words.
 */
export function echoShows(e: Echo | null, listed: { state: string } | null, view: "thread" | "log"): boolean {
  if (!e) return false;
  if (e.failed) return true;
  if (e.arrived) return false;
  return !listed || (view === "thread" && listed.state !== "closed");
}

/**
 * The just-sent message under the transcript, in the log's own bubble: sending…, then queued, then delivered, until the
 * transcript (or the log) shows the real one; a failed send says so and keeps its words. Always mounted and only its
 * text changes, so a send adds no element (an insert restyles the whole bb page). It is the sheet's: closing the sheet
 * drops it, and the transcript or the log has the message by the time it opens again; a failure stays until the next send.
 */
export function SentEcho({ project, cos }: { project: Project; cos: string }) {
  const slug = project.slug;
  const k = echoKey(slug);
  useSyncExternalStore(useCallback((notify) => subscribe(k, notify), [k]), () => versions.get(k) ?? 0, () => 0);
  const e = echoes.get(slug) ?? null;
  const ref = useRef<HTMLDivElement>(null);
  const view = leadChatView(project.lead).kind;
  const listed = e?.id ? (project.direct?.messages.find((m) => m.id === e.id) ?? null) : null;
  const word = !e ? "" : e.failed ? `not sent: ${e.failed}` : !e.id ? "sending…" : listed ? directState(listed, cos).word : "queued";
  const shows = echoShows(e, listed, view);
  const watching = shows && !e?.failed && view === "thread";
  const delivered = watching && listed?.state === "delivered";
  const text = e?.text ?? "";
  const send = e?.send ?? 0;
  const accepted = !!e?.id;
  useEffect(() => () => echoDrop(slug), [slug]);
  useEffect(() => {
    if (!delivered) return;
    const t = setTimeout(() => echoArrived(slug, send), DELIVERED_GRACE_MS);
    return () => clearTimeout(t);
  }, [delivered, slug, send]);
  useEffect(() => {
    const box = ref.current?.parentElement?.querySelector("[data-thread-box]");
    // from the server's yes on: the message can't be in the transcript before it
    if (!watching || !accepted || !box || echoes.get(slug)?.send !== send) return;
    const look = () => {
      const cur = echoes.get(slug);
      if (cur?.send !== send) return;
      const r = echoLook(cur.known, cur.owed, transcriptView(box), cur.text);
      cur.known = r.known;
      if (r.arrived) echoArrived(slug, send);
    };
    look();
    let t: ReturnType<typeof setTimeout> | undefined;
    // the transcript streams: read it at most twice a second, the baseline as soon as its end is drawn
    const mo = new MutationObserver(() => {
      if (echoes.get(slug)?.known === null) return look();
      t ??= setTimeout(() => {
        t = undefined;
        look();
      }, 500);
    });
    mo.observe(box, { subtree: true, childList: true, characterData: true });
    return () => {
      mo.disconnect();
      clearTimeout(t);
    };
  }, [watching, accepted, send, slug]);
  return (
    <div ref={ref} className="k-chat__pair k-echo" data-direct-echo={slug} data-echo-state={e?.failed ? "failed" : e?.id ? "sent" : "sending"} hidden={!shows}>
      <div className="k-msg text-sm" data-from="you">
        <div className="k-msg__b">{text || "\u00a0"}</div>
        <div className="k-msg__meta">
          <span className={e?.failed ? "font-medium text-(--destructive-text)" : undefined}>{word || "\u00a0"}</span>
        </div>
      </div>
    </div>
  );
}


/**
 * Resend in a line of 12 px text: a link, its hit area grown to 24 px tall without moving the line. Its
 * underline is the text's own colour, as the Start links', not the inline refs' faint border (almost gone in dark).
 */
const RESEND = `${INLINE_LINK} -my-1 py-1 decoration-current`;

/** Send a dead message again (the log's Resend, and the line under the composer while the lead's thread shows). */
function resend(slug: string, id: string, refetchAll: () => void) {
  const body: z.input<typeof resendBody> = { id };
  void write(WRITES.resend, body, { kind: "other", where: `lead:${slug}`, after: refetchAll });
}

/**
 * The composer, always open: the message, an optional follow-up, and what it is not (an approval). While the box is
 * empty the follow-up is the latest message (while in force), so after a send it is the one just sent; the first
 * keystroke fixes it, and a newer message elsewhere never retargets a draft. It never takes focus by itself.
 * Whatever the chat above shows, a send is the owner's tracked direct message (lead-chat.ts directWrite). While the
 * lead's thread shows, the quiet line also says where the latest message is, and offers Resend for a dead one: the
 * transcript doesn't. `via`: where the message goes, when it is not plainly "the lead".
 * It is reply-composer.tsx's CompactBar, the one bar every message box draws: no avatar, a bordered field (ReplyField,
 * never a controlled textarea) with attach and Send beside it, and under them the follow-up switch and one quiet line.
 * The line says only what changes (the last message's state, a dead one's Resend, who passes it on) and "Not an
 * approval", whose detail holds the full rules, the 48 h one included.
 */
export function Composer({ project, now, cos, busy, refetchAll, onFocus, compact = false, singleLine = false, unavailable = false, via, task = null, echo = false }: { project: Project; now: number; cos: string; busy: boolean; refetchAll: () => void; onFocus: () => void; compact?: boolean; singleLine?: boolean; unavailable?: boolean; via?: string; task?: { id: string; title: string } | null; echo?: boolean }) {
  const slug = project.slug;
  // a message about one work-board task: its own draft, never a follow-up of the project's last message
  const key = task ? `${slug}#${task.id}` : slug;
  useSyncExternalStore(useCallback((notify) => subscribe(key, notify), [key]), () => versions.get(key) ?? 0, () => 0);
  const draft = drafts.get(key) ?? null;
  const latest = task ? null : followUpOf(project.direct, now);
  const sent = sentLast.get(key);
  // the message just sent, until the page's read lists it (typing before that must not fix an older target)
  const listed = !!sent && !!project.direct?.messages.some((m) => m.id === sent.id);
  useEffect(() => {
    if (listed && sentLast.get(key) === sent) sentLast.delete(key);
  }, [listed, sent, key]);
  const live = sent && !listed ? sent : latest ? { id: latest.id, text: latest.text } : null;
  const followUp = draft ? draft.followUp : live;
  const follow = draft ? draft.follow : true;
  const text = draft?.text ?? "";
  const images = draft?.images ?? [];
  const update = (t: string, f = follow) => {
    const sending = draft?.sending && t.startsWith(draft.sending) ? draft.sending : null;
    setDraft(key, t || !f || images.length ? { text: t, followUp, follow: f, sending, images } : null);
  };
  // screenshots: a paste, a drop or the picker adds them (lead-images.ts admit says which), the remove
  // button takes one off; either is the draft's, like its words
  const attach = (files: File[]) => {
    const cur = drafts.get(key) ?? null;
    const have = cur?.images ?? [];
    const { take, refused: why } = admit(have.length, files);
    setRefused(key, why);
    if (!take.length) return;
    const added = take.map((i) => attached(files[i]!));
    setDraft(key, { text: cur?.text ?? "", followUp: cur ? cur.followUp : followUp, follow: cur ? cur.follow : follow, sending: cur?.sending ?? null, images: [...have, ...added] });
  };
  const detach = (imageKey: string) => {
    const cur = drafts.get(key);
    if (!cur) return;
    const gone = cur.images.find((i) => i.key === imageKey);
    if (gone) URL.revokeObjectURL(gone.url);
    const left = cur.images.filter((i) => i.key !== imageKey);
    setRefused(key, null);
    setDraft(key, cur.text || !cur.follow || left.length ? { ...cur, images: left } : null);
    box.current?.focus();
  };
  const drop = useDrop((files) => { if (!unavailable) attach(files); });
  const box = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
  const bindBox = useCallback((el: HTMLTextAreaElement | HTMLInputElement | null) => { box.current = el; }, []);
  const send = async () => {
    const t = text.trim();
    const going = images;
    // the live lock, not the prop: a second press before the next render would be refused and undo the first's draft
    if (unavailable || busy || gate.lock || !canSend(t, going.length) || staging.has(key)) return;
    if (draft) setDraft(key, { ...draft, sending: text });
    const label = t || `${going.length} image${going.length === 1 ? "" : "s"}`;
    const sent = echo ? echoSending(slug, label) : 0;
    // each image first, on its own write; the message names them by the ids the server gave back
    if (going.some((i) => !i.id)) {
      setStaging(key, true);
      try {
        for (const img of going) {
          if (img.id) continue;
          const up = await base64(img.file)
            .then((data) => imageWrite(slug, img.file.name, img.file.type, data))
            .then((w) => stage(w.path, w.body))
            .catch((e: unknown) => ({ ok: false as const, message: String(e) }));
          if (!up.ok || typeof up.result !== "string") {
            const why = `${img.file.name || "An image"} didn't upload: ${up.ok ? "no id came back" : up.message}`;
            setRefused(key, why);
            if (echo) echoResult(slug, sent, label, { ok: false, kind: "other", message: why });
            const cur = drafts.get(key);
            if (cur?.sending !== null && cur) setDraft(key, { ...cur, sending: null });
            return;
          }
          img.id = up.result;
        }
      } finally {
        setStaging(key, false);
      }
    }
    const w = directWrite(slug, t, follow && followUp ? followUp.id : null, going.map((i) => i.id!), task?.id);
    const out = await write(w.path, w.body, { kind: "other", where: `lead:${slug}`, after: refetchAll });
    if (echo) echoResult(slug, sent, label, out);
    const cur = drafts.get(key);
    if (!out?.ok) {
      if (cur?.sending !== null && cur) setDraft(key, { ...cur, sending: null });
      return;
    }
    const justSent = typeof out.result === "string" ? { id: out.result, text: label } : null;
    if (justSent) sentLast.set(key, justSent);
    // only the words sent go: what was added after them while the send was on its way stays, and a draft cleared or
    // rewritten meanwhile stays whole; either is a new message, following up the one just sent. Likewise only the
    // images sent go: one attached meanwhile stays.
    const sentKeys = new Set(going.map((i) => i.key));
    going.forEach((i) => URL.revokeObjectURL(i.url));
    const left = (cur?.images ?? []).filter((i) => !sentKeys.has(i.key));
    const rest = !cur ? "" : cur.sending === text ? cur.text.slice(text.length).replace(/^\s+/, "") : cur.text;
    setRefused(key, null);
    setDraft(key, (rest || left.length) && cur ? { text: rest, followUp: justSent ?? cur.followUp, follow: cur.follow, sending: null, images: left } : null);
    box.current?.focus(); // the Send button it was on is disabled now: back to the box, for the next message
  };
  const left = MAX - text.length;
  const to = via ?? `Goes straight to the ${project.slug} lead`;
  // the rule, once: the hint's detail (its words "Not an approval" are the hint itself)
  const rules = `${to}; ${cosRef(cos)} gets a copy. Merges, production changes and public pushes still need their card. For 48 h it wins over ${cosModifier(cos)} instruction on its point. No secrets here.`;
  // the message states, while the lead's thread shows instead of the log (which shows them on each message)
  const states = leadChatView(project.lead).kind === "thread" ? messageStates(project.direct, cos) : null;
  // compact (the detail): the quiet line shows once typed in, or while a message needs a Resend; the
  // follow-up switch once there is a draft to follow up with
  const pendingReplies = awaitingReply(project.direct);
  const quiet = !compact || !!text || !!images.length || !!states?.dead.length;
  const following = !!followUp && (!compact || !!text || !!images.length);
  const why = refused.get(key) ?? null;
  const uploading = staging.has(key);
  return (
    // a file dropped anywhere on the box attaches; what isn't an image is refused under the field
    <CompactBar
      role="group"
      aria-label={`Message the ${project.slug} lead`}
      data-composer={project.slug}
      className={cn("k-composer px-4 py-3", compact && "compact")}
      {...drop}
      data-composer-task={task?.id}
      field={singleLine ? (
        <Input
          ref={bindBox}
          aria-label={`Message to lead:${slug}`}
          placeholder={unavailable ? "Lead unavailable" : "Message the lead…"}
          value={text}
          maxLength={MAX}
          disabled={unavailable}
          onFocus={onFocus}
          onChange={(e) => update(e.currentTarget.value)}
          onPaste={(e) => {
            const pasted = imageFiles(e.clipboardData.files);
            if (pasted.length) { e.preventDefault(); attach(pasted); }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!e.repeat) void send();
            }
          }}
        />
      ) : (
        <ReplyField
          ref={bindBox}
          value={text}
          maxLength={MAX}
          // one line when empty; it grows with the text (field-sizing) up to about eight lines, then scrolls
          aria-keyshortcuts="Meta+Enter Control+Enter"
          // compact (a project's head, under its name): short words that fit a phone's one line
          placeholder={task ? "About this task…" : compact ? "Message the lead…" : `Message Lead · ${project.slug}…`}
          aria-label={`Message to lead:${project.slug}`}
          onFocus={onFocus}
          onChange={(e) => update(e.target.value)}
          // a pasted screenshot attaches; a paste with no image in it is the text box's own, as before
          onPaste={(e) => {
            const pasted = imageFiles(e.clipboardData.files);
            if (!pasted.length) return;
            e.preventDefault();
            attach(pasted);
          }}
          // ⌘/Ctrl+Enter sends; Esc leaves the text box and keeps the draft (the app's rule for every text box)
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!e.repeat) void send();
            }
          }}
        />
      )}
      actions={
        <>
          <AttachButton onFiles={attach} disabled={unavailable || uploading} data={{ "data-direct-attach": project.slug }} />
          <Btn tone="primary" className="k-composer__send" data-direct-send={project.slug} disabled={unavailable || busy || uploading || !canSend(text, images.length)} title={singleLine ? "Send (Enter)" : "Send (⌘/Ctrl+Enter)"} onClick={() => void send()}>
            {uploading ? "Sending…" : "Send"}
          </Btn>
        </>
      }
    >
      {pendingReplies.length > 0 && !task ? (
        <details data-awaiting-reply="" className="min-w-0 text-xs text-muted-foreground">
          <summary className="cursor-pointer truncate">Awaiting reply ({pendingReplies.length}) · {pendingReplies[0]!.text || "Attachment"}</summary>
          <ul className="max-h-28 overflow-y-auto">{pendingReplies.map((m) => <li className="break-words py-1" key={m.id}>{m.text || "Attachment"}</li>)}</ul>
        </details>
      ) : null}
      <ImageThumbs images={images} refused={why} onRemove={detach} disabled={uploading} data={project.slug} />
      {/* mounted always, hidden until there is something to say: the first keystroke shows it and adds no element */}
      <div className="k-composer__meta" hidden={!quiet}>
        {followUp ? (
          // the whole line is the target, the box and its words
          <Label className={cn("min-h-6 cursor-pointer [@media(pointer:coarse)]:min-h-11 text-xs font-normal text-muted-foreground", !following && "hidden")} title={`Follow-up of your last message: ${followUp.text}`}>
            <Checkbox checked={follow} onCheckedChange={(c) => update(text, c === true)} data-direct-follow={followUp.id} />
            Follow-up
          </Label>
        ) : null}
        <span className="k-composer__hint" data-composer-hint="">
          {states?.dead.map((m) => (
            <span key={m.id} data-direct-dead={m.id}>
              <b className="warn">No ack for your message of {age(m.at, now)} ago</b> ·{" "}
              <Button type="button" variant="link" className={RESEND} data-direct-resend={m.id} disabled={busy} onClick={() => resend(slug, m.id, refetchAll)}>
                Resend
              </Button>
              {" · "}
            </span>
          ))}
          {states?.last ? (
            <span data-direct-last={states.last.id} data-chat-state="">
              Last message: {states.last.word} ·{" "}
            </span>
          ) : null}
          {left < 500 ? `${left} characters left · ` : ""}
          {via ? `${via} · ` : ""}
          <ReplyHint detail={rules}>Not an approval</ReplyHint>
        </span>
      </div>
    </CompactBar>
  );
}
