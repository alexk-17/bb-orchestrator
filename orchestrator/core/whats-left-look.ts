import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { viewPrefsSchema } from "../contract.ts";

const VISIT_GAP_MS = 30 * 60_000;
const time = z.number().nonnegative();
const lookSchema = z.object({ since: time, seen: time, shownAt: time, version: z.number().int().nonnegative().default(0) });
type Look = z.infer<typeof lookSchema>;

export const keptPrefsSchema = viewPrefsSchema.extend({
  looks: z.record(z.string(), lookSchema.optional().catch(undefined)).catch({}),
});
export type KeptPrefs = z.infer<typeof keptPrefsSchema>;

export function ensureLooks(looks: KeptPrefs["looks"], focus: string[], now: number): KeptPrefs["looks"] {
  let next = looks;
  for (const [slug, look] of Object.entries(looks)) {
    if (!look) continue;
    const shownAt = Math.min(now, look.shownAt);
    const seen = Math.min(shownAt, look.seen);
    const since = Math.min(seen, look.since);
    if (shownAt !== look.shownAt || seen !== look.seen || since !== look.since) next = { ...next, [slug]: { since, seen, shownAt, version: look.version + 1 } };
  }
  for (const slug of focus) {
    if (!Object.hasOwn(next, slug) || next[slug] === undefined) next = { ...next, [slug]: { since: now, seen: now, shownAt: now, version: 0 } };
  }
  return next;
}

export const cutoff = (look: Look, now: number) => now - look.shownAt >= VISIT_GAP_MS ? look.seen : look.since;

type Receipt = { at: number; projects: [slug: string, since: number, version: number][] };

export function snapshotLooks(prefs: KeptPrefs, projects: string[], at: number): Receipt {
  const entries: Receipt["projects"] = [];
  for (const slug of new Set(projects)) {
    const look = Object.hasOwn(prefs.looks, slug) ? prefs.looks[slug] : undefined;
    if (look && prefs.focus.includes(slug)) entries.push([slug, cutoff(look, at), look.version]);
  }
  return { at, projects: entries };
}

export function lookReceipts() {
  const key = randomBytes(32);
  const sign = (encoded: string) => createHmac("sha256", key).update(encoded).digest();
  return {
    issue(receipt: Receipt): string {
      const encoded = Buffer.from(JSON.stringify(receipt)).toString("base64url");
      return `${encoded}.${sign(encoded).toString("base64url")}`;
    },
    verify(token: string): Receipt | null {
      const [encoded, signature, extra] = token.split(".");
      if (!encoded || !signature || extra !== undefined) return null;
      const proof = Buffer.from(signature, "base64url");
      const expected = sign(encoded);
      if (proof.length !== expected.length || !timingSafeEqual(proof, expected)) return null;
      return JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Receipt;
    },
  };
}

export function shownLooks(prefs: KeptPrefs, receipt: Receipt, now: number) {
  let looks = prefs.looks;
  if (receipt.at > now) return { looks, accepted: false };
  let accepted = true;
  for (const [slug, since, version] of receipt.projects) {
    const was = Object.hasOwn(prefs.looks, slug) ? prefs.looks[slug] : undefined;
    if (!was || !prefs.focus.includes(slug) || was.version !== version || (since !== was.since && was.shownAt >= receipt.at)) {
      accepted = false;
      continue;
    }
    const seen = Math.max(was.seen, receipt.at);
    if (now !== was.shownAt || seen !== was.seen || since !== was.since) {
      looks = { ...looks, [slug]: { since, seen, shownAt: now, version: was.version + Number(since !== was.since) } };
    }
  }
  return { looks, accepted };
}
