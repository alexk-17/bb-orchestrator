import assert from "node:assert/strict";
import { after, test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import plugin from "../server.ts";
import { Engine } from "../core/engine.ts";
import { checked, spawnSelection } from "../core/provider.ts";
import { matchPlanThreadSpec } from "../core/profiles.ts";
import { WRITES } from "../contract.ts";

const SCRATCH = join(import.meta.dirname, "..", ".scratch-test");
mkdirSync(SCRATCH, { recursive: true });
const roots: string[] = [];
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

type CatalogModel = {
  id: string;
  model: string;
  displayName?: string;
  isDefault: boolean;
  reasoningDiscovery: "known" | "unknown";
  defaultReasoningEffort: string;
  supportedReasoningEfforts: { reasoningEffort: string; description?: string }[];
  sessionOptions?: (
    | { id: string; label: string; category?: string; type: "select"; value: string; values: { id: string; label: string }[] }
    | { id: string; label: string; category?: string; type: "boolean"; value: boolean }
  )[];
};

type CatalogProvider = {
  id: string;
  displayName?: string;
  available: boolean;
  capabilities?: { permissionModes?: ("accept-edits" | "auto" | "full")[] };
};

const DEFAULT_PROVIDERS: Record<string, { provider: CatalogProvider; models: CatalogModel[]; permissionCeiling?: "accept-edits" | "auto" | "full" }> = {
  "claude-code": {
    provider: { id: "claude-code", displayName: "Claude Code", available: true, capabilities: { permissionModes: ["accept-edits", "auto", "full"] } },
    permissionCeiling: "full",
    models: [
      { id: "claude-opus-4-6", model: "claude-opus-4-6", isDefault: true, reasoningDiscovery: "known", defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }, { reasoningEffort: "max" }] },
      { id: "claude-sonnet-4-6", model: "claude-sonnet-4-6", isDefault: false, reasoningDiscovery: "known", defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }] },
    ],
  },
  "acp-agy": {
    provider: { id: "acp-agy", displayName: "ACP AGY", available: true, capabilities: { permissionModes: ["accept-edits", "full"] } },
    permissionCeiling: "full",
    models: [
      { id: "gemini-4-neon", model: "gemini-4-neon", isDefault: true, reasoningDiscovery: "known", defaultReasoningEffort: "high", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }] },
    ],
  },
  pi: {
    provider: { id: "pi", displayName: "Pi", available: true, capabilities: { permissionModes: ["full"] } },
    permissionCeiling: "full",
    models: [
      { id: "baseten/review-model", model: "baseten/review-model", isDefault: true, reasoningDiscovery: "known", defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }] },
    ],
  },
  "pi-restricted": {
    provider: { id: "pi-restricted", displayName: "Pi Restricted", available: true, capabilities: { permissionModes: ["full"] } },
    permissionCeiling: "full",
    models: [
      {
        id: "baseten/review-model",
        model: "baseten/review-model",
        isDefault: true,
        reasoningDiscovery: "known",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }],
        sessionOptions: [
          {
            id: "tools",
            label: "Tools",
            category: "tools",
            type: "select",
            value: "full",
            values: [{ id: "full", label: "Full" }, { id: "read-only", label: "Read-only" }],
          },
        ],
      },
    ],
  },
  "cache-capable": {
    provider: { id: "cache-capable", displayName: "Cache Capable", available: true, capabilities: { permissionModes: ["accept-edits", "full"] } },
    permissionCeiling: "full",
    models: [
      {
        id: "fast-model",
        model: "fast-model",
        isDefault: true,
        reasoningDiscovery: "known",
        defaultReasoningEffort: "medium",
        supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }],
        sessionOptions: [
          {
            id: "cachePolicy",
            label: "Cache policy",
            category: "cache",
            type: "select",
            value: "short",
            values: [{ id: "none", label: "None" }, { id: "short", label: "Short" }, { id: "long", label: "Long" }],
          },
        ],
      },
    ],
  },
};

