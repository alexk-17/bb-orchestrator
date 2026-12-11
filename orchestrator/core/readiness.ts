import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { AgentProfile, JobMapping } from "./profiles.ts";
import type { Target } from "./provider.ts";

const POOL_PLUGIN_ID = "account-pool";
const DEFAULT_READINESS_TIMEOUT_MS = 5_000;
const UNAVAILABLE_LOAD_CODES = new Set(["auth_required", "missing_executable", "provider_unavailable"]);
const UNREADY_HOST_STATES = new Set(["not_installed", "unauthenticated", "expired", "unsupported_version"]);
const GENERAL_SCOPES = new Set(["provider", "account", "global", "all", "general"]);
const GENERAL_KINDS = new Set([
  "session",
  "weekly",
  "five_hour",
  "five-hour",
  "5h",
  "7d",
  "daily",
  "monthly",
  "primary",
  "secondary",
  "general",
  "provider",
  "account",
]);
const GENERAL_LABELS = new Set([
  "current session",
  "weekly limit",
  "five-hour limit",
  "5-hour limit",
  "5h limit",
  "7-day limit",
  "daily limit",
  "monthly limit",
  "30 day limit",
  "30-day limit",
]);
const NON_QUOTA_RE = /(?:^|[\s._-])(extra|overage|credits?|cost|spend|budget)(?:$|[\s._-])/i;

const poolStatusSchema = z.object({
  accepting: z.boolean().optional(),
  routing: z.record(z.string(), z.boolean()).optional(),
  accounts: z.array(z.object({
    id: z.string().optional(),
    provider: z.string(),
    providerId: z.string().optional(),
    enabled: z.boolean(),
    status: z.string(),
    heldUntil: z.number().nullish(),
    extraUsage: z.object({ status: z.string() }).nullish(),
    usageRestriction: z.object({
      reason: z.string(),
      resetAt: z.number().nullish(),
    }).nullish(),
    limitWindows: z.array(z.object({
      utilization: z.number().nullish(),
      resetAt: z.number().nullish(),
      status: z.string().nullish(),
    })).default([]),
  })).default([]),
});

const poolResourcesSchema = z.object({
  resources: z.array(z.object({
    id: z.string(),
    providerId: z.string().optional(),
  })).default([]),
});

type PoolStatus = z.infer<typeof poolStatusSchema>;
type PoolAccount = PoolStatus["accounts"][number];

type UsageWindowLike = {
  id?: string;
  kind?: string;
  scope?: string | null;
  model?: string | null;
  label?: string;
  usedPercent: number;
  resetsAt: string | null;
  cost?: unknown;
};

export type ReadinessSdk = {
  providers: {
    catalog?: BbPluginApi["sdk"]["providers"]["catalog"];
    models: BbPluginApi["sdk"]["providers"]["models"];
  };
  plugins?: Partial<Pick<BbPluginApi["sdk"]["plugins"], "list" | "callRpc">>;
  system?: Partial<Pick<BbPluginApi["sdk"]["system"], "providerStates" | "usageLimits">>;
};

export type ProviderReadiness =
  | { state: "ready" }
  | { state: "unready"; reason: string }
  | { state: "unknown"; reason: string };

export type JobFallbackResolution = {
  profile: AgentProfile;
  fallbackNote: string | null;
};

function errReason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isAccountReady(account: PoolAccount, nowMs: number): boolean {
  if (!account.enabled) return false;
  if (account.heldUntil != null && account.heldUntil > nowMs) return false;
  if (account.usageRestriction && (account.usageRestriction.resetAt == null || account.usageRestriction.resetAt > nowMs)) {
    return false;
  }
  const extraAllowed = account.extraUsage?.status?.toLowerCase() === "allowed";
  if (extraAllowed && (account.status === "ready" || account.status === "exhausted")) {
    return true;
  }
  if (account.status !== "ready") return false;
  const capped = account.limitWindows.some(
    (w) =>
      (w.resetAt == null || w.resetAt > nowMs) &&
      (w.status == null ? (w.utilization ?? 0) >= 1 : w.status.toLowerCase() === "rejected"),
  );
  return !capped;
}

