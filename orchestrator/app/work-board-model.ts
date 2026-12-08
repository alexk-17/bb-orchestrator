import { BOARD_COLUMNS, COLUMN_LABEL, type BoardAttachments, type BoardColumn, type BoardTask, type NeedsYou, type Scope, type WorkBoard } from "../contract.ts";
import { prKind, type KindKey } from "./palette.ts";

export { COLUMN_LABEL };

export interface LensMove {
  from: BoardColumn | "dropped" | null;
  to: BoardColumn | "dropped";
  at: number;
  isNew: boolean;
}
export interface BoardLens {
  since: number | null;
  moved: Record<string, LensMove>;
  onlyMoved: boolean;
  pick?: { key: string; ids: string[] } | null;
}

export type WaitingKind = "decide" | "review" | "do" | "merge";
export type WaitingOpen = { kind: "card"; id: string } | { kind: "action"; id: string } | { kind: "prompt"; id: string; threadId: string } | { kind: "deliverable"; id: string } | { kind: "pr"; url: string };
export interface WaitingRow {
  key: string;
  kind: WaitingKind;
  title: string;
  project: string;
  at: number | null;
  task: string | null;
  open: WaitingOpen;
}

const WAITING_ORDER: Record<WaitingKind, number> = { decide: 0, review: 1, do: 2, merge: 3 };
const promptProject = (address: string): string | null => /^(?:lead|thread):([^:]+)/.exec(address)?.[1] ?? null;
const msOf = (s: string | null | undefined): number | null => (s ? Date.parse(s) || null : null);

/**
 * Everything on the board's projects that waits on the owner, one row each: open owner cards wherever they hang (a
 * shipped task, no task, a task older than the board's window), owner actions still requested or accepted, prompts,
 * deliverables in review and PRs ready to merge. Ordered Decide, Review, Do, Merge, oldest first. Never a lead's
 * free text.
 */
export function waitingOf(board: WorkBoard, needs: NeedsYou | undefined): WaitingRow[] {
  const onBoard = new Set(board.projects.map((p) => p.slug));
  const taskOfCard = new Map<string, BoardTask>();
  for (const p of board.projects) for (const t of p.tasks) for (const c of t.cards) taskOfCard.set(c.id, t);
  const rows: WaitingRow[] = [];
  const seen = new Set<string>();
  const add = (r: WaitingRow) => {
    if (!onBoard.has(r.project) || seen.has(r.key)) return;
    seen.add(r.key);
    rows.push(r);
  };
  for (const c of needs?.cards ?? []) {
    const t = taskOfCard.get(c.id);
    const project = t?.project ?? c.project;
    if (project) add({ key: `card:${c.id}`, kind: "decide", title: c.title, project, at: msOf(c.askedAt), task: t?.id ?? null, open: { kind: "card", id: c.id } });
  }
  const later = new Set((needs?.deferred ?? []).map((c) => c.id));
  for (const p of board.projects) {
    const spots: { t: BoardTask | null; a: BoardAttachments }[] = [...p.tasks.map((t) => ({ t, a: t })), { t: null, a: p.unfiled }];
    for (const { t, a } of spots) {
      for (const c of a.cards) if (c.ownerWaits && !c.held && !c.deferred && !later.has(c.id)) add({ key: `card:${c.id}`, kind: "decide", title: c.title, project: p.slug, at: c.askedAt, task: t?.id ?? null, open: { kind: "card", id: c.id } });
      for (const d of a.deliverables) if (d.state === "review") add({ key: `deliverable:${d.id}`, kind: "review", title: d.title, project: p.slug, at: d.at, task: t?.id ?? null, open: { kind: "deliverable", id: d.id } });
      for (const pr of a.prs)
        if (pr.state === "open" && pr.wait === "merge") {
          const which = pr.number ? `PR #${pr.number}` : "a PR";
          add({ key: `pr:${p.slug}:${pr.url}`, kind: "merge", title: t ? `${t.title}: ${which} is ready` : `${which[0]!.toUpperCase()}${which.slice(1)} is ready`, project: p.slug, at: pr.at, task: t?.id ?? null, open: { kind: "pr", url: pr.url } });
        }
    }
  }
  for (const x of needs?.actions ?? [])
    if (x.state === "requested" || x.state === "accepted") add({ key: `action:${x.id}`, kind: "do", title: x.title, project: x.project, at: x.requested_at ?? x.updated, task: null, open: { kind: "action", id: x.id } });
  for (const i of needs?.interactions ?? []) {
    const project = promptProject(i.address);
    if (project) add({ key: `prompt:${i.id}`, kind: "do", title: i.title, project, at: msOf(i.since), task: null, open: { kind: "prompt", id: i.id, threadId: i.threadId } });
  }
  return rows.sort((a, b) => WAITING_ORDER[a.kind] - WAITING_ORDER[b.kind] || (a.at ?? Infinity) - (b.at ?? Infinity));
}

