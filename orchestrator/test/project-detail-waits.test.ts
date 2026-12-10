import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine } from "../core/engine.ts";
import { statusParams } from "../core/status.ts";
import { cosModifier, cosRef, stripMarkdown } from "../core/owner.ts";
import { classifyReplyWait, REPLY_LIVE_MS, REPLY_STALE_MS, STALE_WAIT_RULE } from "../core/history.ts";
import { directState, foldStaleWaits, waitLine } from "../app/command-center.ts";
import type { SummaryWait } from "../contract.ts";

const T0 = Date.parse("2026-12-01T12:00:00Z");
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function setup() {
  const clock = { t: T0 };
  const db = new DatabaseSync(":memory:");
  const e = new Engine(
    db as never,
    { now: () => clock.t, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} },
    { owner: "Robin" },
  );
  const cos = e.register("T-cos", "cos", null);
  const a = e.register("T-a", "lead", "alpha");
  const b = e.register("T-b", "lead", "beta");
  const c = e.register("T-c", "lead", "gamma");
  e.setStatus("T-a", "idle");
  e.setStatus("T-b", "idle");
  e.setStatus("T-c", "idle");
  return { e, db, cos, a, b, c, clock, advance: (ms: number) => (clock.t += ms), now: () => clock.t };
}

const mkWait = (w: Partial<SummaryWait>): SummaryWait => ({
  source: "live",
  kind: "reply",
  ref: null,
  who: null,
  label: null,
  since: null,
  unchanged: false,
  note: null,
  ...w,
});

test("stale-wait rule edges: 23 h live, 24 h live, 25 h folded, 7 d folded, >7 d expired, answered cleared", () => {
  assert.ok(STALE_WAIT_RULE.includes("24 h") && STALE_WAIT_RULE.includes("7 d"));
  assert.equal(REPLY_LIVE_MS, 24 * HOUR);
  assert.equal(REPLY_STALE_MS, 7 * DAY);

  assert.equal(classifyReplyWait({ created_at: T0 }, T0 + 23 * HOUR), "live");
  assert.equal(classifyReplyWait({ created_at: T0 }, T0 + 24 * HOUR), "live");
  assert.equal(classifyReplyWait({ created_at: T0 }, T0 + 25 * HOUR), "folded");
  assert.equal(classifyReplyWait({ created_at: T0 }, T0 + 7 * DAY), "folded");
  assert.equal(classifyReplyWait({ created_at: T0 }, T0 + 7 * DAY + 60_000), "expired");

  assert.equal(
    classifyReplyWait({ created_at: T0, inbox_acked_at: T0 + HOUR, last_reply_at: T0 + 2 * HOUR }, T0 + 3 * HOUR),
    "answered",
  );
  assert.equal(
    classifyReplyWait({ created_at: T0, inbox_acked_at: T0 + 2 * HOUR, last_reply_at: T0 + HOUR }, T0 + 3 * HOUR),
    "answered",
    "reply sent just before the digest ack still answers the wait",
  );
  assert.equal(
    classifyReplyWait({ created_at: T0, inbox_acked_at: T0 + HOUR, last_reply_at: null }, T0 + 23 * HOUR),
    "live",
    "acked without replying is not answered",
  );
  assert.equal(
    classifyReplyWait({ created_at: T0, inbox_acked_at: null, last_reply_at: T0 + HOUR }, T0 + 23 * HOUR),
    "live",
    "replied without acking past it is not answered",
  );
  assert.equal(
    classifyReplyWait({ created_at: T0, inbox_acked_at: -1, last_reply_at: T0 + HOUR }, T0 + 23 * HOUR),
    "live",
    "dropped entry (-1) is not a read ack",
  );
});

