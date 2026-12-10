import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import plugin from "../server.ts";
import {
  HOST_OFFLINE_CHECK_COOLDOWN_MS,
  HOST_OFFLINE_CONNECTED_GRACE_MS,
  HOST_OFFLINE_MAX_CHECKS_PER_FLUSH,
  HOST_OFFLINE_MIN_AGE_MS,
  HOST_OFFLINE_RETRY_BACKOFF_MS,
} from "../core/batch-inbox.ts";
import { Engine, type DeliverResult } from "../core/engine.ts";

const scratchRoot = join(import.meta.dirname, ".scratch");
mkdirSync(scratchRoot, { recursive: true });
const scratch = mkdtempSync(join(scratchRoot, "wake-host-offline-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Service = { start: (signal: AbortSignal) => Promise<void> };
type QueuedRow = { id: string; threadId: string; waitingOn: { kind: string; hostName?: string; pluginId?: string; reason?: string } | null };
type MockHost = { id: string; name: string; status: "connected" | "disconnected"; lifecycle?: { phase?: string } | null };

async function withFakeNow<T>(startMs: number, fn: (clock: { now: () => number; advance: (ms: number) => void }) => Promise<T>): Promise<T> {
  const realNow = Date.now;
  let current = startMs;
  Date.now = () => current;
  try {
    return await fn({ now: () => current, advance: (ms: number) => (current += ms) });
  } finally {
    Date.now = realNow;
  }
}

interface HarnessOptions {
  root: string;
  db: DatabaseSync;
  file: string;
  threads: Map<string, { id: string; status: string; environmentId: string | null; archivedAt: number | null }>;
  envs: Map<string, { id: string; hostId: string | null }>;
  hosts: Map<string, MockHost>;
  queues: Map<string, QueuedRow[]>;
  failSend?: () => boolean;
}

function makeHost(opts: HarnessOptions) {
  const sentQueued: { threadId: string; queuedMessageId: string; mode: string }[] = [];
  const listCalls: string[] = [];
  const infoLogs: string[] = [];
  const warnLogs: string[] = [];
  const services = new Map<string, Service>();
  const listeners = new Map<string, ((ev: any) => void)[]>();
  const sdk = (path: string[]): any =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === "then" ? undefined : sdk([...path, String(k)])),
      apply: (_t, _this, args: any[]) => {
        const p = path.join(".");
        if (p === "threads.get") {
          const t = opts.threads.get(args[0].threadId);
          return t ? Promise.resolve({ ...t }) : Promise.reject(Object.assign(new Error("no thread"), { code: "thread_not_found" }));
        }
        if (p === "threads.queuedMessages.list") {
          listCalls.push(args[0].threadId);
          return Promise.resolve([...(opts.queues.get(args[0].threadId) ?? [])]);
        }
        if (p === "threads.queuedMessages.send") {
          sentQueued.push(args[0]);
          if (opts.failSend?.()) return Promise.reject(new Error("host still unreachable"));
          return Promise.resolve({ delivery: "sent", ok: true });
        }
        if (p === "environments.get") {
          const env = opts.envs.get(args[0].environmentId);
          return env ? Promise.resolve({ ...env }) : Promise.reject(new Error("no env"));
        }
        if (p === "hosts.get") {
          const host = opts.hosts.get(args[0].hostId);
          return host ? Promise.resolve({ ...host }) : Promise.reject(new Error("no host"));
        }
        if (p === "hosts.list") return Promise.resolve([...opts.hosts.values()]);
        if (/\.list$/.test(p)) return Promise.resolve([]);
        return Promise.resolve({});
      },
    });
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
  const bb: any = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "settings")
          return {
            define: (schema: Record<string, { default: unknown }>) => {
              const v: any = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
              Object.assign(v, {
                batchInbox: true,
                stateDir: join(opts.root, "state"),
                projectsDir: join(opts.root, "projects"),
                memoryConfig: "",
                diskPath: opts.root,
                prPollMinutes: 0,
                dreamsEnabled: false,
                cloudConfigPath: join(opts.root, "no-cloud.json"),
              });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => Object.assign(opts.db, { name: opts.file }), kv: { get: async () => null, set: async () => {}, delete: async () => {} } };
        if (k === "sdk") return sdk([]);
        if (k === "events") return { on: (name: string, fn: (ev: any) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]) };
        if (k === "agents") return new Proxy({ registerTool: () => {} } as any, { get: (o, kk) => o[kk] ?? (() => {}) });
        if (k === "background") return { service: (name: string, s: Service) => services.set(name, s) };
        if (k === "log") return { info: (m: string) => infoLogs.push(m), warn: (m: string) => warnLogs.push(m), error: () => {} };
        return noop;
      },
    },
  );
  return {
    bb,
    sentQueued,
    listCalls,
    infoLogs,
    warnLogs,
    services,
    listeners,
    triggerFlush: async (threadId = "T-cos") => {
      for (const fn of listeners.get("thread.idle") ?? []) fn({ thread: { id: threadId }, lastAssistantText: "" });
      await sleep(60);
    },
  };
}

