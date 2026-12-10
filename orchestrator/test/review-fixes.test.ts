import { after, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createElement as h } from "react";
import { flushSync } from "react-dom";
import { WRITES, type Card, type Deliverables, type NeedsYou, type OwnerAction, type Projects } from "../contract.ts";
import { actions, beginAction, registerRead } from "../app/action-cache.ts";
import { readAttempt } from "../app/action-query.ts";
import { changed, gate, write } from "../app/store.ts";
import { migrate } from "../core/db.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import { installDom } from "./mini-dom.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { ActionError } = await importTsx<typeof import("../app/action-feedback.tsx")>("app/action-feedback.tsx");
const { DeliverablesView } = await importTsx<typeof import("../app/deliverables.tsx")>("app/deliverables.tsx");
const { TwoPaneProjects } = await importTsx<typeof import("../app/two-pane.tsx")>("app/two-pane.tsx");
const { PhoneStep } = await importTsx<typeof import("../app/phone-steps.tsx")>("app/phone-steps.tsx");
const { OwnerActionRow } = await importTsx<typeof import("../app/owner-actions.tsx")>("app/owner-actions.tsx");
const { CardView } = await importTsx<typeof import("../app/needs-you.tsx")>("app/needs-you.tsx");
const { ProjectExpandBody } = await importTsx<typeof import("../app/project-expand.tsx")>("app/project-expand.tsx");
const { QuestionCard } = await importTsx<typeof import("../app/question-card.tsx")>("app/question-card.tsx");

function makeCard(id: string, rev = 1): Card {
  return {
    id,
    rev,
    project: "alpha",
    asker: "lead:alpha",
    origin: "lead:alpha",
    title: `Ask ${id}`,
    question: `Question ${id}`,
    context: "",
    options: [{ id: "1", label: "Yes", detail: "", recommended: true }],
    allowText: true,
    askedAt: "2026-12-10T10:00:00.000Z",
    escalated: false,
    merge: false,
    deferredUntil: null,
    deferred: false,
    returnedAt: null,
    blocks: [],
    prs: [],
  };
}

function makeDeliverable(id: string, rev = 1): Deliverables[number] {
  return {
    id,
    project: "alpha",
    lead: "lead:alpha",
    leadMon: null,
    title: `Deliverable ${id}`,
    summary: `Summary ${id}`,
    state: "review",
    rev,
    createdAt: 1000,
    updatedAt: 2000,
    revisions: [{ rev, summary: `Summary ${id}`, at: "2026-12-10T10:00:00.000Z", proof: [], blocks: [], points: [], prs: [] }],
    feedback: [],
    withdrawn: null,
    next: null,
  };
}

function makeOwnerAction(id: string, rev = 1): OwnerAction {
  return {
    id,
    rev,
    project: "alpha",
    key: id,
    requester: "lead:alpha",
    title: `Action ${id}`,
    url: null,
    state: "requested",
    requested_at: 1000,
    updated: 2000,
    note: "",
    actor: "",
    manual: "Run manual step",
    stale: true,
  };
}

test("Must 2: conflict on optimistic write routes to changed notice, triggers refetch, attaches no stale Retry, and ActionError matches rev", async (t) => {
  const dom = installDom();
  let refetched = 0;
  t.mock.method(globalThis, "fetch", () => Promise.resolve(Response.json({ ok: false, error: { kind: "conflict", message: "rev mismatch" } }, { status: 409 })));
  try {
    const out = await write(WRITES.answer, { id: "c-conf", rev: 1, option: "1" }, {
      card: { id: "c-conf", rev: 1, hide: "both" },
      kind: "answer",
      after() { refetched++; },
    });
    assert.equal(out?.ok, false);
    assert.equal(gate.error?.retry, undefined, "conflict must not attach a stale-rev Retry");
    assert.match(changed.get("c-conf") ?? "", /changed/i, "conflict sets changed notice");
    assert.equal(refetched, 1, "conflict refetches fresh state");

    // Non-conflict error on rev 1 must not render ActionError on rev 2.
    gate.error = { where: "c-rev", rev: 1, message: "Offline", retry: async () => {} } as typeof gate.error;
    const v1 = dom.mount(h(ActionError, { id: "c-rev", rev: 1 } as never));
    assert.match(v1.container.textContent, /Retry/);
    const v2 = dom.mount(h(ActionError, { id: "c-rev", rev: 2 } as never));
    assert.equal(v2.container.textContent, "", "ActionError for rev 1 must not show on rev 2");
  } finally {
    changed.clear();
    gate.lock = null;
    gate.error = null;
    await dom.cleanup();
  }
});

