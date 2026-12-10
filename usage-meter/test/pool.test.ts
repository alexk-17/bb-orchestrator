import assert from "node:assert/strict";
import { test } from "node:test";
import { poolForLogin, readPool, type PoolAccount, type CachedPool } from "../lib/pool.ts";
import { accountState, providerState, routingAccount, rowWindows } from "../lib/pool-view.ts";
import { barOf } from "../lib/limits.ts";

const now = new Date(2026, 11, 3, 12);
const at = (hour: number) => new Date(2026, 11, 3, hour);
const windowOf = (label: string, usedPercent: number, model: string | null = null, resetsAt: string | null = null) =>
  ({ label, usedPercent, model, resetsAt });

const session = (percent: number) => windowOf("Five-hour limit", percent);
const week = (percent: number) => windowOf("Weekly limit", percent);
const fable = (percent: number) => windowOf("Weekly · fable", percent, "fable");
const quota = (windowMinutes: number, utilization: number, resetAt: number | null = null, status: string | null = null) =>
  ({ windowMinutes, utilization, resetAt, status });
const priority = { selectionMode: "priority", switchThreshold: 0.8 } as const;

function row(id: string, fields: Partial<PoolAccount> = {}): PoolAccount {
  return {
    id,
    label: `${id}@example.com`,
    provider: "claude",
    kind: "oauth",
    limitWindows: [],
    usageReadAt: now.toISOString(),
    usageStale: false,
    planLabel: "Max",
    current: false,
    enabled: true,
    status: "ready",
    priority: 20,
    inFlight: 0,
    heldUntil: null,
    lastUsedAt: null,
    error: null,
    windows: [],
    ...fields,
  };
}

test("priority routing skips disabled, held, restricted and threshold-equal accounts, ignores model limits and gets one new-work destination", () => {
  const earlier = row("earlier", { priority: 5, limitWindows: [quota(300, 0.8), quota(10_080, 0.12)] });
  const destination = row("destination", { priority: 10, limitWindows: [quota(10_080, 0.799)], windows: [week(80), fable(100)] });
  const rows = [
    row("later", { priority: 30, inFlight: 3 }),
    earlier,
    row("disabled", { priority: 1, enabled: false }),
    row("held", { priority: 2, status: "held", heldUntil: at(14).getTime() }),
    row("restricted", { priority: 3, usageRestriction: { reason: "Workspace limit reached" } }),
    row("weekly-limit", { priority: 4, limitWindows: [quota(300, 0.15), quota(10_080, 0.81)] }),
    destination,
  ];
  assert.equal(routingAccount(rows, true, priority, now), destination);
  assert.equal(routingAccount(rows, false, priority, now), undefined);
  assert.equal(routingAccount([rows[5]!, earlier], true, priority, now), rows[5]);
});

test("sequential uses most recent ready account and exhausted accounts route only as an extra-usage fallback", () => {
  const older = row("older", { priority: 1, lastUsedAt: 10 });
  const latest = row("latest", { lastUsedAt: 20 });
  const credits = row("credits", {
    provider: "codex", priority: 0, status: "ready", extraUsage: { status: "allowed" },
    limitWindows: [quota(43_200, 0.92, at(17).getTime(), "rejected")],
  });
  assert.equal(routingAccount([older, latest], true, { ...priority, selectionMode: "sequential" }, now), latest);
  assert.equal(routingAccount([credits, older], true, priority, now), older);
  assert.equal(routingAccount([row("exhausted", { status: "exhausted" }), credits], true, priority, now), credits);
  assert.equal(routingAccount([{ ...credits, enabled: false }], true, priority, now), undefined);
  assert.equal(providerState([credits], "codex", true, now).text, "credits only");
  assert.equal(accountState(credits, now).text, "exhausted · back 17:00");
  assert.equal(providerState([credits, { ...older, provider: "codex" }], "codex", true, now).text, "1 of 2 available");
  assert.equal(providerState([credits], "codex", true, at(18)).text, "1 of 1 available");
});