async function harness(opts: { settings?: Record<string, unknown>; providers?: typeof DEFAULT_PROVIDERS } = {}) {
  const root = mkdtempSync(join(SCRATCH, "profiles-"));
  roots.push(root);
  const repo = join(root, "repo");
  const projects = join(root, "projects");
  mkdirSync(repo, { recursive: true });
  mkdirSync(join(projects, "alpha"), { recursive: true });
  writeFileSync(join(projects, "alpha", "PROJECT.md"), `# alpha\n\n## Repos\n- \`${repo}\`\n`);
  writeFileSync(join(projects, "alpha", "project.json"), "{}");
  const dbPath = join(root, "data.db");
  const db = Object.assign(new DatabaseSync(dbPath), { name: dbPath });
  const catalog = opts.providers ?? DEFAULT_PROVIDERS;
  const spawned: Record<string, unknown>[] = [];
  const tools = new Map<string, { execute: (args: any, ctx: { threadId: string }) => Promise<{ content: { text: string }[]; isError?: boolean }> }>();
  const routes = new Map<string, (c: any) => Promise<any>>();
  let rpcs: Record<string, (input: any) => Promise<any>> = {};
  let cliRun: ((argv: string[], ctx: { threadId?: string; cwd?: string }) => Promise<{ stdout?: string; stderr?: string; exitCode?: number }>) | null = null;
  let nextThread = 1;
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });

  const sdk: any = {
    system: {
      version: async () => ({ version: "0.70.0" }),
      config: async () => ({ primaryHostId: "host-1" }),
    },
    hosts: { list: async () => [{ id: "host-1", type: "persistent", status: "connected", lifecycle: { phase: "active" } }] },
    projects: {
      list: async () => [{ id: "proj-1", name: "alpha", sources: [{ hostId: "host-1", path: repo, isDefault: true }] }],
      get: async () => ({ id: "proj-1", name: "alpha", kind: "standard", sources: [{ hostId: "host-1", path: repo, isDefault: true }] }),
      branches: async () => ({ checkout: { kind: "branch" }, defaultWorktreeBaseBranch: "main" }),
    },
    environments: { get: async () => ({ id: "env-lead", hostId: "host-1", path: repo }) },
    providers: {
      catalog: async () => Object.values(catalog).map((c) => ({ id: c.provider.id, displayName: c.provider.displayName ?? c.provider.id, enabled: true })),
      list: async () => Object.values(catalog).map((c) => c.provider),
      models: async ({ providerId }: { providerId?: string }) => {
        const entry = providerId ? catalog[providerId] : Object.values(catalog)[0];
        if (!entry) return { modelLoadError: null, providers: Object.values(catalog).map((c) => c.provider), models: [], permissionCeiling: "full" };
        return { modelLoadError: null, providers: Object.values(catalog).map((c) => c.provider), models: entry.models, permissionCeiling: entry.permissionCeiling ?? "full" };
      },
    },
    threads: {
      get: async ({ threadId }: { threadId: string }) => ({ id: threadId, projectId: "proj-1", environmentId: "env-lead", status: "idle", title: threadId, archivedAt: null }),
      spawn: async (body: Record<string, unknown>) => {
        spawned.push(body);
        return { id: `thr_spawn_${nextThread++}`, environmentId: "env-new", status: "active" };
      },
      send: async () => ({ delivery: "sent" }),
      list: async () => [],
      updatePluginMetadata: async () => ({}),
      update: async () => ({}),
      queuedMessages: { list: async () => [] },
      experimental_listPluginMetadata: async () => ({ threads: [] }),
    },
    plugins: { list: async () => ({ plugins: [] }) },
  };

  const bb: any = new Proxy({}, {
    get(_t, k) {
      if (k === "pluginId") return "orchestrator";
      if (k === "settings") {
        return {
          define: (schema: Record<string, { default: unknown }>) => {
            const v: Record<string, unknown> = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
            Object.assign(v, { stateDir: join(root, "state"), projectsDir: projects, memoryConfig: "", diskPath: root, ownerName: "", batchInbox: false, ...(opts.settings ?? {}) });
            return { get: async () => v, onChange: () => {} };
          },
        };
      }
      if (k === "storage") return { database: () => db, kv: noop };
      if (k === "agents") return new Proxy({ registerTool: (t: any) => void tools.set(t.name, t), configure: () => {} }, { get: (a: any, n) => a[n] ?? noop });
      if (k === "rpc") return { register: (_c: unknown, h: Record<string, any>) => void (rpcs = { ...rpcs, ...h }), experimental_invalidate: () => {}, experimental_invalidateAll: () => {}, experimental_whileWatched: () => {} };
      if (k === "http") return { route: (m: string, p: string, f: (c: any) => Promise<any>) => routes.set(`${m} ${p}`, f), experimental_websocket: () => {} };
      if (k === "cli") return { register: (c: any) => { cliRun = c.run; } };
      if (k === "sdk") return sdk;
      if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
      return noop;
    },
  });

  await plugin(bb);
  const e = new Engine(db as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: false });
  const cos = e.register("T-cos", "cos", null);
  const lead = e.register("T-lead", "lead", "alpha");
  e.ensureProject("alpha", "proj-1");

  const approvePlan = (context: string, threads = 2, planThreads?: { title?: string; profile?: string | null; job?: string | null }[]) => {
    const d = e.ask(lead, { title: "Run plan?", question: "Start threads?", context, options: [{ label: "Go", go: true }, { label: "Wait" }], kind: "plan", threads, ...(planThreads ? { planThreads } : {}) });
    e.triageAskPerson(cos, d.id, { question: "Start threads?", options: [], allowText: true });
    e.personAnswer(d.id, e.decision(d.id)!.rev, "1", null, "desktop");
    return d.id;
  };

  const callTool = async (name: string, args: Record<string, unknown>, threadId = cos.threadId) => {
    const t = tools.get(name);
    assert.ok(t, `tool ${name} should be registered`);
    const r = await t.execute(args, { threadId });
    return { ok: !r.isError, text: r.content.map((c) => c.text).join("\n") };
  };

  const post = async (path: string, body: unknown) => {
    const handler = routes.get(`POST ${path}`);
    assert.ok(handler, `route POST ${path} should be registered`);
    let status = 200;
    let payload: any;
    await handler({
      req: {
        url: `http://127.0.0.1:45555/api/v1/plugins/orchestrator/http${path}`,
        header: (name: string) => (name.toLowerCase() === "sec-fetch-site" ? "same-origin" : name.toLowerCase() === "origin" ? "http://127.0.0.1:45555" : undefined),
        json: async () => body,
      },
      json: (p: any, s = 200) => ((status = s), (payload = p)),
    });
    return { status, ...payload };
  };

  return { root, dbPath, db, e, cos, lead, spawned, callTool, post, rpcs, approvePlan, sdk, runCli: (args: string[]) => cliRun!(args, {}) };
}

