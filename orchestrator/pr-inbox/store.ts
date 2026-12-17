// The owner review inbox's durable state (2026-12-17): one JSON row and a pass lease that outlives a plugin generation,
// so a reload mid-pass can't start a second pass beside the first. What it keeps is the decision identity: which pull
// request at which head was reviewed, the verdict, and the write's intent and outcome. That record is what makes a
// restart, or an uncertain write, safe to reason about instead of repeating.
import { z } from "zod";
import type { Db } from "../core/db.ts";
import { verdictSchema } from "../core/pr-inbox.ts";

/** A pass holds the lease at most this long; an interrupted pass's lease lapses then. */
export const LEASE_MS = 30 * 60_000;

export const attemptSchema = z.object({
  key: z.string(),
  repo: z.string(),
  number: z.number().int().positive(),
  url: z.string(),
  title: z.string(),
  author: z.string(),
  head: z.string().min(1),
  kind: z.enum(["new", "follow-up"]),
  startedAt: z.number(),
  tries: z.number().int().nonnegative(),
  /** Set when the verdict was "wait": the same head may be reviewed again from then. */
  retryAt: z.number().optional(),
  threadId: z.string().nullable(),
  /** The run was a dry run: its notice says what it would do, and nothing was submitted. */
  dryRun: z.boolean(),
  verdict: verdictSchema.nullable(),
  /** Saved before any write: what is about to be submitted, and to which commit. */
  intent: z.object({ at: z.number(), decision: z.enum(["approved", "changes"]), head: z.string().min(1) }).nullable(),
  /** pending: a write was started (or was about to be); its answer is not settled yet. */
  outcome: z.enum(["none", "pending", "posted", "dry_run", "refused", "unknown", "wait"]),
  reviewId: z.number().int().nullable(),
  /** The last note about it: what happened, in words. */
  note: z.string(),
  /** When the CoS was told (null: not yet; a failed delivery is retried next pass). */
  reportedAt: z.number().nullable(),
  archived: z.boolean(),
});
export type Attempt = z.infer<typeof attemptSchema>;

export const stateSchema = z.object({
  attempts: z.record(z.string(), attemptSchema),
  lastRunAt: z.number(),
  backoffUntil: z.number(),
  backoffMs: z.number(),
  /** The owner's login the last pass read; a different login starts over rather than trust it. */
  login: z.string().optional(),
});
export type InboxState = z.infer<typeof stateSchema>;

export const initialState = (): InboxState => ({ attempts: {}, lastRunAt: 0, backoffUntil: 0, backoffMs: 0 });

/** Records older than this are dropped. */
export const KEEP_MS = 30 * 24 * 3_600_000;

export class PrInboxStore {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
    db.prepare("INSERT OR IGNORE INTO pr_inbox_state (id, json) VALUES (1, ?)").run(JSON.stringify(initialState()));
  }
  get(): InboxState {
    const row = this.db.prepare("SELECT json FROM pr_inbox_state WHERE id = 1").get() as { json: string };
    const parsed = stateSchema.safeParse(JSON.parse(row.json));
    return parsed.success ? parsed.data : initialState();
  }
  /** One change, in one transaction; a change that breaks the schema throws and writes nothing. */
  mutate(fn: (s: InboxState) => void): InboxState {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const s = this.get();
      fn(s);
      stateSchema.parse(s);
      this.db.prepare("UPDATE pr_inbox_state SET json = ? WHERE id = 1").run(JSON.stringify(s));
      this.db.exec("COMMIT");
      return s;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  /** Take the lease when it is free or lapsed. */
  claim(token: string, now: number): boolean {
    this.db
      .prepare("INSERT INTO pr_inbox_lease (id, token, expires) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET token = excluded.token, expires = excluded.expires WHERE pr_inbox_lease.expires <= ?")
      .run(token, now + LEASE_MS, now);
    return this.owns(token, now);
  }
  owns(token: string, now: number): boolean {
    const r = this.db.prepare("SELECT token, expires FROM pr_inbox_lease WHERE id = 1").get() as { token: string; expires: number } | undefined;
    return r?.token === token && r.expires > now;
  }
  release(token: string): void {
    this.db.prepare("DELETE FROM pr_inbox_lease WHERE token = ?").run(token);
  }
}
