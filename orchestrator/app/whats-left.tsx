import { useDetailQuery } from "./detail-query.ts";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRealtime } from "@get-bb/plugin-sdk/app";
import { OPEN_PRS_CHANNEL } from "../open-prs/contract.ts";
import { FOCUS_MAX, rpcContract, WHATS_LEFT_WAITS, WRITES, type Projects, type WhatsLeft, type WhatsLeftWait } from "../contract.ts";
import { useFreshRead } from "./fresh-read.ts";
import { keepPref } from "./store.ts";
import { styleHref } from "./style-href.ts";
import { useMinute } from "./status-bar.tsx";
import { Btn, ReadState, ago } from "./ui.tsx";
import { Badge } from "./ui/badge.tsx";
import { boardTones, toneVars } from "./project-colour.ts";
import { useViewPrefs } from "./view-pref.ts";
import { waitWords } from "./whats-left-model.ts";

const HEARTBEAT_MS = 5 * 60_000;

export const WAIT_TITLE: Record<WhatsLeftWait["kind"], string> = {
  owner: "Waits on the owner",
  review: "Waits on a reviewer",
  qa: "Waits on QA",
  ci: "Waits on CI",
  thread: "Waits on its thread",
  declared: "Waits on what its lead said",
  unknown: "Nothing known",
};

const agoWords = (at: number, now: number, what: string) => {
  const a = ago(at, now);
  return a === "now" ? `${what} just now` : `${what} ${a} ago`;
};

const css = /* css */ `
.wl { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.wl-top { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
.wl-chips { display: flex; flex-wrap: wrap; gap: 4px; min-width: 0; }
.wl-chips .wl-pick, .wl-row .wl-proj { min-width: 0; max-width: 100%; height: auto; white-space: normal; overflow-wrap: anywhere; }
.wl-pick[data-tone]::before { content: ""; width: 8px; height: 8px; border-radius: 9999px; background: var(--wb-tone); flex-shrink: 0; }
.wl-pick[data-tone][aria-pressed="true"] { background: var(--wb-tone); color: var(--background); border-color: var(--wb-tone); }
.wl-pick[data-tone][aria-pressed="true"]::before { background: var(--background); }
.wl-line { font-size: 13px; line-height: 20px; color: var(--muted-foreground); min-width: 0; overflow-wrap: anywhere; }
.wl-merged { border-radius: 8px; padding: 8px 12px; background: var(--orch-wash); font-size: 13px; line-height: 20px; min-width: 0; overflow-wrap: anywhere; }
.wl-merged a, .wl-row a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
.wl-sec { border-radius: 8px; padding: 8px; display: flex; flex-direction: column; gap: 6px; min-width: 0; background: var(--orch-wash); }
.wl-sec-h { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; padding: 0 4px; font-size: 12px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--muted-foreground); }
.wl-row { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 6px; background: var(--card); color: var(--card-foreground); border: 1px solid var(--border); min-width: 0; overflow-wrap: anywhere; }
.wl-row .t { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; font-size: 14px; line-height: 20px; min-width: 0; }
/* The owner, 2026-12-11: a long task held 549 px in a 434 px pane, with either pointer. */
:where(.wl-row .wl-task) { max-width: 100%; overflow-wrap: anywhere; }
@media (pointer: coarse) {
  :where(.wl-row a, .wl-merged a) { position: relative; }
  :where(.wl-row a, .wl-merged a)::after { content: ""; position: absolute; top: 0; left: 50%; width: max(100%, 44px); height: max(100%, 44px); transform: translateX(-50%); }
}
.wl-row .wl-task { height: auto; min-height: 0; padding: 0 4px; margin: 0 -4px; font-size: 14px; line-height: 20px; font-weight: 600; white-space: normal; text-align: left; min-width: 0; }
.wl-row .w { font-size: 12px; line-height: 16px; color: var(--muted-foreground); }
.wl-proj[data-tone] { background: var(--wb-tone); color: var(--background); font-weight: 600; }
`;

function useWhatsLeft(projects: string[], enabled: boolean) {
  const q = useDetailQuery({ contract: rpcContract, method: "whatsLeft", input: { projects }, enabled });
  const notice = useFreshRead("whatsLeft", q, { on: enabled, key: JSON.stringify(projects), openIfIdle: true });
  useRealtime(OPEN_PRS_CHANNEL, notice);
  return { q, notice };
}

function useShown(shown: string | null | undefined, reread: () => void) {
  const rereadRef = useRef(reread);
  rereadRef.current = reread;
  useEffect(() => {
    if (!shown) return;
    let active = true;
    let paused = document.visibilityState !== "visible";
    const suspend = () => { if (document.visibilityState !== "visible") paused = true; };
    const report = async () => {
      if (paused || document.visibilityState !== "visible") return;
      const result = await keepPref(WRITES.whatsLeftShown, { shown });
      if (active && result.ok && result.result === false) rereadRef.current();
    };
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(report); });
    const heartbeat = setInterval(report, HEARTBEAT_MS);
    document.addEventListener("visibilitychange", suspend);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", suspend);
      cancelAnimationFrame(frame);
      clearInterval(heartbeat);
    };
  }, [shown]);
}