test("a spawn by profile uses the profile's provider, model and effort", async () => {
  const h = await harness();
  const saved = await h.callTool("orch_profiles", {
    action: "set_profile",
    name: "deep-work",
    provider: "claude-code",
    model: "claude-opus-4-6",
    reasoning: "high",
    permission_mode: "accept-edits",
  });
  assert.equal(saved.ok, true, saved.text);

  const plan = h.approvePlan("1. Build module", 1);
  const res = await h.callTool("orch_spawn_thread", {
    plan,
    title: "Build module",
    prompt: "Implement feature.",
    profile: "deep-work",
  }, h.lead.threadId);
  assert.equal(res.ok, true, res.text);
  assert.equal(h.spawned.length, 1);
  assert.equal(h.spawned[0]!.providerId, "claude-code");
  assert.equal(h.spawned[0]!.model, "claude-opus-4-6");
  assert.equal(h.spawned[0]!.reasoningLevel, "high");
  assert.equal(h.spawned[0]!.permissionMode, "accept-edits");
});

test("an explicit field wins over the profile", async () => {
  const h = await harness();
  const saved = await h.callTool("orch_profiles", {
    action: "set_profile",
    name: "deep-work",
    provider: "claude-code",
    model: "claude-opus-4-6",
    reasoning: "high",
  });
  assert.equal(saved.ok, true, saved.text);

  const plan = h.approvePlan("1. Build module\n2. Fast pass", 2);
  const r1 = await h.callTool("orch_spawn_thread", {
    plan,
    title: "Build module",
    prompt: "Use explicit model and reasoning.",
    profile: "deep-work",
    model: "claude-sonnet-4-6",
    reasoning: "low",
  }, h.lead.threadId);
  assert.equal(r1.ok, true, r1.text);
  assert.equal(h.spawned[0]!.providerId, "claude-code");
  assert.equal(h.spawned[0]!.model, "claude-sonnet-4-6");
  assert.equal(h.spawned[0]!.reasoningLevel, "low");

  const r2 = await h.callTool("orch_spawn_thread", {
    plan,
    title: "Fast pass",
    prompt: "Use explicit provider.",
    profile: "deep-work",
    provider: "acp-agy",
  }, h.lead.threadId);
  assert.equal(r2.ok, true, r2.text);
  assert.equal(h.spawned[1]!.providerId, "acp-agy");
  assert.equal(h.spawned[1]!.model, "gemini-4-neon");
});

