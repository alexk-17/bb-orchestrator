// The owner review inbox's server side (2026-12-17): the settings a pass runs on, the machine whose gh login reads and
// (only with dry-run explicitly off) writes, the restricted reviewer, and the minute-by-minute service that lets the
// runner decide whether it is due.
//
// Default off: with `prInboxEnabled` off there is no read, no reviewer and no write. Default dry-run ON: with the watcher
// on, a pass goes as far as the host's last recheck and tells the CoS what it WOULD do. A review is submitted only when
// the live settings say dry-run is off at the moment of the write, and only after the host re-reads the identity, the
// configured repositories, the current direct request, the eligibility, the head and the owner's reviews at that head.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Db } from "../core/db.ts";
import { orchHostContract } from "../host-contract.ts";
import {
  botLogins,
  inboxConfigProblems,
  ownerLogin,
  parseRepos,
  PR_INBOX_APPROVE_MAX_LINES_DEFAULT,
  PR_INBOX_HOURS_DEFAULT,
  PR_INBOX_MAX_CONCURRENT_DEFAULT,
  PR_INBOX_MAX_PER_HOUR_DEFAULT,
  PR_INBOX_MINUTES_DEFAULT,
  PR_INBOX_PROVIDER_DEFAULT,
  PR_INBOX_REASONING_DEFAULT,
  PR_INBOX_TIMEZONE_DEFAULT,
  type InboxConfig,
} from "../core/pr-inbox.ts";
import { reviewWithProvider } from "./reviewer.ts";
import { PrInboxRunner } from "./runner.ts";
import { PrInboxStore } from "./store.ts";

/** A pass's deadline: past it the pass is cancelled, never finished on stale facts. */
export const PASS_DEADLINE_MS = 20 * 60_000;
/** How often the service asks the runner whether it is due (the interval, hours and time zone decide). */
export const SERVICE_TICK_MS = 60_000;

/** The plugin settings the inbox reads; every one is optional so a fresh install is valid as it stands. */
export interface PrInboxSettings {
  prInboxEnabled?: boolean;
  prInboxMinutes?: number;
  prInboxHours?: string;
  prInboxTimezone?: string;
  prInboxRepos?: string;
  prInboxOwner?: string;
  prInboxBotLogins?: string;
  prInboxProvider?: string;
  prInboxModel?: string;
  prInboxReasoning?: string;
  prInboxProjectId?: string;
  prInboxHostId?: string;
  prInboxMaxConcurrent?: number;
  prInboxMaxPerHour?: number;
  prInboxApproveMaxLines?: number;
  prInboxDryRun?: boolean;
}

const clamp = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : dflt);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The settings as a pass reads them: defaults filled in, a value that cannot be used said so by inboxConfigProblems. */
export function configOf(s: PrInboxSettings): InboxConfig {
  const repos = parseRepos(text(s.prInboxRepos));
  const owner = ownerLogin(text(s.prInboxOwner)) ?? "";
  return {
    enabled: s.prInboxEnabled === true,
    minutes: clamp(s.prInboxMinutes, 5, 240, PR_INBOX_MINUTES_DEFAULT),
    hours: text(s.prInboxHours) === "" ? PR_INBOX_HOURS_DEFAULT : text(s.prInboxHours),
    timezone: text(s.prInboxTimezone) === "" ? PR_INBOX_TIMEZONE_DEFAULT : text(s.prInboxTimezone),
    repos: repos.repos,
    owner,
    botLogins: botLogins(text(s.prInboxBotLogins)),
    provider: text(s.prInboxProvider) === "" ? PR_INBOX_PROVIDER_DEFAULT : text(s.prInboxProvider),
    model: text(s.prInboxModel),
    reasoning: text(s.prInboxReasoning) === "" ? PR_INBOX_REASONING_DEFAULT : text(s.prInboxReasoning),
    projectId: text(s.prInboxProjectId),
    hostId: text(s.prInboxHostId),
    maxConcurrent: clamp(s.prInboxMaxConcurrent, 1, 5, PR_INBOX_MAX_CONCURRENT_DEFAULT),
    maxPerHour: clamp(s.prInboxMaxPerHour, 1, 20, PR_INBOX_MAX_PER_HOUR_DEFAULT),
    approveMaxLines: clamp(s.prInboxApproveMaxLines, 100, 3000, PR_INBOX_APPROVE_MAX_LINES_DEFAULT),
    // Live reviews need the owner to have turned dry run off explicitly; anything unreadable is a dry run.
    dryRun: s.prInboxDryRun !== false,
  };
}

export interface PrInboxDeps {
  db: Db;
  /** The raw plugin settings as the server holds them, read on each pass (and again before a write). */
  settings: () => PrInboxSettings;
  /** One line to the CoS; false when there is nowhere to deliver it. */
  notice: (body: string, key: string) => boolean;
  now?: () => number;
  timers?: { set: (f: () => void, ms: number) => unknown; clear: (t: unknown) => void };
}

