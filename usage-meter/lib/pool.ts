import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { abortable } from "./abort.ts";
import { routingOrder } from "./limits.ts";

export const usageWindow = z.object({
  label: z.string(),
  usedPercent: z.number(),
  resetsAt: z.string().nullable(),
});

const poolWindow = usageWindow.extend({
  id: z.string().optional(),
  kind: z.string().optional(),
  model: z.string().nullable().optional(),
});

const provider = z.enum(["claude", "codex"]);
export type PoolProvider = z.infer<typeof provider>;

const accountStatus = z.object({
  id: z.string(),
  provider,
  kind: z.enum(["oauth", "api-key"]),
  label: z.string(),
  email: z.string().nullish(),
  observedAt: z.number().nullish(),
  limitWindows: z.array(z.object({
    slot: z.string().optional(),
    windowMinutes: z.number().nullable(),
    utilization: z.number().nullable(),
    status: z.string().nullable(),
    resetAt: z.number().nullable(),
  })).default([]),
  enabled: z.boolean(),
  priority: z.number().nullable(),
  status: z.string(),
  inFlight: z.number().default(0),
  heldUntil: z.number().nullish().transform((value) => value ?? null),
  lastUsedAt: z.number().nullish().transform((value) => value ?? null),
  extraUsage: z.object({ status: z.string() }).nullish(),
  error: z.string().nullish().transform((value) => value ?? null),
  usageRestriction: z.object({
    reason: z.string(),
    resetAt: z.number().nullish(),
  }).nullish(),
});

const poolStatus = z.object({
  accounts: z.array(accountStatus),
  routing: z.object({ claude: z.boolean(), codex: z.boolean() }),
});

const poolList = z.object({
  resources: z.array(z.object({
    id: z.string(),
    label: z.string(),
    accountKey: z.string().nullable().default(null),
  })),
});

const poolUsage = z.object({
  observedAt: z.number().nullish(),
  accountKey: z.string().nullable().default(null),
  usage: z.object({
    status: z.string(),
    planLabel: z.string().nullable().optional(),
    windows: z.array(poolWindow).optional(),
  }),
});

const poolConfig = z.object({
  selectionMode: z.enum(["priority", "sequential"]).default("sequential"),
  switchThreshold: z.number().min(0).max(1),
});

const account = accountStatus.omit({ email: true, observedAt: true }).extend({
  planLabel: z.string().nullable(),
  current: z.boolean(),
  windows: z.array(poolWindow).nullable(),
  usageReadAt: z.string().nullable(),
  usageStale: z.boolean(),
});

const snapshot = z.object({
  readAt: z.string(),
  accounts: z.array(account),
  routing: poolStatus.shape.routing,
  config: poolConfig,
});

export const poolState = z.discriminatedUnion("status", [
  z.object({ status: z.literal("off") }),
  z.object({ status: z.literal("unavailable"), snapshot: snapshot.nullable() }),
  z.object({ status: z.literal("on"), snapshot }),
]);

export type PoolState = z.infer<typeof poolState>;
export type PoolAccount = z.infer<typeof account>;
export type PoolSnapshot = z.infer<typeof snapshot>;

const POOL_ID = "account-pool";
/** A pool read that hasn't finished by then shows the last reading, or "unavailable": the popover never waits longer. */
export const POOL_READ_MS = 10_000;
export const CLAUDE_PROVIDER_ID = "claude-code";

type PluginReads = Pick<BbPluginApi["sdk"]["plugins"], "callRpc" | "list">;
type Login = { accountKey: string | null; planLabel: string | null };

type CachedAccount = Omit<PoolAccount, "current"> & { accountKey: string | null };
type CachedSnapshot = Omit<PoolSnapshot, "accounts"> & { accounts: CachedAccount[] };
export type CachedPool =
  | { status: "off" }
  | { status: "unavailable"; snapshot: CachedSnapshot | null }
  | { status: "on"; snapshot: CachedSnapshot };