test("a profile with a permission mode its provider lacks is refused on save and before spawn", async () => {
  const h = await harness();
  const badSave = await h.callTool("orch_profiles", {
    action: "set_profile",
    name: "bad-agy",
    provider: "acp-agy",
    model: "gemini-4-neon",
    reasoning: "high",
    permission_mode: "auto",
  });
  assert.equal(badSave.ok, false, "save must refuse unsupported permission mode");
  assert.match(badSave.text, /acp-agy.*auto/i);

  // Even if a profile already exists in DB (e.g., provider capabilities changed after save), spawn still validates via checked() before starting any thread.
  h.e.saveProfile({ name: "stale-agy", provider: "acp-agy", model: "gemini-4-neon", reasoning: "high", permissionMode: "auto", cachePolicy: null }, "owner");
  const plan = h.approvePlan("1. Try stale profile", 1);
  const badSpawn = await h.callTool("orch_spawn_thread", {
    plan,
    title: "Try stale profile",
    prompt: "Should fail before spawn.",
    profile: "stale-agy",
  }, h.lead.threadId);
  assert.equal(badSpawn.ok, false, "spawn must refuse unsupported permission mode");
  assert.match(badSpawn.text, /acp-agy.*auto/i);
  assert.equal(h.spawned.length, 0, "no thread may start when permission mode check fails");
});

test("the job mapping persists across a restart of the engine", async () => {
  const h = await harness();
  const p = await h.callTool("orch_profiles", {
    action: "set_profile",
    name: "reviewer",
    provider: "acp-agy",
    model: "gemini-4-neon",
    reasoning: "medium",
  });
  assert.equal(p.ok, true, p.text);
  const m = await h.callTool("orch_profiles", {
    action: "set_job",
    job: "review",
    profile: "reviewer",
  });
  assert.equal(m.ok, true, m.text);

  // Close and reopen the database with a fresh Engine instance.
  h.db.close();
  const db2 = new DatabaseSync(h.dbPath);
  const e2 = new Engine(db2 as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: false });
  const mapped = e2.profileForJob("review");
  assert.ok(mapped, "job mapping must survive engine restart");
  assert.equal(mapped.name, "reviewer");
  assert.equal(mapped.provider, "acp-agy");
  assert.equal(mapped.model, "gemini-4-neon");
  assert.equal(mapped.reasoning, "medium");
  const hist = e2.profileHistory();
  assert.ok(hist.some((x) => x.kind === "profile" && x.name === "reviewer"));
  assert.ok(hist.some((x) => x.kind === "mapping" && x.name === "review"));
  db2.close();
});

