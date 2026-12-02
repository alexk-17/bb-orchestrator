/**
 * Session management: the context window limit of each role's Claude Code session.
 *
 * Claude Code reads CLAUDE_CODE_AUTO_COMPACT_WINDOW as the context window it plans around: it compacts before that window
 * (less a 20 000-token buffer) is full. The variable wins over a settings-file autoCompactWindow, which was checked by
 * running Claude Code 2.1.333 with and without it (effectiveWindow 380000 from the settings file, 103000 with the variable
 * set to 123000). bb lets a plugin add variables to a provider's process (experimental_contributeEnv), so the limit follows
 * the thread's role with nothing written into a worktree.
 */

export const SESSION_ROLES = ["cos", "steward", "lead", "thread"] as const;
export type SessionRole = (typeof SESSION_ROLES)[number];

/** The variable Claude Code reads. */
export const WINDOW_ENV = "CLAUDE_CODE_AUTO_COMPACT_WINDOW";

/** Claude Code keeps 20 000 tokens back for the summary, so a window at or under it would compact on every turn. */
export const MIN_WINDOW_TOKENS = 50_000;

/** The setting that holds each role's limit. */
export const WINDOW_SETTING: Record<SessionRole, `${SessionRole}ContextWindow`> = {
  cos: "cosContextWindow",
  steward: "stewardContextWindow",
  lead: "leadContextWindow",
  thread: "threadContextWindow",
};

export type SessionLimitSettings = { [K in (typeof WINDOW_SETTING)[SessionRole]]?: number };

export type EnvEntry = { name: string; value: string; reason: string };

/**
 * A role's limit in tokens: 0 is off (Claude Code's own window), a positive number below the floor is raised to it, and
 * anything that isn't a safe integer once fractions are cut off is off, since String(1e21) is "1e+21".
 */
export function windowTokens(raw: unknown): number {
  if (typeof raw !== "number" || !(raw > 0)) return 0;
  const n = Math.floor(raw);
  return Number.isSafeInteger(n) ? Math.max(MIN_WINDOW_TOKENS, n) : 0;
}

export function anyWindowLimit(cfg: SessionLimitSettings): boolean {
  return SESSION_ROLES.some((role) => windowTokens(cfg[WINDOW_SETTING[role]]) > 0);
}

/** The role of a thread, as the plugin records it ("cos", "steward", "lead" or "thread"), or null for anything else. */
export function sessionRole(role: unknown): SessionRole | null {
  return typeof role === "string" && (SESSION_ROLES as readonly string[]).includes(role) ? (role as SessionRole) : null;
}

/** What to add to the Claude Code process of a thread with this role: nothing when its limit is off. */
export function sessionEnv(role: SessionRole | null, cfg: SessionLimitSettings): EnvEntry[] {
  if (role === null) return [];
  const tokens = windowTokens(cfg[WINDOW_SETTING[role]]);
  if (tokens === 0) return [];
  return [{ name: WINDOW_ENV, value: String(tokens), reason: `Orchestrator session management: the ${role} context window limit is ${tokens} tokens` }];
}
