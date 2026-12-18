// The exact-head review marks the leads' review records already hold, for the review request inbox.
//
// A lead files a Multiplayer review record (`orch_review_record`) for a request it handled, and can give each PR the full
// commit it reviewed (`prs[].head`). That is the authoritative, head-aware evidence that a review request was seen
// another way: the inbox reads it and never hands the same request on again. Nothing here writes, and nothing is
// inferred from a record's age, its notes or the pull request's link: only a canonical repository, the pull request
// number and an exact 40-character commit count.
import type { Db } from "../../core/db.ts";
import { SHA_RE, type SeenHead } from "../../core/pr-inbox.ts";

/**
 * A pull request link as a canonical repository and number. Only github.com: the inbox reads GitHub with `gh`, so a link
 * to another host's same-named repository must never suppress a request here.
 */
export const GITHUB_PR_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/pull\/(\d{1,9})$/;

export function parseGithubPr(url: string): { repo: string; number: number } | null {
  const m = GITHUB_PR_URL_RE.exec(url.trim());
  if (m === null) return null;
  return { repo: `${m[1]}/${m[2]}`, number: Number(m[3]) };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The newest records read, the same window the Multiplayer tab itself reads: a bounded read on a pass every few
 * minutes. A mark older than the window is not re-read, and the cost of that is at worst one duplicate handoff for a
 * request nobody has looked at since (it stays unseen and is handed to the route), never a lost request.
 */
export const SEEN_RECORDS_MAX = 500;

/**
 * Every exact-head review mark in the stored review records: one per PR entry that carries a valid GitHub pull request
 * link and a full commit id. A record with no head on a PR (the older shape) yields no mark, so it can never suppress a
 * request; a damaged row is skipped, never guessed at.
 */
export function seenHeads(db: Db, limit: number = SEEN_RECORDS_MAX): SeenHead[] {
  const rows = db.prepare("SELECT id, json FROM multiplayer_records ORDER BY updated_at DESC, id DESC LIMIT ?").all(limit) as { id: string; json: string }[];
  const out: SeenHead[] = [];
  for (const row of rows) {
    let rec: unknown;
    try {
      rec = JSON.parse(row.json);
    } catch {
      continue;
    }
    if (!isRecord(rec) || !Array.isArray(rec.prs)) continue;
    const at = typeof rec.updatedAt === "number" && Number.isFinite(rec.updatedAt) ? rec.updatedAt : 0;
    for (const p of rec.prs) {
      if (!isRecord(p) || typeof p.url !== "string" || typeof p.head !== "string" || !SHA_RE.test(p.head)) continue;
      const pr = parseGithubPr(p.url);
      if (pr === null) continue;
      out.push({ repo: pr.repo, number: pr.number, head: p.head, at, source: `review record ${String(row.id).slice(0, 40)}` });
    }
  }
  return out;
}
