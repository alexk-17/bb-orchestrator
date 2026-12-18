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
  /** The agent address handoffs go to (empty: none chosen, so nothing is handed on), and whether a live agent holds it. */
  route: z.object({ to: z.string(), available: z.boolean() }),
  /** Why handoffs cannot go anywhere (no route set, or not an agent address), or null. */
  routeProblem: z.string().max(300).nullable(),
  /** Requests nobody has picked up: in the inbox at their head, with no handoff that reached a route and no other route's exact-head review. */
  unseen: z.number().int().nonnegative(),
  /** Of those, the ones first seen four hours ago or earlier. */
  unseenOver4h: z.number().int().nonnegative(),
  /** Requests picked up (handed to the route, or already reviewed another way at this head) and waiting for a review, a removal or a close. */
  awaitingReview: z.number().int().nonnegative(),
  oldestFirstSeenAt: z.number().nullable(),
  /** How each repository's last search went. */
  reads: z.record(z.string(), repoRead),
  /** How many requests the inbox holds (unseen and awaiting): the counts above always cover all of them. */
  entriesTotal: z.number().int().nonnegative(),
  /**
   * The oldest requests in the inbox, unseen ones first in age order: where each one is, how old, and whether it is
   * unseen or awaiting a review. Bounded (the counts and `entriesTotal` are exact). No title or author (GitHub's text
   * stays out of the status).
   */
  entries: z.array(
    z.object({
      repo: z.string().regex(REPO_RE),
      number: z.number().int().positive(),
      head: z.string().regex(SHA_RE),
      url: z.string(),
      firstSeenAt: z.number(),
      state: z.enum(["unseen", "awaiting"]),
      handedOffAt: z.number().nullable(),
      /** When another route's review record was seen at this exact head, and which record said so. */
      seenAt: z.number().nullable(),
      seenVia: z.string().max(200).nullable(),
    }),
  ),
  busy: z.boolean(),
});
export type PrInboxStatus = z.infer<typeof prInboxStatusSchema>;

export const prInboxContract = defineRpcContract({
  prInboxStatus: { input: z.null(), output: prInboxStatusSchema },
});
