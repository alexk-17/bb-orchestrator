import { test, after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../server.ts";
import { Engine } from "../core/engine.ts";

const scratch = mkdtempSync(join(tmpdir(), "orch-rpc-speed-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

async function fixture(listFails = false) {
  const root = mkdtempSync(join(scratch, "read-"));
  mkdirSync(join(root, "projects"));
  const db = Object.assign(new DatabaseSync(join(root, "data.db")), { name: join(root, "data.db") });
  const e = new Engine(db as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} });
  const agents = Array.from({ length: 64 }, (_, i) => e.register(`T-${i}`, "lead", `p${i}`));
  const failures = new Map<string, Error>(listFails ? [["threads.list", new Error("timeout")]] : []);
  const eventHandlers = new Map<string, ((ev: any) => void)[]>();
  let inFlight = 0;
  let most = 0;
  const later = <T>(v: T) => {
    most = Math.max(most, ++inFlight);
    return new Promise<T>((r) => setTimeout(() => (inFlight--, r(v)), 100));
  };
  const calls: string[] = [];
  const sdk = (path: string[]): any =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === "then" ? undefined : sdk([...path, String(k)])),
      apply: (_t, _this, args: any[]) => {
        const p = path.join(".");
        calls.push(p);
        if (failures.has(p)) return Promise.reject(failures.get(p));
        if (p === "threads.context") return later({ usage: { usedTokens: 12, modelContextWindow: 40 } });
        if (p === "threads.list") return later(args[0].threadIds.map((id: string) => ({ id, title: id, hasPendingInteraction: Number(id.slice(2)) % 2 === 0 })));
        if (p === "threads.interactions.list") return later(Number(args[0].threadId.slice(2)) % 2 ? [] : [{ id: `q-${args[0].threadId}`, status: "pending", kind: "prompt" }]);
        if (p === "threads.get") return later({ title: `title ${args[0].threadId}` });
        return later({});
      },
    });
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
  const rpc: Record<string, (input: unknown) => Promise<{ interactions: { threadId: string }[] }>> = {};
  const bb: any = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "settings")
          return {
            define: (schema: Record<string, { default: unknown }>) => {
              const v: any = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
              Object.assign(v, { stateDir: join(root, "state"), projectsDir: join(root, "projects"), memoryConfig: "", diskPath: root });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => db, kv: noop };
        if (k === "sdk") return sdk([]);
        if (k === "rpc") return { register: (_c: unknown, h: typeof rpc) => Object.assign(rpc, h) };
        if (k === "events") return { on: (name: string, fn: (ev: any) => void) => { const list = eventHandlers.get(name) ?? []; list.push(fn); eventHandlers.set(name, list); } };
        if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
        return noop;
      },
    },
  );
  await plugin(bb);
  calls.length = 0;
  return { e, rpc, agents, calls, failures, emit: (name: string, ev: any) => { for (const fn of eventHandlers.get(name) ?? []) fn(ev); }, peak: () => most };
}

test("a cold sidebar roster batches 64 agents", async () => {
  const { rpc, calls } = await fixture();
  const rows = await rpc.agents!(null);
  assert.ok(Array.isArray(rows) && rows.length === 64);
  assert.deepEqual(calls, ["threads.list"]);
});

test("a cold Needs you scans pending flags once and resolves only pending agents in order", async () => {
  const { rpc, agents, calls, peak } = await fixture();
  const t0 = Date.now();
  const out = await rpc.needsYou!({ zone: "UTC" });
  const ms = Date.now() - t0;
  assert.deepEqual(out.interactions.map((x) => x.threadId), agents.filter((_, i) => i % 2 === 0).map((a) => a.threadId));
  assert.deepEqual(calls, ["threads.list", ...Array(32).fill("threads.interactions.list")]);
  const most = peak();
  assert.ok(most <= 8, `at most 8 bb calls in flight, saw ${most}`);
  assert.ok(most >= 4, `and not one after another, saw ${most}`);
  assert.ok(ms < 1500, `needsYou took ${ms} ms`);
});

test("the rail counts every open prompt and serves a number", async () => {
  const { rpc, calls } = await fixture();
  assert.equal(await rpc.needsYouCount!(null), 32);
  assert.equal(calls.filter(p => p === "threads.list").length, 1);
});

test("opening one agent loads only that context and keeps it for a second read", async () => {
  const { rpc, calls } = await fixture();
  const input = { threadId: "T-1" };
  assert.deepEqual(await rpc.agentDetail!(input), { model: null, usedTokens: 12, contextWindow: 40 });
  await rpc.agentDetail!(input);
  await rpc.agentDetail!({ threadId: "unknown" });
  assert.deepEqual(calls, ["threads.context"]);
});

