import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import plugin from "../server.ts";
import { Engine, type DeliverResult } from "../core/engine.ts";
import { confirmDrop } from "../core/board-tidy.ts";
import { RECOVERY_MAX_BYTES } from "../core/recovery-view.ts";
import { AUTOCOMPACT_PCT, newProject, writeAutocompactSetting } from "../core/new-project.ts";

const scratchRoot = join(import.meta.dirname, ".scratch");
mkdirSync(scratchRoot, { recursive: true });
const scratch = mkdtempSync(join(scratchRoot, "recovery-compaction-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

type MockEvent = { seq: number; type: string; createdAt?: number | string; data?: Record<string, unknown> };
type SendReq = { threadId: string; mode?: string; input: { type: string; text?: string; visibility?: string }[]; signal?: AbortSignal };
type EventQuery = { threadId: string; types?: string[]; afterSeq?: string; beforeSeq?: string; order?: string; limit?: string; signal?: AbortSignal };
type ThreadState = { status?: string; archivedAt?: number | null; visibility?: string; projectId?: string; environmentId?: string | null; parentThreadId?: string | null };

function listEvents(rows: readonly MockEvent[], q: EventQuery): MockEvent[] {
  const after = q.afterSeq ? Number(q.afterSeq) : 0;
  const before = q.beforeSeq ? Number(q.beforeSeq) : Infinity;
  let out = rows.filter((e) => e.seq > after && e.seq < before && (!q.types || q.types.includes(e.type)));
  out = [...out].sort((a, b) => (q.order === "desc" ? b.seq - a.seq : a.seq - b.seq));
  const lim = q.limit ? Number(q.limit) : out.length;
  return out.slice(0, lim);
}

async function bootPlugin(opts: {
  root: string;
  raw: DatabaseSync;
  file: string;
  byThread: Map<string, MockEvent[]>;
  settingsOverride?: Record<string, unknown>;
  threadState?: Map<string, ThreadState>;
  onSend?: (req: SendReq) => Promise<unknown>;
  onList?: (q: EventQuery) => Promise<MockEvent[]>;
  onEnvGet?: () => Promise<unknown>;
}) {
  const rpc: Record<string, (arg: unknown) => unknown> = {};
  const notices: { tables: string[] | null }[] = [];
  const sends: SendReq[] = [];
  const queuedUpdates: Record<string, unknown>[] = [];
  const queries: EventQuery[] = [];
  const infoLogs: string[] = [];
  const listeners = new Map<string, ((ev: any) => void)[]>();
  const services = new Map<string, (signal: AbortSignal) => Promise<void>>();
  const tools = new Map<string, { name: string; execute: (p: unknown, ctx: { threadId: string }) => Promise<{ content: { text: string }[]; isError?: boolean }> }>();
  const disposeFns: (() => void)[] = [];
  let cliRun: ((argv: string[], ctx: { threadId: string | null; cwd: string | null }) => Promise<{ exitCode: number; stdout: string }>) | null = null;
  let settingSchema: Record<string, { type: string; label: string; default?: unknown }> = {};
  let settingValues: Record<string, unknown> = {};
  let onChangeCb: ((next: Record<string, unknown>) => void) | null = null;

  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
  const bb: any = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "onDispose") return (fn: () => void) => disposeFns.push(fn);
        if (k === "settings")
          return {
            define: (schema: Record<string, { type: string; label: string; default?: unknown }>) => {
              if ("batchInbox" in schema) settingSchema = schema;
              const v: any = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
              Object.assign(
                v,
                {
                  batchInbox: true,
                  cosCompactTokens: 300_000,
                  stateDir: join(opts.root, "state"),
                  projectsDir: join(opts.root, "projects"),
                  memoryConfig: "",
                  prPollMinutes: 0,
                  dreamsEnabled: false,
                  cloudConfigPath: join(opts.root, "no-cloud.json"),
                },
                opts.settingsOverride ?? {},
              );
              if ("batchInbox" in schema) settingValues = v;
              return {
                get: async () => v,
                onChange: (cb: (next: Record<string, unknown>) => void) => {
                  if ("batchInbox" in schema) onChangeCb = cb;
                },
              };
            },
          };
        if (k === "storage") return { database: () => Object.assign(opts.raw, { name: opts.file }), kv: noop };
        if (k === "agents")
          return {
            registerTool: (t: any) => tools.set(t.name, t),
            configure: () => {},
            contributeInstructions: () => {},
          };
        if (k === "realtime") return { publish: (_channel: string, data: { tables: string[] | null }) => notices.push(data) };
        if (k === "events") return { on: (name: string, fn: (ev: any) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]) };
        if (k === "sdk")
          return {
            threads: {
              get: async ({ threadId }: { threadId: string }) => {
                const st = opts.threadState?.get(threadId);
                return {
                  id: threadId,
                  status: st?.status ?? "idle",
                  archivedAt: st?.archivedAt ?? null,
                  visibility: st?.visibility ?? "visible",
                  projectId: st?.projectId ?? "proj_1",
                  environmentId: st?.environmentId ?? null,
                  parentThreadId: st?.parentThreadId ?? null,
                };
              },
              context: async () => ({ usage: { usedTokens: 400_000, snapshot: { capturedAt: "2026-12-10T04:00:00Z" } } }),
              compact: async () => ({ ok: true }),
              stop: async () => ({ ok: true }),
              update: async (req: { threadId: string; parentThreadId?: string | null }) => {
                const st = opts.threadState?.get(req.threadId);
                if (st && "parentThreadId" in req) st.parentThreadId = req.parentThreadId ?? null;
                return { ok: true };
              },
              updatePluginMetadata: async () => ({ ok: true }),
              queuedMessages: {
                list: async () => [],
                update: async (req: Record<string, unknown>) => {
                  queuedUpdates.push(req);
                },
              },
              send: async (req: SendReq) => {
                if (opts.onSend) {
                  const r = await opts.onSend(req);
                  sends.push(req);
                  return r;
                }
                sends.push(req);
                return { delivery: "sent" };
              },
              events: {
                list: async (q: EventQuery) => {
                  queries.push(q);
                  if (opts.onList) return opts.onList(q);
                  return listEvents(opts.byThread.get(q.threadId) ?? [], q);
                },
              },
            },
            plugins: noop,
            environments: opts.onEnvGet ? { get: opts.onEnvGet } : noop,
            projects: noop,
          };
        if (k === "cli") return { register: (c: { run: typeof cliRun }) => (cliRun = c.run) };
        if (k === "http") return { route: () => {} };
        if (k === "rpc") return { register: (_c: unknown, h: typeof rpc) => Object.assign(rpc, h) };
        if (k === "background")
          return {
            service: (name: string, svc: { start: (signal: AbortSignal) => Promise<void> }) => {
              services.set(name, svc.start);
            },
          };
        if (k === "server") return { loopbackBaseUrl: "http://127.0.0.1:9", experimental_appUrl: null };
        if (k === "log") return { info: (m: string) => infoLogs.push(m), warn: () => {}, error: () => {} };
        return noop;
      },
    },
  );
  await plugin(bb);
  const emit = async (name: string, payload: unknown, waitMs = 40) => {
    for (const fn of listeners.get(name) ?? []) fn(payload);
    if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
  };
  return {
    rpc,
    notices,
    sends,
    queuedUpdates,
    queries,
    infoLogs,
    services,
    tools,
    cliRun: cliRun!,
    settingSchema,
    dispose: () => {
      for (const fn of disposeFns) fn();
    },
    updateSettings: (patch: Record<string, unknown>) => {
      settingValues = { ...settingValues, ...patch };
      onChangeCb?.(settingValues);
    },
    emit,
  };
}

