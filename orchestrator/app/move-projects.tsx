import { ACCENT_VAR, sectionColor } from "./accent.ts";
import type { CSSProperties } from "react";
import { childWaiting, type ScopeChild } from "./kit.ts";
import { sidebarFace, type SidebarFace } from "./faces.ts";
import { monSprite } from "../mons.ts";
import { useTouchPhone } from "./phone.ts";
import { OwnerReply } from "./owner-reply.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { experimental_useRpcQuery, useBbNavigate } from "@get-bb/plugin-sdk/app";
import { rpcContract, type BoardShipped, type BoardTask, type NeedsYou, type Projects, type Roster } from "../contract.ts";
import { lastWeekday } from "../core/since.ts";
import type { OwnerAsk, OwnerItem, ProjectReview } from "./owner-queue.ts";
import { GROUPS, delayedNudge, moveOf, type Nudge } from "./move-model.ts";
import { Bot, CircleAlert, CircleCheck, Clock, FolderKanban, GitPullRequest, Hourglass, Inbox, LoaderCircle, Moon, PackageCheck, UserRound } from "lucide-react";
import { Badge } from "./ui/badge.tsx";
import { Skeleton } from "./ui/skeleton.tsx";
import { Button } from "./ui/button.tsx";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group.tsx";
import { Input } from "./ui/input.tsx";
import { Composer, markSeen, directCss } from "./direct-line.tsx";
import { directWrite } from "./lead-chat.ts";
import { cardActions, CardView, OwnerInteraction, OwnerProof, useArming, ZONE } from "./needs-you.tsx";
import { OwnerActionList } from "./owner-actions.tsx";
import { gate, write, type Lock } from "./store.ts";
import { shortWhen } from "./board-since.tsx";
import { ago } from "./ui.tsx";
import { styleHref } from "./style-href.ts";
import { openInBb } from "./open-proof.ts";
import { touches } from "../change-notice.ts";
import { useChangeNotice } from "./change-listener.ts";
import { storage } from "./column-widths.ts";

