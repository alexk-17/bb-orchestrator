import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { ChevronDown, ChevronRight, MessageSquare } from "lucide-react";
import { BOARD_COLUMNS, type BoardColumn, type BoardTask, type Projects } from "../contract.ts";
import { planBar, planOf } from "../core/status.ts";
import { COLUMN_LABEL, WAITING_WORD, shipBars, stateWordOf, type BoardLane, type WaitingRow } from "./work-board-model.ts";
import { KIND_TONES, css, tint, type KindKey, type Tone } from "./palette.ts";
import { toneVars } from "./project-colour.ts";
import { cx } from "./ui.tsx";

export const LANES_MIN = 920;

const ROW_GROUP: Record<WaitingRow["kind"], KindKey> = { decide: "asked", review: "deliverable", do: "deferred", merge: "approved" };

const kindStyle = (group: KindKey | null) => (group ? { background: tint(KIND_TONES[group]), color: css(KIND_TONES[group]) } : undefined);

export const lanesCss = /* css */ `
.wb-lanes { display: flex; flex-direction: column; min-width: 0; }
.wb-lane, .wb-lanes-h { display: grid; grid-template-columns: clamp(200px, 21%, 252px) repeat(6, minmax(0, 1fr)); column-gap: 4px; min-width: 0; }
.wb-lanes-h { position: sticky; top: var(--wb-head-h, 0px); z-index: 2; background: var(--background); padding: 2px 0; }
.wb-lanes-h > span { display: flex; justify-content: space-between; align-items: baseline; gap: 4px; padding: 0 4px; font-size: 12px; font-weight: 600; line-height: 20px; text-transform: uppercase; color: var(--muted-foreground); white-space: nowrap; overflow: hidden; }
.wb-lanes-h > span > em { font-style: normal; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.wb-lane { border-top: 1px solid var(--border); padding: 2px 0; }
.wb-lane.open { background: color-mix(in srgb, var(--foreground) 4%, var(--background)); border-radius: 8px; border-top-color: transparent; box-shadow: 0 0 0 1px var(--input); padding: 6px; margin: 4px -6px; }
.wb-lane.open + .wb-lane { border-top-color: transparent; }
.wb-lane.open > .wb-pcell { align-self: start; }
.wb-cell { padding: 3px; display: flex; flex-direction: column; gap: 3px; min-width: 0; border-radius: 6px; background: var(--orch-wash); }
.wb-cell[data-column="waiting"] { background: color-mix(in srgb, var(--warning, ${css(KIND_TONES.deferred)}) 14%, transparent); }
.wb-cell[data-column="blocked"] { background: color-mix(in srgb, var(--destructive, ${css(KIND_TONES.alarm)}) 10%, transparent); }
.wb-cell[data-column="shipped"] { background: color-mix(in srgb, var(--success, ${css(KIND_TONES.approved)}) 12%, transparent); }
.wb-cell.empty { background: none; }
.wb-pcell { display: grid; grid-template-columns: auto minmax(0, 1fr); align-content: center; column-gap: 8px; row-gap: 1px; min-width: 0; padding: 3px 8px 3px 2px; border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.wb-pcell:hover { background: var(--orch-wash); }
.wb-pcell:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
.wb-pname { grid-column: 1 / -1; display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 14px; line-height: 20px; }
.wb-pname b { font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
.wb-pname svg { width: 14px; height: 14px; flex: none; color: var(--muted-foreground); }
.wb-dot { width: 8px; height: 8px; border-radius: 9999px; flex: none; background: var(--wb-tone, var(--muted-foreground)); }
.wb-badge { min-width: 20px; height: 20px; padding: 0 6px; border-radius: 9999px; flex: none; font-size: 11px; font-weight: 600; line-height: 20px; text-align: center; background: ${tint(KIND_TONES.asked)}; color: ${css(KIND_TONES.asked)}; }
.wb-pm { grid-row: 2; grid-column: 1; display: flex; align-items: center; gap: 6px; padding-left: 20px; height: 16px; }
.wb-now { grid-row: 2; grid-column: 2; min-width: 0; font-size: 12px; line-height: 16px; color: var(--muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wb-now.wide { grid-column: 1 / -1; padding-left: 20px; }
.wb-meter { display: inline-flex; gap: 1.5px; flex: none; }
.wb-meter i { width: 4px; height: 9px; border-radius: 1.5px; background: color-mix(in srgb, var(--foreground) 20%, transparent); }
.wb-meter i[data-state="done"] { background: color-mix(in srgb, var(--success, ${css(KIND_TONES.approved)}) 80%, transparent); }
.wb-meter i[data-state="active"] { background: var(--primary); }
.wb-meter i[data-state="waiting"] { background: var(--warning, ${css(KIND_TONES.deferred)}); }
.wb-meter i[data-state="blocked"] { background: var(--destructive, ${css(KIND_TONES.alarm)}); }
.wb-frac { font-size: 12px; line-height: 16px; color: var(--muted-foreground); font-variant-numeric: tabular-nums; flex: none; }
.wb-mini { display: block; width: 100%; min-width: 0; padding: 2px 6px; border: 1px solid var(--border); border-radius: 5px; background: var(--card); color: inherit; font: inherit; text-align: left; overflow-wrap: anywhere; }
.wb-mini[role="button"], a.wb-mini { cursor: pointer; text-decoration: none; }
.wb-mini:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
.wb-mini.selected { box-shadow: 0 0 0 2px var(--ring); }
.wb-mini .t { font-size: 12px; font-weight: 500; line-height: 16px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.wb-lane.open .wb-mini .t { -webkit-line-clamp: 4; }
.wb-rp { display: block; font-size: 12px; line-height: 16px; color: var(--muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wb-k { display: inline-flex; align-items: center; height: 20px; padding: 0 6px; margin-right: 4px; border-radius: 9999px; font-style: normal; font-size: 11px; font-weight: 600; line-height: 20px; white-space: nowrap; background: var(--accent); color: var(--muted-foreground); }
.wb-note { display: flex; align-items: center; gap: 4px; min-height: 20px; padding: 0 5px; border: 1px dashed var(--input); border-radius: 5px; font-size: 12px; color: var(--muted-foreground); min-width: 0; }
.wb-note svg { width: 12px; height: 12px; flex: none; }
.wb-note span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wb-ship { display: grid; grid-template-columns: auto auto minmax(0, 1fr); align-items: center; gap: 6px; height: 22px; padding: 0 4px; min-width: 0; }
.wb-ship b { font-size: 14px; font-variant-numeric: tabular-nums; }
.wb-ship .l { font-size: 12px; color: var(--muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wb-bars { display: inline-flex; align-items: flex-end; gap: 1.5px; height: 14px; }
.wb-bars i { width: 4px; border-radius: 1px; background: color-mix(in srgb, var(--success, ${css(KIND_TONES.approved)}) 75%, transparent); }
.wb-bars i[data-zero] { background: color-mix(in srgb, var(--muted-foreground) 25%, transparent); }
.wb-quiet { display: flex; flex-wrap: nowrap; align-items: center; gap: 4px 14px; overflow: hidden; white-space: nowrap; width: 100%; padding: 6px 4px; border: 0; border-top: 1px solid var(--border); background: none; color: var(--muted-foreground); font: inherit; font-size: 12px; text-align: left; cursor: pointer; }
.wb-quiet:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
.wb-quiet > span { display: inline-flex; align-items: center; gap: 6px; flex: none; }
.wb-quiet > b { flex: none; display: inline-flex; align-items: center; gap: 4px; color: var(--foreground); font-weight: 600; }
.wb-quiet svg { width: 14px; height: 14px; }
@media (pointer: coarse) {
  .wb-mini, .wb-pcell, .wb-quiet { min-height: 44px; }
  .wb-mini { display: flex; align-items: center; }
}
`;

