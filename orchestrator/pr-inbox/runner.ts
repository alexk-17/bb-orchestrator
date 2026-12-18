// One pass of the review request inbox: when it is due and inside the configured weekdays, hours and time zone, read
// the configured repositories for pull requests that ask the owner by name, keep one entry per request and head,
// confirm every entry the search no longer lists before it goes, hand each request still unseen after the grace
// period to the route, and say how many requests are still unseen after four hours.
//
// The pass only reads GitHub. It starts no thread and submits no review: the runner has no port for either, so no
// setting, no stored state and no answer from GitHub can make it write or spawn.
import {
  absent,
  confirmAbsent,
  dueForHandoff,
  foldPage,
  handoffKey,
  handoffLine,
  inInboxHours,
  nextBackoff,
  SEARCH_PAGES_MAX,
  unseen,
  type Confirm,
  type Entry,
  type InboxConfig,
  type InboxPage,
  type RepoRead,
} from "../core/pr-inbox.ts";
import { randomUUID } from "node:crypto";
import type { InboxState, PrInboxStore } from "./store.ts";

export interface PrInboxPorts {
  now(): number;
  config(): InboxConfig;
  /** The machine's own gh login: the identity whose review requests are read. */
  identity(signal: AbortSignal): Promise<string>;
  /** One page of the search for one repository (null cursor: the first page). */
  page(a: { repo: string; login: string; after: string | null }, signal: AbortSignal): Promise<InboxPage>;
  /** GitHub's direct answer for one entry the search no longer lists. */
  confirm(a: { repo: string; number: number; login: string }, signal: AbortSignal): Promise<Confirm>;
  /** One handoff line to the route: true when an existing agent received it, false when the route has no live agent. */
  handoff(entry: Entry, line: string, key: string, signal: AbortSignal): Promise<boolean>;
  changed(): void;
  log?(message: string): void;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);
const RATE_LIMIT = /rate limit|secondary rate|API rate/i;

export class PrInboxRunner {
  private store: PrInboxStore;
  private ports: PrInboxPorts;
  constructor(store: PrInboxStore, ports: PrInboxPorts) {
    this.store = store;
    this.ports = ports;
  }
  private note = (message: string) => this.ports.log?.(`pr-inbox: ${message}`);

  /** What the status surface reports: the counts, and how each repository's last read went. */
  status(now: number): { unseen: number; unseenOver4h: number; oldestFirstSeenAt: number | null; reads: Record<string, RepoRead>; entries: Entry[] } {
    const s = this.store.get();
    const u = unseen(s.entries, now);
    return {
      unseen: u.all.length,
      unseenOver4h: u.over4h.length,
      oldestFirstSeenAt: u.all.reduce<number | null>((oldest, e) => (oldest === null || e.firstSeenAt < oldest ? e.firstSeenAt : oldest), null),
      reads: s.reads,
      entries: [...u.all].sort((a, b) => a.firstSeenAt - b.firstSeenAt || a.repo.localeCompare(b.repo) || a.number - b.number),
    };
  }

  async run(signal: AbortSignal): Promise<void> {
    const { store, ports } = this;
    const cfg = ports.config();
    if (!cfg.enabled) return;
    const token = randomUUID();
    const t0 = ports.now();
    if (!store.claim(token, t0)) return;
    try {
      await this.pass(cfg, signal);
    } catch (e) {
      if (!signal.aborted || signal.reason?.name === "TimeoutError") this.note(`pass stopped: ${errText(e)}`);
      if (!signal.aborted) store.mutate((s) => void (s.lastRunAt = ports.now()));
    } finally {
      store.release(token);
      ports.changed();
    }
  }

  private async pass(cfg: InboxConfig, signal: AbortSignal): Promise<void> {
    const { store, ports } = this;
    const login = cfg.owner;
    const s0 = store.get();
    // 1. Is it due at all?
    const t = ports.now();
    const minutes = Number.isFinite(cfg.minutes) && cfg.minutes > 0 ? cfg.minutes : 15;
    if (t - s0.lastRunAt < minutes * 60_000) return;
    if (!inInboxHours(t, cfg.hours, cfg.timezone)) return;
    if (t < s0.backoffUntil) return;
    // This pass is due: the interval starts now, whatever the reads find.
    store.mutate((s) => void (s.lastRunAt = t));
    // 2. Who is this machine? Requests are read only as the configured owner; a different account reads nothing.
    let identity: string;
    try {
      identity = await ports.identity(signal);
    } catch (e) {
      this.fail(t, e);
      return;
    }
    if (identity.toLowerCase() !== login.toLowerCase()) {
      if (s0.login !== identity) store.mutate((state) => void (state.login = identity));
      this.note("the machine's GitHub login is not the configured owner; nothing read");
      return;
    }
    store.mutate((state) => void (state.login = identity));
    // 3. A repository the owner took out of settings is no longer watched: its entries go now.
    store.dropOutside(cfg.repos);

    let limited = false;
    let failed = false;
    for (const repo of cfg.repos) {
      if (signal.aborted) return;
      const read = await this.readRepo(repo, login, t, signal);
      store.mutate((s) => void (s.reads[repo] = read.read));
      if (read.kind === "rate limit") {
        limited = true;
        break;
      }
      if (read.kind === "failed") failed = true;
    }
    if (signal.aborted) return;
    // A GitHub limit pauses every caller: the next pass (the interval, not a backoff) reads the rest. Any other failed
    // read backs the watcher off 15, 30, then 60 minutes.
    if (failed) {
      store.mutate((s) => {
        s.backoffMs = nextBackoff(s0.backoffMs);
        s.backoffUntil = t + s.backoffMs;
      });
    } else if (!limited) {
      store.mutate((s) => {
        s.backoffMs = 0;
        s.backoffUntil = 0;
      });
    }
    if (limited) {
      this.note("a GitHub limit stopped the pass; the next pass reads the rest");
      return;
    }

    // 4. The handoffs: every entry past its grace that the route has not received at this head.
    const due = dueForHandoff(store.get().entries, ports.now(), cfg.graceMs);
    for (const e of due) {
      if (signal.aborted) return;
      const key = handoffKey(e.repo, e.number, e.head);
      let reached = false;
      try {
        reached = await ports.handoff(e, handoffLine(e, ports.now()), key, signal);
      } catch (e2) {
        this.note(`the handoff for ${e.repo}#${e.number} could not be delivered: ${errText(e2).split("\n")[0]}`);
      }
      // The delivery key makes a repeat (a crash after the line was put, a restart) the same line, never a second.
      if (reached)
        store.mutate((s) => {
          const cur = s.entries[e.key];
          // Only the entry still at this head takes the handoff: a head seen since is a new request.
          if (cur !== undefined && cur.head === e.head) cur.handoff = { at: ports.now(), key, to: cfg.route };
        });
      else this.note(`the route has no live agent: ${e.repo}#${e.number} was not handed off and is retried next pass`);
    }
    // 5. The status line: counts and repositories only; a title or an author name never reaches the log.
    const st = this.status(ports.now());
    this.note(`${st.unseen} unseen, ${st.unseenOver4h} unseen for 4 h or more, ${due.length} to hand off, ${Object.values(st.reads).filter((r) => r.status !== "ok").length} repositories not read whole`);
  }