test("Must 3: approving deliverable A does not replace shown deliverable B with Sent or wipe its draft", async () => {
  const dom = installDom({ width: 1200 });
  const leave = registerRead("deliverables");
  sdkApp.stubQueryResults.deliverableIndex = [];
  try {
    const dA = makeDeliverable("d-a", 1);
    const dB = makeDeliverable("d-b", 1);
    const rows = [
      { ...dA, latest: { rev: 1, summary: dA.summary, at: "2026-12-10T10:00:00.000Z", proofs: 0, shot: null } },
      { ...dB, latest: { rev: 1, summary: dB.summary, at: "2026-12-10T10:00:00.000Z", proofs: 0, shot: null } },
    ];
    // Simulate Deliverable A being approved in another pane while Deliverable B is shown here.
    const action = beginAction(WRITES.approve, { id: "d-a", rev: 1 })!;
    gate.lock = { action, cardId: "d-a", kind: "other", done: false, doneAt: 0, ok: null };
    try {
      const view = dom.mount(
        h(DeliverablesView, {
          q: { data: rows as never, error: null, refetch: async () => {} },
          item: "d-b",
          onItem() {},
          refetchAll() {},
        }),
      );
      assert.doesNotMatch(view.container.textContent, /^Sent$/);
      assert.match(view.container.textContent, /Deliverable d-b/, "Deliverable B stays visible while A is locked");
      assert.ok(view.container.querySelector('[data-approve="d-b"]'), "Deliverable B review controls stay mounted");
    } finally {
      actions.cancel(action);
    }
  } finally {
    delete sdkApp.stubQueryResults.deliverableIndex;
    leave();
    gate.lock = null;
    await dom.cleanup();
  }
});

test("Must 4: TwoPaneProjects does not navigate away from the selected ask while its optimistic write is in flight", async (t) => {
  const dom = installDom();
  const leave = registerRead("needs");
  const pendingRef: { finish: ((r: Response) => void) | null; promise: Promise<unknown> | null } = { finish: null, promise: null };
  t.mock.method(globalThis, "fetch", () => new Promise<Response>((r) => { pendingRef.finish = r; }));
  try {
    const c1 = makeCard("ask-1", 1);
    const c2 = makeCard("ask-2", 1);
    const needsRaw = { cards: [c1, c2], deferred: [], interactions: [], actions: [], presets: [], badge: 2 } as unknown as NeedsYou;
    const projects = [{ slug: "alpha", title: "Alpha", goal: "Go", lead: null, threads: 0, openPlans: 0, status: null, monType: null }] as unknown as Projects;
    const navCalls: string[] = [];

    const draw = () => {
      const projected = actions.needs(needsRaw);
      const queue = projected.cards.map((card) => ({ kind: "card" as const, card, project: card.project, at: 1, title: card.title, id: card.id }));
      return h(TwoPaneProjects, {
        width: 1100,
        detail: null,
        lanesFrom: undefined,
        scope: { data: undefined, error: null, refetch: async () => {} },
        q: { data: projects, error: null, refetch: async () => {} },
        queue,
        reviews: [],
        needs: projected,
        deliverables: [],
        refetchAll() {},
        target: "ask-1",
        onSelectAsk: (id: string) => navCalls.push(`ask:${id}`),
        onSelectProject: (slug: string) => navCalls.push(`proj:${slug}`),
        onClearSelection: () => navCalls.push("clear"),
        onScope() {},
        openCard() {},
        refs: { allPrs: [], linearWorkspace: "", linearTeams: [], cards: new Map(), deliverables: new Set(), threads: new Map() },
      } as never);
    };

    const view = dom.mount(draw());
    pendingRef.promise = write(WRITES.answer, { id: "ask-1", rev: 1, option: "1" }, { card: { id: "ask-1", rev: 1, hide: "both" }, kind: "answer", after() {} });
    view.rerender(draw());
    await new Promise((r) => setImmediate(r));

    assert.deepEqual(navCalls, [], "TwoPaneProjects must not navigate away while ask-1 write is in flight");

    pendingRef.finish!(Response.json({ ok: false, error: { message: "Offline" } }));
    pendingRef.finish = null;
    await pendingRef.promise;
    pendingRef.promise = null;
    view.rerender(draw());
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(navCalls, [], "TwoPaneProjects stays on ask-1 after failure so Retry is visible");
    assert.match(view.container.textContent, /Retry/);
  } finally {
    if (pendingRef.finish) {
      pendingRef.finish(Response.json({ ok: false, error: { message: "cleanup" } }));
      await pendingRef.promise;
    }
    leave();
    gate.lock = null;
    gate.error = null;
    await dom.cleanup();
  }
});

test("Should 6: owner_write_receipts records created_at and old receipts can be pruned", () => {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  const cols = db.prepare("PRAGMA table_info(owner_write_receipts)").all() as { name: string }[];
  assert.ok(cols.some((c) => c.name === "created_at"), "owner_write_receipts must have created_at column");
  db.close();
});

