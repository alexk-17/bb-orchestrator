import type { MouseEvent, ReactNode } from "react";

import type { UsageState } from "../server";
import { POOL_POLL_MS, ageText, barOf, hasFigures, staleLine, statusLine, type Bar, type Line, type Tone } from "../lib/limits";
import { Badge } from "./ui/badge";
import { Progress } from "./ui/progress";
import { Separator } from "./ui/separator";

import type { PoolAccount, PoolProvider, PoolSnapshot } from "../lib/pool";
import type { AntigravityState } from "../lib/antigravity";
import { accountState, providerState, routingAccount, rowWindows } from "../lib/pool-view";

const PROVIDERS = [
  { id: "claude", name: "Claude" },
  { id: "codex", name: "Codex" },
] as const;

const SMALL = "text-[0.6875rem] text-muted-foreground";

const FILL: Record<Tone, string> = {
  normal: "bg-foreground/50",
  warn: "bg-[var(--warning,#e3a008)]",
  danger: "bg-destructive",
};

const FIGURE: Record<Tone, string> = {
  normal: "text-foreground",
  warn: "text-[var(--warning,#e3a008)]",
  danger: "text-[var(--destructive-text,var(--destructive))]",
};

const HEADING = "text-[0.6875rem] uppercase tracking-wider text-muted-foreground";

function BarRow({ bar, owner }: { bar: Bar; owner: string }): ReactNode {
  return (
    <div
      className="grid grid-cols-[3rem_minmax(0,1fr)_2.25rem_7rem] items-center gap-x-1.5 text-xs"
      title={bar.title}
    >
      <span className="truncate text-muted-foreground">{bar.label}</span>
      <Progress
        value={bar.percent}
        aria-label={`${owner}, ${bar.title}: ${bar.percent}% used`}
        className="h-1.5 bg-foreground/10"
        indicatorClassName={FILL[bar.tone]}
      />
      <span className={`text-right font-medium tabular-nums ${FIGURE[bar.tone]}`}>{bar.percent}%</span>
      <span className="truncate text-right text-[0.6875rem] tabular-nums text-muted-foreground">{bar.reset}</span>
    </div>
  );
}

function Bars({ windows, owner, now }: { windows: UsageState["windows"]; owner: string; now: Date }): ReactNode {
  return (
    <div className="flex flex-col gap-1.5">
      {windows.map((w) => (
        <BarRow key={w.label} bar={barOf(w, now)} owner={owner} />
      ))}
    </div>
  );
}

function Note({ line }: { line: Line }): ReactNode {
  return (
    <div className="text-xs text-muted-foreground" title={line.title ?? undefined}>
      {line.text}
    </div>
  );
}

function Plan({ label }: { label: string | null }): ReactNode {
  return label ? (
    <Badge variant="secondary" className="shrink-0 rounded-full px-1.5 py-0 text-[0.625rem] font-normal text-muted-foreground">
      {label}
    </Badge>
  ) : null;
}