test("plan-card threads carry their profile or job into spawn", async () => {
  const h = await harness();
  assert.equal((await h.callTool("orch_profiles", { action: "set_profile", name: "deep-work", provider: "claude-code", model: "claude-opus-4-6", reasoning: "high" })).ok, true);
  assert.equal((await h.callTool("orch_profiles", { action: "set_profile", name: "hill-climb", provider: "acp-agy", model: "gemini-4-neon", reasoning: "medium" })).ok, true);
  assert.equal((await h.callTool("orch_profiles", { action: "set_job", job: "investigation", profile: "hill-climb" })).ok, true);

  const context = [
    "1. Build core — write the state layer, done when tests pass",
    "2. Investigate perf — profile the slow query",
  ].join("\n");
  const planThreads = [
    { title: "Build core", profile: "deep-work" },
    { title: "Investigate perf", job: "investigation" },
  ];
  const plan = h.approvePlan(context, 2, planThreads);
  const r1 = await h.callTool("orch_spawn_thread", { plan, title: "Build core", prompt: "Implement core." }, h.lead.threadId);
  assert.equal(r1.ok, true, r1.text);
  const r2 = await h.callTool("orch_spawn_thread", { plan, title: "Investigate perf", prompt: "Find bottleneck." }, h.lead.threadId);
  assert.equal(r2.ok, true, r2.text);

  assert.equal(h.spawned[0]!.providerId, "claude-code");
  assert.equal(h.spawned[0]!.model, "claude-opus-4-6");
  assert.equal(h.spawned[0]!.reasoningLevel, "high");

  assert.equal(h.spawned[1]!.providerId, "acp-agy");
  assert.equal(h.spawned[1]!.model, "gemini-4-neon");
  assert.equal(h.spawned[1]!.reasoningLevel, "medium");
});

test("cache policy is passed only to providers that advertise support and never faked", async () => {
  const h = await harness();
  const warned: string[] = [];

  const unsupported = await checked(
    h.sdk.providers,
    { hostId: "host-1" },
    { provider: "claude-code", model: "claude-opus-4-6", reasoning: "high" },
    { cachePolicy: "long", warn: (m) => warned.push(m) },
  );
  assert.equal("sessionOptions" in unsupported, false, "unsupported provider must not receive fake sessionOptions");
  assert.equal(warned.length, 1);

  const supported = await checked(
    h.sdk.providers,
    { hostId: "host-1" },
    { provider: "cache-capable", model: "fast-model", reasoning: "medium" },
    { cachePolicy: "long" },
  );
  assert.deepEqual(supported.sessionOptions, { cachePolicy: "long" });

  await assert.rejects(
    checked(h.sdk.providers, { hostId: "host-1" }, { provider: "cache-capable", model: "fast-model", reasoning: "medium" }, { cachePolicy: "bogus" }),
    /cachePolicy bogus is unsupported/i,
  );

  // Back-compat: existing threadProvider/threadModel/threadReasoning/threadPermissionMode still work without profiles.
  const h2 = await harness({ settings: { threadProvider: "claude-code", threadModel: "claude-sonnet-4-6", threadReasoning: "low", threadPermissionMode: "auto", threadPermissionProviders: "claude-code" } });
  const plan = h2.approvePlan("1. Plain worker", 1);
  const r = await h2.callTool("orch_spawn_thread", { plan, title: "Plain worker", prompt: "Do plain work." }, h2.lead.threadId);
  assert.equal(r.ok, true, r.text);
  assert.equal(h2.spawned[0]!.providerId, "claude-code");
  assert.equal(h2.spawned[0]!.model, "claude-sonnet-4-6");
  assert.equal(h2.spawned[0]!.reasoningLevel, "low");
  assert.equal(h2.spawned[0]!.permissionMode, "auto");
});

