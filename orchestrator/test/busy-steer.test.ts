// An agent in one long turn gets no inbox wake until the turn ends, so an urgent GO can wait as long as the turn runs.
// Once a turn has run inboxSteerAfterMs, actionable mail from the agent's lead, the CoS or the owner steers one line into
// it, saying to call orch_inbox. The full digest still waits for idle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Engine, type DeliverResult } from "../core/engine.ts";
import { NUDGE_RE, nudgeText } from "../core/batch-inbox.ts";
import type { Item } from "../core/model.ts";

const STEER = 180_000;

function setup(settings: Record<string, unknown> = {}) {
  const clock = { t: 1_000_000 };
  const sent: { threadId: string; text: string; item: Item }[] = [];
  let delivery: (item: Item) => Promise<DeliverResult> = async () => ({ delivery: "sent" });
  const ports = {
    now: () => clock.t,
    deliver: async (threadId: string, text: string, item: Item) => {
      sent.push({ threadId, text, item });
      return delivery(item);
    },
    mirror: () => {},
    changed: () => {},
    log: () => {},
  };
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, ports, { batchInbox: true, inboxDebounceMs: 2000, resendMs: 10_000, inboxGapMs: 0, inboxSteerAfterMs: STEER, ...settings });
  const cos = e.register("T-cos", "cos", null);
  const lead = e.register("T-lead", "lead", "demo");
  const other = e.register("T-other", "lead", "other");
  const worker = e.register("T-w", "thread", "demo");
  for (const a of [cos, lead, other, worker]) e.setStatus(a.threadId, "idle");
  const nudges = (threadId?: string) => sent.filter((x) => x.item.id.startsWith("nudge:") && (!threadId || x.threadId === threadId));
  const wakes = (threadId?: string) => sent.filter((x) => x.item.id.startsWith("wake:") && (!threadId || x.threadId === threadId));
  /** Flushes with the clock moved by ms each step, as the wake timer and tool calls do. */
  const run = async (ms: number) => {
    clock.t += ms;
    await e.flush();
    await e.batch.nudgesSettled();
  };
  return { db, e, cos, lead, other, worker, clock, sent, nudges, wakes, run, delivery: (f: typeof delivery) => (delivery = f) };
}

test("a turn past the threshold gets one steered line naming the count and senders; before it, nothing", async () => {
  const s = setup();
  s.e.setStatus(s.worker.threadId, "active");
  await s.run(60_000);
  s.e.send(s.lead, s.worker.address, "GO for the deploy", null, null, { severity: "ACTION" });
  await s.run(0);
  await s.run(STEER - 60_000 - 1);
  assert.equal(s.nudges().length, 0, "the turn is one millisecond short of the threshold");
  assert.equal(s.wakes().length, 0, "a busy thread gets no wake");
  await s.run(1);
  assert.equal(s.nudges().length, 1);
  const n = s.nudges()[0]!;
  assert.equal(n.threadId, s.worker.threadId);
  assert.equal(n.text, "[orchestrator] 1 actionable item waiting (lead:demo): call orch_inbox now.");
  assert.match(n.text, NUDGE_RE);
  assert.doesNotMatch(n.text, /^\[orchestrator\] Inbox wake \S+\./, "a nudge never looks like a wake: a move drops wakes by that shape");
  assert.ok(!n.text.includes("GO for the deploy"), "no digest body");
  assert.ok(!/cursor|through=/.test(n.text), "no cursor: the read that follows is orch_inbox's");
  assert.equal(n.item.kind, "notice");
  assert.equal(n.item.sender, "orchestrator");
});

test("at most one nudge per wake token, also under concurrent flushes; new mail after an ack gets its own", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "one", null, null, { severity: "ACTION" });
  await s.run(STEER);
  await Promise.all([s.e.flush(), s.e.flush()]);
  await s.e.batch.nudgesSettled();
  s.e.send(s.cos, s.lead.address, "two", null, null, { severity: "ACTION" });
  await s.run(60_000);
  await s.run(10 * 60_000);
  assert.equal(s.nudges(s.lead.threadId).length, 1, "one per token, however long the turn and however much more mail");
  const r = s.e.batch.read(s.lead);
  s.e.batch.ack(s.lead, r.cursor!);
  s.e.send(s.cos, s.lead.address, "three", null, null, { severity: "ACTION" });
  await s.run(0);
  assert.equal(s.nudges(s.lead.threadId).length, 2, "a new wake token, still mid-turn past the threshold: one more");
  assert.equal(s.nudges(s.lead.threadId)[1]!.text, "[orchestrator] 1 actionable item waiting (cos): call orch_inbox now.");
});

