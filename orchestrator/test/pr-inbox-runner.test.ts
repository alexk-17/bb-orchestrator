// One review-inbox pass (2026-12-17): when it runs, what it reads, what it starts, and what it tells the CoS. The
// watcher is off by default; a pass is due only inside the configured weekdays, hours and time zone; a head is reviewed
// once across restarts; a transient read failure records nothing; a dry run only proposes; and a live review is
// submitted once, with the intent saved before the write so an interrupted one is reconciled, never repeated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../core/db.ts";
import { PrInboxRunner, type PrInboxPorts, type SubmitCall, type SubmitOutcome } from "../pr-inbox/runner.ts";
import { PrInboxStore, type Attempt } from "../pr-inbox/store.ts";
import type { ReviewerResult } from "../pr-inbox/reviewer.ts";
import { keyOf, PR_INBOX_RETRY_MS, type Facts, type InboxConfig, type InboxPr, type Verdict } from "../core/pr-inbox.ts";

const now = Date.UTC(2026, 11, 17, 12, 0); // Thursday, 12:00 UTC
const MIN = 60_000;
const PR_URL = "https://github.com/acme/app/pull/7";
const DIFF = ["diff --git a/app/x.py b/app/x.py", "--- a/app/x.py", "+++ b/app/x.py", "@@ -1 +1,2 @@", "-a", "+b"].join("\n");

const cfg = (over: Partial<InboxConfig> = {}): InboxConfig => ({
  enabled: true,
  minutes: 15,
  hours: "8-19",
  timezone: "UTC",
  repos: ["acme/app"],
  owner: "owner",
  botLogins: [],
  provider: "codex",
  model: "gpt-6.2-sol",
  reasoning: "high",
  projectId: "proj",
  hostId: "",
  maxConcurrent: 2,
  maxPerHour: 5,
  approveMaxLines: 800,
  dryRun: true,
  ...over,
});
const pr = (over: Partial<InboxPr> = {}): InboxPr => ({
  repo: "acme/app",
  number: 7,
  title: "Add the tenant filter",
  url: PR_URL,
  isDraft: false,
  updatedAt: now - 60 * MIN,
  head: "head1",
  base: "dev",
  author: "someone",
  authorIsBot: false,
  requested: true,
  ownerReviews: [],
  ...over,
});
const facts = (over: Partial<Facts> = {}): Facts => ({
  repo: "acme/app",
  number: 7,
  url: PR_URL,
  title: "Add the tenant filter",
  author: "someone",
  authorIsBot: false,
  state: "open",
  draft: false,
  head: "head1",
  base: "dev",
  mergeState: "CLEAN",
  requested: true,
  ownerReviews: [],
  evidenceComplete: true,
  threads: 0,
  otherOpenChanges: 0,
  approvals: 1,
  requiredChecks: "pass",
  diff: { complete: true, changedLines: 2, files: ["app/x.py"], text: DIFF },
  ...over,
});
const approval: Verdict = { head: "head1", decision: "approved", reason: "nothing wrong, all checks green", findings: [], earlier: [] };

function setup(
  over: { config?: Partial<InboxConfig>; identity?: string; prs?: InboxPr[]; verdict?: Verdict | null; gap?: string; submit?: (a: SubmitCall) => SubmitOutcome; notice?: () => boolean } = {},
) {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  const store = new PrInboxStore(db);
  const clock = { t: now };
  const calls = { discover: 0, inspect: 0, review: 0, submit: [] as SubmitCall[], notices: [] as { body: string; key: string }[] };
  const state = { facts: facts(), inspectError: null as string | null, reviewError: null as string | null };
  const ports: PrInboxPorts = {
    now: () => clock.t,
    config: () => cfg(over.config),
    identity: async () => over.identity ?? "owner",
    discover: async () => {
      calls.discover++;
      return over.prs ?? [pr()];
    },
    inspect: async () => {
      calls.inspect++;
      if (state.inspectError !== null) throw new Error(state.inspectError);
      return state.facts;
    },
    reviews: async () => [],
    submit: async (a) => {
      calls.submit.push(a);
      if (over.submit) return over.submit(a);
      return a.dryRun ? { outcome: "dry_run", reviewId: null, note: "dry-run: would post one review", transient: false } : { outcome: "posted", reviewId: 42, note: "posted", transient: false };
    },
    review: async (input): Promise<ReviewerResult> => {
      calls.review++;
      if (state.reviewError !== null) throw new Error(state.reviewError);
      if (over.gap !== undefined) return { verdict: null, note: over.gap, gap: over.gap };
      const verdict = over.verdict === undefined ? approval : over.verdict;
      return { verdict: verdict === null ? null : { ...verdict, head: input.head }, note: verdict === null ? "no verdict" : verdict.decision, gap: null };
    },
    notice: (body, key) => {
      calls.notices.push({ body, key });
      return over.notice?.() ?? true;
    },
    changed: () => {},
  };
  const runner = new PrInboxRunner(store, ports);
  const go = (advance = 0) => {
    clock.t += advance;
    return runner.run(new AbortController().signal);
  };
  return { db, store, clock, calls, state, runner, go };
}

