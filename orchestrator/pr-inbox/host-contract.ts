// The owner review inbox's host methods (2026-12-17): fixed reads, and one fixed write (prInbox.submit) run with the
// machine's own gh login. The server and the runner can't pass a command: submit's only text is the verdict it was given,
// pinned to the head it re-read, and it re-checks every rule on the machine that holds the credential.
import { z } from "zod";
import { factsSchema, listedReviewSchema, PR_INBOX_REPOS_MAX, verdictSchema } from "../core/pr-inbox.ts";

const repo = z.string().min(3).max(201);
const number = z.number().int().positive().max(999_999_999);
const login = z.string().min(1).max(64);

/** An owner review as it crosses the RPC: bounded to what GitHub itself can hold, and to the counts the read asked for. */
const rpcOwnerReview = z.object({
  id: z.number().int().nullable(),
  state: z.string(),
  commit: z.string().nullable(),
  submittedAt: z.number().nullable(),
  body: z.string().max(65_536),
  comments: z.array(z.object({ path: z.string().max(400), line: z.number().int().nullable(), body: z.string().max(65_536) })).max(20),
});

const inboxPrSchema = z.object({
  repo,
  number,
  title: z.string(),
  url: z.string(),
  isDraft: z.boolean(),
  updatedAt: z.number().nullable(),
  head: z.string().min(1),
  base: z.string(),
  author: z.string(),
  authorIsBot: z.boolean(),
  requested: z.boolean(),
  ownerReviews: z.array(rpcOwnerReview),
});

export const prInboxHostDefs = {
  "prInbox.identity": { input: z.null(), output: z.string().min(1), experimental_retryable: true },
  "prInbox.discover": {
    input: z.object({ repos: z.array(repo).min(1).max(PR_INBOX_REPOS_MAX), login }).strict(),
    output: z.array(inboxPrSchema),
    experimental_retryable: true,
  },
  "prInbox.inspect": { input: z.object({ repo, number, login }).strict(), output: factsSchema, experimental_retryable: true },
  "prInbox.reviews": { input: z.object({ repo, number }).strict(), output: z.array(listedReviewSchema), experimental_retryable: true },
  // Deliberately not retryable: an interrupted answer is an uncertain write, never left to repeat. The change-request
  // text is NOT an input: the writer builds it from the validated findings itself, so no arbitrary text crosses here and
  // an approval can never carry a body. `kind` and `earlier` are the context the reviewer was given, so the writer can
  // recompute exactly the evidence that was visible when the verdict was formed.
  "prInbox.submit": {
    input: z
      .object({
        repo,
        number,
        login,
        head: z.string().min(1).max(100),
        repos: z.array(repo).min(1).max(PR_INBOX_REPOS_MAX),
        decision: z.enum(["approved", "changes"]),
        verdict: verdictSchema,
        kind: z.enum(["new", "follow-up"]),
        earlier: rpcOwnerReview.nullable(),
        maxLines: z.number().int().min(0).max(100_000),
        dryRun: z.boolean(),
      })
      .strict(),
    output: z.object({
      outcome: z.enum(["posted", "dry_run", "refused", "unknown", "failed"]),
      reviewId: z.number().int().nullable(),
      note: z.string(),
      /** A refusal whose reason can change without a new commit: it is retried on the wait schedule, not sent to the owner. */
      transient: z.boolean(),
    }),
  },
} as const;