test("a turn its own digest started is not nudged about that digest, and a GO later in the turn still is", async () => {
  const s = setup();
  s.e.send(s.cos, s.lead.address, "the plan", null, null, { severity: "ACTION" });
  await s.run(0);
  await s.run(2000);
  assert.equal(s.wakes(s.lead.threadId).length, 1, "the idle lead gets its digest");
  s.e.setStatus(s.lead.threadId, "active");
  await s.run(STEER);
  await s.run(60_000);
  assert.equal(s.nudges().length, 0, "the turn already holds that mail");
  s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  await s.run(0);
  assert.equal(s.nudges().length, 1, "the token's one nudge was not spent on the digest");
  assert.equal(s.nudges()[0]!.text, "[orchestrator] 1 actionable item waiting (cos): call orch_inbox now.", "counts only the GO");
});

test("a nudge bb queued is the plugin's own: a move never forwards it as mail", async () => {
  const s = setup();
  s.delivery(async (it) => (it.id.startsWith("nudge:") ? { delivery: "queued", queuedMessageId: "q-nudge" } : { delivery: "sent" }));
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  await s.run(STEER);
  assert.equal(s.nudges().length, 1);
  assert.deepEqual(s.e.batch.queuedOn(s.lead.threadId), ["q-nudge"]);
});

test("the owner's Resend gives the wake a new token, and with it a new nudge", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  await s.run(STEER);
  assert.equal(s.nudges().length, 1);
  s.e.batch.retry(s.lead.address);
  await s.run(0);
  assert.equal(s.nudges().length, 1, "a pending wake that has not gone is not resent");
  s.e.setStatus(s.lead.threadId, "idle");
  await s.run(2000);
  s.e.setStatus(s.lead.threadId, "active");
  await s.run(STEER);
  assert.equal(s.nudges().length, 1, "the digest went: this turn holds the GO");
  s.e.batch.retry(s.lead.address);
  await s.run(0);
  assert.equal(s.nudges().length, 2, "a new token: its one nudge");
});

test("INFO-only mail never nudges; needs-reply and due INFO do", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "FYI", null, null, { severity: "INFO" });
  await s.run(STEER);
  await s.run(60_000);
  assert.equal(s.nudges().length, 0);
  s.e.send(s.cos, s.lead.address, "FYI with a deadline", null, null, { severity: "INFO", dueAt: s.clock.t + 1000 });
  await s.run(0);
  assert.equal(s.nudges().length, 0, "not yet due");
  await s.run(1000);
  assert.equal(s.nudges().length, 1, "due makes it actionable");
});

test("INFO from a qualifying sender does not make another sender's ACTION a nudge", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "FYI", null, null, { severity: "INFO" });
  s.e.send(s.other, s.lead.address, "a peer lead's ask", null, null, { severity: "ACTION" });
  await s.run(STEER);
  await s.run(60_000);
  assert.equal(s.nudges().length, 0);
});

test("only mail from the agent's lead, the CoS or the owner counts", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.other, s.lead.address, "a peer lead's ask", null, null, { severity: "ACTION" });
  await s.run(STEER);
  await s.run(60_000);
  assert.equal(s.nudges(s.lead.threadId).length, 0, "another lead is not this lead's lead");
  s.e.ownerMessage("demo", "ship it");
  await s.run(0);
  assert.equal(s.nudges(s.lead.threadId).length, 1);
  assert.equal(s.nudges(s.lead.threadId)[0]!.text, "[orchestrator] 1 actionable item waiting (the owner): call orch_inbox now.", "counts only what qualifies; the owner by name, never 'person'");
});

test("the owner is named by the ownerName setting", async () => {
  const s = setup({ owner: "Sam" });
  s.e.setStatus(s.lead.threadId, "active");
  s.e.ownerMessage("demo", "ship it");
  s.e.send(s.cos, s.lead.address, "and this", null, null, { severity: "ACTION" });
  await s.run(STEER);
  assert.equal(s.nudges()[0]!.text, "[orchestrator] 2 actionable items waiting (Sam, cos): call orch_inbox now.");
});

