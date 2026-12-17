// One pass of the owner's review inbox (2026-12-17): reconcile any write whose answer never arrived, then, when it is
// due and inside the configured weekdays, hours and time zone, read the configured repositories for pull requests that
// ask the owner by name, and for each new one (bounded by the configured concurrency and hourly starts) start ONE
// restricted reviewer over bounded evidence, and act on its structured verdict.
//
// What keeps it from acting twice: the durable record of pull request + head + kind (in the store, across reloads), the
// hourly and per-pass caps, the reviewer's own "one verdict per run", the intent saved before any write, and the host's
// fresh recheck (identity, repository, current direct request, eligibility, head, existing owner reviews) immediately
// before it writes. A transient read failure records nothing, so the same head is due again next pass.
//
// Dry run (the default while the watcher is on) goes as far as the host's recheck and produces a PROPOSAL line; a line
// that says a review was posted is produced only from GitHub's own confirmed answer.
import { randomUUID } from "node:crypto";
import {
  assessWrite,
  evidenceText,
  inInboxHours,
  nextBackoff,
  noticeLine,
  pickCandidates,
  postedReview,
  PR_INBOX_HOLD_MS,
  PR_INBOX_RETRY_MS,
  startsLeft,
  type Facts,
  type InboxConfig,
  type InboxKind,
  type InboxPr,
  type ListedReview,
  type OwnerReview,
  type SeenRec,
  type Verdict,
} from "../core/pr-inbox.ts";
import type { ReviewerResult } from "./reviewer.ts";
import type { Attempt, InboxState, PrInboxStore } from "./store.ts";

export interface SubmitCall {
  repo: string;
  number: number;
  login: string;
  head: string;
  repos: string[];
  decision: "approved" | "changes";
  verdict: Verdict;
  /** The context the reviewer was given, so the writer can recompute the evidence it saw. */
  kind: InboxKind;
  earlier: OwnerReview | null;
  maxLines: number;
  dryRun: boolean;
}
export interface SubmitOutcome {
  outcome: "posted" | "dry_run" | "refused" | "unknown" | "failed";
  reviewId: number | null;
  note: string;
  /** True when the refusal's reason can change without a new commit: it retries on the wait schedule, silently. */
  transient: boolean;
}

export interface PrInboxPorts {
  now(): number;
  config(): InboxConfig;
  /** The machine's own gh login: the identity any review would be posted as. */
  identity(signal: AbortSignal): Promise<string>;
  discover(a: { repos: string[]; login: string }, signal: AbortSignal): Promise<InboxPr[]>;
  inspect(a: { repo: string; number: number; login: string }, signal: AbortSignal): Promise<Facts>;
  reviews(a: { repo: string; number: number }, signal: AbortSignal): Promise<ListedReview[]>;
  submit(a: SubmitCall, signal: AbortSignal): Promise<SubmitOutcome>;
  /** ONE restricted reviewer over bounded evidence; never a writer. */
  review(
    input: { repo: string; number: number; url: string; title: string; author: string; base: string; head: string; kind: InboxKind; earlier: OwnerReview | null; facts: Facts },
    signal: AbortSignal,
  ): Promise<ReviewerResult>;
  /** One line to the CoS (or wherever the caller delivers): false when it could not be delivered. */
  notice(body: string, key: string): boolean;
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

  /** The candidate record pickCandidates sees: this head is done unless a "wait" left a retry time. */
  private static seenOf(s: InboxState): Record<string, SeenRec> {
    const seen: Record<string, SeenRec> = {};
    for (const [key, a] of Object.entries(s.attempts)) seen[key] = { at: a.startedAt, tries: a.tries, ...(a.retryAt !== undefined ? { retryAt: a.retryAt } : {}) };
    return seen;
  }

  private note = (message: string) => this.ports.log?.(`pr-inbox: ${message}`);

  /**
   * Tell the CoS one line about one attempt. The line is durable BEFORE it is sent, with its own stable delivery key,
   * so a delivery that failed or a pass that crashed is retried later with the same line and the same key — never
   * rewritten, never duplicated, and never a reason to touch GitHub again. A line that was not delivered is logged
   * by its key only: unsent notice bodies stay out of the log.
   */
  private tell(attemptKey: string, line: string, key: string): boolean {
    this.store.mutate((s) => {
      const a = s.attempts[attemptKey];
      if (!a) return;
      a.notice = { body: line, key };
    });
    return this.deliver(attemptKey, line, key);
  }