/** The lane badges: each project's Waiting on you rows. */
export function waitingBadges(rows: readonly WaitingRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.project, (out.get(r.project) ?? 0) + 1);
  return out;
}

/** The Waiting on you column's count, for every project or one. */
export const waitingCount = (rows: readonly WaitingRow[], project: string | null): number => rows.filter((r) => !project || r.project === project).length;

const lensed = (all: BoardTask[], lens: BoardLens | null): BoardTask[] => {
  const picked = lens?.pick ? new Set(lens.pick.ids) : null;
  return picked ? all.filter((t) => picked.has(t.id)) : lens?.onlyMoved ? all.filter((t) => Object.hasOwn(lens.moved, t.id)) : all;
};

/** Under a lens, the rows of the tasks it shows (a PR's row with any shown task holding that PR); a row on no task belongs to no pick. */
const lensedRows = (rows: readonly WaitingRow[], shown: readonly BoardTask[], lens: BoardLens | null): WaitingRow[] => {
  if (!lens?.pick && !lens?.onlyMoved) return [...rows];
  const ids = new Set(shown.map((t) => t.id));
  const prs = new Set(shown.flatMap((t) => t.prs.map((p) => `${t.project}:${p.url}`)));
  return rows.flatMap((r) => {
    if (r.task === null) return [];
    if (ids.has(r.task)) return [r];
    const url = r.open.kind === "pr" ? r.open.url : null;
    const holder = url && prs.has(`${r.project}:${url}`) ? shown.find((t) => t.project === r.project && t.prs.some((p) => p.url === url)) : undefined;
    if (!holder) return [];
    const n = holder.prs.find((p) => p.url === url)!.number;
    return [{ ...r, task: holder.id, title: `${holder.title}: ${n ? `PR #${n}` : "a PR"} is ready` }];
  });
};

const columnSort = (column: BoardColumn, mine: BoardTask[]): BoardTask[] => {
  if (column === "shipped") mine.sort((a, b) => (b.since ?? 0) - (a.since ?? 0));
  else if (column === "waiting" || column === "blocked") mine.sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity));
  return mine;
};

export function columnsOf(board: WorkBoard, project: string | null, lens: BoardLens | null = null): { column: BoardColumn; tasks: BoardTask[] }[] {
  const tasks = lensed(board.projects.filter((p) => !project || p.slug === project).flatMap((p) => p.tasks), lens);
  return BOARD_COLUMNS.map((column) => ({ column, tasks: columnSort(column, tasks.filter((t) => t.column === column)) }));
}

/** A column as the board draws it: Waiting on you holds the waiting rows, then any waiting task no row covers. */
export interface StageColumn {
  column: BoardColumn;
  tasks: BoardTask[];
  rows: WaitingRow[];
  /** Waiting tasks a row stands in for, so the row drags as its task would. */
  covered: ReadonlySet<string>;
  /** Waiting on you's rows and uncovered tasks together, in the List's project order. */
  mixed: ({ row: WaitingRow } | { task: BoardTask })[];
  /** The header's number: the rows for Waiting on you, else the tasks. */
  count: number;
}

const rankOf = (order: readonly string[]) => {
  const at = new Map(order.map((s, i) => [s, i]));
  return (slug: string) => at.get(slug) ?? order.length;
};

const unrowed = (tasks: BoardTask[], rows: readonly WaitingRow[]) => {
  const byRow = new Set(rows.flatMap((r) => (r.task ? [r.task] : [])));
  return { tasks: tasks.filter((t) => !byRow.has(t.id)), covered: new Set(tasks.filter((t) => byRow.has(t.id)).map((t) => t.id)) };
};
const NONE: ReadonlySet<string> = new Set();