function seedQueuedWake(db: DatabaseSync, nowMs: number, opts: { leadThreadId?: string; queuedId?: string; envId?: string; leadStatus?: string } = {}) {
  const leadThreadId = opts.leadThreadId ?? "T-lead";
  const queuedId = opts.queuedId ?? "qm-wake-1";
  const pre = new Engine(
    db as never,
    { now: () => nowMs, deliver: async () => ({ delivery: "queued", queuedMessageId: queuedId }), mirror: () => {}, changed: () => {}, log: () => {} },
    { batchInbox: true, inboxDebounceMs: 0, resendMs: 600_000, inboxGapMs: 0 },
  );
  const cos = pre.register("T-cos", "cos", null);
  const lead = pre.register(leadThreadId, "lead", "kite");
  pre.setStatus(cos.threadId, "idle");
  pre.setStatus(lead.threadId, opts.leadStatus ?? "idle");
  if (opts.envId) pre.setEnvironment(lead.threadId, opts.envId);
  pre.send(cos, lead.address, "Please check the release", null, null, { severity: "ACTION" });
  return { pre, cos, lead, queuedId };
}

function wakeRow(db: DatabaseSync, recipient = "lead:kite") {
  return db
    .prepare(`SELECT state, queued_id, host_offline_poked_id, host_offline_attempts FROM inbox_wakes WHERE recipient = ?`)
    .get(recipient) as { state: string; queued_id: string | null; host_offline_poked_id: string | null; host_offline_attempts: number } | undefined;
}

test("releases a held host-offline wake once after 2m min age and 60s connected grace, leaving non-plugin rows alone", async () => {
  const t0 = Date.parse("2026-12-10T10:00:00Z");
  await withFakeNow(t0, async (clock) => {
    const root = mkdtempSync(join(scratch, "connected-"));
    mkdirSync(join(root, "projects"));
    const file = join(root, "data.db");
    const db = new DatabaseSync(file);
    const { pre, queuedId } = seedQueuedWake(db, t0, { envId: "env-1" });
    await pre.flush();

    const h = makeHost({
      root,
      db,
      file,
      threads: new Map([
        ["T-cos", { id: "T-cos", status: "idle", environmentId: "env-cos", archivedAt: null }],
        ["T-lead", { id: "T-lead", status: "idle", environmentId: "env-1", archivedAt: null }],
        ["T-other", { id: "T-other", status: "idle", environmentId: "env-1", archivedAt: null }],
      ]),
      envs: new Map([
        ["env-cos", { id: "env-cos", hostId: "h-1" }],
        ["env-1", { id: "env-1", hostId: "h-1" }],
      ]),
      hosts: new Map([["h-1", { id: "h-1", name: "runner-a", status: "connected", lifecycle: { phase: "active" } }]]),
      queues: new Map([
        [
          "T-lead",
          [
            { id: "qm-user-1", threadId: "T-lead", waitingOn: { kind: "host-offline", hostName: "runner-a" } },
            { id: queuedId, threadId: "T-lead", waitingOn: { kind: "host-offline", hostName: "runner-a" } },
          ],
        ],
        ["T-other", [{ id: "qm-other-user", threadId: "T-other", waitingOn: { kind: "host-offline", hostName: "runner-a" } }]],
      ]),
    });

    await plugin(h.bb);

    clock.advance(60_000);
    await h.triggerFlush();
    assert.equal(h.listCalls.length, 0, "no list call before 2-minute minimum queued age");
    assert.equal(wakeRow(db)?.host_offline_poked_id, null);

    clock.advance(HOST_OFFLINE_MIN_AGE_MS - 60_000);
    await h.triggerFlush();
    assert.equal(h.listCalls.length, 1, "first check sees connected host and starts 60s grace");
    assert.equal(h.sentQueued.length, 0, "does not release on first connected check");
    assert.equal(wakeRow(db)?.host_offline_poked_id, null);

    clock.advance(30_000);
    await h.triggerFlush();
    assert.equal(h.listCalls.length, 1, "cooldown skips re-checking within 60s");
    assert.equal(h.sentQueued.length, 0);

    clock.advance(HOST_OFFLINE_CONNECTED_GRACE_MS - 30_000);
    await h.triggerFlush();
    assert.deepEqual(h.sentQueued, [{ threadId: "T-lead", queuedMessageId: queuedId, mode: "auto" }]);
    const releaseLogs = h.infoLogs.filter((m) => m.includes("host-offline") && m.includes(queuedId));
    assert.equal(releaseLogs.length, 1);
    assert.match(releaseLogs[0]!, /lead:kite.*runner-a/);

    clock.advance(HOST_OFFLINE_CHECK_COOLDOWN_MS * 2);
    await h.triggerFlush();
    assert.equal(h.sentQueued.length, 1, "sent strictly once");

    db.close();
  });
});

