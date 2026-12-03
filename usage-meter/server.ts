import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  usageScannerForPlugin,
  type ScanStatus,
  type UsageSummary,
} from "./usage-scan";
import { CLAUDE_PROVIDER_ID, poolState, readPool, usageWindow } from "./lib/pool";

const POLL_MS = 5 * 60_000;
const RETRY_MAX_MS = 30 * 60_000;

const SCAN_MS = 60_000;
const TOP_ROWS = 12;
const SUMMARY_TTL_MS = 3_000;
const WINDOW_MS: Record<"day" | "week", number> = {
  day: 24 * 60 * 60_000,
  week: 7 * 24 * 60 * 60_000,
};

type UsageLimits = Awaited<
  ReturnType<BbPluginApi["sdk"]["system"]["usageLimits"]>
>;
type ClaudeUsage = UsageLimits[string];

const LEGACY_CLAUDE_KEY = "claudeCode";

function claudeUsageOf(usage: UsageLimits): ClaudeUsage | null {
  const byProvider = usage as Record<string, ClaudeUsage | undefined>;
  return byProvider[CLAUDE_PROVIDER_ID] ?? byProvider[LEGACY_CLAUDE_KEY] ?? null;
}

const usageState = z.object({
  status: z.enum([
    "ok",
    "not_installed",
    "unauthenticated",
    "expired",
    "error",
    "unknown",
  ]),
  planLabel: z.string().nullable(),
  accountEmail: z.string().nullable(),
  windows: z.array(usageWindow),
  message: z.string().nullable(),
  fetchedAt: z.string().nullable(),
  okAt: z.string().nullable(),
  pool: poolState,
});

export type UsageState = z.infer<typeof usageState>;
export type UsageWindow = z.infer<typeof usageWindow>;

const usageSummary = z.custom<UsageSummary>(() => true);
const scanStatus = z.custom<ScanStatus>(() => true);

export const rpcContract = defineRpcContract({
  state: { input: z.null(), output: usageState },
  usage: {
    input: z.object({ window: z.enum(["day", "week"]) }),
    output: usageSummary,
  },
  scanStatus: { input: z.null(), output: scanStatus },
});

const UNKNOWN: UsageState = {
  status: "unknown",
  planLabel: null,
  accountEmail: null,
  windows: [],
  message: null,
  fetchedAt: null,
  okAt: null,
  pool: { status: "unavailable", snapshot: null },
};

function toState(claude: ClaudeUsage, previous: UsageState): UsageState {
  const fetchedAt = new Date().toISOString();
  if (claude.status === "ok") {
    return {
      status: "ok",
      planLabel: claude.planLabel,
      accountEmail: claude.accountEmail,
      windows: claude.windows.map((window) => ({
        label: window.label,
        usedPercent: window.usedPercent,
        resetsAt: window.resetsAt,
      })),
      message: null,
      fetchedAt,
      okAt: fetchedAt,
      pool: previous.pool,
    };
  }
  if (claude.status === "error") {
    return {
      status: "error",
      planLabel: claude.planLabel ?? previous.planLabel,
      accountEmail: claude.accountEmail ?? previous.accountEmail,
      windows: previous.windows,
      message: claude.message,
      fetchedAt,
      okAt: previous.okAt,
      pool: previous.pool,
    };
  }
  return { ...UNKNOWN, status: claude.status, fetchedAt };
}

export default async function plugin(bb: BbPluginApi) {
  const scanner = usageScannerForPlugin(bb);
  bb.onDispose(() => scanner.close());

  let current: UsageState = UNKNOWN;
  let complaint = "";
  let inFlight: Promise<UsageState> | null = null;

  let accountKey: string | null = null;

  async function refresh(signal?: AbortSignal): Promise<UsageState> {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      let next: UsageState;
      let nextKey = accountKey;
      try {
        const usage = await bb.sdk.system.usageLimits({
          providerId: CLAUDE_PROVIDER_ID,
          ...(signal ? { signal } : {}),
        });
        const claude = claudeUsageOf(usage);
        next = claude
          ? toState(claude, current)
          : { ...UNKNOWN, status: "not_installed", fetchedAt: new Date().toISOString() };
        const key = (claude as { accountKey?: string | null } | null)?.accountKey;
        if (key !== undefined) nextKey = key;
        else if (next.status !== "error" || next.accountEmail !== current.accountEmail) nextKey = null;
      } catch (error) {
        next = {
          ...current,
          status: "error",
          message: error instanceof Error ? error.message : String(error),
          fetchedAt: new Date().toISOString(),
        };
      }
      if (signal?.aborted) return current;

      const loginChanged = nextKey !== accountKey || next.planLabel !== current.planLabel ||
        next.accountEmail !== current.accountEmail;
      if (loginChanged && next.status === "error") {
        next.windows = [];
        next.okAt = null;
      }
      next.pool = await readPool(bb.sdk.plugins, {
        accountKey: nextKey,
        planLabel: next.planLabel,
      }, current.pool, loginChanged);
      if (signal?.aborted) return current;

      const key = next.status === "ok" ? "" : `${next.status}:${next.message ?? ""}`;
      if (key !== complaint) {
        complaint = key;
        if (key) bb.log.info(`claude code: ${next.status}${next.message ? ` — ${next.message}` : ""}`);
      }
      accountKey = nextKey;
      current = next;
      return current;
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  const summaries = new Map<"day" | "week", { at: number; value: UsageSummary }>();
  function summaryFor(window: "day" | "week"): UsageSummary {
    const to = Date.now();
    const cached = summaries.get(window);
    if (cached && to - cached.at < SUMMARY_TTL_MS) return cached.value;
    const value = scanner.summary({ from: to - WINDOW_MS[window], to, topN: TOP_ROWS });
    summaries.set(window, { at: to, value });
    return value;
  }

  bb.rpc.register(rpcContract, {
    state: async () => (current.fetchedAt === null ? refresh() : current),
    usage: ({ window }) => summaryFor(window),
    scanStatus: () => scanner.status(),
  });

  bb.background.service("usage-scan", {
    start: (signal) => scanner.runForever(signal, SCAN_MS),
  });

  bb.background.service("poll", {
    async start(signal) {
      let delay = POLL_MS;
      while (!signal.aborted) {
        const next = await refresh(signal);
        if (signal.aborted) break;
        delay = next.status === "ok" ? POLL_MS : Math.min(delay * 2, RETRY_MAX_MS);
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", done);
            resolve();
          };
          const timer = setTimeout(done, delay);
          signal.addEventListener("abort", done, { once: true });
        });
      }
    },
  });
}