  /** A read failed: a GitHub limit pauses every caller; anything else backs the watcher off. */
  private fail(t: number, e: unknown): void {
    const why = errText(e);
    if (!RATE_LIMIT.test(why)) {
      this.store.mutate((s) => {
        s.backoffMs = nextBackoff(s.backoffMs);
        s.backoffUntil = t + s.backoffMs;
      });
    }
    this.note(`read failed: ${why.split("\n")[0]}`);
  }

  /**
   * One repository's search, whole or not. The pages found are folded in whatever happens next (each is a real
   * request); an entry is cleared only when the whole search listed every request and GitHub's direct read confirms
   * the one that went missing. A failed page, more pages than the bound, an unreadable result or a cursor that does
   * not advance leaves every entry of the repository as it was.
   */
  private async readRepo(repo: string, login: string, t: number, signal: AbortSignal): Promise<{ kind: "ok" | "failed" | "rate limit"; read: RepoRead }> {
    const found = new Set<number>();
    let after: string | null = null;
    let complete = true;
    let why = "";
    for (let page = 1; page <= SEARCH_PAGES_MAX; page++) {
      let p: InboxPage;
      try {
        p = await this.ports.page({ repo, login, after }, signal);
      } catch (e) {
        const msg = errText(e).replace(/\s+/g, " ").trim().slice(0, 200);
        this.note(`the search for ${repo} failed: ${msg.split("\n")[0]}`);
        if (RATE_LIMIT.test(msg)) return { kind: "rate limit", read: { status: "failed", at: t, why: "GitHub limit" } };
        // A page after the first leaves the search read in part: an incomplete read, never an empty one.
        const read: RepoRead = page === 1 ? { status: "failed", at: t, why: msg } : { status: "incomplete", at: t, why: msg };
        this.store.mutate((s) => void (s.reads[repo] = read));
        return { kind: "failed", read };
      }
      this.store.mutate((s) => void (s.entries = foldPage(s.entries, p, t)));
      for (const pr of p.prs) found.add(pr.number);
      if (p.unreadable > 0) {
        complete = false;
        why = `${p.unreadable} results were not readable`;
      }
      if (!p.hasNextPage) break;
      if (p.endCursor === null || p.endCursor === after) {
        complete = false;
        why = "the search's page cursor did not advance";
        break;
      }
      after = p.endCursor;
      if (page === SEARCH_PAGES_MAX) {
        complete = false;
        why = `more than ${SEARCH_PAGES_MAX} pages`;
      }
    }
    if (!complete) {
      this.note(`the search for ${repo} was incomplete (${why}); its entries were left as they were`);
      return { kind: "ok", read: { status: "incomplete", at: t, why } };
    }
    let confirmFailed = false;
    for (const e of absent(this.store.get().entries, repo, found)) {
      if (signal.aborted) return { kind: "ok", read: { status: "ok", at: t } };
      let c: Confirm;
      try {
        c = await this.ports.confirm({ repo: e.repo, number: e.number, login }, signal);
      } catch (e2) {
        // The confirm read failed: the entry stays. A lookup that failed is not evidence that a request vanished.
        this.note(`could not confirm ${e.repo}#${e.number}: ${errText(e2).split("\n")[0]}`);
        confirmFailed = true;
        continue;
      }
      this.store.mutate((s) => void (s.entries = confirmAbsent(s.entries, e.key, c, t)));
      if (c.kind === "gone") this.note(`${e.repo}#${e.number} left the inbox: ${c.why}`);
    }
    // A confirm read that failed backs the watcher off like any failed read; the search itself was whole.
    return { kind: confirmFailed ? "failed" : "ok", read: { status: "ok", at: t } };
  }
}
