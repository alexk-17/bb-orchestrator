import { resetShort, routingOrder } from "./limits.ts";
import type { PoolAccount, PoolProvider, PoolSnapshot } from "./pool";

type QuotaWindow = PoolAccount["limitWindows"][number];

function active(resetAt: number | null | undefined, now: Date): boolean {
  return resetAt == null || resetAt > now.getTime();
}

function refused(window: QuotaWindow): boolean {
  return window.status === null ? (window.utilization ?? 0) >= 1 : window.status.toLowerCase() === "rejected";
}

function exhausted(account: PoolAccount, now: Date): boolean {
  return account.status === "exhausted" ||
    account.limitWindows.some((window) => active(window.resetAt, now) && refused(window));
}

function restricted(account: PoolAccount, now: Date): boolean {
  return !!account.usageRestriction && active(account.usageRestriction.resetAt, now);
}

function ready(account: PoolAccount, now: Date): boolean {
  return account.enabled && account.status === "ready" && !restricted(account, now) && !exhausted(account, now);
}

function onExtraUsage(account: PoolAccount, now: Date): boolean {
  return account.enabled && (account.status === "ready" || account.status === "exhausted") &&
    !account.usageRestriction && account.extraUsage?.status === "allowed" && exhausted(account, now);
}

export function routingAccount(
  accounts: readonly PoolAccount[],
  routingEnabled: boolean,
  config: PoolSnapshot["config"],
  now: Date,
): PoolAccount | undefined {
  if (!routingEnabled) return undefined;
  const ordered = routingOrder(accounts).filter((account) => !account.usageStale);
  const candidates = ordered.filter((account) => ready(account, now));
  if (!candidates.length) return ordered.find((account) => onExtraUsage(account, now));
  if (config.selectionMode === "sequential") {
    // The pool cursor is private, so recent use stands in for its current position.
    return candidates.reduce((latest, row) =>
      (row.lastUsedAt ?? -1) > (latest.lastUsedAt ?? -1) ? row : latest);
  }
  return candidates.find((row) => row.limitWindows
    .filter((window) => (window.windowMinutes === 300 || window.windowMinutes === 10_080) && active(window.resetAt, now))
    .every((window) => window.utilization === null || window.utilization < config.switchThreshold)) ?? candidates[0];
}

export function rowWindows(
  account: PoolAccount,
  routing: boolean,
  now: Date,
  loginWindows?: NonNullable<PoolAccount["windows"]>,
): NonNullable<PoolAccount["windows"]> {
  const windows = account.windows ?? [];
  if (account.current) return loginWindows ?? windows;
  if (routing) return windows;
  if (!ready(account, now) || !windows.length) return [];
  const tightest = windows.reduce((first, next) =>
    next.usedPercent > first.usedPercent ? next : first);
  return [tightest];
}

function backAt(account: PoolAccount, now: Date): number | null {
  if (!account.enabled || account.status === "disabled") return null;
  const future = (ms: number | null | undefined) => ms != null && ms > now.getTime() ? ms : null;
  if (restricted(account, now)) return future(account.usageRestriction?.resetAt);
  if (account.status === "held") return future(account.heldUntil);
  if (!exhausted(account, now)) return null;
  const resets = account.limitWindows.filter((window) => active(window.resetAt, now) && refused(window));
  if (!resets.length || resets.some((window) => window.resetAt === null)) return null;
  return Math.max(...resets.map((window) => window.resetAt ?? 0));
}

function backText(ms: number | null, now: Date): string {
  return ms === null ? "" : ` · ${resetShort(new Date(ms).toISOString(), now).replace("resets ", "back ")}`;
}

export function accountState(account: PoolAccount, now: Date) {
  const back = backText(backAt(account, now), now);
  if (!account.enabled || account.status === "disabled") {
    return { text: "disabled", tone: "normal", detail: null } as const;
  }
  if (account.usageRestriction && restricted(account, now)) {
    return { text: `restricted${back}`, tone: "danger", detail: account.usageRestriction.reason } as const;
  }
  if (account.status === "held") {
    return { text: `held${back}`, tone: "warn", detail: null } as const;
  }
  if (account.status === "error") {
    const signedOut = /sign[ -]?in|signed[ -]?out|log[ -]?in|unauthenticated|not authenticated|(?:auth|session|credential|token).*expired|refresh token|invalid_grant/i
      .test(account.error ?? "");
    return signedOut
      ? { text: "signed out", tone: "danger", detail: "Sign in again in Account Pooler" } as const
      : { text: "error", tone: "danger", detail: "Could not read this account" } as const;
  }
  if (exhausted(account, now)) {
    const detail = !onExtraUsage(account, now) ? null
      : account.provider === "codex" ? "still serving on credits" : "still serving on extra usage";
    return { text: `exhausted${back}`, tone: "danger", detail } as const;
  }
  return { text: ready(account, now) ? "ready" : "status unavailable", tone: "normal", detail: null } as const;
}

export function providerState(
  accounts: PoolAccount[],
  provider: PoolProvider,
  routingEnabled: boolean,
  now: Date,
) {
  if (!accounts.length) return { text: "", tone: "normal" } as const;
  if (!routingEnabled) return { text: "pool routing off", tone: "normal" } as const;
  const available = accounts.filter((account) => ready(account, now)).length;
  if (available) return { text: `${available} of ${accounts.length} available`, tone: "normal" } as const;
  if (accounts.some((account) => onExtraUsage(account, now))) {
    return { text: provider === "codex" ? "credits only" : "extra usage only", tone: "warn" } as const;
  }
  const earliest = Math.min(...accounts.map((account) => backAt(account, now) ?? Infinity));
  const back = backText(Number.isFinite(earliest) ? earliest : null, now);
  return { text: `none available${back}`, tone: "danger" } as const;
}