test("the idle path is unchanged: after a nudge, idle still brings the full digest at its debounce, gap and token as before", async () => {
  const s = setup({ inboxGapMs: 120_000 });
  s.e.setStatus(s.lead.threadId, "active");
  const m = s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  await s.run(STEER);
  assert.equal(s.nudges().length, 1);
  const token = s.e.batch.wakes()[0]!.token;
  const before = s.e.batch.wakes()[0]!;
  assert.equal(before.state, "pending");
  assert.equal(before.attempts, 0, "the nudge spends no wake attempt");
  s.e.setStatus(s.lead.threadId, "idle");
  await s.run(0);
  assert.equal(s.wakes().length, 0, "still inside its debounce");
  await s.run(2000);
  assert.equal(s.wakes().length, 1, "the wake goes at its debounce: the nudge is not a wake for the lead's gap");
  const w = s.wakes()[0]!;
  assert.equal(w.item.id, `wake:${token}`, "the same token");
  assert.match(w.text, new RegExp(`^\\[orchestrator\\] Inbox wake ${token}\\. This is your digest`));
  assert.ok(w.text.includes(m.id) && w.text.includes("GO"), "the full digest");
  assert.equal(s.e.batch.wakes()[0]!.attempts, 1);
});

test("a stopped, held-project or fenced agent is never nudged; a held delivery leaves the nudge unspent", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  s.e.setHold("demo", true);
  await s.run(STEER);
  assert.equal(s.nudges().length, 0, "held project");
  s.e.setHold("demo", false);
  s.e.fence(s.lead.threadId);
  await s.run(1000);
  assert.equal(s.nudges().length, 0, "fenced by a move");
  s.e.unfence(s.lead.threadId);
  for (const status of ["starting", "pending"]) {
    s.e.setStatus(s.lead.threadId, status);
    await s.run(1000);
    assert.equal(s.nudges().length, 0, `only a turn under way is nudged, not ${status}`);
  }
  s.e.setStatus(s.lead.threadId, "stopped");
  await s.run(1000);
  assert.equal(s.nudges().length, 0, "stopped");
  s.e.setStatus(s.lead.threadId, "active");
  s.delivery(async (it) => (it.id.startsWith("nudge:") ? { delivery: "held", why: "archived" } : { delivery: "sent" }));
  await s.run(STEER);
  assert.equal(s.nudges().length, 1, "bb's deliver held it (stopped or archived there)");
  assert.equal(s.e.batch.wakes()[0]!.nudged_at, null, "a held nudge does not count as the token's one");
  s.delivery(async () => ({ delivery: "sent" }));
  await s.run(1000);
  assert.equal(s.nudges().length, 2);
  assert.notEqual(s.e.batch.wakes()[0]!.nudged_at, null, "the CoS sees the nudge on the wake row (orch_inbox wakes)");
});

test("the setting at 0 turns it off", async () => {
  const s = setup({ inboxSteerAfterMs: 0 });
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  await s.run(STEER);
  await s.run(60 * 60_000);
  assert.equal(s.nudges().length, 0);
});

test("the wake timer fires when a turn reaches the threshold, and the nudge is logged apart from wakes", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  const activeAt = s.clock.t;
  s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  await s.run(0);
  await s.run(5000);
  assert.equal(s.e.nextWakeAt(), activeAt + STEER, "the pending wake is past due, so only the threshold can bring the next flush");
  await s.run(activeAt + STEER - s.clock.t);
  assert.equal(s.nudges().length, 1);
  assert.equal(s.e.nextWakeAt(), null, "nudged: nothing more to time");
  const log = s.db.prepare(`SELECT recipient, delivery, actionable FROM inbox_wake_log`).all();
  assert.deepEqual(log.map((r) => ({ ...r })), [{ recipient: "lead:demo", delivery: "nudged", actionable: 1 }]);
});

test("a steer bb is slow to take never holds up another agent's idle digest in the same flush", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  s.e.send(s.lead, s.other.address, "for the idle lead", null, null, { severity: "ACTION" });
  await s.run(0);
  s.delivery((it) => (it.id.startsWith("nudge:") ? new Promise<DeliverResult>(() => {}) : Promise.resolve({ delivery: "sent" })));
  s.clock.t += STEER;
  const done = await Promise.race([s.e.flush().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 500))]);
  assert.ok(done, "the flush ends while the steer still waits on bb");
  assert.equal(s.nudges(s.lead.threadId).length, 1);
  assert.equal(s.wakes(s.other.threadId).length, 1, "the idle lead's digest went");
  await s.e.flush();
  assert.equal(s.nudges(s.lead.threadId).length, 1, "the claim holds while the first is still on its way");
});