test("owner HTTP writes validate profiles, manage job mappings, and refuse deleting a mapped profile", async () => {
  const h = await harness();
  const bad = await h.post(WRITES.profileSave, { name: "bad-agy", provider: "acp-agy", model: "gemini-4-neon", reasoning: "high", permissionMode: "auto", cachePolicy: null });
  assert.equal(bad.ok, false);
  assert.match(bad.error.message, /acp-agy.*auto/i);

  const ok = await h.post(WRITES.profileSave, { name: "neon", provider: "acp-agy", model: "gemini-4-neon", reasoning: "high", permissionMode: "accept-edits", cachePolicy: null });
  assert.equal(ok.ok, true);

  const mapped = await h.post(WRITES.jobMapSet, { job: "research", profile: "neon" });
  assert.equal(mapped.ok, true);

  const blockedDelete = await h.post(WRITES.profileDelete, { name: "neon" });
  assert.equal(blockedDelete.ok, false);
  assert.match(blockedDelete.error.message, /research/);

  const unmapped = await h.post(WRITES.jobMapDelete, { job: "research" });
  assert.equal(unmapped.ok, true);

  const deleted = await h.post(WRITES.profileDelete, { name: "neon" });
  assert.equal(deleted.ok, true);
});

test("read-only profile is refused at save and spawn when provider lacks read-only restriction, and reaches spawn when supported", async () => {
  const h = await harness();

  // Provider (pi) only exposes full permissions and no read-only tool restriction: refuse at save time.
  const badToolSave = await h.callTool("orch_profiles", {
    action: "set_profile",
    name: "pi-reviewer",
    provider: "pi",
    model: "baseten/review-model",
    reasoning: "medium",
    read_only: true,
  });
  assert.equal(badToolSave.ok, false, "must refuse read-only profile when provider has no read-only restriction");
  assert.match(badToolSave.text, /read-only/i);

  const badHttpSave = await h.post(WRITES.profileSave, {
    name: "pi-reviewer",
    provider: "pi",
    model: "baseten/review-model",
    reasoning: "medium",
    permissionMode: null,
    cachePolicy: null,
    readOnly: true,
  });
  assert.equal(badHttpSave.ok, false);
  assert.match(badHttpSave.error.message, /read-only/i);

  // Even if stored directly in DB (e.g. provider lost restriction after save), spawn refuses before creating any thread.
  h.e.saveProfile({ name: "stale-ro", provider: "pi", model: "baseten/review-model", reasoning: "medium", permissionMode: null, cachePolicy: null, readOnly: true }, "owner");
  const plan1 = h.approvePlan("1. Review PR", 1, [{ title: "Review PR", profile: "stale-ro" }]);
  const badSpawn = await h.callTool("orch_spawn_thread", { plan: plan1, title: "Review PR", prompt: "Review diff." }, h.lead.threadId);
  assert.equal(badSpawn.ok, false);
  assert.match(badSpawn.text, /read-only/i);
  assert.equal(h.spawned.length, 0, "must never start a thread with full tools");

  // Provider advertising a read-only tool restriction saves cleanly, maps to review job, and reaches the spawned thread.
  const okSave = await h.callTool("orch_profiles", {
    action: "set_profile",
    name: "safe-reviewer",
    provider: "pi-restricted",
    model: "baseten/review-model",
    reasoning: "medium",
    read_only: true,
  });
  assert.equal(okSave.ok, true, okSave.text);
  const okMap = await h.callTool("orch_profiles", { action: "set_job", job: "review", profile: "safe-reviewer" });
  assert.equal(okMap.ok, true, okMap.text);

  const plan2 = h.approvePlan("1. Code review", 1, [{ title: "Code review", job: "review" }]);
  const okSpawn = await h.callTool("orch_spawn_thread", { plan: plan2, title: "Code review", prompt: "Review changes." }, h.lead.threadId);
  assert.equal(okSpawn.ok, true, okSpawn.text);
  assert.equal(h.spawned.length, 1);
  assert.equal(h.spawned[0]!.providerId, "pi-restricted");
  assert.deepEqual(h.spawned[0]!.sessionOptions, { tools: "read-only" });
  assert.equal((h.spawned[0]!.pluginMetadata as Record<string, unknown>).readOnly, true);
});

