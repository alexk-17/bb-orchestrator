import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { routingOrder } from "./limits.ts";

export const usageWindow = z.object({
  label: z.string(),
  usedPercent: z.number(),
  resetsAt: z.string().nullable(),
});

const poolWindow = usageWindow.extend({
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
  limitWindows: z.array(z.object({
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

const account = accountStatus.omit({ email: true }).extend({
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
export const CLAUDE_PROVIDER_ID = "claude-code";

type PluginReads = Pick<BbPluginApi["sdk"]["plugins"], "callRpc" | "list">;
type Login = { accountKey: string | null; planLabel: string | null };

export async function readPool(
  plugins: PluginReads,
  login: Login,
  previous: PoolState | null,
  loginChanged: boolean,
  now: () => Date = () => new Date(),
): Promise<PoolState> {
  const call = <T>(method: string, input: Parameters<PluginReads["callRpc"]>[0]["input"], outputSchema: z.ZodType<T>) =>
    plugins.callRpc({ pluginId: POOL_ID, method, input, outputSchema });

  try {
    const [list, status, config] = await Promise.all([
      call("provider-usage.v1.listResources", {}, poolList),
      call("status.get", null, poolStatus),
      call("config.get", null, poolConfig),
    ]);
    const resources = new Map(list.resources.map((resource) => [resource.id, resource]));
    const previousSnapshot = previous?.status === "off" ? null : previous?.snapshot;
    const lastAccounts = new Map(previousSnapshot?.accounts.map((row) => [row.id, row]));
    const readAt = now().toISOString();
    const accounts = await Promise.all(status.accounts.map(async ({ email, ...row }): Promise<PoolAccount> => {
      const resource = resources.get(row.id);
      const label = resource?.label ?? email ?? row.label;
      if (row.kind === "api-key") {
        return { ...row, label, planLabel: null, current: false, windows: null, usageReadAt: null, usageStale: false };
      }
      const result = resource
        ? await call("provider-usage.v1.getResource", { resourceId: row.id, refresh: false }, poolUsage).catch(() => null)
        : null;
      if (result?.usage.status !== "ok") {
        const last = lastAccounts.get(row.id);
        return {
          ...row, label,
          planLabel: last?.planLabel ?? result?.usage.planLabel ?? null,
          current: !loginChanged && last?.current === true,
          windows: last?.windows ?? null,
          usageReadAt: last?.usageReadAt ?? null,
          usageStale: true,
        };
      }
      const planLabel = result.usage.planLabel ?? null;
      // Claude logins on different plans can share an account key.
      const current = row.provider === "claude" && login.accountKey !== null &&
        (result.accountKey ?? resource?.accountKey) === login.accountKey && planLabel === login.planLabel;
      return { ...row, label, planLabel, current, windows: result.usage.windows ?? [], usageReadAt: readAt, usageStale: false };
    }));
    return {
      status: "on",
      snapshot: { readAt, accounts: routingOrder(accounts), routing: status.routing, config },
    };
  } catch {
    const catalog = await plugins.list().catch(() => null);
    if (catalog && !catalog.plugins.some((plugin) => plugin.id === POOL_ID && plugin.enabled)) {
      return { status: "off" };
    }
    const snapshot = previous && previous.status !== "off" ? previous.snapshot : null;
    const kept = snapshot && loginChanged
      ? { ...snapshot, accounts: snapshot.accounts.map((row) => ({ ...row, current: false })) }
      : snapshot;
    return { status: "unavailable", snapshot: kept };
  }
}