test("a threshold crossed while a flush waits on a slow delivery is caught in that flush", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  s.e.send(s.lead, "cos", "for the idle CoS", null, null, { severity: "ACTION" });
  await s.run(0);
  s.delivery(async (it) => {
    if (it.id.startsWith("wake:")) s.clock.t += STEER;
    return { delivery: "sent" };
  });
  await s.run(2000);
  assert.equal(s.wakes(s.cos.threadId).length, 1, "the slow wake went, after the lead was looked at");
  assert.equal(s.nudges(s.lead.threadId).length, 1, "and the threshold it crossed was not lost");
});

test("a threshold crossed after a flush looked and before the timer was armed gets one catch-up flush", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  await s.run(0);
  s.clock.t += STEER + 5000;
  assert.equal(s.e.nextWakeAt(), s.clock.t + 1, "due already: the timer fires at once instead of never");
  await s.run(1);
  assert.equal(s.nudges().length, 1);
  assert.equal(s.e.nextWakeAt(), null);
});

test("just before bb gets it, a nudge is checked again: still mid-turn, unheld, unfenced, mail still waiting", async () => {
  const s = setup();
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "GO", null, null, { severity: "ACTION" });
  await s.run(STEER);
  const token = s.e.batch.wakes()[0]!.token;
  assert.equal(s.e.nudgeDue(s.lead.threadId, token), true);
  s.e.setHold("demo", true);
  assert.equal(s.e.nudgeDue(s.lead.threadId, token), false, "held");
  s.e.setHold("demo", false);
  s.e.fence(s.lead.threadId);
  assert.equal(s.e.nudgeDue(s.lead.threadId, token), false, "fenced");
  s.e.unfence(s.lead.threadId);
  assert.equal(s.e.nudgeDue(s.lead.threadId, "another-token"), false, "a token no longer the wake's");
  s.e.setStatus(s.lead.threadId, "stopped");
  assert.equal(s.e.nudgeDue(s.lead.threadId, token), false, "stopped");
  s.e.setStatus(s.lead.threadId, "active");
  s.e.batch.ack(s.lead, s.e.batch.read(s.lead).cursor!);
  assert.equal(s.e.nudgeDue(s.lead.threadId, token), false, "the mail was acked meanwhile");
});

test("a queued nudge leaves queuedOn once bb dispatches or cancels it, and its log row stays", async () => {
  const s = setup();
  let n = 0;
  s.delivery(async (it) => (it.id.startsWith("nudge:") ? { delivery: "queued", queuedMessageId: `q-${++n}` } : { delivery: "sent" }));
  s.e.setStatus(s.lead.threadId, "active");
  s.e.send(s.cos, s.lead.address, "one", null, null, { severity: "ACTION" });
  await s.run(STEER);
  s.e.batch.ack(s.lead, s.e.batch.read(s.lead).cursor!);
  s.e.send(s.cos, s.lead.address, "two", null, null, { severity: "ACTION" });
  await s.run(0);
  assert.deepEqual(s.e.batch.queuedOn(s.lead.threadId).sort(), ["q-1", "q-2"]);
  s.e.batch.dispatched("q-1");
  s.e.batch.cancelled("q-2");
  assert.deepEqual(s.e.batch.queuedOn(s.lead.threadId), []);
  assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM inbox_wake_log WHERE delivery='nudged'`).get() as { n: number }).n, 2);
});

test("nudgeText pluralises and never takes the inbox wake's shape", () => {
  assert.equal(nudgeText(1, ["cos"]), "[orchestrator] 1 actionable item waiting (cos): call orch_inbox now.");
  assert.equal(nudgeText(2, ["lead:demo", "cos"]), "[orchestrator] 2 actionable items waiting (lead:demo, cos): call orch_inbox now.");
  for (const t of [nudgeText(1, ["cos"]), nudgeText(3, ["the owner", "cos"])]) {
    assert.match(t, NUDGE_RE);
    assert.doesNotMatch(t, /^\[orchestrator\] Inbox wake \S+\./);
  }
  assert.doesNotMatch("[orchestrator] Inbox wake abc. Actionable unread mail is waiting.", NUDGE_RE);
});