function AccountRow({ account, routing, loginWindows, now }: {
  account: PoolAccount;
  routing: boolean;
  loginWindows: UsageState["windows"] | undefined;
  now: Date;
}): ReactNode {
  const state = accountState(account, now);
  const windows = rowWindows(account, routing, now, loginWindows);
  const requests = account.inFlight > 0
    ? `${account.inFlight} ${account.inFlight === 1 ? "request" : "requests"} running`
    : null;
  const dot = routing ? "bg-primary ring-2 ring-primary/15"
    : state.tone === "normal" ? "border border-muted-foreground" : FILL[state.tone];
  const statusTone = state.tone === "normal" ? "text-muted-foreground" : FIGURE[state.tone];
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${routing ? "-mx-1.5 -my-0.5 rounded-md bg-foreground/5 p-1.5" : ""} ${state.text === "disabled" ? "opacity-50" : ""}`}>
      <div className="flex min-w-0 items-center gap-1.5 text-xs">
        <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${dot}`} />
        <span title={account.label} className={`min-w-0 truncate ${routing ? "font-semibold" : "font-medium"}`}>
          {account.label}
        </span>
        <Plan label={account.kind === "api-key" ? "API key" : account.planLabel} />
        {routing ? (
          <span className="ml-auto shrink-0 rounded-full bg-primary/15 px-1.5 font-semibold text-[0.6875rem] text-primary">
            Routing now
          </span>
        ) : (
          <span title={account.error ?? undefined} className={`ml-auto shrink-0 text-[0.6875rem] ${statusTone}`}>
            {state.text}
          </span>
        )}
      </div>
      {routing && state.tone !== "normal" ? <div className={`pl-3 text-[0.6875rem] ${statusTone}`}>{state.text}</div> : null}
      {account.current || requests || state.detail ? (
        <div className={`break-words pl-3 ${SMALL}`}>
          {account.current ? <span className="text-primary">this login</span> : null}
          {account.current && requests ? " · " : null}
          {requests}
          {(account.current || requests) && state.detail ? " · " : null}
          {state.detail}
        </div>
      ) : null}
      {account.usageStale ? (
        <div className={`pl-3 ${SMALL}`}>
          {ageText(account.usageReadAt, account.current && loginWindows ? "Pool figures" : "Figures") || "Pool usage unavailable"}
          {account.usageReadAt ? " · refresh failed" : null}
        </div>
      ) : null}
      {windows.length ? (
        <div className="pl-3"><Bars windows={windows} owner={account.label} now={now} /></div>
      ) : account.windows !== null && (routing || state.text === "ready") ? (
        <div className={`pl-3 ${SMALL}`}>No limit windows</div>
      ) : null}
    </div>
  );
}

function ProviderGroup({ provider, name, snapshot, loginWindows, now }: {
  provider: PoolProvider;
  name: string;
  snapshot: PoolSnapshot;
  loginWindows: UsageState["windows"] | undefined;
  now: Date;
}): ReactNode {
  const accounts = snapshot.accounts.filter((account) => account.provider === provider);
  const routingEnabled = snapshot.routing[provider];
  const routing = routingAccount(accounts, routingEnabled, snapshot.config, now);
  const summary = providerState(accounts, provider, routingEnabled, now);
  const tone = summary.tone === "normal" ? "text-muted-foreground" : FIGURE[summary.tone];
  return (
    <section aria-label={name} className="flex min-w-0 flex-col gap-2.5">
      <div className="sticky top-0 z-10 -mx-1.5 flex items-baseline justify-between gap-2 bg-[var(--popover,var(--background))] px-1.5 pb-0.5">
        <span className={HEADING}>{name} · {accounts.length}</span>
        <span className={`text-[0.6875rem] ${tone}`}>{summary.text}</span>
      </div>
      {accounts.length ? accounts.map((account) => (
        <AccountRow key={account.id} account={account} routing={account.id === routing?.id} loginWindows={loginWindows} now={now} />
      )) : (
        <div className="text-xs text-muted-foreground">No {name} accounts in the pool yet. Add one in Account Pooler.</div>
      )}
    </section>
  );
}

function AntigravitySection({ antigravity, now }: { antigravity: AntigravityState; now: Date }): ReactNode {
  if (antigravity.status === "off") return null;
  const groups =
    antigravity.status === "ok"
      ? antigravity.groups
      : antigravity.status === "unavailable"
        ? antigravity.snapshot?.groups ?? null
        : null;
  const staleAt =
    antigravity.status === "unavailable" && antigravity.snapshot
      ? antigravity.snapshot.readAt
      : null;
  const staleAge = staleAt ? ageText(staleAt) : "";
  return (
    <section aria-label="Antigravity" className="flex min-w-0 flex-col gap-2">
      <div className="sticky top-0 z-10 -mx-1.5 flex items-baseline justify-between gap-2 bg-[var(--popover,var(--background))] px-1.5 pb-0.5">
        <span className={HEADING}>Antigravity</span>
      </div>
      {groups ? (
        <>
          {groups.map((group) => (
            <div key={group.name} className="flex min-w-0 flex-col gap-1">
              <div className="truncate text-xs font-medium" title={group.name}>
                {group.name}
              </div>
              <Bars windows={group.windows} owner={`Antigravity · ${group.name}`} now={now} />
            </div>
          ))}
          {staleAt ? (
            <div className={SMALL} title={new Date(staleAt).toLocaleString()}>
              {staleAge ? `${staleAge} · refresh failed` : "Refresh failed"}
            </div>
          ) : null}
        </>
      ) : (
        <div className="text-xs text-muted-foreground">
          {antigravity.status === "loading" ? "Loading…" : "Unavailable"}
        </div>
      )}
    </section>
  );
}

