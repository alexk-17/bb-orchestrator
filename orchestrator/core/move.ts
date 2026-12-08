// Moving the CoS or a lead to a fresh thread: the pure parts. The server spawns, re-parents and stops.
import { readdirSync, realpathSync, statSync } from "node:fs";
import { join, sep } from "node:path";

export const HANDOFF_FRESH_MS = 24 * 3_600_000;
const HANDOFF_NAME = /^handoff-[^/]*\.md$/;

/** bb's thread states in which a turn is running or about to: a move then waits for idle. */
export const MID_TURN: readonly string[] = ["active", "starting", "pending", "stopping"];

/**
 * The newest handoff-<UTC date>.md at the root of `folder` changed at or after `notBefore`, as its realpath, or null. A
 * symlink that leads out of the folder doesn't count: the successor is told to read this file first.
 */
export function freshHandoff(folder: string, notBefore: number): string | null {
  const root = realpathSync(folder);
  let best: { path: string; at: number } | null = null;
  for (const name of readdirSync(root)) {
    if (!HANDOFF_NAME.test(name)) continue;
    let real: string;
    let at: number;
    try {
      real = realpathSync(join(root, name));
      const st = statSync(real);
      if (!st.isFile()) continue;
      at = st.mtimeMs;
    } catch {
      continue;
    }
    if (!real.startsWith(root + sep) || at < notBefore) continue;
    if (!best || at > best.at) best = { path: real, at };
  }
  return best?.path ?? null;
}

/** The successor's first prompt: the role's brief, then the one thing to do before anything else. */
export const movePrompt = (brief: string, handoff: string): string => `${brief.trimEnd()}\n\nRead ${handoff} before anything else.\n`;

/** An archived project's lead coming back: its brief, then its newest handoff file, of any age. */
export function restorePrompt(brief: string, folder: string): string {
  const handoff = freshHandoff(folder, 0);
  return handoff ? movePrompt(brief, handoff) : `${brief.trimEnd()}\n\nYour project was archived and is back. No handoff-*.md is in ${folder}: read PROJECT.md first.\n`;
}

type Selection = { provider: string; model: string; reasoning: string };

/**
 * A configured provider wins: when it differs from the old thread's (say Codex hit its cap and config moved the lead to
 * Claude), the successor takes the configured provider, model and reasoning. On the same provider, or with none
 * configured, it keeps the model and reasoning the old thread ran, and config fills only what can't be read: all of it
 * without an old provider, and model or reasoning on the configured provider. On an unconfigured provider an unread
 * model or reasoning is left empty, so that provider's default applies.
 */
export function moveSelection(oldProvider: string | null | undefined, ran: { model?: string | null; reasoningLevel?: string | null } | null, fallback: Selection): Selection {
  if (!oldProvider || (fallback.provider && oldProvider !== fallback.provider)) return fallback;
  const same = oldProvider === fallback.provider;
  return { provider: oldProvider, model: ran?.model || (same ? fallback.model : ""), reasoning: ran?.reasoningLevel || (same ? fallback.reasoning : "") };
}
