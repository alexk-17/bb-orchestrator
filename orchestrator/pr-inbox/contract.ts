// The review request inbox's page contract: one read RPC, so an agent or the page can see how many requests are still
// unseen. There is no write: nothing in the inbox is changed from a page, and the only actions are the owner's own
// settings.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { REPO_RE } from "../core/open-prs.ts";
import { SHA_RE } from "../core/pr-inbox.ts";

const repoRead = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ok"), at: z.number() }),
  z.object({ status: z.enum(["incomplete", "failed"]), at: z.number(), why: z.string().max(200) }),
]);

export const prInboxStatusSchema = z.object({
  enabled: z.boolean(),
  /** What keeps a pass from running (empty: set up). */
  problems: z.array(z.string()),
  lastRunAt: z.number(),
  /** How long a request waits before it is handed to the route, in minutes. */
  graceMinutes: z.number(),
  /** The agent address handoffs go to, and whether a live agent holds it now. */
  route: z.object({ to: z.string(), available: z.boolean() }),
  /** Requests still in the inbox: seen on a pass, not yet reviewed, removed or closed. */
  unseen: z.number().int().nonnegative(),
  /** Of those, the ones first seen four hours ago or earlier. */
  unseenOver4h: z.number().int().nonnegative(),
  oldestFirstSeenAt: z.number().nullable(),
  /** How each repository's last search went. */
  reads: z.record(z.string(), repoRead),
  /** The unseen requests: where they are and how old. No title or author (GitHub's text stays out of the status). */
  entries: z.array(
    z.object({
      repo: z.string().regex(REPO_RE),
      number: z.number().int().positive(),
      head: z.string().regex(SHA_RE),
      url: z.string(),
      firstSeenAt: z.number(),
      handedOffAt: z.number().nullable(),
    }),
  ),
  busy: z.boolean(),
});
export type PrInboxStatus = z.infer<typeof prInboxStatusSchema>;

export const prInboxContract = defineRpcContract({
  prInboxStatus: { input: z.null(), output: prInboxStatusSchema },
});