type Project = Projects[number];

/** A card-like control, as the board's cards are: Enter and Space press it like a click. */
const pressable = (onPress: () => void) => ({
  role: "button",
  tabIndex: 0,
  onClick: onPress,
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    onPress();
  },
});

export interface LanesProps {
  lanes: readonly BoardLane[];
  totals: Record<BoardColumn, number>;
  open: string | null;
  quietOpen: boolean;
  /** False until Needs you has loaded: Waiting on you's total isn't known yet. */
  waitsKnown?: boolean;
  /** False while the board drawn is from another period than the one picked. */
  shipKnown?: boolean;
  projects: ReadonlyMap<string, Project>;
  tones: ReadonlyMap<string, Tone> | null;
  since: number;
  now: number;
  selected: string | null;
  onLane: (slug: string) => void;
  onQuiet: () => void;
  onOpen: (task: string) => void;
  card: (t: BoardTask) => ReactNode;
}

function Meter({ p }: { p: Project | undefined }) {
  const s = p?.status;
  const plan = s ? (p.plan ?? planOf(s, () => null)) : null;
  if (!plan?.total) return <span className="wb-now wide">{s?.goal || "No plan yet"}</span>;
  return (
    <>
      <span className="wb-pm">
        <span className="wb-meter" role="img" aria-label={`Plan: ${plan.done} of ${plan.total} done`}>
          {planBar(plan).map((x, i) => (
            <i key={i} data-state={x} />
          ))}
        </span>
        <span className="wb-frac">
          {plan.done}/{plan.total}
        </span>
      </span>
      <span className="wb-now" title="The step in progress" data-lane-now="">
        {plan.current?.title ?? "No step in progress"}
      </span>
    </>
  );
}

