# How it works

The Orchestrator page in bb, on one page. To install the plugin, see its README.

## Who does what

| Who | What it does |
|---|---|
| **You** | Answer cards, review deliverables, set the direction. You act only through this page. |
| **Chief of Staff** (CoS) | Triages every question before it reaches you: settles it from a standing rule, merges a duplicate, sends it back, or puts it to you as a card. Starts projects and their leads. |
| **Lead** | One per project. Plans it, starts threads from a plan you approved, and delivers finished work to you. |
| **Thread** | Does one piece of work and reports to its lead. |
| **Steward** | Watches the machine (disk, memory, CPU) and runs a few allow-listed cleanups. |

## How work moves

- **Questions go up as cards.** A thread asks its lead; the lead settles it or forwards it to the CoS; the CoS settles
  it or puts it to you with 2 to 4 options. Your answer goes back to the agent that asked.
- **Finished work comes to you as a deliverable**, with its proof (screenshots, checks, a PR). Approve it, or request
  changes and the lead revises it.
- **You can write to a lead** from its project, or reply under any post on Home. The CoS gets a copy.

For projects with multiple repositories, a lead can pass `repo` to `orch_spawn_thread` to choose the worker's
worktree. Use an absolute path from `## Repos` in the project's `PROJECT.md` on the lead's machine.
The worker still reports to that lead in the same orchestrator project. Pass `base_branch` to choose a branch
in the selected repo. With `repo` omitted, the worker uses the lead's BB project.

## Start here

1. **Start the CoS:** an empty Home shows **Start here**; press **Start** on its first step.
2. **Tell it what to build** in **Chat**. It creates the project and starts its lead.
3. **Cards and deliverables then land on Home.**

## The page

Four places: **Home**, **Chat**, **Projects** and **Reviews**. On a wide window they are the column on the left, with
**Tools** at its foot; on a phone they are the bar at the bottom, with Tools behind ⚙ at the top. "Open beside" on a
place puts it in a second pane. A pane's Split right or Split down opens an empty pane with a list of the views to
pick from (Esc cancels it); the view button at the left of a pane's header changes what that pane shows.

- **Home** is where the page opens: one stream of what your agents ask, deliver and report.
  - **All**: everything. Answer a card or approve a deliverable right in it, or open a post to see its conversation.
  - **Needs you** shows open cards and your **My actions** checklist. The longest waits are at the top. **I’ll do it** accepts the action and stages the command in a new shell, opens the link or bb destination, or reveals instructions for manual work. Press Enter in the terminal to run the command, then follow any interactive steps yourself. Select the title to see the full details, copy the command, or mark the action **Done**. The **Done** group remembers whether you open it. Expand a completed action to reopen it.

  - When the Chief of Staff asks a lead about your Orchestrator message, follow the original post for updates. It shows which lead is answering, then **CoS preparing your update** until the CoS posts the outcome. The CoS gets a daily reminder while the follow-up is open.
  - Needs you also shows what waits on an agent, what the CoS is triaging, and what you deferred.
  - **Delivered**: what waits for your review, then the past ones and their files, with a project filter and search.
  - **Alerts**: what the Steward and the hosts report.
- **Chat**: the CoS's own chat.
- **Projects**: each project's lead chat, goal, what needs you, what blocks it, its threads, PRs and record. Its page
  shows the Timeline, the Flow and the Dependencies on one scroll.
  - **Scoping**: a project or task being scoped with its lead sits under its project's row (the chevron shows or hides
    it; open while something waits there). Click one to open its cards and the lead's chat.
  - **Pathways**: a project's dependency and what's-next map, built locally from its plan, threads, PRs and cards (or from Linear once `linearApiKey` and `linearProjectId` are set).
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

Leads, the CoS and the Steward file owner actions with `orch_owner_action` using a stable key and title. Worker threads ask their lead with `orch_ask` to file them.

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
| `hiddenTabs` | empty | Tabs to hide, by id or label, comma-separated. |
| `showGameBoy`, `showCloud` | off | Turn on Game Boy or Cloud (Tools). |
| `linearApiKey`, `linearWorkspace` | empty | Optional Linear maps in Pathways, and Linear ids that link. |
| `githubLogin`, `reviewChannel` | empty | Open PRs and its review ask. |
| `reviewQueueDryRun` | on | CodeRabbit's queue shows what it would post, and posts nothing. |
| `pokemon` | off | A Pokémon per agent that evolves as it levels. |
| `cosContextWindow`, `stewardContextWindow`, `leadContextWindow`, `threadContextWindow` | 0 | Session management: the context window, in tokens, each role's Claude Code session plans around. 0: Claude Code's own. Read when a session starts. |
