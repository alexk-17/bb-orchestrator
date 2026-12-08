import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { UrlLink, useBbNavigate, useSdk } from "@get-bb/plugin-sdk/app";
import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { WRITES, type OwnerAction, type OwnerActionWrite } from "../contract.ts";
import { ownerActionCwd } from "../owner-action-schema.ts";
import { Btn, Section, Tag, ago } from "./ui.tsx";
import { gate, showError, write } from "./store.ts";
import { canOpenOwnerActionTerminal, openOwnerActionTerminal } from "./owner-action-terminal.ts";
import { PANEL_PATH } from "./open-proof.ts";
import { focusQuietly } from "./panes.tsx";
import { OwnerReply } from "./owner-reply.tsx";

const DONE_PREF = "orchestrator.myActions.doneOpen";
const categoryLabels = {
  signin_mfa: "Sign-in or MFA",
  owner_terminal: "Owner terminal",
  settings_install: "Settings or installation",
  secrets_paste: "Secret entry",
  owner_permission: "Owner permission",
};
const requestedAt = (row: OwnerAction) => row.requested_at || row.updated;

function timestamp(value: number | null | undefined) {
  if (typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function Deadline({ value }: { value: number | null | undefined }) {
  if (value == null) return null;
  const date = timestamp(value);
  return date ? <time dateTime={date.toISOString()}>Due {date.toLocaleString()}</time> : <span>Deadline unavailable</span>;
}

export async function openAcceptedOwnerLink(
  url: string,
  accept: () => Promise<{ ok: boolean } | null>,
  openInBb: (url: string) => void,
  openBlank: () => Window | null = () => window.open("about:blank", "_blank"),
) {
  const tab = openBlank();
  let navigated = false;
  try {
    if (tab) tab.opener = null;
    if (!(await accept())?.ok) return;
    if (!tab) openInBb(url);
    else if (!tab.closed) {
      tab.location.replace(url);
      navigated = true;
    }
  } finally {
    if (!navigated && tab && !tab.closed) tab.close();
  }
}

export function OwnerActionCode({ command, interactive, copied, onCopy }: {
  command: string;
  interactive: boolean;
  copied: boolean;
  onCopy: () => void;
}) {
  return (
    <div className={interactive ? "flex w-fit max-w-full items-start gap-2 rounded-md bg-muted p-1" : "flex items-start gap-2 rounded-md bg-muted p-2"}>
      <code className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere px-2 py-1 text-sm">{command}</code>
      <Btn tone="ghost" size="sm" icon={copied ? <Check /> : <Copy />} aria-label="Copy command" title={copied ? "Copied" : "Copy command"} onClick={onCopy} />
      <span className="sr-only" role="status">{copied ? "Copied" : ""}</span>
    </div>
  );
}

type RowControls = {
  check: (id: string, rev: number) => boolean;
  isArmed: (id: string, rev: number) => boolean;
  refetch: () => void;
};

function OwnerActionRow({ row, now, check, isArmed, refetch, moved }: RowControls & {
  row: OwnerAction;
  now: number;
  moved: (row: OwnerAction) => void;
}) {
  const { terminals, hosts } = useSdk();
  const navigate = useBbNavigate();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState("");
  const [terminalFailed, setTerminalFailed] = useState(false);
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const titleRef = useRef<HTMLButtonElement>(null);
  const detailsId = useId();
  const action = row.action ?? (row.url ? { kind: "link" as const, url: row.url } : null);
  const shell = action?.kind === "command" || action?.kind === "interactive" ? action : null;
  const host = shell?.host;
  const explicitCwd = shell?.cwd;
  const [hostName, setHostName] = useState<string>();
  const [home, setHome] = useState<string | null>();
  useEffect(() => {
    if (!host) return;
    let active = true;
    if (hosts?.get) void hosts.get({ hostId: host }).then((machine) => {
      if (active) setHostName(machine.name || host);
    }).catch(() => {});
    if (!explicitCwd) {
      if (hosts?.directory) void hosts.directory({ hostId: host }).then(({ directory }) => {
        if (active) setHome(ownerActionCwd.safeParse(directory).success ? directory : null);
      }).catch(() => { if (active) setHome(null); });
      else setHome(null);
    }
    return () => { active = false; };
  }, [host, hosts, explicitCwd]);
  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const done = row.state === "done";
  const requested = row.state === "requested";
  const canAct = requested || row.state === "accepted";
  const cwd = explicitCwd ?? home;
  const pendingCwd = !!host && !explicitCwd && home === undefined;
  const terminalAvailable = canOpenOwnerActionTerminal(terminals, navigate.experimental_openTerminal);
  const unavailable = !!shell && (!host || terminalFailed || !terminalAvailable || (!pendingCwd && !cwd));
  const disabled = !!gate.lock || working;
  const armed = isArmed(row.id, row.rev) ? "true" : "false";
  const error = gate.error?.where === row.id ? <p role="alert" className="orch-danger m-0 text-xs">{gate.error.message.replace(/^conflict: /, "")}</p> : null;
  const link = action?.kind === "link" ? action.url : null;
  const ageFrom = timestamp(row.confirmed_at ?? requestedAt(row));

  const record = (body: OwnerActionWrite) => {
    if (!check(body.id, body.rev)) {
      showError(row.id, "This action moved. Try again.");
      return Promise.resolve(null);
    }
    return write(WRITES.ownerAction, body, { kind: "other", where: row.id, after: refetch });
  };
  const update = (state: "accepted" | "done" | "withdrawn") => record({ id: row.id, rev: row.rev, state });

  const send = async (state: "reply" | "done") => {
    const result = await record({ id: row.id, rev: row.rev, state, note: draft.trim() });
    if (result?.ok) {
      setDraft("");
      if (state === "done") moved(row);
      else setExpanded(true);
    }
  };

  const run = async (fromRow = false) => {
    if (disabled) return;
    setWorking(true);
    try {
      const accepted = async (body: { id: string; rev: number; state: "accepted" }) => {
        const result = await record(body);
        if (result?.ok && fromRow) {
          setExpanded(true);
          focusQuietly(titleRef.current);
        }
        return result;
      };
      if (shell) {
        const result = await openOwnerActionTerminal(row, accepted, terminals, (options) => navigate.experimental_openTerminal(options), cwd ?? undefined);
        if (result === "unavailable") setTerminalFailed(true);
        return;
      }
      const accept = () => accepted({ id: row.id, rev: row.rev, state: "accepted" });
      if (link) {
        await openAcceptedOwnerLink(link, accept, (url) => navigate.openUrl(url));
        return;
      }
      if (!(await accept())?.ok) return;
      if (action?.kind === "bb") {
        const { target } = action;
        if (target.kind === "thread") navigate.toThread(target.threadId);
        if (target.kind === "project") navigate.toProject(target.projectId);
        if (target.kind === "page") navigate.toPluginPanel(PANEL_PATH, { subPath: target.subPath });
      }
    } finally {
      setWorking(false);
    }
  };

  const copy = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      showError(row.id, "Couldn’t copy the command. Select it to copy.");
    }
  };

  const Chevron = expanded ? ChevronDown : ChevronRight;
  const destination = shell && `${hostName ?? host ?? "Unknown machine"} · ${cwd ?? (pendingCwd ? "Finding home directory…" : "Working directory unavailable")}`;
  return (
    <li data-card={row.id} data-rev={row.rev} className="border-b last:border-b-0">
      <div className="flex min-h-12 items-center gap-2 py-1.5 sm:gap-3">
        <Btn ref={titleRef} data-owner-title={row.id} tone="ghost" size="sm" aria-expanded={expanded} aria-controls={detailsId}
          onClick={() => setExpanded(!expanded)} className="h-auto min-w-0 flex-1 justify-start gap-2 px-0! py-1 text-left hover:underline">
          <Chevron className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0">
            <span className={`block whitespace-normal wrap-anywhere sm:truncate sm:[@media(pointer:coarse)]:line-clamp-2 sm:[@media(pointer:coarse)]:whitespace-normal ${done ? "text-muted-foreground" : ""}`} title={row.title}>{row.title}</span>
            <span className="block truncate text-xs font-normal text-muted-foreground sm:hidden">{row.project || "No project"}</span>
            {row.action_unavailable && <span className="block text-xs text-muted-foreground">Action details unavailable</span>}
            {destination && !expanded && <span className="block truncate text-xs font-normal text-muted-foreground" title={destination}>{destination}</span>}
          </span>
        </Btn>
        <span className="hidden w-24 shrink-0 truncate text-xs text-muted-foreground sm:block" title={row.project || "No project"}>{row.project || "No project"}</span>
        <time title={row.confirmed_at != null ? "Time since confirmation" : "Time since request"} dateTime={ageFrom?.toISOString()} className="w-8 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{ageFrom ? ago(ageFrom.getTime(), now) : "—"}</time>
        <div className="flex w-24 shrink-0 justify-end">
          {requested && !row.action_unavailable && <Btn size="sm" disabled={disabled || (pendingCwd && terminalAvailable)} data-armed={armed} onClick={() => void run(true)}>I’ll do it</Btn>}
          {row.state === "accepted" && <Tag>On my list</Tag>}
          {row.state === "agent" && <Tag>Agent working</Tag>}
        </div>
      </div>
      {(row.due_at != null || row.stale) && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-2 pl-6 text-xs text-muted-foreground">
        <Deadline value={row.due_at} />
        {row.stale && <><span>This action may no longer be needed.</span>
          <Btn tone="ghost" size="sm" disabled={disabled} data-armed={armed} onClick={async () => {
            if ((await update("withdrawn"))?.ok) moved(row);
          }}>Not needed</Btn></>}
      </div>}
      {!done && (action?.kind === "paste" || row.human_only === "secrets_paste"
        ? <p className="m-0 pb-2 pl-6 text-xs text-muted-foreground">Enter secrets in the Secrets form in the asker’s thread.</p>
        : !row.action_unavailable && <OwnerReply className="pl-6" label={`Reply to ${row.title}`} value={draft} setValue={setDraft} maxLength={600} disabled={disabled} armed={armed==="true"} send={()=>void send("reply")}
          hintId={`${detailsId}-hint`} hint={<p id={`${detailsId}-hint`} className="m-0 text-xs text-muted-foreground">Don’t paste secrets here. Use the Secrets form.</p>}
          actions={<Btn size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={disabled || !draft.trim()} data-armed={armed} onClick={() => void send("done")}>Send and mark done</Btn>}/>)}
      {expanded && (
        <div id={detailsId} className="flex flex-col gap-3 pb-3 pl-6">
          <div className="text-xs text-muted-foreground">Asked by: {row.requester || "unknown"}
            {row.state === "agent" && <> · {row.actor} is working on it</>}
          </div>
          {row.human_only && <div className="text-xs text-muted-foreground">{categoryLabels[row.human_only]}</div>}
          {shell && (
            <OwnerActionCode command={shell.command} interactive={shell.kind === "interactive"} copied={copied} onCopy={() => void copy(shell.command)} />
          )}
          {shell && !done && <div className="text-xs text-muted-foreground">
            {unavailable ? "Terminal unavailable. Copy the command to run it." : pendingCwd ? "Finding the host’s home directory…" :
              <>Types {shell.kind === "interactive" ? "only this" : "this"} into a new shell on {hostName ?? host}, in <code className="wrap-anywhere">{cwd}</code>. Press Enter in the terminal to run it.{shell.kind === "interactive" && " Then follow these steps."}</>}
          </div>}
          {action?.kind === "interactive" && <ol className="m-0 list-decimal wrap-anywhere pl-5 text-sm">{action.steps.map((step, i) => <li key={i}>{step}</li>)}</ol>}
          {action?.kind === "paste" && (
            <div className="flex flex-col gap-2 text-sm">
              <div>Secrets request <code className="wrap-anywhere rounded-md bg-muted px-2 py-1">{action.name}</code></div>
            </div>
          )}
          {action?.kind === "bb" && <div className="text-sm">{action.step}</div>}
          {action?.undo && <div className="text-sm"><span className="font-medium">Undo</span> {action.undo}</div>}
          {row.manual && <div className="text-sm">{row.manual}</div>}
          {row.note && <div className="whitespace-pre-wrap wrap-anywhere text-sm">{row.note}</div>}
          {row.url && !link && <UrlLink href={row.url} className="text-sm underline">Source</UrlLink>}
          <div className="flex flex-wrap items-center gap-2">
            {shell && canAct && !unavailable && <Btn size="sm" tone="primary" disabled={disabled || pendingCwd} data-armed={armed} onClick={() => void run()}>Type in terminal again</Btn>}
            {link && canAct && <Btn tone="primary" size="sm" title={link} disabled={disabled} data-armed={armed} onClick={() => void run()}>
              Open {new URL(link).host} ↗
            </Btn>}
            {action?.kind === "bb" && canAct && <Btn size="sm" tone="primary" disabled={disabled} data-armed={armed} onClick={() => void run()}>Open in bb</Btn>}
            {error}
            <Btn size="sm" tone="ghost" className="ml-auto" disabled={disabled} data-armed={armed} onClick={async () => {
              if ((await update(done ? "accepted" : "done"))?.ok) moved(row);
            }}>{done ? "Reopen" : "Done"}</Btn>
          </div>
        </div>
      )}
      {!expanded && error && <div className="pb-2 pl-6">{error}</div>}
    </li>
  );
}