test("routing and this login show every window, other ready rows show the tightest, and exhausted rows omit bars", () => {
  const account = row("account", { windows: [session(25), week(62), fable(100)] });
  const loginWindows = [session(24), week(61)];
  assert.deepEqual(rowWindows(account, true, now), account.windows);
  assert.deepEqual(rowWindows({ ...account, current: true, status: "exhausted" }, false, now, loginWindows), loginWindows);
  assert.deepEqual(rowWindows(account, false, now), [account.windows?.[2]]);
  assert.deepEqual(rowWindows({ ...account, status: "exhausted" }, false, now), []);
  assert.deepEqual(rowWindows({ ...account, enabled: false }, false, now), []);
  assert.equal(barOf(windowOf("30 day limit", 0), now).label, "30 days");
});

test("back times use the last binding account window and the first returning account in the group", () => {
  const exhausted = row("exhausted", { status: "exhausted", limitWindows: [
    quota(300, 1, at(15).getTime()),
    quota(10_080, 1, at(18).getTime()),
  ], windows: [
    windowOf("Five-hour limit", 100, null, at(15).toISOString()),
    windowOf("Weekly limit", 100, null, at(18).toISOString()),
    windowOf("Weekly · fable", 100, "fable", at(21).toISOString()),
  ] });
  const held = row("held", { status: "held", heldUntil: at(14).getTime() });
  const restricted = row("restricted", {
    status: "exhausted",
    usageRestriction: { reason: "Workspace limit reached", resetAt: at(16).getTime() },
  });
  assert.equal(accountState(exhausted, now).text, "exhausted · back 18:00");
  assert.equal(accountState(held, now).text, "held · back 14:00");
  assert.deepEqual(accountState(restricted, now), {
    text: "restricted · back 16:00", tone: "danger", detail: "Workspace limit reached",
  });
  assert.equal(accountState(row("expired", { status: "error", error: "Authentication token expired" }), now).text, "signed out");
  assert.equal(accountState(row("error", { status: "error", error: "Timeout" }), now).detail, "Could not read this account");
  assert.equal(accountState({ ...exhausted, enabled: false }, now).text, "disabled");
  assert.equal(providerState([exhausted, held, restricted], "claude", true, now).text, "none available · back 14:00");
});

const login = { accountKey: "example-key", planLabel: "Max" };
const observedAt = now.getTime();
const read = (plugins: Parameters<typeof readPool>[0], previous: CachedPool | null = null, clock = () => now) =>
  readPool(plugins, previous, new AbortController().signal, clock);

