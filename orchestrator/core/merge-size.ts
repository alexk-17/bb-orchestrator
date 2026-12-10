// A merge card's PR size as GitHub reads it, never as the lead types it. The engine stamps the reading at filing and at
// each revision, refreshes it while the card is open, and tells the lead whether the head it merges is the one the owner
// approved.
import type { Decision } from "./model.ts";
import type { BbPrReading, PrSizeRead } from "./open-prs.ts";

/** One reading: the PR's size, its head and base, and when the read started (ms). */
export type PrSize = PrSizeRead & { head: string; at: number };

/** `rev`: the card's revision count the stamp belongs to, `since`: when it was made; `filed`: the first reading of that revision; `now`: the latest. */
export interface PrSizeStamp {
  url: string;
  rev: number;
  since: number;
  filed: PrSize | null;
  now: PrSize | null;
}

/** Merge-card size reads at once, and how long one may take: gh's own limit is 60 s, and a slow read must not hold the PR pass or the cards queued behind it. */
export const SIZE_READS_AT_ONCE = 3;
export const SIZE_READ_MS = 20_000;

/** `p`, or a rejection once `ms` passed. */
export function within<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no answer in ${ms / 1000} s`)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e: unknown) => (clearTimeout(t), reject(e)),
    );
  });
}

/** `fn` over the items, at most `n` running at once; none starts once `stop` says so. `fn` must not throw. */
export async function atMost<T>(items: readonly T[], n: number, fn: (item: T) => Promise<void>, stop: () => boolean = () => false): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !stop()) await fn(items[next++]!);
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

// gh pr view lists at most 100 commits (nodejs/node#67664: 331 by REST, 100 listed)
const COMMITS_LISTED = 100;

export const prKey = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();

/** A fresh, unread stamp for a merge card's first pr block, at its current revision; null for any other card. */
export function unreadStamp(d: Decision, at: number): PrSizeStamp | null {
  if (d.orchestrator.action !== "merge") return null;
  const pr = (d.request.blocks ?? []).find((b) => b.kind === "pr");
  return pr && pr.kind === "pr" ? { url: pr.url.trim().replace(/\/+$/, ""), rev: d.orchestrator.revised?.count ?? 0, since: at, filed: null, now: null } : null;
}

/** The size in a reading of `url`; null when it isn't one, or the host is too old to send a size. */
export function sizeOf(res: BbPrReading | null, url: string, at: number): PrSize | null {
  if (res?.outcome !== "available") return null;
  const pr = res.pullRequest;
  if (prKey(pr.url) !== prKey(url) || !pr.size || !pr.headRefOid) return null;
  return { ...pr.size, head: pr.headRefOid, at };
}

/** The stamp with `size` taken in, or null when it doesn't apply: another revision's read, or older than what it has. */
export function withSize(st: PrSizeStamp, size: PrSize, rev: number | null): PrSizeStamp | null {
  if ((rev !== null && st.rev !== rev) || size.at < (st.since ?? 0)) return null;
  if (!st.filed) return { ...st, filed: size, now: size };
  if (st.now && st.now.at > size.at) return null;
  return { ...st, now: size };
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function sizeText(s: PrSize, full = true): string {
  const head = `${s.commits >= COMMITS_LISTED ? `${COMMITS_LISTED}+ commits` : count(s.commits, "commit")} · ${count(s.files, "file")}`;
  return full ? `${head} · +${s.additions} −${s.deletions} into ${s.base}` : head;
}

/** What the card's pr block draws: the filed size (or "size unread"), and one line when the head moved since. */
export function cardSize(d: Decision): { url: string; line: string; changed: string | null } | null {
  const st = d.orchestrator.pr_size;
  if (d.orchestrator.action !== "merge" || !st) return null;
  if (!st.filed) return { url: st.url, line: "size unread", changed: null };
  const now = st.now ?? st.filed;
  return { url: st.url, line: sizeText(st.filed), changed: now.head === st.filed.head ? null : `Changed since filed: was ${sizeText(st.filed, false)}, now ${sizeText(now)}` };
}

/** The answer's head line for the lead: the head the owner approved, the head now, and whether they match. */
export function headWords(st: PrSizeStamp, at: number, ago: (ms: number) => string): string {
  if (!st.filed) return ` The PR's head was never read, so the head the owner approved is unknown: read the PR before merging.`;
  const now = st.now ?? st.filed;
  const same = now.head === st.filed.head;
  return (
    ` The owner approved head ${st.filed.head} (${sizeText(st.filed, false)}, read ${ago(at - st.filed.at)} ago); head now ${now.head} (read ${ago(at - now.at)} ago): they ${same ? "match" : "differ"}.` +
    (same ? ` Merge with --match-head-commit ${st.filed.head}.` : " The PR changed after the owner approved; ask again before merging.")
  );
}
