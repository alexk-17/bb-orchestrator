import { ActionError, Sent } from "./action-feedback.tsx";
import { remainingReply } from "./reply-draft.ts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useDetailQuery } from "./detail-query.ts";
import type { z } from "zod";
import { ArrowLeft, ArrowUp, ArrowUpRight, CheckCheck, X } from "lucide-react";
import { WRITES, WRITE_BASE, rpcContract, type Board, type Feed, type FeedMsg, type FeedPost, type cosMessageBody, type feedSeenBody } from "../contract.ts";
import { AgentFace, type Face } from "./face.tsx";
import { MsgState, nameOf } from "./cos-messages.tsx";
import { gate, useGate, write } from "./store.ts";
import { admit, canSend, imageFiles } from "./lead-images.ts";
import { AttachButton, ImageThumbs, attached, useDrop, withStagedImages, type Attached } from "./image-attach.tsx";
import { CompactBar, ReplyField, ReplyHint } from "./reply-composer.tsx";
import { ComposerDock } from "./composer-dock.tsx";
import { useIdentity, useProjectName } from "./identity.ts";
import { Button } from "./ui/button.tsx";
import { Btn, EmptyState, ReadState, ago, cx } from "./ui.tsx";
import { AlertRowsSkeleton } from "./skeletons.tsx";
import { useCoarsePointer, useTouchPhone } from "./phone.ts";
import { styleHref } from "./style-href.ts";
import { VoiceMic } from "../voice/app/voice-mic.tsx";
import { useFreshRead } from "./fresh-read.ts";
import { capped } from "../core/content-width.ts";

const PHONE = 720;

const CHIP: Record<FeedPost["kind"], string> = {
  card: "Needs you",
  prompt: "Waits on you",
  deliverable: "Delivered",
  status: "Status",
  merge: "PR merged",
  alarm: "Host alarm",
  dead: "Dead letter",
  message: "",
};

const CHIEF_REPLY_RULES = "Tracked: the CoS answers it here and in Chat.";

function markSeen(upTo: number) {
  try {
    void fetch(WRITE_BASE + WRITES.feedSeen, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ upTo } satisfies z.input<typeof feedSeenBody>), keepalive: true });
  } catch {
    // Page unloading; the next visit advances the cursor.
  }
}

const css = /* css */ `
[data-orch] [data-alerts] .k-post { position: relative; display: grid; grid-template-columns: 40px minmax(0, 1fr); column-gap: 12px; padding: 14px 16px 10px 20px; border-bottom: 1px solid var(--border); }
[data-orch] [data-alerts] .k-post[data-opened] { background: var(--accent); }
[data-orch] [data-alerts] .k-post__dot { position: absolute; left: 8px; top: 26px; width: 6px; height: 6px; border-radius: 9999px; background: var(--primary); }
[data-orch] [data-alerts] .k-post[data-read] { opacity: 0.88; }
[data-orch][data-phone] [data-alerts] .k-post { grid-template-columns: 24px minmax(0, 1fr); column-gap: 10px; padding: 10px 16px; }
[data-orch][data-phone] [data-alerts] .k-post__dot { left: 5px; top: 18px; }
[data-orch][data-phone] [data-alerts] [data-earlier] { padding: 8px 16px 4px; }
[data-orch][data-phone] [data-alerts] .k-newbar { display: flex; width: 100%; min-height: 44px; align-items: center; justify-content: center; gap: 6px; border-bottom: 1px solid var(--border); background: var(--accent); font-size: 13px; }
[data-orch] [data-alerts] .k-thread { display: flex; flex-direction: column; gap: 10px; margin-top: 8px; }
[data-orch] [data-alerts] .k-reply { display: grid; grid-template-columns: 28px minmax(0, 1fr); column-gap: 10px; }
[data-orch] [data-alerts] .k-pill { position: sticky; top: 8px; z-index: 5; display: flex; justify-content: center; pointer-events: none; height: 0; overflow: visible; }
[data-orch] [data-alerts] .k-pill > button { pointer-events: auto; }
[data-orch] [data-alerts] .k-overlay { position: absolute; inset: 0; z-index: 20; display: flex; flex-direction: column; background: var(--background); }
`;

