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

export const PASS_DEADLINE_MS = 10 * 60_000;
export const SERVICE_TICK_MS = 60_000;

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

export interface InboxConfigOf extends InboxConfig {
  repoProblems: string[];
  routeProblem: string | null;
}

const clamp = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.floor(v))) : dflt);
const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");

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

export const configProblems = (c: InboxConfigOf): string[] => [...inboxConfigProblems(c), ...c.repoProblems];

export const routeProblem = (c: InboxConfigOf): string | null =>
  c.routeProblem ?? (c.route === "" ? "no handoff route is set: each request waits in the inbox" : null);

export interface PrInboxDeps {
  db: Db;
  settings: () => PrInboxSettings;
  engine: Pick<Engine, "noticeTo" | "withdrawNotices" | "liveAt">;
  seen: () => SeenHead[];
  now?: () => number;
  timers?: { set: (f: () => void, ms: number) => unknown; clear: (t: unknown) => void };
}

const CHANNEL = "pr-inbox";

export function registerPrInbox(bb: BbPluginApi, deps: PrInboxDeps) {
  const now = deps.now ?? Date.now;
  const timers = deps.timers ?? { set: (f: () => void, ms: number) => setTimeout(f, ms), clear: (t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>) };
  const store = new PrInboxStore(deps.db);
  const host = bb.hosts.experimental_client({ contract: orchHostContract });
  const lifetime = new AbortController();
  let busy: Promise<void> | null = null;
  let pass: AbortController | null = null;
  let loggedNeeds: string | null = null;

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
    // Read live: the owner may have changed or cleared the route since the pass began.
    handoff: async (e, line, key) => {
      const cfg = configOf(deps.settings());
      if (!cfg.enabled || cfg.route === "") return null;
      return deps.engine.noticeTo(cfg.route, line, key, e.url) ? cfg.route : null;
    },
    seen: () => deps.seen(),
    changed: () => bb.realtime.publish(CHANNEL, {}),
    log: (m) => bb.log.info(m),
  });

  /** While the inbox is off nothing of it survives: no read in flight, no kept request, no unread handoff. */
  const settingsChanged = (): void => {
    if (configOf(deps.settings()).enabled) return;
    pass?.abort();
    const [kept, unread] = [store.clear(), deps.engine.withdrawNotices("the review request inbox was turned off")];
    if (kept + unread > 0) bb.log.info(`pr-inbox: off; cleared ${kept} kept request(s) and withdrew ${unread} unread handoff(s)`);
  };
  settingsChanged();

  const kick = (): boolean => {
    if (busy || lifetime.signal.aborted) return false;
    const cfg = configOf(deps.settings());
    if (!cfg.enabled) return false;
    const needs = configProblems(cfg);
    const noRoute = routeProblem(cfg);
    const note = [needs.length > 0 ? `not set up: ${needs.join("; ")}` : "", noRoute === null ? "" : `no handoff route: ${noRoute}`].filter((l) => l !== "").join("; ");
    if (note !== loggedNeeds) {
      loggedNeeds = note;
      if (note !== "") bb.log.info(`pr-inbox: ${note}`);
    }
    if (needs.length > 0) return false;
    runHost = "";
    const signal = AbortSignal.any([lifetime.signal, (pass = new AbortController()).signal, AbortSignal.timeout(PASS_DEADLINE_MS)]);
    busy = runner
      .run(signal)
      .catch((e) => bb.log.warn(`pr-inbox: ${String(e)}`))
      .finally(() => {
        busy = null;
      });
    return true;
  };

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

  return { store, kick, settingsChanged, status, busy: () => busy !== null };
}
