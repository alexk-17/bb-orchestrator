import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import plugin from "../server.ts";
import { Engine, type DeliverResult } from "../core/engine.ts";
import {
  checkSilentThreads,
  createSilentThreadChecker,
  SILENT_CHECK_MS,
  SILENT_THRESHOLD_MS,
  type SilentActivityRead,
} from "../core/silent-threads.ts";

const MIN = 60_000;
const T0 = Date.parse("2026-12-10T10:00:00Z");

const scratchRoot = join(import.meta.dirname, ".scratch");
mkdirSync(scratchRoot, { recursive: true });
const scratch = mkdtempSync(join(scratchRoot, "silent-threads-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

function setup(file = ":memory:") {
  let clock = T0;
  const db = new DatabaseSync(file);
  const e = new Engine(
    db as never,
    {
      now: () => clock,
      async deliver(): Promise<DeliverResult> {
        return { delivery: "sent" };
      },
      mirror: () => {},
      changed: () => {},
      log: () => {},
    },
    { batchInbox: true, inboxDebounceMs: 0, resendMs: 600_000, inboxGapMs: 0 },
  );
  const cos = e.register("T-cos", "cos", null);
  const lead = e.register("T-lead", "lead", "kite");
  e.setStatus(cos.threadId, "idle");
  e.setStatus(lead.threadId, "idle");
  return { db, e, cos, lead, now: () => clock, advance: (ms: number) => (clock += ms), setNow: (ms: number) => (clock = ms) };
}

function silentNoticesFor(db: DatabaseSync, recipient: string) {
  return db
    .prepare(
      `SELECT i.id, i.body, i.kind, i.state, e.severity, e.acked_at
       FROM items i LEFT JOIN inbox_entries e ON e.item_id = i.id
       WHERE i.recipient = ? AND i.sender = 'orchestrator' AND i.body LIKE '%active with no output%'
       ORDER BY i.created_at, i.rowid`,
    )
    .all(recipient) as { id: string; body: string; kind: string; state: string; severity: string | null; acked_at: number | null }[];
}

function silentCursors(db: DatabaseSync, threadId: string) {
  return db
    .prepare(`SELECT name, value FROM cursors WHERE name IN (?, ?) ORDER BY name`)
    .all(`silent.at:${threadId}`, `silent.seq:${threadId}`) as { name: string; value: number }[];
}

test("flags a silent active thread once with an ACTION item to its lead and never files an owner card", async () => {
  const file = join(scratch, "once.db");
  const s = setup(file);
  const lastAt = Date.parse("2026-12-10T09:05:00Z");
  s.setNow(lastAt);
  const worker = s.e.register("thr_secret_id_99", "thread", "kite", s.lead.threadId);
  s.e.setStatus(worker.threadId, "active");
  s.setNow(lastAt + 42 * MIN);

  const reads: string[] = [];
  const confirms: string[] = [];
  const opts = {
    engine: s.e,
    now: s.now,
    lastActivity: async (id: string): Promise<SilentActivityRead> => {
      reads.push(id);
      return { kind: "event", at: lastAt, seq: 17 };
    },
    confirmActive: async (id: string) => {
      confirms.push(id);
      return { status: "active", archivedAt: null };
    },
  };

  assert.equal(await checkSilentThreads(opts), 1);
  assert.deepEqual(reads, [worker.threadId]);
  assert.deepEqual(confirms, [worker.threadId]);
  const notices = silentNoticesFor(s.db, s.lead.address);
  assert.equal(notices.length, 1);
  assert.equal(notices[0]!.severity, "ACTION");
  assert.equal(notices[0]!.body, `${worker.address} has been active with no output for 42 min (since 09:05Z). Check it: a hung test or a stuck turn.`);
  assert.ok(!notices[0]!.body.includes(worker.threadId), "item text must not leak raw bb thread id");
  assert.equal(s.e.needsYou().cards.length, 0, "never creates an owner card");
  assert.equal(silentCursors(s.db, worker.threadId).length, 2);

  s.advance(10 * MIN);
  assert.equal(await checkSilentThreads(opts), 0, "same stall is not flagged twice");
  assert.equal(confirms.length, 1, "confirmActive is not called again for an already-flagged stall");
  assert.equal(silentNoticesFor(s.db, s.lead.address).length, 1);

  const reloaded = new Engine(
    s.db as never,
    { now: s.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} },
    { batchInbox: true },
  );
  s.advance(10 * MIN);
  assert.equal(await checkSilentThreads({ ...opts, engine: reloaded }), 0, "dedupe persists across reload");
  assert.equal(silentNoticesFor(s.db, s.lead.address).length, 1);

  s.db.close();
});

test("new turn uses newer of event and activeAt, and a second stall after restart with no new events still alerts with a distinct key", async () => {
  const s = setup();
  const tStart = Date.parse("2026-12-10T09:00:00Z");
  s.setNow(tStart);
  const w = s.e.register("T-turn", "thread", "kite", s.lead.threadId);
  s.e.setStatus(w.threadId, "active");

  const reads: string[] = [];
  const opts = {
    engine: s.e,
    now: s.now,
    lastActivity: async (id: string): Promise<SilentActivityRead> => {
      reads.push(id);
      return { kind: "event", at: tStart, seq: 10 };
    },
    confirmActive: async () => ({ status: "active", archivedAt: null }),
  };

  s.setNow(tStart + 35 * MIN);
  assert.equal(await checkSilentThreads(opts), 1, "stall 1 alerts");
  const firstRead = s.e.batch.read(s.lead);
  assert.equal(firstRead.count, 1);
  s.e.batch.ack(s.lead, firstRead.cursor!);
  assert.equal(silentNoticesFor(s.db, s.lead.address)[0]!.state, "closed");

  s.setNow(tStart + 40 * MIN);
  s.e.setStatus(w.threadId, "error");
  assert.equal(silentCursors(s.db, w.threadId).length, 0, "leaving active clears silent cursors");

  s.setNow(tStart + 45 * MIN);
  s.e.setStatus(w.threadId, "active");

  s.setNow(tStart + 45 * MIN + 5_000);
  const readsBeforeNewTurn = reads.length;
  assert.equal(await checkSilentThreads(opts), 0, "5-second-old turn must not alert off previous turn's event");
  assert.equal(reads.length, readsBeforeNewTurn, "activeAt <= 30m skips bb call");
  assert.equal(silentNoticesFor(s.db, s.lead.address).length, 1);

  s.setNow(tStart + 80 * MIN);
  assert.equal(await checkSilentThreads(opts), 1, "second stall after restart with no new events still alerts");
  const all = silentNoticesFor(s.db, s.lead.address);
  assert.equal(all.length, 2, "distinct send_key creates a second item instead of returning the closed first item");
  assert.equal(all[1]!.acked_at, null, "second alert is unread");
  assert.equal(all[1]!.severity, "ACTION");
  assert.match(all[1]!.body, /for 35 min \(since 09:45Z\)/);

  s.db.close();
});

test("confirmActive rejects idle, errored, or archived bb threads and corrects local status", async () => {
  const s = setup();
  const tStart = Date.parse("2026-12-10T09:00:00Z");
  s.setNow(tStart);
  const wIdle = s.e.register("T-bb-idle", "thread", "kite", s.lead.threadId);
  const wErr = s.e.register("T-bb-err", "thread", "kite", s.lead.threadId);
  const wArch = s.e.register("T-bb-arch", "thread", "kite", s.lead.threadId);
  s.e.setStatus(wIdle.threadId, "active");
  s.e.setStatus(wErr.threadId, "active");
  s.e.setStatus(wArch.threadId, "active");
  s.setNow(tStart + 45 * MIN);

  const liveMap = new Map([
    [wIdle.threadId, { status: "idle", archivedAt: null }],
    [wErr.threadId, { status: "error", archivedAt: null }],
    [wArch.threadId, { status: "idle", archivedAt: tStart + 10 * MIN }],
  ]);

  const n = await checkSilentThreads({
    engine: s.e,
    now: s.now,
    lastActivity: async () => ({ kind: "event", at: tStart, seq: 1 }),
    confirmActive: async (id) => liveMap.get(id) ?? null,
  });

  assert.equal(n, 0, "none of idle/error/archived bb threads trigger an alert");
  assert.equal(silentNoticesFor(s.db, s.lead.address).length, 0);
  assert.equal(s.e.agentByThread(wIdle.threadId)?.status, "idle");
  assert.equal(s.e.agentByThread(wErr.threadId)?.status, "error");
  assert.equal(s.e.agentByThread(wArch.threadId), null);
  assert.equal(s.e.agentByThreadEver(wArch.threadId)?.status, "archived");
  s.db.close();
});

test("confirmActive compare-and-set does not overwrite a thread that started a new turn or changed status during get", async () => {
  const s = setup();
  const t0 = Date.parse("2026-12-10T09:00:00Z");
  s.setNow(t0);
  const wNewTurn = s.e.register("T-cas-turn", "thread", "kite", s.lead.threadId);
  const wStopped = s.e.register("T-cas-stop", "thread", "kite", s.lead.threadId);
  s.e.setStatus(wNewTurn.threadId, "active");
  s.e.setStatus(wStopped.threadId, "active");

  const t1 = t0 + 45 * MIN;
  s.setNow(t1);
  const flagged = await checkSilentThreads({
    engine: s.e,
    now: s.now,
    lastActivity: async () => ({ kind: "event", at: t0, seq: 1 }),
    confirmActive: async (id) => {
      if (id === wNewTurn.threadId) {
        s.e.setStatus(wNewTurn.threadId, "idle");
        s.e.setStatus(wNewTurn.threadId, "active");
      } else if (id === wStopped.threadId) {
        s.e.setStatus(wStopped.threadId, "stopped");
      }
      return { status: "idle", archivedAt: null };
    },
  });

  assert.equal(flagged, 0);
  assert.equal(s.e.agentByThread(wNewTurn.threadId)?.status, "active", "new turn started during confirmActive stays active");
  assert.equal(s.e.agentByThread(wNewTurn.threadId)?.activeAt, t1);
  assert.equal(s.e.agentByThread(wStopped.threadId)?.status, "stopped", "status change during confirmActive is not overwritten");
  assert.equal(silentNoticesFor(s.db, s.lead.address).length, 0);
  s.db.close();
});

test("skips idle, activeAt<=30m, recent activity, unknown reads, held projects, and retired threads; archiveProject clears cursors", async () => {
  const s = setup();
  const tStart = Date.parse("2026-12-10T09:00:00Z");
  s.setNow(tStart);
  const heldLead = s.e.register("T-lead-held", "lead", "heldproj");
  s.e.setHold("heldproj", true);

  const idleW = s.e.register("T-idle", "thread", "kite", s.lead.threadId);
  s.e.setStatus(idleW.threadId, "idle");

  const recentW = s.e.register("T-recent", "thread", "kite", s.lead.threadId);
  s.e.setStatus(recentW.threadId, "active");

  const boundaryW = s.e.register("T-boundary", "thread", "kite", s.lead.threadId);
  s.e.setStatus(boundaryW.threadId, "active");

  const unknownW = s.e.register("T-unknown-read", "thread", "kite", s.lead.threadId);
  s.e.setStatus(unknownW.threadId, "active");

  const emptyW = s.e.register("T-empty-read", "thread", "kite", s.lead.threadId);
  s.e.setStatus(emptyW.threadId, "active");

  const heldW = s.e.register("T-held", "thread", "heldproj", heldLead.threadId);
  s.e.setStatus(heldW.threadId, "active");

  const retiredW = s.e.register("T-retired", "thread", "kite", s.lead.threadId);
  s.e.setStatus(retiredW.threadId, "active");
  s.e.retire(retiredW.threadId);

  s.setNow(tStart + 45 * MIN);
  const freshTurnW = s.e.register("T-fresh-turn", "thread", "kite", s.lead.threadId);
  s.e.setStatus(freshTurnW.threadId, "active");
  s.advance(10 * MIN);

  s.e.setStatus(s.lead.threadId, "active");
  s.e.setStatus(s.cos.threadId, "active");

  const reads: string[] = [];
  const responses = new Map<string, SilentActivityRead>([
    [recentW.threadId, { kind: "event", at: s.now() - 10 * MIN, seq: 5 }],
    [boundaryW.threadId, { kind: "event", at: s.now() - SILENT_THRESHOLD_MS, seq: 6 }],
    [unknownW.threadId, { kind: "unknown" }],
    [emptyW.threadId, { kind: "empty" }],
  ]);

  const n = await checkSilentThreads({
    engine: s.e,
    now: s.now,
    lastActivity: async (id) => {
      reads.push(id);
      return responses.get(id) ?? { kind: "unknown" };
    },
    confirmActive: async () => ({ status: "active", archivedAt: null }),
  });

  assert.equal(n, 1, "only empty-events thread active > 30m flags; unknown-read does not fall back to activeAt");
  assert.deepEqual(
    reads.sort(),
    [boundaryW.threadId, emptyW.threadId, recentW.threadId, unknownW.threadId].sort(),
    "skips idle, freshTurnW (activeAt<=30m), held, retired, and non-worker roles before calling bb",
  );
  assert.equal(silentNoticesFor(s.db, s.lead.address).length, 1);
  assert.match(silentNoticesFor(s.db, s.lead.address)[0]!.body, new RegExp(`^${emptyW.address} `));
  assert.equal(silentCursors(s.db, emptyW.threadId).length, 2);

  s.e.archiveProject("kite", "person");
  assert.equal(silentCursors(s.db, emptyW.threadId).length, 0, "archiveProject clears silent.* cursors via recordRetirement");
  s.db.close();
});

test("new activity deletes silent.* cursor rows and allows a second stall to flag again", async () => {
  const s = setup();
  const w = s.e.register("T-w", "thread", "kite", s.lead.threadId);
  s.e.setStatus(w.threadId, "active");

  let current: SilentActivityRead = { kind: "event", at: s.now(), seq: 10 };
  const run = () =>
    checkSilentThreads({
      engine: s.e,
      now: s.now,
      lastActivity: async () => current,
      confirmActive: async () => ({ status: "active", archivedAt: null }),
    });

  s.advance(35 * MIN);
  assert.equal(await run(), 1, "first stall flags");
  assert.equal(silentCursors(s.db, w.threadId).length, 2, "silent.* cursors written on flag");

  s.advance(5 * MIN);
  assert.equal(await run(), 0, "still in first stall");
  assert.equal(silentCursors(s.db, w.threadId).length, 2);

  current = { kind: "event", at: s.now() - 2 * MIN, seq: 11 };
  assert.equal(await run(), 0, "new activity clears the flag");
  assert.equal(silentCursors(s.db, w.threadId).length, 0, "clearSilentFlag deletes both cursor rows");

  s.advance(33 * MIN);
  assert.equal(await run(), 1, "second stall flags again");
  assert.equal(silentCursors(s.db, w.threadId).length, 2);
  assert.equal(silentNoticesFor(s.db, s.lead.address).length, 2);

  s.db.close();
});

test("per-call timeout skips a hung bb call so remaining active threads still get checked", async () => {
  const s = setup();
  const wHung = s.e.register("T-hung", "thread", "kite", s.lead.threadId);
  const wStuck = s.e.register("T-stuck", "thread", "kite", s.lead.threadId);
  s.e.setStatus(wHung.threadId, "active");
  s.e.setStatus(wStuck.threadId, "active");
  const startAt = s.now();
  s.advance(45 * MIN);

  const logs: string[] = [];
  const n = await checkSilentThreads({
    engine: s.e,
    now: s.now,
    callTimeoutMs: 40,
    lastActivity: async (id): Promise<SilentActivityRead> => {
      if (id === wHung.threadId) return new Promise(() => {});
      return { kind: "event", at: startAt, seq: 3 };
    },
    confirmActive: async () => ({ status: "active", archivedAt: null }),
    log: (m) => logs.push(m),
  });

  assert.equal(n, 1, "second thread still gets flagged after first thread times out");
  assert.ok(logs.some((l) => l.includes("timed out")));
  assert.match(silentNoticesFor(s.db, s.lead.address)[0]!.body, new RegExp(`^${wStuck.address} `));
  s.db.close();
});

test("checker runs at most once every 5 minutes (one bb read per active thread per check, never per tick)", async () => {
  const s = setup();
  const w = s.e.register("T-cadence", "thread", "kite", s.lead.threadId);
  s.e.setStatus(w.threadId, "active");
  s.advance(40 * MIN);
  const reads: string[] = [];

  const check = createSilentThreadChecker({
    engine: s.e,
    now: s.now,
    lastActivity: async (id) => {
      reads.push(id);
      return { kind: "event", at: s.now() - 5 * MIN, seq: 1 };
    },
  });

  await check();
  assert.equal(reads.length, 1);

  for (let i = 0; i < 8; i++) {
    s.advance(30_000);
    await check();
  }
  assert.equal(reads.length, 1, "no bb reads within the 5-minute cadence window");

  s.advance(SILENT_CHECK_MS);
  await check();
  assert.equal(reads.length, 2, "runs again once 5 minutes have elapsed");

  s.db.close();
});

test("server clock flags a silent active worker once (strictly 1 lead wake), skips bad createdAt, and never blocks pass() on a hung events.list", async () => {
  const root = mkdtempSync(join(scratch, "srv-silent-"));
  mkdirSync(join(root, "projects"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const staleAt = Date.now() - 45 * MIN;
  const pre = new Engine(
    raw as never,
    { now: () => staleAt, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} },
    { batchInbox: true, inboxDebounceMs: 1, resendMs: 600_000, inboxGapMs: 0 },
  );
  const lead = pre.register("T-lead", "lead", "kite");
  const w = pre.register("T-silent", "thread", "kite", lead.threadId);
  const wBad = pre.register("T-bad-ts", "thread", "kite", lead.threadId);
  pre.setStatus(lead.threadId, "idle");
  pre.setStatus(w.threadId, "active");
  pre.setStatus(wBad.threadId, "active");

  const eventCalls: { threadId: string; order?: string; limit?: string }[] = [];
  const sends: { threadId: string; input: { text?: string }[] }[] = [];
  type Service = { start: (signal: AbortSignal) => Promise<void> };
  const services = new Map<string, Service>();

  const sdk = (path: string[]): any =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === "then" ? undefined : sdk([...path, String(k)])),
      apply: (_t, _this, args: any[]) => {
        const p = path.join(".");
        if (p === "threads.get") {
          const id = args[0].threadId;
          return Promise.resolve({ id, status: id === lead.threadId ? "idle" : "active", archivedAt: null, updatedAt: Date.now() });
        }
        if (p === "threads.events.list") {
          if (!args[0].types) {
            eventCalls.push(args[0]);
            if (args[0].threadId === wBad.threadId) return Promise.resolve([{ seq: 3, type: "item/started" }]);
            return Promise.resolve([{ seq: 9, type: "item/started", createdAt: staleAt }]);
          }
          return Promise.resolve([]);
        }
        if (p === "threads.send") {
          sends.push(args[0]);
          return Promise.resolve({ delivery: "sent" });
        }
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
                inboxDebounceMs: 1,
                inboxGapMs: 0,
                stateDir: join(root, "state"),
                projectsDir: join(root, "projects"),
                memoryConfig: "",
                diskPath: root,
                prPollMinutes: 0,
                dreamsEnabled: false,
                cloudConfigPath: join(root, "no-cloud.json"),
              });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => Object.assign(raw, { name: file }), kv: { get: async () => null, set: async () => {}, delete: async () => {} } };
        if (k === "sdk") return sdk([]);
        if (k === "events") return { on: () => {} };
        if (k === "agents") return new Proxy({ registerTool: () => {} } as any, { get: (o, kk) => o[kk] ?? (() => {}) });
        if (k === "background") return { service: (name: string, svc: Service) => services.set(name, svc) };
        if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
        return noop;
      },
    },
  );

  await plugin(bb);
  const stop = new AbortController();
  const clock = services.get("clock")!.start(stop.signal);
  await new Promise((r) => setTimeout(r, 350));
  stop.abort();
  await clock;

  assert.deepEqual(
    eventCalls.map((c) => c.threadId).sort(),
    [wBad.threadId, w.threadId].sort(),
    "queries newest event once per active worker thread",
  );
  const notices = silentNoticesFor(raw, lead.address);
  assert.equal(notices.length, 1, "bad createdAt skips without falling back to activeAt");
  assert.equal(notices[0]!.severity, "ACTION");
  assert.match(notices[0]!.body, new RegExp(`^${w.address} has been active with no output for 45 min`));
  assert.equal(sends.filter((x) => x.threadId === lead.threadId).length, 1, "strictly one wake sent to the lead");

  raw.close();
});