  /** One delivery attempt; true when the line reached the CoS. */
  private deliver(attemptKey: string, line: string, key: string): boolean {
    let sent = false;
    try {
      sent = this.ports.notice(line, key);
    } catch (e) {
      this.note(`could not tell the CoS: ${errText(e)}`);
      return false;
    }
    if (sent) {
      this.store.mutate((s) => {
        const a = s.attempts[attemptKey];
        if (!a) return;
        a.reportedAt = this.ports.now();
        a.notice = null;
      });
    } else {
      this.note(`not told (no recipient): ${key}`);
    }
    return sent;
  }

  /** A line that never reached the CoS is retried with its own key until it does; nothing else is redone. */
  private redeliver(signal: AbortSignal): void {
    for (const [attemptKey, a] of Object.entries(this.store.get().attempts)) {
      if (a.notice === null || a.reportedAt !== null || signal.aborted) continue;
      this.deliver(attemptKey, a.notice.body, a.notice.key);
    }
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
    // 1. A write whose answer never arrived — still pending, or returned with no definite answer — is settled by
    //    GitHub's own review list, never by repeating it.
    for (const a of Object.values(store.get().attempts)) {
      if (a.intent === null || (a.outcome !== "pending" && a.outcome !== "unknown")) continue;
      await this.reconcile(a, login, signal);
      if (signal.aborted) return;
    }
    // 2. A line that never reached the CoS is tried again with its own key.
    this.redeliver(signal);
    if (signal.aborted) return;
    // 3. Is it due at all?
    const t = ports.now();
    const s = store.get();
    const minutes = Number.isFinite(cfg.minutes) && cfg.minutes > 0 ? cfg.minutes : 15;
    if (t - s.lastRunAt < minutes * 60_000) return;
    if (!inInboxHours(t, cfg.hours, cfg.timezone)) return;
    if (t < s.backoffUntil) return;
    // This pass is due: the interval starts now, whatever the reads find. The settled records a month old go now;
    // an unsettled write or an untold line never does.
    store.mutate((state) => void (state.lastRunAt = t));
    store.prune(t);

    // 4. Who is this machine, and is it the owner the reviews would be posted as?
    let identity: string;
    try {
      identity = await ports.identity(signal);
    } catch (e) {
      this.fail(t, e);
      return;
    }
    if (identity.toLowerCase() !== login.toLowerCase()) {
      // Nothing is read and nothing is started: a reviewer must never be handed another account's facts.
      if (s.login !== identity) store.mutate((state) => void (state.login = identity));
      this.note(`the machine's GitHub login is ${identity}, not the configured owner ${login}; nothing read`);
      return;
    }
    store.mutate((state) => void (state.login = identity));

    // 5. The configured repositories, each one search for a direct request that names the owner.
    let prs: InboxPr[];
    try {
      prs = await ports.discover({ repos: cfg.repos, login }, signal);
    } catch (e) {
      this.fail(t, e);
      return;
    }
    store.mutate((state) => {
      state.backoffMs = 0;
      state.backoffUntil = 0;
    });
    const picked = pickCandidates(prs, { login, botLogins: cfg.botLogins, now: t, seen: PrInboxRunner.seenOf(store.get()) });
    // Per pass: the owner's concurrency cap; across the hour: the starts cap. Both are the owner's settings.
    const starts = Object.values(store.get().attempts).map((a) => a.startedAt);
    let slots = Math.min(Math.max(0, cfg.maxConcurrent), startsLeft(starts, t, cfg.maxPerHour));
    let started = 0;
    for (const c of picked.due) {
      if (slots <= 0 || signal.aborted) break;
      const done = await this.handle(c, cfg, signal);
      if (!done) break; // a rate limit or a lost read ends the pass; the next one carries on
      started++;
      slots--;
    }
    this.note(`${prs.length} read, ${picked.due.length} due, ${started} reviewed${picked.due.length > started ? `, ${picked.due.length - started} wait for a slot` : ""}`);
  }

  /** A read failed: a GitHub limit pauses every caller; anything else backs the watcher off 15, 30, then 60 minutes. */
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

