import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, migrate, type Db } from "../core/db.ts";
import { agentOwnerAction, changeOwnerAction, ownerActionParams, ownerActions } from "../core/owner-actions.ts";
import type { Agent } from "../core/model.ts";
import { openOwnerActionTerminal } from "../app/owner-action-terminal.ts";
import type { OwnerAction } from "../contract.ts";

const lead = { role: "lead", project: "demo", address: "lead:demo" } as Agent;
const request = { human_only: "owner_permission", op: "request", key: "demo-preview-access", title: "Grant access to the demo preview" } as const;

test("owner commitments survive agent takeover, return, completion, and request retries", () => {
  const db = new DatabaseSync(":memory:") as unknown as Db;
  migrate(db);
  const manualRequest = { ...request, manual: "Project settings require owner access" };
  agentOwnerAction(db, lead, manualRequest);
  assert.throws(() => agentOwnerAction(db, lead, { ...manualRequest, title: "Pick a demo date" }), /key already identifies/);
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
  assert.throws(() => agentOwnerAction(db, lead, { ...request, action: { ...action, command: "printf other" } }, "demo-host"), /key already identifies/);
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
    if (sql.startsWith("ALTER TABLE owner_actions ADD COLUMN")) return;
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
