import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, migrate, type Db } from "../core/db.ts";
import { agentOwnerAction, changeOwnerAction, ownerActionParams, ownerActions } from "../core/owner-actions.ts";
import { Engine } from "../core/engine.ts";
import type { Agent } from "../core/model.ts";
import { openOwnerActionTerminal } from "../app/owner-action-terminal.ts";
import type { OwnerAction } from "../contract.ts";

const lead = { role: "lead", project: "demo", address: "lead:demo" } as Agent;
const request = { human_only: "owner_permission", op: "request", key: "demo-preview-access", title: "Grant access to the demo preview" } as const;

for (const role of ["lead", "cos"] as const) {
  test(`owner replies replace the note and reach the asking ${role} once per revision`, () => {
    const db = new DatabaseSync(":memory:");
    const engine = new Engine(db, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror() {}, changed() {}, log() {} });
    const requester = engine.register("requester", role, role === "lead" ? "demo" : null);
    agentOwnerAction(db, requester, { ...request, project: "demo", manual: "The owner can confirm the date" });
    const list = () => agentOwnerAction(db, requester, { op: "list", project: "demo" });
    const [row] = ownerActions(db);
    const target = { id: row!.id, rev: row!.rev };
    const messages = () => engine.items(20).filter(item => item.ref === target.id);
    engine.recordOwnerAction({ ...target, state: "reply", note: "Friday" });
    assert.deepEqual(list(), [{ ...row, state: "requested", note: "Friday", rev: 1, updated: ownerActions(db)[0]!.updated }]);
    assert.throws(() => engine.recordOwnerAction({ ...target, state: "done", note: "Stale" }), /changed/);
    assert.deepEqual(messages().map(m => [m.recipient, m.body]), [[requester.address, `The owner replied to “${row!.title}”.\nFriday`]]);
    engine.recordOwnerAction({ ...target, rev: 1, state: "reply", note: "Monday" });
    assert.equal(ownerActions(db)[0]!.note, "Monday");
    engine.recordOwnerAction({ ...target, rev: 2, state: "done", note: "Monday at noon" });
    const done = ownerActions(db)[0]!;
    assert.deepEqual([done.state, done.note, done.rev], ["done", "Monday at noon", 3]);
    assert.equal(messages().length, 3);
    assert.deepEqual(messages().filter(m => m.body.includes("Monday at noon")).map(m => [m.recipient, m.body]),
      [[requester.address, `The owner marked done “${row!.title}”.\nMonday at noon`]]);
    assert.throws(() => engine.recordOwnerAction({ ...target, rev: 3, state: "reply", note: "Late" }), /reopen/);
  });
}

test("a paste action rejects both reply buttons before storing the note or messaging the requester", () => {
  const db = new DatabaseSync(":memory:");
  const engine = new Engine(db, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror() {}, changed() {}, log() {} });
  agentOwnerAction(db, lead, { ...request, action: { kind: "paste", name: "Access code" } });
  const [row] = ownerActions(db);
  for (const state of ["reply", "done"] as const) {
    assert.throws(() => engine.recordOwnerAction({ id: row!.id, rev: 0, state, note: "example" }), /Secrets form/);
  }
  assert.deepEqual(ownerActions(db), [row]);
  assert.equal(engine.items(20).length, 0);
});

test("owner commitments survive agent takeover, return, completion, and request retries", () => {
  const db = new DatabaseSync(":memory:") as unknown as Db;
  migrate(db);
  const manualRequest = { ...request, manual: "Project settings require owner access" };
  agentOwnerAction(db, lead, manualRequest);
  const [row] = ownerActions(db);
  const id = row!.id;
  changeOwnerAction(db, id, 0, "accepted", "owner", "");
  agentOwnerAction(db, lead, { op: "take_over", id, rev: 1, note: "Preview settings available" });
  assert.equal(ownerActions(db)[0]?.state, "agent");
  assert.throws(() => changeOwnerAction(db, id, 1, "done", "owner", ""), /changed/);
  agentOwnerAction(db, lead, { op: "return", id, rev: 2, note: "Need workspace administrator approval" });
  assert.throws(() => agentOwnerAction(db, lead, { op: "complete", id, rev: 3 }), /note/);
  assert.throws(() => agentOwnerAction(db, { ...lead, project: "other" }, { op: "complete", id, rev: 3, note: "Checked" }), /not found/i);
  agentOwnerAction(db, lead, { op: "complete", id, rev: 3, note: "Confirmed the preview opens" });
  agentOwnerAction(db, lead, manualRequest);
  const history = ownerActions(db);
  assert.equal(history.length, 1);
  assert.equal(history[0]?.state, "done");
  assert.equal(history[0]?.note, "Confirmed the preview opens");
  assert.equal(changeOwnerAction(db, id, 4, "accepted", "owner", "").state, "accepted");
});

