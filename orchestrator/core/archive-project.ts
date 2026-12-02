// Archiving a project in bb, and bringing it back: the pure parts. bb's thread archive takes every descendant with it
// and removes their managed worktrees after a grace period, so a thread is archived only when nothing would be lost;
// the rest are stopped and hidden. No bb or zod import, so node --test checks it.
import type { Verdict } from "./clean.ts";
import { MID_TURN } from "./move.ts";
import type { LeadStartPorts } from "./start.ts";
import { startLead } from "./start.ts";
import { EngineError } from "./model.ts";

export type InFlight = {
  midTurn: { address: string; status: string }[];
  unread: { address: string; why: string }[];
  waits: { id: string; owner: string; pr: string }[];
  gos: { id: string; title: string; why: string }[];
};

/** What an archive waits for, one line each. */
export function inFlightLines(f: InFlight): string[] {
  return [
    ...f.midTurn.map((t) => `${t.address} is mid-turn (${t.status})`),
    ...f.unread.map((t) => `${t.address}'s state couldn't be read (${t.why})`),
    ...f.waits.map((w) => `${w.owner}'s PR wait ${w.id} on ${w.pr}`),
    ...f.gos.map((d) => `${d.id} ${JSON.stringify(d.title)}: ${d.why}`),
  ];
}

export const inFlightRefusal = (slug: string, lines: string[]) => `${slug} has work in flight: ${lines.join("; ")}. Wait for it, or archive with force=true`;

export type Candidate = { threadId: string; address: string; lead: boolean };
/** `worktree` null: nothing bb would remove (a folder bb doesn't manage, like the lead's project folder, is never deleted). `prUnread`: the PR state isn't known. */
export type Facts = { archived: boolean; status: string; worktree: Verdict | null; worktreePath: string | null; openPr: string | null; prUnread: string | null };
export type Kept = { threadId: string; address: string; reason: string; worktree: string | null };
export type SettlePorts = {
  facts(c: Candidate): Promise<Facts>;
  /** Every unarchived thread bb's archive of it would also archive, read at the time of the call. */
  dependents(threadId: string): Promise<string[]>;
  archive(threadId: string): Promise<void>;
  stop(threadId: string): Promise<void>;
  hide(threadId: string): Promise<void>;
};
export type Settled = { archived: string[]; already: string[]; kept: Kept[] };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function ownReason(f: Facts): string | null {
  if (MID_TURN.includes(f.status)) return `mid-turn (${f.status})`;
  const w = f.worktree;
  if (w && !w.clean) return `${w.kind === "unread" ? "git status unread" : w.kind}: ${w.why}`;
  if (f.openPr) return `open PR ${f.openPr}`;
  if (f.prUnread) return `PR state unread: ${f.prUnread}`;
  return null;
}

/** Why one thread can't be archived in bb now, or null when nothing would be lost. */
export const keepReason = (f: Facts, dependents: string[]): string | null => ownReason(f) ?? (dependents.length ? `live children: ${dependents.join(", ")}` : null);

/** A thread's links that bb's archive cascade follows downward (start-server.js listArchiveCandidates). */
export type Link = { id: string; parentThreadId?: string | null; lifecycleOwnerThreadId?: string | null; sourceThreadId?: string | null; visibility?: string };

/**
 * The live threads an archive of `rootId` would take with it. bb's archive-all walks lifecycle dependents, children,
 * and hidden threads sourced from a thread, through archived threads too; so a live thread is taken when one of its
 * upward links leads to the root. `live`: every unarchived thread, hidden ones too. `get` reads any other thread and
 * returns null for one bb no longer has; any other read error throws, so the caller keeps the root.
 */
export async function cascadeFrom(rootId: string, live: Link[], get: (id: string) => Promise<Link | null>): Promise<string[]> {
  const known = new Map<string, Link | null>(live.map((t) => [t.id, t]));
  const read = async (id: string) => {
    if (!known.has(id)) known.set(id, await get(id));
    return known.get(id)!;
  };
  const up = (t: Link) => [t.lifecycleOwnerThreadId, t.parentThreadId, t.visibility === "hidden" ? t.sourceThreadId : null].filter((x): x is string => !!x);
  const taken: string[] = [];
  for (const t of live) {
    if (t.id === rootId) continue;
    const seen = new Set([t.id]);
    const todo = up(t);
    while (todo.length) {
      const id = todo.pop()!;
      if (id === rootId) {
        taken.push(t.id);
        break;
      }
      if (seen.has(id)) continue;
      seen.add(id);
      const n = await read(id);
      if (n) todo.push(...up(n));
    }
  }
  return taken;
}

