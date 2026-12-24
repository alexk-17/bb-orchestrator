import type { Projects } from "../contract.ts";
import { stripMarkdown } from "../core/owner.ts";
import { isStale, planOf } from "../core/status.ts";
import { blockersOf } from "./command-center.ts";

type Project = Projects[number];
type Fact = { label: string; text: string; at?: number; attention?: boolean };

// A short index into the existing project details. Only owner cards ask
// for action. Waiting on a reviewer or another team is a different state.
export function projectBrief(p: Project, now: number) {
  const status = p.status;
  const summary = p.summary;
  const stale = !!status && (isStale(status, now) || !!summary?.statusOutOfDate);
  const plan = status && (p.plan ?? planOf(status, () => null));
  const facts: Fact[] = [];
  const add = (label: string, text?: string | null, at?: number, attention?: boolean) => {
    if (!text?.trim()) return;
    const plain = stripMarkdown(text).trim();
    if (plain && !facts.some(f => f.text === plain)) facts.push({ label, text: plain, at, attention });
  };
  const need = summary?.needsYou;
  const wait = summary?.waits[0];
  const blocked = blockersOf(p)[0] || plan?.steps.find(s => s.state === "blocked")?.title;
  const held = p.heldAt != null || p.archivedAt != null;
  if (held) add("Paused", p.archivedAt != null ? "Project archived" : "Project on hold");
  else if (need?.count) add("Needs you", need.question || need.title || "Open decision", need.since ?? undefined, true);
  else if (blocked) add(stale ? "Last blocker" : "Blocked", blocked, status?.updatedAt, !stale);
  else if (wait) add(stale && wait.source === "lead" ? "Last wait" : "Waiting on", wait.label || wait.who || wait.note || wait.ref || wait.kind, wait.since ?? undefined);
  const result = summary?.done;
  if (result) add("Latest result", result.text, result.at);
  else add("Last activity", summary?.last?.text, summary?.last?.at);
  const next = plan?.steps.find(s => s.state === "next");
  if (next && !held) add(stale ? "Last planned" : "Next", next.title, status?.updatedAt);
  const prs = (p.prs ?? []).filter(pr => pr.state === "open");
  const pr = prs.find(pr => pr.attention) ?? prs[0];
  return { facts, stale, steps: plan?.steps.map(s => ({ ...s, title: stripMarkdown(s.title) })) ?? [], pr, otherPRs: Math.max(0, prs.length - 1) };
}
