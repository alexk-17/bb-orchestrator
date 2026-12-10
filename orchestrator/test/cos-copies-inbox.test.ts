import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine, type DeliverResult } from "../core/engine.ts";
import type { Agent, Item } from "../core/model.ts";

const T0 = Date.parse("2026-12-01T12:00:00Z");

function setup() {
  const clock = { t: T0 };
  const sent: { threadId: string; text: string; item: Item; at: number }[] = [];
  const db = new DatabaseSync(":memory:");
  const e = new Engine(
    db as never,
    {
      now: () => clock.t,
      deliver: async (threadId: string, text: string, item: Item): Promise<DeliverResult> => {
        sent.push({ threadId, text, item, at: clock.t });
        return { delivery: "sent" };
      },
      mirror: () => {},
      changed: () => {},
      log: () => {},
    },
    { owner: "Robin", batchInbox: true, inboxDebounceMs: 2000, resendMs: 600_000, inboxGapMs: 0 },
  );
  const cos = e.register("T-cos", "cos", null);
  const alpha = e.register("T-a", "lead", "alpha");
  const beta = e.register("T-b", "lead", "beta");
  const gamma = e.register("T-g", "lead", "gamma");
  for (const a of [cos, alpha, beta, gamma]) e.setStatus(a.threadId, "idle");
  const step = async (ms = 2000) => {
    await e.flush();
    clock.t += ms;
    await e.flush();
  };
  const wakesOf = (a: Agent) => sent.filter((x) => x.threadId === a.threadId && x.item.id.startsWith("wake:"));
  const cursorOf = (text: string) => text.match(/through="([0-9a-f]{64})"/)?.[1] ?? null;
  return { db, e, clock, sent, cos, alpha, beta, gamma, step, wakesOf, cursorOf };
}

test("lead-to-lead copies never wake the CoS alone and collapse into one line per conversation when the CoS wakes for something else", async () => {
  const s = setup();
  const bodyA = "Detailed alpha-to-beta design notes: " + "A".repeat(1200);
  const bodyB = "Detailed beta-to-alpha reply notes: " + "B".repeat(1200);
  const bodyG = "Detailed gamma-to-alpha update: " + "G".repeat(1200);

  s.e.send(s.alpha, s.beta.address, bodyA, null, null, { severity: "ACTION" });
  s.e.send(s.beta, s.alpha.address, bodyB, null, null, { severity: "ACTION" });
  s.e.send(s.alpha, s.beta.address, bodyA + " #2", null, null, { severity: "ACTION" });
  s.e.send(s.gamma, s.alpha.address, bodyG, null, null, { severity: "ACTION" });

  // Even past the 60-minute low window, lead-to-lead copies do not wake the CoS.
  await s.step(120 * 60_000);
  assert.equal(s.wakesOf(s.cos).length, 0, "lead-to-lead copies never trigger a CoS wake");

  // When the CoS wakes for a real high-urgency item, copies ride as one line per conversation.
  const ask = s.e.ask(s.alpha, { title: "Approve deploy?", question: "Approve deploy?", options: [{ label: "Yes" }, { label: "No" }] });
  await s.step(2000);
  assert.equal(s.wakesOf(s.cos).length, 1);
  const digest = s.wakesOf(s.cos)[0]!.text;
  assert.match(digest, /Approve deploy\?/, "high-urgency decision is kept in full");
  assert.match(digest, /copy from lead:alpha <-> lead:beta: 3 copies \(i-[a-f0-9]+, i-[a-f0-9]+, i-[a-f0-9]+\); low — orch_inbox\(id="i-[a-f0-9]+"\)/, "both directions collapse to one line listing every covered id");
  assert.match(digest, /copy from lead:alpha <-> lead:gamma: 1 copy; low — orch_inbox\(id="i-[a-f0-9]+"\)/, "separate conversation gets one line");
  assert.ok(!digest.includes("A".repeat(200)), "copy bodies are excluded from CoS wake digest");
  assert.ok(!digest.includes("B".repeat(200)));

  // Every copy remains readable in full by id.
  const copies = s.e.items(100).filter((i) => i.recipient === "cos" && i.kind === "copy");
  assert.equal(copies.length, 4);
  for (const c of copies) {
    assert.ok(s.e.readItem(s.cos, c.id).includes(c.body), `copy ${c.id} readable in full via orch_inbox(id)`);
  }

  // Cursor ack closes all copies and the decision entry cleanly.
  const cursor = s.cursorOf(digest)!;
  assert.equal(s.e.batch.ack(s.cos, cursor), 5);
  assert.equal(s.e.batch.read(s.cos).count, 0);
  void ask;
});