export function isProviderWideQuotaWindow(w: UsageWindowLike): boolean {
  if (w.cost != null) return false;
  if (typeof w.model === "string" && w.model.trim() !== "") return false;
  const kind = typeof w.kind === "string" ? w.kind.trim().toLowerCase() : "";
  const id = typeof w.id === "string" ? w.id.trim().toLowerCase() : "";
  const label = typeof w.label === "string" ? w.label.trim().toLowerCase() : "";
  const scope = typeof w.scope === "string" ? w.scope.trim().toLowerCase() : "";
  if (NON_QUOTA_RE.test(kind) || NON_QUOTA_RE.test(id) || NON_QUOTA_RE.test(label) || NON_QUOTA_RE.test(scope)) {
    return false;
  }
  if (scope && !GENERAL_SCOPES.has(scope)) return false;
  if (kind.startsWith("model") || id.startsWith("model")) return false;
  if (label.includes("·") || label.includes(":") || label.includes("(") || /\bmodel\b/i.test(label)) return false;
  if (scope && GENERAL_SCOPES.has(scope)) return true;
  if (kind && GENERAL_KINDS.has(kind)) return true;
  if (!kind && !scope && GENERAL_LABELS.has(label)) return true;
  return false;
}

export async function resolveJobProfileWithFallbacks(
  sdk: ReadinessSdk,
  target: Target,
  mapping: JobMapping,
  loadProfile: (name: string) => AgentProfile | null,
  opts: { timeoutMs?: number; now?: () => number } = {},
): Promise<JobFallbackResolution> {
  const primary = loadProfile(mapping.profile);
  if (!primary) {
    throw new Error(`unknown profile ${mapping.profile}`);
  }
  const fallbacks = mapping.fallbacks ?? [];
  if (!fallbacks.length) {
    return { profile: primary, fallbackNote: null };
  }

  const budgetMs = opts.timeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS;
  const nowMs = (opts.now ?? Date.now)();
  const hostId = "hostId" in target ? target.hostId : undefined;
  const deadlineController = new AbortController();
  const deadlineTimer = setTimeout(() => {
    deadlineController.abort(new Error("readiness check timed out"));
  }, budgetMs);

  const raceDeadline = async <T>(promise: Promise<T>, label: string): Promise<T> => {
    if (deadlineController.signal.aborted) {
      throw new Error(`${label} timed out`);
    }
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          onAbort = () => reject(new Error(`${label} timed out`));
          deadlineController.signal.addEventListener("abort", onAbort, { once: true });
        }),
      ]);
    } finally {
      if (onAbort) deadlineController.signal.removeEventListener("abort", onAbort);
    }
  };

  type CatalogSnap =
    | { kind: "absent" }
    | { kind: "error"; reason: string }
    | { kind: "ok"; entries: Map<string, { enabled: boolean; pluginEnabled?: boolean }> };

  type PoolSnap =
    | { kind: "off" }
    | { kind: "error"; reason: string }
    | { kind: "ok"; status: PoolStatus; exactKeys: Set<string>; providerIdToKey: Map<string, string> };

  type HostStatesSnap =
    | { kind: "absent" }
    | { kind: "error"; reason: string }
    | { kind: "ok"; states: Map<string, string> };

  try {
    const readCatalog = async (): Promise<CatalogSnap> => {
      if (typeof sdk.providers.catalog !== "function") return { kind: "absent" };
      try {
        const list = await raceDeadline(sdk.providers.catalog(), "provider catalog");
        const entries = new Map<string, { enabled: boolean; pluginEnabled?: boolean }>();
        for (const item of list) {
          entries.set(item.id, { enabled: item.enabled, pluginEnabled: item.pluginEnabled });
        }
        return { kind: "ok", entries };
      } catch (e) {
        return { kind: "error", reason: `provider catalog unreadable: ${errReason(e)}` };
      }
    };

    const readPool = async (): Promise<PoolSnap> => {
      if (typeof sdk.plugins?.list !== "function") return { kind: "off" };
      try {
        const catalog = await raceDeadline(
          sdk.plugins.list({ signal: deadlineController.signal }),
          "plugin list",
        );
        const poolPlugin = catalog.plugins.find((p) => p.id === POOL_PLUGIN_ID && p.enabled);
        if (!poolPlugin) return { kind: "off" };
        if (typeof sdk.plugins.callRpc !== "function") {
          return { kind: "error", reason: "account pool RPC unavailable" };
        }
        const [status, resources] = await Promise.all([
          raceDeadline(
            sdk.plugins.callRpc({
              pluginId: POOL_PLUGIN_ID,
              method: "status.get",
              input: null,
              outputSchema: poolStatusSchema,
              signal: deadlineController.signal,
            }),
            "account pool status",
          ),
          raceDeadline(
            sdk.plugins.callRpc({
              pluginId: POOL_PLUGIN_ID,
              method: "provider-usage.v1.listResources",
              input: {},
              outputSchema: poolResourcesSchema,
              signal: deadlineController.signal,
            }),
            "account pool resources",
          ).catch(() => null),
        ]);
        const exactKeys = new Set<string>([
          ...Object.keys(status.routing ?? {}),
          ...status.accounts.map((a) => a.provider),
        ]);
        const providerIdToKey = new Map<string, string>();
        const accountById = new Map<string, PoolAccount>();
        for (const a of status.accounts) {
          if (a.providerId) providerIdToKey.set(a.providerId, a.provider);
          if (a.id) accountById.set(a.id, a);
        }
        for (const r of resources?.resources ?? []) {
          if (!r.providerId) continue;
          const acc = accountById.get(r.id);
          if (acc) providerIdToKey.set(r.providerId, acc.provider);
        }
        return { kind: "ok", status, exactKeys, providerIdToKey };
      } catch (e) {
        return { kind: "error", reason: `account pool unreadable: ${errReason(e)}` };
      }
    };

    const readHostStates = async (): Promise<HostStatesSnap> => {
      if (!hostId || typeof sdk.system?.providerStates !== "function") return { kind: "absent" };
      try {
        const res = await raceDeadline(
          sdk.system.providerStates({ hostId, signal: deadlineController.signal }),
          "provider states",
        );
        const states = new Map<string, string>();
        for (const p of res.providers ?? []) states.set(p.providerId, p.status);
        return { kind: "ok", states };
      } catch (e) {
        return { kind: "error", reason: `provider states unreadable: ${errReason(e)}` };
      }
    };

    const [catalogSnap, poolSnap, hostStatesSnap] = await Promise.all([
      readCatalog(),
      readPool(),
      readHostStates(),
    ]);

    if (deadlineController.signal.aborted) {
      return { profile: primary, fallbackNote: "readiness unknown, kept primary: readiness check timed out" };
    }

    const providerCache = new Map<string, ProviderReadiness>();

    const evaluateProvider = async (providerId: string): Promise<ProviderReadiness> => {
      if (deadlineController.signal.aborted) {
        return { state: "unknown", reason: "readiness check timed out" };
      }
      if (catalogSnap.kind === "error") return { state: "unknown", reason: catalogSnap.reason };
      if (catalogSnap.kind === "ok" && catalogSnap.entries.size > 0) {
        const entry = catalogSnap.entries.get(providerId);
        if (!entry) return { state: "unready", reason: "is unavailable" };
        if (!entry.enabled || entry.pluginEnabled === false) return { state: "unready", reason: "is not enabled" };
      }

      if (poolSnap.kind === "error") return { state: "unknown", reason: poolSnap.reason };
      let pooledReady = false;
      if (poolSnap.kind === "ok") {
        const poolKey = poolSnap.exactKeys.has(providerId)
          ? providerId
          : (poolSnap.providerIdToKey.get(providerId) ?? null);
        if (poolKey) {
          const enabledAccounts = poolSnap.status.accounts.filter((a) => a.provider === poolKey && a.enabled);
          const routingOff = poolSnap.status.routing?.[poolKey] === false;
          if (!routingOff && enabledAccounts.length > 0) {
            if (poolSnap.status.accepting === false) {
              return { state: "unready", reason: "account pool is not accepting requests" };
            }
            const readyCount = enabledAccounts.filter((a) => isAccountReady(a, nowMs)).length;
            if (readyCount === 0) {
              return { state: "unready", reason: "has 0 ready accounts" };
            }
            pooledReady = true;
          }
        }
      }

      if (!pooledReady) {
        if (hostStatesSnap.kind === "error") return { state: "unknown", reason: hostStatesSnap.reason };
        if (hostStatesSnap.kind === "ok") {
          const st = hostStatesSnap.states.get(providerId);
          if (st && UNREADY_HOST_STATES.has(st)) {
            return { state: "unready", reason: `is ${st.replace(/_/g, " ")}` };
          }
        }
      }

      const [usageRes, modelsRes] = await Promise.all([
        !pooledReady && hostId && typeof sdk.system?.usageLimits === "function"
          ? raceDeadline(
              sdk.system.usageLimits({ hostId, providerId, refresh: false, signal: deadlineController.signal }),
              "usage limits",
            ).then(
              (usage) => ({ ok: true as const, usage }),
              (e) => ({ ok: false as const, reason: `usage limits unreadable: ${errReason(e)}` }),
            )
          : Promise.resolve(null),
        raceDeadline(
          sdk.providers.models({ ...target, providerId, preferCached: true, signal: deadlineController.signal }),
          "provider models",
        ).then(
          (res) => ({ ok: true as const, res }),
          (e) => ({ ok: false as const, reason: `provider models unreadable: ${errReason(e)}` }),
        ),
      ]);

      if (deadlineController.signal.aborted) {
        return { state: "unknown", reason: "readiness check timed out" };
      }

      if (!modelsRes.ok) {
        return { state: "unknown", reason: modelsRes.reason };
      }
      if (modelsRes.res.modelLoadError) {
        const code = modelsRes.res.modelLoadError.code;
        if (UNAVAILABLE_LOAD_CODES.has(code)) {
          return { state: "unready", reason: `is unavailable (${code})` };
        }
        return { state: "unknown", reason: `provider models unreadable (${code})` };
      }
      if (!modelsRes.res.providers.some((p) => p.id === providerId && p.available)) {
        return { state: "unready", reason: "is unavailable" };
      }

      if (usageRes) {
        if (!usageRes.ok) return { state: "unknown", reason: usageRes.reason };
        const u = usageRes.usage?.[providerId];
        if (u) {
          if (u.status === "not_installed" || u.status === "unauthenticated" || u.status === "expired") {
            return { state: "unready", reason: `is ${u.status.replace(/_/g, " ")}` };
          }
          if (
            u.status === "ok" &&
            u.windows.some(
              (w) =>
                isProviderWideQuotaWindow(w as UsageWindowLike) &&
                w.usedPercent >= 100 &&
                (!w.resetsAt || Date.parse(w.resetsAt) > nowMs),
            )
          ) {
            return { state: "unready", reason: "is at usage limit" };
          }
        }
      }

      return { state: "ready" };
    };

    const checkProvider = async (providerId: string): Promise<ProviderReadiness> => {
      const cached = providerCache.get(providerId);
      if (cached) return cached;
      const res = await evaluateProvider(providerId);
      providerCache.set(providerId, res);
      return res;
    };

    const primaryRes = await checkProvider(primary.provider);
    if (deadlineController.signal.aborted) {
      return { profile: primary, fallbackNote: "readiness unknown, kept primary: readiness check timed out" };
    }
    if (primaryRes.state === "ready") {
      return { profile: primary, fallbackNote: null };
    }
    if (primaryRes.state === "unknown") {
      return { profile: primary, fallbackNote: `readiness unknown, kept primary: ${primaryRes.reason}` };
    }

    const skipped: string[] = [];
    for (let i = 0; i < fallbacks.length; i++) {
      if (deadlineController.signal.aborted) {
        return { profile: primary, fallbackNote: "readiness unknown, kept primary: readiness check timed out" };
      }
      const fbName = fallbacks[i]!;
      const fbProfile = loadProfile(fbName);
      if (!fbProfile) {
        skipped.push(`${fbName} is missing`);
        continue;
      }
      const fbRes = await checkProvider(fbProfile.provider);
      if (deadlineController.signal.aborted) {
        return { profile: primary, fallbackNote: "readiness unknown, kept primary: readiness check timed out" };
      }
      if (fbRes.state === "ready") {
        const detail = skipped.length
          ? `primary ${primary.name} ${primaryRes.reason}; ${skipped.join("; ")}`
          : `primary ${primary.name} ${primaryRes.reason}`;
        return {
          profile: fbProfile,
          fallbackNote: `fallback ${i + 1} of ${fallbacks.length}: ${detail}`,
        };
      }
      skipped.push(`${fbName} ${fbRes.reason}`);
    }

    const detail = skipped.length
      ? `primary ${primary.name} ${primaryRes.reason}; ${skipped.join("; ")}`
      : `primary ${primary.name} ${primaryRes.reason}`;
    return {
      profile: primary,
      fallbackNote: `no ready fallback, kept primary: ${detail}`,
    };
  } finally {
    clearTimeout(deadlineTimer);
  }
}