test("never releases when bb thread status is busy (active, starting, pending, stopping), then releases when idle", async () => {
  const t0 = Date.parse("2026-12-10T10:00:00Z");
  await withFakeNow(t0, async (clock) => {
    const root = mkdtempSync(join(scratch, "busy-"));
    mkdirSync(join(root, "projects"));
    const file = join(root, "data.db");
    const db = new DatabaseSync(file);
    const { pre, queuedId } = seedQueuedWake(db, t0, { envId: "env-1", leadStatus: "unknown" });
    await pre.flush();

    const threads = new Map<string, { id: string; status: string; environmentId: string | null; archivedAt: number | null }>([
      ["T-cos", { id: "T-cos", status: "idle", environmentId: "env-cos", archivedAt: null }],
      ["T-lead", { id: "T-lead", status: "active", environmentId: "env-1", archivedAt: null }],
    ]);
    const h = makeHost({
      root,
      db,
      file,
      threads,
      envs: new Map([
        ["env-cos", { id: "env-cos", hostId: "h-1" }],
        ["env-1", { id: "env-1", hostId: "h-1" }],
      ]),
      hosts: new Map([["h-1", { id: "h-1", name: "runner-busy", status: "connected", lifecycle: { phase: "active" } }]]),
      queues: new Map([["T-lead", [{ id: queuedId, threadId: "T-lead", waitingOn: { kind: "host-offline", hostName: "runner-busy" } }]]]),
    });

    await plugin(h.bb);
    clock.advance(HOST_OFFLINE_MIN_AGE_MS);

    for (const busyStatus of ["active", "starting", "pending", "stopping"]) {
      threads.set("T-lead", { id: "T-lead", status: busyStatus, environmentId: "env-1", archivedAt: null });
      await h.triggerFlush();
      clock.advance(HOST_OFFLINE_CHECK_COOLDOWN_MS);
      await h.triggerFlush();
      assert.equal(h.sentQueued.length, 0, `must not release while bb thread status is ${busyStatus}`);
      assert.equal(wakeRow(db)?.host_offline_poked_id, null, `must not claim while bb thread status is ${busyStatus}`);
      clock.advance(HOST_OFFLINE_CHECK_COOLDOWN_MS);
    }

    threads.set("T-lead", { id: "T-lead", status: "idle", environmentId: "env-1", archivedAt: null });
    await h.triggerFlush();
    assert.equal(h.sentQueued.length, 0, "first idle+connected check starts grace");
    clock.advance(HOST_OFFLINE_CONNECTED_GRACE_MS);
    await h.triggerFlush();
    assert.deepEqual(h.sentQueued, [{ threadId: "T-lead", queuedMessageId: queuedId, mode: "auto" }]);

    db.close();
  });
});