test("engine projectSummaries and projectHistory apply the stale-wait rule and answered rule", () => {
  const s = setup();

  // 1) An old wait (>7 d) to gamma
  s.e.send(s.a, "lead:gamma", "**Old message** from 8 days ago", null, null, { needsReply: true });
  s.advance(6 * DAY);
  // 2) A wait to beta that will be 25 h old (folded)
  s.e.send(s.a, "lead:beta", "**Status check:** any update on beta?", null, null, { needsReply: true });
  // 3) A wait to beta that gets acked + replied (answered)
  const ansMsg = s.e.send(s.a, "lead:beta", "Did beta finish the check?", null, null, { needsReply: true });
  s.advance(HOUR);
  // 4) A wait to cos that is 24 h - 1 h = 23 h old when we measure
  // Wait: advance 2 h so ansMsg is acked by beta, beta replies, then we send a fresh one
  const page = s.e.batch.read(s.b);
  assert.ok(page.cursor);
  s.e.batch.ack(s.b, page.cursor);
  s.e.send(s.b, "lead:alpha", "Yes, beta replied here", null);
  // Send another wait to beta that beta does NOT ack/reply to
  s.advance(HOUR);
  s.e.send(s.a, "lead:beta", "**Follow up:** second unanswered ping", null, null, { needsReply: true });
  // Advance 25 h so that second ping to beta is 25 h old (folded), and the 8-day-old gamma ping is >7 d (expired)
  s.advance(25 * HOUR);
  // Send a fresh 1 h old wait to cos (live)
  s.e.send(s.a, "cos", "**Urgent:** need a quick check", null, null, { needsReply: true });
  s.advance(HOUR);

  // Also test 23 h live edge
  const fresh = s.e.send(s.a, "lead:gamma", "23h live ping", null, null, { needsReply: true });
  s.advance(23 * HOUR);

  // Now check:
  // - gamma old message: 6d + 1h + 1h + 25h + 1h + 23h = 8d 3h (> 7d -> expired)
  // - beta answered messages (both acked before beta replied): answered!
  // - beta follow-up: 25h + 1h + 23h = 49h (folded)
  // - cos message: 1h + 23h = 24h (live)
  // - gamma fresh message: 23h (live)
  const sum = s.e.projectSummaries().get("alpha")!;
  const hist = s.e.projectHistory("alpha");

  const liveReplies = sum.waits.filter((w) => w.kind === "reply");
  assert.deepEqual(
    liveReplies.map((w) => w.who).sort(),
    ["cos", "lead:gamma"],
    "only <= 24 h unanswered waits are live",
  );
  assert.ok(
    liveReplies.every((w) => !(w.label ?? "").includes("**")),
    "live wait labels never contain raw markdown **",
  );
  assert.ok(
    hist.deps.filter((d) => d.kind === "reply").every((d) => !d.label.includes("**")),
    "history deps never contain raw markdown **",
  );
  assert.equal(
    hist.deps.filter((d) => d.kind === "reply").length,
    2,
    "projectHistory deps match the live reply waits",
  );

  const stale = sum.staleWaits ?? [];
  assert.equal(stale.length, 2, "one folded wait to beta and one >7d wait to gamma");
  assert.equal(stale.find((w) => w.who === "lead:beta")?.expired, false);
  assert.equal(stale.find((w) => w.who === "lead:gamma")?.expired, true);
  assert.ok(!stale.some((w) => w.id === ansMsg.id), "answered wait is dropped from staleWaits too");
  assert.ok(!stale.some((w) => w.label.includes("**")), "stale wait labels strip markdown");

  const folded = foldStaleWaits(stale, "Ada");
  assert.equal(folded.visible.length, 1, "only recipients with 24h-7d waits show on the page");
  assert.equal(folded.visible[0]!.who, "lead:beta");
  assert.equal(folded.visible[0]!.summary, "1 older message to the beta lead, no reply");
  assert.equal(folded.expiredOnly.length, 1, ">7d-only recipient leaves the page into expiredOnly");
  assert.equal(folded.expiredOnly[0]!.who, "lead:gamma");
  void fresh;
});

test("stale waits to the same recipient combine folded and >7d items inside one folded line", () => {
  const stale = [
    { id: "i-1", who: "lead:kite-app", label: "First", since: T0 - 2 * DAY, expired: false },
    { id: "i-2", who: "lead:kite-app", label: "Second", since: T0 - 10 * DAY, expired: true },
    { id: "i-3", who: "cos", label: "Third", since: T0 - 3 * DAY, expired: false },
  ];
  const folded = foldStaleWaits(stale, "Ada");
  assert.equal(folded.visible.length, 2);
  const kite = folded.visible.find((g) => g.who === "lead:kite-app")!;
  assert.equal(kite.summary, "2 older messages to the kite-app lead, no reply");
  assert.equal(kite.items.length, 2, ">7d item stays readable inside the recipient's folded line");
  const cos = folded.visible.find((g) => g.who === "cos")!;
  assert.equal(cos.summary, "1 older message to Ada, no reply");
  assert.equal(folded.expiredOnly.length, 0);
});

