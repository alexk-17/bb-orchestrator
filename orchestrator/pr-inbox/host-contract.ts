// The review request inbox's host methods: fixed GitHub reads run with the machine's own gh login, and nothing else.
// The server and the runner can't pass a command: each method takes checked values (a repository, a login, a number or
// a cursor) and the host builds the argument list itself. No method writes, and none exists that could.
import { z } from "zod";
import { LOGIN_RE, REPO_RE } from "../core/open-prs.ts";
import { PR_INBOX_REPOS_MAX, SHA_RE } from "../core/pr-inbox.ts";

const repo = z.string().regex(REPO_RE);
const number = z.number().int().positive().max(999_999_999);
const login = z.string().regex(LOGIN_RE);
const cursor = z.string().regex(/^[A-Za-z0-9+/=_:-]{1,200}$/).nullable();

/** One pull request as the search lists it: only the fields the inbox reads, each bounded. */
const inboxPrSchema = z.object({
  repo,
  number,
  title: z.string().max(65_536),
  updatedAt: z.number().nullable(),
  head: z.string().regex(SHA_RE),
  author: z.string().max(400),
  authorIsBot: z.boolean(),
  ownerReviewed: z.boolean(),
  latestOwnerReview: z.object({ state: z.string().max(40), commit: z.string().regex(SHA_RE).nullable() }).nullable(),
});

const inboxPageSchema = z.object({ repo, prs: z.array(inboxPrSchema), hasNextPage: z.boolean(), endCursor: cursor, unreadable: z.number().int().nonnegative() });

export const prInboxHostDefs = {
  "prInbox.identity": { input: z.null(), output: login, experimental_retryable: true },
  /** One page of the search for one repository: direct requests naming the owner, at most PR_INBOX_REPOS_MAX pages are asked for in all. */
  "prInbox.discover": { input: z.object({ repo, login, after: cursor }).strict(), output: inboxPageSchema, experimental_retryable: true },
  /** The confirm read of one entry the search no longer lists: is the pull request open, and is the owner still asked. */
  "prInbox.requested": {
    input: z.object({ repo, number, login }).strict(),
    output: z.object({
      state: z.enum(["open", "closed", "merged"]),
      head: z.string().regex(SHA_RE),
      /** True when a current direct request names the owner as a person (a team request alone does not count). */
      requested: z.boolean(),
    }),
    experimental_retryable: true,
  },
} as const;
