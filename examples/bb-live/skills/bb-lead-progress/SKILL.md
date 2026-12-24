---
name: bb-lead-progress
description: Use automatically as a BB Orchestrator project lead with orch_status when starting or resuming work, receiving a thread report, reaching a run checkpoint, changing a plan or dependency, or finishing a task. Keep the project progress bar current without extra chat messages. Applies only to the lead's own project.
---

# Keep the lead plan current

Use the existing Orchestrator status channel during authorized work. Skip this skill for the Chief of Staff, workers, read-only reviews and sessions without lead access. Follow the project's holds, scope and approval rules.

1. Read the latest plan for your own lead and the evidence that changed. Reuse the goal and step IDs. If the plan is missing, use the agreed deliverables to define up to eight observable milestones. Keep the goal within 100 characters and each title within 48. Use one milestone for a single deliverable.
2. Publish with `orch_status` at the start of work and when evidence changes the plan, wait, checkpoint or outcome. Combine changes in one call. Skip identical updates. Avoid polling, scheduled pings, extra chat messages and requests for a percentage.
3. When steps change, send the full ordered list. Preserve unchanged steps, IDs, stage and blocker metadata. Let BB assign IDs to new steps. Mark at most one step `current`, use `stage: "planning"` while scoping it, and mark later steps `next`. Mark a step `done` only after its acceptance condition is verified. Use `skipped` for agreed scope cuts. Reopen a failed milestone if prior evidence is invalidated.
4. Keep the real dependency in `waiting_on`. Preserve unrelated waits and owner cards. Leave the affected step open while blocked. Never create or clear approvals for display purposes. If the current status is unavailable or conflicted, do not overwrite it. Check the result of the publish before relying on it.

For a measured run, use an existing checkpoint with a verified numerator and total for the same run. In the normal status update, write `update.at` in the exact form `Run processed 640/1000 cases`, substituting the actual integers. Include one to three short `update.working_on` lines (up to 90 characters each) and retain relevant `update.needs`. Replace the counter when the run ends, restarts or loses a reliable total. With no count, describe the current milestone in words. Never estimate from time, activity, accuracy or cost.

For a PR, keep reviews, required checks and QA as distinct milestones when in scope. A requested review is still open. Passing CI does not imply that QA passed. For an experiment, separate setup, execution and evaluation. Processing the final case closes execution only.
