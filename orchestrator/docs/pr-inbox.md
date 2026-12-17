# The owner review inbox

A separate, **default-off** watcher that finds pull requests asking *you* for a review by name, has one restricted
reviewer propose a verdict from bounded evidence, and — only after you turn dry-run off — submits **one** review of the
commit it read, as you. It is not the CodeRabbit queue and not Open PRs: the queue asks a bot for a review, Open PRs
shows your own pull requests, and this watches from the reviewer's side.

Ported from Crew's review inbox (bb-crew 0.5.89 `reviewinbox.ts`) onto Orchestrator 2.0.24 (`e20538e`), with Crew's
mission model, repository, folder, login and receipt check removed. See [Baseline and sources](#baseline-and-sources).

## What a pass does

1. **When it may run.** Only on Monday to Friday, inside `prInboxHours` in `prInboxTimezone`, at most once every
   `prInboxMinutes`, and only when `prInboxEnabled` is on. A malformed hours value or a zone this machine cannot read
   runs nothing; it is never guessed.
2. **What it reads.** One GitHub search per repository in `prInboxRepos`, scoped to
   `repo:<repo> is:pr is:open archived:false user-review-requested:<prInboxOwner>`. A **team** request alone does not
   count: someone must ask you by name. GitHub's own review list for each pull request is read with it, so a head you
   already reviewed is not reviewed again.
3. **What it skips.** Drafts, your own pull requests, bot authors (a GitHub Bot account, a login ending in `[bot]`, or
   one in `prInboxBotLogins`), titles saying `DO NOT MERGE` or `[remote-qa]`, and anything not updated in 14 days.
4. **Follow-ups.** If your latest *counting* review (approve, request changes, dismiss) is a change request on an older
   commit, the pull request is a follow-up — but only while a **current** direct request names you. An older change
   request is context for the review, never a standing invitation to review.
5. **One reviewer, if the provider can be held to no tools at all.** For each due pull request the inbox starts ONE
   thread on the configured provider and model (default Codex `gpt-6.2-sol`), in a personal folder, and gives it bounded
   evidence: the pull request's facts, your earlier review, and the diff, cut to 60 000 characters and marked as
   untrusted data. It is started only when that provider and model declare an explicit no-tools policy; otherwise
   nothing is started and the gap is reported (see [The reviewer's restriction](#the-reviewers-restriction-and-its-gap)).
   Its only output is one JSON verdict (`approved`, `changes`, `ask`, `wait`) with a `file:line` for each finding. It is
   never given a posting tool or the machine's GitHub credential; the host writer below is what writes.
6. **Eligibility, decided twice.** The pass applies the rules below; the **host writer** re-reads the live settings, the
   configured repositories, the authenticated login, the current direct request, the eligibility, the head and your own
   reviews at that head immediately before writing.
7. **One line to the CoS.** Verified outcomes and proposals each produce one `[pr-inbox]` line, with the reason and the
   link (see [Notices](#notices)).

Caps: at most `prInboxMaxConcurrent` reviews in one pass, and at most `prInboxMaxPerHour` starts in any rolling hour.
Each pull request + head + kind is reviewed once. A `wait` verdict may re-run the same head after two hours, at most
three times in all.

## Dry run and live

| Mode | Setting | What happens |
|---|---|---|
| Off (default) | `prInboxEnabled` off | Nothing is read, no reviewer is started, nothing is written. |
| Dry run (default while on) | `prInboxEnabled` on, `prInboxDryRun` on | A pass goes as far as the writer's last recheck and tells the CoS **what it would do**. Nothing is written to GitHub. |
| Live | `prInboxEnabled` on and `prInboxDryRun` **explicitly off** | After every recheck passes, ONE commit-pinned approval or change request is submitted as you, and the line says it was posted. |

Anything that is not an explicit dry-run off is a dry run. The live setting is read **again at the moment of the write**,
so turning dry-run back on stops the next write even if a pass is already running.

**Draft verdicts and confirmed outcomes are different things.** A dry-run line starts `Would approve (dry-run)` or
`Would request changes (dry-run)`: that is a proposal and GitHub knows nothing about it. A line starting `Approved` or
`Changes requested` means the writer read GitHub's own answer (or reconciled one ambiguous answer against GitHub's review
list) and carries the review's id. `Needs you` always means nothing was posted and you decide.

## What is approved, what is refused, what comes to you

An **approval** needs all of:

- the pull request open, not a draft, authored by another human, with a current direct request naming you;
- the read whole (reviews, threads, checks and the diff), and the head unchanged since the review;
- **the evidence the reviewer was given whole**: nothing in its bounded block was cut — the 60 000-character diff bound,
  and on a follow-up the earlier change request's points unclipped — however whole the writer's own read was;
- no review of yours at this head;
- a merge state GitHub has itself computed conflict-free (a `mergeable: null` answer is "unknown", not "clean", whatever
  the field beside it says), no merge conflicts, every required check green, zero unresolved review threads, no other
  reviewer's standing change request on this head;
- the **entire diff** read and under `prInboxApproveMaxLines` changed lines (default 800);
- no file matching the sensitive list: database migrations or `.sql`, schema/RLS/policies, auth/authz/permissions/roles,
  billing/payments, secrets/credentials/keys/tokens, terraform/k8s/helm/infra, `.github/workflows`, Dockerfiles, deploy
  or release paths;
- a verdict of `approved` with no findings.

A **change request** needs an evidenced `file:line` finding at the head, and none of it may already be raised by an open
thread or another reviewer's standing change request (then it is `wait`, not a new request).

Everything else becomes `ask` — one `Needs you` line with the reason — or `wait`, which is retried later without a line.
A refusal whose reason can change without a new commit (checks still pending, threads another reviewer can resolve, a
standing request that can be withdrawn, a read that was not whole this time, a mergeability GitHub has not computed
yet) retries on the `wait` schedule, silently; a final refusal (a draft, a sensitive diff, a moved head, evidence that
was cut) comes to you once and never retries the same head. A no-tools capability gap is its own case, retried once a
day. The reviewer is told never to construct an exploit or a reproduction, never to post, and never to guess:
uncertainty is `ask`.

## Writing a review

The only GitHub write is `POST /repos/{owner}/{repo}/pulls/{number}/reviews` with `commit_id` pinned to the inspected
head and `event=APPROVE` (never a body) or `event=REQUEST_CHANGES`. The change-request text is built by the writer
itself, from the verdict's validated findings, as bullets; no arbitrary text crosses the boundary to the machine that
writes. The writer:

1. refuses if the machine's `gh` login is not `prInboxOwner`, if the repository is not in `prInboxRepos`, if the head
   moved, if your review at that head already exists, or if any eligibility rule no longer holds;
2. returns before the write on a dry run;
3. on an answer that is not a definite success or rejection, reads GitHub's review list and looks for a review by your
   login, on that commit, at that state, submitted since the write began. Found: it was posted (the id is reported).
   Not found: the write did not land, and it is held for three hours before any retry. Unreadable: recorded as uncertain
   and left alone;
4. records the intent **before** the write — what is about to be submitted, to which repository, pull request and commit
   — so a crash, a reload, or a write that came back with no definite answer is settled by the next pass against
   GitHub's own review list (by identity, repository, pull request, commit and verdict) instead of ever repeating it.
   A list that cannot be read settles nothing and schedules nothing: the write stays unsettled until it can be read.

Nothing else is ever written: no comments, labels, re-requests, thread replies, merges, pushes, PR edits or bot commands.
It does not execute pull request code, does not clone a repository, and does not touch the CodeRabbit queue's scheduling,
the Open PRs tab or Multiplayer records.

## Notices

One line per pull request to the CoS, in the existing notice path (`[pr-inbox] …`), at most 220 characters:

```
[pr-inbox] Approved · #7 add a tenant filter (someone) — nothing wrong, all checks green · https://github.com/acme/app/pull/7
[pr-inbox] Would request changes (dry-run) · #8 fix invoice totals (someone) · follow-up — invoices.py:41 — it rounds twice · <url>
[pr-inbox] Needs you · #9 add RLS policy (someone) — sensitive files: db/policies.sql · <url>
```

The title gives way first, then the reason; the link is never cut. A line that cannot be delivered (no CoS, a failed
write) is kept with its own delivery key and retried on later passes until it reaches the CoS — the review or the write
is never redone for it.

Its state is its own two tables. Settled attempt records are dropped after 30 days; an unsettled write and an undelivered
line are kept until they are settled.

## Settings

All of them are bb plugin settings: `bb plugin config orchestrator set <key> <value>`, or Settings → Installed plugins →
Orchestrator → **Owner review inbox**.

| Setting | Default | What it does |
|---|---|---|
| `prInboxEnabled` | `false` | Off: nothing is read or started. |
| `prInboxDryRun` | `true` | On: propose only. Off is the explicit opt-in for posted reviews. |
| `prInboxRepos` | empty | The GitHub repositories to watch, `owner/name`, comma-separated. Empty: nothing is watched. |
| `prInboxOwner` | empty | The GitHub login reviews are posted as. Empty: nothing is read. |
| `prInboxMinutes` | `15` | Minutes between checks (5–240). |
| `prInboxHours` | `8-19` | `from-to` in 24-hour time, weekdays only; the end hour is excluded. |
| `prInboxTimezone` | `UTC` | The IANA zone the hours are read in. |
| `prInboxMaxConcurrent` | `2` | Most reviews in one pass (1–5). |
| `prInboxMaxPerHour` | `5` | Most reviews started in any rolling hour (1–20), which also caps posted reviews per hour. |
| `prInboxApproveMaxLines` | `800` | Largest diff, in changed lines, it may approve (100–3000). |
| `prInboxProvider` | `codex` | The reviewer's provider. |
| `prInboxModel` | `gpt-6.2-sol` | The reviewer's model. Empty: the provider's default. |
| `prInboxReasoning` | `high` | The reviewer's reasoning level. |
| `prInboxProjectId` | empty | The bb project reviewer threads start in. Empty: no reviewer starts. |
| `prInboxHostId` | empty | The connected machine whose `gh` reads and writes. Empty: exactly one persistent machine must be connected. |
| `prInboxBotLogins` | empty | Extra bot logins to skip, comma-separated. |

A first setup, all in one place:

```sh
bb plugin config orchestrator set prInboxRepos acme/app,acme/api
bb plugin config orchestrator set prInboxOwner your-login
bb plugin config orchestrator set prInboxProjectId <the bb project id>
bb plugin config orchestrator set prInboxTimezone Europe/London
bb plugin config orchestrator set prInboxEnabled true
# watch the proposals for a few days, then, when you mean it:
bb plugin config orchestrator set prInboxDryRun false
```

## The reviewer's restriction, and its gap

The reviewer runs in a personal folder (no repository, no worktree) on the GitHub machine, and it is started **only**
when the configured provider and model declare an **explicit no-tools policy**: a session option such as `tools=none`,
`tools=off` or a boolean `noTools`. The plugin resolves that through its existing spawn selection and refuses the spawn
when the model offers none.

A **read-only policy is not accepted as a substitute.** `tools=read-only` and a provider's read-only permission mode
still let a session read files on the machine and run read-only commands, so neither establishes "no shell, no GitHub
credential". bb itself cannot start a tool-less thread (`CreateThreadRequest` carries only `permissionMode` and
provider-declared `sessionOptions`), so the only enforceable route is the provider's own declaration — and the plugin
treats a missing declaration as a hard stop, not as a prompt to try harder.

What that means with the defaults: on bb 0.51.0 the Codex provider declares **no session options at all** and its
permission modes are accept-edits/auto/full, so there is no no-tools route, and **no reviewer is started**. The pass
records the attempt, writes nothing, and sends one `Needs you` line naming the gap. This is the ported capability gap,
reported rather than worked around; the write path below is proven with fixture reviewers, not with a model that would
have had tools.

Residual limits, stated plainly:

- A thread, even with no tools, still runs as the same operating-system user on the GitHub machine; the reviewer is
  given every fact it needs in its prompt so it never needs to read anything, but the machine's files are whatever that
  user can see.
- Prompt wording ("you have no tools") is defense in depth, never the enforcement. The enforcement is the provider's
  declared policy, checked before the spawn.
- The machine's `gh` credential is used only by the host writer, on the host side, and never passed to the reviewer.

## Baseline and sources

This port is a separate change from the PR-feedback loop and from the CodeRabbit queue. Its baseline is Orchestrator
2.0.24 (upstream `main`, commit `e20538e`) and Crew 0.5.89 `reviewinbox.ts` (`ff10541`).

| Surface in Orchestrator 2.0.24 | Reused for |
|---|---|
| `orchestrator/review-queue/host.ts` (`post`, identity/head/eligibility recheck, dry-run return, ambiguous-write reconciliation) | the same shape for the one review write |
| `orchestrator/review-queue/runner.ts` (durable lease, intent before a write, deterministic recheck) | the pass and the write intent |
| `orchestrator/core/provider.ts` (`spawnSelection`, `noToolsOption`) | the enforceable no-tools reviewer |
| `orchestrator/core/open-prs.ts` (`reviewState`) | who approved on this head |
| `orchestrator/core/engine.ts` (`put` notices) | the `[pr-inbox]` line to the CoS |
| `orchestrator/review-queue/store.ts` (SQLite JSON row + lease) | the inbox's own state, in its own tables |
| Crew 0.5.89 `reviewinbox.ts` (`parseHours`, `inZone`, `pickCandidates`, `skipReason`, `inboxLine`, `approveMaxLines`, `parseInbox`, `postedSince`) | the hours rule, the candidate rules, the caps, the notice shape and the write reconciliation |

## Known gaps in this port

- No page: the inbox has no Reviews tab entry, no queue, no per-pull-request history screen, and no Watchers row. Its
  state is durable but only visible through the CoS's lines and the log.
- No report file per pull request (Crew writes one): the verdict is carried in the attempt record and the notice instead.
- With the shipped defaults there is no provider that declares a no-tools policy, so an enabled inbox reports the gap
  instead of reviewing. Making it review requires a provider (or bb) that declares one.
- No receipt check or ready/share push (Crew's `readyReceiptCheck`, share and merge-command text are deliberately not
  ported), and no project hold: the caps and the settings are the only brakes.
- The reviewer's thread is stopped and archived when it answers; there is no way to inspect its transcript afterwards
  except bb's own thread history.
- Sensitive-path detection is a generic pattern list; add a path pattern if your repository keeps, say, its migrations
  somewhere unusual.
