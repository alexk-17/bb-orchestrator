import { matchesAction } from "./action-cache.ts";
import { useActionDraft } from "./action-draft.ts";
import { ActionError, Sent } from "./action-feedback.tsx";
import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { UrlLink, useBbNavigate, useSdk } from "@get-bb/plugin-sdk/app";
import { Check, ChevronDown, ChevronRight, Copy } from "lucide-react";
import { WRITES, type OwnerAction, type OwnerActionWrite } from "../contract.ts";
import { ownerActionCwd } from "../owner-action-schema.ts";
import { Btn, Section, Tag, ago } from "./ui.tsx";
import { gate, showError, useGate, write } from "./store.ts";
import { canOpenOwnerActionTerminal, openOwnerActionTerminal } from "./owner-action-terminal.ts";
import { PANEL_PATH } from "./open-proof.ts";
import { focusQuietly } from "./panes.tsx";
import { OwnerReply } from "./owner-reply.tsx";
import { useProjectName } from "./identity.ts";
import { ComposerDock } from "./composer-dock.tsx";

const DONE_PREF = "orchestrator.myActions.doneOpen";
const categoryLabels = {
  signin_mfa: "Sign-in or MFA",
  owner_terminal: "Owner terminal",
  settings_install: "Settings or installation",
  secrets_paste: "Secret entry",
  owner_permission: "Owner permission",
};
const requestedAt = (row: OwnerAction) => row.requested_at || row.updated;
const SECRETS_HINT = "Don’t paste secrets here. Use the Secrets form.";

const HintScope = createContext<{ id: string; mark: (row: string, open: boolean) => void } | null>(null);

// A scope inside another defers to it, so a box of one-action lists (Other asks) shows one hint.
export function SecretsHintScope({ children }: { children: ReactNode }) {
  const outer = useContext(HintScope);
  const id = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const mark = useCallback((row: string, on: boolean) => setOpen((was) => {
    if (was.has(row) === on) return was;
    const next = new Set(was);
    if (on) next.add(row);
    else next.delete(row);
    return next;
  }), []);
  if (outer) return children;
  return (
    <HintScope.Provider value={{ id, mark }}>
      {children}
      <p id={id} hidden={!open.size} data-secrets-hint="" className="m-0 pt-1 text-xs text-muted-foreground">{SECRETS_HINT}</p>
    </HintScope.Provider>
  );
}

export const replyShown = ({ expanded, focused, draft }: { expanded: boolean; focused: boolean; draft: string }) => expanded || focused || !!draft.trim();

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