type Props = {
  projects: Projects;
  roster?: Roster;
  phone?: boolean;
  scopeChildren?: ReadonlyMap<string, ScopeChild[]>;
  onScope?: (key: string) => void;
  queue: OwnerAsk[];
  reviews: ProjectReview[];
  needs?: NeedsYou;
  now: number;
  cos: string;
  after: () => void;
  openProject: (p: string) => void;
  pendingNudge?: boolean;
  latestTrail?: string;
  picked: string | null;
  onPick: (p: string | null) => void;
};
type Task = BoardShipped["tasks"][number];
const whenAgo = (at: number, now: number) => (now - at < 60000 ? "just now" : ago(at, now) + " ago");
const css = `
.move-list{container-type:inline-size;padding:16px 16px 48px;min-width:0;font-size:14px;line-height:20px}
.move-head{min-height:36px;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px 12px;margin-bottom:8px}
.move-head h1{margin:0;font-size:16px;line-height:24px;font-weight:600}
.move-head [data-slot=toggle-group-item],.move-head [data-slot=input]{font-size:14px;font-weight:400}
.move-head [data-slot=toggle-group],.move-head>h1:only-child{margin-inline-end:auto}
.move-list .move-head [data-slot=button]{min-height:36px}
.move-list>[data-slot=button]{display:flex;margin:16px 0 0 auto}
.move-meta{font-size:12px;line-height:16px;font-weight:400;color:var(--muted-foreground)}
.move-list h2,.move-list h3{margin:0;font-size:12px;line-height:16px;font-weight:600}
.move-list .move-group{margin-top:24px}
.move-group>h2{display:flex;align-items:baseline;gap:8px;padding:8px 12px;background:var(--muted);border:1px solid var(--border);border-bottom:0;border-radius:var(--radius) var(--radius) 0 0}
.move-group>h2+.move-box,.move-group>h2+.grid{border:1px solid var(--border);border-radius:0 0 var(--radius) var(--radius)}
.move-group>h2+.grid{padding:12px}
.move-box{border:1px solid var(--border);border-radius:var(--radius);overflow:hidden}
.move-box>h2{margin:-12px -12px 8px;border-width:0 0 1px;border-radius:0;font-size:14px;line-height:20px}
.move-row{display:grid;grid-template-columns:minmax(120px,.6fr) minmax(160px,1.2fr) minmax(200px,1.1fr);gap:8px 16px;align-items:start;padding:12px;overflow-wrap:anywhere}
.move-row+.move-row{border-top:1px solid var(--border)}
.move-identity{min-width:0}
.move-face{position:relative;display:inline-flex;flex:none;border-radius:var(--radius);background:color-mix(in srgb,var(--orch-project-accent) 18%,transparent)}
.move-face>img{object-fit:contain;image-rendering:pixelated}
.move-face>img+img{position:absolute;right:0;bottom:0;width:60%;height:60%}
.move-status-age{display:block}
.move-row>div>div.move-meta{margin-top:4px}
.move-clamp{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.move-tag{display:inline-block;max-width:100%;white-space:normal;overflow:visible;margin-inline-end:8px;padding:0 6px;border:1px solid var(--border);border-radius:calc(var(--radius) - 4px);font-size:12px;line-height:18px;font-weight:600;color:var(--foreground);vertical-align:top}
.move-tag.you{border-color:transparent;background:color-mix(in oklch,var(--primary) 18%,transparent);color:var(--primary)}
.move-tag.warn{border-color:transparent;background:color-mix(in oklch,var(--warning-text) 14%,transparent);color:var(--warning-text)}
.move-tag.fact{font-weight:400;color:var(--muted-foreground)}
.move-meta .move-tag{font-weight:400;line-height:14px}
.move-list .move-ico{display:inline-block;flex:none;width:12px;height:12px;margin-inline-end:4px;vertical-align:-2px;color:var(--muted-foreground)}
.move-tag.you>.move-ico,.move-tag.warn>.move-ico{color:inherit}
.move-line>.move-ico{margin-inline-end:-4px}
.move-skel{display:block;height:12px;margin-block:4px;max-width:100%}
.move-skel.n{display:inline-block;width:16px;height:8px;margin:0}
.move-head [data-slot=toggle-group] .move-skel{background:color-mix(in oklab,var(--foreground) 20%,transparent)}
.move-loading-count{display:flex;align-items:center;height:16px}
.move-skel.s{width:96px}
.move-skel.m{width:40%}
.move-skel.l{width:70%}
.move-skel.b{width:96px;height:28px;margin:0}
.move-box>.move-skel{margin-block:8px}
.move-spin{width:12px;height:12px;animation:move-spin 1s linear infinite}
@keyframes move-spin{to{transform:rotate(360deg)}}
.move-list [data-busy]{position:relative;-webkit-text-fill-color:transparent}
.move-list [data-busy]:disabled{opacity:1}
.move-list [data-busy]>.move-spin{position:absolute;inset:0;margin:auto}
@media(prefers-reduced-motion:reduce){.move-spin,.move-skel{animation:none}}
.move-list [data-slot=button]{max-width:100%;height:auto;min-height:28px;white-space:normal;text-align:start;text-wrap:balance;font-size:12px;line-height:16px;font-weight:400}
.move-list .move-name{justify-content:flex-start;min-height:20px;padding:0;font-size:14px;line-height:20px;font-weight:600}
.move-row>.move-actions{grid-column:3;grid-row:1;display:flex;flex-direction:column;align-items:flex-end;gap:8px;min-width:0}
.move-buttons,.move-body .move-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;max-width:100%}
.move-buttons:empty{display:none}
.move-buttons [data-slot=button],.move-body .move-actions [data-slot=button],.move-row>.move-actions>.owner-reply [data-slot=button]{padding:4px 12px;text-align:center}
.move-buttons>[role=status]{font-size:12px;line-height:16px;color:var(--muted-foreground)}
.move-row>.move-actions>[data-variant=ghost]{padding-inline:0;color:var(--muted-foreground)}
.move-row>.move-actions>[data-variant=ghost]:hover{background:transparent;color:var(--foreground);text-decoration:underline}
.move-row>.move-actions>.move-meta{text-align:end}
.move-row>.move-actions>.owner-reply{width:100%;min-width:0;padding-bottom:0}
.move-row>.move-actions>.owner-reply [data-bar-row]{grid-template-columns:minmax(0,1fr)}
.move-row>.move-actions>.owner-reply [data-bar-actions]{justify-content:flex-end;gap:8px}
@media(pointer:fine){.move-row>.move-actions>.owner-reply textarea,.move-body>.k-composer textarea{font-size:14px}}
.move-body,.move-trail{grid-column:2/-1;min-width:0}
.move-body{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;padding-top:12px;border-top:1px solid var(--border)}
.move-body h3{margin-bottom:4px;color:var(--muted-foreground)}
.move-actions>.k-composer{width:100%;padding:0}
.move-actions>.k-composer [data-bar-row]{grid-template-columns:minmax(0,1fr)}
.move-actions>.k-composer [data-bar-actions]{justify-content:flex-end;gap:8px}
.move-row>.move-actions>.owner-reply textarea:placeholder-shown{height:28px;min-height:28px}
.move-actions>.k-composer [data-slot=input]{height:28px;font-size:14px}
.move-actions>.k-composer [data-bar-actions] button{height:28px}
.move-actions>.k-composer [hidden]{display:none}
.move-body .move-actions{margin-inline-start:auto}
.move-line{display:flex;flex-wrap:wrap;align-items:center;gap:0 8px;padding-block:4px}
.move-line [data-variant=link],.move-box>[data-variant=link],.move-body>[data-variant=link]{min-height:20px;padding:0}
.move-trail{padding:8px 12px;border:1px solid var(--border);border-radius:calc(var(--radius) - 2px);background:var(--muted);font-size:12px;line-height:16px}
.move-trail p{margin:0}
.move-trail p+p{margin-top:4px}
.move-trail b{font-weight:600}
.move-trail p.move-meta{display:inline-block;margin-inline-end:12px}
@container(max-width:760px){.move-row{grid-template-columns:minmax(110px,.6fr) minmax(0,1.4fr)}.move-row>.move-actions{grid-column:2;grid-row:auto}.move-identity{grid-row:span 2}}
@container(max-width:490px){.move-list{padding-inline:8px}.move-row{grid-template-columns:minmax(0,1fr)}.move-row>.move-actions,.move-body,.move-trail{grid-column:1}.move-identity{grid-row:auto;display:flex;align-items:center;flex-wrap:wrap;gap:0 8px}.move-identity>.move-meta{margin-top:0}.move-status-age{display:none}}
@media(pointer:coarse){.move-head{min-height:44px}.move-row>.move-actions{gap:4px}.move-list .move-name{padding-block:12px;margin-block:-12px}.move-list :is(button,input,textarea,a,[role=button],[role=checkbox],.move-name,[data-variant=link]){min-height:44px;min-width:44px}.move-list .move-head [data-slot=button]{min-height:44px}.move-list a{display:inline-flex;align-items:center}.move-list :is(input,textarea){font-size:16px}.move-actions>.k-composer [data-slot=input],.move-row>.move-actions>.owner-reply textarea:placeholder-shown{font-size:16px;height:44px;min-height:44px}.move-skel.b{height:44px}}
`;

