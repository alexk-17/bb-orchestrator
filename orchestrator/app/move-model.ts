import type { Projects } from "../contract.ts";
import type { OwnerItem } from "./owner-queue.ts";

export const GROUPS = [
  "Your move",
  "Unclear whose move",
  "Waiting on other people",
  "Waiting on another project",
  "Agents at work",
  "Idle",
] as const;
export type Group = (typeof GROUPS)[number];
export type Nudge = { label: string; to: string; text: string; task?: string };

export function moveOf(p: Projects[number], queue: OwnerItem[], projects: Projects) {
  const s = p.status;
  const w = s?.waits?.[0] ?? (s && s.waitingOn.kind !== "none" ? { ...s.waitingOn, who: null, since: s.updatedAt } : null);
  const who = w?.who?.trim() || "";
  const waitProjects = [who, w?.ref ?? ""].map((ref) => /^(?:thread|lead):([^:]+)/.exec(ref)?.[1] || ref);
  const target = projects.find((other) => !other.archivedAt && other.slug !== p.slug && waitProjects.includes(other.slug));
  const item = queue[0];
  const unnamed = p.prs?.find(
    (pr) => pr.state === "open" && pr.attention === "ready_to_merge" && !p.handedOff?.some((h) => h.pr === pr.url),
  );
  const ownWork = !!w && (["ci", "deploy", "thread", "qa", "quota"].includes(w.kind) || w.ref?.startsWith(`thread:${p.slug}:`));
  const wait = w?.label || w?.ref || s?.blockers[0] || "";
  const guarded = item
    ? item.kind === "card" && item.card.merge
    : (!w && !!unnamed) ||
      w?.kind === "pr" ||
      /(?<![\w-])(prs?|pull requests?|merg(?:e|ing)|releases?)(?![\w-])|\/pull\/\d+/i.test([wait, w?.ref].join(" "));
  let group: Group;
  if (item) group = "Your move";
  else if (p.heldAt || !p.lead) group = "Idle";
  else if (target || w?.kind === "lead") group = "Waiting on another project";
  else if (who && (["external", "colleague", "pr"].includes(w?.kind ?? "") || /lead|reviewer/i.test(who)))
    group = "Waiting on other people";
  else if (ownWork) group = "Agents at work";
  else if (w || unnamed || s?.blockers.length) group = "Unclear whose move";
  else if (p.summary?.motion === "moving" || s?.steps.some((step) => step.state === "current")) group = "Agents at work";
  else group = "Idle";
  const tag =
    group === "Your move"
      ? "Needs you"
      : group === "Unclear whose move"
        ? "Blocked"
        : group === "Agents at work"
          ? "Its own agents"
          : group === "Idle"
            ? "Idle"
            : `Waiting on ${who || target?.slug || w?.label || "another project"}`;
  const reason =
    group !== "Unclear whose move"
      ? ""
      : unnamed && !who
        ? `PR #${unnamed.number} names no merge owner.`
        : w?.kind === "pr" && !who
          ? "The lead named a PR without naming who takes it."
          : w?.kind === "owner"
            ? "The lead named the owner but filed no open ask."
            : "The lead hasn’t named who moves next.";
  const nudges: Nudge[] = [];
  if (!item && p.lead && !p.heldAt) {
    if (group === "Unclear whose move")
      nudges.push({
        label: "What do you need from me?",
        to: p.slug,
        text: `What do you need from me on ${wait || reason}? Please file a card if I need to decide.`,
      });
    if (target?.lead && !target.heldAt && !["archived", "stopped"].includes(target.lead.status))
      nudges.push({
        label: `Ask ${target.slug} to take this first`,
        to: target.slug,
        text: `${p.slug} is waiting on you: ${wait}. Please take this first.`,
      });
    if (group === "Waiting on other people")
      nudges.push({ label: `Chase ${who}`, to: p.slug, text: `Please follow up with ${who} about ${wait}.` });
    if (!guarded && ["Waiting on other people", "Waiting on another project"].includes(group))
      nudges.push({ label: "Go on without it", to: p.slug, text: `Go on without ${wait}. Tell me what you set aside.` });
  }
  return { group, tag, reason, wait, guarded, nudges, since: item?.at || w?.since || null };
}

export function delayedNudge(send: () => void) {
  const timer = setTimeout(send, 3000);
  return () => clearTimeout(timer);
}