function StepActionReply({
  draftKey,
  title,
  detailsId,
  disabled,
  armed,
  onSend,
}: {
  draftKey: string;
  title: string;
  detailsId: string;
  disabled: boolean;
  armed: "true" | "false";
  onSend: (state: "reply" | "done", note: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useActionDraft(draftKey, "");
  const submit = async (state: "reply" | "done") => {
    const sent = draft;
    if (await onSend(state, sent.trim())) setDraft((cur) => (cur === sent ? "" : cur));
  };
  return (
    <ComposerDock data-step-bar="">
      <OwnerReply
        label={`Reply to ${title}`}
        value={draft}
        setValue={setDraft}
        maxLength={600}
        disabled={disabled}
        armed={armed === "true"}
        send={() => void submit("reply")}
        hintId={`${detailsId}-hint`}
        hint={<p id={`${detailsId}-hint`} className="m-0 text-xs text-muted-foreground">{SECRETS_HINT}</p>}
        actions={<Btn className="min-h-11" disabled={disabled || !draft.trim()} data-armed={armed} onClick={() => void submit("done")}>Send and mark done</Btn>}
      />
    </ComposerDock>
  );
}

export function OwnerActionRow({ row, now, check, isArmed, refetch, moved, step = false, detail = false }: RowControls & {
  row: OwnerAction;
  now: number;
  moved: (row: OwnerAction) => void;
  step?: boolean;
  detail?: boolean;
}) {
  useGate();
  const projectName = useProjectName();
  const { terminals, hosts } = useSdk();
  const navigate = useBbNavigate();
  const [expanded, setExpanded] = useActionDraft(`owner-open:${row.id}@${row.rev}`, false);
  const [draft, setDraft] = useActionDraft(`owner:${row.id}@${row.rev}`, "");
  const [focused, setFocused] = useState(false);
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
  const matchesError = gate.error?.where === row.id && (gate.error.rev === undefined || gate.error.rev === row.rev);
  const error = !matchesError ? null : gate.error?.retry ? <ActionError id={row.id} rev={row.rev} /> : <p role="alert" className="orch-danger m-0 text-xs">{gate.error!.message.replace(/^conflict: /, "")}</p>;
  const link = action?.kind === "link" ? action.url : null;
  const ageFrom = timestamp(row.confirmed_at ?? requestedAt(row));

  const record = (body: OwnerActionWrite, onSuccess?: () => void) => {
    if (!check(body.id, body.rev)) {
      showError(row.id, "This action moved. Try again.");
      return Promise.resolve(null);
    }
    return write(WRITES.ownerAction, body, { kind: "other", where: row.id, project: row.project, onSuccess, after: refetch });
  };
  const update = (state: "accepted" | "done" | "withdrawn", onSuccess?: () => void) => record({ id: row.id, rev: row.rev, state }, onSuccess);

  const send = async (state: "reply" | "done", note?: string) => {
    const sent = note ?? draft;
    const result = await record({ id: row.id, rev: row.rev, state, note: sent.trim() }, () => {
      if (!step) setDraft((current) => (current === sent ? "" : current));
      if (state === "done") moved(row);
      else if (!detail) setExpanded(false);
    });
    return Boolean(result?.ok);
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

  const hint = useContext(HintScope);
  const canReply = !done && !row.action_unavailable && !(action?.kind === "paste" || row.human_only === "secrets_paste");
  const replying = !step && !detail && canReply && replyShown({ expanded, focused, draft });
  const markHint = hint?.mark;
  useLayoutEffect(() => {
    if (!markHint) return;
    markHint(row.id, replying);
    return () => markHint(row.id, false);
  }, [markHint, row.id, replying]);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const secretsOnly = action?.kind === "paste" || row.human_only === "secrets_paste";
  if (matchesAction(gate.lock?.action, row.id, row.rev)) {
    return step ? <div className="px-4 pt-4"><Sent /></div> : detail ? <Sent /> : <li className="border-b py-2 last:border-b-0"><Sent /></li>;
  }
  const runControls = (
    <>
      {shell && canAct && !unavailable && <Btn size="sm" tone="primary" disabled={disabled || pendingCwd} data-armed={armed} onClick={() => void run()}>Type in terminal again</Btn>}
      {link && canAct && <Btn tone="primary" size="sm" title={link} disabled={disabled} data-armed={armed} onClick={() => void run()}>
        Open {new URL(link).host} ↗
      </Btn>}
      {action?.kind === "bb" && canAct && <Btn size="sm" tone="primary" disabled={disabled} data-armed={armed} onClick={() => void run()}>Open in bb</Btn>}
    </>
  );
  const detailRows = (
    <>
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
    </>
  );
  if (step)
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-action-step={row.id}>
        <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto px-4 pt-3 pb-6">
          <div>
            <h1 className="m-0 text-base leading-6 font-semibold [overflow-wrap:anywhere]">{row.title}</h1>
            <p className="m-0 mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              {row.due_at != null ? <><Deadline value={row.due_at} /><span aria-hidden>·</span></> : null}
              <time dateTime={ageFrom?.toISOString()}>{ageFrom ? ago(ageFrom.getTime(), now) : "—"}</time>
              {row.state === "accepted" && <Tag>On my list</Tag>}
              {row.state === "agent" && <Tag>Agent working · {row.actor}</Tag>}
              {row.action_unavailable && <span>Action details unavailable</span>}
            </p>
          </div>
          {row.stale && <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>This action may no longer be needed.</span>
            <Btn tone="ghost" className="min-h-11" disabled={disabled} data-armed={armed} onClick={() => {
              void update("withdrawn", () => moved(row));
            }}>Not needed</Btn>
          </div>}
          {requested && !row.action_unavailable && <Btn className="min-h-11 justify-self-start" disabled={disabled || (pendingCwd && terminalAvailable)} data-armed={armed} data-claim="" onClick={() => void run(true)}>I’ll do it</Btn>}
          {detailRows}
          {canAct && <div className="flex flex-wrap gap-2 [&>button]:min-h-11">{runControls}</div>}
          {!done && secretsOnly && <p className="m-0 text-xs text-muted-foreground">Enter secrets in the Secrets form in the asker’s thread.</p>}
          {error}
          <Btn tone="ghost" className="min-h-11 justify-self-start px-0 text-muted-foreground" disabled={disabled} data-armed={armed} onClick={() => {
            void update(done ? "accepted" : "done", () => moved(row));
          }}>{done ? "Reopen" : "Mark done"}</Btn>
        </div>
        {!done && !secretsOnly && !row.action_unavailable && (
          <StepActionReply draftKey={`owner:${row.id}@${row.rev}`} title={row.title} detailsId={detailsId} disabled={disabled} armed={armed} onSend={(s, n) => send(s, n)} />
        )}
      </div>
    );
  if (detail)
    return (
      <div data-card={row.id} data-rev={row.rev} data-action-detail={row.id} className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h4 className="m-0 min-w-0 flex-1 text-sm leading-5 font-semibold [overflow-wrap:anywhere]">{row.title}</h4>
          <div className="flex shrink-0 items-center gap-1.5">
            {requested && !row.action_unavailable && (
              <Btn size="sm" disabled={disabled || (pendingCwd && terminalAvailable)} data-armed={armed} onClick={() => void run(true)}>
                I’ll do it
              </Btn>
            )}
            {row.state === "accepted" && <Tag>On my list</Tag>}
            {row.state === "agent" && <Tag>Agent working</Tag>}
          </div>
        </div>
        <div className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          Asked by: {row.requester || "unknown"}
          {row.state === "agent" && <> · {row.actor} is working on it</>}
          {row.human_only && <> · {categoryLabels[row.human_only]}</>}
          {row.action_unavailable && <> · Action details unavailable</>}
        </div>
        {(row.due_at != null || row.stale) && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <Deadline value={row.due_at} />
            {row.stale && (
              <>
                <span>This action may no longer be needed.</span>
                <Btn tone="ghost" size="sm" disabled={disabled} data-armed={armed} onClick={() => void update("withdrawn", () => moved(row))}>
                  Not needed
                </Btn>
              </>
            )}
          </div>
        )}
        {detailRows}
        {!done && secretsOnly && <p className="m-0 text-xs text-muted-foreground">Enter secrets in the Secrets form in the asker’s thread.</p>}
        <div className="flex flex-wrap items-center gap-2">
          {runControls}
          {error}
          <Btn size="sm" tone="ghost" className="ml-auto" disabled={disabled} data-armed={armed} onClick={() => void update(done ? "accepted" : "done", () => moved(row))}>
            {done ? "Reopen" : "Done"}
          </Btn>
        </div>
        {canReply && (
          <OwnerReply
            label={`Reply to ${row.title}`}
            value={draft}
            setValue={setDraft}
            maxLength={600}
            disabled={disabled}
            armed={armed === "true"}
            send={() => void send("reply")}
            hintId={`${detailsId}-hint`}
            hint={<p id={`${detailsId}-hint`} className="m-0 text-xs text-muted-foreground">{SECRETS_HINT}</p>}
            actions={
              <Btn size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={disabled || !draft.trim()} data-armed={armed} onClick={() => void send("done")}>
                Send and mark done
              </Btn>
            }
          />
        )}
      </div>
    );
  return (
    <li data-card={row.id} data-rev={row.rev} className="@container border-b last:border-b-0">
      <div className="flex min-h-12 items-center gap-2 py-1.5 @xs:gap-3">
        <Btn ref={titleRef} data-owner-title={row.id} tone="ghost" size="sm" aria-expanded={expanded} aria-controls={detailsId}
          onClick={() => {
            if (expanded) setFocused(false);
            setExpanded(!expanded);
          }} className="h-auto min-w-0 flex-1 justify-start gap-2 px-0! py-1 text-left hover:underline">
          <Chevron className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0">
            <span className={`block whitespace-normal wrap-anywhere @xs:truncate @xs:[@media(pointer:coarse)]:line-clamp-2 @xs:[@media(pointer:coarse)]:whitespace-normal ${done ? "text-muted-foreground" : ""}`} title={row.title}>{row.title}</span>
            <span className="block truncate text-xs font-normal text-muted-foreground @md:hidden">{projectName(row.project || null)}</span>
            {row.action_unavailable && <span className="block text-xs text-muted-foreground">Action details unavailable</span>}
          </span>
        </Btn>
        <span className="hidden w-24 shrink-0 truncate text-xs text-muted-foreground @md:block" title={projectName(row.project || null)}>{projectName(row.project || null)}</span>
        <time title={row.confirmed_at != null ? "Time since confirmation" : "Time since request"} dateTime={ageFrom?.toISOString()} className="w-8 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{ageFrom ? ago(ageFrom.getTime(), now) : "—"}</time>
        <div className="flex w-24 shrink-0 justify-end">
          {requested && !row.action_unavailable && <Btn size="sm" disabled={disabled || (pendingCwd && terminalAvailable)} data-armed={armed} onClick={() => void run(true)}>I’ll do it</Btn>}
          {row.state === "accepted" && <Tag>On my list</Tag>}
          {row.state === "agent" && <Tag>Agent working</Tag>}
        </div>
      </div>
      {expanded && (
        <div id={detailsId} className="flex flex-col gap-3 pb-3 pl-6">
          <div className="text-xs text-muted-foreground">Asked by: {row.requester || "unknown"}
            {row.state === "agent" && <> · {row.actor} is working on it</>}
            {row.human_only && <> · {categoryLabels[row.human_only]}</>}
          </div>
          {(row.due_at != null || row.stale) && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <Deadline value={row.due_at} />
            {row.stale && <><span>This action may no longer be needed.</span>
              <Btn tone="ghost" size="sm" disabled={disabled} data-armed={armed} onClick={() => {
                void update("withdrawn", () => moved(row));
              }}>Not needed</Btn></>}
          </div>}
          {detailRows}
          {!done && secretsOnly && <p className="m-0 text-xs text-muted-foreground">Enter secrets in the Secrets form in the asker’s thread.</p>}
          <div className="flex flex-wrap items-center gap-2">
            {runControls}
            {error}
            <Btn size="sm" tone="ghost" className="ml-auto" disabled={disabled} data-armed={armed} onClick={() => {
              void update(done ? "accepted" : "done", () => moved(row));
            }}>{done ? "Reopen" : "Done"}</Btn>
          </div>
        </div>
      )}
      {replying && (
        <div className="pb-2 pl-6" onFocus={() => setFocused(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false); }}>
          <OwnerReply label={`Reply to ${row.title}`} value={draft} setValue={setDraft} maxLength={600} disabled={disabled} armed={armed==="true"} send={()=>void send("reply")}
            hintId={hint?.id ?? `${detailsId}-hint`} hint={hint ? undefined : <p id={`${detailsId}-hint`} className="m-0 text-xs text-muted-foreground">{SECRETS_HINT}</p>}
            actions={<Btn size="sm" className="[@media(pointer:coarse)]:min-h-11" disabled={disabled || !draft.trim()} data-armed={armed} onClick={() => void send("done")}>Send and mark done</Btn>}/>
        </div>
      )}
      {!expanded && error && <div className="pb-2 pl-6">{error}</div>}
    </li>
  );
}

export function OwnerActionList({ actions, heading = true, ...controls }: RowControls & { actions: OwnerAction[]; heading?: boolean }) {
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
  const list = (
    <SecretsHintScope>
      <div ref={root} className="min-w-0">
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
    </SecretsHintScope>
  );
  return heading ? <Section title="My actions">{list}</Section> : list;
}
