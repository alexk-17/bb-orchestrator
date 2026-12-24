# BB Live

BB Live is an optional macOS companion for an existing BB Orchestrator workspace. It opens in the Chief of Staff conversation. Check a project's progress, see what needs your input, and return to your draft without switching threads. Choose **Chat with lead** when you want to talk to the project lead.

BB Live 3.4 runs alongside BB. Installing or updating Orchestrator leaves your usual workspace unchanged. Keep using BB for attachments, approvals, provider changes and full history.

## Quick start

From a local checkout on macOS, run either command at the repository root.

| Goal | Command |
| --- | --- |
| [Explore offline](#try-it-offline) with Node.js and sample projects | `node examples/bb-live/demo/build.cjs && open examples/bb-live/build/simulation.html` |
| [Open your existing workspace](#run-locally) with macOS 26+, Swift, Python 3.10+ and an authenticated BB CLI | `bash examples/bb-live/build.sh && examples/bb-live/build/BB-Live.app/Contents/MacOS/BB-Live` |

The offline demo uses scripted replies. **In the live app, Enter or Send posts a real message and can start paid work.** Shift+Enter adds a line break.

For later launches, open `examples/bb-live/build/BB-Live.app` from Finder or pin it to the Dock. If you use `BB_SERVER_URL`, launch the executable from the same configured shell instead. Quit BB Live to go back to BB at any time. Save any drafts first. Messages already sent remain in BB.

![A workspace with 20 leads showing reported run counts, a current step, CI results, and leads waiting for input](docs/leadBars.png)

*The browser test generates the screenshots with synthetic data. The sample tickets and pull requests illustrate optional feeds. BB Live runs with BB alone.*

## Read a lead's progress

Every lead keeps a bar in the sidebar, even when its latest update has no count. Hover for details or select the bar to open the project summary.

| Example | What the bar means |
| --- | --- |
| Plan · 2/4 | Two milestones are done. Blue marks the current step, gray marks upcoming work, and skipped steps are excluded from the count. |
| Evaluation · 64% | The run reports 640 of 1,000 cases processed. An active child thread can supply the count. |
| Import · 0% | The lead explicitly reported zero completed items. A missing count never becomes zero. |
| Rollout · Step 3/4 | The blue segment marks the current step. Individual steps may take different amounts of time. |
| API · CI 8/12 | Eight checks have finished on one linked pull request. Five passed, one failed and two were skipped. The remaining four have no final result in the example. |
| No count | Green stripes mean active, amber stripes indicate a wait, and a gray track means idle. A dashed track signals unavailable data. |

### Follow a plan without asking for a progress report

BB Live reads Orchestrator's project plans once per board refresh, even if the chat hasn't changed. The sidebar shows the number of completed steps and the age of the report. Select the bar to see [all steps in the project summary](docs/plan.png), including skipped work. Reports older than two hours appear muted. A plan can describe milestones of very different sizes, so its count stays separate from the percentage of a measured run.

An active run with a measured count takes priority in the sidebar. The plan stays in the summary. The existing **In progress** card can also show a fresh plan and its current step. If the projects RPC is unavailable or the plan cannot be matched to the current lead, the sidebar falls back to thread output, checks and activity.

The optional [bb-lead-progress skill](skills/bb-lead-progress/SKILL.md) gives project leads a shared convention for publishing verified milestones via `orch_status`. To use it, add the skill directory under the BB user's `skills/` directory on the BB server and check `bb skill list`. BB Live itself only reads plans. It never installs skills, wakes leads or requests status messages. An idle project retains the last plan until its lead publishes another update.

To make this guidance visible across projects, an owner can add a **Practice** under **Orchestrator → Settings → Rules**. Choose only **practice**, leave **Project** empty for all projects, and record the source. For example, use the following wording.

> Project leads only. Use bb-lead-progress on start, resume, worker reports, checkpoints, blockers and completion. Publish verified changes via orch_status. Keep step IDs and waits. For measured runs use update.at “Run processed N/M cases”. No estimates, extra messages or wakeups.

A Practice gives leads guidance during their normal work. It grants no approval authority and cannot guarantee that a model invokes a skill. BB Live reads explicit dependencies such as external access, quota and QA from the plan even when the chat is quiet. A pending approval still needs an answer in BB.

### Read progress directly from a runner

A trusted local adapter can report a count on each refresh even when the lead is idle. A fresh runner checkpoint takes priority in the sidebar, chat and project summary. The plan remains visible underneath. Here the runner has processed **820 of 1,000 units** and the lead has finished **two of four milestones**.

![An independent run at 82% with two of four project milestones complete](docs/checkpoint.png)

The standard build needs no adapter. To supply one, package a local `extras.py` next to `main.py` in the bundle's Resources directory before signing. Its optional `get_checkpoints(rows)` function receives a snapshot keyed by BB thread ID. Return a dictionary keyed by the current lead thread ID. Each entry uses this shape.

| Field | Value |
| --- | --- |
| `done` | Integer number of completed units, including zero |
| `total` | Integer total for the same run, from 1 to 1,000,000,000 |
| `at` | Original checkpoint time in Unix milliseconds |
| `source` | Short, non-sensitive description of the runner and run |

Read only trusted sources, bind each run to the intended project, and use bounded I/O timeouts. Keep dry runs separate. Use cumulative counters across restarts and check the runner's completion marker before reporting a final count. Return an empty dictionary when a run no longer applies. A checkpoint at least two hours old, over one minute in the future or outside the valid count range is ignored. A held plan suppresses its checkpoint. A partial refresh retains the previous value for the same lead until the full snapshot arrives.

### Follow projects from the Chief of Staff conversation

Each Chief of Staff reply has a project tag. Select a tag to inspect the summary without changing the recipient or draft. A reply can link to multiple leads. BB Live matches names, project addresses and unique references to PRs and tickets in the current board. Unmatched references stay as plain text. **General** means there is no clear project match. These are local, text-based associations.

The chat highlights measured runs and pending decisions. Hide one card or collapse the update strip to read uninterrupted. For side-by-side experiments, post a Markdown table with an **Experiment** column, an equal numeric **Cases** count on each row, and optional **Budget** and **Recall** columns. BB Live adds a shortcut to draft a smaller experiment and draws bars beside measured scores. The shortcut preserves any existing draft. Review the text, then press **Enter** or click **Send**.

## Try it offline

From this directory, run `node demo/build.cjs` and open `build/simulation.html` in a browser. The file embeds the same chat UI with 20 fictional projects. It needs no BB session or API key. Replies are scripted and the simulation has no native bridge, Python worker or network access. Reload to discard local changes.

- Select **Next event** to advance the Evaluation runner from 64% to 82% while its lead stays idle. Select it again to compare three sets of results.
- Open **Evaluation**, choose **Chat with lead** and click **Try 200 cases each**. Check the draft, then click **Send** to see the revised sample and budget.
- Tell the Chief of Staff “Use the mobile QA slot” to clear the pending decision. **Reset** restores the starting state.

To include this optional demo in a macOS build, use `BB_LIVE_DEMO=1 ./build.sh`. Choose **BB Live → Open Simulation** or launch the executable with `--demo`. The demo opens in a separate instance with ephemeral storage. Launching the app normally always opens your real workspace.

## Run locally

Use macOS 26 or later, a Swift toolchain with the macOS 26 SDK, Python 3.10 or later, and the BB CLI at `~/.bb/bin/bb`. Your BB session must already have access to Orchestrator. Check that `~/.bb/bin/bb orchestrator status` lists a Chief of Staff and your leads.

From this directory, build the ad hoc signed app and launch the executable.

```sh
bash build.sh
./build/BB-Live.app/Contents/MacOS/BB-Live
```

If the workspace is unavailable, check that BB is running and that the status command works in the same shell. Launch the executable there and use **Refresh** to retry. The app does not register a plugin, listen on a port or install a background service. Quit with ⌘Q.

## Try it

- Select a project name, status or update card to inspect its summary. Review the latest result, next step, pending inputs, child threads and any referenced work. Expand earlier updates for context. **Back to chat** or Escape returns to your previous draft. **Chat with lead** explicitly opens the project's existing BB conversation.
- Up to two [update cards](docs/inline.png) appear below the conversation. The Chief of Staff sees cross-project signals. A lead's conversation shows that project and its threads. **All updates** reveals additional items. Use × to hide an individual signal in this session. **Restore** brings hidden items back. **Hide all** keeps updates collapsed across launches until you click **Show updates**.
- **Needs your input** comes from pending interactions or the Orchestrator decision count. Waiting on a dependency is labeled separately. Use BB for protected forms and approvals.
- Toggle [**Activity**](docs/activity.png) to check other projects alongside the current thread. The desktop layout remembers the panel state. Click **Usage** for thread context and any limits reported by the provider.
- Compare experiments in chat using a Markdown table with outer pipes. Code blocks and table contents are inert.
- Click the model name to search the current host's catalog. Only the existing thread's provider can run a message. The other tabs are previews. Reasoning and Fast mode appear when supported.

![Project summary with reported progress and linked work](docs/project.png)

![Model picker showing provider tabs, search, reasoning and Fast mode](docs/picker.png)

**Pressing Enter in the message field or clicking Send posts to the real BB thread and can start paid work.** Use **Shift+Enter** to insert a line break. Changing a selection or switching threads does not submit anything. The client keeps separate drafts and choices in memory for each thread. Each submission includes the selected model and applicable execution options. BB controls how options are retained and how a busy thread processes queued work.

Before submitting, the worker checks the recipient against Orchestrator, validates the current thread and matches the selection to the host catalog. The text goes to `bb thread tell` on stdin with queue mode. An ambiguous response locks the draft until you check the thread. There is no automatic retry. An accepted request stays pinned while the app waits for a matching message and a subsequent reply. This is a text-based heuristic within the current session.

## Data and limitations

- The Swift host loads bundled HTML in WebKit. The Python worker uses the CLI and communicates over pipes. It refreshes the project list roughly every 30 seconds and the visible conversation every 10 seconds, with background reads for pending replies. A failed read can leave cached information on screen.
- This is a text conversation view. It reads recent User and Assistant entries from BB's minimal log. Use BB for attachments, full event history, approvals and provider changes. Message filtering is best effort. Treat the window as private.
- Run percentages come from a trusted runner checkpoint, explicit counts or percentages in the latest output, or a fresh, matching `Run processed N/M cases` checkpoint on the status card. They can be stale. Open the project summary to check the source excerpt. CI bars require one matching pull request with check counts from the optional feed. Steps and CI results stay separate from run percentages.
- Local rules extract progress and next steps from English updates. When Apple Foundation Models is available, it can shorten extracted fields on device. Inspect the excerpt before acting on a summary. Messages stay in their original language.
- The example runs with BB alone. Optional ticket, pull request and historical report panels appear only with a separately packaged, trusted local feed adapter. No personal configuration, credentials or external account adapters are bundled.

## Verify

The checks below use synthetic data. The browser test uses the repository's Playwright Core dependency or an absolute path to an installed package via `PLAYWRIGHT_CORE`. Supply a compatible Chromium executable via `CHROME_PATH` if needed. Set `BB_TEST_SHOTS` to an output directory for screenshots.

```sh
python3 -B -m unittest discover -s tests
node tests/chat.cjs
node demo/build.cjs
node tests/demo.cjs
```

With Node 24 and the Orchestrator dependencies installed, run `node tests/lead-status.mjs` to check the [skill's checkpoint format](skills/bb-lead-progress/SKILL.md) against the real Orchestrator engine and the Python reader. This uses an in-memory database, preserves step IDs across changes and checks that a retained status card cannot revive an expired count.

For a read-only smoke test on an authenticated workspace, build the app and run the command below. It uses an ephemeral web view, checks every lead bar, compares each plan segment with the published steps, and verifies history, project navigation, models, context and usage. Both the host and the worker disable delivery during verification.

```sh
./build/BB-Live.app/Contents/MacOS/BB-Live --verify
```