type AlertsQuery = { data: Feed | undefined; error: { message: string } | null; refetch: () => Promise<void> };

function useHeldOrder(live: Feed | undefined) {
  const [held, setHeld] = useState<{ key: string; activity: number }[] | null>(null);
  const own = useRef<Feed | undefined>(undefined);
  const adopt = useCallback(() => {
    if (live) setHeld(live.posts.map((p) => ({ key: p.key, activity: p.activity })));
  }, [live]);
  useEffect(() => {
    if (live && (!held || (own.current && own.current !== live))) {
      own.current = undefined;
      adopt();
    }
  }, [live, held, adopt]);
  const mine = useCallback(() => {
    own.current = live;
  }, [live]);
  if (!live || !held) return { posts: live?.posts ?? [], waiting: 0, adopt, mine };
  const byKey = new Map(live.posts.map((p) => [p.key, p]));
  const was = new Map(held.map((o) => [o.key, o.activity]));
  const posts = held.map((o) => byKey.get(o.key)).filter((p): p is FeedPost => !!p);
  const waiting = live.posts.filter((p) => !was.has(p.key) || p.activity > was.get(p.key)!).length;
  return { posts, waiting, adopt, mine };
}

export function AlertsView({ q, item, onItem, onItemOpen, width, agents, refetch, refetchAll, onOpenProject }: {
  q: AlertsQuery;
  item: string | null;
  onItem: (key: string | null) => void;
  onItemOpen: (open: boolean) => void;
  width: number;
  agents: Board["agents"] | undefined;
  refetch: () => void;
  refetchAll: () => void;
  onOpenProject: (slug: string) => void;
}) {
  useGate();
  const { cosTitle } = useIdentity();
  const phone = width > 0 && width < PHONE;
  const touch = useTouchPhone();
  const frozen = gate.pointerDown || gate.lock !== null;
  const last = useRef<Feed | undefined>(undefined);
  const view = frozen && last.current ? last.current : q.data;
  useLayoutEffect(() => {
    last.current = view;
  });
  const { posts, waiting, adopt, mine } = useHeldOrder(view);
  const faces = useMemo(() => new Map((agents ?? []).map((a) => [a.address, { mon: a.mon, dex: a.dex, persona: a.persona } satisfies Face] as const)), [agents]);
  const scroller = useRef<HTMLDivElement>(null);
  const after = useCallback(() => {
    mine();
    refetch();
    refetchAll();
  }, [refetch, refetchAll, mine]);

  const newest = useRef(0);
  newest.current = Math.max(0, ...(q.data?.posts ?? []).map((p) => p.activity));
  const seen = q.data?.seen ?? 0;
  useEffect(() => {
    const leave = () => {
      if (newest.current > seen) markSeen(newest.current);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") leave();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      leave();
    };
  }, [seen]);

  const markAll = () => {
    if (!q.data) return;
    void write(WRITES.feedSeen, { upTo: q.data.now } satisfies z.input<typeof feedSeenBody>, { kind: "other", where: "alerts", after });
  };
  const openPost = useCallback((key: string) => onItem(key), [onItem]);
  const openedPost = item ? (posts.find((p) => p.key === item) ?? (q.data?.posts ?? []).find((p) => p.key === item) ?? null) : null;
  const firstRead = posts.findIndex((p) => !p.isNew);
  const unread = q.data?.counts.alerts || null;

  const header = (
    <div className="flex min-h-12 shrink-0 items-center gap-2 border-b px-4 py-2" data-alerts-header="">
      <h1 className={cx("m-0 text-base font-semibold", touch && "sr-only")}>Alerts</h1>
      {unread ? (
        <span data-alerts-count={String(unread)} className="text-sm text-muted-foreground tabular-nums">
          {unread}
        </span>
      ) : null}
      <span className="ml-auto flex items-center gap-1">
        <VoiceMic />
        {posts.length > 0 ? (
          phone ? (
            <Button type="button" variant="ghost" size="icon" className="size-11" aria-label="Mark all read" title="Mark all read" data-mark-all="" onClick={markAll} disabled={gate.lock !== null}>
              <CheckCheck />
            </Button>
          ) : (
            <Btn tone="ghost" size="sm" data-mark-all="" onClick={markAll} disabled={gate.lock !== null}>
              Mark all read
            </Btn>
          )
        ) : null}
      </span>
    </div>
  );

  const list = (
    <div className="min-w-0">
      {waiting > 0 && !touch ? (
        <div className="k-pill">
          <Btn
            tone="primary"
            size="sm"
            className="rounded-full shadow"
            data-alerts-pill={String(waiting)}
            onClick={() => {
              adopt();
              scroller.current?.scrollTo({ top: 0 });
            }}
            icon={<ArrowUp />}
          >
            {waiting} new
          </Btn>
        </div>
      ) : null}
      {!view ? (
        <div className="px-4">
          <ReadState q={q} what="alerts" />
        </div>
      ) : posts.length === 0 ? (
        <EmptyState title="No alerts" text="Host alarms from the Steward and escalated dead letters appear here." />
      ) : (
        <div role="list" aria-label="Alerts">
          {posts.map((p, i) => (
            <div key={p.key} role="listitem">
              {i === firstRead && firstRead > 0 ? <h3 className="m-0 border-b px-4 pt-4 pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase" data-earlier="">Earlier · read</h3> : null}
              <AlertRow p={p} now={view.now} faces={faces} cosTitle={cosTitle} opened={item === p.key} phone={phone} onOpen={() => openPost(p.key)} />
            </div>
          ))}
          {view.cursor ? <MorePages cursor={view.cursor} now={view.now} faces={faces} cosTitle={cosTitle} phone={phone} onOpen={openPost} /> : null}
        </div>
      )}
    </div>
  );

  const pane = openedPost ? (
    <AlertPane key={openedPost.key} p={openedPost} now={view?.now ?? Date.now()} faces={faces} cosTitle={cosTitle} after={after} onClose={() => onItem(null)} onOpenProject={onOpenProject} phone={phone} />
  ) : null;

  const itemOpen = phone && !!pane;
  useEffect(() => onItemOpen(itemOpen), [itemOpen, onItemOpen]);
  useEffect(() => () => onItemOpen(false), [onItemOpen]);

  return (
    <div data-alerts="" className="relative flex min-h-0 flex-1 flex-col">
      <style href={styleHref("orch-alerts", css)} precedence="default">
        {css}
      </style>
      {header}
      {touch && waiting > 0 && view ? (
        <Button
          type="button"
          variant="ghost"
          className="k-newbar h-11 rounded-none font-normal"
          data-alerts-pill={String(waiting)}
          onClick={() => {
            adopt();
            scroller.current?.scrollTo({ top: 0 });
          }}
        >
          <ArrowUp className="size-4" aria-hidden />
          {waiting} new
        </Button>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div ref={scroller} className={cx("min-h-0 overflow-x-hidden overflow-y-auto", !phone && pane ? "w-[456px] shrink-0 border-r" : "min-w-0 flex-1")} inert={itemOpen || undefined} data-alerts-scroll="">
          <div style={!phone && !pane ? { maxWidth: capped("48rem") } : undefined}>{list}</div>
        </div>
        {!phone && pane ? (
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden" data-alerts-pane="">
            {pane}
          </div>
        ) : null}
      </div>
      {phone && pane ? <div className="k-overlay">{pane}</div> : null}
    </div>
  );
}

function Head({ p, now, cosTitle }: { p: { author: string; at: number; kind?: string }; now: number; cosTitle: string }) {
  const who = nameOf(p.author, cosTitle);
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-sm">
      <span className="font-semibold">{who.name}</span>
      {who.sub ? <span className="text-muted-foreground">{p.kind === "dead" ? "escalated" : who.sub}</span> : null}
      <span className="text-muted-foreground">· {ago(p.at, now)}</span>
    </div>
  );
}

function AlertRow({ p, now, faces, cosTitle, opened, phone, onOpen }: { p: FeedPost; now: number; faces: ReadonlyMap<string, Face>; cosTitle: string; opened: boolean; phone: boolean; onOpen: () => void }) {
  const projectName = useProjectName();
  const touch = useTouchPhone();
  const compact = phone || touch;
  const chip = CHIP[p.kind];
  const tone = "border-(--orch-danger)/30 bg-(--orch-danger)/10 text-(--orch-danger)";
  return (
    <article
      className="k-post"
      onClick={compact ? (e) => ((e.target as HTMLElement).closest("button, a") ? undefined : onOpen()) : undefined}
      data-alert={p.key}
      data-kind={p.kind}
      data-read={p.isNew ? undefined : ""}
      data-opened={opened || undefined}
    >
      {p.isNew ? <span className="k-post__dot" aria-label="new" data-new="" /> : null}
      <div className="pt-0.5">
        <AgentFace face={faces.get(p.author) ?? null} address={p.author} size={compact ? 24 : 32} boost={false} />
      </div>
      <div className="min-w-0">
        <Head p={p} now={now} cosTitle={cosTitle} />
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          {chip ? <span className={cx("rounded-full border px-2 py-px", tone)} data-chip="">{chip}</span> : null}
          {p.project ? <span className="text-muted-foreground">{projectName(p.project)}</span> : null}
        </div>
        {p.title ? (
          <Button type="button" variant="link" className={cx("mt-1 block h-auto w-full p-0 text-left font-semibold whitespace-normal text-foreground [overflow-wrap:anywhere]", compact ? "min-h-11 py-1 text-sm leading-snug" : "text-[15px] leading-snug")} onClick={onOpen} data-open-alert={p.key}>
            {p.title}
          </Button>
        ) : null}
        {p.text ? <p className="m-0 mt-0.5 line-clamp-3 text-sm leading-snug text-muted-foreground [overflow-wrap:anywhere]" onClick={onOpen}>{p.text}</p> : null}
        {!compact ? (
          <div className="mt-2 flex items-center">
            <Btn tone="ghost" size="sm" className="ml-auto text-muted-foreground" data-open={p.key} aria-label="Open" onClick={onOpen} icon={<ArrowUpRight />}>
              Open
            </Btn>
          </div>
        ) : null}
      </div>
    </article>
  );
}

function MorePages({ cursor, now, faces, cosTitle, phone, onOpen }: { cursor: string; now: number; faces: ReadonlyMap<string, Face>; cosTitle: string; phone: boolean; onOpen: (key: string) => void }) {
  const [shown, setShown] = useState(false);
  const page = useDetailQuery({ contract: rpcContract, method: "feed", input: { cursor, filter: "alerts" }, enabled: shown });
  useFreshRead("feed", page, { on: shown, key: `alerts ${cursor}` });
  if (!shown)
    return (
      <Button type="button" variant="ghost" className="block h-auto min-h-11 w-full rounded-none border-b px-4 py-3 text-left text-sm font-normal text-muted-foreground" data-alerts-more="" onClick={() => setShown(true)}>
        Show more
      </Button>
    );
  if (!page.data) return <AlertRowsSkeleton phone={phone} rows={2} />;
  return (
    <>
      {page.data.posts.map((p) => (
        <AlertRow key={p.key} p={p} now={now} faces={faces} cosTitle={cosTitle} opened={false} phone={phone} onOpen={() => onOpen(p.key)} />
      ))}
      {page.data.cursor ? <MorePages cursor={page.data.cursor} now={now} faces={faces} cosTitle={cosTitle} phone={phone} onOpen={onOpen} /> : null}
    </>
  );
}

function MsgRow({ m, now, faces, cosTitle, after }: { m: FeedMsg; now: number; faces: ReadonlyMap<string, Face>; cosTitle: string; after: () => void }) {
  const who = nameOf(m.who, cosTitle);
  return (
    <div className="k-reply" data-reply={m.id} data-who={m.who}>
      <AgentFace face={faces.get(m.who) ?? null} address={m.who} size={24} />
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-1.5 text-sm">
          <span className="font-semibold">{who.name}</span>
          {who.sub ? <span className="text-muted-foreground">{who.sub}</span> : null}
          <span className="text-muted-foreground">· {ago(m.at, now)}</span>
        </div>
        <p className="m-0 text-[15px] leading-snug whitespace-pre-wrap [overflow-wrap:anywhere]">{m.text}</p>
        {m.who === "person" ? <MsgState m={m} where="alerts" after={after} /> : null}
      </div>
    </div>
  );
}

type ReplyDraft = { text: string; images: Attached[] };
const EMPTY_REPLY_DRAFT: ReplyDraft = { text: "", images: [] };
const replyDrafts = new Map<string, ReplyDraft>();
const replyDraftListeners = new Set<() => void>();
const emitReplyDrafts = () => {
  for (const l of replyDraftListeners) l();
};
const subscribeReplyDrafts = (l: () => void) => {
  replyDraftListeners.add(l);
  return () => {
    replyDraftListeners.delete(l);
  };
};
const readReplyDraft = (about: string) => replyDrafts.get(about) ?? EMPTY_REPLY_DRAFT;
const writeReplyDraft = (about: string, update: (cur: ReplyDraft) => ReplyDraft) => {
  const next = update(readReplyDraft(about));
  if (!next.text && !next.images.length) replyDrafts.delete(about);
  else replyDrafts.set(about, next);
  emitReplyDrafts();
};

export function CosReplyBox({ about, cosTitle, after }: { about: string; cosTitle: string; after: () => void }) {
  useGate();
  const where = `alerts:${about}`;
  const draft = useSyncExternalStore(subscribeReplyDrafts, () => readReplyDraft(about), () => EMPTY_REPLY_DRAFT);
  const { text, images } = draft;
  const setText = (next: string | ((cur: string) => string)) =>
    writeReplyDraft(about, (cur) => ({ ...cur, text: typeof next === "function" ? next(cur.text) : next }));
  const setImages = (next: Attached[] | ((cur: Attached[]) => Attached[])) =>
    writeReplyDraft(about, (cur) => ({ ...cur, images: typeof next === "function" ? next(cur.images) : next }));
  const [refused, setRefused] = useState<string | null>(null);
  const busy = gate.lock !== null;
  const attach = (files: File[]) => {
    const { take, refused: why } = admit(readReplyDraft(about).images.length, files);
    setRefused(why);
    if (take.length) setImages((cur) => [...cur, ...take.map((i) => attached(files[i]!))]);
  };
  const drop = useDrop(attach);
  const label = `Reply to ${cosTitle || "Chief of Staff"}…`;
  const sendSnapshot = async (sent: ReplyDraft, requestKey?: string) => {
    const t = sent.text.trim();
    if (!canSend(t, sent.images.length) || gate.lock) return;
    const body = { text: t, about } satisfies z.input<typeof cosMessageBody>;
    const out = await write(WRITES.cosMessage, body, {
      kind: "other",
      where,
      retry: (key) => sendSnapshot(sent, key),
      requestKey,
      after,
      prepare: sent.images.length ? () => withStagedImages(body, sent.images) : undefined,
    });
    if (!out?.ok) return;
    sent.images.forEach((i) => URL.revokeObjectURL(i.url));
    writeReplyDraft(about, (live) => remainingReply(live, sent));
    after();
  };
  const send = () => sendSnapshot(readReplyDraft(about));
  if (gate.lock?.action?.id === where) return <Sent />;
  return (
    <CompactBar
      data-reply-box={about}
      data-line="cos"
      {...drop}
      field={
        <ReplyField
          aria-label={label.slice(0, -1)}
          placeholder={label}
          value={text}
          maxLength={4000}
          data-reply-text=""
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const pasted = imageFiles(e.clipboardData.files);
            if (!pasted.length) return;
            e.preventDefault();
            attach(pasted);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
      }
      actions={
        <>
          <AttachButton onFiles={attach} disabled={busy} data={{ "data-reply-attach": "" }} />
          <Btn tone="primary" data-reply-send={about} disabled={busy || !canSend(text, images.length)} title="Reply (⌘/Ctrl+Enter)" onClick={() => void send()}>
            Reply
          </Btn>
        </>
      }
    >
      <ImageThumbs images={images} refused={refused} onRemove={(key) => setImages((cur) => cur.filter((i) => i.key !== key))} disabled={busy} data="alerts" />
      <ActionError id={where} />
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground" data-reply-meta="">
        <ReplyHint data-reply-hint="" detail={CHIEF_REPLY_RULES}>Tracked</ReplyHint>
      </div>
    </CompactBar>
  );
}

function AlertPane({ p, now, faces, cosTitle, after, onClose, onOpenProject, phone }: {
  p: FeedPost;
  now: number;
  faces: ReadonlyMap<string, Face>;
  cosTitle: string;
  after: () => void;
  onClose: () => void;
  onOpenProject: (slug: string) => void;
  phone: boolean;
}) {
  const coarse = useCoarsePointer();
  const dock = coarse && p.line === "cos" && p.lineLive;
  const conversation = p.line === "cos" || p.replies > 0;
  const thread = useDetailQuery({ contract: rpcContract, method: "feedThread", input: { about: p.key, before: null }, enabled: conversation });
  useFreshRead("feedThread", thread, { on: conversation });
  const messages = thread.data?.messages ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-item={p.key}>
      <header className="flex min-h-12 shrink-0 items-center gap-2 border-b px-4 py-2">
        {phone ? (
          <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0" aria-label="Back to Alerts" data-item-back="" onClick={onClose}>
            <ArrowLeft />
          </Button>
        ) : null}
        <AgentFace face={faces.get(p.author) ?? null} address={p.author} size={24} />
        <Head p={p} now={now} cosTitle={cosTitle} />
        <span className="shrink-0 rounded-full border px-2 text-xs whitespace-nowrap text-muted-foreground" data-item-chip="">{CHIP[p.kind]}</span>
        {!phone ? <Btn tone="ghost" size="sm" className="ml-auto" aria-label="Close" data-item-close="" onClick={onClose} icon={<X />} /> : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-3 pb-6">
        <div className="flex flex-col gap-1">
          {p.title ? <h2 className="m-0 text-lg font-semibold [overflow-wrap:anywhere]">{p.title}</h2> : null}
          {p.text ? <p className="m-0 text-[15px] whitespace-pre-wrap [overflow-wrap:anywhere]">{p.text}</p> : null}
        </div>
        {p.project ? (
          <div className="mt-3">
            <Btn size="sm" data-open-project={p.project} onClick={() => onOpenProject(p.project!)}>
              Open project
            </Btn>
          </div>
        ) : null}
        {p.line === "cos" || messages.length ? (
          <section className="mt-5" aria-label="Conversation" data-conversation={p.key}>
            <h3 className="m-0 mb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Conversation · {messages.length}</h3>
            <div className="k-thread">
              {messages.map((m) => (
                <MsgRow key={m.id} m={m} now={now} faces={faces} cosTitle={cosTitle} after={after} />
              ))}
            </div>
            {!dock && p.line === "cos" && p.lineLive ? (
              <div className="mt-3">
                <CosReplyBox about={p.key} cosTitle={cosTitle} after={after} />
              </div>
            ) : p.line === "cos" && !p.lineLive ? (
              <p className="m-0 mt-3 text-sm text-muted-foreground">No live Chief of Staff to reply to.</p>
            ) : null}
          </section>
        ) : null}
      </div>
      {dock ? (
        <ComposerDock>
          <CosReplyBox about={p.key} cosTitle={cosTitle} after={after} />
        </ComposerDock>
      ) : null}
    </div>
  );
}
