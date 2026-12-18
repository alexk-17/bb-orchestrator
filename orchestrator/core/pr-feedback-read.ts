// Read-only PR feedback parsing. Readiness ties the check reads and conversation evidence to the PR head
// and combines branch rulesets with classic branch protection.
import { isBot, PR_URL_RE } from "./open-prs.ts";

/** GitHub's review states that carry a verdict; COMMENTED and PENDING never change one. */
export const VERDICT_STATES = new Set(["APPROVED", "CHANGES_REQUESTED", "DISMISSED"]);

export type HeadCheckState = "pass" | "fail" | "pending" | "missing" | "unknown";

/** One check on one head, as GitHub reported it. A `missing` context is required and reported nothing. */
export interface FbCheck {
  name: string;
  required: boolean;
  state: HeadCheckState;
  link: string | null;
}

export interface FbInline {
  path: string;
  line: number | null;
  body: string;
  url: string | null;
}

/** One review, by anybody: a person, a watched bot (a code-review bot login) or another bot. */
export interface FbReview {
  id: string;
  login: string;
  /** A watched bot login: the code-review bot whose verdicts are forwarded. */
  watched: boolean;
  /** Any bot: a watched login, a login ending in [bot], or a GitHub Bot account. Never counts as a person. */
  bot: boolean;
  /** Upper case: APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED, PENDING. */
  state: string;
  /** Epoch ms of submission; 0 when GitHub gave none. */
  at: number;
  /** The commit the review was made on (as GitHub gave it), or null when it gave none. */
  commit: string | null;
  url: string;
  body: string;
  /** This review's inline comments, in GitHub's order; null when they could not be read (never "none"). */
  inline: FbInline[] | null;
}

/** The checks of one head, with the required contexts GitHub declares for the base branch. */
export interface FbChecks {
  /** The head the evidence was read for; null when it was not read for this head (never used as evidence then). */
  head: string | null;
  /** The check list and the required declarations were both read whole. */
  complete: boolean;
  /** The contexts GitHub declares required for this base branch. */
  required: string[];
  /** Declared required contexts that reported nothing on this head. */
  missing: string[];
  list: FbCheck[];
}

/** One pull request's facts, as one read of GitHub gives them. */
export interface FbRead {
  url: string;
  number: number | null;
  title: string;
  /** owner/repo. */
  repo: string;
  /** Upper case: OPEN, CLOSED, MERGED. */
  state: string;
  draft: boolean;
  /** The current head, as GitHub returned it; null when it gave none. */
  head: string | null;
  base: string;
  author: string | null;
  /** The merge state REST reports: clean, dirty, unstable, blocked, behind, draft, has_hooks, unknown. */
  mergeState: string;
  /** Whether the pull request can be merged: MERGEABLE, CONFLICTING, UNKNOWN. */
  mergeable: string;
  /** When the newest commit was made (epoch ms), or null when GitHub did not say. */
  headCommittedAt: number | null;
  /** How many approvals the base branch's rules ask for (null: no rule, or not read). */
  requiredApprovals: number | null;
  /** Oldest to newest, as GitHub lists them. */
  reviews: FbReview[];
  checks: FbChecks | null;
  reviewDecision: string | null;
  threads: { open: number; links: string[] } | null;
  /** Parts of the read whose evidence was unavailable. */
  incomplete: string[];
}