const noteOf = (p: Project | undefined): string | null => (p?.status?.waitingOn.kind === "owner" ? p.status.waitingOn.label : null);

export function WaitingMini({ r, selected, onOpen, project = false, drags = false }: { r: WaitingRow; selected: string | null; onOpen: (task: string) => void; project?: boolean; drags?: boolean }) {
  const title = (
    <span className="t">
      <i className="wb-k" style={kindStyle(ROW_GROUP[r.kind])}>
        {WAITING_WORD[r.kind]}
      </i>
      {r.title}
    </span>
  );
  const body = (
    <>
      {title}
      {project ? <span className="wb-rp">{r.project}</span> : null}
    </>
  );
  const data = { "data-waiting-row": r.key, "data-waiting-kind": r.kind, title: r.title };
  if (r.task) {
    const task = r.task;
    return (
      <div className={cx("wb-mini", selected === task && "selected")} aria-pressed={selected === task} {...pressable(() => onOpen(task))} {...data} {...(drags ? { "data-task": task, "data-column": "waiting" } : {})}>
        {body}
      </div>
    );
  }
  if (r.open.kind === "pr")
    return (
      <a className="wb-mini" href={r.open.url} target="_blank" rel="noreferrer" {...data}>
        {body}
      </a>
    );
  return (
    <div className="wb-mini" {...data}>
      {body}
    </div>
  );
}

function TaskMini({ t, selected, onOpen }: { t: BoardTask; selected: string | null; onOpen: (task: string) => void }) {
  const word = stateWordOf(t);
  return (
    <div className={cx("wb-mini", selected === t.id && "selected")} aria-pressed={selected === t.id} title={t.title} data-task={t.id} data-column={t.column} {...pressable(() => onOpen(t.id))}>
      <span className="t">
        {word ? (
          <i className="wb-k" style={kindStyle(word.group)} data-state-word="">
            {word.text}
          </i>
        ) : null}
        {t.title}
      </span>
    </div>
  );
}

function Shipped({ tasks, known, since, now, open, selected, onOpen, card }: { tasks: BoardTask[]; known: boolean; open: boolean } & Pick<LanesProps, "since" | "now" | "selected" | "onOpen" | "card">) {
  // shipped in the period; one shipped earlier is drawn only while it still holds a review or a merge
  const inPeriod = (t: BoardTask) => t.since !== null && t.since >= since;
  const dated = tasks.filter(inPeriod);
  return (
    <>
      {dated.length ? <ShipLine tasks={dated} known={known} since={since} now={now} /> : null}
      {tasks.filter((t) => !inPeriod(t)).map((t) => (open ? <div key={t.id}>{card(t)}</div> : <TaskMini key={t.id} t={t} selected={selected} onOpen={onOpen} />))}
    </>
  );
}

function ShipLine({ tasks, known, since, now }: { tasks: BoardTask[]; known: boolean; since: number; now: number }) {
  const bars = shipBars(tasks, since, now);
  const top = Math.max(1, ...bars);
  return (
    <div className="wb-ship" title={`Latest: ${tasks[0]!.title}`} data-ship-line="">
      <b title={known ? undefined : "The picked period hasn't loaded"}>{known ? tasks.length : "…"}</b>
      <span className="wb-bars" role="img" aria-label={`Shipped per day: ${bars.join(", ")}`}>
        {bars.map((n, i) => (
          <i key={i} style={{ height: n ? `${Math.max(14, Math.round((n / top) * 100))}%` : "30%" }} data-zero={n ? undefined : ""} />
        ))}
      </span>
      <span className="l">{tasks[0]!.title}</span>
    </div>
  );
}

