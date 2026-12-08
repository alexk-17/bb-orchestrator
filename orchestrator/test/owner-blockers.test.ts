import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine } from "../core/engine.ts";
import { DAY_MS, prune } from "../core/retention.ts";
import { decodeStatus, statusParams } from "../core/status.ts";
import type { BoardTask } from "../contract.ts";

const T0 = Date.parse("2026-11-27T10:00:00Z");
const MIN = 60_000;

function setup(batchInbox = false) {
  const clock = { t: T0 };
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, { now: () => clock.t, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { owner: "Robin", batchInbox });
  const cos = e.register("T-cos", "cos", null);
  const lead = e.register("T-lead", "lead", "demo");
  const publish = (steps: unknown, extra: Record<string, unknown> = {}) => e.publishStatus(lead, statusParams.parse({ goal: "Ship the demo", steps, ...extra }));
  const task = (id: string) => e.workBoard({ project: "demo" }).projects[0]!.tasks.find((t) => t.id === id) as BoardTask;
  const cards = () => e.decisions(500).filter((d) => d.orchestrator.owner_blocker);
  const at = (m: number) => (clock.t = T0 + m * MIN);
  return { e, db, cos, lead, publish, task, cards, at };
}

const access = { text: "Needs read access to the staging bucket", owner: true };

test("an owner blocker files one card on Needs you, and its task shows in Waiting on you", () => {
  const s = setup(true);
  const st = s.publish([{ title: "Wire the importer", state: "current", blocker: JSON.stringify(access) }, { title: "Polish", state: "next" }]);
  const id = st.steps[0]!.id!;
  assert.equal(st.steps[0]!.ownerBlocker, true);
  const [d, ...more] = s.cards();
  assert.ok(d, "a card was filed");
  assert.equal(more.length, 0);
  assert.equal(d.state, "asked");
  assert.equal(d.orchestrator.at_level, "person");
  assert.equal(d.orchestrator.asker, "lead:demo", "the answer goes to the lead");
  assert.equal(d.orchestrator.task, id);
  assert.equal(d.request_key, `owner-blocker:${id}`);
  assert.equal(d.ask!.question, access.text);
  assert.ok(d.ask!.options.every((o) => !o.recommended), "the engine can't know which answer the owner should give");
  assert.deepEqual(s.e.needsYou().cards.map((c) => c.id), [d.id]);
  assert.equal(s.task(id).column, "waiting");
  assert.equal(s.task(st.steps[1]!.id!).column, "planned", "only the blocked step's task waits on the owner");
  const copy = s.e.items(50).find((it) => it.recipient === "cos" && it.ref === d.id);
  assert.equal(copy?.needsAck, false);
  assert.equal(s.db.prepare("SELECT severity FROM inbox_entries WHERE item_id = ?").get(copy!.id)?.severity, "INFO");
});

test("republishing, rewording the blocker, or sending it as plain text files no second card", () => {
  const s = setup();
  const st = s.publish([{ title: "Wire the importer", state: "current", blocker: access }]);
  const id = st.steps[0]!.id!;
  s.at(1);
  s.publish([{ id, title: "Wire the importer", state: "current", blocker: access }]);
  s.at(2);
  s.publish([{ id, title: "Wire up the importer", state: "current", blocker: { text: "Needs the owner to grant bucket read access", owner: true } }]);
  s.at(3);
  const plain = s.publish([{ id, title: "Wire up the importer", state: "current", blocker: "Still needs bucket read access" }]);
  assert.equal(plain.steps[0]!.ownerBlocker, true, "a plain-text blocker keeps the mark");
  s.at(5);
  s.e.publishStatus(s.lead, statusParams.parse({ blockers: ["Something else"] }));
  assert.equal(s.cards().length, 1);
  assert.equal(s.cards()[0]!.state, "asked");
  assert.equal(s.task(id).column, "waiting");
});

test("a renamed task keeps its mark when a new step reuses its old title and blocker text", () => {
  const s = setup();
  const { id } = s.publish([{ title: "Import", state: "current", blocker: access }]).steps[0]!;
  const card = s.cards()[0]!;
  const st = s.publish([
    { id, title: "Run the importer", state: "current", blocker: access.text },
    { title: "Import", state: "next", blocker: access.text },
  ]);
  assert.equal(st.steps[0]?.id, id);
  assert.equal(st.steps[0]?.ownerBlocker, true);
  assert.notEqual(st.steps[1]?.id, id);
  assert.equal(st.steps[1]?.blocker, access.text);
  assert.equal(st.steps[1]?.ownerBlocker, undefined);
  assert.deepEqual(s.cards(), [card]);
});

