import {
  absent,
  applySeen,
  awaiting,
  confirmAbsent,
  dueForHandoff,
  foldPage,
  handoffKey,
  handoffLine,
  inInboxHours,
  nextBackoff,
  PR_INBOX_STATUS_ENTRIES_MAX,
  SEARCH_PAGES_MAX,
  unseen,
  type Confirm,
  type Entry,
  type InboxConfig,
  type InboxPage,
  type RepoRead,
  type SeenHead,
} from "../core/pr-inbox.ts";
import { randomUUID } from "node:crypto";
import type { InboxState, PrInboxStore } from "./store.ts";

export interface PrInboxPorts {
  now(): number;
  config(): InboxConfig;
  identity(signal: AbortSignal): Promise<string>;
  page(a: { repo: string; login: string; after: string | null }, signal: AbortSignal): Promise<InboxPage>;
  confirm(a: { repo: string; number: number; login: string }, signal: AbortSignal): Promise<Confirm>;
  handoff(entry: Entry, line: string, key: string, signal: AbortSignal): Promise<string | null>;
  seen(): SeenHead[];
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

  status(now: number): { unseen: number; unseenOver4h: number; awaiting: number; oldestFirstSeenAt: number | null; reads: Record<string, RepoRead>; entries: Entry[]; entriesTotal: number } {
    const s = this.store.get();
    const u = unseen(s.entries, now);
    const w = awaiting(s.entries, now);
    const all = [...u.all, ...w].sort((a, b) => a.firstSeenAt - b.firstSeenAt || a.repo.localeCompare(b.repo) || a.number - b.number);
    return {
      unseen: u.all.length,
      unseenOver4h: u.over4h.length,
      awaiting: w.length,
      oldestFirstSeenAt: u.all.reduce<number | null>((oldest, e) => (oldest === null || e.firstSeenAt < oldest ? e.firstSeenAt : oldest), null),
      reads: s.reads,
      entries: all.slice(0, PR_INBOX_STATUS_ENTRIES_MAX),
      entriesTotal: all.length,
    };
  }

  async run(signal: AbortSignal): Promise<void> {
    const { store, ports } = this;
    const cfg = ports.config();
    if (!cfg.enabled) return;
    const token = randomUUID();
    const t0 = ports.now();
    if (!this.due(cfg, t0) || !store.claim(token, t0)) return;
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

  private due(cfg: InboxConfig, t: number): boolean {
    const s = this.store.get();
    return t - s.lastRunAt >= cfg.minutes * 60_000 && t >= s.backoffUntil && inInboxHours(t, cfg.hours, cfg.timezone);
  }

  private async pass(cfg: InboxConfig, signal: AbortSignal): Promise<void> {
    const { store, ports } = this;
    const login = cfg.owner;
    const s0 = store.get();
    // Another plugin generation may have run a pass between the first look and the lease.
    const t = ports.now();
    if (!this.due(cfg, t)) return;
    store.mutate((s) => void (s.lastRunAt = t));
    let identity: string;
    try {
      identity = await ports.identity(signal);
    } catch (e) {
      signal.throwIfAborted();
      this.fail(t, e);
      return;
    }
    signal.throwIfAborted();
    if (identity.toLowerCase() !== login.toLowerCase()) {
      if (s0.login !== identity) store.mutate((state) => void (state.login = identity));
      this.note("the machine's GitHub login is not the configured owner; nothing read");
      return;
    }
    store.mutate((state) => void (state.login = identity));
    store.dropOutside(cfg.repos);

    let limited = false;
    let failed = false;
    for (const repo of cfg.repos) {
      const read = await this.readRepo(repo, login, t, signal);
      store.mutate((s) => void (s.reads[repo] = read.read));
      if (read.kind === "rate limit") {
        limited = true;
        break;
      }
      if (read.kind === "failed") failed = true;
    }
    // GitHub's limit clears by itself: only other failures back off.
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

    let seen: SeenHead[] = [];
    let recordsRead = true;
    try {
      seen = this.ports.seen();
    } catch (e) {
      // Unknown is not unseen: handing on now could send a request twice.
      recordsRead = false;
      this.note(`the review records could not be read: nothing was handed off this pass (${errText(e).split("\n")[0]})`);
    }
    if (recordsRead && seen.length > 0) store.mutate((s) => void (s.entries = applySeen(s.entries, seen)));

    const due = dueForHandoff(store.get().entries, ports.now(), cfg.graceMs);
    if (due.length > 0 && cfg.route === "") this.note(`${due.length} request(s) are past their grace but no handoff route is set: they stay in the inbox`);
    const sendable = recordsRead && cfg.route !== "";
    for (const e of sendable ? due : []) {
      const key = handoffKey(e.repo, e.number, e.head);
      let reached: string | null = null;
      try {
        reached = await ports.handoff(e, handoffLine(e, ports.now()), key, signal);
      } catch (e2) {
        this.note(`the handoff for ${e.repo}#${e.number} could not be delivered: ${errText(e2).split("\n")[0]}`);
      }
      signal.throwIfAborted();
      if (reached !== null) {
        const to = reached;
        store.mutate((s) => {
          const cur = s.entries[e.key];
          // A head seen since is a new request.
          if (cur !== undefined && cur.head === e.head) cur.handoff = { at: ports.now(), key, to };
        });
      } else this.note(`the route has no live agent: ${e.repo}#${e.number} was not handed off and is retried next pass`);
    }
    const st = this.status(ports.now());
    this.note(`${st.unseen} unseen, ${st.awaiting} awaiting a review, ${st.unseenOver4h} unseen for 4 h or more, ${sendable ? due.length : 0} to hand off, ${Object.values(st.reads).filter((r) => r.status !== "ok").length} repositories not read whole`);
  }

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
        signal.throwIfAborted();
        const msg = errText(e).replace(/\s+/g, " ").trim().slice(0, 200);
        this.note(`the search for ${repo} failed: ${msg.split("\n")[0]}`);
        if (RATE_LIMIT.test(msg)) return { kind: "rate limit", read: { status: "failed", at: t, why: "GitHub limit" } };
        const read: RepoRead = page === 1 ? { status: "failed", at: t, why: msg } : { status: "incomplete", at: t, why: msg };
        this.store.mutate((s) => void (s.reads[repo] = read));
        return { kind: "failed", read };
      }
      signal.throwIfAborted();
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
      let c: Confirm;
      try {
        c = await this.ports.confirm({ repo: e.repo, number: e.number, login }, signal);
      } catch (e2) {
        signal.throwIfAborted();
        this.note(`could not confirm ${e.repo}#${e.number}: ${errText(e2).split("\n")[0]}`);
        confirmFailed = true;
        continue;
      }
      signal.throwIfAborted();
      this.store.mutate((s) => void (s.entries = confirmAbsent(s.entries, e.key, c, t)));
      if (c.kind === "gone") this.note(`${e.repo}#${e.number} left the inbox: ${c.why}`);
    }
    return { kind: confirmFailed ? "failed" : "ok", read: { status: "ok", at: t } };
  }
}
