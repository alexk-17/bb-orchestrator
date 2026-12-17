// The owner review inbox's host handlers (2026-12-17): gh on the connected machine, with that machine's own login.
// Every call is a prInboxArgs list run with execFile, never a shell, and gh's errors leave with tokens redacted.
//
// The inbox's only GitHub write is in submit() below: ONE commit-pinned review, and only after the live settings, the
// configured repository, the authenticated identity, the current direct request, the eligibility, the head and the
// owner's own reviews at that head are all re-read here on the machine that holds the credential. Dry-run returns
// before the write. An uncertain answer is reconciled against GitHub's review list before anything is retried.
import { execFile } from "node:child_process";
import { z } from "zod";
import { redact } from "../cloud/core/mask.ts";
import { reviewState } from "../core/open-prs.ts";
import {
  assessWrite,
  changesBody,
  diffSummary,
  evidenceText,
  factsSchema,
  listedReviewSchema,
  parseInbox,
  postedReview,
  prInboxArgs,
  transientRefusal,
  type Facts,
  type InboxKind,
  type ListedReview,
  type OwnerReview,
  type Verdict,
} from "../core/pr-inbox.ts";

type Result = { stdout: string; stderr: string; code: number };
export type Run = (args: string[], signal?: AbortSignal) => Promise<Result>;

const GH_TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,})/g;
const clean = (s: string) => redact(s.replace(GH_TOKEN, "[redacted]")).slice(0, 800);

/** gh with its exit code kept: `gh pr checks` answers pending with 8, and submit() reads a failed write's stderr. */
export const gh: Run = (args, signal) =>
  new Promise((resolve, reject) => {
    execFile("gh", args, { signal, timeout: 60_000, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (e, stdout, stderr) => {
      if (signal?.aborted) return reject(new Error("GitHub read cancelled"));
      resolve({ stdout, stderr: clean(stderr), code: e ? Number(e.code) || 1 : 0 });
    });
  });

/** A diff longer than this is not read whole, so it may never be approved (the approval cap is far below it). */
export const DIFF_WHOLE_MAX_CHARS = 1_500_000;

const user = z.object({ login: z.string(), type: z.string() });
const pull = z.object({
  title: z.string(),
  state: z.enum(["open", "closed"]),
  merged: z.boolean(),
  draft: z.boolean(),
  head: z.object({ sha: z.string().min(1) }),
  base: z.object({ ref: z.string() }),
  user,
  mergeable: z.boolean().nullable(),
  mergeable_state: z.string(),
  changed_files: z.number().int().nonnegative().optional(),
});
const review = z.object({
  id: z.number().int(),
  user: user.nullable(),
  state: z.string(),
  commit_id: z.string().nullable(),
  submitted_at: z.string().nullable(),
  body: z.string().nullable().optional(),
});
const requested = z.object({ users: z.array(user).default([]), teams: z.array(z.object({ slug: z.string().optional() })).default([]) });
const threadsPage = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        reviewThreads: z.object({ nodes: z.array(z.object({ isResolved: z.boolean() })), pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }) }),
      }),
    }),
  }),
  errors: z.array(z.unknown()).optional(),
});
const created = z.object({ id: z.number().int(), state: z.string() });
const stamp = (s: string | null | undefined) => (s ? Date.parse(s) || 0 : 0);

export type SubmitInput = {
  repo: string;
  number: number;
  login: string;
  /** The commit the verdict was formed about: the host re-reads it and refuses when it moved. */
  head: string;
  /** The repositories the inbox is configured to watch, read again just before the write. */
  repos: string[];
  decision: "approved" | "changes";
  verdict: Verdict;
  /** The context the reviewer was given, so the writer can recompute the evidence it saw. */
  kind: InboxKind;
  earlier: OwnerReview | null;
  maxLines: number;
  dryRun: boolean;
};
export type SubmitResult = {
  outcome: "posted" | "dry_run" | "refused" | "unknown" | "failed";
  reviewId: number | null;
  note: string;
  /** True when the refusal's reason can change without a new commit: the runner retries it on the wait schedule. */
  transient: boolean;
};

