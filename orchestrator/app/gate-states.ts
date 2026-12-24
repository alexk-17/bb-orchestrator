import type { Projects } from "../contract.ts";
import { isStale } from "../core/status.ts";
export type Project = Projects[number];
export type Pull = NonNullable<Project["prs"]>[number];

export function gates(p: Project, pr: Pull, now: number) {
  // Only use an unambiguous milestone for this PR. A named milestone is lead evidence, not a GitHub check.
  function milestone(name: "DPR" | "QA") {
    if (!p.status || p.summary?.statusOutOfDate || isStale(p.status, now)) return null;
    const steps = (p.plan?.steps ?? p.status.steps ?? []).filter((step) => {
      const numbers = Array.from(step.title.matchAll(/#(\d+)\b/g), (m) => Number(m[1]));
      return (
        new RegExp("\\b" + name + "\\b", "i").test(step.title) &&
        !/\b(?:skip|no|without)\b/i.test(step.title) &&
        numbers.length === 1 &&
        numbers[0] === pr.number
      );
    });
    return steps.length === 1 ? steps[0].state : null;
  }
  return [
    ["Review", pr.review],
    ["DPR", milestone("DPR")],
    ["CI", pr.checks],
    ["QA", milestone("QA")],
    ["Merge", pr.state],
  ].map(([name, state]) => ({
    name,
    state: state?.replaceAll("_", " ") || "Unknown",
    tone: ["approved", "passing", "done", "merged"].includes(state ?? "")
      ? "ok"
      : ["failing", "blocked", "changes_requested"].includes(state ?? "")
        ? "warn"
        : "neutral",
  }));
}