function mockPool(options: {
  empty?: boolean; failing?: boolean; enabled?: boolean; installed?: boolean;
  failedResource?: "throw" | "error"; oldConfig?: boolean; emptyUsage?: boolean; resourceObservedAt?: number;
} = {}) {
  type Plugins = Parameters<typeof readPool>[0];
  const resources = options.empty ? [] : [
    { id: "codex", providerId: "codex", label: "codex@example.com", accountKey: login.accountKey },
    { id: "claude", providerId: "claude-code", label: "claude@example.com", accountKey: login.accountKey },
    { id: "other-plan", providerId: "claude-code", label: "other@example.com", accountKey: login.accountKey },
    { id: "removed", providerId: "claude-code", label: "removed@example.com", accountKey: null },
  ];
  let statusReads = 0;
  const plugins = {
    callRpc: (async ({ pluginId, method, input, outputSchema }) => {
      assert.equal(pluginId, "account-pool");
      let result: unknown;
      switch (method) {
        case "provider-usage.v1.listResources":
          if (options.failing) throw new Error("RPC unavailable");
          result = { resources };
          break;
        case "status.get": {
          const refreshed = ++statusReads > 1;
          const staleQuota = !refreshed && (options.resourceObservedAt ?? 0) > observedAt;
          result = { routing: { claude: true, codex: false }, accounts: options.empty ? [] : [
            { ...row("other-plan"), observedAt },
            {
              ...row("claude", { label: "Subscription", priority: 10, inFlight: 2 }),
              observedAt: refreshed ? observedAt + 1 : observedAt,
              status: staleQuota ? "exhausted" : "ready",
              extraUsage: { status: "allowed" },
              limitWindows: [{ ...quota(10_080, staleQuota ? 1 : 0.799, null, staleQuota ? "rejected" : null), slot: "secondary" }],
            },
            { ...row("codex", { provider: "codex", status: "exhausted", priority: 5, inFlight: 4 }), observedAt },
            row("api", { kind: "api-key", label: "Build key", priority: 40 }),
          ] };
          break;
        }
        case "config.get":
          result = options.oldConfig ? { switchThreshold: priority.switchThreshold } : priority;
          break;
        case "provider-usage.v1.getResource": {
          const id = (input as { resourceId: string }).resourceId;
          assert.deepEqual(input, { resourceId: id, refresh: false });
          if (id === "claude" && options.failedResource === "throw") throw new Error("Read timed out");
          const windowsById: Record<string, unknown> = {
            claude: options.emptyUsage ? [] : [session(25), week(40)],
            codex: [week(100)],
            "other-plan": [week(57)],
          };
          assert.ok(id in windowsById);
          if (id === "claude" && options.resourceObservedAt !== undefined) {
            result = { observedAt: options.resourceObservedAt, usage: { status: "ok", planLabel: "Max",
              windows: [{ ...week(80), id: "secondary", kind: "weekly" }],
            } };
            break;
          }
          result = { observedAt, usage: {
            status: id === "claude" && options.failedResource === "error" ? "error" : "ok",
            planLabel: id === "other-plan" ? "Ultra" : "Max",
            windows: windowsById[id],
          } };
          break;
        }
        default:
          assert.fail(`Unexpected pool RPC ${method}`);
      }
      return outputSchema.parse(result);
    }) as Plugins["callRpc"],
    list: (async () => ({
      plugins: options.installed === false ? [] : [{ id: "account-pool", enabled: options.enabled ?? true }],
    })) as Plugins["list"],
  };
  return { ...plugins, statusReads: () => statusReads };
}

test("resources join status by id across Claude and Codex, and this login requires Claude and the same plan", async () => {
  const pool = poolForLogin(await read(mockPool()), login);
  assert.equal(pool.status, "on");
  assert.deepEqual(pool.snapshot.config, priority);
  assert.ok(pool.snapshot.accounts.every((account) => !("accountKey" in account)));
  assert.deepEqual(pool.snapshot.routing, { claude: true, codex: false });
  assert.deepEqual(pool.snapshot.accounts.map(({ provider, label, current, status, inFlight, windows }) => ({
    provider, label, current, status, inFlight, windows,
  })), [
    { provider: "codex", label: "codex@example.com", current: false, status: "exhausted", inFlight: 4, windows: [week(100)] },
    { provider: "claude", label: "claude@example.com", current: true, status: "ready", inFlight: 2, windows: [session(25), week(40)] },
    { provider: "claude", label: "other@example.com", current: false, status: "ready", inFlight: 0, windows: [week(57)] },
    { provider: "claude", label: "Build key", current: false, status: "ready", inFlight: 0, windows: null },
  ]);
});

test("pool off clears the cache, a failed read keeps it, and a successful empty read replaces it", async () => {
  const previous = await read(mockPool());
  assert.equal(previous.status, "on");
  assert.deepEqual(await read(mockPool({ failing: true, installed: false }), previous), { status: "off" });
  assert.deepEqual(await read(mockPool({ failing: true, enabled: false }), previous), { status: "off" });
  assert.deepEqual(await read(mockPool({ failing: true })), { status: "unavailable", snapshot: null });
  const kept = await read(mockPool({ failing: true }), previous, () => at(14));
  assert.deepEqual(kept, { status: "unavailable", snapshot: previous.snapshot });
  const changedLogin = poolForLogin(kept, { ...login, planLabel: "Pro" });
  assert.equal(changedLogin.status, "unavailable");
  assert.ok(changedLogin.snapshot?.accounts.every((account) => !account.current));
  const empty = await read(mockPool({ empty: true }), previous, () => at(14));
  assert.equal(empty.status, "on");
  assert.equal(empty.snapshot.readAt, at(14).toISOString());
  assert.deepEqual(empty.snapshot.accounts, []);
});

