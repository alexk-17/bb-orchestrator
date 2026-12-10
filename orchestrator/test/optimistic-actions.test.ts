import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WRITES, type DeliverableRows, type NeedsYou } from "../contract.ts";
import { gate, write } from "../app/store.ts";
import { actions, beginAction, registerRead } from "../app/action-cache.ts";
import { readAttempt } from "../app/action-query.ts";
import { ownerQueue } from "../app/owner-queue.ts";

const subscriptions: (() => void)[] = [];
before(() => {
  for (const read of ["needs", "scope", "projects", "deliverables"] as const) subscriptions.push(registerRead(read));
});
after(() => subscriptions.forEach((leave) => leave()));

test("answer removes the card and its badge together, rolls back, retries once and yields to a newer read", async (t) => {
  const card = { id: "card", rev: 1, question: "Choose a day", project: "calendar" };
  const base = { cards: [card], deferred: [], interactions: [], presets: [], badge: 1 } as unknown as NeedsYou;
  const render = (raw = base) => {
    const needs = actions.needs(raw);
    return renderToStaticMarkup(createElement("section", { "data-count": ownerQueue(needs).length, "data-badge": needs.badge }, needs.cards.map((c) => c.question)));
  };
  let finish!: (res: Response) => void;
  const fetch = t.mock.method(globalThis, "fetch", () => new Promise<Response>((r) => { finish = r; }));
  const opts = { card: { id: card.id, rev: 1, hide: "both" as const }, kind: "answer" as const, after: () => assert.fail("full refetch") };
  const send = () => write(WRITES.answer, card, opts);
  const beforeRender = render();
  const pending = send();
  const collapsed = render();
  assert.match(collapsed, /data-count="0" data-badge="0"/);
  assert.doesNotMatch(collapsed, /Choose a day/);
  assert.equal(await send(), null);
  assert.equal(fetch.mock.callCount(), 1);
  finish(Response.json({ ok: false, error: { message: "Offline" } }));
  await pending;
  assert.equal(render(), beforeRender);
  assert.match(gate.error!.message, /Offline/);
  const retry = gate.error!.retry!();
  assert.equal(render(), collapsed);
  const staleRead = actions.readStarted();
  finish(Response.json({ ok: true, result: 2 }));
  await retry;
  actions.readFinished("needs", staleRead);
  assert.equal(render(), collapsed);
  actions.readFinished("needs", actions.readStarted());
  assert.equal(render({ ...base, cards: [], badge: 0 }), collapsed);
  assert.equal(render(), beforeRender);
});

test("board review answers and approvals reconcile both deliverables and needs", () => {
  const card = { id: "c-board", rev: 1, boardReview: { deliverable: "d-board", rev: 2 } };
  const review = { id: "d-board", rev: 2, state: "review" as const, feedback: [], board: { id: "b-1", card: "c-board", record: null, flag: null } };
  const needs = { cards: [card], deferred: [], interactions: [], presets: [], badge: 1 } as unknown as NeedsYou;
  const deliverables = [review] as unknown as DeliverableRows;

  const ans = beginAction(WRITES.answer, { id: "c-board", rev: 1, option: "1" })!;
  try {
    assert.equal(actions.needs(needs).badge, 0);
    assert.equal(actions.deliverables(deliverables)[0]!.state, "approved");
  } finally {
    actions.cancel(ans);
  }

  const app = beginAction(WRITES.approve, { id: "d-board", rev: 2 })!;
  try {
    assert.equal(actions.needs(needs).badge, 0);
    assert.equal(actions.deliverables(deliverables)[0]!.state, "approved");
  } finally {
    actions.cancel(app);
  }
});

test("ordinary answers retain unrelated lists so a click doesn't rebuild deliverables or scope", () => {
  const deliverables = [{ id: "d-other", rev: 1, state: "review", feedback: [] }] as unknown as DeliverableRows;
  const scope = { projects: [{ slug: "alpha", cards: [{ id: "s-other", rev: 1 }] }], badge: 1 };
  const a = beginAction(WRITES.answer, { id: "ordinary", rev: 1, option: "1" })!;
  try {
    assert.equal(actions.deliverables(deliverables), deliverables);
    assert.equal(actions.scope(scope as never), scope);
  } finally {
    actions.cancel(a);
  }
});

test("a replacement fetch started after the write can restore a disagreeing server row", async () => {
  const tracker = readAttempt("needs");
  const row = { id: "again", rev: 2 };
  const data = { cards: [row], deferred: [], interactions: [], badge: 1 } as unknown as NeedsYou;
  const a = beginAction(WRITES.answer, row)!;
  try {
    let endFirst!: () => void;
    let endReplacement!: () => void;
    const first = tracker.refetch(() => new Promise<void>((r) => { endFirst = r; }));
    tracker.observe(true, true);
    actions.complete(a, 3);
    const replacement = tracker.refetch(() => new Promise<void>((r) => { endReplacement = r; }));
    endFirst();
    await first;
    tracker.observe(true, true);
    assert.equal(actions.needs(data).badge, 0);
    endReplacement();
    await replacement;
    tracker.observe(false, true);
    assert.equal(actions.needs(data).badge, 1);
  } finally {
    actions.cancel(a);
  }
});
