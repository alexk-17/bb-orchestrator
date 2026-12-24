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
  problems: z.array(z.string()),
  lastRunAt: z.number(),
  graceMinutes: z.number(),
  route: z.object({ to: z.string(), available: z.boolean() }),
  routeProblem: z.string().max(300).nullable(),
  unseen: z.number().int().nonnegative(),
  unseenOver4h: z.number().int().nonnegative(),
  awaitingReview: z.number().int().nonnegative(),
  oldestFirstSeenAt: z.number().nullable(),
  reads: z.record(z.string(), repoRead),
  entriesTotal: z.number().int().nonnegative(),
  entries: z.array(
    z.object({
      repo: z.string().regex(REPO_RE),
      number: z.number().int().positive(),
      head: z.string().regex(SHA_RE),
      url: z.string(),
      firstSeenAt: z.number(),
      state: z.enum(["unseen", "awaiting"]),
      handedOffAt: z.number().nullable(),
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