test("fails closed when host is offline or lifecycle phase is missing/non-active, then releases once connected and active", async () => {
  const t0 = Date.parse("2026-12-10T10:00:00Z");
  await withFakeNow(t0, async (clock) => {
    const root = mkdtempSync(join(scratch, "lifecycle-"));
    mkdirSync(join(root, "projects"));
    const file = join(root, "data.db");
    const db = new DatabaseSync(file);
    const { pre, queuedId } = seedQueuedWake(db, t0, { envId: "env-1" });
    await pre.flush();

    const hosts = new Map<string, MockHost>([["h-1", { id: "h-1", name: "runner-lc", status: "disconnected", lifecycle: { phase: "active" } }]]);
    const h = makeHost({
      root,
      db,
      file,
      threads: new Map([
        ["T-cos", { id: "T-cos", status: "idle", environmentId: "env-cos", archivedAt: null }],
        ["T-lead", { id: "T-lead", status: "idle", environmentId: "env-1", archivedAt: null }],
      ]),
      envs: new Map([
        ["env-cos", { id: "env-cos", hostId: "h-1" }],
        ["env-1", { id: "env-1", hostId: "h-1" }],
      ]),
      hosts,
      queues: new Map([["T-lead", [{ id: queuedId, threadId: "T-lead", waitingOn: { kind: "host-offline", hostName: "runner-lc" } }]]]),
    });

    await plugin(h.bb);
    clock.advance(HOST_OFFLINE_MIN_AGE_MS);

    const blockedStates: MockHost[] = [
      { id: "h-1", name: "runner-lc", status: "disconnected", lifecycle: { phase: "active" } },
      { id: "h-1", name: "runner-lc", status: "connected" },
      { id: "h-1", name: "runner-lc", status: "connected", lifecycle: null },
      { id: "h-1", name: "runner-lc", status: "connected", lifecycle: { phase: "" } },
      { id: "h-1", name: "runner-lc", status: "connected", lifecycle: { phase: "suspended" } },
    ];
    for (const hostState of blockedStates) {
      hosts.set("h-1", hostState);
      await h.triggerFlush();
      clock.advance(HOST_OFFLINE_CHECK_COOLDOWN_MS);
      await h.triggerFlush();
      assert.equal(h.sentQueued.length, 0);
      assert.equal(wakeRow(db)?.host_offline_poked_id, null);
      clock.advance(HOST_OFFLINE_CHECK_COOLDOWN_MS);
    }

    hosts.set("h-1", { id: "h-1", name: "runner-lc", status: "connected", lifecycle: { phase: "active" } });
    await h.triggerFlush();
    assert.equal(h.sentQueued.length, 0, "first connected+active check records grace start");
    clock.advance(HOST_OFFLINE_CONNECTED_GRACE_MS);
    await h.triggerFlush();
    assert.deepEqual(h.sentQueued, [{ threadId: "T-lead", queuedMessageId: queuedId, mode: "auto" }]);

    db.close();
  });
});