export function Trail({ entry, now }: { entry: NonNullable<Projects[number]["trail"]>[number]; now: number }) {
  const minutes = entry.ackAt === null ? 0 : Math.round((entry.ackAt - entry.at) / 60000);
  const delivery =
    entry.delivery === "dead"
      ? "Delivery failed"
      : entry.delivery === "delivered"
        ? "Delivered, not acked yet"
        : entry.delivery === "pending" || entry.delivery === "queued"
          ? "Queued for the lead"
          : "Sent · waiting for the lead’s ack";
  return (
    <div className="move-trail">
      <p>
        <b>You said</b> · {whenAgo(entry.at, now)}　{entry.text}
      </p>
      {entry.ackAt ? (
        <>
          <p>
            <b>Lead acked</b> · {entry.ackAt - entry.at < 60000 ? "under a minute" : `${minutes} min`} after you sent it{"　"}
            {entry.note || "Acknowledged"}
          </p>
          <p>
            {entry.next ? (
              <>
                <b>Next {entry.next.kind}</b> · {whenAgo(entry.next.at, now)}　{entry.next.text}
              </>
            ) : (
              `Nothing has followed yet · ${now - entry.ackAt < 60000 ? "acked just now" : `${ago(entry.ackAt, now)} since the ack`}`
            )}
          </p>
        </>
      ) : (
        <p>{delivery}</p>
      )}
      {entry.id.startsWith("i-") && now - entry.at < 48 * 3600000 && (
        <p className="move-meta">Your word holds until {shortWhen(entry.at + 48 * 3600000, now)} on this point.</p>
      )}
      {entry.steer && <p className="move-meta">Direct message · Needs you count unchanged</p>}
      {entry.copied && <p className="move-meta">✓ CoS has a copy</p>}
    </div>
  );
}

const TAG_ICON = {
  "Your move": UserRound,
  "Unclear whose move": CircleAlert,
  "Waiting on other people": Hourglass,
  "Waiting on another project": FolderKanban,
  "Agents at work": Bot,
  Idle: Moon,
} as const;
const busyProps = (busy: boolean) => (busy ? { "data-busy": "", "aria-busy": true } : {});
const Spin = () => <LoaderCircle className="move-spin" aria-hidden />;
const Bar = ({ w }: { w: "n" | "s" | "m" | "l" | "b" }) => <Skeleton className={`move-skel ${w}`} />;
const boardSetting = <div className="move-meta">Restore the previous views in Settings → Orchestrator → Show the board.</div>;
const sheet = (
  <style href={styleHref("move-projects", css + directCss)} precedence="default">
    {css + directCss}
  </style>
);

