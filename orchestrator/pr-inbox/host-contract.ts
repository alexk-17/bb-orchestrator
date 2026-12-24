import { z } from "zod";
import { LOGIN_RE, REPO_RE } from "../core/open-prs.ts";
import { PR_INBOX_REPOS_MAX, SHA_RE } from "../core/pr-inbox.ts";

const repo = z.string().regex(REPO_RE);
const number = z.number().int().positive().max(999_999_999);
const login = z.string().regex(LOGIN_RE);
const cursor = z.string().regex(/^[A-Za-z0-9+/=_:-]{1,200}$/).nullable();

const inboxPrSchema = z.object({
  repo,
  number,
  title: z.string().max(65_536),
  updatedAt: z.number().nullable(),
  head: z.string().regex(SHA_RE),
  author: z.string().max(400),
  authorIsBot: z.boolean(),
  ownerReviewed: z.boolean(),
});

const inboxPageSchema = z.object({ repo, prs: z.array(inboxPrSchema), hasNextPage: z.boolean(), endCursor: cursor, unreadable: z.number().int().nonnegative() });

export const prInboxHostDefs = {
  "prInbox.identity": { input: z.null(), output: login, experimental_retryable: true },
  "prInbox.discover": { input: z.object({ repo, login, after: cursor }).strict(), output: inboxPageSchema, experimental_retryable: true },
  "prInbox.requested": {
    input: z.object({ repo, number, login }).strict(),
    output: z.object({
      state: z.enum(["open", "closed", "merged"]),
      head: z.string().regex(SHA_RE),
      requested: z.boolean(),
    }),
    experimental_retryable: true,
  },
} as const;
