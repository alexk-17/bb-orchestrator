import { spawn } from "node:child_process";
import { z } from "zod";
import { usageWindow, type PoolAccount } from "./pool.ts";

export const AGY_READ_MS = 15_000;
const AGY_MAX_BUFFER = 1024 * 1024;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const PERCENT_RE = /^(\d+(?:\.\d+)?)%$/;

export const antigravityGroup = z.object({
  name: z.string(),
  windows: z.array(usageWindow),
});

export const antigravitySnapshot = z.object({
  readAt: z.string(),
  groups: z.array(antigravityGroup),
});

export const antigravityState = z.discriminatedUnion("status", [
  z.object({ status: z.literal("off") }),
  z.object({ status: z.literal("loading") }),
  z.object({ status: z.literal("unavailable"), snapshot: antigravitySnapshot.nullable() }),
  z.object({
    status: z.literal("ok"),
    readAt: z.string(),
    groups: z.array(antigravityGroup),
  }),
]);

export type AntigravityGroup = z.infer<typeof antigravityGroup>;
export type AntigravitySnapshot = z.infer<typeof antigravitySnapshot>;
export type AntigravityState = z.infer<typeof antigravityState>;
type UsageWindow = NonNullable<PoolAccount["windows"]>[number];
type WindowKind = "5h" | "weekly";

const WINDOW_LABEL: Record<WindowKind, string> = {
  "5h": "Five-hour limit",
  weekly: "Weekly limit",
};

const WINDOW_ORDER: readonly WindowKind[] = ["5h", "weekly"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseIsoTimestamp(value: unknown): string | null | undefined {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!ISO_TIMESTAMP.test(trimmed) || Number.isNaN(Date.parse(trimmed))) return undefined;
  return trimmed;
}

function orderWindows(byKind: Map<WindowKind, UsageWindow>): UsageWindow[] {
  const ordered: UsageWindow[] = [];
  for (const kind of WINDOW_ORDER) {
    const window = byKind.get(kind);
    if (window) ordered.push(window);
  }
  return ordered;
}

function parseStructuredGroups(rawGroups: unknown): AntigravityGroup[] | null {
  if (!Array.isArray(rawGroups) || rawGroups.length === 0) return null;
  const groups: AntigravityGroup[] = [];
  const seenGroups = new Set<string>();
  for (const item of rawGroups) {
    if (!isRecord(item) || typeof item.name !== "string") return null;
    const name = item.name.trim();
    if (!name || seenGroups.has(name)) return null;
    seenGroups.add(name);
    if (!Array.isArray(item.buckets) || item.buckets.length === 0) return null;
    const byKind = new Map<WindowKind, UsageWindow>();
    for (const bucket of item.buckets) {
      if (!isRecord(bucket)) return null;
      if (bucket.window !== "5h" && bucket.window !== "weekly") return null;
      if (byKind.has(bucket.window)) return null;
      const remaining = bucket.remaining_fraction;
      if (typeof remaining !== "number" || !Number.isFinite(remaining) || remaining < 0 || remaining > 1) {
        return null;
      }
      const resetsAt = parseIsoTimestamp(bucket.reset_time);
      if (resetsAt === undefined) return null;
      // agy reports remaining quota; usage-meter bars and toneOf measure percent used.
      const usedPercent = Math.min(100, Math.max(0, (1 - remaining) * 100));
      byKind.set(bucket.window, { label: WINDOW_LABEL[bucket.window], usedPercent, resetsAt });
    }
    groups.push({ name, windows: orderWindows(byKind) });
  }
  return groups;
}

