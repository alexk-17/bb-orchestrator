// Session management on the real server entry: bb asks the plugin for extra environment variables for a Claude Code
// thread, and the answer follows the thread's role and the owner's per-role context window settings.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../server.ts";
import { Engine } from "../core/engine.ts";

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

type Resolve = (c: { threadId: string | null; projectId: string | null; hostId: string }) => Promise<{ name: string; value: string; reason: string }[]>;

async function host(stored: Record<string, unknown>, spawnedRoles: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "orch-env-"));
  roots.push(root);
  const db = Object.assign(new DatabaseSync(join(root, "data.db")), { name: join(root, "data.db") });
  const seed = new Engine(db as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} });
  seed.register("T-cos", "cos", null);
  seed.register("T-steward", "steward", null);
  seed.register("T-lead", "lead", "p1");
  seed.register("T-thread", "thread", "p1", "T-lead");
  const calls: Record<string, string[]> = {};
  const known: Record<string, (a: any) => Promise<unknown>> = {
    get: async ({ threadId }) => ({ id: threadId, projectId: "P1", environmentId: null, title: threadId, status: "idle", archivedAt: null }),
    experimental_listPluginMetadata: async ({ threadIds }) => {
      calls.metadata = [...(calls.metadata ?? []), ...threadIds];
      if (threadIds.includes("T-boom")) throw new Error("bb is restarting");
      return { threads: threadIds.filter((id: string) => id in spawnedRoles).map((id: string) => ({ threadId: id, metadata: { role: spawnedRoles[id] } })) };
    },
  };
  const threads = new Proxy(known, { get: (t, k: string) => t[k] ?? (async () => ({})) });
  const logs: string[] = [];
  let resolve: Resolve | null = null;
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
  const bb: any = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "settings")
          return {
            define: (schema: Record<string, { default?: unknown }>) => {
              const fixed = { stateDir: join(root, "state"), projectsDir: join(root, "projects"), memoryConfig: "", diskPath: root };
              const get = async () => {
                const v: any = {};
                for (const [key, d] of Object.entries(schema)) v[key] = Object.hasOwn(stored, key) ? stored[key] : key in fixed ? fixed[key as keyof typeof fixed] : d.default;
                return v;
              };
              return { get, onChange: (l: (n: any) => void) => (calls.onChange = [l as never] as never), experimental_set: async () => get() };
            },
          };
        if (k === "providers") return { experimental_contributeEnv: (id: string, r: Resolve) => ((calls.providers = [...(calls.providers ?? []), id]), (resolve = r)) };
        if (k === "storage") return { database: () => db, kv: noop };
        if (k === "agents") return { registerTool: () => {}, configure: () => {}, contributeInstructions: () => {} };
        if (k === "sdk") return { threads, plugins: noop, environments: noop, projects: noop };
        if (k === "cli") return { register: () => {} };
        if (k === "log") return { info: () => {}, warn: (m: string) => logs.push(m), error: (m: string) => logs.push(m) };
        return noop;
      },
    },
  );
  await plugin(bb);
  const env = async (threadId: string | null) => resolve!({ threadId, projectId: null, hostId: "h1" });
  return { env, calls, logs };
}

const windowOf = (entries: { name: string; value: string }[]) => entries.find((e) => e.name === "CLAUDE_CODE_AUTO_COMPACT_WINDOW")?.value ?? null;

test("each role gets the limit set for it, and a role with none set gets nothing", async () => {
  const h = await host({ cosContextWindow: 300_000, leadContextWindow: 400_000, threadContextWindow: 200_000 });
  assert.deepEqual(h.calls.providers, ["claude-code"], "registered for Claude Code only");
  assert.equal(windowOf(await h.env("T-cos")), "300000");
  assert.equal(windowOf(await h.env("T-lead")), "400000");
  assert.equal(windowOf(await h.env("T-thread")), "200000");
  assert.equal(windowOf(await h.env("T-steward")), null, "the Steward's limit is off");
});

test("with no limits set, nothing is added to any session, and no thread's role is looked up", async () => {
  const h = await host({}, { "T-new": "thread" });
  for (const t of ["T-cos", "T-steward", "T-lead", "T-thread", "T-new"]) assert.deepEqual(await h.env(t), [], t);
  assert.equal(h.calls.metadata, undefined, "a session start with every limit off reads no thread metadata");
});

test("a thread that is not registered yet takes the role it was spawned with, and a stranger gets nothing", async () => {
  const h = await host({ threadContextWindow: 250_000, leadContextWindow: 400_000 }, { "T-new": "thread" });
  assert.equal(windowOf(await h.env("T-new")), "250000", "a new thread, found by its plugin metadata");
  assert.deepEqual(await h.env("T-plain"), [], "a bb thread with no orchestrator role");
  assert.deepEqual(await h.env(null), [], "a provider process that serves no thread");
});

test("a failed metadata read adds nothing and is logged, never thrown into bb", async () => {
  const h = await host({ threadContextWindow: 250_000 });
  assert.deepEqual(await h.env("T-boom"), [], "the metadata read throws for this thread");
  assert.equal(h.logs.filter((m) => /session limits: couldn't read the role of T-boom: bb is restarting/.test(m)).length, 1);
  assert.equal(windowOf(await h.env("T-thread")), "250000", "the next thread is unaffected");
});

test("a limit below the floor is raised to it and a negative one is off", async () => {
  const h = await host({ cosContextWindow: 1_000, leadContextWindow: -1 });
  assert.equal(windowOf(await h.env("T-cos")), "50000");
  assert.equal(windowOf(await h.env("T-lead")), null);
});