  /** Settle an unsettled write from GitHub's reviews: the review it posted, or the knowledge that it posted none. */
  private async reconcile(a: Attempt, login: string, signal: AbortSignal): Promise<void> {
    const intent = a.intent!;
    // Against the original attempt's own identity only: a record whose intent and body disagree is never guessed from,
    // never retried, and left for the owner to settle by hand.
    if (intent.repo !== a.repo || intent.number !== a.number || intent.head !== a.head) {
      this.note(`#${a.number}: the write record does not agree with itself; left unsettled`);
      return;
    }
    let listed: ListedReview[];
    try {
      listed = await this.ports.reviews({ repo: a.repo, number: a.number }, signal);
    } catch (e) {
      this.note(`could not check the write on #${a.number}: ${errText(e)}`);
      return;
    }
    const landed = postedReview(listed, { login, head: intent.head, decision: intent.decision, since: intent.at - 10_000 });
    if (landed) {
      this.store.mutate((s) => {
        const cur = s.attempts[a.key];
        if (!cur) return;
        cur.outcome = "posted";
        cur.reviewId = landed.id;
        cur.note = "posted; confirmed by GitHub's review list after an unsettled answer";
      });
      this.tell(
        a.key,
        noticeLine({
          verdict: intent.decision === "approved" ? "approved" : "changes",
          dryRun: false,
          number: a.number,
          title: a.title,
          author: a.author,
          url: a.url,
          kind: a.kind,
          reason: a.verdict?.reason ?? null,
        }),
        `${a.key}:reconciled`,
      );
      return;
    }
    // The review list was read whole and holds no such review at that commit: the write did not land. It is held
    // before any retry, and the retry rechecks everything at its own boundary.
    this.store.mutate((s) => {
      const cur = s.attempts[a.key];
      if (!cur) return;
      cur.outcome = "none";
      cur.retryAt = this.ports.now() + PR_INBOX_HOLD_MS;
      cur.note = "the earlier write left no review at that commit; held before trying again";
    });
    this.note(`#${a.number}: no review found for the earlier write; held for ${Math.round(PR_INBOX_HOLD_MS / 3_600_000)} h`);
  }