test("throttles checks to once per 60s per wake and caps checks per flush so healthy wakes are never stalled", async () => {
  let clock = Date.parse("2026-12-10T10:00:00Z");
  const db = new DatabaseSync(":memory:");
  const checked: string[] = [];
  const delivered: string[] = [];
  let queueAll = true;
  let seq = 0;

  const e = new Engine(
    db as never,
    {
      now: () => clock,
      deliver: async (threadId: string): Promise<DeliverResult> => {
        delivered.push(threadId);
        return queueAll ? { delivery: "queued", queuedMessageId: `qm-${++seq}` } : { delivery: "sent" };
      },
      releaseHostOfflineWake: async (_a, qid) => {
        checked.push(qid);
        return "skip";
      },
      mirror: () => {},
      changed: () => {},
      log: () => {},
    },
    { batchInbox: true, inboxDebounceMs: 0, resendMs: 600_000, inboxGapMs: 0 },
  );

  const cos = e.register("T-cos", "cos", null);
  e.setStatus(cos.threadId, "idle");
  for (let i = 1; i <= 8; i++) {
    const l = e.register(`T-q-${i}`, "lead", `p${i}`);
    e.setStatus(l.threadId, "idle");
    e.send(cos, l.address, `msg ${i}`, null, null, { severity: "ACTION" });
  }
  await e.flush();
  assert.equal(checked.length, 0);

  queueAll = false;
  const healthy = e.register("T-healthy", "lead", "healthy");
  e.setStatus(healthy.threadId, "idle");
  e.send(cos, healthy.address, "urgent healthy mail", null, null, { severity: "ACTION" });

  clock += HOST_OFFLINE_MIN_AGE_MS;
  await e.flush();
  assert.equal(checked.length, HOST_OFFLINE_MAX_CHECKS_PER_FLUSH, "caps host-offline checks per flush at 5");
  assert.ok(delivered.includes("T-healthy"), "healthy recipient wake still delivers in the same flush");

  clock += 5_000;
  await e.flush();
  assert.equal(checked.length, 8, "next flush checks the remaining 3 without re-checking the first 5");

  for (let i = 0; i < 5; i++) {
    clock += 5_000;
    await e.flush();
  }
  assert.equal(checked.length, 8, "no queued wake is re-checked within its 60s cooldown");

  clock += HOST_OFFLINE_CHECK_COOLDOWN_MS;
  await e.flush();
  assert.equal(checked.length, 8 + HOST_OFFLINE_MAX_CHECKS_PER_FLUSH, "after 60s cooldown, next batch of 5 checks runs");

  db.close();
});

test("retries failed release at most 3 times with 5m backoff, then marks wake dead without wedging later wakes", async () => {
  let clock = Date.parse("2026-12-10T10:00:00Z");
  const db = new DatabaseSync(":memory:");
  const logs: string[] = [];
  const sendAttempts: string[] = [];
  let queueMode = true;
  let connected = true;

  const e = new Engine(
    db as never,
    {
      now: () => clock,
      deliver: async (threadId: string): Promise<DeliverResult> => {
        if (queueMode && threadId === "T-lead") return { delivery: "queued", queuedMessageId: "qm-fail-1" };
        return { delivery: "sent" };
      },
      releaseHostOfflineWake: async (_a, qid, onConnected) => {
        if (!connected) return "skip";
        if (!onConnected()) return "waiting-grace";
        sendAttempts.push(qid);
        return "failed";
      },
      mirror: () => {},
      changed: () => {},
      log: (m) => logs.push(m),
    },
    { batchInbox: true, inboxDebounceMs: 0, resendMs: 600_000, inboxGapMs: 0 },
  );

  const cos = e.register("T-cos", "cos", null);
  const lead = e.register("T-lead", "lead", "kite");
  e.setStatus(cos.threadId, "idle");
  e.setStatus(lead.threadId, "idle");
  e.send(cos, lead.address, "stuck message", null, null, { severity: "ACTION" });
  await e.flush();

  clock += HOST_OFFLINE_MIN_AGE_MS;
  await e.flush();
  assert.equal(sendAttempts.length, 0);
  connected = false;
  clock += HOST_OFFLINE_CHECK_COOLDOWN_MS;
  await e.flush();
  assert.equal(sendAttempts.length, 0);

  connected = true;
  clock += HOST_OFFLINE_CHECK_COOLDOWN_MS;
  await e.flush();
  assert.equal(sendAttempts.length, 0, "grace restarted after disconnect");

  clock += HOST_OFFLINE_CONNECTED_GRACE_MS;
  await e.flush();
  assert.equal(sendAttempts.length, 1, "attempt 1 fails");
  assert.equal(wakeRow(db)?.state, "queued");
  assert.equal(wakeRow(db)?.host_offline_poked_id, null, "claim cleared after failure");
  assert.equal(wakeRow(db)?.host_offline_attempts, 1);

  clock += HOST_OFFLINE_RETRY_BACKOFF_MS - 10_000;
  await e.flush();
  assert.equal(sendAttempts.length, 1, "does not retry before 5-minute backoff");

  clock += 10_000;
  await e.flush();
  assert.equal(sendAttempts.length, 2, "attempt 2 fails after 5-minute backoff");
  assert.equal(wakeRow(db)?.host_offline_poked_id, null);
  assert.equal(wakeRow(db)?.host_offline_attempts, 2);

  clock += HOST_OFFLINE_RETRY_BACKOFF_MS;
  await e.flush();
  assert.equal(sendAttempts.length, 3, "attempt 3 fails");
  assert.equal(wakeRow(db)?.state, "dead", "wake moves to dead after 3rd failure");
  assert.equal(wakeRow(db)?.queued_id, null);
  assert.equal(wakeRow(db)?.host_offline_poked_id, null);
  assert.equal(logs.filter((l) => l.includes("gave up after 3 attempts")).length, 1);
  assert.ok(e.items().some((it) => it.recipient === "cos" && /inbox wake is dead/.test(it.body)), "CoS notified via normal dead-wake path");

  queueMode = false;
  e.batch.retry(lead.address);
  await e.flush();
  assert.equal(wakeRow(db)?.state, "sent", "recipient is never wedged after dead-wake handoff");

  db.close();
});

