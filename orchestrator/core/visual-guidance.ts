import type { Role } from "./model.ts";

// Kept short for existing sessions. Configure also exposes the longer role skill to new agents.
export function roleSkills(role: Role, memory: boolean) {
  const shared = role === "lead" ? ["bb-lead-progress"] : role === "cos" ? ["bb-cos-brief"] : [];
  return ["orchestrator", ...shared, ...(memory ? ["memory"] : [])];
}

export function visualGuidance(role: Role) {
  if (role !== "lead" && role !== "cos") return "";
  const duty =
    role === "lead"
      ? "Apply bb-lead-progress to your own project. Keep orch_status milestones and waits current as evidence changes during authorized work. Wire authorized batches to the runner when available. Report measured counts only. Propose the smallest useful next experiment and why."
      : "Apply bb-cos-brief. On owner turns reconcile requests with replies, decisions, dependencies and latest evidence across projects. Surface changes needing the owner first, with a recommendation, next owner and missing evidence. Preserve unanswered requests. Never edit a lead's status or wake a lead for display.";
  return (
    duty +
    ' Keep background wakes quiet. In project replies use the exact slug with ::orch-project{project="slug"}. For a live card use ::orch-live{project="slug" kind="run"} (run, decision, pr, request, result or plan). For a comparison use ::orch-scope{project="slug" options="Baseline|Candidate" cases="50" recommended="2"}. Substitute real values only. Each directive goes on a line of its own. A card, draft or edit never authorizes action.'
  );
}