export type FbReading = { outcome: "available"; read: FbRead } | { outcome: "unavailable"; message: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const arrOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** owner/repo/number of a pull request URL, or null when it is not one. */
export function prRefOf(url: string): { owner: string; repo: string; number: number } | null {
  if (!PR_URL_RE.test(url)) return null;
  const parts = new URL(url).pathname.split("/").filter(Boolean);
  const number = Number(parts[3]);
  return parts.length === 4 && Number.isInteger(number) && number > 0 && parts[0] && parts[1] ? { owner: parts[0], repo: parts[1], number } : null;
}

/** A check run's state, from its status and conclusion (completed with success, neutral or skipped passes). */
const checkRunState = (status: string, conclusion: string | null): HeadCheckState => {
  if (status !== "completed") return status === "" ? "unknown" : "pending";
  if (conclusion === "success" || conclusion === "neutral" || conclusion === "skipped") return "pass";
  if (conclusion === null || conclusion === "") return "pending";
  if (["failure", "cancelled", "timed_out", "action_required", "startup_failure", "stale"].includes(conclusion)) return "fail";
  return "unknown";
};

/** A commit status context's state (success passes; failure and error fail; pending and expected wait). */
const statusContextState = (state: string): HeadCheckState => {
  if (state === "success") return "pass";
  if (state === "failure" || state === "error") return "fail";
  if (state === "pending" || state === "expected") return "pending";
  return "unknown";
};

const rank: HeadCheckState[] = ["fail", "pending", "unknown", "missing", "pass"];
const worse = (a: HeadCheckState, b: HeadCheckState): HeadCheckState => (rank.indexOf(a) <= rank.indexOf(b) ? a : b);

/** `GET /repos/{owner}/{repo}/pulls/{number}`: the head, the branches, the state and GitHub's own merge state. */
export function parseFeedbackPr(data: unknown): { url: string; number: number | null; title: string; repo: string; state: string; draft: boolean; head: string | null; base: string; author: string | null; mergeState: string; mergeable: string; headCommittedAt: number | null } | null {
  if (!isRecord(data)) return null;
  const url = text(data.html_url);
  const state = text(data.state);
  const head = isRecord(data.head) ? text(data.head.sha) ?? null : null;
  if (url === null || !PR_URL_RE.test(url) || state === null) return null;
  const ref = prRefOf(url);
  return {
    url,
    number: num(data.number) ?? ref?.number ?? null,
    title: text(data.title) ?? "",
    repo: isRecord(data.base) && isRecord(data.base.repo) && text(data.base.repo.full_name) ? text(data.base.repo.full_name)! : ref !== null ? `${ref.owner}/${ref.repo}` : "",
    state: data.merged === true ? "MERGED" : state.toUpperCase(),
    draft: data.draft === true,
    head,
    base: isRecord(data.base) ? text(data.base.ref) ?? "" : "",
    author: isRecord(data.user) ? text(data.user.login) : null,
    mergeState: (text(data.mergeable_state) ?? "unknown").toLowerCase(),
    mergeable: data.mergeable === true ? "MERGEABLE" : data.mergeable === false ? "CONFLICTING" : "UNKNOWN",
    headCommittedAt: null,
  };
}

/** `GET /repos/{owner}/{repo}/pulls/{number}/reviews`: every review, its verdict, its commit and its text. */
export function parseFeedbackReviews(data: unknown, bots: readonly string[]): { reviews: FbReview[]; complete: boolean } {
  if (!Array.isArray(data)) return { reviews: [], complete: false };
  const reviews: FbReview[] = [];
  for (const r of data) {
    if (!isRecord(r) || typeof r.id !== "number") continue;
    const user = isRecord(r.user) ? r.user : null;
    const login = user !== null ? text(user.login) : null;
    if (login === null) continue;
    const watched = bots.includes(login.toLowerCase());
    const at = typeof r.submitted_at === "string" ? Date.parse(r.submitted_at) : Number.NaN;
    reviews.push({
      id: String(r.id),
      login,
      watched,
      bot: isBot(login) || watched || user?.type === "Bot",
      state: (text(r.state) ?? "").toUpperCase(),
      at: Number.isNaN(at) ? 0 : at,
      commit: text(r.commit_id),
      url: text(r.html_url) ?? "",
      body: typeof r.body === "string" ? r.body : "",
      inline: [],
    });
  }
  return { reviews, complete: true };
}

/** `GET /repos/{owner}/{repo}/pulls/{number}/comments`: every inline comment, with the review it belongs to. */
export function parseFeedbackComments(data: unknown): { byReview: Map<string, FbInline[]>; complete: boolean } {
  const byReview = new Map<string, FbInline[]>();
  if (!Array.isArray(data)) return { byReview, complete: false };
  for (const c of data) {
    if (!isRecord(c) || typeof c.path !== "string" || c.path === "") continue;
    const review = num(c.pull_request_review_id);
    if (review === null) continue; // a stand-alone comment is not part of a review
    const line = num(c.line) ?? num(c.original_line);
    const list = byReview.get(String(review)) ?? [];
    list.push({ path: c.path, line, body: typeof c.body === "string" ? c.body : "", url: text(c.html_url) });
    byReview.set(String(review), list);
  }
  return { byReview, complete: true };
}

/** The declared required contexts of the base branch, from `GET /repos/{owner}/{repo}/rules/branches/{branch}`. */
export function requiredContextsOf(rules: unknown): { required: string[]; complete: boolean } {
  if (!Array.isArray(rules)) return { required: [], complete: false };
  const out = new Set<string>();
  for (const rule of rules) {
    if (!isRecord(rule) || rule.type !== "required_status_checks") continue;
    const params = isRecord(rule.parameters) ? rule.parameters : null;
    for (const entry of arrOf(params?.required_status_checks)) {
      if (isRecord(entry) && typeof entry.context === "string" && entry.context !== "") out.add(entry.context);
    }
  }
  return { required: [...out], complete: true };
}

/**
 * Check runs from `gh api --paginate --slurp`: one page, or the array of pages GitHub answered. A page that is not the
 * check-runs object invalidates the list (no total can be trusted then).
 */
export function mergeCheckRunPages(value: unknown): { total_count: number | null; check_runs: unknown[] } | null {
  const pages = Array.isArray(value) ? value : [value];
  if (pages.length === 0) return null;
  let total: number | null = null;
  const runs: unknown[] = [];
  for (const [i, page] of pages.entries()) {
    if (!isRecord(page) || !Array.isArray(page.check_runs)) return null;
    if (i === 0) total = num(page.total_count);
    runs.push(...page.check_runs);
  }
  return { total_count: total, check_runs: runs };
}

/**
 * The checks of one head, from `GET .../commits/{sha}/check-runs` (every page) and `GET .../commits/{sha}/status`.
 * `sha` is the head the reads were made for: evidence for any other commit is refused rather than used.
 */
export function parseFeedbackChecks(sha: string, checkRuns: unknown, statuses: unknown, required: { required: string[]; complete: boolean }): FbChecks {
  const merged = mergeCheckRunPages(checkRuns);
  const runs = merged?.check_runs ?? null;
  const total = merged?.total_count ?? null;
  const statusList = isRecord(statuses) && statuses.sha === sha && Array.isArray(statuses.statuses) ? statuses.statuses : null;
  const listWhole = runs !== null && total !== null && runs.length >= total && runs.every((r) => isRecord(r) && r.head_sha === sha && text(r.name) !== null);
  const checks: FbCheck[] = [];
  const byName = new Map<string, FbCheck>();
  const add = (name: string, state: HeadCheckState, link: string | null) => {
    const fact: FbCheck = { name, required: required.required.includes(name), state, link };
    const had = byName.get(name);
    if (had !== undefined) {
      had.state = worse(had.state, state);
      had.required ||= fact.required;
      return;
    }
    byName.set(name, fact);
    checks.push(fact);
  };
  for (const run of runs ?? []) {
    if (!isRecord(run) || run.head_sha !== sha) continue;
    const name = text(run.name);
    if (name === null) continue;
    add(name, checkRunState((text(run.status) ?? "").toLowerCase(), text(run.conclusion)?.toLowerCase() ?? null), text(run.details_url) ?? text(run.html_url));
  }
  for (const st of statusList ?? []) {
    if (!isRecord(st)) continue;
    const name = text(st.context);
    if (name === null) continue;
    add(name, statusContextState((text(st.state) ?? "").toLowerCase()), text(st.target_url));
  }
  const complete = listWhole && statusList !== null && typeof statuses === "object" && num((statuses as Record<string, unknown>).total_count) === statusList.length && required.complete;
  const missing = complete ? required.required.filter((name) => !byName.has(name)) : [];
  for (const name of missing) checks.push({ name, required: true, state: "missing", link: null });
  return { head: sha, complete, required: required.required, missing, list: checks };
}

/** The pages returned by gh --paginate --slurp. A failed page invalidates the whole list. */
export function flattenPages(value: unknown): unknown[] | null {
  if (!Array.isArray(value) || value.length === 0 || !value.every(Array.isArray)) return null;
  return value.flat();
}

export function parseFeedbackContext(data: unknown, head: string | null, base: string) {
  const pr = recordAt(recordAt(recordAt(data, "data"), "repository"), "pullRequest");
  if (head === null || pr?.headRefOid !== head || pr.baseRefName !== base) return null;
  const connection = recordAt(pr, "reviewThreads");
  const nodes = connection?.nodes;
  let threads: FbRead["threads"] = null;
  if (recordAt(connection, "pageInfo")?.hasNextPage === false && Array.isArray(nodes) && nodes.every((n) => isRecord(n) && typeof n.isResolved === "boolean")) {
    const open = nodes.filter((n) => !n.isResolved);
    const links = open.flatMap((n) => {
      const first = arrOf(recordAt(n, "comments")?.nodes)[0];
      return isRecord(first) && typeof first.url === "string" ? [first.url] : [];
    });
    threads = { open: open.length, links };
  }
  const commit = recordAt(arrOf(recordAt(pr, "commits")?.nodes)[0], "commit");
  const date = commit?.oid === head && typeof commit.committedDate === "string" ? Date.parse(commit.committedDate) : NaN;
  const ref = recordAt(pr, "baseRef");
  const protection = recordAt(ref, "branchProtectionRule");
  const contexts = protection?.requiredStatusCheckContexts;
  const legacy = ref?.branchProtectionRule === null
    ? { required: [], approvals: 0 }
    : Array.isArray(contexts) && contexts.every((c) => typeof c === "string") && typeof protection?.requiredApprovingReviewCount === "number"
      ? { required: contexts as string[], approvals: protection.requiredApprovingReviewCount }
      : null;
  return { threads, legacy, reviewDecision: text(pr.reviewDecision), headCommittedAt: Number.isFinite(date) ? date : null };
}

function recordAt(value: unknown, key: string): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  const nested = value[key];
  return isRecord(nested) ? nested : null;
}

