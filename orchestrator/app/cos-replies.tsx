import { SizedSection } from "./panel-resize.tsx";
import { LeadStrip } from "./lead-strip.tsx";
import { useCallback, useMemo, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { rpcContract, type Board, type FeedMsg } from "../contract.ts";
import { touches } from "../change-notice.ts";
import { useChangeNotice } from "./change-listener.ts";
import { useDetailQuery } from "./detail-query.ts";
import {ReplyTags} from "./project-pill.tsx";
import { AgentFace, type Face } from "./face.tsx";
import { MsgState, nameOf } from "./cos-messages.tsx";
import { useIdentity } from "./identity.ts";
import { useFoldPresence } from "./motion.ts";
import { Button } from "./ui/button.tsx";
import { ago, cx } from "./ui.tsx";
import { CosReplyRowsSkeleton } from "./skeletons.tsx";

const replyText = (text: string) => text.replace(/^::orch-project\{\s*project="[\w.-]+"\s*\}\s*$/gm, "").trim();
type CosEntry = { kind: "owner" | "cos" | "hidden"; msg: FeedMsg | null; re: string | null; hidden: number };

function EntryRow({ e, now, faces, cosTitle, after }: { e: CosEntry; now: number; faces: ReadonlyMap<string, Face>; cosTitle: string; after: () => void }) {
  if (!e.msg) return null;
  const m = e.msg;
  const who = nameOf(m.who, cosTitle);
  const mine = e.kind === "owner";
  const face = faces.get(m.who);
  return (
    <div
      className={cx("flex min-w-0 flex-col gap-1", mine ? "items-end" : "items-start")}
      data-cos-entry={e.kind}
      data-cos-msg={mine ? m.id : undefined}
      data-cos-reply={!mine ? m.id : undefined}
    >
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {!mine && (face?.mon || face?.persona) ? <AgentFace face={face} address={m.who} size={18} /> : null}
        <span className="font-medium text-foreground">{who.name}</span>
        <span>· {ago(m.at, now)}</span>
      </div>
      {!mine && <ReplyTags text={m.text}/>}
      <div className={cx("max-w-[85%] min-w-0 text-sm", mine && "rounded-lg bg-muted px-3 py-2")}>
        {e.re ? <p className="m-0 mb-1 truncate text-xs text-muted-foreground">Re: {e.re}</p> : null}
        <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{mine ? m.text : replyText(m.text)}</p>
      </div>
      {mine ? <MsgState m={m} where="chat" after={after} /> : null}
    </div>
  );
}

function OlderEntries({ before, now, faces, cosTitle, after }: { before: number; now: number; faces: ReadonlyMap<string, Face>; cosTitle: string; after: () => void }) {
  const [shown, setShown] = useState(false);
  const q = useDetailQuery({ contract: rpcContract, method: "cosLine", input: { before }, enabled: shown });
  const items = (q.data?.entries ?? []).filter((e) => e.kind === "owner" || e.kind === "cos");
  const earliest = items[0]?.msg?.at ?? null;
  if (!shown) {
    return (
      <Button type="button" variant="ghost" size="sm" className="self-center text-xs text-muted-foreground [@media(pointer:coarse)]:min-h-11" data-cos-older="" onClick={() => setShown(true)}>
        Earlier messages
      </Button>
    );
  }
  if (!q.data) return <CosReplyRowsSkeleton />;
  return (
    <>
      {q.data.more && earliest !== null ? <OlderEntries before={earliest} now={now} faces={faces} cosTitle={cosTitle} after={after} /> : null}
      {items.map((e) => (
        <EntryRow key={e.msg!.id} e={e} now={now} faces={faces} cosTitle={cosTitle} after={after} />
      ))}
    </>
  );
}

export function CosReplies({ agents, refetchAll, trailing }: { agents: Board["agents"] | undefined; refetchAll: () => void; trailing?: React.ReactNode }) {
  const { cosTitle } = useIdentity();
  const [open, setOpen] = useState(false);
  const q = useDetailQuery({ contract: rpcContract, method: "cosLine", input: { before: null } });
  const refetchRef = useRef(q.refetch);
  refetchRef.current = q.refetch;
  useChangeNotice(
    useCallback((n: unknown) => {
      if (touches(n, "cosLine")) void refetchRef.current();
    }, []),
  );
  const faces = useMemo(() => new Map((agents ?? []).map((a) => [a.address, { mon: a.mon, dex: a.dex, persona: a.persona } satisfies Face] as const)), [agents]);
  const items = useMemo(() => (q.data?.entries ?? []).filter((e) => e.kind === "owner" || e.kind === "cos"), [q.data]);
  const latestReply = useMemo(() => [...items].reverse().find((e) => e.kind === "cos")?.msg ?? null, [items]);
  const latestOwner = useMemo(() => [...items].reverse().find((e) => e.kind === "owner")?.msg ?? null, [items]);
  const earliest = items[0]?.msg?.at ?? null;
  const now = Date.now();
  const after = () => {
    void q.refetch();
    refetchAll();
  };

  const foldRef = useRef<HTMLDivElement>(null);
  const fold = useFoldPresence(open, foldRef);

  if (items.length === 0) {
    return <><LeadStrip />{trailing ? <div className="flex shrink-0 items-center justify-end px-3 pt-1">{trailing}</div> : null}</>;
  }

  const pending = items.filter((entry) => entry.kind === "owner" && entry.msg && entry.msg.state !== "answered");
  const preview = pending.length ? "Awaiting reply (" + pending.length + ") · " + pending.at(-1)!.msg!.text : latestReply ? replyText(latestReply.text) : latestOwner ? `You: ${latestOwner.text}` : null;

  return (
    <>
      <LeadStrip />
    <section className="shrink-0 border-b bg-background" aria-label="Tracked CoS replies" data-cos-replies="">
      <div className="mx-auto flex w-full max-w-[760px] min-w-0 items-center gap-1 px-2">
        <Button
          type="button"
          variant="ghost"
          className="h-auto min-h-10 min-w-0 flex-1 justify-start gap-2 rounded-none px-2 py-2 text-left font-normal [@media(pointer:coarse)]:min-h-11"
          aria-expanded={open}
          data-cos-replies-toggle=""
          onClick={() => setOpen((v) => !v)}
        >
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" data-fold-chevron="" data-open={open ? "true" : "false"} aria-hidden />
          <span className="shrink-0 text-sm font-medium">CoS replies</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{items.length}</span>
          {!open && preview ? (
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" data-cos-replies-preview="">
              {preview}
            </span>
          ) : null}
        </Button>
        {!open && !pending.length && latestReply && <ReplyTags text={latestReply.text} compact/>}
        {trailing ? <div className="flex shrink-0 items-center">{trailing}</div> : null}
      </div>
      {fold.mounted ? (
        <div ref={foldRef} className="orch-fold-grid" data-fold-state={fold.phase}>
          <div className="orch-fold-inner">
            <SizedSection id="replies" label="tracked replies" limit="40vh"><div className="overflow-x-hidden pb-4 pt-1" role="log" aria-label="Tracked messages and CoS replies" data-cos-replies-log="">
              <div className="mx-auto flex max-w-[760px] flex-col gap-3 px-4">
                {q.data?.more && earliest !== null ? <OlderEntries before={earliest} now={now} faces={faces} cosTitle={cosTitle} after={after} /> : null}
                {items.map((e) => (
                  <EntryRow key={e.msg!.id} e={e} now={now} faces={faces} cosTitle={cosTitle} after={after} />
                ))}
              </div>
            </div></SizedSection>
          </div>
        </div>
      ) : null}
    </section>
    </>
  );
}