export function UsagePopover({
  state,
  detailsHref,
  onDetails,
  now = new Date(),
}: {
  state: UsageState | null;
  detailsHref: string;
  onDetails: (event: MouseEvent<HTMLAnchorElement>) => void;
  now?: Date;
}): ReactNode {
  const pool = state?.pool;
  const snapshot = pool && pool.status !== "off" ? pool.snapshot : null;
  const antigravity = state?.antigravity;
  const showAntigravity = !!antigravity && antigravity.status !== "off";
  const loginInPool = snapshot?.accounts.some((account) => account.current);
  const showLogin = !loginInPool;
  const loginHasLimits = !!state && (state.status === "ok" || hasFigures(state));
  const loginWindows = loginHasLimits && state.windows.length ? state.windows : undefined;

  const oldestMeasurement = snapshot?.accounts.reduce((oldest, row) =>
    row.windows?.length && row.usageReadAt ? Math.min(oldest, Date.parse(row.usageReadAt)) : oldest, Infinity);
  let poolNote: Line | null = null;
  if (pool?.status === "off") {
    poolNote = { text: "Account Pooler is off. Showing this login only.", title: null };
  } else if (pool?.status === "unavailable") {
    const age = snapshot ? ageText(snapshot.readAt, "Accounts") : "";
    poolNote = {
      text: age ? `${age} · the pool is not answering` : "Account Pooler is not answering.",
      title: snapshot ? new Date(snapshot.readAt).toLocaleString() : null,
    };
  } else if (oldestMeasurement !== undefined && now.getTime() - oldestMeasurement > POOL_POLL_MS) {
    const observed = new Date(oldestMeasurement);
    poolNote = { text: ageText(observed.toISOString(), "Oldest pool figures"), title: observed.toLocaleString() };
  }

  return (
    <div className="flex flex-col gap-2">
      <div className={HEADING}>Usage limits</div>
      {showLogin && (
        loginHasLimits ? (
          <>
            {state.accountEmail || state.planLabel ? (
              <div className="flex min-w-0 items-center gap-1.5 text-xs">
                {state.accountEmail ? (
                  <span className="min-w-0 truncate font-medium" title={state.accountEmail}>{state.accountEmail}</span>
                ) : null}
                <Plan label={state.planLabel} />
              </div>
            ) : null}
            {loginWindows ? (
              <Bars windows={loginWindows} owner={state.accountEmail ?? "This login"} now={now} />
            ) : (
              <div className="text-xs text-muted-foreground">No limit windows</div>
            )}
          </>
        ) : <Note line={statusLine(state)} />
      )}
      {loginHasLimits && state.status !== "ok" ? <Note line={staleLine(state)} /> : null}
      {snapshot || showAntigravity ? (
        <>
          {showLogin && (loginHasLimits || showAntigravity) ? <Separator decorative={false} className="my-0.5" /> : null}
          <div className="-mx-1.5 flex max-h-[50vh] flex-col gap-2.5 overflow-y-auto px-1.5">
            {snapshot ? PROVIDERS.map(({ id, name }, index) => (
              <div key={id} className="flex flex-col gap-2.5">
                {index > 0 ? <Separator decorative={false} /> : null}
                <ProviderGroup provider={id} name={name} snapshot={snapshot} loginWindows={loginWindows} now={now} />
              </div>
            )) : null}
            {showAntigravity ? (
              <div className="flex flex-col gap-2.5">
                {snapshot ? <Separator decorative={false} /> : null}
                <AntigravitySection antigravity={antigravity} now={now} />
              </div>
            ) : null}
          </div>
        </>
      ) : null}
      {poolNote ? <Note line={poolNote} /> : null}
      {state && (loginHasLimits || snapshot || showAntigravity) ? (
        <a href={detailsHref} onClick={onDetails} className="w-fit text-xs text-primary no-underline hover:underline">
          More details →
        </a>
      ) : null}
    </div>
  );
}
