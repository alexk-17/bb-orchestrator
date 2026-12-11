import { z } from "zod";
import { EngineError } from "./model.ts";
import { THREAD_PERMISSION_MODES, type PermissionMode } from "./provider.ts";

export const PROFILE_NAME_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const JOB_TYPE_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;

export interface AgentProfile {
  name: string;
  provider: string;
  model: string;
  reasoning: string | null;
  permissionMode: PermissionMode | null;
  cachePolicy: string | null;
  readOnly: boolean;
  createdAt: number;
  updatedAt: number;
  updatedBy: string;
}

export interface AgentProfileInput {
  name: string;
  provider: string;
  model: string;
  reasoning?: string | null;
  permissionMode?: PermissionMode | null;
  cachePolicy?: string | null;
  readOnly?: boolean;
}

export interface JobMapping {
  job: string;
  profile: string;
  fallbacks?: string[];
  updatedAt: number;
  updatedBy: string;
}

export interface ProfileHistoryEntry {
  seq: number;
  kind: "profile" | "mapping";
  action: "set" | "delete";
  name: string;
  prev: unknown;
  next: unknown;
  by: string;
  at: number;
}

export interface PlanThreadSpec {
  title: string;
  profile: string | null;
  job: string | null;
}

export const planThreadSpecSchema = z.object({
  title: z.string().trim().max(120).optional(),
  profile: z.string().trim().regex(PROFILE_NAME_RE).nullable().optional(),
  job: z.string().trim().regex(JOB_TYPE_RE).nullable().optional(),
}).strict();

export const profileSaveBody = z.object({
  name: z.string().trim().toLowerCase().regex(PROFILE_NAME_RE, "profile name must be lowercase letters, digits or hyphens (1-40 chars)"),
  provider: z.string().trim().min(1).max(100),
  model: z.string().trim().min(1).max(160),
  reasoning: z.string().trim().min(1).max(40).nullable().optional(),
  permissionMode: z.enum(THREAD_PERMISSION_MODES).nullable().optional(),
  cachePolicy: z.string().trim().min(1).max(64).nullable().optional(),
  readOnly: z.boolean().optional(),
}).strict();

export const profileDeleteBody = z.object({
  name: z.string().trim().toLowerCase().regex(PROFILE_NAME_RE),
}).strict();

export const jobMapSetBody = z.object({
  job: z.string().trim().toLowerCase().regex(JOB_TYPE_RE, "job type must be lowercase letters, digits or hyphens (1-40 chars)"),
  profile: z.string().trim().toLowerCase().regex(PROFILE_NAME_RE),
  fallbacks: z.array(z.string().trim().toLowerCase().regex(PROFILE_NAME_RE, "fallback profile name must be lowercase letters, digits or hyphens (1-40 chars)")).nullable().optional(),
}).strict();

export const jobMapDeleteBody = z.object({
  job: z.string().trim().toLowerCase().regex(JOB_TYPE_RE),
}).strict();

export function normalizeProfileInput(input: AgentProfileInput): {
  name: string;
  provider: string;
  model: string;
  reasoning: string | null;
  permissionMode: PermissionMode | null;
  cachePolicy: string | null;
  readOnly: boolean;
} {
  const parsed = profileSaveBody.safeParse({
    name: input.name,
    provider: input.provider,
    model: input.model,
    reasoning: input.reasoning?.trim() || null,
    permissionMode: input.permissionMode ?? null,
    cachePolicy: input.cachePolicy?.trim() || null,
    readOnly: Boolean(input.readOnly),
  });
  if (!parsed.success) {
    throw new EngineError("invalid", parsed.error.issues.map((i) => i.message).join("; "));
  }
  return {
    name: parsed.data.name,
    provider: parsed.data.provider,
    model: parsed.data.model,
    reasoning: parsed.data.reasoning ?? null,
    permissionMode: parsed.data.permissionMode ?? null,
    cachePolicy: parsed.data.cachePolicy ?? null,
    readOnly: Boolean(parsed.data.readOnly),
  };
}

export function normalizeSlug(raw: string, re: RegExp, label: string): string {
  const s = raw.trim().toLowerCase();
  if (!re.test(s)) throw new EngineError("invalid", `${label} must be lowercase letters, digits or hyphens (1-40 chars)`);
  return s;
}

const normTitle = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export function matchPlanThreadSpec(
  specs: readonly PlanThreadSpec[] | null | undefined,
  title: string,
  slotIndex: number,
  planThreads?: number,
): PlanThreadSpec | null {
  if (!specs?.length) return null;
  const target = normTitle(title);
  if (target) {
    const exact = specs.find((s) => s.title && normTitle(s.title) === target);
    if (exact) return exact;
  }
  if (planThreads !== undefined && specs.length !== planThreads) return null;
  return specs[slotIndex] ?? null;
}