test("owner requests need a runnable action or a one-line manual reason", () => {
  const db = new DatabaseSync(":memory:") as unknown as Db;
  migrate(db);
  assert.throws(() => agentOwnerAction(db, lead, request), /demo-preview-access.*action\.command.*action\.url.*manual/);
  assert.throws(() => agentOwnerAction(db, lead, { ...request, manual: "\nAsk the owner" }), /one nonblank line/);
  assert.deepEqual(ownerActions(db), []);
  const link = { kind: "link", url: "https://example.com/preview" } as const;
  agentOwnerAction(db, lead, { ...request, url: link.url });
  agentOwnerAction(db, lead, { ...request, action: link });
  assert.deepEqual(ownerActions(db)[0]?.action, link);
});

test("worker threads ask their lead to request actions and keep project-scoped follow-ups", () => {
  const db = new DatabaseSync(":memory:") as unknown as Db;
  migrate(db);
  const worker = { ...lead, role: "thread", address: "thread:demo:1" } as Agent;
  const linkRequest = { ...request, url: "https://example.com/preview" };
  assert.throws(() => agentOwnerAction(db, worker, linkRequest), /Ask your lead with orch_ask/);
  assert.deepEqual(ownerActions(db), []);
  agentOwnerAction(db, lead, linkRequest);
  assert.deepEqual(agentOwnerAction(db, worker, { op: "list" }), ownerActions(db));
  const [row] = ownerActions(db);
  agentOwnerAction(db, worker, { op: "take_over", id: row!.id, rev: 0, note: "Access granted" });
  assert.equal(ownerActions(db)[0]?.actor, worker.address);
  agentOwnerAction(db, worker, { op: "return", id: row!.id, rev: 1, note: "Open the preview settings" });
  assert.equal(ownerActions(db)[0]?.state, "requested");
});

test("bb destinations are structured and paste actions take only a Secrets request name", () => {
  const db = new DatabaseSync(":memory:") as unknown as Db;
  migrate(db);
  const paste = { kind: "paste", name: "PREVIEW_ACCESS_CODE" };
  assert.equal(ownerActionParams.safeParse({ ...request, action: { ...paste, value: "sample" } }).success, false);
  const bb = { kind: "bb", target: { kind: "page", subPath: "needs-you" }, step: "Review the open actions" };
  assert.equal(ownerActionParams.safeParse({ ...request, action: { ...bb, target: { kind: "page", subPath: "../settings" } } }).success, false);
  for (const kind of ["thread", "project"]) {
    const key = kind === "thread" ? "threadId" : "projectId";
    for (const id of ["../other", "a/b", "a%2fb", "..", "a?b"]) {
      assert.equal(ownerActionParams.safeParse({ ...request, action: { ...bb, target: { kind, [key]: id } } }).success, false);
    }
  }
  for (const url of ["javascript:alert(1)", "file:///preview", "data:text/plain,test"]) {
    assert.equal(ownerActionParams.safeParse({ ...request, url }).success, false);
    assert.equal(ownerActionParams.safeParse({ ...request, action: { kind: "link", url } }).success, false);
  }
  agentOwnerAction(db, lead, ownerActionParams.parse({ ...request, action: JSON.stringify(paste) }));
  agentOwnerAction(db, lead, ownerActionParams.parse({ ...request, key: "preview-settings", action: bb }));
  assert.deepEqual(ownerActions(db).find((row) => row.key === request.key)?.action, paste);
  assert.deepEqual(ownerActions(db).find((row) => row.key === "preview-settings")?.action, bb);
});
test("controls are refused before commands can be stored, including at the ends", () => {
  const db = new DatabaseSync(":memory:") as unknown as Db;
  migrate(db);
  const controlPoints = [
    ...Array.from({ length: 32 }, (_, i) => i),
    ...Array.from({ length: 33 }, (_, i) => 127 + i),
    0x2028, 0x2029, 0x202e,
  ];
  for (const point of controlPoints) {
    const control = String.fromCodePoint(point);
    for (const action of [
      { kind: "command", command: `printf sample${control}` },
      { kind: "interactive", command: `${control}printf sample`, steps: ["Read the result"] },
    ]) {
      assert.equal(ownerActionParams.safeParse({ ...request, action }).success, false, `U+${point.toString(16)}`);
    }
  }
  assert.throws(() => agentOwnerAction(db, lead, { ...request, action: { kind: "command", command: "printf sample\n" } }, "demo-host"), /control characters/);
  assert.deepEqual(ownerActions(db), []);
  for (const cwd of ["preview", "/demo/preview ", " /demo/preview", "C:preview"]) {
    assert.equal(ownerActionParams.safeParse({ ...request, action: { kind: "command", command: "printf sample", cwd } }).success, false);
  }
  const action = { kind: "interactive", command: " printf 'démo' ", steps: ["Read the result"], undo: "Discard the sample" } satisfies OwnerAction["action"];
  agentOwnerAction(db, lead, { ...request, action }, "demo-host");
  agentOwnerAction(db, lead, { ...request, action: { ...action, host: "demo-host" } });
  assert.deepEqual(ownerActions(db)[0]?.action, { ...action, host: "demo-host" });
  agentOwnerAction(db, lead, { ...request, action: { ...action, command: "printf other" } }, "demo-host");
  assert.deepEqual(ownerActions(db)[0]?.action, { ...action, host: "demo-host", command: "printf other" });
});

