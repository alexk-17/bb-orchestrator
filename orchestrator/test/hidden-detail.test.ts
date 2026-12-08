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
