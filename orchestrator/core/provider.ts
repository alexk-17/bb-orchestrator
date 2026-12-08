import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { EngineError } from "./model.ts";

type Providers = BbPluginApi["sdk"]["providers"];
type Target = { hostId: string; projectId?: string } | { environmentId: string } | { projectId: string };
type Choice = { provider?: string | null; model?: string | null; reasoning?: string | null };

export const DEFAULT_PROVIDER = "claude-code";
export const THREAD_REASONING = ["low", "medium", "high", "xhigh", "max"] as const;
export const THREAD_PERMISSION_MODES = ["accept-edits", "auto", "full"] as const;
type PermissionMode = (typeof THREAD_PERMISSION_MODES)[number];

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

type SelectionOptions = { defaults?: Choice; warn?: (m: string) => void; configuredReasoning?: string; modelDefaultReasoning?: boolean; permissionMode?: PermissionMode };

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

/**
 * Whether a catalog model runs on `providerId`. A model with no route is the provider's own. A routed model runs on it
 * when the route names the provider itself, or when the route is the model id's own prefix: the SDK's ACP bridge sets
 * `routeProviderId` that way for a provider that reaches upstream hosts (pi's `baseten/zai-org/GLM-5.4` is route
 * `baseten`), so it is a sub-route of this provider's catalog, not another bb provider. Any other route stays refused.
 */
function servedBy(m: { id: string; routeProviderId?: string }, providerId: string): boolean {
  return !m.routeProviderId || m.routeProviderId === providerId || m.id.startsWith(`${m.routeProviderId}/`);
}

async function checked(providers: Providers, target: Target, c: ReturnType<typeof norm>, { configuredReasoning, modelDefaultReasoning, permissionMode }: SelectionOptions) {
  const { provider: providerId, model, reasoning: reasoningLevel } = c;
  const options = await providers.models({ ...target, providerId, preferCached: false });
  if (options.modelLoadError) throw new EngineError("bad_state", `cannot load ${providerId} models: ${options.modelLoadError.code}`);
  const provider = options.providers.find((p) => p.id === providerId && p.available);
  if (!provider) throw new EngineError("bad_state", `provider ${providerId} is unavailable on the destination`);
  if (permissionMode) {
    if (!provider.capabilities?.permissionModes?.includes(permissionMode)) throw new EngineError("bad_state", `provider ${providerId} does not support threadPermissionMode ${permissionMode}`);
    const ceiling = options.permissionCeiling;
    if (!ceiling) throw new EngineError("bad_state", `cannot set threadPermissionMode ${permissionMode}: cannot determine the machine's permission limit`);
    if (THREAD_PERMISSION_MODES.indexOf(permissionMode) > THREAD_PERMISSION_MODES.indexOf(ceiling)) {
      throw new EngineError("bad_state", `threadPermissionMode ${permissionMode} exceeds the machine's permission limit (${ceiling})`);
    }
  }
  const selected = model ? options.models.find((m) => (m.id === model || m.model === model) && servedBy(m, providerId)) : options.models.find((m) => m.isDefault && servedBy(m, providerId));
  if (!selected) throw new EngineError("bad_state", model ? `model ${model} is unavailable for ${providerId}` : `no default model for ${providerId}; select one explicitly`);
  const supportsReasoning = (level: string) => selected.supportedReasoningEfforts.some((r) => r.reasoningEffort === level);
  if (reasoningLevel && selected.reasoningDiscovery === "known" && !supportsReasoning(reasoningLevel)) throw new EngineError("invalid", `reasoning ${reasoningLevel} is unsupported by ${providerId}/${model ?? selected.model}`);
  const preferred = configuredReasoning && selected.reasoningDiscovery === "known" && THREAD_REASONING.some((level) => level === configuredReasoning) && supportsReasoning(configuredReasoning) ? configuredReasoning : undefined;
  const effectiveReasoning = reasoningLevel ?? preferred ?? (configuredReasoning || modelDefaultReasoning ? selected.defaultReasoningEffort : undefined);
  return { providerId, model: model ?? selected.model, ...(effectiveReasoning ? { reasoningLevel: effectiveReasoning } : {}), ...(permissionMode ? { permissionMode } : {}) };
}