test("the owner answers, the lead clears the blocker: the card closes and the task leaves Waiting on you", () => {
  const s = setup();
  const st = s.publish([{ title: "Wire the importer", state: "current", blocker: access }]);
  const id = st.steps[0]!.id!;
  const d = s.cards()[0]!;
  s.at(5);
  s.e.personAnswer(d.id, s.e.decision(d.id)!.rev, "1", "Granted", "desktop");
  assert.ok(s.e.items(50).some((it) => it.recipient === "lead:demo" && it.kind === "decision.answer" && it.ref === d.id), "the answer reached the lead");
  assert.equal(s.task(id).column, "blocked", "answered: off Waiting on you, still blocked until the lead clears it");
  s.at(6);
  s.publish([{ id, title: "Wire the importer", state: "current", blocker: access }]);
  assert.equal(s.cards().length, 1, "an answered card still stands for its blocker: no second card");
  s.at(7);
  s.publish([{ id, title: "Wire the importer", state: "current" }]);
  assert.ok(s.e.decision(d.id)!.orchestrator.owner_blocker!.cleared_at, "clearing the blocker releases the card");
  assert.equal(s.e.ownerBlockerCards(s.lead).length, 0);
  assert.equal(s.task(id).column, "in_progress");
});

test("a blocker cleared before the owner answers closes its card as moot, off Needs you", () => {
  const s = setup();
  const st = s.publish([{ title: "Wire the importer", state: "current", blocker: access }]);
  const id = st.steps[0]!.id!;
  const d = s.cards()[0]!;
  s.at(3);
  s.publish([{ id, title: "Wire the importer", state: "current", blocker: { text: access.text, owner: false } }]);
  const after = s.e.decision(d.id)!;
  assert.equal(after.state, "withdrawn");
  assert.equal(after.withdrawn?.moot, true);
  assert.deepEqual(s.e.needsYou().cards, []);
  assert.equal(s.task(id).column, "blocked", "owner: false keeps it a plain blocker");
  assert.throws(() => s.e.personAnswer(d.id, after.rev, "1", null, "desktop"), /moot/);
});

test("a step done or dropped clears its owner blocker", () => {
  const s = setup();
  const st = s.publish([{ title: "Wire the importer", state: "current", blocker: access }, { title: "Polish", state: "next", blocker: { text: "Needs the owner's go to deploy", owner: true } }]);
  const [a, b] = st.steps.map((x) => x.id!);
  assert.equal(s.cards().length, 2, "one card per blocked task");
  s.at(2);
  s.publish([{ id: a, title: "Wire the importer", state: "done", blocker: access }, { id: b, title: "Polish", state: "next", blocker: { text: "Needs the owner's go to deploy", owner: true } }]);
  assert.deepEqual(s.e.ownerBlockerCards(s.lead).map((d) => d.orchestrator.task), [b], "the done step's card is released, the other stands");
  s.at(3);
  s.publish([{ id: a, title: "Wire the importer", state: "done" }]);
  assert.equal(s.e.ownerBlockerCards(s.lead).length, 0, "the dropped step's card is released");
  assert.ok(s.cards().every((d) => d.state === "withdrawn"));
  assert.notEqual(s.task(b)?.column, "waiting");
  assert.deepEqual(s.e.workBoard({ project: "demo" }).projects[0]!.dropped, []);
  assert.equal(s.cards().find((d) => d.orchestrator.owner_blocker?.task === b)?.orchestrator.task, b);
});

test("once cleared, a new owner blocker on the same task files a new card; a CoS moot while it stands files none", () => {
  const s = setup();
  const st = s.publish([{ title: "Wire the importer", state: "current", blocker: access }]);
  const id = st.steps[0]!.id!;
  s.at(1);
  s.publish([{ id, title: "Wire the importer", state: "current" }]);
  s.at(2);
  s.publish([{ id, title: "Wire the importer", state: "current", blocker: { text: "Needs the owner's go on the deploy", owner: true } }]);
  assert.equal(s.cards().length, 2);
  const second = s.e.ownerBlockerCards(s.lead)[0]!;
  s.e.moot(s.cos, second.id, "the owner already said go in chat");
  assert.equal(s.e.decision(second.id)?.state, "withdrawn");
  assert.equal(s.e.decision(second.id)?.withdrawn?.moot, true);
  s.at(3);
  s.publish([{ id, title: "Wire the importer", state: "current", blocker: { text: "Needs the owner's go on the deploy", owner: true } }]);
  assert.equal(s.cards().length, 2, "a moot card still stands for its blocker until the lead clears it");
});

