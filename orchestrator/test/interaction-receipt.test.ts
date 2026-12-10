import { after, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../server.ts";
import { Engine, type DeliverResult } from "../core/engine.ts";
import { CHANGED_CHANNEL, WRITES } from "../contract.ts";
import { touches } from "../change-notice.ts";

const dirs: string[] = [];
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function bootServer() {
  const root = mkdtempSync(join(tmpdir(), "orch-ix-receipt-"));
  dirs.push(root);
  mkdirSync(join(root, "projects"), { recursive: true });
  const db = Object.assign(new DatabaseSync(join(root, "data.db")), { name: join(root, "data.db") });
  const routes = new Map<string, (c: unknown) => Promise<Response>>();
  const services = new Map<string, { start: (signal: AbortSignal) => Promise<void> }>();
  const notices: unknown[] = [];
  let status = "pending";
  let resolves = 0;

  const noop = new Proxy(() => Promise.resolve({}), { get: () => noop });
  const sdk: Record<string, unknown> = {
    threads: {
      interactions: {
        get: async ({ interactionId }: { interactionId: string }) => ({
          id: interactionId,
          status,
          kind: "user_question",
          payload: {
            kind: "user_question",
            questions: [{ id: "q1", shortLabel: "Pick", prompt: "Which?", options: [{ label: "A", value: "A", description: "" }], multiSelect: false, required: true }],
          },
        }),
        resolve: async () => {
          resolves++;
          status = "resolved";
          return {};
        },
        listPending: async () => [],
      },
      queuedMessages: { list: async () => [] },
      list: async () => [],
      get: async () => ({ status: "idle" }),
    },
  };
  const bb: unknown = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "settings")
          return {
            define: (schema: Record<string, { default: unknown }>) => {
              const v: Record<string, unknown> = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
              Object.assign(v, { batchInbox: false, stateDir: join(root, "state"), projectsDir: join(root, "projects"), memoryConfig: "", diskPath: root });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => db, kv: noop };
        if (k === "agents") return noop;
        if (k === "cli") return { register: () => {} };
        if (k === "http") return { route: (_m: string, path: string, h: (c: unknown) => Promise<Response>) => routes.set(path, h) };
        if (k === "realtime") return { publish: (ch: string, payload: unknown) => { if (ch === CHANGED_CHANNEL) notices.push(payload); } };
        if (k === "sdk") return new Proxy(sdk, { get: (s, n) => s[String(n)] ?? noop });
        if (k === "background") return { service: (name: string, svc: { start: (signal: AbortSignal) => Promise<void> }) => services.set(name, svc) };
        if (k === "log") return { info() {}, warn() {}, error() {} };
        return noop;
      },
    },
  );
  await plugin(bb as never);
  const ac = new AbortController();
  void services.get("memory")?.start(ac.signal);
  await new Promise((r) => setTimeout(r, 200));
  notices.length = 0;
  const e = new Engine(db as never, { now: () => Date.now(), deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror() {}, changed() {}, log() {} }, { batchInbox: false });
  e.register("T-cos", "cos", null);
  e.createProject("otter", "normal", "cos", "otter", "Test.");
  e.register("T-lead", "lead", "otter");

  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const all: Record<string, string> = { origin: "http://app.test", "sec-fetch-site": "same-origin", ...headers };
    const c = {
      req: { url: "http://app.test/x", header: (n: string) => all[n.toLowerCase()], json: async () => body },
      json: (b: unknown, st = 200) => new Response(JSON.stringify(b), { status: st }),
    };
    const res = await routes.get(path)!(c);
    return { status: res.status, json: (await res.json()) as { ok: boolean; result?: unknown; error?: { kind: string; message: string } } };
  };
  return { db, post, notices, getResolves: () => resolves, stop: () => ac.abort() };
}

test("Must 1: interactionAnswer replays keyed Retry as ok and publishes a needsYou change notice", async () => {
  const s = await bootServer();
  const key = "0123456789abcdef0123456789abcdef";
  const body = { threadId: "T-lead", interactionId: "ix-1", answers: { q1: { selected: ["A"] } } };

  const first = await s.post(WRITES.interactionAnswer, body, { "idempotency-key": key });
  assert.equal(first.status, 200);
  assert.equal(first.json.ok, true);
  assert.equal(s.getResolves(), 1);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(s.notices.some((n) => touches(n, "needsYou")), "interactionAnswer must publish a change notice touching needsYou");

  const retry = await s.post(WRITES.interactionAnswer, body, { "idempotency-key": key });
  assert.equal(retry.status, 200, "keyed retry after lost response must succeed instead of 409");
  assert.equal(retry.json.ok, true);
  assert.equal(s.getResolves(), 1, "keyed retry must not resolve twice");

  const otherClient = await s.post(WRITES.interactionAnswer, body, { "idempotency-key": "fedcba9876543210fedcba9876543210" });
  assert.equal(otherClient.status, 409, "a different key on an already-answered question still gets 409 conflict");
  s.stop();
  s.db.close();
});

test("Should 6: pruneWriteReceipts deletes expired receipts and keeps recent ones", async () => {
  const { pruneWriteReceipts } = await import("../core/db.ts");
  const db = new DatabaseSync(":memory:");
  const { migrate } = await import("../core/db.ts");
  migrate(db);
  const now = 100 * 86_400_000;
  db.prepare("INSERT INTO owner_write_receipts(path, key, result, created_at) VALUES (?, ?, ?, ?)").run("/answer", "old1", "1", now - 8 * 86_400_000);
  db.prepare("INSERT INTO owner_write_receipts(path, key, result, created_at) VALUES (?, ?, ?, ?)").run("/answer", "new1", "2", now - 2 * 86_400_000);
  const deleted = pruneWriteReceipts(db, now);
  assert.equal(deleted, 1);
  const left = db.prepare("SELECT key FROM owner_write_receipts").all() as { key: string }[];
  assert.deepEqual(left.map((r) => r.key), ["new1"]);
  db.close();
});