test("completed legacy requests without a payload replay unchanged", () => {
  const db = new DatabaseSync(":memory:") as unknown as Db;
  migrate(db);
  for (const [index, title] of ["Review the proposal", "Choose a design", "Confirm the update", "Approve the preview"].entries()) {
    const key = `legacy-${index}`;
    db.prepare("INSERT INTO owner_actions (id, project, key, title, actor, updated, state, rev) VALUES (?, 'demo', ?, ?, 'owner', 1, 'done', 2)").run(key, key, title);
    const before = ownerActions(db);
    agentOwnerAction(db, lead, { op: "request", key, title });
    assert.deepEqual(ownerActions(db), before);
  }
});

test("the migration preserves open actions without a payload", () => {
  const db = new DatabaseSync(":memory:") as unknown as Db;
  db.exec("CREATE TABLE _migrations (id INTEGER PRIMARY KEY)");
  MIGRATIONS.forEach((sql, index) => {
    if (sql.startsWith("ALTER TABLE owner_actions")) return;
    db.prepare("INSERT INTO _migrations VALUES (?)").run(index);
    if (sql.startsWith("CREATE TABLE owner_actions")) db.exec(sql);
  });
  db.exec("INSERT INTO owner_actions (id, project, key, title, actor, updated) VALUES ('legacy', 'demo', 'sample', 'Review sample', 'lead:demo', 1)");
  db.exec("INSERT INTO owner_actions (id, project, key, title, actor, updated, state, rev) VALUES ('older', 'demo', 'older', 'Review setup', 'owner', 2, 'accepted', 1)");
  migrate(db);
  const rows = ownerActions(db);
  assert.equal(rows.find((row) => row.id === "legacy")?.action, null);
  assert.equal(rows.find((row) => row.id === "older")?.requester, "");
  const accepted = changeOwnerAction(db, "legacy", 0, "accepted", "owner", "");
  assert.equal(accepted.human_only, null);
  assert.equal(accepted.state, "accepted");
  assert.equal(accepted.requested_at, 1);
  assert.equal(accepted.requester, "lead:demo");
  assert.equal(changeOwnerAction(db, "legacy", 1, "done", "owner", "").state, "done");
});

