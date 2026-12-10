import assert from "node:assert/strict";
import { setImmediate as yieldToLoop, setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import plugin, { type UsageState } from "../server.ts";

async function withinSecond<T>(work: Promise<T>): Promise<T> {
  const timer = new AbortController();
  try {
    return await Promise.race([
      work,
      sleep(1000, undefined, { signal: timer.signal }).then(() => assert.fail("Poll exceeded the one-second stop bound")),
    ]);
  } finally {
    timer.abort();
  }
}

async function startFixture({ system, plugins }: Record<string, unknown>) {
  let state!: () => Promise<UsageState>;
  let start!: (signal: AbortSignal) => Promise<void>;
  let dispose!: () => void;
  const logs: string[] = [];
  await plugin({
    onDispose: (fn: () => void) => { dispose = fn; },
    settings: {
      define: (descriptors: Record<string, { default?: unknown }>) => {
        const values = Object.fromEntries(Object.entries(descriptors).map(([k, v]) => [k, v.default]));
        return { get: async () => ({ ...values }), onChange: () => {} };
      },
    },
    sdk: { system, plugins },
    rpc: { register: (_contract: unknown, handlers: { state: typeof state }) => { state = handlers.state; } },
    background: { service: (name: string, service: { start: typeof start }) => {
      if (name === "poll") start = service.start;
    } },
    log: { info: (text: string) => logs.push(text) },
  } as unknown as Parameters<typeof plugin>[0]);
  const stop = new AbortController();
  const running = start(stop.signal);
  return { state, stop, running, dispose, logs };
}

test("stop ends a held pool poll and a concurrent state refresh while Claude backs off", { timeout: 3000 }, async () => {
  let held!: () => void;
  let late!: (value: unknown) => void;
  const entered = new Promise<void>((resolve) => { held = resolve; });
  const pending = new Promise((resolve) => { late = resolve; });
  let claudeCalls = 0;
  let statusCalls = 0;
  const fixture = await startFixture({
    system: { usageLimits: async () => {
      claudeCalls++;
      return { "claude-code": { status: "unauthenticated" } };
    } },
    plugins: {
      async callRpc({ method }: { method: string }) {
        if (method === "status.get") {
          statusCalls++;
          held();
          return pending;
        }
        if (method === "provider-usage.v1.listResources") return { resources: [] };
        return { selectionMode: "priority", switchThreshold: 0.8 };
      },
    },
  });
  try {
    await entered;
    await yieldToLoop();
    assert.deepEqual(fixture.logs, ["Claude usage: unauthenticated"]);
    const state = fixture.state();
    assert.equal(statusCalls, 1);
    fixture.stop.abort();
    const [stopped] = await withinSecond(Promise.all([state, fixture.running]));
    assert.deepEqual(stopped.pool, { status: "unavailable", snapshot: null });
    late({ accounts: [], routing: { claude: true, codex: true } });
    await yieldToLoop();
    assert.deepEqual((await fixture.state()).pool, stopped.pool);
    assert.equal(claudeCalls, 1);
    assert.equal(statusCalls, 1);
  } finally {
    fixture.stop.abort();
    fixture.dispose();
  }
});

test("the pool can publish while a login SDK call is held, and a late login reply cannot publish after stop", { timeout: 3000 }, async () => {
  let late!: (value: unknown) => void;
  const pending = new Promise((resolve) => { late = resolve; });
  const fixture = await startFixture({
    system: { usageLimits: () => pending },
    plugins: { async callRpc({ method }: { method: string }) {
      if (method === "status.get") return { accounts: [], routing: { claude: false, codex: true } };
      if (method === "provider-usage.v1.listResources") return { resources: [] };
      return { selectionMode: "priority", switchThreshold: 0.8 };
    } },
  });
  try {
    const snapshot = await withinSecond(fixture.state());
    assert.equal(snapshot.status, "unknown");
    assert.equal(snapshot.pool.status, "on");
    fixture.stop.abort();
    await withinSecond(fixture.running);
    late({ "claude-code": { status: "unauthenticated" } });
    await yieldToLoop();
    assert.deepEqual(await fixture.state(), snapshot);
  } finally {
    fixture.stop.abort();
    fixture.dispose();
  }
});
