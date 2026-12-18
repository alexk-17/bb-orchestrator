// The Open PRs tab's and the PR waits' host methods: fixed, read-only GitHub reads run with the machine's own `gh` login
// (as bb's PR status does). Only these named reads exist: the server and the page can't pass a command, so nothing can
// write.
import { z } from "zod";
import { LOGIN_RE, PR_URL_RE, REPO_RE } from "../core/open-prs.ts";

const rawPr = z.object({
  url: z.string(), number: z.number(), title: z.string(), body: z.string(), repo: z.string(), draft: z.boolean(), updatedAt: z.string(),
  branch: z.string(), sha: z.string(), reviewDecision: z.string().nullable(), mergeable: z.string().nullable(), mergeState: z.string().nullable(),
  checks: z.string().nullable(), approvedBy: z.array(z.string()), required: z.number().nullable(),
  // the review states (2026-11-18): the author, people's reviews with their commit, and the people asked
  author: z.string().default(""), reviews: z.array(z.object({ login: z.string(), state: z.string(), sha: z.string() })).default([]), requested: z.array(z.string()).default([]),
});

// bb's PR-status reading shape (core/open-prs.ts BbPrReading)
const reading = z.union([
  z.object({
    outcome: z.literal("available"),
    pullRequest: z.object({
      url: z.string(),
      title: z.string().optional(),
      draft: z.boolean().optional(),
      sha: z.string().optional(),
      headCommittedAt: z.number().optional(),
      createdAt: z.number().optional(),
      checksPendingSince: z.number().optional(),
      reviews: z.array(z.object({ login: z.string(), state: z.string(), sha: z.string(), submittedAt: z.number().nullable() })).optional(),
      staleReviewDismissal: z.boolean().nullable().optional(),
      requiredApprovals: z.number().nullable().optional(),
      number: z.number().optional(),
      state: z.string(),
      attention: z.string().optional(),
      checks: z.object({ state: z.string().optional() }).optional(),
      review: z.object({ state: z.string().optional() }).optional(),
      mergeability: z.object({ state: z.string().optional(), mergeable: z.string().nullable().optional(), mergeStateStatus: z.string().nullable().optional() }).optional(),
      // the PR's head commit: core/pr-links.ts links a reported PR only when it is the environment's HEAD. bb parses a host
      // call's output with this schema, which drops a field it doesn't name (2026-11-19: no reported PR ever linked).
      headRefOid: z.string().optional(),
      size: z.object({ commits: z.number(), files: z.number(), additions: z.number(), deletions: z.number(), base: z.string() }).optional(),
    }),
  }),
  z.object({ outcome: z.literal("absent") }),
  z.object({ outcome: z.literal("unavailable"), message: z.string().optional() }),
]);

// The opt-in PR feedback's facts (core/pr-feedback-read.ts FbRead), as one read answers them. Every field is named: bb
// parses a host call's answer with this schema, and a field it does not name is dropped.
const fbInline = z.object({ path: z.string(), line: z.number().nullable(), body: z.string(), url: z.string().nullable() });
const fbReview = z.object({
  id: z.string(),
  login: z.string(),
  watched: z.boolean(),
  bot: z.boolean(),
  state: z.string(),
  at: z.number(),
  commit: z.string().nullable(),
  url: z.string(),
  body: z.string(),
  inline: z.array(fbInline).nullable(),
});
const fbChecks = z.object({
  head: z.string().nullable(),
  complete: z.boolean(),
  required: z.array(z.string()),
  missing: z.array(z.string()),
  list: z.array(z.object({ name: z.string(), required: z.boolean(), state: z.enum(["pass", "fail", "pending", "missing", "unknown"]), link: z.string().nullable() })),
});
const fbRead = z.object({
  url: z.string(),
  number: z.number().nullable(),
  title: z.string(),
  repo: z.string(),
  state: z.string(),
  draft: z.boolean(),
  head: z.string().nullable(),
  base: z.string(),
  author: z.string().nullable(),
  reviewDecision: z.string().nullable(),
  requiredApprovals: z.number().nullable(),
  mergeState: z.string(),
  mergeable: z.string(),
  headCommittedAt: z.number().nullable(),
  reviews: z.array(fbReview),
  threads: z.object({ open: z.number(), links: z.array(z.string()) }).nullable(),
  checks: fbChecks.nullable(),
  incomplete: z.array(z.string()),
});

export const prHostDefs = {
  // every open PR the login authored, across repos (archived repos left out); at most 250
  "prs.open": { input: z.object({ login: z.string().regex(LOGIN_RE) }).strict(), output: z.object({ prs: z.array(rawPr), more: z.boolean() }), experimental_retryable: true },
  // one PR's changed files at its head
  "prs.files": {
    input: z.object({ url: z.string().regex(PR_URL_RE) }).strict(),
    output: z.object({ sha: z.string(), files: z.array(z.string()) }),
    experimental_retryable: true,
  },
  // a repo's CODEOWNERS and who reviewed its recently merged PRs, by files
  "prs.area": {
    input: z.object({ repo: z.string().regex(REPO_RE) }).strict(),
    output: z.object({ codeowners: z.string().nullable(), recent: z.array(z.object({ files: z.array(z.string()), reviewers: z.array(z.string()) })) }),
    experimental_retryable: true,
  },
  // one PR wait's PR, read by its URL (a PR no live environment shows)
  "prs.wait": { input: z.object({ url: z.string().regex(PR_URL_RE) }).strict(), output: reading, experimental_retryable: true },
  "prs.pathways": { input: z.object({ url: z.string().regex(PR_URL_RE) }).strict(), output: reading, experimental_retryable: true },
  // one PR's reviews, inline comments, required checks and review threads, for the opt-in PR feedback (read-only).
  // `pass` names the pass that asks, so the base branch's rules are read once per pass instead of once per PR.
  "prs.feedback": {
    input: z.object({ url: z.string().regex(PR_URL_RE), pass: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/).optional() }).strict(),
    output: z.union([z.object({ outcome: z.literal("available"), read: fbRead }), z.object({ outcome: z.literal("unavailable"), message: z.string() })]),
    experimental_retryable: true,
  },
} as const;