function PrRow({ p, now, tone, many, onTask }: { p: WhatsLeft["open"][number]; now: number; tone: ReturnType<typeof toneVars>; many: boolean; onTask: (project: string, task: string) => void }) {
  const words = waitWords(p.wait);
  const task = p.task;
  return (
    <div className="wl-row" data-wl-pr={p.url} data-wl-wait={p.wait.kind}>
      <div className="t">
        <a href={p.url} target="_blank" rel="noreferrer">
          {p.repo ? `${p.repo.split("/")[1]}#${p.number ?? "?"}` : `#${p.number ?? "?"}`}
        </a>
        {task ? (
          <Btn tone="ghost" size="sm" className="wl-task" data-wl-task={task.id} onClick={() => onTask(p.project, task.id)}>
            {task.title}
          </Btn>
        ) : <span>Unfiled</span>}
        {many ? (
          <Badge variant="secondary" className="wl-proj" style={tone} data-tone={tone ? "" : undefined}>
            {p.project}
          </Badge>
        ) : null}
      </div>
      <div className="w">
        {words ? `${words} · ` : ""}
        {agoWords(p.at, now, "changed")}
      </div>
    </div>
  );
}

export function WhatsLeftView({ switcher, projects, onTask }: { switcher: ReactNode; projects: Projects | undefined; onTask: (project: string, task: string) => void }) {
  const [ready, setReady] = useState(() => document.visibilityState === "visible");
  const afterShow = useCallback(() => {
    if (document.visibilityState === "visible") setReady(true);
  }, []);
  const { prefs, keep } = useViewPrefs(afterShow);
  useEffect(() => {
    const hide = () => { if (document.visibilityState !== "visible") setReady(false); };
    document.addEventListener("visibilitychange", hide);
    return () => document.removeEventListener("visibilitychange", hide);
  }, []);
  const focus = prefs?.focus;
  const { q, notice } = useWhatsLeft(focus ?? [], ready && !!focus?.length);
  const data = focus?.length ? q.data : undefined;
  useShown(q.error ? undefined : data?.shown, notice);
  const now = useMinute();
  const [editing, setEditing] = useState(false);
  const live = (projects ?? []).filter((p) => p.archivedAt === null).map((p) => p.slug);
  const tones = projects ? boardTones(projects) : null;
  const picked = new Set(focus ?? []);
  const pickable = editing || picked.size === 0 ? live : live.filter((s) => picked.has(s));
  const full = picked.size >= FOCUS_MAX;
  const toggle = (slug: string) => keep({ focusPick: { slug, selected: !picked.has(slug) } });
  const many = picked.size > 1;
  const styles = (
    <style href={styleHref("orch-whats-left", css)} precedence="default">
      {css}
    </style>
  );
  const top = (
    <div className="wl-top">
      {switcher}
      <div className="wl-chips" role="group" aria-label="Focus" data-wl-focus="">
        {pickable.map((s) => {
          const tone = tones?.get(s);
          return (
            <Btn key={s} tone={picked.has(s) ? "primary" : "outline"} size="sm" className="wl-pick" style={toneVars(tone)} data-tone={tone ? "" : undefined} aria-pressed={picked.has(s)} disabled={full && !picked.has(s)} data-wl-pick={s} onClick={() => toggle(s)}>
              {s}
            </Btn>
          );
        })}
        {picked.size > 0 ? (
          <Btn tone="ghost" size="sm" aria-expanded={editing} data-wl-edit="" onClick={() => setEditing((e) => !e)}>
            {editing ? "Done" : "Change focus"}
          </Btn>
        ) : null}
      </div>
      {editing && full ? <span className="wl-line">Focus can hold {FOCUS_MAX} projects. Remove one to add another.</span> : null}
      {data && q.error ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1 [overflow-wrap:anywhere]" role="status">
          <ReadState q={q} what="what's left" />
          <Btn tone="ghost" size="xs" onClick={() => void q.refetch()}>Retry</Btn>
        </div>
      ) : null}
    </div>
  );
  if (focus !== undefined && picked.size === 0)
    return (
      <div className="wl" data-whats-left="">
        {styles}
        {top}
        <p className="wl-line" data-wl-empty="">
          Pick the projects to follow. Their open PRs, what each waits on, and what merged since you last looked show here.
        </p>
      </div>
    );
  if (!data)
    return (
      <div className="wl" data-whats-left="">
        {styles}
        {top}
        <ReadState q={q} what="what's left" />
      </div>
    );
  const groups = WHATS_LEFT_WAITS.map((k) => ({ k, prs: data.open.filter((p) => p.wait.kind === k) })).filter((g) => g.prs.length);
  return (
    <div className="wl" data-whats-left="" data-wl-count={data.open.length}>
      {styles}
      {top}
      <div className="wl-merged" data-wl-merged={data.merged.length}>
        {data.merged.length ? (
          <>
            <strong>Merged since you last looked:</strong>{" "}
            {data.merged.map((m, i) => (
              <span key={m.url} data-wl-merged-pr={m.url}>
                {i ? " · " : ""}
                <a href={m.url} target="_blank" rel="noreferrer">
                  #{m.number ?? "?"}
                </a>{" "}
                {m.task?.title ?? m.project}
              </span>
            ))}
          </>
        ) : (
          <>Nothing merged since you last looked.</>
        )}
      </div>
      {groups.length ? (
        groups.map((g) => (
          <section key={g.k} className="wl-sec" data-wl-group={g.k}>
            <div className="wl-sec-h">
              <span>{WAIT_TITLE[g.k]}</span>
              <span>{g.prs.length}</span>
            </div>
            {g.prs.map((p) => (
              <PrRow key={p.url} p={p} now={now} tone={toneVars(tones?.get(p.project))} many={many} onTask={onTask} />
            ))}
          </section>
        ))
      ) : (
        <p className="wl-line" data-wl-none="">
          No open PRs in this focus.
        </p>
      )}
      {data.reviewersAt ? <p className="wl-line">Reviewer names: GitHub, {agoWords(data.reviewersAt, now, "read")}.</p> : null}
    </div>
  );
}
