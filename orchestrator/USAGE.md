# How it works

Set up the Orchestrator, start a project, and decide how agents bring you questions and finished work.

## Start here

1. **Check bb and find the release.** Check Git, `bb --version`, a signed-in provider on the execution host, Git worktree environments, Secrets, and bb terminals. Find the latest stable `orchestrator-v` tag in the [public repository](https://github.com/alexk-17/bb-orchestrator/tags) and check the tag's bb and SDK requirements.
2. **Install and configure.** On the server, check out that exact tag in a persistent directory. Run `npm ci --cache <absolute checkout path>/.npm-cache` in its `orchestrator/` folder, then `bb plugin install <absolute checkout path>/orchestrator --yes` and `bb plugin enable orchestrator`. Replace the path placeholder and quote paths with spaces. Confirm the version and running status with `bb plugin list`. See the [README](https://github.com/alexk-17/bb-orchestrator#install) for other install commands. Configure role providers in **Settings → Installed plugins → Orchestrator** if the release defaults need changing, and tune rules, wake urgency, and reusable agent profiles in the Orchestrator's **Settings** tab.
3. **Start the standing agents and make the first project.** In **Projects → Standing agents**, start the Chief of Staff (CoS) and the Steward. On a new installation, **Start here** on **Projects** also lets you start both. The CoS triages questions and the Steward watches the host. In **Chat**, give the CoS your project brief. Then select **Start lead** in Projects, or ask the CoS to start it. Each project has one lead. Threads start from an approved plan card (`orch_spawn_thread`), which can start up to 10 workers, each in its own Git worktree, and the owner's standing practices tell leads when to start work. Workers report to their lead.

## Starter prompts

Copy a prompt from **How it works** in bb, replace the placeholders, and send it to the Chief of Staff in **Chat**. Use a unique slug with lowercase letters, digits, and hyphens. Give the absolute path of an existing Git checkout on the bb server. If you need a repo for research, use a small local example repository.

In Chat, tell the CoS to use `orch_new_project` with the slug, title, goal, repo, and mode. Choose **active** for the ordinary workflow or **scoping** to agree on scope with the lead first. After the CoS confirms the project appears in **Projects**, select **Start lead** when you're ready.

## Verify setup

- Check that Orchestrator is running, the CoS and Steward appear in **Standing agents**, and the first project appears in **Projects**.
- In Chat, ask the CoS to send the Steward an actionable test message with a unique marker and `needs_reply: true`. Ask the Steward to reply with the marker and the original message ID as `ref`, and the CoS to acknowledge the reply by its message ID with outcome `done`.
- Check both threads for delivery. Verify the reply and its acknowledgement in the CoS's thread. In batched mode, also verify that both agents acknowledged their inbox cursors after handling the mail. Report the message IDs and omit the cursor values.

## Where to work

**Projects** is where the page opens. On a new installation it shows **Start here** to walk you through setup. The sidebar has eight entries in three fixed groups, each with its own icon:

1. **The work:**
   - **Projects** shows active project cards alongside the **Needs a word** rail and **Also in motion**. Its number matches the Orchestrator icon and counts asks waiting on you. A dot means an unread lead note when no ask is waiting.
   - **Delivered** lists proofs to review, then past deliveries and their files. Search or filter by project. Scoping proofs stay on their project's card in Projects while in review.
   - **Chat** opens your conversation with the Chief of Staff, including tracked CoS replies.
2. **Watch:**
   - **Alerts** shows host alarms from the Steward and escalated dead letters. **Mark all read** marks alerts read.
   - **Reviews** lists open PRs and the review request to copy. **Multiplayer** (team boards) and **CodeRabbit** appear underneath once in use.
   - **Activity** shows dead letters, PR waits, timed jobs, the activity log, agents, and recent decisions.
3. **Set up (at the bottom):**
   - **Settings** combines **Rules**, **Wake rules**, **Profiles**, and read-only **Add-ons** status into one tabbed view. Old links (`/rules`, `/wake-rules`, `/profiles`) land on their matching section.
   - **How it works** opens this guide.

Optional **Add-ons** (**Cloud** and **Game Boy**) stay out of the sidebar until turned on in bb's plugin settings. On desktop, **Open beside** opens a second pane (or drag a navigation item onto a pane), and the collapsed icon rail shows every entry directly. On a phone, the bottom bar holds **Projects**, **Delivered**, **Chat**, and **More**, and **More** opens the same groups starting with **Alerts**.

### What moved

- **Feed** is gone. Use **Projects** for asks and lead messages, **Delivered** for proofs, **Chat** for the CoS and tracked CoS replies, and **Alerts** for Steward and host alarms.
- **Needs you** lives in **Projects** inside the **Needs a word** rail, with **All**, **Merge**, and **Review** filters grouped by project. Old card links and **Shift+N** take you to Projects.
- **Rules**, **Wake rules**, and **Profiles** now live together as sections in **Settings**, alongside **Add-ons**.
- **Set up Multiplayer** and **Set up CodeRabbit** moved out of the sidebar into **Settings → Add-ons** and the add-on sections below.

### Hidden until used

- **Team boards** (Multiplayer) show in Reviews once a board exists.
- **The CodeRabbit queue** shows in Reviews once it is set up: the schedule on, a PR queued, a run, or `reviewQueueDryRun` off. Dry-run is on by default, so nothing is posted until you decide.
- **Cloud** and **Game Boy** are off by default until you turn on **Cloud** (`showCloud`) or **Game Boy** (`showGameBoy`) in bb's plugin settings (**Settings → Add-ons → All plugin settings**).
- Check every optional add-on's status in **Settings → Add-ons**; each still opens from its link.

## Projects view

1. **Project cards.** Open **Projects** to see active projects with each lead's status, step progress, live workstream stages (such as `planning`), priority or needs-you callouts, and **Talk to lead**. Select a project card to expand its details and Pathways view, or use **Reorder** to change the card order.
2. **Needs a word.** On desktop, the **Needs a word** right rail lists asks waiting on you, grouped by project with **All**, **Merge**, and **Review** filters and one-click recommended answers. Drag the edge of the right rail wider, or use **Widen** / **Restore** to toggle its width. On a phone, **Needs a word** sits above the project cards; on an unfolded foldable in two-pane view, selecting an ask opens its options beside the list.
3. **Talk to a lead.** Select **Talk to lead** on a card, or use **Tell a lead what to do…** (**⌘K**) to send a direct message or wake any lead.
4. **Also in motion & Off the clock.** Below **Needs a word**, **Also in motion** lists PR waits and active timers, followed by **Today** updates. **Off the clock** at the bottom of the project list shows held and archived counts alongside standing agents (`Chief of Staff`, `Steward`).

To choose a repo for a worktree, a lead can use the local repo paths listed under `## Repos` in `PROJECT.md`.

![Projects view with the regrouped left navigation, active project cards, and the Needs a word right rail with its Widen toggle and Also in motion list](docs/projects-now.png)

## Scoping mode

- **When to use it.** Choose scoping when the owner and lead need to agree on the goal, constraints, or first plan before implementation.
- **Review scope.** A scoping project appears as a normal card in **Projects** with a **Scoping** badge. Its scoping cards and deliverables sit on that card; select any item to open and answer or review it in the right sidebar. The CoS gets read-only copies. When the plan is ready, the lead files **Scoping done?** with a summary and the updated project plan. **Yes, scoping is done** makes the project active. **Not yet** keeps it in scoping and sends your note to the lead.
- **Switch modes.** Use the project's **⋯ → Start scoping** or **End scoping**, or ask the CoS to switch the project's mode in Chat. When the project becomes active, pending project-level scoping items return to the ordinary workflow.
- **Scope one task.** Ask the lead to open a scoping task with `orch_scope_task`, or use **⋯ → Scope this thread…** on a worker's row. Its cards and deliverables appear on the project's card in **Projects** tagged with the task name and open in the right sidebar. Yes on its **Scoping done?** card closes that task's scoping while the project keeps its current mode.

## How agents work and wake

- **Starting worker threads.** Threads start from an approved plan card, with one `orch_spawn_thread` call per thread. One approved plan card can start up to 10 threads, each in its own Git worktree of the project's repo (or another local repo listed under `## Repos` in `PROJECT.md`). The owner's standing practices tell leads when to start approved work.
- **Quiet wakes and batched digests.** `batchInbox` is on by default (`true`). Incoming mail accumulates in a durable inbox and wakes the recipient once after a short debounce (`inboxDebounceMs`, default 2,000 ms, checked on the 5-second clock). Mail sent without a severity is **low urgency** by default; setting `severity: "ACTION"`, `needs_reply: true`, or a `due_at` deadline makes it urgent (**high** urgency). Wakes and mid-turn nudges are delivered `agent-only`, so they stay hidden from the owner's chat transcript. When an owner direct message rides inside a wake, the owner's own message stays visible while the wake envelope and cursor stay `agent-only`. A wake queued behind an active turn shows a short queued label instead of a stale digest, and agents keep replies to wakes silent or to one short line so the transcript stays clear for the owner's conversation.
- **Digest cursors and outcomes.** Each wake carries the first digest page (up to a 16 KB serialized budget; `orch_inbox` pages at 32 KB). After handling its items, the agent calls `orch_ack(through=<cursor>)` to mark them read. Cursor acknowledgement closes only passive items that need no outcome (copies and notices); messages asking for an outcome and decisions still require `orch_ack(id, outcome)` or a reply with `ref=<id>`. Replies alone never acknowledge unread mail in batch mode.
- **Wake rules (`Settings → Wake rules`).** Message kinds split into **High** urgency (wakes right away, subject to debounce and lead wake gap) and **Low** urgency (rides the next high wake or delivers once the low-urgency batch window ends — default `60` minutes, configurable from `1` to `240` minutes).
  - **Always high (fixed):** decisions, answers, and relays; the owner's direct messages and owner action notices; deliverables (approvals, change requests, and next steps); any message with `needs_reply=true` or a `due_at` deadline; host alarms, failures, and stuck-inbox alerts; and worker thread reports and questions.
  - **Configurable:** explicit `ACTION` mail (default High), default mail with no severity (default Low), `INFO` mail (default Low), ack notices (default Low), read-only copies (default Low; lead-to-lead copies wait for the CoS's next wake), finished-a-turn notices (default Low), and status echoes / passive notices (default Low).
  - The CoS can inspect wake rules and propose changes with `orch_wake_rules`. Open proposals appear in **Settings → Wake rules** to **Apply** or **Dismiss**, every change is recorded in **History**, and **Reset defaults** restores all tiers and the 60-minute window.
- **Recovery view (`orch_inbox`).** Every role's instructions carry a live recovery view (not a digest read — it has no cursor and never marks mail read) summarizing open items, pending decisions, active PR waits, owner direct messages in force, and standing rules and practices. After compaction or a restart, an agent calls `orch_inbox` (or an operator runs `bb orchestrator inbox`) to pull its full recovery state and unread mail. High-urgency items show full text, low-urgency items show one summary line each (open full text with `orch_inbox(id=...)` or `part=1..N` for large items), and CoS read-only copies batch into one line per conversation. The plugin never clears an agent's context (`cosCompactTokens` defaults to `0`, leaving auto-compaction to Claude Code); `orch_handoff` is the only deliberate fresh-session swap, reading the worktree's `handoff-*.md`.
- **Agent profiles (`Settings → Profiles`).** Define named provider, model, effort, permission-mode, read-only, and cache-policy profiles and map job types (such as `review`) to profiles. Profiles are checked against the provider catalog on save and again at spawn; unsupported permission modes or read-only flags are refused before starting a thread, and cache policies are passed only when advertised by the provider.

Change these batching and timing defaults under **Settings → Installed plugins → Orchestrator**, or with `bb plugin config orchestrator set <key> <value>`:

- **`batchInbox`** (true) groups unread mail into a debounced wake per recipient. False delivers messages individually. Before switching off batching, have agents handle unread mail and acknowledge their cursors.
- **`inboxDebounceMs`** (2,000 ms) groups mail arriving in a burst.
- **`inboxGapMs`** (120,000 ms) spaces wakes for the same lead. Owner items, overdue items, owner Resend, and CoS `retry_wake` skip the gap. Zero disables the gap.
- **`inboxSteerAfterMs`** (180,000 ms) steers one short `agent-only` nudge during a long turn for actionable mail from the lead, CoS, or owner. Zero disables nudges.
- **`resendMinutes`** (10 minutes) sets the retry interval for an unacknowledged wake in batched mode or unacknowledged mail in per-message mode.

## Set up CodeRabbit

The CodeRabbit review queue is an optional Orchestrator integration that posts `@coderabbitai review` on one pull request at a time, at most once an hour. All queue changes (adding PRs, pinning, reordering, schedule, auto-picking, and running now) are owner-only actions on the CodeRabbit page; agents have read-only access.

1. Install the [CodeRabbit GitHub app](https://github.com/apps/coderabbitai) on your repository and make sure `gh` is signed in on the selected host.
2. Open the CodeRabbit setup page below to add PRs, choose a host, and test a dry run.
3. Keep `reviewQueueDryRun` on (the default) while testing or while another CodeRabbit scheduler is running — the queue checks PRs and shows what it would post without commenting on GitHub.
4. Once you are ready to allow live review requests, run:

   ```sh
   bb plugin config orchestrator set reviewQueueDryRun false
   ```

Once the schedule is on, a PR is queued, a run completes, or `reviewQueueDryRun` is turned off, **CodeRabbit queue** appears automatically in **Reviews** and shows **On** in **Settings → Add-ons**.

## Turn on PR feedback

PR feedback is off by default. On, the Orchestrator tells the thread doing the work on a pull request what GitHub says
about it, in one digest per recipient per pass: a standing change request from a person or the code-review bot (the
whole review text and every inline comment), a required check that went red (names and pages), merge conflicts with the
base branch, and a pull request left stuck with nothing working on it. When no thread has claimed the pull request, the
digest waits about an hour and then goes to the project's lead. It covers only the pull requests the Orchestrator
already tracks — an open PR wait, a work-board link or a task's PR link — and it reads with the machine's own `gh` login,
read-only, in a background service of its own. Approvals and readiness stay with the existing PR notices.

```sh
bb plugin config orchestrator set prFeedback true
```

Digests arrive as untrusted external mail, so a held project holds them and a busy turn queues them; a long one is read
in parts with `orch_inbox(id, part=N)`. Turning it on does not replay old reviews, but it does report the blockers that
are already standing. Turning it off clears the kept facts and withdraws unread digests. See [docs/pr-feedback.md](docs/pr-feedback.md) for the rules
and the bounds.

## Set up Multiplayer

Team boards (Multiplayer) collect shared deliverables and review updates for a team from Slack channels, without adding sidebar clutter until you create a board.

1. Make sure Slack integration is configured on the host for the channel you want to follow.
2. Open the Multiplayer setup page below to create or connect a team board.
3. Once at least one board exists, **Multiplayer** appears automatically under **Reviews** and shows **On** in **Settings → Add-ons**.

## The review request inbox

An optional, default-off watcher for the pull requests **you** are directly asked to review. Every 15 minutes, on weekdays inside the configured hours and time zone, it searches the repositories you list for open pull requests whose review is requested from you **by name** (a team request does not count). It posts nothing to GitHub and starts no thread: it reads, keeps an entry for each unseen request at its current head, and after a grace period hands each one, once, to an existing agent as one line of mail.

- **Seen** means either GitHub shows a review of yours on the pull request's current head, or a lead's Multiplayer review record carries that exact head (`orch_review_record` with `prs[].head`). A review or record for an older head does not count: a new head is a new request. A request seen another way is never handed on. Your review, a removed request or a closed pull request clears the entry, each confirmed by GitHub's own answer; a failed or partial search never clears anything.
- The handoff goes only to the route you set (`cos`, `steward`, `lead:<project>` or `thread:<project>:<n>`) and only to an agent that already exists and is live. There is no default: with the route empty, every request waits in the inbox until you name one. When no live agent holds the address the request waits and is handed on at the next pass.
- The status (`prInboxStatus`) counts the requests nobody has picked up (`unseen`), the ones awaiting a review after a handoff or another route's record (`awaitingReview`), and the unseen ones aged four hours or more, counted from when the inbox first saw each request at its head. The log and the status never carry a pull request's title or author; GitHub's text appears only in the handoff line, fenced as untrusted data.
- The inbox reads GitHub as the account in `prInboxOwner`. A machine signed in as someone else reads nothing. It never reviews, comments, labels, merges or runs your code.

See [docs/pr-inbox.md](docs/pr-inbox.md) for the lifecycle, the handoff line, the status shape and the limits.

## Set up Cloud

Cloud is an optional add-on (off by default) for switching AWS and gcloud profiles and checking access groups on a machine.

1. Open bb's Orchestrator plugin settings below (or run `bb plugin config orchestrator set showCloud true`) to turn **Cloud** on.
2. Point `cloudConfigPath` at your cloud switch config JSON on the machine (see `cloud/config.example.json`).
3. Once turned on, **Cloud** appears under **Add-ons** in the sidebar and shows **On** in **Settings → Add-ons**.

## Set up Game Boy

Game Boy is an optional add-on (off by default) that runs your own ROM inside a pane.

1. Open bb's Orchestrator plugin settings below (or run `bb plugin config orchestrator set showGameBoy true`) to turn **Game Boy** on.
2. Once turned on, **Game Boy** appears under **Add-ons** in the sidebar and shows **On** in **Settings → Add-ons**.

## Tuning deliverables

- **Ask for what you need.** Message the lead from Projects. Try "Put the screenshots first, use one line per finding, and attach the checks as proof." For more detail, name the evidence or part of the work you want expanded.
- **Approve.** Open the deliverable in **Delivered**, inspect the proof, and select **Done, nothing more**.
- **Request changes.** Say what should change and send it back. The lead submits a revision to the same deliverable with updated proof for review.
- **Approve with a next step.** In the opened deliverable, fill in **Next move? (optional)** and choose **Send to lead**. This approves the current work and asks the lead to do the next step and report back.

## Tuning Needs you cards

- **CoS triage.** Workers ask their lead, and the lead forwards questions that need a decision from the CoS or owner. The CoS can settle a card by citing a matching standing rule, combine duplicate questions, or ask the owner. Merge cards always require the owner's decision.
- **Standing rules and rule offers.** Open **Settings → Rules** to see standing answers. If the owner repeatedly answers alike, the CoS can offer a rule through **Make this a rule?**. Approve a rule to reuse its answer on matching cards. For a new standing instruction, tell the CoS when it should apply. A standing practice guides agents' work. A standing rule can settle decisions. If a proposal lists rules it replaces, approving it retires those rules together.
- **Plan timeouts.** Set `timeoutPlanRule` to the ID of an active global plan rule with a broad grant such as "All thread-start plans: use the go option." The whole card and each subsequent thread brief must use simple local-work wording such as "Start checks" and "Inspect the local logs." Other wording, commands, and external references require human triage. An empty setting sends timed-out plans to the owner.
- **PR auto-withdrawal.** On by default, independently of `timeoutPlanRule`. A fresh PR read can withdraw a pending card whose title and question identify that PR and whose options apply only while it is open. The asker receives a notice.
- **Clearer cards.** Ask for one plain-language question, two to four options with the recommendation first, and one short detail per option explaining what happens next. Put background and evidence in **More**. Ask for structured blocks such as steps, checks, or links when those help you decide.
- **Owner actions.** In **Projects**, open the action and choose **I'll do it** to accept an action. Read the steps, open its link, or review the staged terminal command and press Enter to run it. Mark it **Done** after completing it. When an action needs a value, fill it in through bb's **Secrets** form. The agent opens the form with `bb secret request` and puts only the request name on the card.
- **`escalateMinutes`** (5 minutes, under **Settings → Installed plugins → Orchestrator**) sends a card to the owner if the CoS has yet to triage it.

## Recommended companion plugins

Run the commands on the bb you're setting up. Check what's already enabled with `bb plugin list`.

- **Git worktree environments** (built in) give workers separate checkouts for parallel changes. Enable with `bb plugin enable environment-git-worktree`.
- **Secrets** (built in) lets the owner fill in a credential or sign-in code through a secure form. Enable with `bb plugin enable secrets`.
- **Git** (built in) shows a worker's branch, changed files, and diff. Enable with `bb plugin enable bb--git`.
- **GitHub PR status** (built in) shows each check and review state in bb. Enable with `bb plugin enable bb--github-pr-status`.
- **Account Pooler** (built in) routes supported providers across signed-in accounts when capacity is limited. Enable with `bb plugin enable account-pool`.
- **Terminals** adds a sidebar page for shells on connected hosts, handy for setup and verification. bb's built-in terminals also support My actions. Install the optional sidebar plugin with:

  ```sh
  bb plugin install 'git:github.com/gpambrozio/bb-plugins@>=0.1.0' --plugin terminals --tag-prefix terminals/
  ```

- **Usage Meter** shows Claude subscription limits and where usage goes so you can plan long runs. Install with:

  ```sh
  bb plugin install 'git:https://github.com/alexk-17/bb-orchestrator.git@^0.5.0' --subdirectory usage-meter --tag-prefix usage-meter-
  ```

- **CodeRabbit** is an optional Orchestrator integration for requesting reviews from the queue; see **Set up CodeRabbit** above.

## Dead letters

- The CoS can list dead letters with `orch_dead_letters` and resend, re-route, escalate or close by `id`.
- For bulk close, pass `action: "close"`, an `outcome`, and `reason`, `recipient`, or both. Use `holder_retired`
  to match the stored retirement reason. Match one address with `thread:example:1` or a prefix with `thread:example:`.
- Use `dry_run: true` to preview the count, sample IDs and skipped owner direct messages. Bulk close applies one outcome
  and optional note and sends one notice per sender. The CoS may resend or escalate owner direct messages by ID.
- An orchestrator retirement closes the worker's waiting mail as superseded. The hourly summary wakes the sender if any
  closed letter was actionable or needed a reply. Mail to workers with a cleared role, or that bb reports missing or
  archived, stays recoverable through the CoS.

## Requesting an owner action

Leads, the CoS and the Steward file owner actions with `orch_owner_action` using a stable key and title. Worker threads ask their lead with `orch_ask` to file them. New requests through `orch_owner_action` or `orch_status.owner_actions` require `human_only` (`signin_mfa`, `owner_terminal`, `settings_install`, `secrets_paste`, or `owner_permission` for an owner-only bb picker or grant). Send approvals, reviews and decisions to the CoS with `orch_send`.

- `action: {kind: "command", command}` stages the exact one-line command.
- `action: {kind: "interactive", command, steps}` adds one to three short steps beside the command.
- `action: {kind: "link", url}` opens a link. A top-level `url` also works.
- `action: {kind: "bb", target, step}` opens a bb thread (`{kind: "thread", threadId}`), bb project (`{kind: "project", projectId}`) or Orchestrator page (`{kind: "page", subPath}`).
- `action: {kind: "paste", name}` gives the name of a Secrets request. When the owner must paste back any value, including a sign-in code or token, open bb's Secrets form with `bb secret request`. Keep the value out of the orchestrator.

Command and interactive actions take optional `host` (the bb host ID, defaulting to the asker's machine) and an absolute `cwd` (defaulting to the host's home directory). Any structured action can include a display-only `undo` line. For other work, send `manual` with a one-line reason.

## Keyboard shortcuts

Press **?** on the page for the full list.

| Keys | What it does |
|---|---|
| J / K | Next / previous ask in Projects or proof in Delivered |
| 1 – 4, then Enter | Pick an answer on the selected card, then send it, in Projects. After a number key, Enter sends only that pick, never the button that has focus, until you move focus |
| O | Open the selected asker’s thread in Projects |
| A, A | Approve the selected deliverable: press twice within 2 seconds |
| Shift+N / P / D / H | Projects / Projects / Delivered / Chat |
| [ / ] | Previous / next pane |
| \ / - | Split the pane right / down, then pick its view |
| Esc | Leave a text box (your text stays), or close the list |

## Settings that matter

In-app configuration (**Rules**, **Wake rules**, and **Profiles**) lives in the **Settings** tab. Plugin-level settings below live in bb's **Settings → Installed plugins → Orchestrator** (or `bb plugin config orchestrator set <key> <value>`).

| Setting | Default | What it does |
|---|---|---|
| `ownerName` | empty | Your name, as agents say it. Empty: "the owner". |
| `pushNeedsYou` | on | A desktop or web push when a card needs your answer. Opens the asking agent's thread. |
| `threadPermissionMode` | empty | The starting mode of threads the orchestrator spawns, for the listed providers. Later turns inherit it until it is changed on the thread. Messages already queued keep the mode they were queued at. Choose Accept Edits (`accept-edits`), Approve for me (`auto`), or Full Access (`full`). |
| `threadPermissionProviders` | empty | Comma-separated provider IDs that use the starting permission mode. Empty applies it to all providers. |
| `hiddenTabs` | empty | Tabs to hide, by id or label, comma-separated. The main pages and How it works stay available. |
| `showGameBoy`, `showCloud` | off | Turn on Game Boy or Cloud (Tools). |
| `linearApiKey`, `linearWorkspace` | empty | Optional Linear maps in Pathways, and Linear ids that link. |
| `githubLogin`, `reviewChannel` | empty | Open PRs and its review ask. |
| `reviewQueueDryRun` | on | CodeRabbit's queue shows what it would post, and posts nothing. |
| `prInboxEnabled` | off | The review request inbox watches the repositories you list for pull requests that ask you by name for a review. Off: nothing is read or handed on; turning it off cancels a pass in progress, withdraws unread handoffs and forgets the kept requests. |
| `prInboxRepos`, `prInboxOwner` | empty | The repositories the inbox watches (`owner/name`, comma-separated) and the GitHub login whose review requests are watched. Both must be set. |
| `prInboxGraceMinutes`, `prInboxRoute` | `30`, empty | How long a request waits before it is handed to an existing agent, and that agent (`cos`, `steward`, `lead:<project>`, `thread:<project>:<n>`). Empty: no recipient is chosen for you, so requests wait in the inbox; name `cos` explicitly for the CoS. |
| `pokemon` | off | A Pokémon per agent that evolves as it levels. |
| `cosContextWindow`, `stewardContextWindow`, `leadContextWindow`, `threadContextWindow` | 0 | Session management: the context window, in tokens, each role's Claude Code session plans around. 0: Claude Code's own. Read when a session starts. |
