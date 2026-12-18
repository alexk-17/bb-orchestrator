// The review request inbox's server side: the settings a pass runs on, the machine whose gh login reads GitHub, the
// route a handoff goes to, the review records another route already wrote, the status an agent or the page can read,
// and the minute-by-minute service that lets the runner decide whether it is due.
//
// Default off: with `prInboxEnabled` off there is no read and no handoff. On, a pass reads GitHub through the host's
// three fixed reads and nothing else, and reads the leads' Multiplayer review records for an exact-head mark; a request
// still unseen after the grace period is handed to the existing agent the owner configured. No recipient is guessed:
// with no route set, or no live agent holding it, the request stays in the inbox and counts as unseen. No thread is ever
// started for it: a handoff is a line of mail to an agent that already exists.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Db } from "../core/db.ts";
import type { Engine } from "../core/engine.ts";
import {
  PR_INBOX_GRACE_MINUTES_DEFAULT,
  PR_INBOX_HOURS_DEFAULT,
  PR_INBOX_MINUTES_DEFAULT,
  PR_INBOX_TIMEZONE_DEFAULT,
  inboxConfigProblems,
  ownerLogin,
  parseRepos,
  routeOf,
  stateOf,
  type InboxConfig,
  type SeenHead,
} from "../core/pr-inbox.ts";
import { orchHostContract } from "../host-contract.ts";
import { prInboxContract, type PrInboxStatus } from "./contract.ts";
import { PrInboxRunner } from "./runner.ts";
import { PrInboxStore } from "./store.ts";

/** A pass's deadline: past it the pass is cancelled, never finished on stale facts. */
export const PASS_DEADLINE_MS = 10 * 60_000;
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
  prInboxHostId?: string;
  prInboxGraceMinutes?: number;
  prInboxRoute?: string;
}

/** The config a pass reads, plus what was wrong with the repository list and the route as written. */
export interface InboxConfigOf extends InboxConfig {
  repoProblems: string[];
  routeProblem: string | null;
}

const clamp = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : dflt);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** The settings as a pass reads them: defaults filled in, a value that cannot be used said so by configProblems. */
export function configOf(s: PrInboxSettings): InboxConfigOf {
  const repos = parseRepos(text(s.prInboxRepos));
  const route = routeOf(text(s.prInboxRoute));
  return {
    enabled: s.prInboxEnabled === true,
    minutes: clamp(s.prInboxMinutes, 5, 240, PR_INBOX_MINUTES_DEFAULT),
    hours: text(s.prInboxHours) === "" ? PR_INBOX_HOURS_DEFAULT : text(s.prInboxHours),
    timezone: text(s.prInboxTimezone) === "" ? PR_INBOX_TIMEZONE_DEFAULT : text(s.prInboxTimezone),
    repos: repos.repos,
    repoProblems: repos.problems,
    owner: ownerLogin(text(s.prInboxOwner)) ?? "",
    hostId: text(s.prInboxHostId),
    route: route.route,
    routeProblem: route.problem,
    graceMs: clamp(s.prInboxGraceMinutes, 0, 240, PR_INBOX_GRACE_MINUTES_DEFAULT) * 60_000,
  };
}

/** Everything that keeps a pass from running: an empty list means set up. */
export const configProblems = (c: InboxConfigOf): string[] => [...inboxConfigProblems(c), ...c.repoProblems];

/**
 * Why handoffs cannot go anywhere, or null when they can. No route set is not a pass-stopper: the requests are still
 * found, counted and cleared, they simply wait for a recipient the owner names. The inbox never falls back to an agent
 * the owner did not choose.
 */
export const routeProblem = (c: InboxConfigOf): string | null =>
  c.routeProblem ?? (c.route === "" ? "no handoff route is set: each request waits in the inbox" : null);

export interface PrInboxDeps {
  db: Db;
  /** The raw plugin settings as the server holds them, read on each pass. */
  settings: () => PrInboxSettings;
  /** The engine whose existing agents receive the handoffs. */
  engine: Pick<Engine, "noticeTo" | "liveAt">;
  /**
   * The exact-head reviews other routes recorded (a lead's Multiplayer review record). Required: the inbox must be able
   * to see that a request was already handled before it hands the same request on again.
   */
  seen: () => SeenHead[];
  now?: () => number;
  timers?: { set: (f: () => void, ms: number) => unknown; clear: (t: unknown) => void };
}

/** Published when a pass ends, so an open page refetches the status. */
const CHANNEL = "pr-inbox";