test("the terminal stages the exact shown command only after revision-checked acceptance", async () => {
  const db = new DatabaseSync(":memory:") as unknown as Db;
  migrate(db);
  const command = " printf '%s' '<demo>& démo \\ sample' ";
  agentOwnerAction(db, lead, { ...request, action: { kind: "command", command, cwd: "/demo/preview" } }, "demo-host");
  const [row] = ownerActions(db);
  const calls: unknown[] = [];
  const terminal = { id: "", hostId: "demo-host", initialCwd: "/demo/preview", status: "running" };
  const accept = async ({ id, rev, state }: { id: string; rev: number; state: "accepted" }) => {
    calls.push({ id, rev, state });
    try {
      changeOwnerAction(db, id, rev, state, "owner", "");
      return { ok: true };
    } catch {
      return { ok: false };
    }
  };
  const terminals = {
    async create(args: { id: string }) { calls.push(args); terminal.id = args.id; return terminal; },
    async close(args: unknown) { calls.push(args); return terminal; },
    async input(args: { terminalId: string; dataBase64: string }) {
      calls.push({ terminalId: args.terminalId, text: Buffer.from(args.dataBase64, "base64").toString("utf8") });
      return terminal;
    },
  } as Parameters<typeof openOwnerActionTerminal>[2];
  const open = async (args: { terminalId: string }) => {
    calls.push(args);
    return true;
  };
  assert.equal(await openOwnerActionTerminal(row!, accept, terminals, open), "opened");
  assert.match(terminal.id, /^term_[23456789abcdefghijkmnpqrstuvwxyz]{10}$/);
  assert.deepEqual([...calls], [
    { id: row!.id, rev: 0, state: "accepted" },
    { id: terminal.id, scope: { kind: "host_path", hostId: "demo-host", cwd: "/demo/preview" }, start: { mode: "shell" }, cols: 120, rows: 32 },
    { terminalId: terminal.id },
    { terminalId: terminal.id, text: command },
  ]);
  calls.length = 0;
  assert.equal(await openOwnerActionTerminal(row!, accept, terminals, open), "refused");
  assert.deepEqual([...calls], [{ id: row!.id, rev: 0, state: "accepted" }]);
  calls.length = 0;
  for (const control of ["\u001b", "\u2028", "\u2029"]) {
    assert.equal(await openOwnerActionTerminal({ ...row!, action: { kind: "command", command: `printf sample${control}`, host: "demo-host", cwd: "/demo/preview" } }, accept, terminals, open), "unavailable");
  }
  assert.equal(calls.length, 0);
  assert.equal(await openOwnerActionTerminal(ownerActions(db)[0]!, accept, terminals, async (args) => { calls.push(args); return false; }), "unavailable");
  assert.deepEqual(calls.slice(2), [{ terminalId: terminal.id }, { terminalId: terminal.id, mode: "force" }]);
  calls.length = 0;
  terminal.initialCwd = "/demo/other";
  assert.equal(await openOwnerActionTerminal(ownerActions(db)[0]!, accept, terminals, open), "unavailable");
  assert.deepEqual(calls.slice(2), [{ terminalId: terminal.id, mode: "force" }]);
  terminal.initialCwd = "/demo/preview";
  calls.length = 0;
  const rejectedInput = { ...terminals, async input() { throw new Error("input rejected"); } };
  assert.equal(await openOwnerActionTerminal(ownerActions(db)[0]!, accept, rejectedInput, open), "unavailable");
  assert.deepEqual(calls.slice(2), [{ terminalId: terminal.id }, { terminalId: terminal.id, mode: "force" }]);
  calls.length = 0;
  const lostCreateResponse = {
    ...terminals,
    async create({ id }: Parameters<typeof terminals.create>[0]) {
      terminal.id = id!;
      throw new Error("response lost");
    },
  };
  assert.equal(await openOwnerActionTerminal(ownerActions(db)[0]!, accept, lostCreateResponse, open), "unavailable");
  assert.match(terminal.id, /^term_[23456789abcdefghijkmnpqrstuvwxyz]{10}$/);
  assert.deepEqual(calls.slice(1), [{ terminalId: terminal.id, mode: "force" }]);
});

