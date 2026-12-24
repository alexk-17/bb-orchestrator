# Runner progress

A runner can update the project meter while its lead is asleep. Each checkpoint goes to the Orchestrator CLI, which stores an absolute count in SQLite and publishes a project change. The runner never sends chat messages, changes the lead's plan or grants approval.

## Use the CLI from a project thread

Start the authorized process in a BB lead or worker thread. Keep its normal BB environment so the CLI can identify the thread and the server. The command takes no destination. An owner shell, the Chief of Staff, unknown threads and held or archived projects cannot publish.

Use a new attempt ID for each new run. For example, a job with 500 cases can report these checkpoints over its lifetime.

```sh
bb orchestrator progress start eval-7 500 cases
bb orchestrator progress update eval-7 125
bb orchestrator progress update eval-7 450
bb orchestrator progress finish eval-7 500
```

On an unsuccessful exit, replace the final command with one of these, using the last verified count.

```sh
bb orchestrator progress fail eval-7 450
bb orchestrator progress cancel eval-7 450
```

- IDs use up to 48 ASCII letters, digits, dots, dashes and underscores, starting with a letter or digit. Use public labels without customer data, paths or credentials.
- Supported units are `cases`, `calls`, `files`, `jobs`, `batches`, `items`, `samples`, `requests`, `prompts`, `examples`, `rows`, `tasks` and `units`. Report processed units, never scores or pass rates.
- For a resume, keep the same ID, writer thread and total. Send cumulative counts including earlier work. Duplicate reports are safe. Regressions, excess counts, changed totals, attempts from a different writer and updates after closure are rejected.
- Coalesce rapid updates to roughly one per second. Long-running units can repeat a verified count once a minute. A lost terminal event cannot mark a run successful. The last report expires from the live meter after two hours of silence. Rows older than seven days are cleaned up at the next start.
- Up to 16 active attempts per lead can report concurrently. BB shows a running attempt first and exposes the other active attempts plus the latest three terminal reports separately. A newer lead status supersedes terminal reports.
- Each report is display-only. The CLI uses the inherited thread ID for routing. It cannot establish caller identity. Never use a runner report to authorize work, mark QA passed or accept a deliverable.

## Reuse the Node adapter

The [adapter](../skills/bb-lead-progress/scripts/runner.mjs) can count resolved items in a finite sequential batch.

```js
import { runBatch } from "./skills/bb-lead-progress/scripts/runner.mjs";

await runBatch({ id: "eval-7", unit: "cases" }, cases, evaluate);
```

If a runner already owns its scheduling, use the callback variant with its verified checkpoint count.

```js
import { withRunnerProgress } from "./skills/bb-lead-progress/scripts/runner.mjs";

await withRunnerProgress({ id: "eval-8", total: cases.length, unit: "cases" }, async checkpoint => {
  for await (const batch of completedBatches) await checkpoint(batch.cumulativeDone);
});
```

The adapter reports completion only when work resolves and all units are accounted for. It preserves workload errors, treats an AbortError as cancellation and warns once if reporting fails. It cannot infer the count of an uninstrumented background process. A process running outside BB needs a reporting process in its originating BB context.

## Reading the meter

A full counter with a running phase means finalization is pending. Failed and cancelled attempts keep the last processed count and a distinct label. The project plan remains independent. Without a runner, the UI can use a recent structured lead checkpoint, a clear lead count or the last reported milestones. No estimate is derived from elapsed time, spend, thread activity or test pass rates.