// --- when it runs --------------------------------------------------------------------------------------------------------------

test("off by default: a pass reads nothing", async () => {
  const t = setup({ config: { enabled: false } });
  await t.go();
  assert.equal(t.calls.discover, 0);
  assert.equal(t.calls.review, 0);
  assert.deepEqual(t.calls.notices, []);
  t.db.close();
});

test("a pass runs inside the configured weekdays, hours and zone, and not again before the interval", async () => {
  const t = setup();
  await t.go();
  assert.equal(t.calls.discover, 1, "due at 12:00 UTC on a Thursday");
  await t.go(14 * MIN);
  assert.equal(t.calls.discover, 1, "14 minutes later is not due");
  await t.go(2 * MIN);
  assert.equal(t.calls.discover, 2, "16 minutes later is due");

  const night = setup();
  night.clock.t = Date.UTC(2026, 11, 17, 22, 0);
  await night.go();
  assert.equal(night.calls.discover, 0, "22:00 is outside 8-19");
  const weekend = setup();
  weekend.clock.t = Date.UTC(2026, 11, 19, 12, 0);
  await weekend.go();
  assert.equal(weekend.calls.discover, 0, "a Saturday runs nothing");

  const elsewhere = setup({ config: { timezone: "America/New_York" } });
  const nearby = setup({ config: { timezone: "America/New_York" } });
  elsewhere.clock.t = Date.UTC(2026, 11, 17, 12, 0); // 07:00 in New York
  await elsewhere.go();
  assert.equal(elsewhere.calls.discover, 0, "the same instant is outside the hours in the configured zone");
  nearby.clock.t = Date.UTC(2026, 11, 17, 14, 0); // 09:00 in New York
  await nearby.go();
  assert.equal(nearby.calls.discover, 1, "14:00 UTC is 09:00 in New York, inside 8-19");
  t.db.close();
  night.db.close();
  weekend.db.close();
  elsewhere.db.close();
  nearby.db.close();
});

test("a machine signed in as another account reads nothing and starts nothing", async () => {
  const t = setup({ identity: "mallory" });
  await t.go();
  assert.equal(t.calls.discover, 0);
  assert.equal(t.calls.review, 0);
  assert.deepEqual(t.calls.notices, [], "and it is not the CoS's business");
  t.db.close();
});

// --- what it does -------------------------------------------------------------------------------------------------------------