test("an unanswered recheck goes stale once, and a legacy ack starts a fresh period", () => {
  const db = new DatabaseSync(":memory:");
  let now = Date.now();
  const e = new Engine(db as never, { now: () => now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} });
  const requester = e.register("T-lead", "lead", "demo");
  const day = 86_400_000;
  const due = now + 1000;
  const req = ownerActionParams.parse({ ...request, manual: "The owner must grant access", due_at: JSON.stringify(new Date(due).toISOString()) });
  assert.equal(req.due_at, due);
  assert.equal(ownerActionParams.parse({ ...req, due_at: String(due) }).due_at, due);
  agentOwnerAction(db, requester, req);
  const row = () => ownerActions(db)[0]!;
  const id = row().id;
  const mail = () => e.items(50).filter(item => item.ref === id);
  e.tick();
  assert.equal(mail().length, 0);
  agentOwnerAction(db, requester, { ...req, due_at: undefined });
  assert.equal(row().rev, 0);
  assert.equal(row().due_at, due);
  now = due;
  e.tick();
  const first = mail()[0]!;
  assert.equal(first.recipient, requester.address);
  now += day / 2 - 1;
  e.tick();
  assert.equal(row().stale, false);
  now++;
  e.tick();
  assert.equal(row().stale, true);
  now += day * 5;
  e.tick();
  assert.equal(mail().length, 1);
  assert.throws(() => e.ack(requester, first.id, "refused", null), /reason/);
  e.ack(requester, first.id, "done", null);
  assert.equal(e.batch.readAt(first.id), now);
  assert.equal(row().confirmed_at, now);
  assert.equal(row().stale, false);
  e.tick();
  now += day - 1;
  e.tick();
  assert.equal(mail().length, 1);
  now++;
  e.tick();
  assert.equal(mail().length, 2);
  const second = mail().find(item => item.id !== first.id)!;
  const cos = e.register("T-cos", "cos", null);
  e.retire(requester.threadId);
  e.tick();
  assert.equal(mail().find(item => item.id === second.id)?.recipient, cos.address);
  e.ack(cos, second.id, "superseded", "The cutoff passed");
  assert.equal(row().state, "withdrawn");
  assert.equal(row().note, "The cutoff passed");
  const nextLead = e.register("T-next", "lead", "demo");
  agentOwnerAction(db, nextLead, req);
  assert.equal(ownerActions(db).length, 1);
  assert.equal(row().state, "withdrawn");
  const next = { ...req, title: "Grant access for a new preview" };
  assert.throws(() => agentOwnerAction(db, nextLead, { ...next, rev: 0 }), /no longer open/);
  agentOwnerAction(db, nextLead, next);
  assert.throws(() => agentOwnerAction(db, nextLead, { ...req, rev: 0 }), /changed/);
  assert.equal(ownerActions(db).length, 2);
  assert.ok(ownerActions(db).some(action => action.id !== id && action.state === "requested"));
});

test("the first sweep rechecks migrated open requests and routes a retired requester's recheck to the CoS", () => {
  const db = new DatabaseSync(":memory:");
  const migration = MIGRATIONS.findIndex(sql => sql.startsWith("ALTER TABLE owner_actions RENAME"));
  db.exec("CREATE TABLE _migrations (id INTEGER PRIMARY KEY)");
  for (const [index, sql] of MIGRATIONS.slice(0, migration).entries()) {
    db.exec(sql);
    db.prepare("INSERT INTO _migrations VALUES (?)").run(index);
  }
  const now = Date.now();
  for (const state of ["requested", "done"]) {
    db.prepare("INSERT INTO owner_actions(id,project,key,title,state,actor,requested_at,requester,updated) VALUES (?, 'demo', ?, 'Grant access', ?, 'owner', ?, 'lead:demo', ?)").run(state, state, state, now, now);
  }
  const e = new Engine(db as never, { now: () => now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} });
  e.register("T-lead", "lead", "demo");
  db.prepare("UPDATE agents SET retired_at=? WHERE thread_id='T-lead'").run(now);
  e.tick();
  e.tick();
  assert.deepEqual(e.items(50).filter(i => i.ref === "requested" || i.ref === "done").map(i => [i.ref, i.recipient]), [["requested", "cos"]]);
});

test("a retiring requester's in-flight delivery cannot mark the handoff to the CoS delivered", async () => {
  const db = new DatabaseSync(":memory:");
  const recipients: string[] = [];
  let release!: () => void;
  const sending = new Promise<void>(resolve => { release = resolve; });
  const engine = new Engine(db as never, {
    now: Date.now, mirror() {}, changed() {}, log() {},
    async deliver(thread, _, item) {
      if (item.kind === "message") {
        recipients.push(thread);
        if (thread === "requester") await sending;
      }
      return { delivery: "sent" };
    },
  }, { batchInbox: false });
  const lead = engine.register("requester", "lead", "demo");
  engine.register("fallback", "cos", null);
  agentOwnerAction(db, lead, { ...request, manual: "The owner must grant access", due_at: 0 });
  engine.tick();
  const delivery = engine.flush();
  engine.retire(lead.threadId);
  release();
  await delivery;
  await engine.flush();
  assert.deepEqual(recipients, ["requester", "fallback"]);
});