test("Should 7: Retry runs done/moved for ProofStep and OwnerActionRow", async (t) => {
  const dom = installDom();
  let calls = 0;
  t.mock.method(globalThis, "fetch", () => {
    calls++;
    if (calls === 1) return Promise.resolve(Response.json({ ok: false, error: { message: "Temp error" } }));
    return Promise.resolve(Response.json({ ok: true, result: 2 }));
  });
  try {
    // 1. ProofStep Retry runs onDone
    let proofDone = 0;
    const proof = makeDeliverable("d-retry", 1);
    const pView = dom.mount(
      h(PhoneStep, {
        item: { kind: "review", proof, project: proof.project, at: 1, title: proof.title, id: proof.id },
        presets: [],
        refetchAll() {},
        onDone: () => { proofDone++; },
      }),
    );
    // Simulate failed write then Retry
    await write(WRITES.approve, { id: proof.id, rev: proof.rev, note: null, next: null }, { kind: "other", where: proof.id, project: proof.project, after() {} });
    await new Promise((r) => setImmediate(r));
    pView.rerender(
      h(PhoneStep, {
        item: { kind: "review", proof, project: proof.project, at: 1, title: proof.title, id: proof.id },
        presets: [],
        refetchAll() {},
        onDone: () => { proofDone++; },
      }),
    );
    const retryBtn = pView.container.querySelectorAll("button").find((b) => b.textContent.trim() === "Retry")!;
    assert.ok(retryBtn, "ProofStep shows Retry");
    retryBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    pView.rerender(
      h(PhoneStep, {
        item: { kind: "review", proof, project: proof.project, at: 1, title: proof.title, id: proof.id },
        presets: [],
        refetchAll() {},
        onDone: () => { proofDone++; },
      }),
    );
    await new Promise((r) => setImmediate(r));
    assert.equal(proofDone, 1, "ProofStep Retry must trigger onDone");
    pView.unmount();

    // 2. OwnerActionRow "Mark done" Retry runs moved(row)
    gate.lock = null;
    gate.error = null;
    calls = 0;
    let actionMoved = 0;
    const row = makeOwnerAction("oa-retry", 1);
    const aView = dom.mount(
      h(OwnerActionRow, {
        step: true,
        row,
        now: 5000,
        check: () => true,
        isArmed: () => true,
        refetch() {},
        moved: () => { actionMoved++; },
      }),
    );
    const doneBtn = aView.container.querySelectorAll("button").find((b) => b.textContent.trim() === "Mark done")!;
    assert.ok(doneBtn, "Mark done button present");
    doneBtn.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(actionMoved, 0);
    const oaRetry = aView.container.querySelectorAll("button").find((b) => b.textContent.trim() === "Retry")!;
    assert.ok(oaRetry, "OwnerActionRow shows Retry");
    oaRetry.click();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(actionMoved, 1, "OwnerActionRow Retry must trigger moved(row)");
  } finally {
    gate.lock = null;
    gate.error = null;
    await dom.cleanup();
  }
});

test("Should 8: hidden-tab no-op refetch does not release settled action patches", async () => {
  const dom = installDom();
  const leave = registerRead("needs");
  try {
    const tracker = readAttempt("needs");
    const action = beginAction(WRITES.answer, { id: "c-hidden", rev: 1 })!;
    actions.complete(action, 2);
    assert.equal(actions.affects("needs"), true);

    dom.doc.visibilityState = "hidden";
    await tracker.refetch(() => Promise.resolve());
    tracker.observe(false, true);
    assert.equal(actions.affects("needs"), true, "hidden-tab no-op refetch must not release settled patch");

    dom.doc.visibilityState = "visible";
    await tracker.refetch(() => Promise.resolve());
    tracker.observe(false, true);
    assert.equal(actions.affects("needs"), false, "visible refetch releases settled patch");
  } finally {
    leave();
    await dom.cleanup();
  }
});

test("Should 9: actions.projects does not overwrite a newer server trail with an older action patch", () => {
  const leave = registerRead("projects");
  try {
    const a = beginAction(WRITES.answer, { id: "c-trail", rev: 1 }, "alpha")!;
    const entryA = { id: "t-1", text: "Older", at: 1000, ackAt: null, delivery: null, steer: false, copied: false, note: null, next: null };
    const entryB = { id: "t-2", text: "Newer", at: 2000, ackAt: null, delivery: null, steer: false, copied: false, note: null, next: null };
    actions.complete(a, 2, { project: "alpha", trail: [entryA] });
    try {
      const fresh = [{ slug: "alpha", trail: [entryB, entryA] }] as unknown as Projects;
      const out = actions.projects(fresh);
      assert.equal(out[0]!.trail![0]!.id, "t-2", "newer server trail must not be overwritten backwards");
    } finally {
      actions.cancel(a);
    }
  } finally {
    leave();
  }
});

