import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { setTimeout as sleep } from "node:timers/promises";
import { POOL_POLL_MS } from "./lib/limits.ts";
import {
  usageScannerForPlugin,
  type ScanStatus,
  type UsageSummary,
} from "./usage-scan.ts";
import { abortable } from "./lib/abort.ts";
import { CLAUDE_PROVIDER_ID, poolForLogin, poolState, readPool, usageWindow, type CachedPool } from "./lib/pool.ts";
import { antigravityState, readAntigravity, type AntigravityState } from "./lib/antigravity.ts";

const RETRY_MAX_MS = 30 * 60_000;
const AGY_STALE_RETRY_MS = 60_000;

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
  antigravity: antigravityState,
});

export type UsageState = z.infer<typeof usageState>;
export type UsageWindow = z.infer<typeof usageWindow>;

const usageSummary = z.custom<UsageSummary>(() => true);
const scanStatus = z.custom<ScanStatus>(() => true);

export const rpcContract = defineRpcContract({
  state: { input: z.null(), output: usageState },
  refreshAntigravity: { input: z.null(), output: antigravityState },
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
  antigravity: { status: "off" },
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
      antigravity: previous.antigravity,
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
      antigravity: previous.antigravity,
    };
  }
  return { ...UNKNOWN, status: claude.status, fetchedAt };
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    antigravityEnabled: {
      type: "boolean",
      label: "Antigravity quota",
      description: "Read Antigravity quota limits via `agy usage --json`.",
      default: false,
    },
    agyPath: {
      type: "string",
      label: "Antigravity CLI path",
      description: "Path to the `agy` binary. Leave empty to find `agy` on PATH.",
      default: "",
    },
  });
  let cfg = await settings.get().catch(() => ({ antigravityEnabled: false, agyPath: "" }));

  const scanner = usageScannerForPlugin(bb);
  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let agyRun = new AbortController();
  let polling = false;
  let agyLoop: Promise<void> | null = null;
  bb.onDispose(() => {
    polling = false;
    agyRun.abort();
    lifecycle.abort();
    scanner.close();
  });

  let current = UNKNOWN;
  let cachedPool: CachedPool | null = null;
  let antigravity: AntigravityState = cfg.antigravityEnabled ? { status: "loading" } : { status: "off" };
  let agyVersion = 0;
  let complaint = "";
  let agyComplaint = "";
  let loginFlight: Promise<void> | null = null;
  let poolFlight: Promise<void> | null = null;
  let agyFlight: Promise<void> | null = null;
  let accountKey: string | null = null;
  let claudeDelay = POOL_POLL_MS;
  let agyDelay = POOL_POLL_MS;
  let agyLastTryAt = 0;

  async function readLogin(): Promise<void> {
    if (signal.aborted) return;
    let next: UsageState;
    let nextKey = accountKey;
    try {
      const usage = await abortable(bb.sdk.system.usageLimits({ providerId: CLAUDE_PROVIDER_ID, signal }), signal);
      const claude = claudeUsageOf(usage);
      next = claude
        ? toState(claude, current)
        : { ...UNKNOWN, status: "not_installed", fetchedAt: new Date().toISOString() };
      const key = (claude as { accountKey?: string | null } | null)?.accountKey;
      if (key !== undefined) nextKey = key;
      else if (next.status !== "error" || next.accountEmail !== current.accountEmail) nextKey = null;
    } catch {
      next = {
        ...current,
        status: "error",
        message: "Claude usage request failed.",
        fetchedAt: new Date().toISOString(),
      };
    }
    if (signal.aborted) return;

    const loginChanged = nextKey !== accountKey || next.planLabel !== current.planLabel ||
      next.accountEmail !== current.accountEmail;
    if (loginChanged && next.status === "error") {
      next.windows = [];
      next.okAt = null;
    }
    claudeDelay = next.status === "ok" ? POOL_POLL_MS : Math.min(claudeDelay * 2, RETRY_MAX_MS);
    const key = next.status === "ok" ? "" : next.status;
    if (key !== complaint) {
      complaint = key;
      if (key) bb.log.info(`Claude usage: ${next.status}`);
    }
    accountKey = nextKey;
    current = next;
  }

  async function refreshLogin(): Promise<void> {
    if (signal.aborted) return;
    loginFlight ??= readLogin().finally(() => { loginFlight = null; });
    await abortable(loginFlight, signal).catch((error) => {
      if (!signal.aborted) throw error;
    });
  }

  async function refreshPool(): Promise<void> {
    if (signal.aborted) return;
    poolFlight ??= readPool(bb.sdk.plugins, cachedPool, signal).then((pool) => {
      if (!signal.aborted) cachedPool = pool;
    }).finally(() => { poolFlight = null; });
    await abortable(poolFlight, signal).catch((error) => {
      if (!signal.aborted) throw error;
    });
  }

  async function readAgy(): Promise<void> {
    if (signal.aborted || !cfg.antigravityEnabled) return;
    const version = agyVersion;
    const runSignal = AbortSignal.any([signal, agyRun.signal]);
    const next = await readAntigravity({ agyPath: cfg.agyPath, signal: runSignal });
    if (signal.aborted || version !== agyVersion || !cfg.antigravityEnabled) return;
    agyLastTryAt = Date.now();
    if (next.status === "unavailable") {
      const previousSnapshot =
        antigravity.status === "ok"
          ? { readAt: antigravity.readAt, groups: antigravity.groups }
          : antigravity.status === "unavailable"
            ? antigravity.snapshot
            : null;
      antigravity = { status: "unavailable", snapshot: previousSnapshot };
    } else {
      antigravity = next;
    }
    agyDelay = next.status === "ok" ? POOL_POLL_MS : Math.min(agyDelay * 2, RETRY_MAX_MS);
    const key = next.status === "ok" ? "" : next.status;
    if (key !== agyComplaint) {
      agyComplaint = key;
      if (key) bb.log.info(`Antigravity usage: ${next.status}`);
    }
  }

  async function refreshAntigravity(): Promise<void> {
    if (signal.aborted || !cfg.antigravityEnabled) return;
    const flight = (agyFlight ??= readAgy().finally(() => {
      if (agyFlight === flight) agyFlight = null;
    }));
    await abortable(flight, signal).catch((error) => {
      if (!signal.aborted) throw error;
    });
  }

  function startAgyLoop(): void {
    if (!polling || !cfg.antigravityEnabled || signal.aborted) return;
    const run = agyRun;
    const loopSignal = AbortSignal.any([signal, run.signal]);
    const loop = (async () => {
      while (!loopSignal.aborted) {
        await refreshAntigravity().catch(() => {});
        if (loopSignal.aborted) return;
        await sleep(agyDelay, undefined, { signal: loopSignal }).catch((error) => {
          if (!loopSignal.aborted) throw error;
        });
      }
    })().finally(() => {
      if (agyLoop === loop) agyLoop = null;
    });
    agyLoop = loop;
  }

  settings.onChange((next) => {
    const changed = next.antigravityEnabled !== cfg.antigravityEnabled || next.agyPath !== cfg.agyPath;
    cfg = next;
    if (!changed) return;
    agyVersion++;
    agyRun.abort();
    agyRun = new AbortController();
    agyFlight = null;
    agyDelay = POOL_POLL_MS;
    agyLastTryAt = 0;
    agyComplaint = "";
    if (!cfg.antigravityEnabled) {
      antigravity = { status: "off" };
      return;
    }
    antigravity = { status: "loading" };
    if (polling) startAgyLoop();
    else void refreshAntigravity().catch(() => {});
  });

  async function poll(refresh: () => Promise<void>, delay: () => number): Promise<void> {
    while (!signal.aborted) {
      await refresh();
      if (signal.aborted) return;
      await sleep(delay(), undefined, { signal }).catch((error) => {
        if (!signal.aborted) throw error;
      });
    }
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
    state: async () => {
      if (current.fetchedAt === null) void refreshLogin();
      if (cachedPool === null) await refreshPool();
      const shouldRefreshAgy =
        cfg.antigravityEnabled &&
        (antigravity.status === "loading" ||
          (antigravity.status === "unavailable" && Date.now() - agyLastTryAt >= AGY_STALE_RETRY_MS));
      if (shouldRefreshAgy) {
        void refreshAntigravity().catch(() => {});
      }
      return {
        ...current,
        pool: poolForLogin(cachedPool, { accountKey, planLabel: current.planLabel }),
        antigravity,
      };
    },
    refreshAntigravity: async (): Promise<AntigravityState> => {
      if (!cfg.antigravityEnabled) return { status: "off" };
      await refreshAntigravity();
      return antigravity;
    },
    usage: ({ window }) => summaryFor(window),
    scanStatus: () => scanner.status(),
  });

  bb.background.service("usage-scan", {
    start: (signal) => scanner.runForever(signal, SCAN_MS),
  });

  bb.background.service("poll", {
    async start(stopSignal) {
      const stop = () => {
        polling = false;
        agyRun.abort(stopSignal.reason);
        lifecycle.abort(stopSignal.reason);
      };
      stopSignal.addEventListener("abort", stop, { once: true });
      if (stopSignal.aborted) stop();
      else {
        polling = true;
        startAgyLoop();
      }
      try {
        await Promise.all([
          poll(refreshLogin, () => claudeDelay),
          poll(refreshPool, () => POOL_POLL_MS),
        ]);
        if (agyLoop) await agyLoop;
      } finally {
        polling = false;
        stopSignal.removeEventListener("abort", stop);
      }
    },
  });
}
