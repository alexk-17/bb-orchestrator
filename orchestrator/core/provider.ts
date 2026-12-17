import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { EngineError } from "./model.ts";

type Providers = BbPluginApi["sdk"]["providers"];
export type Target = { hostId: string; projectId?: string } | { environmentId: string } | { projectId?: string };
export type Choice = { provider?: string | null; model?: string | null; reasoning?: string | null };

export const DEFAULT_PROVIDER = "claude-code";
export const THREAD_REASONING = ["low", "medium", "high", "xhigh", "max"] as const;
export const THREAD_PERMISSION_MODES = ["accept-edits", "auto", "full"] as const;
export type PermissionMode = (typeof THREAD_PERMISSION_MODES)[number];

const CACHE_POLICY_OPTION_IDS = new Set([
  "cachePolicy",
  "cache_policy",
  "cacheRetention",
  "cache_retention",
  "promptCacheTtl",
  "prompt_cache_ttl",
]);

const READ_ONLY_BOOL_OPTION_IDS = new Set(["readOnly", "read_only", "readonly"]);
const READ_ONLY_SELECT_OPTION_IDS = new Set(["tools", "toolMode", "tool_mode", "toolPolicy", "tool_policy", "mode", "readOnly", "read_only", "readonly"]);
const READ_ONLY_VALUES = new Set(["read-only", "readonly", "read_only"]);

type SelectSessionOption = {
  id: string;
  label: string;
  category?: string;
  type: "select";
  value: string;
  values: { id: string; label: string }[];
};

type ModelSessionOptionLike = {
  id: string;
  label: string;
  category?: string;
  type: string;
  value?: unknown;
  values?: readonly { id: string; label: string }[];
};

export function cachePolicyOption(model: { sessionOptions?: readonly ModelSessionOptionLike[] }): SelectSessionOption | null {
  const opt = model.sessionOptions?.find(
    (o) => o.type === "select" && Array.isArray(o.values) && (CACHE_POLICY_OPTION_IDS.has(o.id) || o.category?.toLowerCase() === "cache"),
  );
  return opt ? (opt as SelectSessionOption) : null;
}

export type ReadOnlyResolution =
  | { kind: "sessionOption"; id: string; value: string | boolean; label: string }
  | { kind: "permissionMode"; mode: string };

/**
 * The value set that means "no tools at all". Deliberately narrow: a read-only tool policy ("tools=read-only") or a
 * read-only permission mode still lets a session read the machine and run read-only commands, which is more access than
 * a caller that only needs to reason over evidence should have. A model that declares neither of these offers no
 * enforceable no-tools route, and callers that need one must refuse rather than accept "read-only" in its place.
 */
const NO_TOOLS_VALUES = new Set(["none", "no-tools", "notools", "no_tools", "off", "disabled", "without-tools"]);
const NO_TOOLS_BOOL_OPTION_IDS = new Set(["noTools", "no_tools", "toolsDisabled", "tools_disabled", "disableTools", "tools_off"]);
const TOOL_POLICY_OPTION_IDS = new Set(["tools", "toolMode", "tool_mode", "toolPolicy", "tool_policy"]);

export type NoToolsResolution = { kind: "sessionOption"; id: string; value: string | boolean; label: string };

/** The model's own enforceable "no tools" policy, or null. A read-only option or permission mode is never this. */
export function noToolsOption(model: { sessionOptions?: readonly ModelSessionOptionLike[] } | null | undefined): NoToolsResolution | null {
  for (const o of model?.sessionOptions ?? []) {
    if (o.type === "boolean" && NO_TOOLS_BOOL_OPTION_IDS.has(o.id)) return { kind: "sessionOption", id: o.id, value: true, label: o.label };
    if (o.type === "select" && Array.isArray(o.values) && (TOOL_POLICY_OPTION_IDS.has(o.id) || o.category?.toLowerCase() === "tools")) {
      const hit = o.values.find((v) => NO_TOOLS_VALUES.has(v.id.toLowerCase()));
      if (hit) return { kind: "sessionOption", id: o.id, value: hit.id, label: `${o.label}=${hit.id}` };
    }
  }
  return null;
}

