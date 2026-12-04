import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { DLQ_WAKE_MS, Engine, type DeliverResult } from "../core/engine.ts";
import type { Item } from "../core/model.ts";

function world(batchInbox: boolean) {
  const db = new DatabaseSync(":memory:");
  const clock = { t: Date.parse("2026-12-02T02:30:00Z") };
  const sent: { threadId: string; item: Item }[] = [];
  const e = new Engine(db as never, {
    now: () => clock.t,
    deliver: async (threadId: string, _text: string, item: Item): Promise<DeliverResult> => {
      sent.push({ threadId, item });
      return { delivery: "sent" };
    },
    mirror: () => {},
    changed: () => {},
    log: () => {},
  }, { batchInbox, inboxDebounceMs: 2000, owner: "Robin" });
  const cos = e.register("T-cos", "cos", null);
  const lead = e.register("T-lead", "lead", "reviews");
  const worker = e.register("T-w", "thread", "reviews", "T-lead");
  for (const t of ["T-cos", "T-lead", "T-w"]) e.setStatus(t, "idle");
  const item = (id: string) => e.items(500).find((i) => i.id === id)!;
  const receiptFor = (id: string) => e.items(500).find((i) => i.sendKey === `acknote:${id}`);
  const entry = (id: string) => (db.prepare(`SELECT acked_at FROM inbox_entries WHERE item_id = ?`).get(id) as { acked_at: number | null } | undefined)?.acked_at;
  const wake = (recipient: string) => (db.prepare(`SELECT state FROM inbox_wakes WHERE recipient = ?`).get(recipient) as { state: string } | undefined)?.state ?? null;
  const pass = async () => {
    clock.t += 3000;
    e.tick();
    await e.flush();
  };
  return { db, e, cos, lead, worker, clock, sent, item, receiptFor, entry, wake, pass };
}

for (const batched of [false, true]) {
  const mode = batched ? "batched" : "unbatched";

  test(`${mode}: an ack receipt queued for a thread that then retires closes, and never reaches the CoS's dead letters`, async () => {
    const w = world(batched);
    const report = w.e.send(w.worker, w.lead.address, "Review posted: 2 must-fix.", null);
    await w.pass();
    w.e.ack(w.lead, report.id, "done", "Relayed to the author.");
    const receipt = w.receiptFor(report.id)!;
    assert.ok(receipt, "precondition: the ack sends the thread a receipt");
    assert.notEqual(receipt.state, "closed", "precondition: the thread hasn't read it yet");
    w.e.retire("T-w");
    await w.pass();
    const after = w.item(receipt.id);
    assert.equal(after.state, "closed", "the receipt closes with its reader gone");
    assert.match(after.note ?? "", /thread:reviews:\d+ has no live agent to read this ack receipt/);
    assert.equal(after.deadAt, null, "it never went through the dead-letter path");
    assert.deepEqual(w.e.deadLetters(), [], "the CoS has nothing to close by hand");
    assert.ok(!w.e.items(500).some((i) => i.recipient === w.lead.address && /never acked/.test(i.body)), "the lead isn't told about a receipt nobody owed");
    if (batched) {
      assert.equal(w.entry(receipt.id), -1, "it leaves the unread as dropped, never as read");
      assert.equal(w.wake(w.worker.address), null, "no wake waits for the retired thread");
    }
  });

  test(`${mode}: retirement closes mail immediately and the hourly check sends one notice per sender`, async () => {
    const w = world(batched);
    const report = w.e.send(w.worker, w.lead.address, "Review posted.", null);
    await w.pass();
    const msg = w.e.send(w.lead, w.worker.address, "Also check the migration.", null);
    const d = w.e.ask(w.worker, { title: "Block the PR?", question: "Request changes or comment only?", options: [{ label: "Request changes" }, { label: "Comment" }] });
    w.e.leadAnswer(w.lead, d.id, null, "1", "block it");
    const answer = w.e.items(500).find((i) => i.kind === "decision.answer" && i.recipient === w.worker.address)!;
    assert.ok(answer, "precondition: the answer is queued for the thread");
    w.db
      .prepare(`INSERT INTO items (id, recipient, sender, kind, body, send_key, needs_ack, state, attempts, created_at) VALUES ('i-owed', ?, ?, 'notice', 'owed', 'acknote:i-x', 1, 'pending', 0, ?)`)
      .run(w.worker.address, w.lead.address, w.clock.t);
    w.db.prepare(`INSERT INTO items (id, recipient, sender, kind, body, needs_ack, state, attempts, created_at)
      VALUES ('i-owner', ?, 'person', 'owner.message', 'Direct message', 1, 'pending', 0, ?)`).run(w.worker.address, w.clock.t);
    w.e.ack(w.lead, report.id, "done", "thanks");
    w.e.retire("T-w");
    const late = w.e.send(w.lead, w.worker.address, "Can you recap the migration?", "recap");
    assert.equal(late.state, "closed");
    assert.equal(w.e.send(w.lead, w.worker.address, "Can you recap the migration?", "recap").id, late.id);
    const closed = [msg.id, answer.id, "i-owed", late.id];
    for (const id of closed) {
      assert.equal(w.item(id).state, "closed");
      assert.equal(w.item(id).outcome, "superseded");
      assert.match(w.item(id).note!, /recipient thread retired/);
    }
    const notices = () => w.e.items(500).filter((i) => i.recipient === w.lead.address && /your letters closed/.test(i.body));
    const wakes = () => w.sent.filter((entry) => entry.threadId === w.lead.threadId && entry.item.id.startsWith("wake:")).length;
    const before = wakes();
    assert.equal(notices().length, 0);
    w.clock.t += DLQ_WAKE_MS;
    w.e.tick();
    await w.e.flush();
    w.e.send(w.lead, w.worker.address, "Second check", null, null, { severity: "INFO" });
    await w.pass();
    assert.deepEqual(w.e.deadLetters(), []);
    assert.equal(w.item("i-owner").state, "pending");
    assert.equal(notices().length, 1);
    assert.match(notices()[0]!.body, /^4 of your letters closed: their recipient threads retired/);
    assert.equal(notices()[0]!.body.split("\n").length, 4);
    assert.equal(w.item(w.receiptFor(report.id)!.id).state, "closed");
    if (batched) {
      assert.equal(wakes(), before + 1);
      w.e.batch.ack(w.lead, w.e.batch.read(w.lead).cursor!);
    }
    w.clock.t += DLQ_WAKE_MS;
    await w.pass();
    assert.equal(notices().length, 2);
    assert.ok(notices().some((i) => /^1 of your letters closed/.test(i.body) && i.body.includes("Second check")));
    if (batched) {
      await w.pass();
      assert.equal(wakes(), before + 1);
      w.e.send(w.lead, w.worker.address, "Please confirm", null, null, { severity: "INFO", needsReply: true });
      w.clock.t += DLQ_WAKE_MS;
      await w.pass();
      await w.pass();
      assert.equal(notices().length, 3);
      assert.equal(wakes(), before + 2);
    }
  });
}

test("an ack after the sender retired sends no receipt at all", async () => {
  const w = world(true);
  const report = w.e.send(w.worker, w.lead.address, "Review posted.", null);
  await w.pass();
  w.e.retire("T-w");
  w.e.ack(w.lead, report.id, "done", "Relayed.");
  await w.pass();
  assert.equal(w.receiptFor(report.id), undefined);
  assert.deepEqual(w.e.deadLetters(), []);
});