test("orch_inbox listing shrinks low items to one line while never cutting high items, and orch_inbox(id) returns full text", () => {
  const s = setup();
  const longLow = "Low-priority status dump: " + "L".repeat(2000);
  const longHigh = "High-priority action spec: " + "H".repeat(2000);
  const lowItem = s.e.send(s.alpha, s.beta.address, longLow, null);
  const highItem = s.e.send(s.alpha, s.beta.address, longHigh, null, null, { severity: "ACTION" });

  const listing = s.e.batch.read(s.beta);
  assert.equal(listing.count, 2);
  assert.ok(listing.text.includes(longHigh), "high item text is never cut in orch_inbox listing");
  assert.ok(!listing.text.includes("L".repeat(200)), "low item is one line in orch_inbox listing");
  assert.ok(listing.text.includes(`orch_inbox(id="${lowItem.id}")`), "low item points to orch_inbox(id)");
  assert.ok(s.e.readItem(s.beta, lowItem.id).includes(longLow), "orch_inbox(id) returns full low item text");
  assert.ok(s.e.readItem(s.beta, highItem.id).includes(longHigh), "orch_inbox(id) returns full high item text");

  // Non-batch recovery listing (engine.inbox) also preserves high text and shrinks low text.
  const rec = s.e.inbox(s.beta).text;
  assert.ok(rec.includes(longHigh), "recovery inbox never cuts high item text");
  assert.ok(!rec.includes("L".repeat(200)), "recovery inbox shrinks low item to one line");
});

test("fix 2: decision-bearing copies and owner direct-message copies to CoS are always high and never collapse, and collapsed lines list every covered id", async () => {
  const s = setup();
  // 1) Collapsed lead-to-lead copies must list EVERY covered item id
  s.e.send(s.alpha, s.beta.address, "Lead note 1", null, null, { severity: "ACTION" });
  s.e.send(s.beta, s.alpha.address, "Lead note 2", null, null, { severity: "ACTION" });
  s.e.send(s.alpha, s.beta.address, "Lead note 3", null, null, { severity: "ACTION" });
  const leadCopies = s.e.items(100).filter((i) => i.recipient === "cos" && i.kind === "copy");
  assert.equal(leadCopies.length, 3);

  // 2) Owner direct message copy to CoS must wake CoS immediately and NEVER collapse
  s.e.ownerMessage("alpha", "Ship alpha before Friday");
  await s.step(2000);
  assert.equal(s.wakesOf(s.cos).length, 1, "owner direct-message copy must wake CoS immediately");
  const wake1 = s.wakesOf(s.cos)[0]!.text;
  assert.match(wake1, /Ship alpha before Friday/, "owner direct-message copy keeps full text and never collapses");
  for (const c of leadCopies) {
    assert.ok(wake1.includes(c.id), `collapsed lead copy line must disclose covered id ${c.id}`);
  }
  s.e.batch.ack(s.cos, s.cursorOf(wake1)!);

  // 3) Decision-answer copy to CoS (ref=d-...) must wake CoS immediately and NEVER collapse
  const d = s.e.ask(s.alpha, { title: "Pick DB", question: "SQLite or Postgres?", options: [{ label: "SQLite" }, { label: "Postgres" }] });
  const asked = s.e.triageAskPerson(s.cos, d.id, { question: "SQLite or Postgres?", options: [{ label: "SQLite" }, { label: "Postgres" }], allowText: true });
  // Drain the decision.new wake first
  await s.step(2000);
  if (s.wakesOf(s.cos).length > 1) s.e.batch.ack(s.cos, s.cursorOf(s.wakesOf(s.cos).at(-1)!.text)!);
  const beforeCount = s.wakesOf(s.cos).length;

  s.e.personAnswer(asked.id, asked.rev, asked.ask!.options[0]!.id, null, "desktop");
  await s.step(2000);
  assert.equal(s.wakesOf(s.cos).length, beforeCount + 1, "decision-answer copy to CoS must wake immediately");
  const wake2 = s.wakesOf(s.cos).at(-1)!.text;
  assert.match(wake2, /Pick DB/, "decision-answer copy keeps full text");
  assert.doesNotMatch(wake2, /; low —/, "decision-answer copy must not be marked low or collapsed");
});
