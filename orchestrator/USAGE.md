# How it works

Set up the Orchestrator, start a project, and decide how agents bring you questions and finished work.

## Start here

1. **Check bb and find the release.** Check Git, `bb --version`, a signed-in provider on the execution host, Git worktree environments, Secrets, and bb terminals. Find the latest stable `orchestrator-v` tag in the [public repository](https://github.com/alexk-17/bb-orchestrator/tags) and check the tag's bb and SDK requirements.
2. **Install and configure.** On the server, check out that exact tag in a persistent directory. Run `npm ci --cache <absolute checkout path>/.npm-cache` in its `orchestrator/` folder, then `bb plugin install <absolute checkout path>/orchestrator --yes` and `bb plugin enable orchestrator`. Replace the path placeholder and quote paths with spaces. Confirm the version and running status with `bb plugin list`. See the [README](https://github.com/alexk-17/bb-orchestrator#install) for other install commands. Configure role providers in **Settings → Installed plugins → Orchestrator** if the release defaults need changing.
3. **Start the standing agents and make the first project.** In **Projects → Standing agents**, start the Chief of Staff (CoS) and the Steward. You can also start both from Home's **Start here**. The CoS triages questions and the Steward watches the host. In **Chat**, give the CoS your project brief. Then select **Start lead** in Projects, or ask the CoS to start it. Each project has one lead. The lead plans and starts workers from approved plans. Workers report to their lead.

## Starter prompts

Copy a prompt from **How it works** in bb, replace the placeholders, and send it to the Chief of Staff in **Chat**. Use a unique slug with lowercase letters, digits, and hyphens. Give the absolute path of an existing Git checkout on the bb server. If you need a repo for research, use a small local example repository.

In Chat, tell the CoS to use `orch_new_project` with the slug, title, goal, repo, and mode. Choose **active** for the ordinary workflow or **scoping** to agree on scope with the lead first. After the CoS confirms the project appears in **Projects**, select **Start lead** when you're ready.

## Verify setup

- Check that Orchestrator is running, the CoS and Steward appear in **Standing agents**, and the first project appears in **Projects**.
- In Chat, ask the CoS to send the Steward an actionable test message with a unique marker and `needs_reply: true`. Ask the Steward to reply with the marker and the original message ID as `ref`, and the CoS to acknowledge the reply by its message ID with outcome `done`.
- Check both threads for delivery. Verify the reply and its acknowledgement in the CoS's thread. In batched mode, also verify that both agents acknowledged their inbox cursors after handling the mail. Report the message IDs and omit the cursor values.

## Where to work

On desktop, the sidebar lists **Home**, **Chat**, **Projects**, **Reviews**, and **Tools**. On a phone, use the bottom
bar. Open **More** for Feed, Alerts, Reviews, and Tools. On desktop, **Open beside** shows a view in a second pane.

- **Home** is where the page opens: one stream of what your agents ask, deliver and report.
  - **All**: everything. Answer a card or approve a deliverable right in it, or open a post to see its conversation.
  - **Needs you** shows open cards and your **My actions** checklist. The longest waits are at the top. **I’ll do it** accepts the action and stages the command in a new shell, opens the link or bb destination, or reveals instructions for manual work. Press Enter in the terminal to run the command, then follow any interactive steps yourself. Select the title to see the full details, copy the command, or mark the action **Done**. The **Done** group remembers whether you open it. Expand a completed action to reopen it.

  - When the Chief of Staff asks a lead about your Orchestrator message, follow the original post for updates. It shows which lead is answering, then **CoS preparing your update** until the CoS posts the outcome. The CoS gets a daily reminder while the follow-up is open.
  - Needs you also shows what waits on an agent, what the CoS is triaging, and what you deferred.
  - **Delivered**: what waits for your review, then the past ones and their files, with a project filter and search.
  - **Alerts**: what the Steward and the hosts report.
- **Chat**: the CoS's own chat.
- **Projects** groups current work by whose move it is. Select a project name to see the lead update, open tasks and recent work. **Open project** takes you to its full record.
  - **Repositories**: list absolute local repo paths in backticks under `## Repos` in `PROJECT.md`. A lead can choose a listed repo and a base branch for a worker's worktree.
  - **Pathways**: a project's dependency and what's-next map, built locally from its plan, threads, PRs and cards (or from Linear once `linearApiKey` and `linearProjectId` are set).
  - **Archive** and **Bring back** are in Projects. The plugin checks for work in flight before archiving and keeps worktrees that have work to preserve.
- **Reviews**: your open PRs and the review ask to paste (once `githubLogin` is set), then your team boards and the
  CodeRabbit queue once each is in use. A board's card opens it.
- **Tools**: **Rules** (standing answers), **Activity** (mail, dead letters, agents, decisions) and this page.

### Hidden until used

- **Team boards** (Multiplayer) show in Reviews once a board exists.
- **The CodeRabbit queue** shows in Reviews once it is set up: the schedule on, a PR queued, a run, or
  `reviewQueueDryRun` off. Dry-run is on by default, so nothing is posted until you decide.
- **Game Boy** and **Cloud** are off until you turn on **Tools: Game Boy** or **Tools: Cloud** in the settings.
- Each still opens from its link. To add a first board or set CodeRabbit up, open **Tools** and pick **Set up
  Multiplayer** or **Set up CodeRabbit**.

## Projects view

1. Open **Projects → Now**. Each row starts with the project name. If your sidebar shows a picture for the lead, such as its Pokémon with `pokemon` on, the same picture sits before the name on the project’s sidebar color. Read across for the lead’s status and tags showing whose move it is, how long it has waited, or how many tasks are blocked.
2. Type in **Message the lead…** on the row. Press Enter or select **Send**. The message goes to that project’s lead and the CoS gets a copy. When the row shows **Write a reply…**, sending answers the status question.
3. Open **Your move** rows to answer cards or review proofs. **Home → Needs you** lists questions and owner actions. Deliverables are under **Home → Delivered**. The **Recently closed** section has been removed.
4. Look for **Scoping** on a project or **Open Scope** followed by a task name. Select **Open Scope** to answer its questions and review its deliverables.

![Projects grouped by whose move it is, with lead message fields and an Open Scope button](docs/projects-now.png)

## Scoping mode

- **When to use it.** Choose scoping when the owner and lead need to agree on the goal, constraints, or first plan before implementation.
- **Review scope.** Select **Open Scope** on the Projects row to open the project's Scope pane. Review the lead's questions and deliverables there. The CoS gets read-only copies. When the plan is ready, the lead files **Scoping done?** with a summary and the updated project plan. **Yes, scoping is done** makes the project active. **Not yet** keeps it in scoping and sends your note to the lead.
- **Switch modes.** Use the project's **⋯ → Start scoping** or **End scoping**, or ask the CoS to switch the project's mode in Chat. When the project becomes active, pending work in its project-level Scope pane returns to the ordinary workflow.
- **Scope one task.** Ask the lead to open a scoping task with `orch_scope_task`, or use **⋯ → Scope this thread…** on a worker's row. Select the task’s **Open Scope** button in Projects. Yes on its **Scoping done?** card closes that task's scoping while the project keeps its current mode.

## Tuning deliverables

- **Ask for what you need.** Message the lead from Projects. Try “Put the screenshots first, use one line per finding, and attach the checks as proof.” For more detail, name the evidence or part of the work you want expanded.
- **Approve.** Open the deliverable under **Home → Delivered**, inspect the proof, and select **Done, nothing more**.
- **Request changes.** Say what should change and send it back. The lead submits a revision to the same deliverable with updated proof for review.
- **Approve with a next step.** In the opened deliverable, fill in **Next move? (optional)** and choose **Send to lead**. This approves the current work and asks the lead to do the next step and report back.

## Tuning Needs you cards

- **CoS triage.** Workers ask their lead, and the lead forwards questions that need a decision from the CoS or owner. The CoS can settle a card by citing a matching standing rule, combine duplicate questions, or ask the owner. Merge cards always require the owner's decision.
- **Standing rules and rule offers.** Open **Tools → Rules** to see standing answers. If the owner repeatedly answers alike, the CoS can offer a rule through **Make this a rule?**. Approve a rule to reuse its answer on matching cards. For a new standing instruction, tell the CoS when it should apply. A standing practice guides agents' work. A standing rule can settle decisions. If a proposal lists rules it replaces, approving it retires those rules together.
- **Plan timeouts.** Set `timeoutPlanRule` to the ID of an active global plan rule with a broad grant such as "All thread-start plans: use the go option." The whole card and each subsequent thread brief must use simple local-work wording such as "Start checks" and "Inspect the local logs." Other wording, commands, and external references require human triage. An empty setting sends timed-out plans to the owner.
- **PR auto-withdrawal.** On by default, independently of `timeoutPlanRule`. A fresh PR read can withdraw a pending card whose title and question identify that PR and whose options apply only while it is open. The asker receives a notice.
- **Clearer cards.** Ask for one plain-language question, two to four options with the recommendation first, and one short detail per option explaining what happens next. Put background and evidence in **More**. Ask for structured blocks such as steps, checks, or links when those help you decide.
- **Owner actions.** In **Home → Needs you → My actions**, choose **I'll do it** to accept an action. Read the steps, open its link, or review the staged terminal command and press Enter to run it. Mark it **Done** after completing it. When an action needs a value, fill it in through bb's **Secrets** form. The agent opens the form with `bb secret request` and puts only the request name on the card.

Change these under **Settings → Installed plugins → Orchestrator**, or with `bb plugin config orchestrator set <key> <value>`.

- **`escalateMinutes`** (5 minutes) sends a card to the owner if the CoS has yet to triage it.
- **`batchInbox`** (true) groups unread mail into a debounced wake per recipient. False delivers messages individually. Before switching off batching, have agents handle unread mail and acknowledge their cursors.
- **`inboxDebounceMs`** (2,000 ms) groups mail arriving in a burst.
- **`inboxGapMs`** (120,000 ms) spaces wakes for the same lead. Owner and overdue items can skip the gap. Zero disables the gap.
- **`inboxSteerAfterMs`** (180,000 ms) allows one nudge during a long turn for actionable mail from the lead, CoS, or owner. Zero disables nudges.
- **`resendMinutes`** (10 minutes) sets the retry interval for an unacknowledged wake in batched mode or unacknowledged mail in per-message mode.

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

- **CodeRabbit** is an optional Orchestrator integration for requesting reviews from the queue. Install the [CodeRabbit GitHub app](https://github.com/apps/coderabbitai) on the repo and use **Tools → Set up CodeRabbit** with a signed-in `gh` on the selected host. Try a dry run first. To allow live review requests, run:

  ```sh
  bb plugin config orchestrator set reviewQueueDryRun false
  ```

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
| J / K | Next / previous card (Home's Needs you and Delivered) |
| 1 – 4, then Enter | Pick an answer on the selected card, then send it (Needs you) |
| A, A | Approve the selected deliverable: press twice within 2 seconds |
| Shift+N / P / D / H | Needs you / Projects / Delivered / Chat |
| [ / ] | Previous / next pane |
| \ / - | Split the pane right / down, then pick its view |
| Esc | Leave a text box (your text stays), or close the list |

## Settings that matter

| Setting | Default | What it does |
|---|---|---|
| `ownerName` | empty | Your name, as agents say it. Empty: "the owner". |
| `pushNeedsYou` | on | A desktop or web push when a card enters Needs you. |
| `threadPermissionMode` | empty | The starting mode of threads the orchestrator spawns, for the listed providers. Later turns inherit it until it is changed on the thread. Messages already queued keep the mode they were queued at. Choose Accept Edits (`accept-edits`), Approve for me (`auto`), or Full Access (`full`). |
| `threadPermissionProviders` | empty | Comma-separated provider IDs that use the starting permission mode. Empty applies it to all providers. |
| `hiddenTabs` | empty | Tabs to hide, by id or label, comma-separated. The four main pages and How it works stay available. |
| `showGameBoy`, `showCloud` | off | Turn on Game Boy or Cloud (Tools). |
| `linearApiKey`, `linearWorkspace` | empty | Optional Linear maps in Pathways, and Linear ids that link. |
| `githubLogin`, `reviewChannel` | empty | Open PRs and its review ask. |
| `reviewQueueDryRun` | on | CodeRabbit's queue shows what it would post, and posts nothing. |
| `pokemon` | off | A Pokémon per agent that evolves as it levels. |
| `cosContextWindow`, `stewardContextWindow`, `leadContextWindow`, `threadContextWindow` | 0 | Session management: the context window, in tokens, each role's Claude Code session plans around. 0: Claude Code's own. Read when a session starts. |