export function readOnlyOption(
  provider: { capabilities?: { permissionModes?: readonly string[] } } | null | undefined,
  model: { sessionOptions?: readonly ModelSessionOptionLike[] } | null | undefined,
): ReadOnlyResolution | null {
  for (const o of model?.sessionOptions ?? []) {
    if (o.type === "boolean" && READ_ONLY_BOOL_OPTION_IDS.has(o.id)) {
      return { kind: "sessionOption", id: o.id, value: true, label: o.label };
    }
    if (o.type === "select" && Array.isArray(o.values) && (READ_ONLY_SELECT_OPTION_IDS.has(o.id) || o.category?.toLowerCase() === "tools" || o.category?.toLowerCase() === "permissions")) {
      const hit = o.values.find((v) => READ_ONLY_VALUES.has(v.id.toLowerCase()));
      if (hit) return { kind: "sessionOption", id: o.id, value: hit.id, label: `${o.label}=${hit.id}` };
    }
  }
  const roPerm = provider?.capabilities?.permissionModes?.find((m) => READ_ONLY_VALUES.has(m.toLowerCase()));
  if (roPerm) return { kind: "permissionMode", mode: roPerm };
  return null;
}

const workerProvider = (choice: Choice, settings: Choice) => choice.provider ?? (settings.provider || undefined);

export function threadPermissionMode(value: string, providerList: string, choice: Choice, settings: Choice): PermissionMode | undefined {
  if (!value) return;
  const providers = providerList.split(",").map((id) => id.trim()).filter(Boolean);
  const providerId = norm({ provider: workerProvider(choice, settings) }).provider;
  if (providers.length && !providers.includes(providerId)) return;
  const mode = THREAD_PERMISSION_MODES.find((m) => m === value);
  if (!mode) throw new EngineError("invalid", `threadPermissionMode must be one of ${THREAD_PERMISSION_MODES.join(", ")}`);
  return mode;
}

export const START_DEFAULTS = {
  lead: { provider: DEFAULT_PROVIDER, model: "claude-opus-5-5", reasoning: "high" },
  cos: { provider: DEFAULT_PROVIDER, model: "claude-opus-5-5", reasoning: "high" },
  steward: { provider: DEFAULT_PROVIDER, model: "claude-sonnet-5-5", reasoning: "medium" },
} as const;

const norm = (c: Choice) => ({ provider: c.provider == null ? DEFAULT_PROVIDER : c.provider.trim(), model: c.model?.trim() || undefined, reasoning: c.reasoning?.trim() || undefined });

export type SelectionOptions = {
  defaults?: Choice;
  warn?: (m: string) => void;
  configuredReasoning?: string;
  modelDefaultReasoning?: boolean;
  permissionMode?: PermissionMode;
  permissionSource?: string;
  cachePolicy?: string | null;
  readOnly?: boolean;
  /** Require the model's own enforceable no-tools policy; a provider without one is refused. */
  noTools?: boolean;
  dropUnlistedReasoning?: boolean;
};

export interface ProfileChoice {
  provider: string;
  model: string;
  reasoning: string | null;
  permissionMode: PermissionMode | null;
  cachePolicy: string | null;
  readOnly?: boolean;
}

export function profileSelection(
  providers: Providers,
  target: Target,
  profile: ProfileChoice,
  explicit: Choice = {},
  opts: Omit<SelectionOptions, "defaults" | "cachePolicy" | "readOnly"> = {},
) {
  const explicitProvider = explicit.provider?.trim() || undefined;
  const provider = explicitProvider ?? profile.provider;
  const sameProvider = provider === profile.provider;
  const model = explicit.model?.trim() || (sameProvider ? profile.model : undefined);
  const reasoning = explicit.reasoning?.trim() || (sameProvider ? profile.reasoning ?? undefined : undefined);
  const permissionMode = profile.permissionMode ?? opts.permissionMode;
  const permissionSource = profile.permissionMode ? "permission mode" : opts.permissionSource;
  return checked(providers, target, { provider, model, reasoning }, {
    ...opts,
    permissionMode,
    permissionSource,
    cachePolicy: profile.cachePolicy,
    readOnly: Boolean(profile.readOnly),
  });
}