/**
 * Archive in bb each candidate that is safe (clean worktree, branch in base or pushed, no open PR, nothing else its
 * archive would take), children before parents and the lead last; stop and hide the rest. Every candidate is stopped
 * before anything is read, and each is read again just before its archive. Never throws: a failed stop, read or
 * archive keeps the thread.
 */
export async function settleInBb(cands: Candidate[], ports: SettlePorts): Promise<Settled> {
  const out: Settled = { archived: [], already: [], kept: [] };
  const keep = (c: Candidate, reason: string, worktree: string | null) => out.kept.push({ threadId: c.threadId, address: c.address, reason, worktree });
  const facts = new Map<string, Facts>();
  const pending: Candidate[] = [];
  const order = [...cands.filter((x) => !x.lead), ...cands.filter((x) => x.lead)];
  const unstopped = new Map<string, string>();
  for (const c of order) await ports.stop(c.threadId).catch((e: unknown) => unstopped.set(c.threadId, errText(e)));
  for (const c of order) {
    let f: Facts;
    try {
      f = await ports.facts(c);
    } catch (e) {
      keep(c, `its state couldn't be read (${errText(e)})`, null);
      continue;
    }
    if (f.archived) {
      out.already.push(c.threadId);
      continue;
    }
    facts.set(c.threadId, f);
    const why = unstopped.has(c.threadId) ? `its stop failed before the checks (${unstopped.get(c.threadId)})` : ownReason(f);
    if (why) keep(c, why, f.worktreePath);
    else pending.push(c);
  }
  // a thread whose children are themselves waiting here goes after them; the lead always last
  let todo = pending;
  while (todo.length) {
    const later: Candidate[] = [];
    const waiting = new Set(todo.map((c) => c.threadId));
    for (const c of todo) {
      if (c.lead && later.length) {
        later.push(c);
        continue;
      }
      const f = facts.get(c.threadId)!;
      let kids: string[];
      let now: Facts;
      try {
        now = await ports.facts(c);
        kids = await ports.dependents(c.threadId);
      } catch (e) {
        keep(c, `its bb state couldn't be read again (${errText(e)})`, f.worktreePath);
        continue;
      }
      if (kids.length && kids.every((k) => waiting.has(k) && k !== c.threadId)) {
        later.push(c);
        continue;
      }
      const why = now.archived ? null : keepReason(now, kids);
      if (why) {
        keep(c, why, now.worktreePath ?? f.worktreePath);
        continue;
      }
      if (now.archived) {
        out.already.push(c.threadId);
        waiting.delete(c.threadId);
        continue;
      }
      try {
        await ports.archive(c.threadId);
        out.archived.push(c.threadId);
      } catch (e) {
        keep(c, `not archived (${errText(e)})`, f.worktreePath);
      }
      waiting.delete(c.threadId);
    }
    if (later.length === todo.length) {
      for (const c of later) keep(c, `live children: ${(await ports.dependents(c.threadId).catch(() => ["?"])).join(", ")}`, facts.get(c.threadId)!.worktreePath);
      break;
    }
    todo = later;
  }
  for (const k of out.kept) {
    await ports.stop(k.threadId).catch((e: unknown) => (k.reason += `; not stopped (${errText(e)})`));
    await ports.hide(k.threadId).catch((e: unknown) => (k.reason += `; not hidden (${errText(e)})`));
  }
  return out;
}

export const keptLine = (k: Kept) => `${k.address} (${k.threadId}): ${k.reason}${k.worktree ? `; worktree ${k.worktree}` : ""}`;

/** Start an archived project's lead: startLead points it at its newest handoff. */
export async function restoreLead(p: LeadStartPorts, slug: string) {
  if (!p.engine.project(slug)?.archivedAt) throw new EngineError("bad_state", `${slug} isn't archived: start its lead instead`);
  return startLead(p, slug);
}