test("markdown is stripped cleanly and never shown raw", () => {
  assert.equal(stripMarkdown("**A correction, FYI:** v2026-11-27-3"), "A correction, FYI: v2026-11-27-3");
  assert.equal(stripMarkdown("**Agreed: merge-manager confirms no hea…"), "Agreed: merge-manager confirms no hea…");
  assert.equal(stripMarkdown("Run `npm test` on [PR #42](https://example.com/pull/42)"), "Run npm test on PR #42");
  assert.equal(stripMarkdown("## Heading with ~~old~~ *new* text"), "Heading with old new text");
  assert.equal(stripMarkdown("factor_count 0 and 2 * 3 = 6"), "factor_count 0 and 2 * 3 = 6");
  const line = waitLine(mkWait({ who: "lead:kite-app", label: "**Build 2:** ready" }), T0, "CoS");
  assert.equal(line.text, "a reply from the kite-app lead: Build 2: ready");
  assert.ok(!line.text.includes("**"));
  assert.equal(
    waitLine(mkWait({ who: "thread:preview-env:8", label: "**Check** logs" }), T0, "CoS").text,
    "a reply from thread 8: Check logs",
  );
  assert.equal(
    waitLine(mkWait({ kind: "dead", who: "lead:merge-manager" }), T0, "CoS").text,
    "an undelivered message to the merge-manager lead",
  );
  assert.equal(
    waitLine(mkWait({ kind: "lead", who: "merge-manager", label: "Grade check" }), T0, "CoS").text,
    "the merge-manager lead: Grade check",
  );
});

test("cosRef and cosModifier put 'the' on role words and bare names on names, everywhere", () => {
  assert.equal(cosRef("CoS"), "the CoS");
  assert.equal(cosRef("Chief of Staff"), "the Chief of Staff");
  assert.equal(cosRef("Chief"), "the Chief");
  assert.equal(cosRef("Steward"), "the Steward");
  assert.equal(cosRef("Head of Ops"), "the Head of Ops");
  assert.equal(cosRef("the CoS"), "the CoS");
  assert.equal(cosRef(""), "the Chief of Staff");
  assert.equal(cosRef("Ada"), "Ada");
  assert.equal(cosRef("Jarvis"), "Jarvis");
  assert.equal(cosRef("My Chief"), "My Chief");

  assert.equal(cosModifier("CoS"), "a CoS");
  assert.equal(cosModifier("Chief of Staff"), "a Chief of Staff");
  assert.equal(cosModifier("Assistant"), "an Assistant");
  assert.equal(cosModifier("Ada"), "Ada's");
  assert.equal(cosModifier("Jarvis"), "Jarvis's");

  assert.equal(waitLine(mkWait({ who: "cos", label: "ping" }), T0, "Ada").text, "a reply from Ada: ping");
  assert.equal(waitLine(mkWait({ who: "cos", label: "ping" }), T0, "CoS").text, "a reply from the CoS: ping");
  assert.equal(waitLine(mkWait({ kind: "cos-card", label: "triage" }), T0, "Ada").text, "Ada: triage");
  assert.equal(waitLine(mkWait({ kind: "dead", who: "cos" }), T0, "Ada").text, "an undelivered message to Ada");
  assert.deepEqual(
    directState({ id: "i-1", text: "hi", at: T0, followUp: null, state: "dead", outcome: null, note: null, answeredAt: null }, "Ada"),
    { word: "no ack · with Ada", dead: true },
  );
  assert.deepEqual(
    directState({ id: "i-1", text: "hi", at: T0, followUp: null, state: "dead", outcome: null, note: null, answeredAt: null }, "Chief"),
    { word: "no ack · with the Chief", dead: true },
  );

  for (const f of ["app/command-center.ts", "app/direct-line.tsx", "app/work-board-panel.tsx", "app/projects.tsx"]) {
    const src = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /the \$\{(?:cos|cosTitle)\b/, `${f} must use cosRef instead of 'the \${cos}'`);
  }
});