test("mid-turn compaction pushes immediately on experimental_thread.events, selectively falls back on steer error, logs observably, and deduplicates split pairs and ISO timestamps", async () => {
  const root = mkdtempSync(join(scratch, "mid-turn-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const cos = pre.register("T-cos", "cos", null);
  const lead = pre.register("T-active", "lead", "cedar");
  const worker = pre.register("T-work", "thread", "cedar", lead.threadId);
  pre.setStatus(lead.threadId, "active");
  const st = pre.publishStatus(lead, {
    goal: "Ship mid-turn hook",
    steps: [
      { title: "CURRENT-CEDAR-STEP", state: "current" },
      { title: "NEXT-CEDAR-STEP", state: "next" },
    ],
  });

  const byThread = new Map<string, MockEvent[]>([
    ["T-active", []],
    ["T-cos", []],
    ["T-work", []],
  ]);
  const attempts: { threadId: string; mode?: string }[] = [];
  let steerErr: Error | null = null;
  const h = await bootPlugin({
    root,
    raw,
    file,
    byThread,
    threadState: new Map([
      ["T-active", { status: "active" }],
      ["T-cos", { status: "idle" }],
      ["T-work", { status: "idle" }],
    ]),
    onSend: async (req) => {
      attempts.push({ threadId: req.threadId, mode: req.mode });
      if (steerErr && req.mode === "steer-if-active") {
        const err = steerErr;
        steerErr = null;
        throw err;
      }
      return { delivery: "sent" };
    },
  });

  const now = Date.now() + 1000;
  byThread.get("T-active")!.push({ seq: 10, type: "item/completed", createdAt: new Date(now).toISOString(), data: { item: { type: "contextCompaction" } } });
  await h.emit("experimental_thread.events", { thread: { id: "T-active", status: "active" }, sequence: 10 });

  assert.equal(h.sends.length, 1, "mid-turn compaction pushes immediately without waiting for thread.idle");
  assert.equal(h.sends[0]!.mode, "steer-if-active");
  assert.equal(h.sends[0]!.input[0]!.visibility, "agent-only");
  assert.match(h.sends[0]!.input[0]!.text ?? "", /Resume your current step;/);
  assert.match(h.sends[0]!.input[0]!.text ?? "", new RegExp(`Resume current step ${st.steps[0]!.id}`));
  const pushLog = h.infoLogs.find((l) => l.includes("compact-recovery: pushed to lead:cedar"));
  assert.ok(pushLog, "logs one observable line per push");
  assert.match(pushLog!, /T-active.*seq=10.*reason=experimental_thread\.events/);
  assert.ok(!pushLog!.includes("CURRENT-CEDAR-STEP"), "push log contains no message content");

  byThread.get("T-active")!.push({ seq: 12, type: "thread/compacted", createdAt: new Date(now + 50).toISOString() });
  await h.emit("thread.idle", { thread: { id: "T-active" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 1, "paired thread/compacted in the next scan and subsequent thread.idle do not duplicate");

  steerErr = new Error("steer unsupported for provider");
  byThread.get("T-active")!.push({ seq: 40, type: "thread/compacted", createdAt: now + 30_000 });
  await h.emit("experimental_thread.events", { thread: { id: "T-active", status: "active" }, sequence: 40 });
  assert.equal(h.sends.length, 2, "clear steer-unsupported error falls back to queue-if-active");
  assert.deepEqual(
    attempts.slice(-2),
    [
      { threadId: "T-active", mode: "steer-if-active" },
      { threadId: "T-active", mode: "queue-if-active" },
    ],
    "steer was attempted before falling back to queue-if-active",
  );

  steerErr = new Error("request timed out after 10000ms");
  byThread.get("T-active")!.push({ seq: 50, type: "thread/compacted", createdAt: now + 60_000 });
  await h.emit("thread.idle", { thread: { id: "T-active" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 2, "timeout error never falls back to queue-if-active");
  assert.equal(attempts.at(-1)!.mode, "steer-if-active");

  steerErr = Object.assign(new Error("steer unavailable"), { status: 503 });
  await h.emit("thread.idle", { thread: { id: "T-active" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 2, "5xx error never falls back to queue-if-active");
  assert.equal(attempts.at(-1)!.mode, "steer-if-active");
  assert.ok(!("signal" in h.sends[0]!), "threads.send does not receive signal");

  byThread.get("T-cos")!.push({ seq: 5, type: "thread/compacted", createdAt: now + 70_000 });
  await h.emit("thread.idle", { thread: { id: cos.threadId }, lastAssistantText: "" });
  assert.ok(!(h.sends.at(-1)!.input[0]!.text ?? "").includes("Resume your current"), "CoS wrapper omits step/task resume line");

  byThread.get("T-work")!.push({ seq: 5, type: "thread/compacted", createdAt: now + 70_000 });
  await h.emit("thread.idle", { thread: { id: worker.threadId }, lastAssistantText: "" });
  assert.match(h.sends.at(-1)!.input[0]!.text ?? "", /Resume your current task;/, "worker wrapper says task, not step");

  h.dispose();
  raw.close();
});

test("first scan (after === null) pages backwards past >100 items and stops safely when mock ignores beforeSeq", async () => {
  const root = mkdtempSync(join(scratch, "first-scan-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const lead = pre.register("T-first", "lead", "birch");
  pre.publishStatus(lead, { goal: "Birch first scan", steps: [{ title: "BIRCH-CURRENT", state: "current" }] });

  const byThread = new Map<string, MockEvent[]>([["T-first", []]]);
  let ignoreBeforeSeq = true;
  const h = await bootPlugin({
    root,
    raw,
    file,
    byThread,
    onList: async (q) => {
      const effective = ignoreBeforeSeq ? { ...q, beforeSeq: undefined } : q;
      return listEvents(byThread.get(q.threadId) ?? [], effective);
    },
  });

  const oldTs = Date.now() - 60_000;
  const freshTs = Date.now() + 1000;
  const rows = byThread.get("T-first")!;
  rows.push({ seq: 2, type: "thread/compacted", createdAt: oldTs });
  rows.push({ seq: 10, type: "item/completed", createdAt: freshTs, data: { item: { type: "contextCompaction" } } });
  for (let seq = 11; seq <= 140; seq++) {
    rows.push({ seq, type: "item/completed", createdAt: freshTs + seq, data: { item: { type: "toolCall" } } });
  }

  await h.emit("thread.idle", { thread: { id: "T-first" }, lastAssistantText: "" });
  const compactQueries = h.queries.filter((q) => q.types?.includes("thread/compacted"));
  assert.equal(compactQueries.length, 2, "stops after one stalled page when mock ignores beforeSeq");
  assert.equal(h.sends.length, 0);
  assert.equal(raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-first'`).get(), undefined, "does not advance cursor when beforeSeq stalled");

  ignoreBeforeSeq = false;
  await h.emit("thread.idle", { thread: { id: "T-first" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 1, "rescans on next trigger and finds contextCompaction >100 items back");
  assert.match(h.sends[0]!.input[0]!.text ?? "", /BIRCH-CURRENT/);
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-first'`).get() as { value: number } | undefined)?.value, 140);

  h.dispose();
  raw.close();
});

test("compactions without thread.idle are caught on thread.failed and post-reload startup catch-up, and hung sweep aborts cleanly", async () => {
  const root = mkdtempSync(join(scratch, "no-idle-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const lead = pre.register("T-fail", "lead", "elm");
  pre.publishStatus(lead, { goal: "Elm recovery", steps: [{ title: "ELM-STEP", state: "current" }] });
  pre.setCompactCursor("T-fail", 20);

  const byThread = new Map<string, MockEvent[]>([
    ["T-fail", [{ seq: 30, type: "thread/compacted", createdAt: Date.now() + 500 }]],
  ]);
  const first = await bootPlugin({ root, raw, file, byThread });
  await first.emit("thread.failed", { thread: { id: "T-fail" }, error: "daemon disconnected" });
  assert.equal(first.sends.length, 1, "thread.failed triggers compaction recovery when thread.idle never fires");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-fail'`).get() as { value: number } | undefined)?.value, 30);
  first.dispose();

  byThread.get("T-fail")!.push({ seq: 45, type: "thread/compacted", createdAt: Date.now() - 5_000 });
  const reloaded = await bootPlugin({ root, raw, file, byThread });
  const clockStart = reloaded.services.get("clock");
  assert.ok(clockStart, "clock background service registered");
  const ac = new AbortController();
  const run = clockStart!(ac.signal);
  await new Promise((r) => setTimeout(r, 80));
  ac.abort();
  await run.catch(() => {});

  assert.equal(reloaded.sends.length, 1, "startup catch-up pushes compaction that happened before plugin reload without thread.idle");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-fail'`).get() as { value: number } | undefined)?.value, 45);
  reloaded.dispose();

  let hungSignal: AbortSignal | undefined;
  let hangList = true;
  const hung = await bootPlugin({
    root: mkdtempSync(join(scratch, "hung-")),
    raw,
    file,
    byThread,
    onList: (q) => {
      if (hangList && q.types?.includes("thread/compacted")) {
        hungSignal = q.signal;
        return new Promise<MockEvent[]>(() => {});
      }
      return Promise.resolve(listEvents(byThread.get(q.threadId) ?? [], q));
    },
  });
  const ac2 = new AbortController();
  const t0 = Date.now();
  const hungRun = hung.services.get("clock")!(ac2.signal);
  await new Promise((r) => setTimeout(r, 30));
  ac2.abort();
  await hungRun.catch(() => {});
  assert.ok(Date.now() - t0 < 1000, "hung events.list during sweep aborts promptly on shutdown signal");
  assert.equal(hungSignal?.aborted, true, "parent abort propagates to events.list signal");
  assert.notEqual(hungSignal, ac2.signal, "compactTimed wraps parent signal with per-call timeout controller");
  hangList = false;
  byThread.get("T-fail")!.push({ seq: 60, type: "thread/compacted", createdAt: Date.now() + 500 });
  await hung.emit("thread.idle", { thread: { id: "T-fail" }, lastAssistantText: "" });
  assert.equal(hung.sends.length, 1, "compactTimed rejected on abort and freed compactBusy for subsequent scans");
  hung.dispose();

  raw.close();
});

test("compactCos split-pair dedupe across scans prevents duplicate recovery views", async () => {
  const root = mkdtempSync(join(scratch, "split-cos-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  pre.register("T-cos", "cos", null);

  const byThread = new Map<string, MockEvent[]>([
    ["T-cos", [{ seq: 40, type: "item/completed", createdAt: Date.now() - 1000, data: { item: { type: "agentMessage" } } }]],
  ]);
  const h = await bootPlugin({ root, raw, file, byThread });

  await h.cliRun(["compact-cos"], { threadId: null, cwd: null });
  assert.equal(h.sends.length, 1);

  const t0 = Date.now() + 1000;
  byThread.get("T-cos")!.push({ seq: 59, type: "item/completed", createdAt: t0, data: { item: { type: "contextCompaction" } } });
  await h.emit("thread.idle", { thread: { id: "T-cos" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 1, "first half of compactCos pair consumes pushedFrom");

  byThread.get("T-cos")!.push({ seq: 60, type: "thread/compacted", createdAt: t0 + 50 });
  await h.emit("thread.idle", { thread: { id: "T-cos" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 1, "second half of split compactCos pair does not duplicate");

  h.dispose();
  raw.close();
});

test("stale compactPushedFrom expires (including when createdAt is null), and held projects retry once unheld", async () => {
  const root = mkdtempSync(join(scratch, "ttl-held-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  pre.register("T-cos", "cos", null);
  const lead = pre.register("T-held", "lead", "oak");
  pre.publishStatus(lead, { goal: "Oak work", steps: [{ title: "OAK-STEP", state: "current" }] });
  pre.setCompactCursor("T-held", 10);

  const byThread = new Map<string, MockEvent[]>([
    ["T-cos", [{ seq: 40, type: "item/completed", createdAt: Date.now() - 1000, data: { item: { type: "agentMessage" } } }]],
    ["T-held", []],
  ]);
  const h = await bootPlugin({ root, raw, file, byThread });

  await h.cliRun(["compact-cos", "--force"], { threadId: null, cwd: null });
  assert.equal(h.sends.length, 1);
  raw.prepare(`UPDATE cursors SET value = ? WHERE name = 'compact.pushed_at:T-cos'`).run(Date.now() - 10 * 60_000);
  byThread.get("T-cos")!.push({ seq: 120, type: "thread/compacted" });
  await h.emit("thread.idle", { thread: { id: "T-cos" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 2, "stale compactPushedFrom expires even when compaction event has null createdAt");

  raw.prepare(`UPDATE projects SET held_at = ? WHERE slug = 'oak'`).run(Date.now());
  byThread.get("T-held")!.push({ seq: 200, type: "thread/compacted", createdAt: Date.now() + 1000 });
  await h.emit("thread.idle", { thread: { id: "T-held" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 2, "held project suppresses push");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-held'`).get() as { value: number } | undefined)?.value, 10, "held project does not advance compactCursor past unseen compaction");

  raw.prepare(`UPDATE projects SET held_at = NULL WHERE slug = 'oak'`).run();
  await h.emit("thread.idle", { thread: { id: "T-held" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 3, "unheld project retries and delivers the recovery view");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-held'`).get() as { value: number } | undefined)?.value, 200);

  h.dispose();
  raw.close();
});

test("single-query scan, unhinted mergePending clears hintSeq, compactBusy queues re-scan, and drain holds only that thread without stalling others", async () => {
  const root = mkdtempSync(join(scratch, "order-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true, inboxDebounceMs: 0, inboxGapMs: 0 });
  const cos = pre.register("T-cos", "cos", null);
  const lead = pre.register("T-order", "lead", "pine");
  const other = pre.register("T-other", "lead", "birch");
  pre.setStatus(other.threadId, "idle");
  pre.publishStatus(lead, { goal: "Pine order", steps: [{ title: "PINE-STEP", state: "current" }] });
  pre.setCompactCursor("T-order", 10);
  pre.setCompactCursor("T-other", 10);

  const baseTs = Date.now() + 1000;
  const byThread = new Map<string, MockEvent[]>([
    ["T-order", [{ seq: 20, type: "item/completed", createdAt: baseTs, data: { item: { type: "toolCall" } } }]],
    ["T-other", []],
  ]);
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((r) => (releaseFirst = r));
  let firstCall = true;
  const h = await bootPlugin({
    root,
    raw,
    file,
    byThread,
    settingsOverride: { inboxDebounceMs: 1, inboxGapMs: 0 },
    onList: async (q) => {
      if (firstCall && q.threadId === "T-order" && q.types?.includes("thread/compacted")) {
        firstCall = false;
        const snap = listEvents(byThread.get(q.threadId) ?? [], q);
        await firstGate;
        return snap;
      }
      return listEvents(byThread.get(q.threadId) ?? [], q);
    },
  });

  void h.emit("turn.failed", { threadId: "T-order" }, 0);
  await new Promise((r) => setTimeout(r, 15));
  void h.emit("experimental_thread.events", { thread: { id: "T-order", status: "active" }, sequence: 20 }, 0);
  byThread.get("T-order")!.push({ seq: 35, type: "thread/compacted", createdAt: baseTs + 200 });
  void h.emit("thread.idle", { thread: { id: "T-order" }, lastAssistantText: "" }, 0);
  const sendA = await h.tools.get("orch_send")!.execute({ to: lead.address, text: "External flush ping while scan held", severity: "ACTION" }, { threadId: cos.threadId });
  assert.ok(!sendA.isError, `orch_send to A succeeded: ${sendA.content[0]?.text}`);
  const sendB = await h.tools.get("orch_send")!.execute({ to: other.address, text: "Urgent ping to unaffected lead", severity: "ACTION" }, { threadId: cos.threadId });
  assert.ok(!sendB.isError, `orch_send to B succeeded: ${sendB.content[0]?.text}`);
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(h.sends.filter((s) => s.threadId === "T-other").length, 1, "mail to unaffected thread B delivers immediately while thread A drains");
  assert.equal(h.sends.filter((s) => s.threadId === "T-order").length, 0, "external flush and thread.idle hold thread A while compaction scan has not drained");

  releaseFirst();
  await new Promise((r) => setTimeout(r, 120));

  assert.ok(h.queries.some((q) => q.types?.includes("thread/compacted") && q.types?.includes("item/completed")), "scans both event types in a single query");
  const sendsA = h.sends.filter((s) => s.threadId === "T-order");
  assert.equal(sendsA.length, 2, "queued unhinted scan ran after compactBusy and delivered recovery view followed by inbox wake");
  assert.match(sendsA[0]!.input[0]!.text ?? "", /Context compacted\. Fresh recovery view/, "sendsA[0] is the recovery view");
  assert.match(sendsA[1]!.input[0]!.text ?? "", /Inbox wake/, "sendsA[1] is the inbox wake after recovery drain");

  h.dispose();
  raw.close();
});

test("mid-scan stop holds compactCursor so restart delivers the missed recovery view, and adopt/role-set seeding handles lastSeq errors", async () => {
  const root = mkdtempSync(join(scratch, "mid-stop-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const cos = pre.register("T-cos-stop", "cos", null);
  const lead = pre.register("T-stop", "lead", "larch");
  pre.publishStatus(lead, { goal: "Larch work", steps: [{ title: "LARCH-STEP", state: "current" }] });
  pre.setCompactCursor("T-stop", 10);
  pre.setCompactCursor(cos.threadId, 10);

  const now = Date.now() + 1000;
  const byThread = new Map<string, MockEvent[]>([
    ["T-stop", [{ seq: 200, type: "thread/compacted", createdAt: now }]],
    ["T-adopt", [{ seq: 77, type: "thread/compacted", createdAt: now - 60_000 }]],
    ["T-err", [{ seq: 99, type: "thread/compacted", createdAt: now - 60_000 }]],
  ]);
  const threadState = new Map<string, ThreadState>([
    ["T-cos-stop", { status: "idle", visibility: "visible", archivedAt: null, environmentId: "env_cos" }],
    ["T-stop", { status: "active", visibility: "visible", archivedAt: null }],
    ["T-adopt", { status: "idle", visibility: "visible", archivedAt: null, environmentId: "env_adopt" }],
    ["T-err", { status: "idle", visibility: "visible", archivedAt: null }],
  ]);
  let releaseScan!: () => void;
  const scanGate = new Promise<void>((r) => (releaseScan = r));
  let holdScan = true;
  let failThreadId: string | null = "T-err";
  const h = await bootPlugin({
    root,
    raw,
    file,
    byThread,
    threadState,
    onList: async (q) => {
      if (q.threadId === failThreadId) throw new Error("transient events.list failure");
      if (q.threadId === "T-stop" && holdScan && q.types?.includes("thread/compacted")) {
        holdScan = false;
        const snap = listEvents(byThread.get(q.threadId) ?? [], q);
        await scanGate;
        return snap;
      }
      return listEvents(byThread.get(q.threadId) ?? [], q);
    },
  });

  void h.emit("experimental_thread.events", { thread: { id: "T-stop", status: "active" }, sequence: 200 }, 0);
  await new Promise((r) => setTimeout(r, 15));
  await h.cliRun(["stop", "lead:larch"], { threadId: null, cwd: null });
  releaseScan();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(h.sends.length, 0, "mid-scan stop skips push");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-stop'`).get() as { value: number }).value, 10, "mid-scan stop does not advance compactCursor past undelivered compaction");

  await h.cliRun(["start", "lead:larch"], { threadId: null, cwd: null });
  assert.equal(h.sends.length, 1, "restarting stopped agent delivers the held compaction recovery view");
  assert.match(h.sends[0]!.input[0]!.text ?? "", /LARCH-STEP/);
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-stop'`).get() as { value: number }).value, 200);

  const adoptRes = await h.cliRun(["adopt", "T-adopt", "lead", "--project", "spruce", "--parent", cos.threadId, "--approval", "approved"], { threadId: null, cwd: null });
  assert.equal(adoptRes.exitCode, 0, adoptRes.stdout);
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-adopt'`).get() as { value: number } | undefined)?.value, 77, "adopt seeds compactCursor to lastSeq");
  await h.emit("thread.idle", { thread: { id: "T-adopt" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 1, "pre-adoption compaction is not pushed");

  await h.cliRun(["role", "set", "T-err", "lead", "willow"], { threadId: null, cwd: null });
  assert.equal(raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-err'`).get(), undefined, "transient lastSeq error leaves compactCursor unset rather than 0");
  failThreadId = null;
  await h.emit("thread.idle", { thread: { id: "T-err" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 1, "unset cursor uses loadedAt guard and ignores ancient compaction");

  h.dispose();
  raw.close();
});

test("push safety (move fence, hidden/archived, stopped sticks), live-tick throttling without empty DB writes, and role-set cursor seeding", async () => {
  const root = mkdtempSync(join(scratch, "safety-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const cos = pre.register("T-cos-safe", "cos", null);
  const lead = pre.register("T-safe", "lead", "ash");
  pre.publishStatus(lead, { goal: "Ash safety", steps: [{ title: "ASH-STEP", state: "current" }] });
  pre.setCompactCursor("T-safe", 10);
  pre.setCompactCursor(cos.threadId, 10);

  const threadState = new Map<string, ThreadState>([
    ["T-safe", { status: "idle", visibility: "visible", archivedAt: null, environmentId: "env_safe" }],
    ["T-existing", { status: "idle", visibility: "visible", archivedAt: null }],
  ]);
  let releaseEnv!: () => void;
  const envGate = new Promise<void>((r) => (releaseEnv = r));
  const now = Date.now() + 1000;
  const byThread = new Map<string, MockEvent[]>([
    ["T-safe", [{ seq: 15, type: "item/completed", createdAt: now, data: { item: { type: "toolCall" } } }]],
    ["T-existing", [{ seq: 88, type: "thread/compacted", createdAt: now }]],
  ]);
  const h = await bootPlugin({
    root,
    raw,
    file,
    byThread,
    threadState,
    onEnvGet: async () => {
      await envGate;
      return { path: null, hostId: null };
    },
  });

  await h.emit("experimental_thread.events", { thread: { id: "T-safe", status: "active" }, sequence: 15 });
  await h.emit("experimental_thread.events", { thread: { id: "T-safe", status: "active" }, sequence: 16 });
  await h.emit("experimental_thread.events", { thread: { id: "T-safe", status: "active" }, sequence: 17 });
  assert.equal(h.queries.length, 1, "rapid streaming ticks within throttle window only scan once");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-safe'`).get() as { value: number }).value, 10, "empty live tick does not write DB cursor");
  byThread.get("T-safe")!.push({ seq: 18, type: "item/completed", createdAt: now + 100, data: { item: { type: "toolCall" } } });
  await h.emit("experimental_thread.events", { thread: { id: "T-safe", status: "active" }, sequence: 18 });
  assert.equal(h.queries.length, 1, "still throttled before window elapses");
  await new Promise((r) => setTimeout(r, 2_600));
  assert.equal(h.queries.length, 2, "trailing throttle timer fires once after throttle window");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-safe'`).get() as { value: number }).value, 10, "trailing empty live tick still does not write DB cursor");

  const movePending = h.tools.get("orch_move_fresh")!.execute({ who: "lead:ash" }, { threadId: "T-cos-safe" });
  await new Promise((r) => setTimeout(r, 15));
  byThread.get("T-safe")!.push({ seq: 25, type: "thread/compacted", createdAt: now + 500 });
  await h.emit("thread.idle", { thread: { id: "T-safe" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 0, "move-fenced thread does not push");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-safe'`).get() as { value: number }).value, 10);
  releaseEnv();
  await movePending;

  pre.setStatus("T-safe", "stopped");
  await h.emit("thread.idle", { thread: { id: "T-safe" }, lastAssistantText: "" });
  await h.emit("thread.failed", { thread: { id: "T-safe" }, error: "stopped" });
  assert.equal(h.sends.length, 0, "stopped agent is not reset or pushed on thread.idle/thread.failed");
  assert.equal((raw.prepare(`SELECT status FROM agents WHERE thread_id = 'T-safe'`).get() as { status: string }).status, "stopped");

  pre.setStatus("T-safe", "active");
  threadState.set("T-safe", { status: "idle", visibility: "hidden", archivedAt: null });
  await h.emit("thread.idle", { thread: { id: "T-safe" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 0, "hidden thread is skipped");

  await h.cliRun(["role", "set", "T-existing", "lead", "cedar"], { threadId: null, cwd: null });
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-existing'`).get() as { value: number } | undefined)?.value, 88);
  await h.emit("thread.idle", { thread: { id: "T-existing" }, lastAssistantText: "" });
  assert.equal(h.sends.length, 0, "pre-role-set compaction is not pushed");

  h.dispose();
  raw.close();
});

test("lead recovery view surfaces Dropped or gone quiet (<=14d unconfirmed drops, >24h quiet tasks), prioritizes Published status under budget, and resumes unblocked next first", () => {
  const T0 = Date.parse("2026-12-10T12:00:00Z");
  const H = 3_600_000;
  const DAY = 24 * H;
  let clock = T0 - 20 * DAY;
  const db = new DatabaseSync(":memory:");
  const e = new Engine(
    db as never,
    { now: () => clock, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} },
    { owner: "Sam", batchInbox: true },
  );
  const lead = e.register("T-lead", "lead", "maple");
  const ancient = e.publishStatus(lead, {
    goal: "Ship maple release",
    steps: [{ title: "Ancient dropped task", state: "next" }],
  });
  const ancientDropId = ancient.steps[0]!.id!;

  clock = T0 - 16 * DAY;
  e.publishStatus(lead, {
    goal: "Ship maple release",
    steps: [{ title: "Placeholder before current window", state: "done" }],
  });

  clock = T0 - 3 * DAY;
  const first = e.publishStatus(lead, {
    goal: "Ship maple release",
    steps: [
      { title: "Quiet next migration", state: "next" },
      { title: "Dropped cache cleanup", state: "next" },
      { title: "CoS confirmed drop", state: "next" },
      { title: "Merged duplicate", state: "next" },
    ],
  });
  const quietNextId = first.steps[0]!.id!;
  const droppedId = first.steps[1]!.id!;
  const confirmedDropId = first.steps[2]!.id!;
  const mergedId = first.steps[3]!.id!;

  clock = T0 - 12 * H;
  const cur = e.publishStatus(lead, {
    goal: "Ship maple release",
    steps: [
      { id: quietNextId, title: "Quiet next migration", state: "next" },
      { title: "Active auth refactor", state: "current" },
      { title: "Fresh next docs pass", state: "next" },
    ],
  });
  const currentId = cur.steps[1]!.id!;
  const freshNextId = cur.steps[2]!.id!;

  db.prepare(`UPDATE tasks SET unfiled = ? WHERE id = ?`).run(JSON.stringify({ threads: ["thr_1"], deliverables: [], cards: ["d-1"] }), droppedId);
  db.prepare(`UPDATE tasks SET unfiled = ? WHERE id = ?`).run(JSON.stringify({ threads: ["thr_2"], deliverables: [], cards: [] }), confirmedDropId);
  confirmDrop(db as never, T0 - 6 * H, confirmedDropId);
  db.prepare(`UPDATE tasks SET merged_into = ? WHERE id = ?`).run(currentId, mergedId);
  db.prepare(`INSERT INTO tasks (id, project, title, norm, state, created_at) VALUES ('t-rest01', 'maple', 'Restored audit task', 'restored audit task', 'open', ?)`).run(T0 - 4 * DAY);

  clock = T0;
  const view = e.inbox(lead).text;
  assert.ok(Buffer.byteLength(view, "utf8") <= RECOVERY_MAX_BYTES);
  assert.match(view, new RegExp(`\\* \\[current\\] ${currentId} "Active auth refactor"`));
  assert.match(view, new RegExp(`\\[next\\] ${freshNextId} "Fresh next docs pass"`));
  assert.match(view, new RegExp(`Resume current step ${currentId} "Active auth refactor"\\.`));
  assert.match(view, /Dropped or gone quiet \(3\):/);
  assert.match(view, /\[open, not in status\] t-rest01 "Restored audit task" \(opened 4d ago\)/);
  assert.match(view, new RegExp(`\\[dropped\\] ${droppedId} "Dropped cache cleanup" \\(dropped 12h ago; 1 thread, 1 card unfiled\\)`));
  assert.match(view, new RegExp(`\\[next, quiet 3d\\] ${quietNextId} "Quiet next migration"`));
  assert.ok(!view.includes(mergedId), "merged-away dropped task is excluded");
  assert.ok(!view.includes(confirmedDropId), "CoS-confirmed drop is excluded");
  assert.ok(!view.includes(ancientDropId), "dropped task older than 14 days is excluded");
  assert.ok(!new RegExp(`\\[next, quiet [^\\]]+\\] ${freshNextId}`).test(view), "recently active next task is not flagged quiet");

  const spawnsPlan = (db.prepare(`EXPLAIN QUERY PLAN SELECT s.task FROM spawns s WHERE s.task IN ('t-1')`).all() as { detail: string }[])
    .map((r) => r.detail)
    .join(" | ");
  assert.match(spawnsPlan, /USING (?:COVERING )?INDEX spawns_task/i, "spawns(task) query uses spawns_task index");
  const movesPlan = (db.prepare(`EXPLAIN QUERY PLAN SELECT task, MAX(at) FROM task_moves WHERE task IN ('t-1') AND to_col = 'dropped' AND why = 'cos: confirm drop' GROUP BY task`).all() as { detail: string }[])
    .map((r) => r.detail)
    .join(" | ");
  assert.match(movesPlan, /USING INDEX task_moves_task/i, "confirmed drops query uses task_moves_task index");

  const lead2 = e.register("T-lead2", "lead", "spruce");
  const st2 = e.publishStatus(lead2, {
    goal: "Spruce rollout",
    steps: [
      { title: "Blocked step", state: "next", blocker: "waiting on key" },
      { title: "Ready unblocked step", state: "next" },
    ],
  });
  const view2 = e.inbox(lead2).text;
  assert.match(view2, new RegExp(`Resume with next step ${st2.steps[1]!.id} "Ready unblocked step"\\.`), "unblocked next step chosen over blocked one");

  const cos = e.register("T-cos", "cos", null);
  for (let i = 1; i <= 8; i++) {
    e.send(cos, lead.address, `Long message #${i}: ${"payload ".repeat(90)}`, null, null, { severity: "ACTION" });
  }
  for (let i = 1; i <= 6; i++) {
    db.prepare(`INSERT INTO tasks (id, project, title, norm, state, created_at, dropped_at) VALUES (?, 'maple', ?, ?, 'dropped', ?, ?)`).run(
      `t-dr000${i}`,
      `Dropped overflow task ${i} with long title details`,
      `dropped overflow task ${i} with long title details`,
      T0 - 2 * DAY,
      T0 - i * H,
    );
  }
  const tight = e.inbox(lead).text;
  assert.ok(Buffer.byteLength(tight, "utf8") <= RECOVERY_MAX_BYTES);
  assert.match(tight, /Ship maple release/);
  assert.match(tight, new RegExp(`\\* \\[current\\] ${currentId}`));
  assert.match(tight, new RegExp(`\\[next\\] ${freshNextId}`));

  db.close();
});

test("New project autocompact % setting defaults to 50 and writes the configured override only for newly created projects", async () => {
  const root = mkdtempSync(join(scratch, "autocompact-setting-"));
  const file = join(root, "data.db");
  const repo = join(root, "repo");
  const projects = join(root, "projects");
  mkdirSync(repo, { recursive: true });
  mkdirSync(projects, { recursive: true });

  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  pre.register("T-cos", "cos", null);

  const h = await bootPlugin({ root, raw, file, byThread: new Map(), settingsOverride: { projectsDir: projects } });
  assert.equal(h.settingSchema.newProjectAutocompactPct?.type, "number");
  assert.equal(h.settingSchema.newProjectAutocompactPct?.default, 50);
  assert.match(h.settingSchema.newProjectAutocompactPct?.label ?? "", /New project autocompact %/);
  assert.equal(AUTOCOMPACT_PCT, "50");

  const tool = h.tools.get("orch_new_project")!;
  const res1 = await tool.execute({ brief: { slug: "spruce", title: "Spruce", repo, goal: "Default 50." } }, { threadId: "T-cos" });
  assert.ok(!res1.isError, res1.content[0]!.text);
  const spruceSettings = join(projects, "spruce", ".claude", "settings.local.json");
  assert.deepEqual(JSON.parse(readFileSync(spruceSettings, "utf8")), { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50" } });

  h.updateSettings({ newProjectAutocompactPct: 30 });
  const res2 = await tool.execute({ brief: { slug: "willow", title: "Willow", repo, goal: "Configured 30." } }, { threadId: "T-cos" });
  assert.ok(!res2.isError, res2.content[0]!.text);
  const willowSettings = join(projects, "willow", ".claude", "settings.local.json");
  assert.deepEqual(JSON.parse(readFileSync(willowSettings, "utf8")), { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "30" } });
  assert.deepEqual(JSON.parse(readFileSync(spruceSettings, "utf8")), { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "50" } }, "existing project folder is untouched");

  const directDir = join(root, "direct");
  mkdirSync(directDir, { recursive: true });
  writeAutocompactSetting(directDir, () => assert.fail("unexpected warning"), 30);
  assert.deepEqual(JSON.parse(readFileSync(join(directDir, ".claude", "settings.local.json"), "utf8")), { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "30" } });

  const pDir = join(root, "direct-projects");
  mkdirSync(pDir, { recursive: true });
  newProject({ engine: pre, root: pDir, record: "project.json", memoryFolder: () => undefined, now: Date.now(), by: "cos", autocompactPct: 35 }, { slug: "aspen", title: "Aspen", repo, goal: "Direct port override." });
  assert.deepEqual(JSON.parse(readFileSync(join(pDir, "aspen", ".claude", "settings.local.json"), "utf8")), { env: { CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: "35" } });

  h.dispose();
  raw.close();
});

test("lead checkpoint is a read-only projection of existing events with no extra query or send", async () => {
  const root = mkdtempSync(join(scratch, "progress-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const lead = pre.register("progress-lead", "lead", "fir");
  pre.setCompactCursor(lead.threadId, 10);
  pre.setStatus(lead.threadId, "active");
  const status = pre.publishStatus(lead, { goal: "Evaluate", steps: [{ title: "Report", state: "current" }] });
  const events: MockEvent[] = [];
  const h = await bootPlugin({ root, file, raw, byThread: new Map([[lead.threadId, events]]) });
  try {
    const before = h.queries.length;
    const at = Date.now() + 1;
    events.push({ seq: 11, type: "item/completed", createdAt: at, data: { item: { type: "agentMessage", text: "Run processed 32/40 jobs" } } });
    await h.emit("experimental_thread.events", { thread: { id: lead.threadId, status: "active" }, sequence: 11 });
    const rows = await h.rpc.projects!(null) as import("../contract.ts").Projects;
    const row = rows.find(r => r.slug === "fir")!;
    assert.deepEqual(row.reportedProgress, { at, done: 32, total: 40, unit: "jobs" });
    assert.equal(row.status?.updatedAt, status.updatedAt);
    assert.equal(h.queries.length - before, 1);
    assert.equal(h.sends.length, 0);
  } finally {
    h.dispose();
    if (raw.isOpen) raw.close();
  }
});

test("the runner CLI pushes a project refresh while its lead is asleep, without mail or a model turn", async () => {
  const root = mkdtempSync(join(scratch, "runner-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const lead = pre.register("lead-r", "lead", "checks");
  const worker = pre.register("worker-r", "thread", "checks", lead.threadId);
  pre.setStatus(lead.threadId, "idle");
  pre.setStatus(worker.threadId, "idle");
  const h = await bootPlugin({ root, raw, file, byThread: new Map() });
  const stop = new AbortController();
  const service = h.services.get("memory")!(stop.signal);
  const run = (threadId: string | null, ...args: string[]) => h.cliRun(["progress", ...args], { threadId, cwd: null });
  try {
    const waitFor = async (check: () => boolean) => {
      const end = Date.now() + 3000;
      while (!check() && Date.now() < end) await new Promise(r => setTimeout(r, 20));
      assert.ok(check(), "expected a realtime notice");
    };
    await waitFor(() => h.notices.length > 0);
    h.notices.length = 0;
    const initial = await h.rpc.projects!(null) as import("../contract.ts").Projects;
    const idle = initial.find(r => r.slug === "checks")!;
    assert.equal(Object.hasOwn(idle, "runs"), false);
    assert.equal(Object.hasOwn(idle, "reportedProgress"), false);
    assert.equal((await run(null, "start", "job-1", "10", "files")).exitCode, 1);
    assert.equal((await run("unknown", "start", "job-1", "10", "files")).exitCode, 1);
    assert.equal((await run(worker.threadId, "start", "job-1", "10", "files")).exitCode, 0);
    assert.equal((await run(lead.threadId, "update", "job-1", "4")).exitCode, 1);
    assert.equal((await run(worker.threadId, "update", "job-1", "4")).exitCode, 0);
    await waitFor(() => h.notices.some(n => n.tables?.includes("runner_progress")));
    const rows = await h.rpc.projects!(null) as import("../contract.ts").Projects;
    const row = rows.find(r => r.slug === "checks")!;
    assert.equal(Object.hasOwn(row, "reportedProgress"), false);
    assert.equal(row.runs?.[0]?.done, 4);
    assert.equal(row.lead?.status, "idle");
    assert.equal(row.status, null);
    assert.equal(h.sends.length, 0);
  } finally {
    stop.abort();
    await service;
    h.dispose();
    if (raw.isOpen) raw.close();
  }
});