test("only the requester or its assigned CoS can answer or edit, including through an old ack", () => {
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror() {}, changed() {}, log() {} });
  const requester = e.register("owner-action-lead", "lead", "demo");
  const worker = e.register("worker", "thread", "demo", requester.threadId);
  const other = e.register("other-lead", "lead", "other");
  const steward = e.register("steward", "steward", null);
  const cos = e.register("cos", "cos", null);
  const req = { ...request, manual: "Only the owner can grant access", due_at: 0 };
  agentOwnerAction(db, requester, req);
  e.tick();
  const row = ownerActions(db)[0]!;
  const item = e.items(50).find(i => i.ref === row.id)!;
  for (const caller of [worker, other, steward, cos]) {
    const scope = { project: "demo", id: row.id, rev: row.rev };
    assert.throws(() => agentOwnerAction(db, caller, { ...scope, op: "confirm" }), /requester|own project/);
    assert.throws(() => agentOwnerAction(db, caller, { ...scope, op: "withdraw", reason: "Expired" }), /requester|own project/);
    assert.throws(() => agentOwnerAction(db, caller, { ...req, ...scope, title: "Changed step" }), /requester|own project|Ask your lead/);
    assert.throws(() => e.ack(caller, item.id, "done", null), /sent to/);
  }
  db.prepare("UPDATE items SET recipient=? WHERE id=?").run(other.address, item.id);
  assert.throws(() => e.ack(other, item.id, "done", null), /Only the requester/);
  db.prepare("UPDATE items SET recipient='cos' WHERE id=?").run(item.id);
  agentOwnerAction(db, cos, { ...req, project: "demo", title: "Changed step" });
  assert.equal(ownerActions(db)[0]!.requester, requester.address);
  assert.throws(() => agentOwnerAction(db, cos, { op: "confirm", project: "demo", id: row.id, rev: 1 }), /Only the requester/);
});

test("dead rechecks only reach the requester or CoS, and closing dead mail releases the next period", () => {
  const db = new DatabaseSync(":memory:");
  let now = Date.now();
  const e = new Engine(db, { now: () => now, deliver: async () => ({ delivery: "sent" }), mirror() {}, changed() {}, log() {} }, { ownerActionRecheckMs: 1000 });
  const requester = e.register("lead", "lead", "demo");
  const other = e.register("other", "lead", "other");
  const cos = e.register("cos", "cos", null);
  for (const key of ["single", "bulk"]) agentOwnerAction(db, requester, { ...request, key, due_at: 0, manual: "Owner sign-in required" });
  e.tick();
  const mail = () => e.items(100).filter(i => i.kind === "message");
  const first = mail();
  assert.equal(first.length, 2);
  const id = first[0]!.id;
  db.exec("UPDATE items SET state='dead' WHERE kind='message'");
  assert.throws(() => e.reroute(cos, id, other.address, null), /requester or the CoS/);
  assert.equal(e.reroute(cos, id, cos.address, null).recipient, cos.address);
  db.prepare("UPDATE items SET state='dead' WHERE id=?").run(id);
  assert.equal(e.reroute(cos, id, requester.address, null).recipient, requester.address);
  db.prepare("UPDATE items SET state='dead' WHERE id=?").run(id);
  e.closeDead(cos, id, "done", null);
  assert.equal(e.closeDeadFiltered(cos, { recipient: requester.address }, "refused", null).count, 1);
  assert.ok(ownerActions(db).every(a => a.state === "requested" && a.confirmed_at == null));
  now += 999;
  e.tick();
  assert.equal(mail().length, 2);
  now++;
  e.tick();
  assert.equal(mail().length, 4);
});

test("upgrade rechecks share bounded ticks between requesters, including a shared CoS fallback", () => {
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror() {}, changed() {}, log() {} });
  e.register("cos", "cos", null);
  for (let group = 0; group < 12; group++) {
    const project = `team-${group}`;
    const lead = e.register(project, "lead", project);
    for (let n = 0; n < 3; n++) {
      const id = `${project}-${n}`;
      db.prepare("INSERT INTO owner_actions(id,project,key,title,actor,updated,requester,upgrade_recheck) VALUES (?,?,?,?,?,0,?,1)")
        .run(id, project, id, id, lead.address, lead.address);
    }
    if (group < 2) e.retire(lead.threadId);
  }
  const sent = () => e.items(100).filter(i => i.kind === "message");
  e.tick();
  const first = sent();
  assert.equal(first.length, 20);
  for (const who of new Set(first.map(i => i.recipient))) assert.ok(first.filter(i => i.recipient === who).length <= 2);
  assert.deepEqual(first.filter(i => i.recipient === "cos").map(i => i.ref).sort(), ["team-0-0", "team-0-1"]);
  for (let i = 0; i < 3; i++) e.tick();
  assert.equal(sent().length, 36);
  assert.equal(new Set(sent().map(i => i.ref)).size, 36);
});