test("review-fix-1: free-text context lines with profile:/job: prose never trigger profile lookup or throw", async () => {
  const h = await harness();
  assert.equal((await h.callTool("orch_profiles", { action: "set_profile", name: "reviewer", provider: "acp-agy", model: "gemini-4-neon", reasoning: "medium" })).ok, true);
  assert.equal((await h.callTool("orch_profiles", { action: "set_job", job: "review", profile: "reviewer" })).ok, true);

  const context = [
    "1. Add the profile: settings page",
    "2. Wire the job: review",
  ].join("\n");
  const plan = h.approvePlan(context, 2);

  const r1 = await h.callTool("orch_spawn_thread", { plan, title: "Add the profile", prompt: "Build settings page." }, h.lead.threadId);
  assert.equal(r1.ok, true, r1.text);
  const r2 = await h.callTool("orch_spawn_thread", { plan, title: "Wire the job", prompt: "Wire review flow." }, h.lead.threadId);
  assert.equal(r2.ok, true, r2.text);

  assert.equal(h.spawned[0]!.providerId, "claude-code", "thread 1 must use default provider, not throw on prose 'profile: settings'");
  assert.equal(h.spawned[1]!.providerId, "claude-code", "thread 2 must use default provider, not silently pick mapped job 'review'");
  assert.equal((h.spawned[0]!.pluginMetadata as Record<string, unknown>).profile, undefined);
  assert.equal((h.spawned[1]!.pluginMetadata as Record<string, unknown>).job, undefined);
});

test("review-fix-2: matchPlanThreadSpec uses exact normalized-title match only, never substring", async () => {
  const h = await harness();
  assert.equal((await h.callTool("orch_profiles", { action: "set_profile", name: "deep-work", provider: "claude-code", model: "claude-opus-4-6", reasoning: "high" })).ok, true);
  assert.equal((await h.callTool("orch_profiles", { action: "set_profile", name: "hill-climb", provider: "acp-agy", model: "gemini-4-neon", reasoning: "medium" })).ok, true);

  const singleSpec = [{ title: "Add auth", profile: "deep-work", job: null }];
  assert.equal(matchPlanThreadSpec(singleSpec, "Add auth", 0)?.profile, "deep-work");
  assert.equal(matchPlanThreadSpec(singleSpec, "Add auth tests", 1), null, "Add auth tests must not substring-match Add auth");

  const plan = h.approvePlan("1. Add auth\n2. Add auth tests", 2, [
    { title: "Add auth", profile: "deep-work" },
    { title: "Add auth tests", profile: "hill-climb" },
  ]);
  const rTests = await h.callTool("orch_spawn_thread", { plan, title: "Add auth tests", prompt: "Write tests." }, h.lead.threadId);
  assert.equal(rTests.ok, true, rTests.text);
  const rAuth = await h.callTool("orch_spawn_thread", { plan, title: "Add auth", prompt: "Add auth." }, h.lead.threadId);
  assert.equal(rAuth.ok, true, rAuth.text);

  assert.equal(h.spawned[0]!.providerId, "acp-agy", "Add auth tests gets hill-climb");
  assert.equal(h.spawned[1]!.providerId, "claude-code", "Add auth gets deep-work");
});