test("each negative case (non-host-offline wait, held project, archived thread) keeps host_offline_poked_id NULL and releases once cleared", async () => {
  const t0 = Date.parse("2026-12-10T10:00:00Z");

  for (const kind of ["plugin-wait", "held-project", "archived-thread"] as const) {
    await withFakeNow(t0, async (clock) => {
      const root = mkdtempSync(join(scratch, `neg-${kind}-`));
      mkdirSync(join(root, "projects"));
      const file = join(root, "data.db");
      const db = new DatabaseSync(file);
      const { pre, queuedId } = seedQueuedWake(db, t0, { envId: "env-1" });
      await pre.flush();

      const threads = new Map<string, { id: string; status: string; environmentId: string | null; archivedAt: number | null }>([
        ["T-cos", { id: "T-cos", status: "idle", environmentId: "env-cos", archivedAt: null }],
        ["T-lead", { id: "T-lead", status: "idle", environmentId: "env-1", archivedAt: kind === "archived-thread" ? t0 : null }],
      ]);
      const queues = new Map<string, QueuedRow[]>([
        [
          "T-lead",
          [
            {
              id: queuedId,
              threadId: "T-lead",
              waitingOn:
                kind === "plugin-wait"
                  ? { kind: "plugin", pluginId: "concurrency-limit", reason: "busy" }
                  : { kind: "host-offline", hostName: "runner-d" },
            },
          ],
        ],
      ]);
      if (kind === "held-project") pre.setHold("kite", true);

      const h = makeHost({
        root,
        db,
        file,
        threads,
        envs: new Map([
          ["env-cos", { id: "env-cos", hostId: "h-1" }],
          ["env-1", { id: "env-1", hostId: "h-1" }],
        ]),
        hosts: new Map([["h-1", { id: "h-1", name: "runner-d", status: "connected", lifecycle: { phase: "active" } }]]),
        queues,
      });

      await plugin(h.bb);
      clock.advance(HOST_OFFLINE_MIN_AGE_MS);
      await h.triggerFlush();
      clock.advance(HOST_OFFLINE_CONNECTED_GRACE_MS);
      await h.triggerFlush();

      assert.equal(h.sentQueued.length, 0, `${kind}: must not release while blocked`);
      assert.equal(wakeRow(db)?.host_offline_poked_id, null, `${kind}: host_offline_poked_id stays NULL`);
      assert.equal(h.warnLogs.length, 0, `${kind}: no spurious warnings`);

      if (kind === "plugin-wait") {
        queues.set("T-lead", [{ id: queuedId, threadId: "T-lead", waitingOn: { kind: "host-offline", hostName: "runner-d" } }]);
      } else if (kind === "held-project") {
        pre.setHold("kite", false);
      } else if (kind === "archived-thread") {
        threads.set("T-lead", { id: "T-lead", status: "idle", environmentId: "env-1", archivedAt: null });
      }

      clock.advance(HOST_OFFLINE_CHECK_COOLDOWN_MS);
      await h.triggerFlush();
      assert.equal(h.sentQueued.length, 0, `${kind}: first unblocked check starts grace`);
      clock.advance(HOST_OFFLINE_CONNECTED_GRACE_MS);
      await h.triggerFlush();
      assert.deepEqual(h.sentQueued, [{ threadId: "T-lead", queuedMessageId: queuedId, mode: "auto" }], `${kind}: releases once unblocked`);

      db.close();
    });
  }
});