/** Group by Stage: today's columns, cards in the List's project order, Waiting on you read from the one list. */
export function stagesOf(board: WorkBoard, project: string | null, lens: BoardLens | null, rows: readonly WaitingRow[], order: readonly string[]): StageColumn[] {
  const rank = rankOf(order);
  const shown = lensed(board.projects.filter((p) => !project || p.slug === project).flatMap((p) => p.tasks), lens);
  const mine = lensedRows(rows, shown, lens)
    .filter((r) => !project || r.project === project)
    .sort((a, b) => rank(a.project) - rank(b.project) || a.project.localeCompare(b.project));
  return columnsOf(board, project, lens).map(({ column, tasks }) => {
    const sorted = [...tasks].sort((a, b) => rank(a.project) - rank(b.project) || a.project.localeCompare(b.project));
    if (column !== "waiting") return { column, tasks: sorted, rows: [], covered: NONE, mixed: [], count: sorted.length };
    const left = unrowed(sorted, mine);
    const of = (x: { row: WaitingRow } | { task: BoardTask }) => ("row" in x ? x.row.project : x.task.project);
    const mixed = [...mine.map((row) => ({ row })), ...left.tasks.map((task) => ({ task }))].sort((a, b) => rank(of(a)) - rank(of(b)) || of(a).localeCompare(of(b)));
    return { column, ...left, rows: mine, mixed, count: mine.length };
  });
}

export interface BoardLane {
  slug: string;
  cells: Record<BoardColumn, BoardTask[]>;
  rows: WaitingRow[];
  covered: ReadonlySet<string>;
  /** Nothing open, nothing shipped since the picked time, and the owner's waits known to be none. */
  quiet: boolean;
}

/** Group by Project: one lane per project in the List's order; each cell sorted as its column is. */
export function lanesOf(board: WorkBoard, order: readonly string[], rows: readonly WaitingRow[], lens: BoardLens | null = null, waitsKnown = true): BoardLane[] {
  const rank = rankOf(order);
  return [...board.projects]
    .sort((a, b) => rank(a.slug) - rank(b.slug) || a.slug.localeCompare(b.slug))
    .map((p) => {
      const tasks = lensed(p.tasks, lens);
      const mine = lensedRows(rows, tasks, lens).filter((r) => r.project === p.slug);
      const cells = Object.fromEntries(BOARD_COLUMNS.map((c) => [c, columnSort(c, tasks.filter((t) => t.column === c))])) as Record<BoardColumn, BoardTask[]>;
      const { tasks: waiting, covered } = unrowed(cells.waiting, mine);
      cells.waiting = waiting;
      // an undated Shipped task stays on the board while the lead lists it, but shipped in no period
      const busy = BOARD_COLUMNS.some((c) => cells[c].some((t) => c !== "shipped" || t.since !== null));
      return { slug: p.slug, cells, rows: mine, covered, quiet: waitsKnown && !mine.length && !busy };
    });
}

/** The stage header's numbers over the lanes: tasks per stage, and the rows for Waiting on you. */
export function laneTotals(lanes: readonly BoardLane[]): Record<BoardColumn, number> {
  const out = Object.fromEntries(BOARD_COLUMNS.map((c) => [c, 0])) as Record<BoardColumn, number>;
  for (const l of lanes) for (const c of BOARD_COLUMNS) out[c] += c === "waiting" ? l.rows.length : l.cells[c].length;
  return out;
}

type Counted = { column: BoardColumn; tasks: readonly unknown[]; rows?: readonly unknown[] };
const filled = (c: Counted | undefined) => !!c && c.tasks.length + (c.rows?.length ?? 0) > 0;

export function firstColumn(cols: readonly Counted[]): BoardColumn {
  if (filled(cols.find((c) => c.column === "waiting"))) return "waiting";
  return cols.find(filled)?.column ?? "planned";
}

export function columnAfterPick(picked: BoardColumn | null, cols: readonly Counted[]): BoardColumn | null {
  return picked && filled(cols.find((c) => c.column === picked)) ? picked : null;
}

export const WAITING_WORD: Record<WaitingKind, string> = { decide: "Decide", review: "Review", do: "Do", merge: "Merge" };

/** A closed card's one state word: what is wrong first, then what is open. */
export function stateWordOf(t: BoardTask): { text: string; group: KindKey | null } | null {
  const open = t.prs.filter((p) => p.state === "open");
  const fix = open.filter((p) => p.wait === "blocked").length;
  if (fix) return { text: `${fix} to fix`, group: "alarm" };
  if (t.cards.some((c) => c.held)) return { text: "card held", group: "deferred" };
  const live = open.filter((p) => p.wait !== "merge");
  if (live.length > 1) return { text: `${live.length} PRs`, group: null };
  if (live.length === 1) return { text: live[0]!.wait === "ci" ? "CI" : live[0]!.wait === "review" ? "review" : "PR", group: null };
  if (t.prs.some((p) => p.state === "draft")) return { text: "draft", group: null };
  return null;
}

