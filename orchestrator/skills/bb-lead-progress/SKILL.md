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

## When starting a batch

Arrange reporting in the runner itself, including when you delegate the work to a project worker. Only instrument an authorized run. Keep the process in the originating BB thread environment. Never copy a different thread ID, post a progress message, or change the runner's permissions. A passive observer cannot measure a silent process.

For a finite Node batch use the bundled [runner helper](scripts/runner.mjs). For any other language invoke the following CLI with separate arguments, one stable public attempt name, and an absolute count of units actually processed. Use a fresh ID after a restart. Keep retrying the same attempt only when resuming the same work.

```sh
bb orchestrator progress start eval-7 500 cases
bb orchestrator progress update eval-7 125
bb orchestrator progress finish eval-7 500
```

Send a checkpoint when the count changes, coalescing frequent events to roughly one per second. A long unit can repeat the same count each minute. On failure or cancellation replace the final command with `fail eval-7 125` or `cancel eval-7 125` using the actual processed count. Finish only after success. If progress reporting is unavailable preserve the original workload and use the normal status card at the next opportunity.

For a measured run, use an existing checkpoint with a verified numerator and total for the same run. When the tool supports it, include `update.progress` with `{"done":640,"total":1000,"unit":"cases"}` in the normal status card. Substitute verified values. Use units when a more specific unit is unavailable. Otherwise write `Run processed 640/1000 cases` in `update.at`. Use one current run per card. Do not sum different runs, planned work, tests passing or scores. Omit the count on an ambiguous or superseded sample. Publish at natural checkpoints during authorized work, including after a resume or retry, without waking agents to sample a runner. Include one to three short `update.working_on` lines (up to 90 characters each) and retain relevant `update.needs`. Replace the counter when the run ends, restarts or loses a reliable total. With no count, describe the current milestone in words. Never estimate from time, activity, accuracy or cost.

For a PR, keep reviews, required checks and QA as distinct milestones when in scope. A requested review is still open. Passing CI does not imply that QA passed. For an experiment, separate setup, execution and evaluation. Processing the final case closes execution only.

## Show the next useful choice

For owner replies, use your exact BB project slug and the visual directives in the orchestrator skill. Show one live card for a decision, run, PR, result or plan. Separate the action you can take from what the owner must decide. Offer a recommendation with a trade-off. Keep DPR, review, CI, QA and merge as separate milestones when relevant. On completion, give the verified outcome and one useful follow-up, including any failed acceptance criterion. Do not equate processed counts with passing tests.

When scoping experiments, compare two to four concrete approaches if useful. Propose a control, the smallest discriminating change and an acceptance condition. If the owner revises the scope, recalculate the comparison, preserve unchanged choices and return a revised card. Editing or hiding a card grants no permission to run. Do not wake a worker or send another message for display.