export function spawnProfileMetadata(resolved: { profile: AgentProfile | null; job: string | null }): Record<string, string | boolean> {
  return {
    ...(resolved.profile ? { profile: resolved.profile.name } : {}),
    ...(resolved.profile?.readOnly ? { readOnly: true } : {}),
    ...(resolved.job ? { job: resolved.job } : {}),
  };
}

export function parseFallbacks(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && PROFILE_NAME_RE.test(item));
  } catch {
    return [];
  }
}

export function validateJobMappingFallbacks(
  jobKey: string,
  primaryProfile: string,
  rawFallbacks: readonly string[],
  knownProfiles: ReadonlySet<string>,
  existingMappings: readonly Pick<JobMapping, "job" | "profile" | "fallbacks">[],
): string[] {
  const clean: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawFallbacks) {
    const key = normalizeSlug(raw, PROFILE_NAME_RE, "fallback profile");
    if (!knownProfiles.has(key)) throw new EngineError("not_found", `unknown fallback profile ${key}`);
    if (key === primaryProfile) throw new EngineError("invalid", `fallback list cannot contain primary profile ${primaryProfile}`);
    if (seen.has(key)) throw new EngineError("invalid", `duplicate fallback profile ${key}`);
    seen.add(key);
    clean.push(key);
  }
  const edges = new Map<string, readonly string[]>();
  for (const m of existingMappings) {
    if (m.job !== jobKey) edges.set(m.job, m.fallbacks ?? []);
  }
  edges.set(jobKey, clean);
  const visiting = new Set<string>();
  const path: string[] = [];
  const dfs = (node: string): void => {
    visiting.add(node);
    path.push(node);
    for (const next of edges.get(node) ?? []) {
      if (next === jobKey || visiting.has(next)) {
        const start = path.indexOf(next);
        const cycle = [...path.slice(start >= 0 ? start : 0), next].join(" -> ");
        throw new EngineError("invalid", `fallback cycle detected: ${cycle}`);
      }
      if (edges.has(next)) dfs(next);
    }
    path.pop();
    visiting.delete(node);
  };
  dfs(jobKey);
  return clean;
}

export function formatSpawnSelectionNote(
  resolved: { profile: AgentProfile | null; job: string | null; fallbackNote?: string | null },
  selection: { providerId: string; model?: string; reasoningLevel?: string; permissionMode?: string },
): string {
  if (!resolved.profile && !resolved.job) return "";
  const label = resolved.job && resolved.profile
    ? `job ${resolved.job} -> ${resolved.profile.name}`
    : resolved.profile
      ? `profile ${resolved.profile.name}`
      : `job ${resolved.job}`;
  const reason = resolved.fallbackNote ? ` (${resolved.fallbackNote})` : "";
  const parts = [selection.model ? `${selection.providerId}/${selection.model}` : selection.providerId];
  if (selection.reasoningLevel) parts.push(`effort=${selection.reasoningLevel}`);
  if (selection.permissionMode) parts.push(`permission=${selection.permissionMode}`);
  if (resolved.profile?.readOnly) parts.push("read-only");
  return ` [${label}${reason}: ${parts.join(", ")}]`;
}

export function formatProfilesSummary(
  profiles: readonly AgentProfile[],
  mappings: readonly JobMapping[],
  history: readonly ProfileHistoryEntry[],
  cacheNote: string,
): string {
  const lines: string[] = [];
  if (!profiles.length) {
    lines.push("Profiles: none.");
  } else {
    lines.push(`Profiles (${profiles.length}):`);
    for (const p of profiles) {
      const bits = [`${p.provider}/${p.model}`];
      if (p.reasoning) bits.push(`effort=${p.reasoning}`);
      if (p.permissionMode) bits.push(`permission=${p.permissionMode}`);
      if (p.readOnly) bits.push("read-only");
      if (p.cachePolicy) bits.push(`cache=${p.cachePolicy}`);
      lines.push(`- ${p.name}: ${bits.join(", ")}`);
    }
  }
  if (!mappings.length) {
    lines.push("Job mappings: none.");
  } else {
    lines.push(`Job mappings (${mappings.length}):`);
    for (const m of mappings) {
      const fb = m.fallbacks?.length ? ` (fallbacks: ${m.fallbacks.join(", ")})` : "";
      lines.push(`- ${m.job} -> ${m.profile}${fb}`);
    }
  }
  lines.push(`Cache policy support: ${cacheNote}`);
  if (history.length) {
    lines.push(`Recent history (${history.length}):`);
    for (const h of history) {
      lines.push(`- #${h.seq} ${h.kind} ${h.action} ${h.name} by ${h.by} at ${new Date(h.at).toISOString()}`);
    }
  }
  return lines.join("\n");
}