export function threadSelection(providers: Providers, target: Target, choice: Choice, settings: Choice, opts: SelectionOptions = {}) {
  const provider = workerProvider(choice, settings);
  const usesConfiguredProvider = norm({ provider }).provider === norm({ provider: settings.provider || undefined }).provider;
  const model = choice.model ?? (usesConfiguredProvider ? settings.model || undefined : undefined);
  const configuredModel = settings.model?.trim();
  const usesConfiguredModel = choice.model == null || choice.model.trim() === configuredModel;
  const configuredReasoning = choice.reasoning == null && usesConfiguredProvider && (!configuredModel || usesConfiguredModel) ? settings.reasoning?.trim() || undefined : undefined;
  const usesSettings = provider !== (choice.provider ?? undefined) || model !== (choice.model ?? undefined) || !!configuredReasoning;
  const hasThreadSettings = !!(settings.provider?.trim() || configuredModel || settings.reasoning?.trim());
  const modelDefaultReasoning = hasThreadSettings && !!choice.model?.trim() && choice.reasoning == null && !(usesConfiguredProvider && usesConfiguredModel);
  return spawnSelection(providers, target, { provider, model, reasoning: choice.reasoning }, { ...opts, defaults: usesSettings || opts.permissionMode ? undefined : opts.defaults, configuredReasoning, modelDefaultReasoning });
}

export async function spawnSelection(providers: Providers, target: Target, choice: Choice, opts: SelectionOptions = {}) {
  const c = norm(choice);
  if (!c.provider) throw new EngineError("invalid", "provider must not be empty");
  const d = opts.defaults ? norm(opts.defaults) : null;
  const usesDefaults = !!d && d.provider === c.provider && d.model === c.model && d.reasoning === c.reasoning;
  try {
    return await checked(providers, target, c, opts);
  } catch (e) {
    if (!usesDefaults) throw e;
    opts.warn?.(`spawn: default ${c.provider}${c.model ? `/${c.model}` : ""} started without a catalog check (${e instanceof Error ? e.message : String(e)})`);
    return { providerId: c.provider, ...(c.model ? { model: c.model } : {}), ...(c.reasoning ? { reasoningLevel: c.reasoning } : {}) };
  }
}

// A route named by the id's own prefix is the provider's upstream (pi's baseten/...), not another bb provider.
function servedBy(m: { id: string; routeProviderId?: string }, providerId: string): boolean {
  return !m.routeProviderId || m.routeProviderId === providerId || m.id.startsWith(`${m.routeProviderId}/`);
}

class ProviderUnavailable extends EngineError {}
const UNAVAILABLE_LOADS = new Set(["auth_required", "missing_executable", "provider_unavailable"]);

const POOL_ID = "account-pool";
const POOL_PROVIDER: Record<string, string> = { "claude-code": "claude", codex: "codex" };
const poolAccounts = z.object({
  accounts: z.array(z.object({
    provider: z.string(),
    enabled: z.boolean(),
    status: z.string(),
    limitWindows: z.array(z.object({ utilization: z.number().nullish(), resetAt: z.number().nullish() })).default([]),
  })),
});

// null when bb answers that no pool is enabled, or the pool has no enabled account for this provider: bb's own usage
// reading decides then. Any read that fails keeps the provider: "no pool" and "pool unreadable" look alike.
async function poolCapped(plugins: BbPluginApi["sdk"]["plugins"] | undefined, providerId: string): Promise<boolean | null> {
  const name = POOL_PROVIDER[providerId];
  if (!name) return null;
  const signal = AbortSignal.timeout(10_000);
  let status: z.infer<typeof poolAccounts>;
  try {
    const catalog = await plugins!.list({ signal });
    if (!catalog.plugins.some((p) => p.id === POOL_ID && p.enabled)) return null;
    status = await plugins!.callRpc({ pluginId: POOL_ID, method: "status.get", input: null, outputSchema: poolAccounts, signal });
  } catch {
    return false;
  }
  const accounts = status.accounts.filter((a) => a.provider === name && a.enabled);
  if (!accounts.length) return null;
  const now = Date.now();
  return accounts.every((a) => a.status === "exhausted" || a.limitWindows.some((w) => (w.utilization ?? 0) >= 1 && (w.resetAt == null || w.resetAt > now)));
}

