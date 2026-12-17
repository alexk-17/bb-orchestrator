// The owner review inbox's host methods (2026-12-17): fixed reads, and one fixed write (prInbox.submit) run with the
// machine's own gh login. The server and the runner can't pass a command: submit's only text is the verdict it was given,
// pinned to the head it re-read, and it re-checks every rule on the machine that holds the credential.
import { z } from "zod";
import { factsSchema, listedReviewSchema, PR_INBOX_REPOS_MAX, verdictSchema } from "../core/pr-inbox.ts";

const repo = z.string().min(3).max(201);
const number = z.number().int().positive().max(999_999_999);
const login = z.string().min(1).max(64);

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
  ownerReviews: z.array(
    z.object({
      id: z.number().int().nullable(),
      state: z.string(),
      commit: z.string().nullable(),
      submittedAt: z.number().nullable(),
      body: z.string(),
      comments: z.array(z.object({ path: z.string(), line: z.number().int().nullable(), body: z.string() })),
    }),
  ),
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
  // Deliberately not retryable: an interrupted answer is an uncertain write, never left to repeat.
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
        body: z.string().max(3_000),
        maxLines: z.number().int().min(0).max(100_000),
        dryRun: z.boolean(),
      })
      .strict(),
    output: z.object({ outcome: z.enum(["posted", "dry_run", "refused", "unknown", "failed"]), reviewId: z.number().int().nullable(), note: z.string() }),
  },
} as const;