test("a dry run reviews once and tells the CoS what it WOULD do; the same head is not reviewed again", async () => {
  const t = setup();
  await t.go();
  assert.equal(t.calls.review, 1);
  assert.equal(t.calls.submit.length, 1);
  assert.equal(t.calls.submit[0]!.dryRun, true, "the host is asked for a dry run");
  assert.equal(t.calls.notices.length, 1);
  assert.match(t.calls.notices[0]!.body, /^\[pr-inbox\] Would approve \(dry-run\) · #7 /);
  assert.ok(t.calls.notices[0]!.body.endsWith(PR_URL));
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.deepEqual([a.outcome, a.dryRun, a.reportedAt !== null], ["dry_run", true, true]);
  await t.go(16 * MIN);
  assert.equal(t.calls.review, 1, "already reviewed at this head");
  t.db.close();
});

test("with dry-run explicitly off a live review is submitted once, and the line says it was posted", async () => {
  const t = setup({ config: { dryRun: false } });
  await t.go();
  assert.equal(t.calls.submit.length, 1);
  assert.equal(t.calls.submit[0]!.dryRun, false);
  assert.equal(t.calls.submit[0]!.decision, "approved");
  assert.match(t.calls.notices[0]!.body, /^\[pr-inbox\] Approved · #7 /);
  assert.doesNotMatch(t.calls.notices[0]!.body, /dry-run|Would/);
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.deepEqual([a.outcome, a.reviewId], ["posted", 42]);
  assert.deepEqual(
    t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!.intent,
    { at: now, decision: "approved", head: "head1", repo: "acme/app", number: 7 },
    "the intent is kept with the outcome",
  );
  t.db.close();
});

test("a provider that cannot be restricted starts nothing and asks the owner to look", async () => {
  const t = setup({ gap: "the configured reviewer cannot be restricted to read-only tools (codex/x does not support read-only mode)" });
  await t.go();
  assert.equal(t.calls.submit.length, 0, "never a write with an unrestricted reviewer");
  assert.match(t.calls.notices[0]!.body, /^\[pr-inbox\] Needs you · #7 /);
  assert.match(t.calls.notices[0]!.body, /cannot be restricted/);
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.equal(a.outcome, "none");
  assert.ok(a.retryAt !== undefined, "tried again much later, not every 15 minutes");
  t.db.close();
});

test("a wait verdict is retried at the same head only after its retry time, at most three times", async () => {
  const t = setup({ verdict: { head: "head1", decision: "wait", reason: "required checks are still running", findings: [], earlier: [] } });
  await t.go();
  assert.equal(t.calls.submit.length, 0);
  assert.deepEqual(t.calls.notices, [], "nothing to tell the owner yet");
  await t.go(16 * MIN);
  assert.equal(t.calls.review, 1, "inside the retry window");
  await t.go(PR_INBOX_RETRY_MS);
  assert.equal(t.calls.review, 2, "after it, the same head is reviewed again");
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.equal(a.tries, 2);
  t.db.close();
});

test("an approval that cannot be evidenced as eligible is downgraded to Needs you, never posted", async () => {
  const t = setup({ config: { dryRun: false } });
  t.state.facts = facts({ threads: 2 });
  await t.go();
  assert.equal(t.calls.submit.length, 0);
  assert.match(t.calls.notices[0]!.body, /^\[pr-inbox\] Needs you · #7 /);
  assert.match(t.calls.notices[0]!.body, /unresolved review threads/);
  assert.equal(t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!.outcome, "none");
  t.db.close();
});

test("a transient read failure records nothing; the same head is reviewed after the backoff", async () => {
  const t = setup();
  t.state.facts = facts();
  t.calls;
  const broken = t.state;
  t.state.inspectError = "network down";
  await t.go();
  assert.equal(t.calls.review, 0);
  assert.deepEqual(t.store.get().attempts, {}, "nothing recorded: the head is still due");
  const backoff = t.store.get().backoffUntil;
  assert.ok(backoff > now, "the watcher backs off");
  broken.inspectError = null;
  await t.go(backoff - t.clock.t);
  assert.equal(t.calls.review, 1, "once the backoff has passed, the read is tried again");
  t.db.close();
});

test("a GitHub rate limit ends the pass without an attempt or a backoff of its own", async () => {
  const t = setup();
  t.state.inspectError = "API rate limit exceeded for installation";
  await t.go();
  assert.equal(t.calls.review, 0);
  assert.deepEqual(t.store.get().attempts, {});
  assert.equal(t.store.get().backoffUntil, 0, "the limit has its own pause, not this one");
  t.db.close();
});

test("the owner's caps bound a pass and the rolling hour", async () => {
  const two = setup({ config: { maxConcurrent: 1 }, prs: [pr(), pr({ number: 8, url: "https://github.com/acme/app/pull/8" })] });
  two.state.facts = facts();
  await two.go();
  assert.equal(two.calls.review, 1, "at most one review in this pass");
  await two.go(16 * MIN);
  assert.equal(two.calls.review, 2, "the other one is next pass");
  two.db.close();

  const hourly = setup({ config: { maxPerHour: 1 }, prs: [pr(), pr({ number: 8, url: "https://github.com/acme/app/pull/8" })] });
  hourly.state.facts = facts();
  await hourly.go();
  assert.equal(hourly.calls.review, 1);
  await hourly.go(16 * MIN);
  assert.equal(hourly.calls.review, 1, "one start in the rolling hour is the cap");
  hourly.db.close();
});

test("a decision survives a restart: a new store and runner over the same database skip the reviewed head", async () => {
  const t = setup({ config: { dryRun: false } });
  await t.go();
  assert.equal(t.calls.submit.length, 1);
  const second = new PrInboxStore(t.db);
  const ports: PrInboxPorts = {
    now: () => t.clock.t + 16 * MIN,
    config: () => cfg({ dryRun: false }),
    identity: async () => "owner",
    discover: async () => [pr()],
    inspect: async () => facts(),
    reviews: async () => [],
    submit: async () => {
      throw new Error("must not write again");
    },
    review: async () => {
      throw new Error("must not review again");
    },
    notice: () => true,
    changed: () => {},
  };
  await new PrInboxRunner(second, ports).run(new AbortController().signal);
  t.db.close();
});

test("a head that moved between the search and the read is left for the next pass, with nothing recorded", async () => {
  const t = setup();
  t.state.facts = facts({ head: "head2" });
  await t.go();
  assert.equal(t.calls.review, 0);
  assert.deepEqual(t.store.get().attempts, {});
  t.db.close();
});

test("an interrupted write is recorded as unknown and told to the owner, not retried blind", async () => {
  const t = setup({
    config: { dryRun: false },
    submit: () => {
      throw new Error("connection reset");
    },
  });
  await t.go();
  assert.match(t.calls.notices[0]!.body, /^\[pr-inbox\] Needs you · #7 /);
  assert.match(t.calls.notices[0]!.body, /no definite answer/);
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.equal(a.outcome, "unknown");
  assert.ok(a.intent !== null, "the intent is kept, so the write can be reconciled");
  t.db.close();
});

test("a host refusal is told as Needs you with its reason, and nothing is written", async () => {
  const t = setup({ config: { dryRun: false }, submit: () => ({ outcome: "refused", reviewId: null, note: "the head moved since the review; nothing posted", transient: false }) });
  await t.go();
  assert.equal(t.calls.submit.length, 1);
  assert.match(t.calls.notices[0]!.body, /Needs you/);
  assert.match(t.calls.notices[0]!.body, /head moved/);
  assert.equal(t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!.outcome, "refused");
  t.db.close();
});

// --- reconciliation ------------------------------------------------------------------------------------------------------------

function pending(t: ReturnType<typeof setup>, intent: { at: number; decision: "approved" | "changes"; head: string }) {
  t.store.mutate((s) => {
    const a: Attempt = {
      key: keyOf("acme/app", 7, "head1", "new"),
      repo: "acme/app",
      number: 7,
      url: PR_URL,
      title: "Add the tenant filter",
      author: "someone",
      head: "head1",
      kind: "new",
      startedAt: now - MIN,
      tries: 1,
      threadId: null,
      dryRun: false,
      verdict: approval,
      intent: { ...intent, repo: "acme/app", number: 7 },
      notice: null,
      outcome: "pending",
      reviewId: null,
      note: "submitting one review",
      reportedAt: null,
      archived: false,
    };
    s.attempts[a.key] = a;
    s.lastRunAt = 0;
  });
}

test("an unsettled write GitHub did post is reconciled by its review id and told as posted", async () => {
  const t = setup();
  pending(t, { at: now - MIN, decision: "approved", head: "head1" });
  // The pass's own reconciliation read finds the review; the runner never writes again.
  (t.runner as unknown as { ports: PrInboxPorts }).ports.reviews = async () => [{ id: 77, state: "APPROVED", commit_id: "head1", submitted_at: new Date(now).toISOString(), user: { login: "owner", type: "User" } }];
  await t.go();
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.deepEqual([a.outcome, a.reviewId], ["posted", 77]);
  assert.match(t.calls.notices[0]!.body, /^\[pr-inbox\] Approved · #7 /);
  assert.equal(t.calls.submit.length, 0, "the reconciled write is never repeated");
  t.db.close();
});

test("an unsettled write with no review at that commit is held, and the pass does not write it again now", async () => {
  const t = setup();
  pending(t, { at: now - MIN, decision: "approved", head: "head1" });
  (t.runner as unknown as { ports: PrInboxPorts }).ports.reviews = async () => [];
  await t.go();
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.equal(a.outcome, "none");
  assert.ok(a.retryAt !== undefined && a.retryAt > now, "held before any retry");
  assert.equal(t.calls.submit.length, 0);
  t.db.close();
});

test("an unsettled write whose review list cannot be read stays pending", async () => {
  const t = setup();
  pending(t, { at: now - MIN, decision: "changes", head: "head1" });
  (t.runner as unknown as { ports: PrInboxPorts }).ports.reviews = async () => {
    throw new Error("network down");
  };
  await t.go();
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.equal(a.outcome, "pending", "never guessed from a failed read");
  assert.equal(t.calls.submit.length, 0);
  t.db.close();
});

// --- unknown writes, refusals, notices and retention --------------------------------------------------------------------------

test("an interrupted write is settled on the next pass by GitHub's review list, never by repeating it", async () => {
  const t = setup({
    config: { dryRun: false },
    submit: () => {
      throw new Error("connection reset");
    },
  });
  await t.go();
  assert.equal(t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!.outcome, "unknown");
  (t.runner as unknown as { ports: PrInboxPorts }).ports.reviews = async () => [
    { id: 88, state: "APPROVED", commit_id: "head1", submitted_at: new Date(now).toISOString(), user: { login: "owner", type: "User" } },
  ];
  await t.go(16 * MIN);
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.deepEqual([a.outcome, a.reviewId], ["posted", 88], "GitHub's own list settles what the answer did not");
  assert.equal(t.calls.review, 1, "the head is not re-reviewed while the write is unsettled");
  assert.equal(t.calls.submit.length, 1, "and never written twice");
  assert.match(t.calls.notices[t.calls.notices.length - 1]!.body, /^\[pr-inbox\] Approved · #7 /);
  t.db.close();
});

test("an interrupted write that left no review is held before any retry, longer than a wait", async () => {
  const t = setup({
    config: { dryRun: false },
    submit: () => {
      throw new Error("connection reset");
    },
  });
  await t.go();
  await t.go(16 * MIN); // the review list ([]) is read whole: the write did not land
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.equal(a.outcome, "none");
  assert.ok(a.retryAt !== undefined && a.retryAt > t.clock.t, "held before any retry");
  await t.go(PR_INBOX_RETRY_MS); // a wait's retry window is still inside the hold
  assert.equal(t.calls.review, 1, "not re-reviewed inside the hold");
  assert.equal(t.calls.submit.length, 1);
  t.db.close();
});

test("an interrupted write whose review list cannot be read stays unsettled, with no blind retry", async () => {
  const t = setup({
    config: { dryRun: false },
    submit: () => {
      throw new Error("connection reset");
    },
  });
  await t.go();
  (t.runner as unknown as { ports: PrInboxPorts }).ports.reviews = async () => {
    throw new Error("network down");
  };
  await t.go(16 * MIN);
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.equal(a.outcome, "unknown", "an unreadable list settles nothing");
  assert.equal(a.retryAt, undefined, "and schedules nothing");
  assert.equal(t.calls.submit.length, 1);
  t.db.close();
});

test("a transient refusal (checks still pending at the writer) retries on the wait schedule, silently", async () => {
  const t = setup({ config: { dryRun: false }, submit: () => ({ outcome: "refused", reviewId: null, note: "required checks: pending; nothing posted", transient: true }) });
  await t.go();
  assert.deepEqual(t.calls.notices, [], "a transient refusal is not the owner's business yet");
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.equal(a.outcome, "refused");
  assert.ok(a.retryAt !== undefined && a.retryAt > now, "retried later, on the bounded schedule");
  assert.equal(a.tries, 1, "one reviewer run consumed exactly one try");
  await t.go(PR_INBOX_RETRY_MS);
  assert.equal(t.calls.review, 2, "the same head is reviewed again once the wait is over");
  t.db.close();
});

test("a terminal refusal comes to the owner once and never retries the same head", async () => {
  const t = setup({ config: { dryRun: false }, submit: () => ({ outcome: "refused", reviewId: null, note: "the owner already reviewed this head; nothing posted", transient: false }) });
  await t.go();
  assert.match(t.calls.notices[0]!.body, /Needs you/);
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.equal(a.retryAt, undefined);
  assert.equal(a.tries, 1, "the refused submit consumed no second try");
  await t.go(24 * 60 * MIN);
  assert.equal(t.calls.review, 1, "a terminal refusal is never re-reviewed at this head");
  t.db.close();
});

test("an oversized diff under the line cap is never approved: the reviewer saw a cut evidence block", async () => {
  const t = setup({ config: { dryRun: false } });
  t.state.facts = facts({ diff: { complete: true, changedLines: 2, files: ["app/x.py"], text: `+${"x".repeat(70_000)}` } });
  await t.go();
  assert.equal(t.calls.review, 1, "the reviewer did run");
  assert.equal(t.calls.submit.length, 0, "no write from cut evidence");
  assert.match(t.calls.notices[0]!.body, /Needs you/);
  assert.match(t.calls.notices[0]!.body, /evidence .* cut/);
  const a = t.store.get().attempts[keyOf("acme/app", 7, "head1", "new")]!;
  assert.equal(a.outcome, "none");
  assert.equal(a.retryAt, undefined, "a cut evidence block is final at this head");
  t.db.close();
});

test("two repositories sharing a pull request number and even a commit are both reviewed: the record is repo-scoped", async () => {
  const twin = (repo: string): InboxPr => ({ ...pr(), repo, url: `https://github.com/${repo}/pull/7` });
  const t = setup({ prs: [twin("acme/app"), twin("acme/api")] });
  await t.go();
  assert.equal(t.calls.review, 2, "both are reviewed");
  const keys = Object.keys(t.store.get().attempts);
  assert.equal(keys.length, 2);
  assert.ok(keys.includes(keyOf("acme/app", 7, "head1", "new")), keys.join(","));
  assert.ok(keys.includes(keyOf("acme/api", 7, "head1", "new")), keys.join(","));
  assert.deepEqual([...new Set(t.calls.submit.map((a) => a.repo))].sort(), ["acme/api", "acme/app"], "each write goes to its own repository");
  t.db.close();
});

test("a line the CoS never received is redelivered with its own key, without reviewing or writing again", async () => {
  let down = true;
  const t = setup({ notice: () => !down });
  await t.go();
  const key = keyOf("acme/app", 7, "head1", "new");
  let a = t.store.get().attempts[key]!;
  assert.equal(a.reportedAt, null);
  assert.ok(a.notice !== null, "the line is durable until it is told");
  const line = a.notice.body;
  down = false;
  await t.go(16 * MIN);
  a = t.store.get().attempts[key]!;
  assert.ok(a.reportedAt !== null && a.notice === null, "told on a later pass");
  const delivered = t.calls.notices.filter((n) => n.body === line);
  assert.equal(delivered.length, 2, "retried with the same line");
  assert.equal(delivered[0]!.key, delivered[1]!.key, "and the same delivery key");
  assert.equal(t.calls.review, 1, "no second review");
  assert.equal(t.calls.submit.length, 1, "no second write");
  t.db.close();
});

test("retention drops only settled records a month old; an unsettled write and an untold line stay", async () => {
  const t = setup({ notice: () => false });
  (t.runner as unknown as { ports: PrInboxPorts }).ports.reviews = async () => {
    throw new Error("network down");
  };
  const old = t.clock.t - 40 * 24 * 3_600_000;
  const seed = (key: string, over: Partial<Attempt> = {}) =>
    t.store.mutate((s) => {
      s.attempts[key] = {
        key,
        repo: "acme/app",
        number: 7,
        url: PR_URL,
        title: "Add the tenant filter",
        author: "someone",
        head: "old",
        kind: "new",
        startedAt: old,
        tries: 1,
        threadId: null,
        dryRun: false,
        verdict: null,
        intent: null,
        notice: null,
        outcome: "none",
        reviewId: null,
        note: "",
        reportedAt: 1,
        archived: false,
        ...over,
      };
    });
  seed("settled");
  seed("pending", { intent: { at: old, decision: "approved", head: "old", repo: "acme/app", number: 7 }, outcome: "pending" });
  seed("untold", { notice: { body: "[pr-inbox] a line", key: "untold:posted" }, reportedAt: null });
  await t.go();
  const left = Object.keys(t.store.get().attempts);
  assert.ok(!left.includes("settled"), "the settled month-old record is dropped");
  assert.ok(left.includes("pending"), "an unsettled write is kept");
  assert.ok(left.includes("untold"), "an untold line is kept");
  t.db.close();
});