test("replaying a withdrawn command from another machine keeps the original withdrawal", () => {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  const req = { ...request, action: { kind: "command", command: "setup" } } as const;
  agentOwnerAction(db, lead, req, "first-host");
  const [original] = ownerActions(db);
  agentOwnerAction(db, lead, { op: "withdraw", id: original!.id, rev: original!.rev, reason: "Access expired" });
  agentOwnerAction(db, lead, req, "second-host");
  assert.deepEqual(ownerActions(db).map(row => row.state), ["withdrawn"]);
  agentOwnerAction(db, lead, { ...req, action: { ...req.action, host: "second-host" } });
  assert.ok(ownerActions(db).some(row => row.state === "requested" && row.action?.kind === "command" && row.action.host === "second-host"));
});

for (const answer of ["ack", "edit"] as const) {
  test(`an ${answer} one second before an unchanged deadline waits for the next recheck period`, t => {
    const db = new DatabaseSync(":memory:");
    let now = Date.now();
    t.mock.method(Date, "now", () => now);
    const e = new Engine(db, { now: () => now, deliver: async () => ({ delivery: "sent" }), mirror() {}, changed() {}, log() {} },
      { ownerActionRecheckMs: 10_000, ownerActionStaleMs: 2_000 });
    const requester = e.register("requester", "lead", "demo");
    const due = now + 19_000;
    const req = { ...request, due_at: due, manual: "Owner sign-in required" };
    agentOwnerAction(db, requester, req);
    const row = ownerActions(db)[0]!;
    const messages = () => e.items(50).filter(item => item.ref === row.id);
    now += 10_000;
    e.tick();
    assert.equal(messages().length, 1);
    const issued = now;
    now = due - 1000;
    if (answer === "ack") e.ack(requester, messages()[0]!.id, "done", null);
    else agentOwnerAction(db, requester, { ...req, title: "Sign in for preview", rev: row.rev });
    for (const time of [due, due + 8999]) {
      now = time;
      e.tick();
      assert.equal(messages().length, 1);
      assert.equal(ownerActions(db)[0]!.stale, false);
      assert.equal(db.prepare("SELECT recheck_at FROM owner_actions").get()!.recheck_at, issued);
    }
    now = due + 9000;
    e.tick();
    assert.equal(messages().length, 2);
  });
}

test("a routed CoS title edit keeps a terminal action on its original host", () => {
  for (const action of [{ kind: "command", command: "setup" }, { kind: "interactive", command: "setup", steps: ["Choose the preview"] }] as const) {
    const db = new DatabaseSync(":memory:");
    const e = new Engine(db, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror() {}, changed() {}, log() {} });
    const requester = e.register("requester", "lead", "demo");
    const cos = e.register("cos", "cos", null);
    const req = ownerActionParams.parse({ ...request, action, due_at: 0 });
    agentOwnerAction(db, requester, req, "original-host");
    e.retire(requester.threadId);
    e.tick();
    agentOwnerAction(db, cos, { ...req, project: "demo", title: "Set up the new preview" }, "fallback-host");
    assert.deepEqual(ownerActions(db)[0]!.action, { ...action, host: "original-host" });
  }
});

test("a new terminal action under a withdrawn key uses the current requester's host", () => {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  const req = { ...request, action: { kind: "command", command: "old-setup" } } as const;
  agentOwnerAction(db, lead, req, "original-host");
  const original = ownerActions(db)[0]!;
  agentOwnerAction(db, lead, { op: "withdraw", id: original.id, rev: original.rev, reason: "Setup expired" });
  agentOwnerAction(db, lead, { ...req, action: { kind: "command", command: "new-setup" } }, "current-host");
  const replacement = ownerActions(db).find(row => row.state === "requested")!;
  assert.notEqual(replacement.id, original.id);
  assert.deepEqual(replacement.action, { kind: "command", command: "new-setup", host: "current-host" });
});
