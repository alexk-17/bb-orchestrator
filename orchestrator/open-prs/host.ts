// The Open PRs and PR-wait host handlers: plain read-only gh commands, each a fixed argument list from core/open-prs.ts
// (ghArgs) run with execFile, never a shell. gh's errors leave with tokens redacted.
//
// They run here, in the plugin's host entry on a connected machine, not in the server: gh and its login live on the
// machine (the owner's own `gh auth`, as bb's PR status uses), and the server has neither.
import { execFile } from "node:child_process";
import {
  CODEOWNERS_PATHS,
  OPEN_PRS_MAX,
  ghArgs,
  parsePrFiles,
  parsePrView,
  parseRepoArea,
  parseRequired,
  parseSearch,
  parseWaitReading,
  rawPr,
  type BbPrReading,
  type RawPr,
} from "../core/open-prs.ts";
import { redact } from "../cloud/core/mask.ts";
import { WATCHED_BOTS } from "../core/pr-feedback.ts";
import { assembleFeedback, closedReading, flattenPages, parseFeedbackContext, parseFeedbackChecks, parseFeedbackComments, parseFeedbackPr, parseFeedbackReviews, isRateLimitText, requiredContextsOf, type FbReading } from "../core/pr-feedback-read.ts";

const GH_TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,})/g;
const clean = (e: unknown) => new Error(redact((e instanceof Error ? e.message : String(e)).replace(GH_TOKEN, "[redacted]")));

/** gh's answer when the thing isn't there (a CODEOWNERS place that has none). */
class NotFound extends Error {}

/** One read-only gh command: its stdout as JSON, or the raw text for a raw REST read. */
export function gh(args: string[], raw = false): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile("gh", args, { timeout: 60_000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (err, stdout, stderr) => {
      if (err) {
        const why = stderr?.trim() || err.message;
        return reject(/\bHTTP 404\b/.test(why) ? new NotFound(why) : clean(`gh: ${why}`));
      }
      if (raw) return resolve(stdout);
      try {
        resolve(JSON.parse(stdout));
      } catch (e) {
        reject(clean(e));
      }
    });
  });
}

/** `f` over `items`, at most `n` at a time, in order. */
async function pool<T, R>(items: readonly T[], n: number, f: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await f(items[i]!);
      }
    }),
  );
  return out;
}

/**
 * The base branch rules, once per feedback pass: several pull requests in one pass often share a repository and branch,
 * and a ruleset does not change mid-pass. A new pass replaces the cache, so nothing stale outlives it. Without a pass
 * name (a direct call) the read is made as asked.
 */
const rulesByPass = new Map<string, Map<string, Promise<unknown>>>();
function rulesForPass(pass: string | undefined, repo: string, base: string): Promise<unknown> {
  if (!pass) return gh(ghArgs.rules(repo, base));
  let cache = rulesByPass.get(pass);
  if (!cache) {
    rulesByPass.clear();
    cache = new Map();
    rulesByPass.set(pass, cache);
  }
  const key = `${repo}\n${base}`;
  let read = cache.get(key);
  if (!read) {
    read = gh(ghArgs.rules(repo, base));
    cache.set(key, read);
  }
  return read;
}

/** CODEOWNERS from the first of its three places that has one. Only "not found" moves on; any other failure throws. */
async function codeowners(repo: string): Promise<string | null> {
  for (const path of CODEOWNERS_PATHS) {
    try {
      return String(await gh(ghArgs.codeowners(repo, path), true));
    } catch (e) {
      if (!(e instanceof NotFound)) throw e;
    }
  }
  return null;
}