test("receipts, notices, and dead messages from recipient after ack do not mark a reply wait answered", () => {
  const s = setup();
  const w1 = s.e.register("T-w1", "thread", "alpha", "T-a");
  s.e.setStatus("T-w1", "idle");

  // Beta sends alpha an earlier message so beta can later ack something else, OR alpha sends beta a message
  const msg = s.e.send(s.a, "lead:beta", "Need your sign-off on release", null, null, { needsReply: true });
  s.advance(HOUR);
  // Beta reads and acks its digest (setting inbox_entries.acked_at on msg), without closing msg
  const page = s.e.batch.read(s.b);
  assert.ok(page.cursor);
  s.e.batch.ack(s.b, page.cursor);
  s.advance(60_000);

  // Engine writes a notice (e.g. acknote receipt) from beta -> alpha
  s.db
    .prepare(
      `INSERT INTO items (id, recipient, sender, kind, ref, body, send_key, needs_ack, state, attempts, created_at)
       VALUES ('i-acknote1', 'lead:alpha', 'lead:beta', 'notice', NULL, 'Acked something else', 'acknote:other', 0, 'delivered', 0, ?)`,
    )
    .run(s.now());
  // And a dead message from beta -> alpha
  s.db
    .prepare(
      `INSERT INTO items (id, recipient, sender, kind, ref, body, send_key, needs_ack, state, attempts, created_at)
       VALUES ('i-deadmsg', 'lead:alpha', 'lead:beta', 'message', NULL, 'Never delivered', NULL, 1, 'dead', 2, ?)`,
    )
    .run(s.now());
  // And a message with an acknote send_key
  s.db
    .prepare(
      `INSERT INTO items (id, recipient, sender, kind, ref, body, send_key, needs_ack, state, attempts, created_at)
       VALUES ('i-ackmsg', 'lead:alpha', 'lead:beta', 'message', NULL, 'Receipt', 'acknote:x', 0, 'closed', 0, ?)`,
    )
    .run(s.now());

  const sum = s.e.projectSummaries().get("alpha")!;
  assert.ok(
    sum.waits.some((w) => w.kind === "reply" && w.ref === msg.id),
    "wait stays live after notices, acknote receipts, and dead messages",
  );
  assert.ok(
    s.e.projectHistory("alpha").deps.some((d) => d.kind === "reply" && d.ref === msg.id),
    "history dep stays live too",
  );

  // Also test thread report (non-message item from thread -> lead) does not answer lead's message to thread
  const toThread = s.e.send(s.a, "thread:alpha:1", "Please check the flaky test", null, null, { needsReply: true });
  s.advance(60_000);
  const tPage = s.e.batch.read(w1);
  assert.ok(tPage.cursor);
  s.e.batch.ack(w1, tPage.cursor);
  s.advance(60_000);
  s.e.report(w1, "Unrelated work done", "details", null);
  assert.ok(
    s.e.projectHistory("alpha").deps.some((d) => d.kind === "reply" && d.ref === toThread.id),
    "thread report notice does not silently clear lead's unanswered message to thread",
  );

  // Now beta sends a real non-dead message back to alpha -> clears msg!
  s.advance(60_000);
  s.e.send(s.b, "lead:alpha", "Signed off!", null);
  assert.ok(
    !s.e.projectSummaries().get("alpha")!.waits.some((w) => w.ref === msg.id),
    "real message after ack answers the wait",
  );
});