export function makePrInboxGitHub(run: Run = gh) {
  async function json(args: string[], signal?: AbortSignal): Promise<unknown> {
    const r = await run(args, signal);
    if (r.code) throw new Error(`GitHub read failed: ${r.stderr || `gh exited ${r.code}`}`);
    try {
      return JSON.parse(r.stdout);
    } catch {
      throw new Error("GitHub gave an answer that is not JSON");
    }
  }
  /** Every page, up to 2,000 records; more than that is an error, never a partial answer. */
  async function pages(page: (n: number) => string[], signal?: AbortSignal): Promise<unknown[]> {
    const all: unknown[] = [];
    for (let n = 1; n <= 20; n++) {
      const rows = z.array(z.unknown()).parse(await json(page(n), signal));
      all.push(...rows);
      if (rows.length < 100) return all;
    }
    throw new Error("GitHub pagination limit reached; no complete reading");
  }
  async function identity(signal?: AbortSignal): Promise<string> {
    return user.parse(await json(prInboxArgs.user(), signal)).login;
  }
  /** The reviews GitHub lists for a pull request, as the reconciliation reads them. */
  async function reviews(repo: string, number: number, signal?: AbortSignal): Promise<ListedReview[]> {
    return z.array(listedReviewSchema).parse(await pages((n) => prInboxArgs.reviews(repo, number, n), signal));
  }
  /** The same list with each review's body: what the owner's earlier change request is made of. */
  async function reviewRows(repo: string, number: number, signal?: AbortSignal): Promise<z.infer<typeof review>[]> {
    return z.array(review).parse(await pages((n) => prInboxArgs.reviews(repo, number, n), signal));
  }
  async function unresolvedThreads(repo: string, number: number, signal?: AbortSignal): Promise<number> {
    let threads = 0;
    let after: string | null = null;
    for (let page = 0; page < 20; page++) {
      const r = threadsPage.parse(await json(prInboxArgs.threads(repo, number, after), signal));
      if (r.errors?.length) throw new Error("Incomplete GitHub review threads response");
      const t = r.data.repository.pullRequest.reviewThreads;
      threads += t.nodes.filter((n) => !n.isResolved).length;
      if (!t.pageInfo.hasNextPage) return threads;
      if (page === 19 || !t.pageInfo.endCursor || after === t.pageInfo.endCursor) throw new Error("Incomplete review threads pagination");
      after = t.pageInfo.endCursor;
    }
    return threads;
  }
  /** Required checks only: none required (gh says so) passes; anything unreadable is unknown. */
  async function requiredChecks(repo: string, number: number, signal?: AbortSignal): Promise<Facts["requiredChecks"]> {
    const checks = await run(prInboxArgs.checks(repo, number), signal);
    if (/no required checks/i.test(checks.stderr + checks.stdout)) return "pass";
    if (checks.code !== 0 && checks.code !== 1 && checks.code !== 8) return "unknown";
    try {
      const rows = z.array(z.object({ bucket: z.string() })).parse(JSON.parse(checks.stdout));
      if (rows.some((r) => ["fail", "cancel"].includes(r.bucket))) return "fail";
      if (rows.some((r) => r.bucket === "pending")) return "pending";
      return rows.every((r) => ["pass", "skipping"].includes(r.bucket)) ? "pass" : "unknown";
    } catch {
      return "unknown";
    }
  }
  /** The whole diff, or the part of it this reader could take: a cut diff is never approved. */
  async function diff(repo: string, number: number, changedFiles: number | undefined, signal?: AbortSignal) {
    const r = await run(prInboxArgs.diff(repo, number), signal);
    if (r.code) throw new Error(`GitHub read failed: ${r.stderr || `gh exited ${r.code}`}`);
    const summary = diffSummary(r.stdout);
    const whole = r.stdout.length < DIFF_WHOLE_MAX_CHARS && (changedFiles === undefined || summary.files.length === changedFiles);
    return { complete: whole, changedLines: summary.changedLines, files: summary.files, text: r.stdout.slice(0, DIFF_WHOLE_MAX_CHARS) };
  }

  /** One pull request's facts, every list read whole or the fact says it was not. */
  async function inspect(a: { repo: string; number: number; login: string }, signal?: AbortSignal): Promise<Facts> {
    const p = pull.parse(await json(prInboxArgs.pull(a.repo, a.number), signal));
    const rs = await reviewRows(a.repo, a.number, signal);
    const req = requested.parse(await json(prInboxArgs.requestedReviewers(a.repo, a.number), signal));
    const threads = await unresolvedThreads(a.repo, a.number, signal);
    const checks = await requiredChecks(a.repo, a.number, signal);
    const d = await diff(a.repo, a.number, p.changed_files, signal);
    const login = a.login.toLowerCase();
    const mine = rs.filter((r) => r.user?.login?.toLowerCase() === login).sort((x, y) => stamp(x.submitted_at) - stamp(y.submitted_at));
    const ownerReviews = mine.map((r) => ({ id: r.id, state: r.state, commit: r.commit_id ?? null, submittedAt: stamp(r.submitted_at) || null, body: r.body ?? "", comments: [] }));
    // Each other person's latest opinionated review on this head: an open change request is a reason not to write.
    const opinion = rs
      .filter((r) => r.state === "APPROVED" || r.state === "CHANGES_REQUESTED" || r.state === "DISMISSED")
      .sort((x, y) => stamp(x.submitted_at) - stamp(y.submitted_at));
    const latestBy = new Map<string, { state: string; commit: string | null }>();
    for (const r of opinion) {
      const who = r.user?.login?.toLowerCase();
      if (!who || who === login) continue;
      latestBy.set(who, { state: r.state, commit: r.commit_id ?? null });
    }
    const otherOpenChanges = [...latestBy.values()].filter((r) => r.state === "CHANGES_REQUESTED" && r.commit === p.head.sha).length;
    const people = opinion.filter((r) => r.user?.type === "User").map((r) => ({ login: r.user!.login, state: r.state, sha: r.commit_id ?? "" }));
    const onHead = reviewState({ draft: false, sha: p.head.sha, author: p.user.login, reviews: people, requested: [] });
    return factsSchema.parse({
      repo: a.repo,
      number: a.number,
      url: `https://github.com/${a.repo}/pull/${a.number}`,
      title: p.title.slice(0, 300),
      author: p.user.login,
      authorIsBot: p.user.type === "Bot" || p.user.login.toLowerCase().endsWith("[bot]"),
      state: p.merged ? "merged" : p.state,
      draft: p.draft,
      head: p.head.sha,
      base: p.base.ref,
      // A mergeability GitHub has not computed (mergeable null, or its own "unknown") stays UNKNOWN however the other
      // fields read: an approval needs known conflict-free evidence, never a guess from a neighbouring field.
      mergeState:
        p.mergeable === false || p.mergeable_state === "dirty"
          ? "DIRTY"
          : p.mergeable === null || p.mergeable_state === "unknown"
            ? "UNKNOWN"
            : p.mergeable_state.toUpperCase(),
      // A team request alone does not count: someone asked the owner by name.
      requested: req.users.some((u) => u.login.toLowerCase() === login),
      ownerReviews,
      evidenceComplete: true,
      threads,
      otherOpenChanges,
      approvals: onHead.state === "approved" ? onHead.who.length : 0,
      requiredChecks: checks,
      diff: d,
    });
  }

  /** Every configured repository's direct requests for the owner, in one GraphQL call each. */
  async function discover(a: { repos: string[]; login: string }, signal?: AbortSignal) {
    const out = [];
    for (const repo of a.repos) {
      const r = await run(prInboxArgs.inbox(repo, a.login), signal);
      if (r.code) throw new Error(`GitHub read failed for ${repo}: ${r.stderr || `gh exited ${r.code}`}`);
      const prs = parseInbox(r.stdout, repo);
      if (prs === null) throw new Error(`the search answer for ${repo} is not the expected shape`);
      out.push(...prs);
    }
    return out;
  }

  /**
   * Submit at most one review, as the owner, pinned to the inspected commit. Everything is re-read here first; a
   * dry run returns before the write. A write with no definite answer is reconciled against GitHub's review list, so a
   * retry can never post twice. The change-request text is built HERE from the validated findings (an approval never
   * carries a body), and the approval is refused unless the evidence the reviewer was given was whole.
   */
  async function submit(input: SubmitInput, signal?: AbortSignal): Promise<SubmitResult> {
    const refuse = (note: string, why: string | null = null) => ({ outcome: "refused" as const, reviewId: null, note, transient: why !== null ? transientRefusal(why) : false });
    if (!input.repos.includes(input.repo)) return refuse("the repository is not one this inbox watches");
    const login = await identity(signal);
    if (login.toLowerCase() !== input.login.toLowerCase()) return refuse("the machine's GitHub login is not the configured owner; nothing posted");
    const f = await inspect({ repo: input.repo, number: input.number, login }, signal);
    if (f.head !== input.head) return refuse("the head moved since the review; nothing posted");
    // The evidence the reviewer actually saw, recomputed from the re-read facts and the recorded context: a host
    // re-read alone cannot prove the original reviewer saw the whole diff or the whole earlier change request.
    const visible = evidenceText({
      repo: f.repo,
      number: f.number,
      url: f.url,
      title: f.title,
      author: f.author,
      base: f.base,
      head: f.head,
      kind: input.kind,
      earlier: input.earlier,
      facts: f,
    });
    const why = assessWrite(f, { login, decision: input.decision, verdict: input.verdict, maxLines: input.maxLines, evidenceComplete: visible.complete });
    if (why !== null) return refuse(`${why}; nothing posted`, why);
    if (input.dryRun) return { outcome: "dry_run", reviewId: null, note: "dry-run: would post one review; nothing posted", transient: false };
    signal?.throwIfAborted();
    const at = Date.now();
    const body = input.decision === "changes" ? changesBody(input.verdict) : ""; // an approval never carries a body
    const r = await run(prInboxArgs.review(input.repo, input.number, { head: f.head, decision: input.decision, body }), signal);
    if (r.code === 0) {
      try {
        const c = created.parse(JSON.parse(r.stdout));
        return { outcome: "posted", reviewId: c.id, note: `posted one ${input.decision === "approved" ? "approval" : "change request"}`, transient: false };
      } catch {
        // An answer that does not parse: reconcile below, as for a lost one.
      }
    }
    // Uncertain: look for the review before calling it failed. Only a definite rejection is safe to report as refused.
    const listed = await reviews(input.repo, input.number, signal).catch(() => null);
    const landed = listed === null ? null : postedReview(listed, { login, head: f.head, decision: input.decision, since: at - 10_000 });
    if (landed) return { outcome: "posted", reviewId: landed.id, note: "posted; recovered the review after an ambiguous answer", transient: false };
    if (listed !== null && /HTTP (400|401|403|404|422)\b/.test(r.stderr)) return refuse("GitHub rejected the review; no matching review found");
    if (listed === null) return { outcome: "unknown", reviewId: null, note: "the write's answer and the review list could not be read; nothing retried yet", transient: false };
    return { outcome: "unknown", reviewId: null, note: "uncertain write; held before any retry", transient: false };
  }

  return { identity, discover, inspect, reviews, submit };
}

const github = makePrInboxGitHub();
type Context = { signal: AbortSignal };

export const prInboxHandlers = {
  "prInbox.identity": (_: null, c: Context) => github.identity(c.signal),
  "prInbox.discover": (a: { repos: string[]; login: string }, c: Context) => github.discover(a, c.signal),
  "prInbox.inspect": (a: { repo: string; number: number; login: string }, c: Context) => github.inspect(a, c.signal),
  "prInbox.reviews": (a: { repo: string; number: number }, c: Context) => github.reviews(a.repo, a.number, c.signal),
  // Deliberately not retryable: an interrupted answer is an uncertain write, never repeated blind.
  "prInbox.submit": (a: SubmitInput, c: Context) => github.submit(a, c.signal),
};
