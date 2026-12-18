// One shared pause for the PR feedback pass's GitHub reads (core/pr-feedback.ts, opt-in). GitHub answers a rate-limited
// call with a failure; nothing is read again until the pause ends, and every fact the pass already knew stays as it
// was (no reading, no event, no forgetting), so lifting the pause resumes where it stopped.
//
// The pause is bounded on evidence, not guessed: fifteen minutes when GitHub first refuses, then a doubling for a
// refusal that follows closely (GitHub is still refusing), never longer than GitHub's own hourly window, and cleared by
// a read that answers. Memory only: a reload starts without a pause and finds the limit again with one call.

/** The first pause, when GitHub refuses a read. */
export const PAUSE_FIRST_MS = 15 * 60_000;
/** No pause is believed longer than GitHub's hourly limit window. */
export const PAUSE_MAX_MS = 60 * 60_000;

export interface GhPause {
  /** When the pause ends (epoch ms), or null when not paused. A pause whose time has come ends here, once. */
  until(): number | null;
  active(): boolean;
  /** GitHub refused a read for its rate limit: start the pause (or keep the one running). Returns when it now ends. */
  trip(message?: string): number;
  /** A read was answered: no pause is needed, and the next refusal starts short again. */
  ok(): void;
  /** The current pause in words ("15 min"), for the log line; null when not paused. */
  words(): string | null;
}

export function createGhPause(opts: { now: () => number; log?: (m: string) => void }): GhPause {
  const now = opts.now;
  let pausedUntil: number | null = null;
  let length = 0;
  /** How many refusals in a row: the next pause doubles while GitHub keeps refusing. */
  let refusals = 0;

  const until = (): number | null => {
    if (pausedUntil !== null && now() >= pausedUntil) {
      pausedUntil = null;
      length = 0;
      opts.log?.("pr feedback: GitHub's limit pause ended; its reads resume");
    }
    return pausedUntil;
  };

  return {
    until,
    active: () => until() !== null,
    trip: (message) => {
      const t = now();
      if (pausedUntil !== null) return pausedUntil; // already paused: one pause, not an extension per caller
      refusals = Math.min(4, refusals + 1);
      const retryAfter = Number(/retry-after:\s*(\d+)/i.exec(message ?? "")?.[1]) * 1000;
      const resetIn = Number(/x-ratelimit-reset:\s*(\d+)/i.exec(message ?? "")?.[1]) * 1000 - t;
      const evidence = Math.max(retryAfter || 0, resetIn || 0);
      length = Math.min(PAUSE_MAX_MS, evidence > 0 ? evidence : PAUSE_FIRST_MS * 2 ** (refusals - 1));
      pausedUntil = t + length;
      opts.log?.(`pr feedback: GitHub's rate limit refused a read; its reads are paused for ${Math.round(length / 60_000)} min`);
      return pausedUntil;
    },
    ok: () => {
      refusals = 0;
    },
    words: () => {
      const u = until();
      return u === null ? null : `${Math.round(length / 60_000)} min`;
    },
  };
}