export function assembleFeedback(o: {
  pr: NonNullable<ReturnType<typeof parseFeedbackPr>>;
  reviews: ReturnType<typeof parseFeedbackReviews>;
  comments: ReturnType<typeof parseFeedbackComments>;
  checks: FbChecks | null;
  context: ReturnType<typeof parseFeedbackContext>;
  requiredApprovals: number | null;
}): FbReading {
  const reviews = o.reviews.reviews.map((r) => ({
    ...r,
    inline: o.comments.complete ? (o.comments.byReview.get(r.id) ?? []) : null,
  }));
  const incomplete: string[] = [];
  if (!o.reviews.complete) incomplete.push("reviews");
  if (!o.comments.complete) incomplete.push("inline");
  if (!o.checks?.complete) incomplete.push("checks");
  if (!o.context?.threads) incomplete.push("threads");
  if (o.context === null) incomplete.push("head");
  return {
    outcome: "available",
    read: {
      ...o.pr,
      headCommittedAt: o.context?.headCommittedAt ?? null,
      requiredApprovals: o.requiredApprovals,
      reviewDecision: o.context?.reviewDecision ?? null,
      threads: o.context?.threads ?? null,
      reviews,
      checks: o.checks,
      incomplete,
    },
  };
}

/**
 * A pull request that is already closed or merged: its state alone, with no reviews, checks or thread reads behind it.
 * The pass forgets it; reading its details would spend GitHub calls on something nothing tracks any more.
 */
export function closedReading(pr: NonNullable<ReturnType<typeof parseFeedbackPr>>): FbRead {
  return { ...pr, headCommittedAt: null, requiredApprovals: null, reviewDecision: null, threads: null, reviews: [], checks: null, incomplete: ["closed"] };
}

/** True when a gh failure says GitHub's limit is reached (primary, secondary or abuse detection). */
export const isRateLimitText = (s: string | undefined): boolean => /rate limit|secondary rate|abuse detection/i.test(s ?? "");
