import { FOCUS_MAX, type WhatsLeft, type WhatsLeftWait } from "../contract.ts";
import type { Db } from "./db.ts";
import { waitsOf, type LeadStatus, type Wait } from "./status.ts";
import { addressTasks, prKey } from "./tasks.ts";
import { liveUnfiledPrs, prHolderProject, prStates } from "./work-board.ts";

/** Requested reviewers per PR URL, from one GitHub read; `at` null: no read yet. */
export interface Reviewers {
  at: number | null;
  byUrl: ReadonlyMap<string, string[]>;
}
export const NO_REVIEWERS: Reviewers = { at: null, byUrl: new Map() };

export interface WaitInput {
  state: string | null;
  checks: string | null;
  review: string | null;
  attention: string | null;
  /** The owner's open cards whose PR block names this PR. */
  cards: { id: string; title: string }[];
  /** The leads' declared waits whose ref is this PR. */
  declared: Pick<Wait, "kind" | "label" | "who">[];
  /** Requested reviewers from GitHub: null when no read covers this PR. */
  requested: string[] | null;
}

const REVIEW_WAITS = new Set(["review_required", "review_requested"]);
const who = (w: Pick<Wait, "who">) => (w.who ? [w.who] : []);
const said = (w: Pick<Wait, "label" | "who">) => w.label ?? w.who ?? null;

export function waitFor(p: WaitInput): WhatsLeftWait {
  const card = p.cards[0];
  if (card) return { kind: "owner", who: [], detail: card.title, card: card.id };
  if (p.state === "draft") return { kind: "thread", who: [], detail: "draft", card: null };
  if (p.checks === "failing" || p.attention === "checks_failed") return { kind: "ci", who: [], detail: "failing", card: null };
  if (p.checks === "pending") return { kind: "ci", who: [], detail: "running", card: null };
  if (p.attention === "conflicts") return { kind: "thread", who: [], detail: "conflicts", card: null };
  if (p.review === "changes_requested") return { kind: "thread", who: [], detail: "changes requested", card: null };
  for (const w of p.declared) {
    if (w.kind === "owner" || w.kind === "ci" || w.kind === "qa") return { kind: w.kind, who: who(w), detail: w.label, card: null };
  }
  if (p.state === null) return { kind: "unknown", who: [], detail: "not read yet", card: null };
  if (p.attention === "ready_to_merge") return { kind: "owner", who: [], detail: "ready to merge", card: null };
  const named = p.declared.filter((w) => w.kind === "colleague" || w.kind === "lead" || w.kind === "pr");
  if (REVIEW_WAITS.has(p.review ?? "") || p.attention === "review_requested") {
    return reviewWait(named.flatMap(who), p.requested);
  }
  const other = p.declared[0];
  if (other) return { kind: "declared", who: who(other), detail: said(other), card: null };
  return { kind: "unknown", who: [], detail: p.attention && p.attention !== "none" ? p.attention.replace(/_/g, " ") : null, card: null };
}

function reviewWait(named: string[], requested: string[] | null): WhatsLeftWait {
  const who = [...new Set([...(requested ?? []), ...named])];
  const detail = who.length ? null : requested === null ? "reviewer not known" : "nobody requested";
  return { kind: "review", who, detail, card: null };
}

export function withReviewers(data: WhatsLeft, reviewers: Reviewers): WhatsLeft {
  const open = data.open.map((p) => p.wait.kind === "review" ? { ...p, wait: reviewWait(p.wait.who, reviewers.byUrl.get(p.url) ?? null) } : p);
  return { ...data, open, reviewersAt: reviewers.at };
}

const repoOf = (url: string) => /^https:\/\/[^/]+\/([^/]+\/[^/]+)\/pull\/\d+$/.exec(url)?.[1] ?? null;

