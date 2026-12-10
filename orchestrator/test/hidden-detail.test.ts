import assert from "node:assert/strict";
import { test } from "node:test";
import { noticeDelivery } from "../app/change-listener.ts";

test("hidden detail waits for focus while live rail and prompt updates are delivered", () => {
  let hidden = false;
  const details: unknown[] = [];
  const live: unknown[] = [];
  const page = noticeDelivery(n => details.push(n), () => hidden, false, true);
  const badge = noticeDelivery(n => live.push(n), () => hidden, true);
  hidden = true;
  page.visibility();
  for (const change of ["pending", "resolved"]) {
    page.receive(change);
    badge.receive(change);
  }
  assert.deepEqual(details, []);
  assert.deepEqual(live, ["pending", "resolved"]);
  hidden = false;
  page.visibility();
  page.visibility();
  assert.deepEqual(details, [null]);
});

test("a hidden board mount and a pending debounce resume in one read on focus", async (t) => {
  const { boardRefresh } = await import("../app/change-listener.ts");
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let hidden = true;
  let reads = 0;
  const board = boardRefresh(() => reads++, () => hidden, 100);
  board.now();
  board.notice();
  t.mock.timers.tick(100);
  assert.equal(reads, 0);
  hidden = false;
  board.visibility();
  board.visibility();
  assert.equal(reads, 1);
  board.notice();
  hidden = true;
  board.visibility();
  hidden = false;
  board.visibility();
  t.mock.timers.tick(100);
  assert.equal(reads, 2);
  board.stop();
});