export const prHandlers = {
  // the list from the search, then each PR's view (4 at a time), then each base branch's required approvals once
  "prs.open": async ({ login }: { login: string }): Promise<{ prs: RawPr[]; more: boolean }> => {
    const hits = parseSearch(await gh(ghArgs.openPrs(login)));
    const more = hits.length > OPEN_PRS_MAX;
    const shown = hits.slice(0, OPEN_PRS_MAX);
    const views = await pool(shown, 4, async (h) => parsePrView(await gh(ghArgs.view(h.url))));
    const required = new Map<string, Promise<number | null>>();
    const requiredOf = (repo: string, base: string | null) => {
      if (!base) return Promise.resolve(null);
      const k = `${repo}\n${base}`;
      // a failed rules read is no count, not a failed list: the count only refines "1 of 2 approvals"
      if (!required.has(k)) required.set(k, gh(ghArgs.rules(repo, base)).then(parseRequired, () => null));
      return required.get(k)!;
    };
    const prs = await Promise.all(shown.map(async (h, i) => rawPr(h, views[i]!, await requiredOf(h.repo, views[i]!.base))));
    return { prs, more };
  },
  "prs.files": async ({ url }: { url: string }) => parsePrFiles(await gh(ghArgs.files(url))),
  "prs.area": async ({ repo }: { repo: string }) => parseRepoArea(await codeowners(repo), await gh(ghArgs.merged(repo))),
  // one PR wait's own reading, by URL
  "prs.wait": async ({ url }: { url: string }): Promise<BbPrReading> => parseWaitReading(await gh(ghArgs.wait(url))),
  "prs.feedback": async ({ url, pass }: { url: string; pass?: string }): Promise<FbReading> => {
    // Keep CLI failures in the result so a rate limit does not trigger host fallback.
    let rateLimit: string | null = null;
    const unavailable = (error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      if (isRateLimitText(message)) rateLimit = message;
      return null;
    };
    const pr = parseFeedbackPr(await gh(ghArgs.feedbackPr(url)).catch(unavailable));
    if (pr === null) return { outcome: "unavailable", message: rateLimit ?? "GitHub gave no pull request" };
    // Nothing tracks a finished pull request: its details are never read.
    if (pr.state !== "OPEN") return { outcome: "available", read: closedReading(pr) };
    const head = pr.head;
    const [reviewsRaw, commentsRaw, contextRaw, rulesRaw, checkRuns, statuses] = await Promise.all([
      gh(ghArgs.feedbackReviews(url)).catch(unavailable),
      gh(ghArgs.feedbackComments(url)).catch(unavailable),
      gh(ghArgs.feedbackThreads(url)).catch(unavailable),
      pr.base === "" ? null : rulesForPass(pass, pr.repo, pr.base).catch(unavailable),
      head === null ? null : gh(ghArgs.feedbackCheckRuns(pr.repo, head)).catch(unavailable),
      head === null ? null : gh(ghArgs.feedbackStatuses(pr.repo, head)).catch(unavailable),
    ]);
    if (rateLimit !== null) return { outcome: "unavailable", message: rateLimit };
    const context = parseFeedbackContext(contextRaw, head, pr.base);
    const rules = requiredContextsOf(rulesRaw);
    const required = {
      required: [...new Set([...rules.required, ...(context?.legacy?.required ?? [])])],
      complete: rules.complete && context?.legacy != null,
    };
    return assembleFeedback({
      pr, context,
      reviews: parseFeedbackReviews(flattenPages(reviewsRaw), WATCHED_BOTS),
      comments: parseFeedbackComments(flattenPages(commentsRaw)),
      checks: head === null ? null : parseFeedbackChecks(head, checkRuns, statuses, required),
      requiredApprovals: required.complete ? Math.max(parseRequired(rulesRaw) ?? 0, context?.legacy?.approvals ?? 0) : null,
    });
  },
  "prs.pathways": async ({ url }: { url: string }): Promise<BbPrReading> => {
    const data = await gh(ghArgs.pathwaysWait(url));
    const base = data && typeof data === "object" && "baseRefName" in data && typeof data.baseRefName === "string" ? data.baseRefName : null;
    const repo = new URL(url).pathname.split("/").slice(1, 3).join("/");
    const rules = base ? await gh(ghArgs.rules(repo, base)).catch(() => null) : null;
    return parseWaitReading(data, rules);
  },
};