function Lane({ l, open, p, tone, waitsKnown, shipKnown, since, now, selected, onLane, onOpen, card }: { l: BoardLane; open: boolean; p: Project | undefined; tone: Tone | undefined; waitsKnown: boolean; shipKnown: boolean } & Pick<LanesProps, "since" | "now" | "selected" | "onLane" | "onOpen" | "card">) {
  const note = noteOf(p);
  return (
    <div className={cx("wb-lane", open && "open")} data-lane={l.slug} data-open={open || undefined} data-quiet={l.quiet || undefined}>
      <div className="wb-pcell" aria-expanded={open} data-lane-toggle={l.slug} {...pressable(() => onLane(l.slug))}>
        <span className="wb-pname">
          {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
          <span className="wb-dot" style={toneVars(tone)} aria-hidden />
          <b>{l.slug}</b>
          {waitsKnown && l.rows.length ? (
            <span className="wb-badge" title="Waiting on you" data-lane-badge={l.rows.length}>
              {l.rows.length}
            </span>
          ) : null}
        </span>
        <Meter p={p} />
      </div>
      {BOARD_COLUMNS.map((c) => {
        const tasks = l.cells[c];
        const rows = c === "waiting" ? l.rows : [];
        const empty = !tasks.length && !rows.length;
        return (
          <section key={c} className={cx("wb-cell", empty && "empty")} data-column={c} data-project={l.slug} aria-label={`${l.slug}: ${COLUMN_LABEL[c]}`}>
            {rows.map((r) => (
              <WaitingMini key={r.key} r={r} selected={selected} onOpen={onOpen} />
            ))}
            {c === "shipped" ? <Shipped tasks={tasks} known={shipKnown} since={since} now={now} open={open} selected={selected} onOpen={onOpen} card={card} /> : tasks.map((t) => (open ? <div key={t.id}>{card(t)}</div> : <TaskMini key={t.id} t={t} selected={selected} onOpen={onOpen} />))}
            {c === "waiting" && note ? (
              <div className="wb-note" title="The lead's own note. Not counted." data-lead-note="">
                <MessageSquare aria-hidden />
                <span>Lead's note: {note}</span>
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

export function Lanes({ lanes, totals, open, quietOpen, waitsKnown = true, shipKnown = true, projects, tones, since, now, selected, onLane, onQuiet, onOpen, card }: LanesProps) {
  const busy = lanes.filter((l) => !l.quiet);
  const quiet = lanes.filter((l) => l.quiet);
  const quietLine = useRef<HTMLDivElement>(null);
  // closing a quiet lane while its group is folded removes the toggle just pressed: focus goes to the quiet line
  const toggle = (slug: string) => {
    const hides = !quietOpen && slug === open && quiet.some((l) => l.slug === slug);
    onLane(slug);
    if (hides) requestAnimationFrame(() => quietLine.current?.focus());
  };
  const lane = (l: BoardLane) => <Lane key={l.slug} l={l} open={l.slug === open} p={projects.get(l.slug)} tone={tones?.get(l.slug)} waitsKnown={waitsKnown} shipKnown={shipKnown} since={since} now={now} selected={selected} onLane={toggle} onOpen={onOpen} card={card} />;
  return (
    <div className="wb-lanes" data-board-lanes="">
      <div className="wb-lanes-h" data-lanes-head="">
        <span>
          <em>Project</em>
        </span>
        {BOARD_COLUMNS.map((c) => (
          <span key={c} data-stage-total={c}>
            <em>{COLUMN_LABEL[c]}</em>
            {c === "waiting" && !waitsKnown ? (
              <b className="tabular-nums" title="Needs you hasn't loaded">…</b>
            ) : c === "shipped" && !shipKnown ? (
              <b className="tabular-nums" title="The picked period hasn't loaded">…</b>
            ) : (
              <b className="tabular-nums">{totals[c]}</b>
            )}
          </span>
        ))}
      </div>
      {busy.map(lane)}
      {quiet.length ? (
        <div ref={quietLine} className="wb-quiet" aria-expanded={quietOpen} data-quiet-toggle="" {...pressable(onQuiet)}>
          <b>
            {quietOpen ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
            {quiet.length} quiet
          </b>
          {quiet.map((l) => (
            <span key={l.slug}>
              <span className="wb-dot" style={toneVars(tones?.get(l.slug))} aria-hidden />
              {l.slug}
            </span>
          ))}
        </div>
      ) : null}
      {quiet.filter((l) => quietOpen || l.slug === open).map(lane)}
    </div>
  );
}