export function poolForLogin(pool: CachedPool | null, login: Login): PoolState {
  if (pool?.status === "off") return pool;
  if (!pool?.snapshot) return { status: "unavailable", snapshot: null };
  const accounts = pool.snapshot.accounts.map(({ accountKey, ...row }) => ({
    ...row,
    current: row.provider === "claude" && accountKey !== null &&
      accountKey === login.accountKey && row.planLabel === login.planLabel,
  }));
  return { status: pool.status, snapshot: { ...pool.snapshot, accounts } };
}

export async function readPool(
  plugins: PluginReads,
  previous: CachedPool | null,
  signal: AbortSignal,
  now: () => Date = () => new Date(),
  timeoutMs = POOL_READ_MS,
): Promise<CachedPool> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
  const call = <T>(method: string, input: Parameters<PluginReads["callRpc"]>[0]["input"], outputSchema: z.ZodType<T>) => {
    deadline.throwIfAborted();
    return abortable(plugins.callRpc({ pluginId: POOL_ID, method, input, outputSchema, signal: deadline }), deadline);
  };
  const previousSnapshot = previous?.status === "off" ? null : previous?.snapshot ?? null;

  try {
    const [list, initial, config] = await Promise.all([
      call("provider-usage.v1.listResources", {}, poolList),
      call("status.get", null, poolStatus),
      call("config.get", null, poolConfig),
    ]);
    const resources = new Map(list.resources.map((resource) => [resource.id, resource]));
    const usage = new Map(await Promise.all(initial.accounts.map(async ({ id, kind }) => {
      const result = kind === "oauth" && resources.has(id)
        ? await call("provider-usage.v1.getResource", { resourceId: id, refresh: false }, poolUsage).catch(() => null)
        : null;
      return [id, result] as const;
    })));
    signal.throwIfAborted();
    const newer = initial.accounts.some(({ id, observedAt }) =>
      (usage.get(id)?.observedAt ?? -1) > (observedAt ?? -1));
    const status = newer ? await call("status.get", null, poolStatus) : initial;
    const lastAccounts = new Map(previousSnapshot?.accounts.map((row) => [row.id, row]));
    const accounts = status.accounts.map(({ email, observedAt: _observedAt, ...row }): CachedAccount => {
      const resource = resources.get(row.id);
      const label = resource?.label ?? email ?? row.label;
      if (row.kind === "api-key") {
        return { ...row, label, planLabel: null, accountKey: null, windows: null, usageReadAt: null, usageStale: false };
      }
      const result = usage.get(row.id);
      if (result?.usage.status !== "ok") {
        const last = lastAccounts.get(row.id);
        return {
          ...row, label,
          planLabel: last?.planLabel ?? result?.usage.planLabel ?? null,
          accountKey: last?.accountKey ?? null,
          windows: last?.windows ?? null,
          usageReadAt: last?.usageReadAt ?? null,
          usageStale: true,
        };
      }
      const observed = result.observedAt == null ? null : new Date(result.observedAt);
      return {
        ...row, label,
        planLabel: result.usage.planLabel ?? null,
        accountKey: result.accountKey ?? resource?.accountKey ?? null,
        windows: result.usage.windows ?? [],
        usageReadAt: observed && Number.isFinite(observed.getTime()) ? observed.toISOString() : null,
        usageStale: false,
      };
    });
    return {
      status: "on",
      snapshot: { readAt: now().toISOString(), accounts: routingOrder(accounts), routing: status.routing, config },
    };
  } catch {
    signal.throwIfAborted();
    const catalog = await abortable(plugins.list({ signal: deadline }), deadline).catch(() => null);
    signal.throwIfAborted();
    if (catalog && !catalog.plugins.some((plugin) => plugin.id === POOL_ID && plugin.enabled)) {
      return { status: "off" };
    }
    return { status: "unavailable", snapshot: previousSnapshot };
  }
}
