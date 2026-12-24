import { z } from "zod";
import type { Db } from "../core/db.ts";
import { REPO_RE } from "../core/open-prs.ts";
import { SHA_RE } from "../core/pr-inbox.ts";

/** Longer than a pass's deadline, so only an interrupted pass's lease lapses. */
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
  reads: z.record(z.string(), repoRead),
  login: z.string().optional(),
});
export type InboxState = z.infer<typeof stateSchema>;

export const initialState = (): InboxState => ({ entries: {}, lastRunAt: 0, backoffUntil: 0, backoffMs: 0, reads: {} });

// Created by name, not in MIGRATIONS: that list is recorded by position, and other releases use the next one.
export function ensurePrInboxTables(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS pr_inbox_state (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS pr_inbox_lease (id INTEGER PRIMARY KEY CHECK (id = 1), token TEXT NOT NULL, expires INTEGER NOT NULL)`);
}

export class PrInboxStore {
  private db: Db;
  constructor(db: Db) {
    this.db = db;
    ensurePrInboxTables(db);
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
    // An older version kept review attempts here: never read as this state.
    if (typeof raw === "object" && raw !== null && "attempts" in raw) this.write(initialState());
    return initialState();
  }
  private write(s: InboxState): void {
    this.db.prepare("UPDATE pr_inbox_state SET json = ? WHERE id = 1").run(JSON.stringify(stateSchema.parse(s)));
  }
  clear(): number {
    const n = Object.keys(this.get().entries).length;
    this.write(initialState());
    return n;
  }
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
  dropOutside(repos: readonly string[]): void {
    const keep = new Set(repos.map((r) => r.toLowerCase()));
    const { entries, reads } = this.get();
    if (![...Object.values(entries).map((e) => e.repo), ...Object.keys(reads)].some((r) => !keep.has(r.toLowerCase()))) return;
    this.mutate((s) => {
      for (const [k, e] of Object.entries(s.entries)) if (!keep.has(e.repo.toLowerCase())) delete s.entries[k];
      for (const r of Object.keys(s.reads)) if (!keep.has(r.toLowerCase())) delete s.reads[r];
    });
  }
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