export function OwnerActionList({ actions, ...controls }: RowControls & { actions: OwnerAction[] }) {
  const [doneOpen, setDoneOpen] = useState(() => {
    try {
      return localStorage.getItem(DONE_PREF) === "true";
    } catch {
      return false;
    }
  });
  const root = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLButtonElement>(null);
  const [focus, setFocus] = useState<{ id: string; from: OwnerAction["state"]; next?: string }>();
  useLayoutEffect(() => {
    if (!focus || actions.some((row) => row.id === focus.id && row.state === focus.from)) return;
    const buttons = Array.from(root.current?.querySelectorAll<HTMLButtonElement>("[data-owner-title]") ?? []);
    focusQuietly(buttons.find((button) => button.dataset.ownerTitle === focus.next) ?? header.current ?? buttons[0] ?? null);
    setFocus(undefined);
  }, [actions, focus]);

  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  if (!actions.length) return null;
  const open = actions.filter((row) => row.state !== "done" && row.state !== "withdrawn").sort((a, b) => requestedAt(a) - requestedAt(b) || a.id.localeCompare(b.id));
  const done = actions.filter((row) => row.state === "done");
  const rows = (list: OwnerAction[]) => <ul className="m-0 list-none p-0">{list.map((row, i) =>
    <OwnerActionRow key={JSON.stringify([row.id, row.action])} row={row} now={now} {...controls} moved={() => setFocus({ id: row.id, from: row.state, next: (list[i + 1] ?? list[i - 1])?.id })} />
  )}</ul>;
  const DoneChevron = doneOpen ? ChevronDown : ChevronRight;
  return (
    <Section title="My actions">
      <div ref={root}>
        {open.length ? rows(open) : <p className="m-0 py-2 text-sm text-muted-foreground">Nothing open.</p>}
        {done.length > 0 && <div className="border-t">
          <Btn ref={header} size="sm" tone="ghost" aria-expanded={doneOpen} className="my-1 gap-2 px-0" onClick={() => {
            const next = !doneOpen;
            setDoneOpen(next);
            try {
              localStorage.setItem(DONE_PREF, String(next));
            } catch {}
          }}>
            <DoneChevron className="size-4 text-muted-foreground" aria-hidden /> Done <Tag>{done.length}</Tag>
          </Btn>
          {doneOpen && rows(done)}
        </div>}
      </div>
    </Section>
  );
}