test("no standing rule settles an owner blocker card, though the same rule settles an ordinary card", () => {
  const s = setup();
  const r = s.e.addRule({ text: "bucket access is fine", project: null, kinds: ["question"], expiresAt: null, source: "test", match: { from: ["lead:demo"], words: ["bucket"], without: [], key_prefix: null, option: ["done"] } });
  const control = s.e.ask(s.lead, { title: "Bucket access?", question: access.text, options: [{ label: "Done" }, { label: "Not now" }] });
  assert.equal(s.e.decision(control.id)!.answer?.source, `rule ${r.id}`, "the rule matches this wording");
  s.publish([{ title: "Wire the importer", state: "current", blocker: access }]);
  const d = s.cards()[0]!;
  assert.equal(d.state, "asked");
  assert.equal(d.answer, null);
  assert.throws(() => s.e.triageSettle(s.cos, d.id, r.id, "1", null), /isn't waiting for triage|owner blocker/);
});

test("in a scoping project the card waits in the owner's Scope pane, like the lead's other cards", () => {
  const s = setup();
  s.e.setMode("demo", "scoping", "cos");
  s.publish([{ title: "Wire the importer", state: "current", blocker: access }]);
  const d = s.cards()[0]!;
  assert.equal(d.state, "asked");
  assert.equal(d.orchestrator.scope, true);
  assert.deepEqual(s.e.needsYou().cards, []);
  assert.deepEqual(s.e.scopeView().find((p) => p.slug === "demo")?.cards.map((c) => c.id), [d.id]);
  assert.throws(() => s.e.moot(s.cos, d.id, "already handled"), /your copy is read-only/);
});

function mergeChain(s: ReturnType<typeof setup>, into: string) {
  const ask = (title: string) => s.e.ask(s.lead, { title, question: access.text, options: [{ label: "Done" }, { label: "Not now" }] });
  const first = ask("Bucket access?");
  const second = ask("Access to the bucket?");
  s.e.triageMerge(s.cos, second.id, first.id);
  s.e.triageMerge(s.cos, first.id, into);
  return [first.id, second.id];
}

for (const action of ["clear", "moot", "archive"] as const) test(`${action} moots every card in an owner blocker's merge chain`, () => {
  const s = setup();
  const st = s.publish([{ title: "Wire the importer", state: "current", blocker: access }]);
  const id = st.steps[0]!.id!;
  const d = s.cards()[0]!;
  const chain = mergeChain(s, d.id);
  s.at(2);
  if (action === "clear") s.publish([{ id, title: "Wire the importer", state: "current" }]);
  if (action === "moot") s.e.moot(s.cos, d.id, "already handled");
  if (action === "archive") s.e.archiveProject("demo");
  for (const card of [d.id, ...chain]) {
    assert.equal(s.e.decision(card)?.state, "withdrawn");
    assert.equal(s.e.decision(card)?.withdrawn?.moot, true);
  }
  assert.equal(Boolean(s.e.decision(d.id)?.orchestrator.owner_blocker?.cleared_at), action !== "moot");
});

test("the owner mark on a project blocker is refused; old plain blockers still parse and file nothing", () => {
  const s = setup();
  for (const blocker of [access, JSON.stringify(access)]) {
    assert.throws(() => s.publish([{ title: "Wire the importer", state: "current" }], { blockers: [blocker] }), /put it on the step it stops/);
  }
  const st = s.publish([{ title: "Wire the importer", state: "current", blocker: "Waits on CI" }], { blockers: '["CI"]' });
  assert.equal(st.steps[0]!.ownerBlocker, undefined);
  assert.deepEqual(st.blockers, ["CI"]);
  assert.equal(s.cards().length, 0);
  s.db.prepare(`UPDATE lead_status SET json = ? WHERE project = 'demo'`).run(JSON.stringify({ goal: "Ship", steps: [{ id: st.steps[0]!.id, title: "Wire the importer", state: "current", blocker: "Waits on CI" }], waitingOn: { kind: "none", ref: null, label: null }, blockers: [], updatedAt: T0, by: "lead:demo" }));
  const again = s.e.publishStatus(s.lead, statusParams.parse({ goal: "Ship" }));
  assert.equal(again.steps[0]!.blocker, "Waits on CI");
  assert.equal(s.cards().length, 0);
});

test("an empty blocker object is refused instead of clearing the standing card", () => {
  const s = setup();
  s.publish([{ title: "Import", state: "current", blocker: access }]);
  for (const blocker of [{}, "{}"]) {
    assert.throws(() => s.publish([{ title: "Import", state: "current", blocker }]), /steps/);
    assert.throws(() => s.publish(undefined, { blockers: [blocker] }), /blockers/);
  }
  assert.equal(s.cards()[0]?.state, "asked");
});

test("unrelated JSON remains plain text in step and project blockers", () => {
  const s = setup();
  const error = '{"error":"permission denied"}';
  const st = s.publish([{ title: "Import", state: "current", blocker: error }], { blockers: [error] });
  assert.equal(st.steps[0]?.blocker, error);
  assert.deepEqual(st.blockers, [error]);
  assert.equal(s.cards().length, 0);
});

for (const state of ["done", "skipped"] as const) test(`reopening a ${state} step needs an explicit owner mark`, () => {
  const s = setup();
  const { id } = s.publish([{ title: "Import", state: "current", blocker: access }]).steps[0]!;
  const closed = s.publish([{ id, title: "Import", state, blocker: access }]);
  assert.equal(closed.steps[0]?.ownerBlocker, undefined);
  s.publish([{ id, title: "Import", state: "current", blocker: access.text }]);
  assert.equal(s.cards().length, 1);
  s.publish([{ id, title: "Import", state: "current", blocker: access }]);
  assert.equal(s.cards().length, 2);
});

for (const answered of [true, false]) test(`retention keeps a standing ${answered ? "acked" : "moot"} blocker until it clears`, () => {
  const s = setup();
  const steps = [{ title: "Import", state: "current", blocker: access }];
  s.publish(steps);
  const d = s.cards()[0]!;
  if (answered) {
    s.e.personAnswer(d.id, d.rev, "1", null, "desktop");
    s.e.ack(s.lead, d.id, "done", null);
  } else {
    s.e.moot(s.cos, d.id, "already handled");
  }
  s.db.prepare("UPDATE items SET state = 'closed', closed_at = ? WHERE ref = ?").run(T0, d.id);
  const sweep = () => prune(s.db as never, T0 + 2 * DAY_MS, { retentionDays: 1, activityRetentionDays: 0 });
  assert.deepEqual(sweep().decisions, []);
  s.publish(steps);
  assert.deepEqual(s.cards().map((c) => c.id), [d.id]);
  s.publish([{ title: "Import", state: "current" }]);
  assert.deepEqual(sweep().decisions, [d.id]);
});

function refuseMerge(s: ReturnType<typeof setup>, from: string, into: string, ids: string[]) {
  const board = s.e.workBoard({ project: "demo" });
  const cards = s.cards();
  assert.throws(() => s.e.boardTidy(s.cos, { action: "merge", task: from, into }), (err: Error) => (
    /Standing owner-blocker cards prevent this merge/.test(err.message) &&
    err.message.includes("owner: false") && ids.every((id) => err.message.includes(id))
  ));
  assert.deepEqual(s.e.workBoard({ project: "demo" }), board);
  assert.deepEqual(s.cards(), cards);
}

test("a merge refuses to combine an answered access blocker and a held deploy blocker", () => {
  const s = setup();
  const steps = [{ title: "Import", state: "current", blocker: access }, { title: "Deploy", state: "next" }];
  const st = s.publish(steps);
  const [from, into] = st.steps.map((x) => x.id!);
  const accessCard = s.cards().find((c) => c.orchestrator.task === from)!;
  s.e.personAnswer(accessCard.id, accessCard.rev, "1", "Granted", "desktop");
  s.at(1);
  const prompt = { title: "Review schedule", question: "Review today?", options: [{ label: "Today" }, { label: "Tomorrow" }] };
  const separate = s.e.ask(s.lead, prompt);
  s.e.triageAskPerson(s.cos, separate.id, { ...prompt, allowText: true });
  s.at(2);
  s.publish([steps[0], { ...steps[1], blocker: { text: "Needs approval to deploy", owner: true } }]);
  const deployCard = s.cards().find((c) => c.orchestrator.task === into)!;
  assert.equal(deployCard.orchestrator.held?.behind, separate.id);
  refuseMerge(s, from, into, [accessCard.id, deployCard.id]);
});

test("a source blocker prevents a merge and keeps its mark on a title-matched publish", () => {
  const s = setup();
  const steps = [{ title: "Import", state: "current", blocker: access }, { title: "Importer", state: "next" }];
  const st = s.publish(steps);
  const [from, into] = st.steps.map((x) => x.id!);
  const card = s.cards()[0]!;
  refuseMerge(s, from, into, [card.id]);
  const republished = s.publish([{ ...steps[0], blocker: access.text }, steps[1]]);
  assert.equal(republished.steps[0]?.id, from);
  assert.equal(republished.steps[0]?.ownerBlocker, true);
  assert.deepEqual(s.cards(), [card]);
});

test("plain blocker text keeps the owner mark when the lead uses a redirected task ID", () => {
  const s = setup();
  const st = s.publish([{ title: "Import", state: "current" }, { title: "Importer", state: "next" }]);
  const [from, into] = st.steps.map((step) => step.id!);
  s.e.boardTidy(s.cos, { action: "merge", task: from, into });
  const step = { id: from, title: "Importer", state: "current" };
  s.publish([{ ...step, blocker: access }]);
  const card = s.cards()[0]!;
  assert.equal(card.orchestrator.owner_blocker?.task, into);
  const republished = s.publish([{ ...step, blocker: access.text }]);
  assert.equal(republished.steps[0]?.id, into);
  assert.equal(republished.steps[0]?.ownerBlocker, true);
  assert.deepEqual(s.cards(), [card]);
});

test("a moot target blocker prevents a merge until the lead clears the mark", () => {
  const s = setup();
  const steps = [{ title: "Import", state: "current" }, { title: "Importer", state: "next", blocker: access }];
  const st = s.publish(steps);
  const [from, into] = st.steps.map((x) => x.id!);
  const card = s.cards()[0]!;
  s.e.moot(s.cos, card.id, "already handled");
  refuseMerge(s, from, into, [card.id]);
  s.publish([steps[0], { ...steps[1], blocker: { ...access, owner: false } }]);
  assert.match(s.e.boardTidy(s.cos, { action: "merge", task: from, into }), /^Merged /);
});

test("a blocker keyed to the source prevents a merge even when filed elsewhere", () => {
  const s = setup();
  const st = s.publish([{ title: "Import", state: "current", blocker: access }, { title: "Importer", state: "done" }, { title: "Review", state: "next" }]);
  const [from, into, elsewhere] = st.steps.map((x) => x.id!);
  const card = s.cards()[0]!;
  s.e.boardTidy(s.cos, { action: "file", kind: "card", ref: card.id, task: elsewhere });
  assert.equal(s.e.decision(card.id)?.orchestrator.task, elsewhere);
  assert.equal(s.e.decision(card.id)?.orchestrator.owner_blocker?.task, from);
  refuseMerge(s, from, into, [card.id]);
  refuseMerge(s, elsewhere, into, [card.id]);
});

test("dropping a task unfiles a standing blocker card keyed to another task", () => {
  const s = setup();
  const steps = [{ title: "Import", state: "current", blocker: access }, { title: "Review", state: "next" }];
  const st = s.publish(steps);
  const [from, elsewhere] = st.steps.map((step) => step.id!);
  const card = s.cards()[0]!;
  s.e.boardTidy(s.cos, { action: "file", kind: "card", ref: card.id, task: elsewhere });
  s.publish([steps[0]]);
  const project = s.e.workBoard({ project: "demo" }).projects[0]!;
  assert.deepEqual(project.dropped.find((t) => t.id === elsewhere)?.unfiled.cards, [card.id]);
  assert.deepEqual(project.unfiled.cards.map((c) => c.id), [card.id]);
  const standing = s.e.decision(card.id)!;
  assert.equal(standing.orchestrator.task, undefined);
  assert.equal(standing.orchestrator.owner_blocker?.task, from);
  assert.equal(standing.state, "asked");
});

test("a new lead's update-only publish after archive preserves the blocker text without asking again", () => {
  const s = setup();
  const steps = [{ title: "Import", state: "current", blocker: access }];
  s.publish(steps);
  const d = s.cards()[0]!;
  s.e.personAnswer(d.id, d.rev, "1", "Granted", "desktop");
  s.e.archiveProject("demo");
  const closed = s.e.decision(d.id)!;
  assert.equal(closed.state, "answered");
  assert.ok(closed.orchestrator.owner_blocker?.cleared_at);
  const lead = s.e.register("T-new-lead", "lead", "demo");
  const status = s.e.publishStatus(lead, statusParams.parse({ update: { working_on: ["Review project status"] } }));
  assert.deepEqual(s.cards(), [closed]);
  assert.equal(status.steps[0]?.blocker, access.text);
  assert.equal(status.steps[0]?.ownerBlocker, undefined);
  s.e.publishStatus(lead, statusParams.parse({ steps }));
  assert.equal(s.cards().length, 2);
  assert.equal(s.e.ownerBlockerCards(lead)[0]?.state, "asked");
});

test("a lead cannot revise an owner blocker through orch_ask", () => {
  const s = setup();
  s.publish([{ title: "Import", state: "current", blocker: access }]);
  const d = s.cards()[0]!;
  assert.throws(() => s.e.ask(s.lead, {
    revises: d.id, why: "Changed wording", title: "Different question", question: "What should we do?",
    options: [{ label: "First" }, { label: "Second" }],
  }), /reword the step blocker in orch_status/);
  assert.equal(s.e.decision(d.id)?.rev, d.rev);
});

test("the two-card cap counts held blockers and refuses the entire publish", () => {
  const s = setup();
  const steps = [{ title: "Import", state: "current", blocker: access }, { title: "Polish", state: "next", blocker: access }];
  const original = s.publish(steps);
  const cards = s.e.ownerBlockerCards(s.lead);
  assert.equal(cards.filter((c) => c.orchestrator.held).length, 1);
  const third = { title: "Deploy", state: "next", blocker: access };
  const refusalNamesStandingCards = (err: Error) => (
    /at most 2 standing owner-blocker cards/.test(err.message) && cards.every((c) => err.message.includes(c.id))
  );
  assert.throws(() => s.publish([...steps, third]), refusalNamesStandingCards);
  const replacements = ["Deploy", "Document", "Announce"].map((title) => ({ title, state: "next", blocker: access }));
  assert.throws(() => s.publish(replacements), refusalNamesStandingCards);
  assert.deepEqual(s.e.leadStatus("demo"), original);
  assert.equal(s.cards().length, 2);
  assert.equal(s.e.workBoard({ project: "demo" }).projects[0]!.tasks.length, 2);
  s.publish([steps[0], third]);
  assert.equal(s.e.ownerBlockerCards(s.lead).length, 2);
});

test("a lead can file independent owner actions with status and later replace its plan without clearing them", () => {
  const s = setup();
  const owner_actions = [
    { key: "demo-grant", title: "Grant preview access", human_only: "owner_permission", manual: "Only the owner can grant the permission" },
    { key: "demo-login", title: "Sign in", human_only: "signin_mfa", url: "https://example.com/login" },
  ];
  s.publish([], { owner_actions });
  s.publish([], { owner_actions });
  s.publish([{ title: "Ship", state: "next" }]);
  const rows = s.db.prepare("SELECT key, state FROM owner_actions ORDER BY key").all();
  assert.deepEqual(rows.map((r) => [r.key, r.state]), [["demo-grant", "requested"], ["demo-login", "requested"]]);
});

test("a stored owner mark that isn't true reads as no status, so a later publish can't turn it into a card", () => {
  const status = (ownerBlocker: unknown) => JSON.stringify({ goal: "Ship", steps: [{ id: "t-1", title: "Get access", state: "current", blocker: "needs the key", ownerBlocker }], waitingOn: { kind: "none", ref: null, label: null }, blockers: [], updatedAt: 1, by: "lead:kite-app" });
  assert.equal(decodeStatus(status(true))?.steps[0]?.ownerBlocker, true);
  for (const junk of ["false", false, 1]) assert.equal(decodeStatus(status(junk)), null, JSON.stringify(junk));
});

test("an addressed status ask keeps its card until cleared, including after an answer", () => {
  const { e, lead, publish } = setup();
  const update = { working_on: ["Planning"], needs: "Owner: which day should we reserve the studio?" };
  const first = publish([], { update }).askCard!;
  assert.equal(e.needsYou().cards[0]?.id, first.id);
  assert.equal(e.decision(first.id)?.ask?.question, update.needs);
  assert.equal(publish([], { update }).askCard?.id, first.id);
  e.personAnswer(first.id, e.decision(first.id)!.rev, null, "Friday", "desktop");
  e.reconcileStatusAsks();
  assert.equal(publish([], { update }).askCard?.id, first.id);
  const other = publish([], { update: { ...update, needs: "Owner: choose a time" } }).askCard!;
  assert.notEqual(other.id, first.id);
  e.publishStatus(lead, { update: null });
  assert.deepEqual(e.needsYou().cards, []);
  assert.ok(e.decision(other.id)?.withdrawn?.moot);
});

test("a negative update, another person's wait or an existing review stays off the status-card queue", () => {
  const { e, lead, publish } = setup();
  for (const needs of [
    "Nothing from the owner right now",
    "Nothing else from you",
    "Nothing until the chairs arrive",
    "No review needed",
    "Until the checks settle",
    "The reviewer to merge the fix",
  ]) {
    publish([], { update: { working_on: ["Testing"], needs } });
    assert.deepEqual(e.needsYou().cards, []);
  }
  publish([], { update: { working_on: ["Testing"], needs: "Owner: choose the window" } });
  const d = e.needsYou().cards[0]!;
  e.personAnswer(d.id, d.rev, "dismiss", "Ask the facilitator", "desktop");
  assert.equal(e.decision(d.id)?.withdrawn?.moot, true);
  assert.match(e.decision(d.id)!.withdrawn!.reason, /Ask the facilitator/);
  assert.ok(e.items(30).some((item) => item.recipient === lead.address && item.ref === d.id && item.body.includes("Ask the facilitator")));
  assert.deepEqual(e.publishStatus(lead, {}).askCard?.id, d.id);
});

test("an existing review holds the owner's request without a second card", () => {
  const { e, lead, publish } = setup();
  e.deliver(
    lead,
    { title: "Setup guide", summary: "Ready to read", proof: [{ kind: "link", caption: "Guide", url: "https://example.org/guide" }] },
    { roots: [] },
  );
  publish([], { waiting_on: { kind: "owner" }, update: { working_on: ["Wrote the guide"], needs: "Owner: look over the setup guide" } });
  assert.equal(e.needsYou().cards.length, 0);
});

test("an unrelated review never withdraws an already filed status ask", () => {
  const { e, lead, publish } = setup();
  const update = { working_on: ["Planning"], needs: "Owner: choose a day" };
  const card = publish([], { update }).askCard!;
  e.deliver(
    lead,
    { title: "Draft", summary: "For review", proof: [{ kind: "link", caption: "Draft", url: "https://example.org/draft" }] },
    { roots: [] },
  );
  assert.equal(publish([], { update }).askCard?.id, card.id);
  assert.equal(e.decision(card.id)?.state, "asked");
});

test("the direct reply and its acknowledgement belong to the same status card", () => {
  const { e, lead, publish, at } = setup();
  const card = publish([], { update: { working_on: ["Planning"], needs: "Owner: choose a day" } }).askCard!;
  const answered = e.personAnswer(card.id, e.decision(card.id)!.rev, null, "Friday", "desktop");
  const message = e.items(30).find((item) => item.id === answered.answer!.source)!;
  assert.equal(message.kind, "owner.message");
  assert.equal(message.about, "decision:" + card.id);
  assert.ok(e.items(30).some((item) => item.recipient === "cos" && item.ref === message.id && !item.needsAck));
  const when = { pr: "https://github.com/example/sample/pull/3", when: "green" };
  const relay = e.send(lead, "cos", "The owner picked Friday", null, card.id);
  for (const id of [card.id, message.id, relay.id]) {
    assert.throws(() => e.ack(lead, id, "done", "Book it", when), /can.t be bound to a PR/);
  }
  at(1);
  e.ack(lead, card.id, "done", "Friday is booked");
  assert.equal(e.items(30).find((item) => item.id === message.id)?.state, "closed");
  assert.equal(e.decision(card.id)?.ack?.note, "Friday is booked");
});