export function registerPrInbox(bb: BbPluginApi, deps: PrInboxDeps) {
  const now = deps.now ?? Date.now;
  const timers = deps.timers ?? { set: (f: () => void, ms: number) => setTimeout(f, ms), clear: (t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>) };
  const store = new PrInboxStore(deps.db);
  const host = bb.hosts.experimental_client({ contract: orchHostContract });
  const lifetime = new AbortController();
  let busy: Promise<void> | null = null;
  let loggedNeeds: string | null = null;

  /** The machine whose gh login reads and writes: the one chosen in settings, else the only connected one. */
  const hostIdOf = async (cfg: InboxConfig): Promise<string> => {
    const hosts = (await bb.sdk.hosts.list()).filter((h) => h.type === "persistent" && h.lifecycle.phase === "active" && h.status === "connected");
    if (cfg.hostId !== "") {
      if (!hosts.some((h) => h.id === cfg.hostId)) throw new Error("the chosen GitHub machine is not connected");
      return cfg.hostId;
    }
    if (hosts.length !== 1) throw new Error("exactly one GitHub machine must be connected, or one must be chosen in the inbox settings");
    return hosts[0]!.id;
  };
  let runHost = "";
  /** The machine of this pass, resolved once and reused; a later call (a reconciliation after a reload) resolves it again. */
  const ensureHost = async (): Promise<string> => {
    if (runHost !== "") return runHost;
    runHost = await hostIdOf(configOf(deps.settings()));
    return runHost;
  };

  const runner = new PrInboxRunner(store, {
    now,
    config: () => configOf(deps.settings()),
    identity: async (signal) => {
      const hostId = await ensureHost();
      return host.call("prInbox.identity", null, { hostId, signal });
    },
    discover: async (a, signal) => host.call("prInbox.discover", a, { hostId: await ensureHost(), signal }),
    inspect: async (a, signal) => host.call("prInbox.inspect", a, { hostId: await ensureHost(), signal }),
    reviews: async (a, signal) => host.call("prInbox.reviews", a, { hostId: await ensureHost(), signal }),
    // The EFFECTIVE settings are read AGAIN here, and the write goes to none of them backwards: a cap the owner just
    // lowered, dry-run turned back on, the watcher turned off, or a changed owner or GitHub machine all refuse the
    // write rather than transfer a verdict formed under the old configuration to a new one.
    submit: async (a, signal) => {
      const live = configOf(deps.settings());
      if (!live.enabled) return { outcome: "refused", reviewId: null, note: "the inbox was turned off before the write; nothing posted", transient: false };
      if (live.owner.toLowerCase() !== a.login.toLowerCase()) return { outcome: "refused", reviewId: null, note: "the configured owner changed before the write; nothing posted", transient: false };
      let liveHost: string;
      try {
        liveHost = await hostIdOf(live);
      } catch {
        liveHost = "";
      }
      if (liveHost !== runHost) return { outcome: "refused", reviewId: null, note: "the configured GitHub machine changed before the write; nothing posted", transient: false };
      return host.call("prInbox.submit", { ...a, repos: live.repos, dryRun: a.dryRun || live.dryRun, maxLines: live.approveMaxLines }, { hostId: runHost, signal });
    },
    review: (input, signal) => {
      const live = configOf(deps.settings());
      return reviewWithProvider(bb.sdk, input, { hostId: runHost, projectId: live.projectId, provider: live.provider, model: live.model, reasoning: live.reasoning }, signal);
    },
    notice: deps.notice,
    changed: () => {},
    log: (m) => bb.log.info(m),
  });

  /** One pass, if the runner finds it due. Never two at once, and never past the deadline. */
  const kick = (): boolean => {
    if (busy || lifetime.signal.aborted) return false;
    const cfg = configOf(deps.settings());
    if (!cfg.enabled) return false;
    const needs = inboxConfigProblems(cfg);
    if (needs.length > 0) {
      const note = `not set up: ${needs.join("; ")}`;
      if (note !== loggedNeeds) {
        loggedNeeds = note;
        bb.log.info(`pr-inbox: ${note}`);
      }
      return false;
    }
    loggedNeeds = null;
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(PASS_DEADLINE_MS)]);
    busy = runner
      .run(signal)
      .catch((e) => bb.log.warn(`pr-inbox: ${String(e)}`))
      .finally(() => {
        busy = null;
      });
    return true;
  };

  bb.background.service("pr-inbox", {
    async start(signal) {
      while (!signal.aborted) {
        if (signal.aborted) return;
        kick();
        await new Promise<void>((resolve) => {
          const timer = { done: false };
          const finish = () => {
            if (timer.done) return;
            timer.done = true;
            resolve();
          };
          const t = timers.set(finish, SERVICE_TICK_MS);
          signal.addEventListener("abort", () => {
            timers.clear(t);
            finish();
          }, { once: true });
        });
      }
    },
  });
  bb.onDispose(() => lifetime.abort());

  return { store, kick, busy: () => busy !== null };
}