for (const method of ["agents", "projectAgents", "needsYou", "needsYouCount"]) {
  test(`${method} keeps its local rows when batched thread reads time out`, async () => {
    const { e, rpc, calls } = await fixture(true);
    const card = e.orchestratorAsk({ title: "Choose", question: "Which?", options: [{label:"One"}, {label:"Two"}], key: "choose", allowText: false });
    const out = await rpc[method]!(method === "needsYou" ? { zone: "UTC" } : null);
    if (method === "needsYou") assert.ok((out as unknown as {cards: {id:string}[]}).cards.some(c => c.id === card.id));
    else if (method === "needsYouCount") assert.equal(out, 1);
    else assert.ok(Array.isArray(out) && out.length === 64 && out[0].threadId === "T-0");
    assert.deepEqual(calls, ["threads.list"]);
  });
}

test("Chat navigation resolves the CoS and unread lead replies without SDK reads", async () => {
  const { e, rpc, agents, calls } = await fixture();
  const cos = e.register("chief", "cos", null);
  const lead = agents[0]!;
  const message = e.ownerMessage(lead.project!, "Ready?");
  e.ack(lead, message.id, "done", "Ready.");
  assert.deepEqual(await rpc.chatNav!(null), {cos: {threadId: cos.threadId}, directUnread: true});
  e.markDirectSeen(lead.project!, Date.now());
  assert.deepEqual(await rpc.chatNav!(null), {cos: {threadId: cos.threadId}, directUnread: false});
  assert.deepEqual(calls, []);
});

for (const method of ["threads.list", "threads.interactions.list"]) {
  test(`a failed ${method} preserves known pending prompts after expiry`, async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { rpc, failures } = await fixture();
    const needs = () => rpc.needsYou!({ zone: "UTC" });
    const known = (await needs()).interactions;
    assert.equal(known.length, 32);
    t.mock.timers.tick(5_001);
    failures.set(method, new Error("timeout"));
    assert.deepEqual((await needs()).interactions, known);
    assert.equal(await rpc.needsYouCount!(null), known.length);
  });
}

test("a failed threads.context or threads.get preserves known detail after expiry", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { e, rpc, agents, failures } = await fixture();
  const lead = agents[0]!;
  const task = e.openTask(lead, "scope-a");
  e.register("T-scope", "thread", lead.project!, lead.threadId);
  e.ownerScopeThread("T-scope", { task: task.id });
  const firstDetail = await rpc.agentDetail!({ threadId: "T-1" });
  const firstScope = await rpc.scope!(null);
  assert.deepEqual(firstDetail, { model: null, usedTokens: 12, contextWindow: 40 });
  assert.equal((firstScope as unknown as { projects: { tasks: { planner: { title: string } }[] }[] }).projects[0]!.tasks[0]!.planner.title, "title T-scope");
  t.mock.timers.tick(5_001);
  failures.set("threads.context", new Error("timeout"));
  failures.set("threads.get", new Error("timeout"));
  assert.deepEqual(await rpc.agentDetail!({ threadId: "T-1" }), firstDetail);
  assert.deepEqual(await rpc.scope!(null), firstScope);
});

test("thread.deleted forgets cached fallback and not-found context/get errors never return stale data", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { e, rpc, agents, failures, emit } = await fixture();
  const lead = agents[0]!;
  const task = e.openTask(lead, "scope-del");
  e.register("T-scope", "thread", lead.project!, lead.threadId);
  e.ownerScopeThread("T-scope", { task: task.id });
  const before = (await rpc.needsYou!({ zone: "UTC" })).interactions;
  assert.ok(before.some((i) => i.threadId === "T-0"));
  assert.deepEqual(await rpc.agentDetail!({ threadId: "T-1" }), { model: null, usedTokens: 12, contextWindow: 40 });
  await rpc.scope!(null);

  emit("thread.deleted", { thread: { id: "T-0" } });
  t.mock.timers.tick(5_001);
  failures.set("threads.list", new Error("timeout"));
  const afterForget = (await rpc.needsYou!({ zone: "UTC" })).interactions;
  assert.ok(!afterForget.some((i) => i.threadId === "T-0"), "forgotten thread must not resurrect on timeout");
  assert.equal(afterForget.length, before.length - 1);

  failures.set("threads.context", Object.assign(new Error("Thread not found"), { code: "thread_not_found" }));
  failures.set("threads.get", Object.assign(new Error("Thread not found"), { status: 404 }));
  assert.deepEqual(await rpc.agentDetail!({ threadId: "T-1" }), { model: null, usedTokens: null, contextWindow: null });
  const scopeAfter = await rpc.scope!(null) as unknown as { projects: { tasks: { planner: { title: string | null } }[] }[] };
  assert.equal(scopeAfter.projects[0]!.tasks[0]!.planner.title, null);
});
