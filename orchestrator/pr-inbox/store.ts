// The review request inbox's durable state: one JSON row and a pass lease that outlives a plugin generation, so a
// reload mid-pass can't start a second pass beside the first. What it keeps is one entry per request (repository, pull
// request and head), when the inbox first saw it, the handoff that reached the route at that head, and the mark an
// exact-head review record from another route left. That record is what makes a restart, a repeat pass, the unseen
// count and the cross-route dedup safe to reason about.
//
// An earlier generation of this row held review attempts and write intents. It is replaced on first read: nothing of it
// is carried over, so no old queued state can act on an upgrade.
import { z } from "zod";
import type { Db } from "../core/db.ts";
import { REPO_RE } from "../core/open-prs.ts";
import { SHA_RE } from "../core/pr-inbox.ts";

/** A pass holds the lease at most this long; an interrupted pass's lease lapses then. */
export const LEASE_MS = 15 * 60_000;

const key = z.string().regex(/^[\w.-]+\/[\w.-]+#\d{1,9}$/);
export const entrySchema = z.object({
  key,
  repo: z.string().regex(REPO_RE),
  number: z.number().int().positive(),
  url: z.string().max(300),
  head: z.string().regex(SHA_RE),
  title: z.string().max(300),
  author: z.string().max(100),
  firstSeenAt: z.number(),
  lastSeenAt: z.number(),
  handoff: z.object({ at: z.number(), key: z.string().max(200), to: z.string().max(200) }).nullable(),
  /** An exact-head review another route recorded for this request. Rows written before it existed read as null. */
  seen: z.object({ at: z.number(), source: z.string().max(200) }).nullable().default(null),
});
export type Entry = z.infer<typeof entrySchema>;

const repoRead = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ok"), at: z.number() }),
  z.object({ status: z.enum(["incomplete", "failed"]), at: z.number(), why: z.string().max(200) }),
]);

export const stateSchema = z.object({
  entries: z.record(z.string(), entrySchema),
  lastRunAt: z.number(),
  backoffUntil: z.number(),
  backoffMs: z.number(),
  /** How each repository's search went on the last pass that reached it. */
  reads: z.record(z.string(), repoRead),
  /** The owner's login the last pass read; a different login starts over rather than trust it. */
  login: z.string().optional(),
});
export type InboxState = z.infer<typeof stateSchema>;

export const initialState = (): InboxState => ({ entries: {}, lastRunAt: 0, backoffUntil: 0, backoffMs: 0, reads: {} });

export class PrInboxStore {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
    db.prepare("INSERT OR IGNORE INTO pr_inbox_state (id, json) VALUES (1, ?)").run(JSON.stringify(initialState()));
  }
  get(): InboxState {
    const row = this.db.prepare("SELECT json FROM pr_inbox_state WHERE id = 1").get() as { json: string };
    let raw: unknown;
    try {
      raw = JSON.parse(row.json);
    } catch {
      return initialState();
    }
    const parsed = stateSchema.safeParse(raw);
    if (parsed.success) return parsed.data;
    // An earlier generation's row (review attempts, write intents): replaced, never read as its own state.
    if (typeof raw === "object" && raw !== null && "attempts" in raw) this.write(initialState());
    return initialState();
  }
  private write(s: InboxState): void {
    this.db.prepare("UPDATE pr_inbox_state SET json = ? WHERE id = 1").run(JSON.stringify(stateSchema.parse(s)));
  }
  /** One change, in one transaction; a change that breaks the schema throws and writes nothing. */
  mutate(fn: (s: InboxState) => void): InboxState {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const s = this.get();
      fn(s);
      this.write(s);
      this.db.exec("COMMIT");
      return s;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
/** Entries never age out: a request leaves the inbox only on confirmed evidence (a review, removal or a close). The
 * entries of repositories no longer configured go when the settings change: the owner stopped watching them. */
  dropOutside(repos: readonly string[]): void {
    const keep = new Set(repos.map((r) => r.toLowerCase()));
    if (!Object.values(this.get().entries).some((e) => !keep.has(e.repo.toLowerCase()))) return;
    this.mutate((s) => {
      for (const [k, e] of Object.entries(s.entries)) if (!keep.has(e.repo.toLowerCase())) delete s.entries[k];
    });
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