  /** One candidate end to end: read, review, decide, write (or propose), tell. False stops the pass. */
  private async handle(c: { pr: InboxPr; kind: InboxKind; earlier: OwnerReview | null; key: string }, cfg: InboxConfig, signal: AbortSignal): Promise<boolean> {
    const { store, ports } = this;
    const t = ports.now();
    let f: Facts;
    try {
      f = await ports.inspect({ repo: c.pr.repo, number: c.pr.number, login: cfg.owner }, signal);
    } catch (e) {
      // Nothing is recorded: this head stays due, and the same pull request is tried again next pass.
      this.fail(t, e);
      return !RATE_LIMIT.test(errText(e));
    }
    if (f.head !== c.pr.head) {
      // The head moved between the search and the read: this candidate is stale, the new head is found next pass.
      this.note(`#${c.pr.number} moved from ${c.pr.head.slice(0, 10)} to ${f.head.slice(0, 10)}; left for the next pass`);
      return true;
    }
    const base: Omit<Attempt, "tries"> = {
      key: c.key,
      repo: c.pr.repo,
      number: c.pr.number,
      url: c.pr.url,
      title: c.pr.title,
      author: c.pr.author,
      head: f.head,
      kind: c.kind,
      startedAt: t,
      threadId: null,
      dryRun: cfg.dryRun,
      verdict: null,
      intent: null,
      notice: null,
      outcome: "none",
      reviewId: null,
      note: "",
      reportedAt: null,
      archived: false,
    };
    // One reviewer run consumes exactly one try. A patch that names a retry time keeps its own schedule (a wait, a
    // capability gap, a failed run); every other outcome is final at this head, so a retry time left by an earlier
    // state never survives into it.
    const record = (patch: Partial<Attempt>) =>
      store.mutate((s) => {
        const prev = s.attempts[c.key];
        const next = { ...(prev ?? { ...base, tries: 0 }), ...patch, tries: (prev?.tries ?? 0) + 1 };
        if (patch.retryAt === undefined) delete next.retryAt;
        s.attempts[c.key] = next;
      });

    const reviewInput = { repo: c.pr.repo, number: c.pr.number, url: c.pr.url, title: c.pr.title, author: c.pr.author, base: f.base, head: f.head, kind: c.kind, earlier: c.earlier, facts: f };
    let reviewed: ReviewerResult;
    try {
      reviewed = await ports.review(reviewInput, signal);
    } catch (e) {
      const why = errText(e);
      record({ outcome: "none", note: `the reviewer failed: ${why}`, retryAt: t + PR_INBOX_RETRY_MS });
      this.note(`#${c.pr.number}: the reviewer failed: ${why}`);
      return true;
    }
    if (reviewed.gap !== null) {
      // The configured provider cannot be held to a no-tools policy: start nothing, and say so once per head.
      record({ outcome: "none", note: reviewed.gap, retryAt: t + 24 * 3_600_000 });
      this.tell(
        c.key,
        noticeLine({ verdict: "ask", dryRun: true, number: c.pr.number, title: c.pr.title, author: c.pr.author, url: c.pr.url, kind: c.kind, reason: reviewed.gap }),
        `${c.key}:gap`,
      );
      return true;
    }
    const verdict = reviewed.verdict;
    if (verdict === null) {
      record({ outcome: "none", note: reviewed.note, retryAt: t + PR_INBOX_RETRY_MS });
      return true;
    }
    if (verdict.decision === "wait") {
      record({ verdict, outcome: "wait", note: verdict.reason, retryAt: t + PR_INBOX_RETRY_MS });
      this.note(`#${c.pr.number}: wait`);
      return true;
    }
    const ask = (why: string) => {
      record({ verdict, outcome: "none", note: why });
      this.tell(c.key, noticeLine({ verdict: "ask", dryRun: cfg.dryRun, number: c.pr.number, title: c.pr.title, author: c.pr.author, url: c.pr.url, kind: c.kind, reason: why }), `${c.key}:ask`);
      return true;
    };
    if (verdict.decision === "ask") return ask(verdict.reason);
    const decision = verdict.decision;
    // What the reviewer actually saw: an approval may never rest on evidence that was cut — the 60 000-character
    // bound on the block it was given, or a clipped earlier change request — however whole the host's own read was.
    const visible = evidenceText(reviewInput);
    const why = assessWrite(f, { login: cfg.owner, decision, verdict, maxLines: cfg.approveMaxLines, evidenceComplete: visible.complete });
    if (why !== null) return ask(why);

    const call: SubmitCall = {
      repo: c.pr.repo,
      number: c.pr.number,
      login: cfg.owner,
      head: f.head,
      repos: cfg.repos,
      decision,
      verdict,
      kind: c.kind,
      earlier: c.earlier,
      maxLines: cfg.approveMaxLines,
      dryRun: cfg.dryRun,
    };
    // The intent is durable BEFORE the write: a crash here still says what was about to be posted, and about what
    // repository, pull request and commit. A retry time left by an earlier wait never survives into it.
    store.mutate((s) => {
      const prev = s.attempts[c.key];
      const next = {
        ...(prev ?? { ...base, tries: 0 }),
        verdict,
        tries: (prev?.tries ?? 0) + 1,
        intent: { at: t, decision, head: f.head, repo: c.pr.repo, number: c.pr.number },
        outcome: cfg.dryRun ? ("none" as const) : ("pending" as const),
        note: cfg.dryRun ? "dry run: nothing submitted" : "submitting one review",
      };
      delete next.retryAt;
      s.attempts[c.key] = next;
    });
    let result: SubmitOutcome;
    try {
      result = await ports.submit(call, signal);
    } catch (e) {
      result = { outcome: signal.aborted ? "unknown" : "failed", reviewId: null, note: `the write was interrupted: ${errText(e)}`, transient: false };
    }
    // The try was recorded with the intent, so the outcome below only settles it. A transient refusal (a reason that
    // can change without a new commit) keeps the wait schedule and stays silent; every other outcome is final here.
    store.mutate((s) => {
      const cur = s.attempts[c.key];
      if (!cur) return;
      cur.outcome = result.outcome === "refused" ? "refused" : result.outcome === "dry_run" ? "dry_run" : result.outcome === "posted" ? "posted" : "unknown";
      cur.reviewId = result.reviewId;
      cur.note = result.note;
      delete cur.retryAt;
      if (result.outcome === "refused" && result.transient) cur.retryAt = t + PR_INBOX_RETRY_MS;
    });
    if (result.outcome === "posted") {
      this.tell(c.key, noticeLine({ verdict: decision === "approved" ? "approved" : "changes", dryRun: false, number: c.pr.number, title: c.pr.title, author: c.pr.author, url: c.pr.url, kind: c.kind, reason: verdict.reason }), `${c.key}:posted`);
    } else if (result.outcome === "dry_run") {
      this.tell(c.key, noticeLine({ verdict: decision === "approved" ? "approved" : "changes", dryRun: true, number: c.pr.number, title: c.pr.title, author: c.pr.author, url: c.pr.url, kind: c.kind, reason: verdict.reason }), `${c.key}:dry`);
    } else if (result.outcome === "refused" && result.transient) {
      this.note(`#${c.pr.number}: refused for now (${result.note})`);
    } else if (result.outcome === "refused") {
      this.tell(c.key, noticeLine({ verdict: "ask", dryRun: cfg.dryRun, number: c.pr.number, title: c.pr.title, author: c.pr.author, url: c.pr.url, kind: c.kind, reason: result.note }), `${c.key}:refused`);
    } else {
      this.tell(c.key, noticeLine({ verdict: "ask", dryRun: cfg.dryRun, number: c.pr.number, title: c.pr.title, author: c.pr.author, url: c.pr.url, kind: c.kind, reason: `a review write had no definite answer: ${result.note}` }), `${c.key}:unknown`);
    }
    return true;
  }
}