test("a failed resource keeps only its last good usage and cannot gain routing", async () => {
  const first = await read(mockPool());
  assert.equal(first.status, "on");
  for (const failure of ["throw", "error"] as const) {
    const next = poolForLogin(await read(mockPool({ failedResource: failure }), first, () => at(14)), login);
    assert.equal(next.status, "on");
    assert.equal(next.snapshot.readAt, at(14).toISOString());
    const claude = next.snapshot.accounts.find((account) => account.id === "claude");
    assert.equal(claude?.usageReadAt, now.toISOString());
    assert.deepEqual(claude.windows, [session(25), week(40)]);
    assert.equal(claude.usageStale, true);
    assert.equal(routingAccount(next.snapshot.accounts, true, priority, now)?.id, "other-plan");
  }

  const unavailable = poolForLogin(await read(mockPool({ failedResource: "throw" })), login);
  assert.equal(unavailable.status, "on");
  const missing = unavailable.snapshot.accounts.find((account) => account.id === "claude");
  assert.equal(missing?.windows, null);
  assert.equal(missing.usageReadAt, null);
  assert.equal(routingAccount(unavailable.snapshot.accounts, true, priority, now)?.id, "other-plan");

  const empty = poolForLogin(await read(mockPool({ emptyUsage: true }), first, () => at(14)), login);
  assert.equal(empty.status, "on");
  const measured = empty.snapshot.accounts.find((account) => account.id === "claude");
  assert.deepEqual(measured?.windows, []);
  assert.equal(measured.usageReadAt, now.toISOString());
  assert.equal(empty.snapshot.readAt, at(14).toISOString());
  assert.equal(routingAccount(empty.snapshot.accounts, true, priority, now)?.id, "claude");
});

test("older pool config uses the sequential default", async () => {
  const pool = await read(mockPool({ oldConfig: true }));
  assert.equal(pool.status, "on");
  assert.deepEqual(pool.snapshot.config, { ...priority, selectionMode: "sequential" });
});

test("a newer resource triggers one status reread and the ready 79.9% account wins despite displaying 80%", async () => {
  const plugins = mockPool({ resourceObservedAt: observedAt + 1 });
  const pool = poolForLogin(await read(plugins, null, () => at(14)), login);
  assert.equal(pool.status, "on");
  assert.equal(plugins.statusReads(), 2);
  const claude = pool.snapshot.accounts.filter((row) => row.provider === "claude");
  const selected = routingAccount(claude, true, priority, now);
  assert.equal(selected?.id, "claude");
  assert.equal(selected.status, "ready");
  assert.equal(selected.limitWindows[0]?.utilization, 0.799);
  assert.equal(selected.windows?.[0]?.usedPercent, 80);
  assert.equal(selected.usageReadAt, new Date(observedAt + 1).toISOString());
  assert.equal(providerState(claude, "claude", true, now).text, "3 of 3 available");
  const older = mockPool({ resourceObservedAt: observedAt - 1 });
  await read(older);
  assert.equal(older.statusReads(), 1);
});

test("a pool that never answers shows the last reading, or unavailable, once the read's time is up", async () => {
  const previous = await read(mockPool());
  assert.equal(previous.status, "on");
  const silent = { callRpc: () => new Promise(() => {}), list: () => new Promise(() => {}) } as unknown as Parameters<typeof readPool>[0];
  const capped = async (p: Promise<CachedPool>) => {
    let t: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([p, new Promise<never>((_, reject) => { t = setTimeout(() => reject(new Error("the read stalled")), 1_000); })]);
    } finally {
      clearTimeout(t);
    }
  };
  const started = Date.now();
  assert.deepEqual(await capped(readPool(silent, previous, new AbortController().signal, () => at(14), 50)), { status: "unavailable", snapshot: previous.snapshot });
  assert.deepEqual(await capped(readPool(silent, null, new AbortController().signal, () => at(14), 50)), { status: "unavailable", snapshot: null });
  assert.ok(Date.now() - started < 500);
});