test("hung events.list inside server clock does not block pass() or clock shutdown", async () => {
  const root = mkdtempSync(join(scratch, "srv-nonblock-"));
  mkdirSync(join(root, "projects"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const staleAt = Date.now() - 45 * MIN;
  const pre = new Engine(
    raw as never,
    { now: () => staleAt, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} },
    { batchInbox: true, inboxDebounceMs: 1, resendMs: 600_000, inboxGapMs: 0 },
  );
  const cos = pre.register("T-cos", "cos", null);
  const lead = pre.register("T-lead", "lead", "kite");
  const w = pre.register("T-hung-srv", "thread", "kite", lead.threadId);
  pre.setStatus(cos.threadId, "idle");
  pre.setStatus(lead.threadId, "idle");
  pre.setStatus(w.threadId, "active");
  pre.send(cos, lead.address, "other urgent mail", null, null, { severity: "ACTION" });

  const sends: { threadId: string }[] = [];
  let compactChecked = false;
  type Service = { start: (signal: AbortSignal) => Promise<void> };
  const services = new Map<string, Service>();

  const sdk = (path: string[]): any =>
    new Proxy(function () {}, {
      get: (_t, k) => (k === "then" ? undefined : sdk([...path, String(k)])),
      apply: (_t, _this, args: any[]) => {
        const p = path.join(".");
        if (p === "threads.get") {
          const id = args[0].threadId;
          return Promise.resolve({ id, status: id === w.threadId ? "active" : "idle", archivedAt: null });
        }
        if (p === "threads.context") {
          compactChecked = true;
          return Promise.resolve({ usage: { usedTokens: 1000 } });
        }
        if (p === "threads.events.list") {
          if (!args[0].types) return new Promise(() => {});
          return Promise.resolve([]);
        }
        if (p === "threads.send") {
          sends.push(args[0]);
          return Promise.resolve({ delivery: "sent" });
        }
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
                cosCompactTokens: 300_000,
                inboxDebounceMs: 1,
                inboxGapMs: 0,
                stateDir: join(root, "state"),
                projectsDir: join(root, "projects"),
                memoryConfig: "",
                diskPath: root,
                prPollMinutes: 0,
                dreamsEnabled: false,
                cloudConfigPath: join(root, "no-cloud.json"),
              });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => Object.assign(raw, { name: file }), kv: { get: async () => null, set: async () => {}, delete: async () => {} } };
        if (k === "sdk") return sdk([]);
        if (k === "events") return { on: () => {} };
        if (k === "agents") return new Proxy({ registerTool: () => {} } as any, { get: (o, kk) => o[kk] ?? (() => {}) });
        if (k === "background") return { service: (name: string, svc: Service) => services.set(name, svc) };
        if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
        return noop;
      },
    },
  );

  await plugin(bb);
  const stop = new AbortController();
  const clock = services.get("clock")!.start(stop.signal);
  await new Promise((r) => setTimeout(r, 300));
  const stopStart = Date.now();
  stop.abort();
  await clock;
  const stopMs = Date.now() - stopStart;

  assert.equal(compactChecked, true, "later steps in pass() ran without waiting on hung events.list");
  assert.ok(sends.some((x) => x.threadId === lead.threadId), "lead wake still delivered while events.list hung");
  assert.ok(stopMs < 1000, `clock shut down promptly (${stopMs}ms) without waiting for 10s timeout`);

  raw.close();
});