async function cappedOrGone(sdk: Pick<BbPluginApi["sdk"], "plugins" | "system">, hostId: string, providerId: string): Promise<boolean> {
  const pooled = await poolCapped(sdk.plugins, providerId);
  if (pooled !== null) return pooled;
  const { system } = sdk;
  let usage: Awaited<ReturnType<typeof system.usageLimits>> | null = null;
  try {
    usage = await system.usageLimits({ hostId, providerId, refresh: true, signal: AbortSignal.timeout(10_000) });
  } catch {
    return false;
  }
  const u = usage?.[providerId];
  if (!u) return false;
  if (u.status === "not_installed" || u.status === "unauthenticated" || u.status === "expired") return true;
  return u.status === "ok" && u.windows.some((w) => w.usedPercent >= 100 && (!w.resetsAt || Date.parse(w.resetsAt) > Date.now()));
}

// On fallback the successor takes the configured model and reasoning: the old ones may not exist on that provider.
export async function successorSelection(sdk: Pick<BbPluginApi["sdk"], "providers" | "system" | "plugins">, target: { hostId: string; projectId: string }, current: Choice, configured: Choice, opts: SelectionOptions = {}) {
  const from = current.provider?.trim(), to = configured.provider?.trim();
  if (!from || !to || from === to) return spawnSelection(sdk.providers, target, current, opts);
  if (!(await cappedOrGone(sdk, target.hostId, from))) {
    try {
      return await spawnSelection(sdk.providers, target, current, { warn: opts.warn, dropUnlistedReasoning: opts.dropUnlistedReasoning });
    } catch (e) {
      if (!(e instanceof ProviderUnavailable)) throw e;
    }
  }
  opts.warn?.(`move: ${from} is capped or unavailable; the successor starts on ${to}`);
  return spawnSelection(sdk.providers, target, configured, { ...opts, dropUnlistedReasoning: false });
}

function checkPermissionMode(
  provider: { id: string; capabilities?: { permissionModes?: readonly string[] } },
  ceiling: PermissionMode | undefined,
  mode: string,
  source: string,
): PermissionMode {
  const validated = THREAD_PERMISSION_MODES.find((m) => m === mode);
  if (!validated || !provider.capabilities?.permissionModes?.includes(validated)) {
    throw new EngineError("bad_state", `provider ${provider.id} does not support ${source} ${mode}`);
  }
  if (!ceiling) throw new EngineError("bad_state", `cannot set ${source} ${validated}: cannot determine the machine's permission limit`);
  if (THREAD_PERMISSION_MODES.indexOf(validated) > THREAD_PERMISSION_MODES.indexOf(ceiling)) {
    throw new EngineError("bad_state", `${source} ${validated} exceeds the machine's permission limit (${ceiling})`);
  }
  return validated;
}