export function registerPrInbox(bb: BbPluginApi, deps: PrInboxDeps) {
  const now = deps.now ?? Date.now;
  const timers = deps.timers ?? { set: (f: () => void, ms: number) => setTimeout(f, ms), clear: (t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>) };
  const store = new PrInboxStore(deps.db);
  const host = bb.hosts.experimental_client({ contract: orchHostContract });
  const lifetime = new AbortController();
  let busy: Promise<void> | null = null;
  let loggedNeeds: string | null = null;

  /** The machine whose gh login reads: the one chosen in settings, else the only connected one. */
  const hostIdOf = async (cfg: InboxConfigOf): Promise<string> => {
    const hosts = (await bb.sdk.hosts.list()).filter((h) => h.type === "persistent" && h.lifecycle.phase === "active" && h.status === "connected");
    if (cfg.hostId !== "") {
      if (!hosts.some((h) => h.id === cfg.hostId)) throw new Error("the chosen GitHub machine is not connected");
      return cfg.hostId;
    }
    if (hosts.length !== 1) throw new Error("exactly one GitHub machine must be connected, or one must be chosen in the inbox settings");
    return hosts[0]!.id;
  };
  let runHost = "";
  /** The machine of this pass, resolved once and reused within the pass. */
  const ensureHost = async (): Promise<string> => {
    if (runHost !== "") return runHost;
    runHost = await hostIdOf(configOf(deps.settings()));
    return runHost;
  };

  const runner = new PrInboxRunner(store, {
    now,
    config: () => configOf(deps.settings()),
    identity: async (signal) => host.call("prInbox.identity", null, { hostId: await ensureHost(), signal }),
    page: async (a, signal) => host.call("prInbox.discover", { repo: a.repo, login: a.login, after: a.after }, { hostId: await ensureHost(), signal }),
    confirm: async (a, signal) => {
      const r = await host.call("prInbox.requested", a, { hostId: await ensureHost(), signal });
      if (r.state !== "open") return { kind: "gone", why: r.state };
      if (!r.requested) return { kind: "gone", why: "request removed" };
      return { kind: "present", head: r.head };
    },
    // The handoff: one line of mail to an existing agent. The route is read from the live settings at the moment of
    // delivery and must belong to a live agent; nothing is ever started for it.
    handoff: async (e, line, key) => {
      const cfg = configOf(deps.settings());
      if (!cfg.enabled || cfg.route === "") return false;
      return deps.engine.noticeTo(cfg.route, line, key, e.url);
    },
    seen: () => deps.seen(),
    changed: () => bb.realtime.publish(CHANNEL, {}),
    log: (m) => bb.log.info(m),
  });

  /** One pass, if the runner finds it due. Never two at once, and never past the deadline. */
  const kick = (): boolean => {
    if (busy || lifetime.signal.aborted) return false;
    const cfg = configOf(deps.settings());
    if (!cfg.enabled) return false;
    const needs = configProblems(cfg);
    // What keeps the read from running, and separately what keeps handoffs from going anywhere: said once each, never
    // guessed around. No route is not a blocker (the requests are still kept and counted), but it is always said.
    const noRoute = routeProblem(cfg);
    const note = [needs.length > 0 ? `not set up: ${needs.join("; ")}` : "", noRoute === null ? "" : `no handoff route: ${noRoute}`].filter((l) => l !== "").join("; ");
    if (note !== loggedNeeds) {
      loggedNeeds = note;
      if (note !== "") bb.log.info(`pr-inbox: ${note}`);
    }
    if (needs.length > 0) return false;
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(PASS_DEADLINE_MS)]);
    busy = runner
      .run(signal)
      .catch((e) => bb.log.warn(`pr-inbox: ${String(e)}`))
      .finally(() => {
        busy = null;
      });
    return true;
  };

  /** The status read: the counts, how each repository's last read went, and whether the route has a live agent now. */
  const status = (): PrInboxStatus => {
    const cfg = configOf(deps.settings());
    const st = runner.status(now());
    return {
      enabled: cfg.enabled,
      problems: configProblems(cfg),
      lastRunAt: store.get().lastRunAt,
      graceMinutes: cfg.graceMs / 60_000,
      route: { to: cfg.route, available: cfg.route === "" ? false : deps.engine.liveAt(cfg.route) !== null },
      routeProblem: routeProblem(cfg),
      unseen: st.unseen,
      unseenOver4h: st.unseenOver4h,
      awaitingReview: st.awaiting,
      oldestFirstSeenAt: st.oldestFirstSeenAt,
      reads: st.reads,
      entriesTotal: st.entriesTotal,
      // No title or author: the status says where a request is and how old it is; the handoff line carries
      // GitHub's text, fenced.
      entries: st.entries.map((e) => ({
        repo: e.repo,
        number: e.number,
        head: e.head,
        url: e.url,
        firstSeenAt: e.firstSeenAt,
        state: stateOf(e),
        handedOffAt: e.handoff?.at ?? null,
        seenAt: e.seen?.at ?? null,
        seenVia: e.seen?.source ?? null,
      })),
      busy: busy !== null,
    };
  };
  bb.rpc.register(prInboxContract, { prInboxStatus: async () => status() });

  bb.background.service("pr-inbox", {
    async start(signal) {
      while (!signal.aborted) {
        kick();
        await new Promise<void>((resolve) => {
          const timer = { done: false };
          const finish = () => {
            if (timer.done) return;
            timer.done = true;
            resolve();
          };
          const t = timers.set(finish, SERVICE_TICK_MS);
          signal.addEventListener(
            "abort",
            () => {
              timers.clear(t);
              finish();
            },
            { once: true },
          );
        });
      }
    },
  });
  bb.onDispose(() => lifetime.abort());

  return { store, kick, status, busy: () => busy !== null };
}