test("a lead status i- wait clears when answered/closed and folds to staleWaits after 24 h", () => {
  const s = setup();
  const m1 = s.e.send(s.a, "lead:beta", "Need grade 1", null, null, { needsReply: true });
  const m2 = s.e.send(s.a, "lead:gamma", "Need grade 2", null, null, { needsReply: true });
  s.e.publishStatus(
    s.a,
    statusParams.parse({
      goal: "Ship",
      steps: [{ title: "Deploy", state: "current" }],
      waiting_on: [
        { kind: "lead", ref: m1.id, who: "beta", label: "Beta's grade" },
        { kind: "lead", ref: m2.id, who: "gamma", label: "Gamma's grade" },
      ],
    }),
  );

  // Initially both are live lead waits
  assert.deepEqual(
    s.e.projectSummaries().get("alpha")!.waits.map((w) => w.ref).sort(),
    [m1.id, m2.id].sort(),
  );

  // Beta acks and replies -> m1 clears and marks status out of date
  s.advance(HOUR);
  const bPage = s.e.batch.read(s.b);
  assert.ok(bPage.cursor);
  s.e.batch.ack(s.b, bPage.cursor);
  s.e.send(s.b, "lead:alpha", "Grade is green", null);
  const afterAns = s.e.projectSummaries().get("alpha")!;
  assert.ok(!afterAns.waits.some((w) => w.ref === m1.id), "answered i- wait clears from lead waits");
  assert.ok(!(afterAns.staleWaits ?? []).some((w) => w.id === m1.id), "answered i- wait does not enter staleWaits");
  assert.equal(afterAns.statusOutOfDate, true);

  // Advance 25 h -> gamma's unanswered i- wait leaves live waits and folds into staleWaits
  s.advance(25 * HOUR);
  const afterFold = s.e.projectSummaries().get("alpha")!;
  assert.ok(!afterFold.waits.some((w) => w.ref === m2.id), "25 h i- wait leaves live waits");
  assert.ok(
    (afterFold.staleWaits ?? []).some((w) => w.id === m2.id && !w.expired),
    "25 h i- wait is carried by staleWaits",
  );

  // Advance past 7 d -> marked expired in staleWaits
  s.advance(7 * DAY);
  const afterExp = s.e.projectSummaries().get("alpha")!;
  assert.ok(!afterExp.waits.some((w) => w.ref === m2.id));
  assert.ok((afterExp.staleWaits ?? []).some((w) => w.id === m2.id && w.expired));
});

test("internal reply waits (thread <-> lead) over 24 h fold into staleWaits instead of disappearing", () => {
  const s = setup();
  const w1 = s.e.register("T-w1", "thread", "alpha", "T-a");
  s.e.setStatus("T-w1", "idle");

  const threadAsk = s.e.send(w1, "lead:alpha", "Should I rebase?", null, null, { needsReply: true });
  const leadPing = s.e.send(s.a, "thread:alpha:1", "Status on the fix?", null, null, { needsReply: true });

  // At 12 h: live in history.deps, not in summary.waits (internal), not in staleWaits
  s.advance(12 * HOUR);
  assert.equal(s.e.projectHistory("alpha").deps.filter((d) => d.kind === "reply").length, 2);
  assert.equal(s.e.projectSummaries().get("alpha")!.waits.length, 0);

  // At 25 h: leaves deps, lands in staleWaits so the detail page folds them instead of dropping them
  s.advance(13 * HOUR);
  assert.equal(s.e.projectHistory("alpha").deps.filter((d) => d.kind === "reply").length, 0);
  const stale = s.e.projectSummaries().get("alpha")!.staleWaits ?? [];
  assert.deepEqual(
    stale.map((w) => w.id).sort(),
    [threadAsk.id, leadPing.id].sort(),
    "both internal waits reach staleWaits after 24 h",
  );
  const folded = foldStaleWaits(stale, "CoS");
  assert.ok(folded.visible.some((g) => g.summary.includes("thread 1")));
  assert.ok(folded.visible.some((g) => g.summary.includes("the alpha lead")));
  assert.equal(s.e.projectSummaries().get("alpha")!.motion, "quiet", "stale internal waits do not flip motion to waiting");

  // Retiring thread 1 drops leadPing (reply owed by retired internal agent never comes)
  s.e.retire("T-w1");
  const afterRetire = s.e.projectSummaries().get("alpha")!.staleWaits ?? [];
  assert.ok(!afterRetire.some((w) => w.id === leadPing.id), "wait on retired internal thread drops");
  assert.ok(afterRetire.some((w) => w.id === threadAsk.id), "wait on live lead stays");
});