export async function checked(
  providers: Providers,
  target: Target,
  choice: Choice,
  { configuredReasoning, modelDefaultReasoning, permissionMode, permissionSource = "threadPermissionMode", cachePolicy, readOnly, noTools, dropUnlistedReasoning, warn }: SelectionOptions = {},
) {
  const c = norm(choice);
  if (!c.provider) throw new EngineError("invalid", "provider must not be empty");
  const { provider: providerId, model } = c;
  let reasoningLevel = c.reasoning;
  const options = await providers.models({ ...target, providerId, preferCached: false });
  if (options.modelLoadError) {
    const { code } = options.modelLoadError;
    throw new (UNAVAILABLE_LOADS.has(code) ? ProviderUnavailable : EngineError)("bad_state", `cannot load ${providerId} models: ${code}`);
  }
  const provider = options.providers.find((p) => p.id === providerId && p.available);
  if (!provider) throw new ProviderUnavailable("bad_state", `provider ${providerId} is unavailable on the destination`);
  let effectivePermissionMode: PermissionMode | undefined;
  if (permissionMode) {
    effectivePermissionMode = checkPermissionMode(provider, options.permissionCeiling, permissionMode, permissionSource);
  }
  const selected = model ? options.models.find((m) => (m.id === model || m.model === model) && servedBy(m, providerId)) : options.models.find((m) => m.isDefault && servedBy(m, providerId));
  if (!selected) throw new EngineError("bad_state", model ? `model ${model} is unavailable for ${providerId}` : `no default model for ${providerId}; select one explicitly`);
  const supportsReasoning = (level: string) => selected.supportedReasoningEfforts.some((r) => r.reasoningEffort === level);
  if (reasoningLevel && selected.reasoningDiscovery === "known" && !supportsReasoning(reasoningLevel)) {
    if (!dropUnlistedReasoning) throw new EngineError("invalid", `reasoning ${reasoningLevel} is unsupported by ${providerId}/${model ?? selected.model}`);
    warn?.(`move: ${providerId}/${model ?? selected.model} lists no reasoning ${reasoningLevel}; the successor starts on the model's default`);
    reasoningLevel = undefined;
  }
  const preferred = configuredReasoning && selected.reasoningDiscovery === "known" && THREAD_REASONING.some((level) => level === configuredReasoning) && supportsReasoning(configuredReasoning) ? configuredReasoning : undefined;
  const effectiveReasoning = reasoningLevel ?? preferred ?? (configuredReasoning || modelDefaultReasoning ? selected.defaultReasoningEffort : undefined);
  const policy = cachePolicy?.trim() || undefined;
  let sessionOptions: Record<string, string | boolean> | undefined;
  if (policy) {
    const cacheOpt = cachePolicyOption(selected);
    if (cacheOpt) {
      if (!cacheOpt.values.some((v) => v.id === policy)) {
        throw new EngineError("invalid", `cachePolicy ${policy} is unsupported by ${providerId}/${model ?? selected.model} (supported: ${cacheOpt.values.map((v) => v.id).join(", ")})`);
      }
      sessionOptions = { ...(sessionOptions ?? {}), [cacheOpt.id]: policy };
    } else {
      warn?.(`cachePolicy ${policy} is not supported by ${providerId}/${model ?? selected.model}; omitted`);
    }
  }
  if (readOnly) {
    const ro = readOnlyOption(provider, selected);
    if (!ro) {
      throw new EngineError("bad_state", `provider ${providerId}/${model ?? selected.model} does not support read-only mode or tool restriction`);
    }
    if (ro.kind === "sessionOption") {
      sessionOptions = { ...(sessionOptions ?? {}), [ro.id]: ro.value };
    } else {
      const checkedMode = checkPermissionMode(provider, options.permissionCeiling, ro.mode, "read-only permission mode");
      if (effectivePermissionMode && effectivePermissionMode !== checkedMode) {
        throw new EngineError("invalid", `readOnly conflicts with permissionMode ${effectivePermissionMode}`);
      }
      effectivePermissionMode = checkedMode;
    }
  }
  if (noTools) {
    // A read-only policy is NOT enough here: it still allows reading the machine and read-only commands. Only the
    // model's own explicit no-tools option counts, so a caller that must not have shell or credentials can rely on it.
    const nt = noToolsOption(selected);
    if (!nt) {
      throw new EngineError("bad_state", `provider ${providerId}/${model ?? selected.model} offers no enforceable no-tools policy; a read-only policy is not one`);
    }
    sessionOptions = { ...(sessionOptions ?? {}), [nt.id]: nt.value };
  }
  return {
    providerId,
    model: model ?? selected.model,
    ...(effectiveReasoning ? { reasoningLevel: effectiveReasoning } : {}),
    ...(effectivePermissionMode ? { permissionMode: effectivePermissionMode } : {}),
    ...(sessionOptions ? { sessionOptions } : {}),
  };
}