export function findCard(id: string, needs: NeedsYou | undefined, scope: Scope | undefined): { card: NeedsYou["cards"][number]; list: "cards" | "deferred"; scoping: boolean } | null {
  const open = needs?.cards.find((x) => x.id === id);
  if (open) return { card: open, list: "cards", scoping: false };
  const later = needs?.deferred.find((x) => x.id === id);
  if (later) return { card: later, list: "deferred", scoping: false };
  for (const p of scope?.projects ?? []) {
    const card = p.cards.find((x) => x.id === id);
    if (card) return { card, list: "cards", scoping: true };
  }
  return null;
}

export type Chip = { key: string; text: string; group: KindKey | null };

const prWord = (p: BoardTask["prs"][number]): string => {
  if (p.state === null) return "unknown";
  if (p.state === "merged") return "merged";
  if (p.state === "closed") return "closed";
  if (p.state === "draft") return "draft";
  if (p.wait === "ci") return "CI";
  if (p.wait === "review") return "review";
  if (p.wait === "merge") return "merge";
  if (p.wait === "blocked") return "fix";
  return "open";
};

export function chipsOf(t: BoardTask, max = 2): Chip[] {
  const chips: Chip[] = [];
  const live = t.threads.filter((x) => x.live);
  const failed = live.filter((x) => x.state === "blocked");
  if (failed.length) chips.push({ key: "thread-failed", text: failed.length === 1 ? "thread failed" : `${failed.length} threads failed`, group: "alarm" });
  const ok = live.length - failed.length;
  if (ok > 0) chips.push({ key: "threads", text: ok === 1 ? "1 thread" : `${ok} threads`, group: null });
  const prs = t.prs.filter((p) => p.state !== "closed" || t.prs.length === 1);
  for (const p of prs.slice(0, max)) chips.push({ key: `pr:${p.url}`, text: `${p.number ? `#${p.number}` : "PR"} ${prWord(p)}`, group: p.state === "merged" ? "merge" : prKind(p) });
  if (prs.length > max) chips.push({ key: "prs-more", text: `+${prs.length - max} PRs`, group: null });
  for (const d of t.deliverables.filter((x) => x.state !== "withdrawn"))
    chips.push({ key: `d:${d.id}`, text: d.state === "review" ? "deliverable" : d.state === "changes" ? "sent back" : d.state === "approved" ? "approved" : d.state, group: d.state === "review" ? "deliverable" : d.state === "changes" ? "changes" : d.state === "approved" ? "approved" : null });
  for (const c of t.cards) chips.push({ key: `c:${c.id}`, text: c.deferred ? "card deferred" : c.held ? "card held" : c.ownerWaits ? "card" : `card · ${c.level}`, group: c.deferred ? "deferred" : c.ownerWaits ? "asked" : "triaging" });
  return chips;
}

export const whyText = (why: string): string => why.replace(/\s(?:d-\d{8}T\d{6}Z-[0-9a-f]+|v-[0-9a-f]{6,})(?=\s|$)/g, "");

export const movedByYou = (t: BoardTask): boolean => !!t.hand?.holds;

export function unfiledCount(u: WorkBoard["projects"][number]["unfiled"]): number {
  return u.threads.length + u.prs.length + u.deliverables.length + u.cards.length;
}


/** Shipped per local day, one bar a day from the picked time (at most `most` days) to today. */
export function shipBars(tasks: readonly BoardTask[], since: number, now: number, most = 10): number[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const first = new Date(today);
  first.setDate(first.getDate() - (most - 1));
  if (since > first.getTime()) {
    first.setTime(since);
    first.setHours(0, 0, 0, 0);
  }
  const starts: number[] = [];
  for (const d = new Date(first); d.getTime() <= today.getTime(); d.setDate(d.getDate() + 1)) starts.push(d.getTime());
  const bars = starts.map(() => 0);
  for (const t of tasks) {
    if (t.since === null || t.since < starts[0]!) continue;
    let i = starts.length - 1;
    while (i > 0 && starts[i]! > t.since) i--;
    bars[i]!++;
  }
  return bars;
}