test("review-fix-3: positional fallback only applies when specs.length equals plan.threads", async () => {
  const h = await harness();
  assert.equal((await h.callTool("orch_profiles", { action: "set_profile", name: "hill-climb", provider: "acp-agy", model: "gemini-4-neon", reasoning: "medium" })).ok, true);

  // Plan allows 2 threads, but only 1 structured spec was provided: mismatched title must NOT borrow spec[0].
  const planMismatch = h.approvePlan("1. First\n2. Second", 2, [{ title: "First", profile: "hill-climb" }]);
  const rUnmatched = await h.callTool("orch_spawn_thread", { plan: planMismatch, title: "Renamed task", prompt: "Work." }, h.lead.threadId);
  assert.equal(rUnmatched.ok, true, rUnmatched.text);
  assert.equal(h.spawned[0]!.providerId, "claude-code", "no positional fallback when specs.length !== plan.threads");

  // Plan allows 2 threads and has 2 structured specs: positional fallback applies to renamed title.
  const planMatch = h.approvePlan("1. First\n2. Second", 2, [
    { title: "First", profile: "hill-climb" },
    { title: "Second", profile: null },
  ]);
  const rMatched = await h.callTool("orch_spawn_thread", { plan: planMatch, title: "Renamed first", prompt: "Work." }, h.lead.threadId);
  assert.equal(rMatched.ok, true, rMatched.text);
  assert.equal(h.spawned[1]!.providerId, "acp-agy", "positional fallback applies when specs.length === plan.threads");
});

test("review-fix-4: read-only permission mode goes through supported-mode and ceiling checks with no unsafe cast", async () => {
  const providers = {
    models: async () => ({
      modelLoadError: null,
      permissionCeiling: "accept-edits",
      providers: [{ id: "ro-perm", available: true, capabilities: { permissionModes: ["read-only", "accept-edits"] } }],
      models: [{ id: "m1", model: "m1", isDefault: true, reasoningDiscovery: "known", defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "medium" }] }],
    }),
  } as unknown as Parameters<typeof checked>[0];

  await assert.rejects(
    checked(providers, { hostId: "h1" }, { provider: "ro-perm", model: "m1" }, { readOnly: true }),
    /read-only/i,
    "a permission mode outside THREAD_PERMISSION_MODES must be refused before spawn instead of cast",
  );
});

test("review-fix-5: CLI spawn records readOnly metadata identically to orch_spawn_thread", async () => {
  const h = await harness();
  assert.equal((await h.callTool("orch_profiles", {
    action: "set_profile",
    name: "safe-reviewer",
    provider: "pi-restricted",
    model: "baseten/review-model",
    reasoning: "medium",
    read_only: true,
  })).ok, true);

  const promptFile = join(h.root, "cli-prompt.txt");
  writeFileSync(promptFile, "Review changes.\n");
  await h.runCli(["spawn", "thread", "alpha", "--project-id", "proj-1", "--title", "CLI review", "--profile", "safe-reviewer", "--prompt-file", promptFile]);
  assert.equal(h.spawned.length, 1);
  assert.equal((h.spawned[0]!.pluginMetadata as Record<string, unknown>).profile, "safe-reviewer");
  assert.equal((h.spawned[0]!.pluginMetadata as Record<string, unknown>).readOnly, true);
});

test("review-fix-6: orch_spawn_thread reply includes resolved provider, model, effort and permission mode when profile or job is used", async () => {
  const h = await harness();
  assert.equal((await h.callTool("orch_profiles", {
    action: "set_profile",
    name: "deep-work",
    provider: "claude-code",
    model: "claude-opus-4-6",
    reasoning: "high",
    permission_mode: "accept-edits",
  })).ok, true);
  assert.equal((await h.callTool("orch_profiles", { action: "set_job", job: "implementation", profile: "deep-work" })).ok, true);

  const plan = h.approvePlan("1. Build feature\n2. Plain task", 2);
  const rProfile = await h.callTool("orch_spawn_thread", { plan, title: "Build feature", prompt: "Implement.", job: "implementation" }, h.lead.threadId);
  assert.equal(rProfile.ok, true, rProfile.text);
  assert.match(rProfile.text, /claude-code/);
  assert.match(rProfile.text, /claude-opus-4-6/);
  assert.match(rProfile.text, /high/);
  assert.match(rProfile.text, /accept-edits/);
});