function parseTsvResponse(response: string): AntigravityGroup[] | null {
  const lines = response
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return null;

  const byGroup = new Map<string, Map<WindowKind, UsageWindow>>();
  for (const line of lines) {
    const cols = line.split("\t");
    if (cols.length !== 3 && cols.length !== 4) return null;
    const name = cols[0]!.trim();
    if (!name) return null;
    const labelCol = cols[1]!.trim().toLowerCase();
    let kind: WindowKind;
    if (labelCol === "five hour limit remaining" || labelCol === "five-hour limit remaining") {
      kind = "5h";
    } else if (labelCol === "weekly limit remaining") {
      kind = "weekly";
    } else {
      return null;
    }
    const pctMatch = PERCENT_RE.exec(cols[2]!.trim());
    if (!pctMatch) return null;
    const remaining = Number(pctMatch[1]);
    if (!Number.isFinite(remaining) || remaining < 0 || remaining > 100) return null;
    const resetsAt = parseIsoTimestamp(cols[3] ?? "");
    if (resetsAt === undefined) return null;
    let groupWindows = byGroup.get(name);
    if (!groupWindows) {
      groupWindows = new Map<WindowKind, UsageWindow>();
      byGroup.set(name, groupWindows);
    }
    if (groupWindows.has(kind)) return null;
    const usedPercent = Math.min(100, Math.max(0, 100 - remaining));
    groupWindows.set(kind, { label: WINDOW_LABEL[kind], usedPercent, resetsAt });
  }

  return Array.from(byGroup, ([name, windows]) => ({ name, windows: orderWindows(windows) }));
}

export function parseAntigravityUsage(raw: string): AntigravityGroup[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.status !== "SUCCESS") return null;
  if (parsed.command !== undefined) {
    if (!isRecord(parsed.command) || parsed.command.name !== "usage") return null;
    const data = parsed.command.data;
    if (isRecord(data) && data.groups !== undefined) {
      const groups = parseStructuredGroups(data.groups);
      if (groups) return groups;
    }
  }
  if (typeof parsed.response === "string") {
    return parseTsvResponse(parsed.response);
  }
  return null;
}

function runAgyCommand(
  binary: string,
  signal: AbortSignal,
  env: NodeJS.ProcessEnv | undefined,
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error("aborted"));
      return;
    }
    const detached = process.platform !== "win32";
    // Fixed argv and no shell; detached process group lets abort/timeout SIGKILL forked helpers too.
    const child = spawn(binary, ["usage", "--json"], {
      stdio: ["ignore", "pipe", "ignore"],
      detached,
      env,
    });
    let settled = false;
    let bytes = 0;
    const chunks: Buffer[] = [];

    const killGroup = () => {
      if (child.pid === undefined) return;
      try {
        if (detached) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {}
      }
    };

    const finish = (err: unknown, stdout?: string) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      child.stdout?.destroy();
      if (err !== null) reject(err);
      else resolve(stdout ?? "");
    };

    const onAbort = () => {
      killGroup();
      finish(signal.reason ?? new Error("aborted"));
    };

    signal.addEventListener("abort", onAbort, { once: true });

    child.on("error", (err) => {
      finish(err);
    });

    child.stdout?.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > AGY_MAX_BUFFER) {
        killGroup();
        finish(new Error("maxBuffer exceeded"));
        return;
      }
      chunks.push(chunk);
    });

    child.on("close", (code) => {
      if (code === 0) finish(null, Buffer.concat(chunks).toString("utf8"));
      else finish(new Error(`agy exited with code ${code}`));
    });
  });
}

export async function readAntigravity(options: {
  agyPath: string;
  signal: AbortSignal;
  now?: () => Date;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}): Promise<AntigravityState> {
  try {
    const { agyPath, signal, now = () => new Date(), timeoutMs = AGY_READ_MS, env } = options;
    if (signal.aborted) return { status: "unavailable", snapshot: null };
    const binary = typeof agyPath === "string" && agyPath.trim() ? agyPath.trim() : "agy";
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const stdout = await runAgyCommand(binary, deadline, env);
    if (signal.aborted) return { status: "unavailable", snapshot: null };
    const groups = parseAntigravityUsage(stdout);
    if (!groups) return { status: "unavailable", snapshot: null };
    return { status: "ok", readAt: now().toISOString(), groups };
  } catch {
    return { status: "unavailable", snapshot: null };
  }
}
