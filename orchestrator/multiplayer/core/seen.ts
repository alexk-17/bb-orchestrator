import type { Db } from "../../core/db.ts";
import { SHA_RE, type SeenHead } from "../../core/pr-inbox.ts";

/** Only github.com: another host's same-named repository must never suppress a request. */
export const GITHUB_PR_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})\/pull\/(\d{1,9})$/;

export function parseGithubPr(url: string): { repo: string; number: number } | null {
  const m = GITHUB_PR_URL_RE.exec(url.trim());
  if (m === null) return null;
  return { repo: `${m[1]}/${m[2]}`, number: Number(m[3]) };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const SEEN_RECORDS_MAX = 500;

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
