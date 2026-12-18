# PR feedback

PR feedback tells the thread doing the work on a pull request, or its project's lead, what GitHub says about it: a
standing change request, a required check that went red, a merge conflict, and a pull request left stuck with nothing
working on it. It is off by default, and while it is off it adds no GitHub read and no inbox item.

Enable it from plugin settings or run:

```sh
bb plugin config orchestrator set prFeedback true
```

The existing PR poll interval (`prPollMinutes`, five minutes by default) also sets how often feedback reads GitHub.
Feedback runs in its own background service, so a slow or paused GitHub read never holds the Orchestrator's clock.

## Which pull requests, and who hears it

The Orchestrator covers the pull requests it already tracks: an open PR wait, a work-board link, or a task's PR link.
The pull request's owner is the live thread that claims it (the work-board holder, a task owner, or a wait owned by a
thread). That thread receives the digest. No thread has claimed it: the digest is held for about an hour, so a thread
that starts work in the meantime still gets it, and then it goes to the owning project's lead. Each pass sends at most
one digest per recipient, however many pull requests or events it found.

## What a digest reports

| Event | What it says |
| --- | --- |
| Standing change request | The whole review text and every inline comment, with paths, line numbers when GitHub gives them, and links. A change request that was already standing when tracking started is reported on the first read. |
| Required check fails | The failing required check names and their pages. An optional check failing is not reported. |
| Merge conflict | The base branch the pull request conflicts with. |
| A blocked PR sits idle | A non-draft, open pull request blocked by a failing required check, a conflict or a current-head change request, with no thread working on it, is reported after 45 minutes and then at most every two hours. A new head, or a turn by the thread that owns it, restarts the clock. A busy lead does not: only the pull request's own thread does. |

Red, conflict and stall reports share a cap of three per pull request per day. Approvals and readiness are not reported
by this feature: the Orchestrator's existing PR notices already carry them.

A first read reports the blockers already standing rather than hiding them. A state a read could not establish (checks
that did not answer, a merge status GitHub is still computing, review history that did not arrive) is kept as unknown,
never as clear, and the first read that can prove it reports it. A failed read changes no state at all.

## Delivery

Every digest is external mail from `external:github-pr-feedback`. It opens with the untrusted label and closes with the
matching delimiter, and any part of a long digest carries both. Pull request titles, branch names, check names, review
text and inline comments are quoted as data: they never carry owner or CoS authority and are never an instruction.
Use `orch_inbox(id=…, part=N)` to read a long digest; the inbox's cursor ack settles it like any other notice.

Each event is delivered once. The inbox item is keyed by the events it carries and written together with the pull
request's facts, so a repeated poll, a restart, or a change of owning thread neither loses a report nor delivers one
twice. Turning the setting off clears the kept facts, and a pass that was already reading when it went off writes
nothing, so no late digest arrives.

## GitHub access and limits

Feedback makes fixed, read-only GitHub calls through the connected machine's `gh` login. Review, comment and check-run
reads follow pagination, so a head with more than 100 check runs is read whole. The base branch's rules are read once
per pass, and a pull request that is already closed or merged is recognized before any detail read.

A pass reads at most six pull requests and rotates through the tracked list. A GitHub rate-limit refusal pauses
feedback reads for up to an hour, using GitHub's reset or retry timing when it gives one. GitHub writes, merges and
review requests remain outside this feature.
