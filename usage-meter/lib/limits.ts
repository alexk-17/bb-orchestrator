import type { UsageState, UsageWindow } from "../server";

export const POOL_POLL_MS = 5 * 60_000;

export const PLUGIN_ID = "usage-meter";
export const PANEL_PATH = "usage";
export const PANEL_URL = `/plugins/${PLUGIN_ID}/${PANEL_PATH}`;

export const SESSION_LABEL = "Current session";
export const WEEKLY_LABEL = "Weekly limit";

export function labelKey(label: string): string {
  return label.trim().toLowerCase();
}

export function ringOf(label: string): "outer" | "inner" | null {
  const key = labelKey(label);
  if (key === labelKey(SESSION_LABEL)) return "outer";
  if (key === labelKey(WEEKLY_LABEL)) return "inner";
  return null;
}

export const WARN = 60;
export const DANGER = 85;

export type Tone = "normal" | "warn" | "danger";

export function toneOf(percent: number | null): Tone {
  if (percent === null || !Number.isFinite(percent)) return "normal";
  const shown = Math.round(percent);
  if (shown >= DANGER) return "danger";
  if (shown >= WARN) return "warn";
  return "normal";
}

export const SHORT_LABEL: Record<string, string> = {
  [labelKey(SESSION_LABEL)]: "Session",
  [labelKey(WEEKLY_LABEL)]: "Week",
  "five-hour limit": "Session",
  "30 day limit": "30 days",
  "weekly · fable": "Fable",
};

export function percentOf(limit: UsageWindow | null): number | null {
  if (!limit || !Number.isFinite(limit.usedPercent)) return null;
  return Math.min(100, Math.max(0, limit.usedPercent));
}

export function hasFigures(state: UsageState | null): state is UsageState {
  if (!state || state.windows.length === 0) return false;
  return state.status === "ok" || state.status === "error";
}

export function findWindow(
  state: UsageState | null,
  label: string,
): UsageWindow | null {
  if (!hasFigures(state)) return null;
  const wanted = labelKey(label);
  return state.windows.find((w) => labelKey(w.label) === wanted) ?? null;
}

export function extraMax(state: UsageState | null): number | null {
  if (!hasFigures(state)) return null;
  let top: number | null = null;
  for (const limit of state.windows) {
    if (ringOf(limit.label) !== null) continue;
    const percent = percentOf(limit);
    if (percent !== null && (top === null || percent > top)) top = percent;
  }
  return top;
}

const TIME_FORMAT = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
});
const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
});

export function isToday(at: Date): boolean {
  const now = new Date();
  return (
    at.getFullYear() === now.getFullYear() &&
    at.getMonth() === now.getMonth() &&
    at.getDate() === now.getDate()
  );
}

export function dayText(at: Date): string {
  return DATE_FORMAT.format(at).replace(/\.$/, "");
}

export function resetText(iso: string | null): string {
  if (!iso) return "";
  const exact = new Date(iso);
  if (Number.isNaN(exact.getTime())) return "";
  const at = new Date(Math.round(exact.getTime() / 60_000) * 60_000);
  const time = TIME_FORMAT.format(at);
  return isToday(at) ? `resets at ${time}` : `resets ${dayText(at)} at ${time}`;
}

const WEEKDAY_FORMAT = new Intl.DateTimeFormat("en-GB", { weekday: "short" });
const DAY_MS = 86_400_000;

function dayStart(at: Date): number {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
}

export function resetShort(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "";
  const exact = new Date(iso);
  if (Number.isNaN(exact.getTime())) return "";
  const at = new Date(Math.round(exact.getTime() / 60_000) * 60_000);
  const time = TIME_FORMAT.format(at);
  const days = Math.round((dayStart(at) - dayStart(now)) / DAY_MS);
  if (days === 0) return `resets ${time}`;
  if (days > 0 && days < 7) return `resets ${WEEKDAY_FORMAT.format(at)} ${time}`;
  return `resets ${dayText(at)} ${time}`;
}

export interface Bar {
  label: string;
  title: string;
  percent: number;
  tone: Tone;
  reset: string;
}

export function barOf(limit: UsageWindow, now: Date = new Date()): Bar {
  const percent = Math.round(percentOf(limit) ?? 0);
  return {
    label: SHORT_LABEL[labelKey(limit.label)] ?? limit.label,
    title: limit.label,
    percent,
    tone: toneOf(percent),
    reset: resetShort(limit.resetsAt, now),
  };
}

export interface Routed {
  enabled: boolean;
  priority: number | null;
}

export function routingOrder<T extends Routed>(accounts: readonly T[]): T[] {
  const rank = (p: number | null) => (p === null ? Number.POSITIVE_INFINITY : p);
  return accounts
    .map((account, index) => ({ account, index }))
    .sort(
      (a, b) =>
        Number(!a.account.enabled) - Number(!b.account.enabled) ||
        rank(a.account.priority) - rank(b.account.priority) ||
        a.index - b.index,
    )
    .map(({ account }) => account);
}

export function ageText(iso: string | null, subject = "Figures"): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return isToday(at)
    ? `${subject} as of ${TIME_FORMAT.format(at)}`
    : `${subject} from ${dayText(at)}, ${TIME_FORMAT.format(at)}`;
}

const PROVIDER_REASONS: Array<[RegExp, string]> = [
  [
    /rate limit/i,
    "Claude is rate limiting requests, the figures will catch up later",
  ],
  [/timed out|timeout|ETIMEDOUT/i, "Claude Code did not answer in time"],
  [
    /ENOTFOUND|ECONNREFUSED|ECONNRESET|fetch failed|network/i,
    "No connection to Claude",
  ],
];

export function reasonText(message: string | null): string | null {
  if (!message) return null;
  for (const [pattern, text] of PROVIDER_REASONS) {
    if (pattern.test(message)) return text;
  }
  return null;
}

export interface Line {
  text: string;
  title: string | null;
}

export function statusLine(state: UsageState | null): Line {
  if (!state || state.status === "unknown") {
    return { text: "Loading limits…", title: null };
  }
  switch (state.status) {
    case "not_installed":
      return { text: "Claude Code is not installed", title: null };
    case "unauthenticated":
      return { text: "Claude Code is not signed in", title: null };
    case "expired":
      return { text: "The Claude Code session has expired, sign in again", title: null };
    case "error": {
      const reason = reasonText(state.message);
      return reason
        ? { text: `Could not read the limits: ${reason}`, title: null }
        : { text: "Could not read the limits", title: state.message };
    }
    default:
      return { text: "Limits are not reported", title: null };
  }
}

export function staleLine(state: UsageState): Line {
  const reason = reasonText(state.message);
  const age = ageText(state.okAt);
  const failure = reason ? `refresh failed: ${reason}` : "refresh failed";
  return {
    text: age ? `${age} · ${failure}` : `${failure[0].toUpperCase()}${failure.slice(1)}`,
    title: reason ? null : state.message,
  };
}