export function MoveSkeleton() {
  return (
    <div className="move-list" role="status" aria-busy="true">
      {sheet}
      <span className="sr-only">Loading the projects…</span>
      <div className="move-head">
        <h1>Projects</h1>
      </div>
      <div className="move-meta move-loading-count" aria-hidden><Bar w="s" /></div>
      <div aria-hidden>{boardSetting}</div>
      {[3, 2].map((rows, g) => (
        <section className="move-group" key={g} aria-hidden>
          <h2>
            <Bar w="s" />
          </h2>
          <div className="move-box">
            {Array.from({ length: rows }, (_, i) => (
              <div className="move-row" key={i}>
                <div>
                  <Bar w="m" />
                  <Bar w="s" />
                </div>
                <div>
                  <Bar w="l" />
                  <Bar w="m" />
                </div>
                <div className="move-actions">
                  <Bar w="b" />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function ShippedTask({ task }: { task: Task }) {
  const nav = useBbNavigate();
  return (
    <div className="move-line">
      {task.title}{" "}
      {task.prs.length > 0 && <GitPullRequest className="move-ico" aria-label="Pull requests" />}
      {task.prs.map((pr) => (
        <Button key={pr.url} size="xs" className="underline" variant="link" onClick={() => openInBb(nav, { url: pr.url })}>
          #{pr.number ?? "PR"}
        </Button>
      ))}
      {task.deliverables.length > 0 && <PackageCheck className="move-ico" aria-label="Proofs" />}
      {task.deliverables.map((d) => (
        <Button
          key={d.id}
          className="underline"
          size="xs"
          variant="link"
          onClick={() =>
            openInBb(nav, { panel: { subPath: "deliverables", deliverable: d.id, selector: `[data-shown="${CSS.escape(d.id)}"]` } })
          }
        >
          {d.title}
        </Button>
      ))}
    </div>
  );
}

function LeadFace({ face, color, size }: { face: SidebarFace; color: string; size: number }) {
  const id = face.kind === "mon" ? monSprite(face.mon, true, face.shiny) : face.image;
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === id) return null;
  const img = (src: string, s: number) => <img src={src} alt="" width={s} height={s} draggable={false} referrerPolicy="no-referrer" onError={() => setFailed(id)} />;
  return (
    <span className="move-face" style={{ [ACCENT_VAR]: color, width: size, height: size } as CSSProperties} aria-hidden="true">
      {face.kind === "mon" ? img(monSprite(face.mon, true, face.shiny), size) : face.partner ? <>{img(face.image, Math.round(size * 0.85))}{img(monSprite(face.partner, true, face.shiny), Math.round(size * 0.6))}</> : img(face.image, size)}
    </span>
  );
}

function OwnerControl({ current, arming, props }: { current: OwnerItem; arming: ReturnType<typeof useArming>; props: Props }) {
  const after = props.after;
  const act = cardActions(arming, after);
  return current.kind === "card" ? (
    <CardView
      key={current.card.id}
      card={current.card}
      list="cards"
      presets={props.needs?.presets ?? []}
      isArmed={arming.isArmed(current.id, current.card.rev)}
      act={act}
      mon={null}
    />
  ) : current.kind === "review" ? (
    <OwnerProof key={`${current.id}@${current.proof.rev}`} proof={current.proof} arming={arming} refetchAll={after} />
  ) : current.kind === "action" ? (
    <OwnerActionList actions={[current.action]} check={arming.check} isArmed={arming.isArmed} refetch={after} />
  ) : current.kind === "interaction" ? (
    <OwnerInteraction prompt={current.prompt} arming={arming} refetchAll={after} />
  ) : null;
}

function ProjectRow({
  p,
  items,
  model,
  tasks,
  shipped,
  arming,
  openTasks,
  loadingTasks,
  sending,
  props,
  pending,
  nudge,
  undo,
}: {
  p: Projects[number];
  items: OwnerItem[];
  model: ReturnType<typeof moveOf>;
  tasks: Task[];
  shipped: number | undefined;
  arming: ReturnType<typeof useArming>;
  openTasks: BoardTask[] | undefined;
  loadingTasks: boolean;
  sending: Nudge | null;
  props: Props;
  pending: Nudge | null;
  nudge: (n: Nudge) => void;
  undo: () => void;
}) {
  const { now, after, cos, picked, onPick } = props;
  const open = picked === p.slug;
  const [answer, setAnswer] = useState<string | null>(null);
  const [sent, setSent] = useState<{ lock: Lock; button: string } | null>(null);
  const [draft, setDraft] = useState({ card: "", text: "" });
  const [sentAt, setSentAt] = useState<number | null>(null);

  const act = cardActions(arming, after);
  const first = items[0];
  const current = items.find((i) => i.id === answer);
  const control = useRef<HTMLDivElement>(null);
  const [hasReply, setHasReply] = useState(false);
  useLayoutEffect(() => {
    const body = control.current;
    if (!body) return;
    const check = () => {
      const fields = body.querySelectorAll("textarea,input:not([type]),input[type=text],input[type=password]");
      setHasReply(Array.from(fields).some(field => field.getClientRects().length > 0));
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class"] });
    return () => observer.disconnect();
  }, [current?.id]);
  const last = p.trail?.[0];
  const reply = draft.card === first?.id ? draft.text : "";
  const showTrail =
    last && (!first || last.at >= first.at) && (open || last.id === props.latestTrail || (sentAt !== null && last.at >= sentAt - 1000));
  const earlier = p.trail?.slice(showTrail ? 1 : 0) ?? [];
  const statusAsk = first?.kind === "card" && first.card.statusAsk;
  const options = first?.kind === "card" && !statusAsk && !first.card.blocks.length && !first.card.merge && !current ? first.card.options : [];
  const TagIcon = TAG_ICON[model.group];
  const writing = sent && sent.lock === gate.lock && !sent.lock.done ? sent.button : null;
  const answerCard = (button: string, option: string | null, note: string) => {
    if (first?.kind !== "card") return;
    const previous = gate.lock;
    act.answer(first.card, "cards", option, note);
    const lock = gate.lock;
    if (lock && lock !== previous) setSent({ lock, button });
  };
  const blocked = openTasks?.filter((t) => t.column === "blocked").length ?? 0;
  const st = p.status;
  const plan = st?.steps ?? [];
  const canSend = !!p.lead && !["archived", "stopped"].includes(p.lead.status);
  const scopes = props.scopeChildren?.get(p.slug) ?? [];
  const waiting = childWaiting(scopes);
  const where = st?.update?.at || st?.goal || p.summary?.last?.text;
  const lead = p.lead ? props.roster?.find((a) => a.threadId === p.lead!.threadId) : undefined;
  const face = lead ? sidebarFace(lead) : null;
  return (
    <div className="move-row" data-move-row={p.slug}>
      <div className="move-identity">
        <Button
          variant="ghost"
          className="move-name"
          aria-expanded={open}
          onClick={() => {
            onPick(open ? null : p.slug);
            if (!open) markSeen(p, after);
          }}
        >
          {face && <LeadFace face={face} color={sectionColor(p.slug, lead?.monType)} size={props.phone ? 28 : 24} />}
          <span className="min-w-0">{p.slug}</span>
        </Button>
        <div className="move-meta" title={st ? `Updated ${whenAgo(st.updatedAt, now)}` : "No lead update"}>
          {plan.length > 0 && `${plan.filter((s) => s.state === "done").length}/${plan.length} steps · `}
          {shipped ?? <Bar w="n" />} shipped{" "}
          {blocked > 0 && (
            <Badge variant="outline" className="move-tag warn">
              <CircleAlert className="move-ico" aria-hidden />
              {blocked} blocked
            </Badge>
          )}
          {st && <span className="move-status-age">Updated {whenAgo(st.updatedAt, now)}</span>}
        </div>
      </div>
      <div>
        <div className={open ? "" : "move-clamp"}>
          <Badge variant="outline" className={first ? "move-tag you" : model.group === "Unclear whose move" ? "move-tag warn" : "move-tag"}>
            <TagIcon className="move-ico" aria-hidden />
            {scopes.length && !first ? "Scoping" : model.tag}
          </Badge>
          {first?.title || model.wait || where || (scopes.length ? "Working out the scope" : "Nothing waiting")}
        </div>
        <div className="move-meta">
          {model.since && (
            <Badge variant="outline" className={now - model.since >= 86400000 ? "move-tag warn" : "move-tag fact"}>
              <Clock className="move-ico" aria-hidden />
              {model.group === "Agents at work" ? "For" : "Waiting"} {ago(model.since, now)}
            </Badge>
          )}
          {model.reason && `${model.reason} `}
          {statusAsk && "From the lead’s status"}
          {waiting ? `${waiting} waiting in Scope` : first ? "" : "Needs nothing from you"}
        </div>
      </div>
      {showTrail && <Trail entry={last} now={now} />}
      <div
        className="move-actions"
        data-card={!current && first?.kind === "card" ? first.id : undefined}
        data-rev={first?.kind === "card" ? first.card.rev : undefined}
      >
        {pending ? (
          <div className="move-buttons">
            <span role="status">In 3 s · {pending.label}</span>
            <Button variant="outline" onClick={undo}>
              Undo
            </Button>
          </div>
        ) : (
          <>
            {first?.kind === "card" && first.card.statusAsk && !current && (
              <OwnerReply
                label="Reply to the status ask"
                value={reply}
                setValue={(text) => setDraft({ card: first.id, text })}
                maxLength={4000}
                disabled={!!gate.lock}
                armed={arming.isArmed(first.id, first.card.rev)}
                sendLast
                busy={writing === "reply"}
                send={() => {
                  if (!arming.check(first.id, first.card.rev)) return;
                  answerCard("reply", null, reply);
                  onPick(p.slug);
                  setSentAt(Date.now());
                }}
                actions={
                  <Button
                    variant="ghost"
                    disabled={!!gate.lock}
                    title="Close this ask and include any reply as a note"
                    {...busyProps(writing === "dismiss")}
                    onClick={() => answerCard("dismiss", "dismiss", reply)}
                  >
                    {writing === "dismiss" && <Spin />}
                    Not for me
                  </Button>
                }
              />
            )}
            <div className="move-buttons">
              {canSend &&
                model.nudges.map((n) => (
                  <Button
                    key={n.label}
                    variant="outline"
                    size="sm"
                    disabled={!canSend || !!gate.lock || !!props.pendingNudge}
                    {...busyProps(!!sending && !sending.task && sending.label === n.label)}
                    onClick={() => {
                      setSentAt(Date.now());
                      nudge(n);
                    }}
                  >
                    {sending && !sending.task && sending.label === n.label && <Spin />}
                    {n.label}
                  </Button>
                ))}
              {scopes.map(({ entry }) => (
                <Button key={entry.key} size="sm" variant="outline" onClick={() => props.onScope?.(entry.key)}>
                  Open Scope{entry.task && ` · ${entry.task.name}`}
                </Button>
              ))}
              {items
                .filter((i) => i.kind !== "card" || !i.card.statusAsk || i.id !== first?.id)
                .map((i) => (
                  <Button key={i.id} size="sm" variant={options.length ? "outline" : "default"} onClick={() => setAnswer(i.id === answer ? null : i.id)}>
                    {i.kind === "review"
                      ? "Review proof"
                      : i.kind === "action"
                        ? items.length > 1
                          ? `Open action ${items.indexOf(i) + 1}`
                          : "Open action"
                        : items.length > 1
                          ? i.title
                          : "Answer"}
                  </Button>
                ))}
              {first?.kind === "card" && options.length > 0 &&
                [...options.slice(1), options[0]].map(o => (
                  <Button
                    variant={o === options[0] ? "default" : "outline"}
                    key={o.id}
                    disabled={!!gate.lock || !arming.isArmed(first.id, first.card.rev)}
                    {...busyProps(writing === o.id)}
                    onClick={() => {
                      answerCard(o.id, o.id, "");
                      onPick(p.slug);
                      setSentAt(Date.now());
                    }}
                  >
                    {writing === o.id && <Spin />}
                    {o.label}
                  </Button>
                ))}
            </div>
            {model.guarded && (
              <span className="move-meta">
                <Inbox className="move-ico" aria-hidden />
                A merge needs its own card.
              </span>
            )}
          </>
        )}
        {(current ? !hasReply : !statusAsk || pending) && (
          <Composer project={p} now={now} cos={cos} busy={!!gate.lock} unavailable={!canSend} refetchAll={after} onFocus={() => markSeen(p, after)} compact singleLine />
        )}
      </div>
      {current && (
        <div className="move-body" ref={control}>
          <OwnerControl key={current.id} current={current} arming={arming} props={props} />
        </div>
      )}
      {open && (
        <div className="move-body">
          <div>
            <h3>Lead update{st && ` · ${whenAgo(st.updatedAt, now)}`}</h3>
            {st?.update?.workingOn.map((line, i) => (
              <div key={i}>{line}</div>
            ))}
            {where && <div>{where}</div>}
            {!statusAsk && st?.update?.needs}
          </div>
          <div>
            <h3>Open tasks</h3>
            {openTasks
              ? openTasks.length
                ? openTasks.map((t) => (
                    <div key={t.id} className="move-line">
                      {t.title}
                      {t.column === "blocked" || t.column === "waiting" ? <span className="move-meta"> · {t.why}</span> : null}
                      {t.column === "blocked" && canSend && (
                        <div className="move-actions">
                          <Button
                            size="xs"
                            disabled={!!gate.lock || !!props.pendingNudge}
                            variant="outline"
                            {...busyProps(sending?.task === t.id && sending.label === "What unblocks it?")}
                            onClick={() =>
                              nudge({
                                to: p.slug,
                                task: t.id,
                                label: "What unblocks it?",
                                text: `What would unblock "${t.title}"? File a card if you need me.`,
                              })
                            }
                          >
                            {sending?.task === t.id && sending.label === "What unblocks it?" && <Spin />}
                            What unblocks it?
                          </Button>
                          <Button
                            size="xs"
                            disabled={!!gate.lock || !!props.pendingNudge}
                            variant="outline"
                            {...busyProps(sending?.task === t.id && sending.label === "Skip this task")}
                            onClick={() =>
                              nudge({
                                to: p.slug,
                                task: t.id,
                                label: "Skip this task",
                                text: `Skip "${t.title}" and carry on with the other tasks.`,
                              })
                            }
                          >
                            {sending?.task === t.id && sending.label === "Skip this task" && <Spin />}
                            Skip this task
                          </Button>
                        </div>
                      )}
                    </div>
                  ))
                : "No open tasks"
              : loadingTasks ? (
                <div role="status" aria-label="Loading the open tasks">
                  <Bar w="l" />
                  <Bar w="m" />
                </div>
              ) : (
                plan
                  .filter((s) => s.state === "current" || s.state === "next")
                  .map((t) => (
                    <div key={t.title}>
                      {t.title}
                      {t.blocker && ` · Blocked by ${t.blocker}`}
                    </div>
                  ))
              )}
          </div>
          {tasks.length > 0 && (
            <div>
              <h3>Shipped</h3>
              {tasks.map((task) => (
                <ShippedTask key={task.id} task={task} />
              ))}
            </div>
          )}
          {earlier.length > 0 && (
            <section className="grid gap-2">
              <h3>Earlier with the lead</h3>
              {earlier.map((entry) => (
                <Trail key={entry.id} entry={entry} now={now} />
              ))}
            </section>
          )}
          <Button className="justify-self-start" size="sm" variant="link" onClick={() => props.openProject(p.slug)}>
            Open project
          </Button>
        </div>
      )}

    </div>
  );
}

export function MoveProjects(live: Props) {
  const phone = useTouchPhone();
  const root = useRef<HTMLDivElement>(null);
  const arming = useArming(root);
  const drawn = useRef(live);
  const props = gate.pointerDown || gate.lock ? drawn.current : live;
  useLayoutEffect(() => {
    drawn.current = props;
  });

  const [sinceView, setSinceView] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [since, setSince] = useState(() => {
    const at = Number(storage()?.getItem("orch.projects.since"));
    return at > 0 && at <= Date.now() ? at : lastWeekday(Date.now());
  });
  const [before, setBefore] = useState<BoardShipped["next"]>(null);
  const [earlier, setEarlier] = useState<Task[]>([]);
  const q = experimental_useRpcQuery({ contract: rpcContract, method: "boardShipped", input: { since, zone: ZONE, before, limit: 200 } });
  const board = experimental_useRpcQuery({
    contract: rpcContract,
    method: "workBoard",
    input: { since },
    enabled: !sinceView,
  });
  useChangeNotice((n) => {
    if (!sinceView && touches(n, "workBoard")) void board.refetch();
    if (touches(n, "boardShipped")) void q.refetch();
  });
  const data = q.data?.since === since ? q.data : null;
  const tasks = [
    ...new Map([...earlier, ...(data?.tasks ?? []).filter((t) => t.at !== null && t.at >= since)].map((t) => [t.id, t])).values(),
  ];
  const setCut = (at: number) => {
    if (!Number.isFinite(at) || at < 0 || at > Date.now()) return;
    setEarlier([]);
    setBefore(null);
    setSince(at);
    storage()?.setItem("orch.projects.since", String(at));
  };
  const [pending, setPending] = useState<{ slug: string; n: Nudge } | null>(null);
  const [sending, setSending] = useState<{ slug: string; n: Nudge } | null>(null);
  const [nudgeError, setNudgeError] = useState("");
  const cancel = useRef<(() => void) | null>(null);
  useEffect(() => () => cancel.current?.(), []);
  const undo = () => {
    cancel.current?.();
    cancel.current = null;
    setPending(null);
  };
  const itemsByAge = [...props.queue, ...props.reviews].sort((a, b) => a.at - b.at);
  const rows = props.projects
    .filter((p) => !p.archivedAt)
    .map((p) => {
      const items = itemsByAge.filter(item => item.project === p.slug);
      return { p, items, model: moveOf(p, items, props.projects) };
    });
  const latestTrail = rows
    .map((r) => r.p.trail?.[0])
    .filter((x) => x !== undefined)
    .sort((a, b) => b.at - a.at)[0]?.id;
  const ungrouped = itemsByAge.filter((item) => !rows.some((row) => row.p.slug === item.project));
  return (
    <div ref={root} className="move-list" data-move-projects="">
      {sheet}
      {nudgeError && <p role="alert">{nudgeError}</p>}
      <div className="move-head">
        <h1 className="text-base font-semibold">Projects</h1>
        <ToggleGroup
          type="single"
          variant="outline"
          value={sinceView ? "since" : "now"}
          onValueChange={(v) => v && setSinceView(v === "since")}
        >
          <ToggleGroupItem value="now">Now</ToggleGroupItem>
          <ToggleGroupItem value="since">
            Since {shortWhen(since, props.now)} · {data ? data.count : <Bar w="n" />}
          </ToggleGroupItem>
        </ToggleGroup>
        {sinceView && (
          <>
            <Input
              className="w-auto"
              aria-label="Since time"
              type="datetime-local"
              value={new Date(since - new Date(since).getTimezoneOffset() * 60000).toISOString().slice(0, 16)}
              onChange={(e) => setCut(new Date(e.target.value).getTime())}
            />
            <Button variant="outline" onClick={() => setCut(Date.now())}>
              Mark as seen
            </Button>
          </>
        )}
      </div>
      <div className="move-meta">
        {sinceView ? (
          <>
            {data ? data.count : <Bar w="n" />} tasks shipped
            {data && ` · ${tasks.reduce((n, t) => n + t.prs.length, 0)} linked PRs · ${tasks.reduce((n, t) => n + t.deliverables.length, 0)} proofs${tasks.length < data.count ? " on loaded tasks" : ""}`}
          </>
        ) : (
          <>
            {`${props.queue.length} need you · ${rows.length} projects · `}
            {data ? data.count : <Bar w="n" />} shipped
          </>
        )}
      </div>
      {boardSetting}
      {q.error && (
        <p role="alert">
          Couldn’t read shipped tasks. <Button onClick={() => void q.refetch()}>Retry</Button>
        </p>
      )}
      {!sinceView && ungrouped.length > 0 && (
        <section className="move-group">
          <h2>Your move · Other asks</h2>
          <div className="grid gap-2">
            {ungrouped.map((item) => (
              <OwnerControl key={item.id} current={item} arming={arming} props={props} />
            ))}
          </div>
        </section>
      )}
      {sinceView && !data && !q.error && earlier.length === 0 && (
        <div role="status" aria-label="Loading the shipped tasks">
          {[0, 1, 2].map((i) => (
            <section key={i} className="move-group move-box p-3">
              <h2>
                <Bar w="s" />
              </h2>
              <Bar w="l" />
              <Bar w="m" />
              <Bar w="l" />
            </section>
          ))}
        </div>
      )}
      {sinceView
        ? data?.projects
            .filter((p) => p.since > 0)
            .sort((a, b) => b.since - a.since)
            .map((p) => (
              <section key={p.slug} className="move-group move-box p-3">
                <h2>
                  {p.slug}
                  <span className="move-meta">
                    <CircleCheck className="move-ico" aria-label="Shipped" />+{p.since}
                  </span>
                </h2>
                {tasks
                  .filter((t) => t.project === p.slug)
                  .slice(0, expanded === p.slug ? undefined : 3)
                  .map((t) => (
                    <ShippedTask key={t.id} task={t} />
                  ))}
                {p.since > 3 && (
                  <Button size="xs" variant="link" onClick={() => setExpanded(expanded === p.slug ? null : p.slug)}>
                    {expanded === p.slug ? "Show less" : `and ${p.since - 3} more`}
                  </Button>
                )}
              </section>
            ))
        : GROUPS.map((group) => {
            const groupRows = rows.filter((r) => r.model.group === group);
            return groupRows.length ? (
              <section className="move-group" key={group}>
                <h2>
                  {group}
                  <span className="move-meta">
                    {group === "Your move"
                      ? `${groupRows.reduce((total, row) => total + row.items.filter(item => item.kind !== "review").length, 0)} asks · ${groupRows.length} project${groupRows.length === 1 ? "" : "s"}`
                      : groupRows.length}
                  </span>
                </h2>
                <div className="move-box">
                  {groupRows.map((r) => (
                    <ProjectRow
                      key={r.p.slug}
                      {...r}
                      tasks={tasks.filter((t) => t.project === r.p.slug)}
                      arming={arming}
                      props={{ ...props, phone, pendingNudge: !!pending, latestTrail }}
                      openTasks={board.data?.projects.find((p) => p.slug === r.p.slug)?.tasks.filter((t) => t.column !== "shipped")}
                      shipped={data ? (data.projects.find((p) => p.slug === r.p.slug)?.since ?? 0) : undefined}
                      loadingTasks={board.data === undefined && !board.error}
                      sending={sending?.slug === r.p.slug ? sending.n : null}
                      pending={pending?.slug === r.p.slug ? pending.n : null}
                      undo={undo}
                      nudge={(n) => {
                        if (cancel.current) return;
                        setNudgeError("");
                        setPending({ slug: r.p.slug, n });
                        cancel.current = delayedNudge(() => {
                          cancel.current = null;
                          setPending(null);
                          const w = directWrite(n.to, n.text, null, [], n.task);
                          setSending({ slug: r.p.slug, n });
                          void write(w.path, w.body, { kind: "other", where: `lead:${n.to}`, after: props.after }).then((result) => {
                            setSending(null);
                            if (result?.ok) props.onPick(n.to);
                            else setNudgeError(result?.message || "The message could not be sent. Try again.");
                          });
                        });
                      }}
                    />
                  ))}
                </div>
              </section>
            ) : null;
          })}
      {sinceView && data?.next && tasks.length < data.count && (
        <Button
          variant="outline"
          onClick={() => {
            setEarlier(tasks);
            setBefore(data.next);
          }}
        >
          More shipped tasks
        </Button>
      )}
    </div>
  );
}