export function readWhatsLeft(db: Db, o: { projects: string[]; since: ReadonlyMap<string, number>; reviewers: Reviewers }): WhatsLeft {
  const live = new Set((db.prepare(`SELECT slug FROM projects WHERE archived_at IS NULL`).all() as { slug: string }[]).map((r) => r.slug));
  const focus = [...new Set(o.projects)].filter((s) => live.has(s)).slice(0, FOCUS_MAX);
  const empty: WhatsLeft = { shown: null, focus, open: [], merged: [], reviewersAt: o.reviewers.at };
  if (!focus.length) return empty;
  const inFocus = new Set(focus);
  const links = db.prepare(`
    SELECT p.url, p.project, p.first_at, t.id, t.title, EXISTS (
      SELECT 1 FROM task_pr_owners o WHERE o.url = p.url AND o.task = p.task AND o.via NOT IN ('card', 'deliverable')
    ) AS claimed
    FROM task_prs p JOIN tasks t ON t.id = p.task WHERE t.state <> 'dropped'
    ORDER BY claimed DESC, p.first_at, p.rowid
  `).all() as { url: string; project: string; first_at: number; id: string; title: string; claimed: number }[];
  const addressOf = new Map((db.prepare(`SELECT thread_id, address FROM agents WHERE role = 'thread'`).all() as { thread_id: string; address: string }[])
    .map((r) => [r.thread_id, r.address]));
  const states = prStates(db, addressOf);
  const taskState = new Map((db.prepare(`SELECT id, state FROM tasks`).all() as { id: string; state: string }[]).map((r) => [r.id, r.state]));

  type Link = { project: string; first_at: number; task: WhatsLeft["open"][number]["task"] };
  const rows = new Map<string, { link: Link; projects: Set<string> }>();
  const claims = new Set<string>();
  for (const l of links) {
    if (!live.has(l.project)) continue;
    const url = prKey(l.url);
    if (l.claimed) claims.add(url);
    const row = rows.get(url);
    if (row) row.projects.add(l.project);
    else rows.set(url, { link: { ...l, task: { id: l.id, title: l.title } }, projects: new Set([l.project]) });
  }
  const putUnfiled = (url: string, project: string, at: number) => {
    const projects = rows.get(url)?.projects ?? new Set<string>();
    projects.add(project);
    rows.set(url, { link: { project, first_at: at, task: null }, projects });
  };
  for (const { project, pr } of liveUnfiledPrs(db, states.values(), addressTasks(db), taskState, claims)) {
    if (live.has(project)) putUnfiled(pr.url, project, pr.at);
  }
  const merges = new Map(
    (db.prepare(`SELECT ref, project, MIN(at) AS at FROM events WHERE kind = 'pr' AND value = 'merged' AND ref IS NOT NULL GROUP BY ref`).all() as { ref: string; project: string | null; at: number }[])
      .map((r) => [prKey(r.ref), r]),
  );
  for (const pr of states.values()) {
    if (pr.state !== "merged" || claims.has(pr.url)) continue;
    const observed = merges.get(pr.url)?.project;
    const project = observed && live.has(observed) ? observed : prHolderProject(pr.thread);
    if (project && live.has(project)) putUnfiled(pr.url, project, pr.at);
  }

  const declared = new Map<string, Wait[]>();
  for (const r of db.prepare(`SELECT project, json FROM lead_status`).all() as { project: string; json: string }[]) {
    if (!live.has(r.project)) continue;
    let s: LeadStatus;
    try {
      s = JSON.parse(r.json) as LeadStatus;
    } catch {
      continue;
    }
    for (const w of waitsOf(s)) if (w.ref) declared.set(prKey(w.ref), [...(declared.get(prKey(w.ref)) ?? []), w]);
  }
  const cards = new Map<string, { id: string; title: string }[]>();
  for (const r of db.prepare(`SELECT id, json FROM decisions WHERE state = 'asked' AND at_level = 'person'`).all() as { id: string; json: string }[]) {
    const j = JSON.parse(r.json) as { request: { title: string; blocks?: unknown }; ask: { title: string } | null };
    const blocks = Array.isArray(j.request.blocks) ? (j.request.blocks as { kind?: unknown; url?: unknown }[]) : [];
    for (const b of blocks) if (b?.kind === "pr" && typeof b.url === "string") cards.set(prKey(b.url), [...(cards.get(prKey(b.url)) ?? []), { id: r.id, title: j.ask?.title ?? j.request.title }]);
  }
  const open: WhatsLeft["open"] = [];
  const merged: WhatsLeft["merged"] = [];
  for (const [url, { link, projects }] of rows) {
    if (!inFocus.has(link.project)) continue;
    const s = states.get(url);
    const state = s?.state ?? null;
    const base = { url, number: s?.number ?? (Number(url.split("/").pop()) || null), repo: repoOf(url), project: link.project, projects: [...projects].filter((p) => inFocus.has(p)).sort(), task: link.task };
    if (state === "merged") {
      const at = merges.get(url)?.at ?? s!.at;
      const since = o.since.get(link.project);
      if (since !== undefined && at >= since) merged.push({ ...base, mergedAt: at });
      continue;
    }
    if (state === "closed") continue;
    const wait = waitFor({
      state,
      checks: s?.checks ?? null,
      review: s?.review ?? null,
      attention: s?.attention ?? null,
      cards: cards.get(url) ?? [],
      declared: declared.get(url) ?? [],
      requested: o.reviewers.byUrl.get(url) ?? null,
    });
    open.push({ ...base, state, wait, at: s?.at ?? link.first_at });
  }
  const order = (p: WhatsLeft["open"][number]) => focus.indexOf(p.project);
  open.sort((a, b) => order(a) - order(b) || a.at - b.at);
  merged.sort((a, b) => b.mergedAt - a.mergedAt);
  return { ...empty, open, merged };
}
