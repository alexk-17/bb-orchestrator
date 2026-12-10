function isNotFound(err: unknown): boolean {
  if (!err || typeof err !== "object") return typeof err === "string" && /not[_ ]found/i.test(err);
  const e = err as { code?: unknown; status?: unknown; kind?: unknown; message?: unknown; body?: { code?: unknown; error?: { code?: unknown } } };
  const code = typeof e.code === "string" ? e.code : typeof e.kind === "string" ? e.kind : typeof e.body?.code === "string" ? e.body.code : typeof e.body?.error?.code === "string" ? e.body.error.code : "";
  if (e.status === 404 || /not[_ ]found/i.test(code)) return true;
  return typeof e.message === "string" && /\bnot[_ ]found\b|not found/i.test(e.message);
}

type Kept = { value: Promise<unknown>; until: number | null };

export class ReadCache {
  #gen = 0;
  readonly #kept = new Map<string, Kept>();
  readonly #last = new Map<string, unknown>();
  readonly #flight = new Map<string, { gen: number; value: Promise<unknown> }>();

  readonly ttlMs: number;
  private readonly now: () => number;

  constructor(ttlMs: number, now: () => number) {
    this.ttlMs = ttlMs;
    this.now = now;
  }

  /** Bumped by every change a read could see; a computation is joined only while it is unchanged. */
  get generation(): number {
    return this.#gen;
  }

  /** Something the reads see changed (a database write). */
  bump(): void {
    this.#gen++;
  }

  thread<T>(threadId: string, what: string, load: () => Promise<T>): Promise<T> {
    const key = `${threadId}\u0000${what}`;
    const hit = this.#kept.get(key);
    if (hit && (hit.until === null || hit.until > this.now())) return hit.value as Promise<T>;
    const entry: Kept = { value: load(), until: null };
    this.#kept.set(key, entry);
    entry.value.then(
      (value) => {
        if (this.#kept.get(key) === entry) {
          entry.until = this.now() + this.ttlMs;
          this.#last.set(key, value);
        }
      },
      () => {
        if (this.#kept.get(key) === entry) this.#kept.delete(key);
      },
    );
    return entry.value as Promise<T>;
  }

  async lastKnown<T>(threadId: string, what: string, load: () => Promise<T>): Promise<T | undefined> {
    const key = `${threadId}\u0000${what}`;
    try {
      return await this.thread(threadId, what, load);
    } catch (err) {
      if (isNotFound(err)) {
        this.#last.delete(key);
        return undefined;
      }
      return this.#last.get(key) as T | undefined;
    }
  }

  /** bb said this thread changed: its kept reads go, and no read started before now is joined. */
  forget(threadId: string): void {
    const prefix = `${threadId}\u0000`;
    for (const key of [...this.#kept.keys()]) if (key.startsWith(prefix)) this.#kept.delete(key);
    for (const key of [...this.#last.keys()]) if (key.startsWith(prefix)) this.#last.delete(key);
    this.#gen++;
  }

  /**
   * One computation for concurrent reads of the same key, while nothing changed since it started. Nothing is kept once
   * it settles: the next read computes again. The first caller's abort never stops it (bb's refetch aborts a read in
   * flight and starts another, which joins this one).
   */
  share<T>(key: string, run: () => Promise<T>): Promise<T> {
    const f = this.#flight.get(key);
    if (f && f.gen === this.#gen) return f.value as Promise<T>;
    const mine = { gen: this.#gen, value: run() as Promise<unknown> };
    this.#flight.set(key, mine);
    const done = () => {
      if (this.#flight.get(key) === mine) this.#flight.delete(key);
    };
    mine.value.then(done, done);
    return mine.value as Promise<T>;
  }
}

/** Wraps the named async handlers so concurrent calls with the same input share one computation (ReadCache.share). */
export function shareReads<H extends Record<string, unknown>>(cache: ReadCache, names: readonly (keyof H & string)[], handlers: H): H {
  const out: Record<string, unknown> = { ...handlers };
  for (const name of names) {
    const f = handlers[name] as (input: unknown, ctx: unknown) => Promise<unknown>;
    out[name] = (input: unknown, ctx: unknown) => cache.share(`${name}\u0000${JSON.stringify(input ?? null)}`, () => f(input, ctx));
  }
  return out as H;
}
