import { after, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import plugin from "../server.ts";
import { Engine } from "../core/engine.ts";
import { compareDefaultProjects, sortProjects, type ProjectOrderItem } from "../core/project-order.ts";
import { WRITES, type ProjectOrderPref } from "../contract.ts";
import { touches } from "../change-notice.ts";

const roots: string[] = [];
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function makeEngine(path = ":memory:", startAt = 1_700_000_000_000) {
  let now = startAt;
  const raw = new DatabaseSync(path);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF");
  const engine = new Engine(
    raw as never,
    {
      now: () => now,
      deliver: async () => ({ delivery: "sent" }),
      mirror: () => {},
      changed: () => {},
      log: () => {},
      files: () => ({ dir: "/tmp/unused", kept: "/tmp/unused" }),
    } as never,
    { escalateMs: 300_000, timeoutPlanRule: "", resendMs: 600_000, owner: "", pokemon: false, batchInbox: false, inboxDebounceMs: 0, inboxGapMs: 0, inboxSteerAfterMs: 0 },
  );
  return { raw, engine, advance: (ms: number) => (now += ms), now: () => now };
}

test("sortProjects covers empty fallback, every preset, and custom with missing/unknown/duplicate slugs", () => {
  const items: ProjectOrderItem[] = [
    { slug: "zinnia", priority: "urgent", needsCount: 0, lastActivityAt: 100 },
    { slug: "alder", priority: "low", needsCount: 2, lastActivityAt: 500 },
    { slug: "birch", priority: "high", needsCount: 1, lastActivityAt: 300 },
    { slug: "cedar", priority: "normal", needsCount: 1, lastActivityAt: 900 },
    { slug: "aspen", priority: "normal", needsCount: 0, lastActivityAt: 900 },
  ];

  const defaultSlugs = [...items].sort(compareDefaultProjects).map((p) => p.slug);
  assert.deepEqual(defaultSlugs, ["zinnia", "birch", "aspen", "cedar", "alder"]);

  assert.deepEqual(sortProjects(items, null).map((p) => p.slug), defaultSlugs);
  assert.deepEqual(sortProjects(items, { mode: "priority" }).map((p) => p.slug), defaultSlugs);
  assert.deepEqual(sortProjects(items, { mode: "alpha" }).map((p) => p.slug), ["alder", "aspen", "birch", "cedar", "zinnia"]);
  assert.deepEqual(sortProjects(items, { mode: "needs_you" }).map((p) => p.slug), ["alder", "birch", "cedar", "zinnia", "aspen"]);
  assert.deepEqual(sortProjects(items, { mode: "recent" }).map((p) => p.slug), ["aspen", "cedar", "alder", "birch", "zinnia"]);

  assert.deepEqual(
    sortProjects(items, { mode: "custom", slugs: ["ghost", "cedar", "alder", "cedar", "removed"] }).map((p) => p.slug),
    ["cedar", "alder", "zinnia", "birch", "aspen"],
  );
  assert.deepEqual(sortProjects(items, { mode: "custom", slugs: [] }).map((p) => p.slug), defaultSlugs);
});

test("Engine project order persists across reopens and handles presets, custom, new, removed, and 60-char slugs", () => {
  const dir = mkdtempSync(join(tmpdir(), "orch-order-"));
  roots.push(dir);
  const dbPath = join(dir, "data.db");

  const longSlug = "synthetic-project-with-a-sixty-character-slug-name-for-tests";
  assert.equal(longSlug.length, 60);

  const h = makeEngine(dbPath);
  const { engine, raw, advance } = h;
  const cos = engine.register("t-cos", "cos", null);
  for (const [slug, priority] of [
    ["delta", "urgent"],
    ["bravo", "high"],
    ["charlie", "normal"],
    ["alpha", "low"],
    [longSlug, "normal"],
  ] as const) {
    engine.ensureProject(slug, null);
    if (priority !== "normal") engine.setPriority(slug, priority);
    advance(1_000);
  }

  assert.deepEqual(engine.projectOrderPref(), { mode: "priority", slugs: [], saved: false });
  assert.deepEqual(
    engine.orderedProjects().map((p) => p.slug),
    engine.projects().map((p) => p.slug),
  );
  assert.deepEqual(
    engine.orderedProjects().map((p) => p.slug),
    ["delta", "bravo", "charlie", longSlug, "alpha"],
  );

  // Seed Needs you signals: alpha gets 1 asked card + 1 open action (2), charlie gets 1 review deliverable (1), delta gets a deferred card (0)
  const leadAlpha = engine.register("t-lead-alpha", "lead", "alpha");
  const leadDelta = engine.register("t-lead-delta", "lead", "delta");
  const leadCharlie = engine.register("t-lead-charlie", "lead", "charlie");
  advance(5_000);

  const askAlpha = engine.ask(leadAlpha, { title: "Pick option", question: "Pick?", options: [{ label: "Yes" }, { label: "No" }] });
  engine.triageAskPerson(cos, askAlpha.id, { question: "Pick?", options: [{ label: "Yes" }, { label: "No" }], allowText: false });
  raw
    .prepare(`INSERT INTO owner_actions (id, project, key, title, state, actor, note, rev, updated, manual, requested_at, requester) VALUES (?, ?, ?, ?, 'requested', ?, '', 0, ?, ?, ?, ?)`)
    .run("oa-alpha-1", "alpha", "k1", "Run check", leadAlpha.address, h.now(), "Check it", h.now(), leadAlpha.address);

  const askDelta = engine.ask(leadDelta, { title: "Deferred ask", question: "Later?", options: [{ label: "Ok" }, { label: "Wait" }] });
  const cardDelta = engine.triageAskPerson(cos, askDelta.id, { question: "Later?", options: [{ label: "Ok" }, { label: "Wait" }], allowText: false });
  engine.personDefer(cardDelta.id, cardDelta.rev, "manual", null, "desktop");

  engine.deliver(leadCharlie, { title: "Review proof", summary: "Ready", proof: [{ kind: "link", caption: "Doc", url: "https://example.com" }] }, { roots: [] });
  // Make bravo the most recently active via a board notice
  advance(50_000);
  engine.boardAdd("notice", "lead:bravo", "bravo", "Latest activity", "Just happened", null);

  engine.setProjectOrder("needs_you");
  assert.deepEqual(engine.projectOrderPref(), { mode: "needs_you", slugs: [], saved: true });
  assert.deepEqual(
    engine.orderedProjects().map((p) => p.slug),
    ["alpha", "charlie", "delta", "bravo", longSlug],
  );

  engine.setProjectOrder("recent");
  assert.equal(engine.orderedProjects()[0]!.slug, "bravo");

  engine.setProjectOrder("alpha");
  assert.deepEqual(
    engine.orderedProjects().map((p) => p.slug),
    ["alpha", "bravo", "charlie", "delta", longSlug],
  );

  engine.setProjectOrder("priority");
  assert.deepEqual(
    engine.orderedProjects().map((p) => p.slug),
    ["delta", "bravo", "charlie", longSlug, "alpha"],
  );

  const savedCustom = engine.setProjectOrder("custom", ["unknown-slug", longSlug, "alpha", longSlug, "charlie"]);
  assert.deepEqual(savedCustom, { mode: "custom", slugs: [longSlug, "alpha", "charlie"], saved: true });
  assert.deepEqual(
    engine.orderedProjects().map((p) => p.slug),
    [longSlug, "alpha", "charlie", "delta", "bravo"],
  );

  // Add a new project after custom order was saved: goes to end in default order
  engine.ensureProject("echo", null);
  engine.setPriority("echo", "urgent");
  assert.deepEqual(
    engine.orderedProjects().map((p) => p.slug),
    [longSlug, "alpha", "charlie", "delta", "echo", "bravo"],
  );

  // Remove a project in the custom list: dropped on read
  raw.prepare(`DELETE FROM projects WHERE slug = ?`).run("charlie");
  assert.deepEqual(engine.projectOrderPref(), { mode: "custom", slugs: [longSlug, "alpha"], saved: true });
  assert.deepEqual(
    engine.orderedProjects().map((p) => p.slug),
    [longSlug, "alpha", "delta", "echo", "bravo"],
  );

  assert.throws(() => engine.setProjectOrder("bogus" as never), /order mode/);
  raw.close();

  // Reopen the DB: saved custom order persists
  const reopened = makeEngine(dbPath);
  assert.deepEqual(reopened.engine.projectOrderPref(), { mode: "custom", slugs: [longSlug, "alpha"], saved: true });
  assert.deepEqual(
    reopened.engine.orderedProjects().map((p) => p.slug),
    [longSlug, "alpha", "delta", "echo", "bravo"],
  );
  reopened.raw.close();
});

test("server projectOrderPref RPC and WRITES.projectOrder round-trip and emit change notices", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orch-order-srv-"));
  roots.push(dir);
  const projectsDir = join(dir, "projects");
  mkdirSync(projectsDir, { recursive: true });
  writeFileSync(join(projectsDir, "README.md"), "# synthetic\n");

  const dbPath = join(dir, "data.db");
  const raw = Object.assign(new DatabaseSync(dbPath), { name: dbPath });
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF");
  let handlers: Record<string, (input: unknown) => unknown> = {};
  const routes = new Map<string, (c: any) => Promise<any>>();
  const services = new Map<string, { start: (s: AbortSignal) => Promise<void> }>();
  const notices: unknown[] = [];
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
              Object.assign(v, { stateDir: join(dir, "state"), projectsDir, memoryConfig: "", diskPath: dir, ownerName: "", batchInbox: false });
              return { get: async () => v, onChange: () => {}, values: v };
            },
          };
        if (k === "storage") return { database: () => raw, kv: noop };
        if (k === "rpc") return { register: (_c: unknown, h: Record<string, (input: unknown) => unknown>) => void (handlers = { ...handlers, ...h }), experimental_invalidate: () => {}, experimental_invalidateAll: () => {}, experimental_whileWatched: () => {} };
        if (k === "http") return { route: (m: string, p: string, f: (c: any) => Promise<any>) => routes.set(`${m} ${p}`, f), experimental_websocket: () => {} };
        if (k === "realtime") return { publish: (ch: string, p: unknown) => ch === "changed" && notices.push(p), subscribe: noop };
        if (k === "background") return { service: (n: string, s: { start: (s: AbortSignal) => Promise<void> }) => services.set(n, s) };
        if (k === "server") return { experimental_appUrl: "http://127.0.0.1:4100", loopbackBaseUrl: "http://127.0.0.1:4100" };
        if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
        return noop;
      },
    },
  );

  await plugin(bb);
  const stop = new AbortController();
  void services.get("memory")!.start(stop.signal);
  await new Promise((r) => setTimeout(r, 150));
  const now = Date.now();
  raw.prepare(`INSERT INTO projects (slug, priority, created_at) VALUES (?, 'normal', ?)`).run("p-one", now);
  raw.prepare(`INSERT INTO projects (slug, priority, created_at) VALUES (?, 'high', ?)`).run("p-two", now + 1);

  const initial = (await handlers.projectOrderPref!(null)) as ProjectOrderPref;
  assert.deepEqual(initial, { mode: "priority", slugs: [], saved: false });

  const post = async (body: unknown) => {
    let status = 200;
    let payload: any = null;
    await routes.get(`POST ${WRITES.projectOrder}`)!({
      req: {
        url: `http://127.0.0.1:4100/api/v1/plugins/orchestrator/http${WRITES.projectOrder}`,
        header: (name: string) => (name.toLowerCase() === "origin" ? "http://127.0.0.1:4100" : name.toLowerCase() === "sec-fetch-site" ? "same-origin" : undefined),
        json: async () => body,
      },
      json: (data: any, code = 200) => {
        status = code;
        payload = data;
        return data;
      },
    });
    return { status, payload };
  };

  notices.length = 0;
  const res = await post({ mode: "custom", slugs: ["p-one", "missing", "p-two"] });
  assert.equal(res.status, 200);
  assert.equal(res.payload.ok, true);
  assert.deepEqual(res.payload.result, { mode: "custom", slugs: ["p-one", "p-two"], saved: true });

  const afterSave = (await handlers.projectOrderPref!(null)) as ProjectOrderPref;
  assert.deepEqual(afterSave, { mode: "custom", slugs: ["p-one", "p-two"], saved: true });

  const orderedProjects = (await handlers.projects!(null)) as { slug: string }[];
  assert.deepEqual(orderedProjects.map((p) => p.slug), ["p-one", "p-two"]);
  const orderedList = (await handlers.projectOrder!(null)) as { slug: string }[];
  assert.deepEqual(orderedList.map((p) => p.slug), ["p-one", "p-two"]);
  const previews = (await handlers.projectOrderPreviews!(null)) as { needsYou: string[]; recent: string[] };
  assert.deepEqual(previews.recent, ["p-two", "p-one"]);

  await new Promise((r) => setTimeout(r, 400));
  assert.ok(notices.some((n) => touches(n, "projectOrderPref") && touches(n, "projectOrder") && touches(n, "projects")), JSON.stringify(notices));

  const bad = await post({ mode: "invalid" });
  assert.equal(bad.status, 400);
  stop.abort();
  raw.close();
});