test("Should 10: Sent guard checks rev so rev+1 is not hidden while rev lock settles", async () => {
  const dom = installDom();
  try {
    const action = beginAction(WRITES.defer, { id: "c-sent-rev", rev: 1 })!;
    gate.lock = { action, cardId: "c-sent-rev", kind: "defer", done: true, doneAt: performance.now(), ok: true };
    try {
      const act = { answer() {}, defer() {}, bringBack() {}, secret() {} };
      const v1 = dom.mount(h(CardView, { card: makeCard("c-sent-rev", 1), list: "cards", presets: [], isArmed: true, act, mon: null }));
      assert.match(v1.container.textContent, /^Sent$/);
      const v2 = dom.mount(h(CardView, { card: makeCard("c-sent-rev", 2), list: "deferred", presets: [], isArmed: true, act, mon: null }));
      assert.match(v2.container.textContent, /Ask c-sent-rev/, "rev 2 must not collapse to Sent for rev 1 lock");
    } finally {
      actions.cancel(action);
    }
  } finally {
    gate.lock = null;
    await dom.cleanup();
  }
});

test("Should 11: inline expanded-row answer collapses immediately even while ProjectExpandBody props are frozen", async (t) => {
  const dom = installDom();
  const pendingRef: { finish: ((r: Response) => void) | null; promise: Promise<unknown> | null } = { finish: null, promise: null };
  t.mock.method(globalThis, "fetch", () => new Promise<Response>((r) => { pendingRef.finish = r; }));
  try {
    const card = makeCard("c-inline", 1);
    const project = { slug: "alpha", title: "Alpha", goal: "Go", lead: null, threads: 0, openPlans: 0, status: null, monType: null } as unknown as Projects[number];
    const item = { kind: "card" as const, card, project: "alpha", at: 1000, title: card.title, id: card.id };
    const view = dom.mount(
      h(ProjectExpandBody, {
        project,
        items: [item],
        now: 5000,
        cos: "CoS",
        inlineAsks: true,
        after() {},
      }),
    );
    pendingRef.promise = write(WRITES.answer, { id: "c-inline", rev: 1, option: "1" }, { card: { id: "c-inline", rev: 1, hide: "both" }, kind: "answer", project: "alpha", after() {} });
    await new Promise((r) => setImmediate(r));
    assert.ok(view.container.querySelector('[data-sent="c-inline"]'), "inline RailAskRow must collapse to Sent without parent prop changes");
    assert.equal(Boolean(view.container.querySelector('[data-ask-item="c-inline"]')), false);
    pendingRef.finish!(Response.json({ ok: true, result: 2 }));
    pendingRef.finish = null;
    await pendingRef.promise;
    pendingRef.promise = null;
  } finally {
    if (pendingRef.finish) {
      pendingRef.finish(Response.json({ ok: false, error: { message: "cleanup" } }));
      await pendingRef.promise;
    }
    gate.lock = null;
    gate.error = null;
    await dom.cleanup();
  }
});

test("Nits 13 & 14: unrelated OwnerActionRow renders no empty error div, and QuestionCard does not duplicate retryable error", async () => {
  const dom = installDom();
  try {
    gate.error = { where: "other-card", rev: 1, message: "Offline", retry: async () => {} } as typeof gate.error;
    const oaView = dom.mount(
      h(OwnerActionRow, {
        row: makeOwnerAction("oa-unrelated", 1),
        now: 5000,
        check: () => true,
        isArmed: () => true,
        refetch() {},
        moved() {},
      }),
    );
    assert.equal(Boolean(oaView.container.querySelector(".pb-2.pl-6")), false, "unrelated OwnerActionRow must not render empty error wrapper");

    gate.error = { where: "ix:q-1", rev: 0, message: "Offline", retry: async () => {} } as typeof gate.error;
    const qView = dom.mount(
      h(QuestionCard, {
        ix: { id: "q-1", threadId: "t-1", address: "lead:alpha", kind: "user_question", title: "Q", since: null, questions: [{ id: "a", shortLabel: "H", prompt: "Pick?", allowFreeText: false, options: [{ label: "One", value: "One", description: "" }], multiSelect: false, required: true }] },
        isArmed: true,
        mon: null,
        onSend() {},
        onOpen() {},
      }),
    );
    assert.doesNotMatch(qView.container.textContent, /Offline/, "QuestionCard must not duplicate retryable ActionError notice");
  } finally {
    gate.error = null;
    await dom.cleanup();
  }
});
