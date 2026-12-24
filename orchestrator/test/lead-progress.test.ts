import assert from "node:assert/strict";
import { test } from "node:test";
import type { Projects, DirectLine } from "../contract.ts";
import { awaitingReply, FRESH_FOR, leadProgress } from "../app/lead-progress.ts";

const now = 1740000000000;
function project(at = "Run processed 640/1000 cases", age = 0): Projects[number] {
  return {
    slug: "eval", lead: { threadId: "one" }, status: {
      updatedAt: now, update: { at, updateAt: now - age },
      steps: [{ title: "Prepare", state: "done" }, { title: "Skipped", state: "skipped" }, { title: "Review", state: "current" }],
    },
  } as Projects[number];
}

test("a fresh checkpoint moves even with the same plan and an idle lead", () => {
  for (const done of [0, 640, 820, 1000]) {
    const row = leadProgress(project("Run processed " + done + "/1000 cases"), now);
    assert.equal(row.kind, "run");
    assert.equal(row.ratio, done / 1000);
  }
});
test("bad counts, scores, expired samples and paused work fall back to milestones", () => {
  for (const p of [project("Recall 72%"), project("Run processed 5/0 cases"), project("Run processed 6/5 cases"),
    project(undefined, FRESH_FOR), project(undefined, -61_000), { ...project(), heldAt: now }]) {
    assert.equal(leadProgress(p, now).value, "1/2");
  }
  assert.equal(leadProgress({ ...project(), status: null }, now).ratio, null);
});
test("the task board beats a tick when the plan is available", () => {
  assert.equal(leadProgress({ ...project("Ready"), plan: { total: 2, done: 2, steps: [], current: null } }, now).value, "2/2");
});
test("a delivery or an ack does not count as a substantive reply", () => {
  const messages: DirectLine["messages"] = [
    { id: "a", state: "pending" }, { id: "b", state: "delivered" },
    { id: "c", state: "closed", outcome: "done" }, { id: "d", state: "closed", note: "Ready" },
    { id: "e", state: "closed", outcome: "replied" }, { id: "f", state: "dead" },
  ].map(row => ({ text: "Update?", at: now, note: null, answeredAt: null, outcome: null, followUp: null, ...row }));
  assert.deepEqual(awaitingReply({ messages, unread: false }).map(m => m.id), ["a", "b", "c"]);
});
