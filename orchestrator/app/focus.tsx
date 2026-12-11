// 2026-12-11: "the card is the main thing": compact chrome, collapsible human steps, and a wide-pane side column.
import { useEffect, useId, useState } from "react";
import { OtherBox } from "./answer-ui.tsx";
import { Btn } from "./ui.tsx";
import { FOCUS_TICKETS, DATABASE_STEPS, moveTicket, canDemoMerge } from "./focus-model.ts";

const touch = "[@media(pointer:coarse)]:min-h-11";
const focusCss = `
[data-focus] { container: focus / inline-size; padding: 8px; overflow-y: auto; min-width: 0; min-height: 0; flex: 1; overflow-wrap: anywhere; }
[data-focus] .focus-head { display: flex; align-items: center; gap: 8px; min-width: 0; margin-bottom: 4px; }
[data-focus] .focus-head select { min-width: 0; max-width: 42%; flex: 1; }
[data-focus] .focus-grid { display: grid; gap: 6px; min-width: 0; }
[data-focus] .focus-queue { display: flex; gap: 6px; overflow-x: auto; align-items: center; padding-bottom: 2px; }
[data-focus] .focus-queue button { flex: none; }
[data-focus] .focus-pipeline { display: none; flex-wrap: wrap; gap: 4px 8px; font-size: 11px; line-height: 16px; margin-top: 4px; }
[data-focus] .focus-menu .focus-pipeline { display: flex; }
[data-focus] .focus-digest { grid-row: 3; }
[data-focus] .focus-card { border: 1px solid var(--border); border-radius: 12px; padding: 12px; min-width: 0; }
[data-focus] .focus-card h2 { font-size: 24px; line-height: 28px; font-weight: 600; margin: 6px 0; }
[data-focus] .focus-short { font-size: 18px; line-height: 25px; margin: 8px 0; }
[data-focus] .focus-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
[data-focus] .focus-actions button { white-space: normal; height: auto; font-size: 16px; }
[data-focus] .focus-tags { display: flex; flex-wrap: wrap; gap: 2px 8px; font-size: 12px; line-height: 18px; }
[data-focus] .focus-precedents { display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; font-size: 12px; }
[data-focus] .focus-menu { margin-left: auto; position: relative; }
[data-focus] .focus-menu[open] > div { position: absolute; right: 0; top: 100%; z-index: 2; padding: 8px; background: var(--background); border: 1px solid var(--border); border-radius: 8px; display: flex; gap: 6px; }
@container focus (min-width: 740px) {
  [data-focus] .focus-grid { grid-template-columns: minmax(0, 1fr) 220px; column-gap: 16px; align-items: start; }
  [data-focus] .focus-card, [data-focus] .focus-result { grid-column: 1; grid-row: 1 / span 2; }
  [data-focus] .focus-support { grid-column: 2; grid-row: 1; }
  [data-focus] .focus-queue { flex-wrap: wrap; }
  [data-focus] .focus-support .focus-pipeline { display: flex; }
  [data-focus] .focus-menu .focus-pipeline { display: none; }
  [data-focus] .focus-digest { grid-column: 2; grid-row: 2; }
}
`;

export function FocusDigest({ tickets, expanded = false }: { tickets: typeof FOCUS_TICKETS; expanded?: boolean }) {
  return <details className="focus-digest rounded-lg border p-3" open={expanded || undefined}>
    <summary className={`cursor-pointer text-sm ${touch}`}>Other projects · {tickets.length} waiting</summary>
    <p className="text-sm">Urgent still breaks in.</p>
    <ul className="space-y-3">{tickets.map(t => <li key={t.id} data-focus-digest-item=""><strong>{t.project} · {t.title}</strong><p>In short · {t.summary}</p></li>)}</ul>
    <p className="text-xs text-muted-foreground">Made-up demo · no live interruption feed.</p>
  </details>;
}

export function FocusView({ stages = ["Scope", "Build", "Review", "Ship"] }: { stages?: string[] }) {
  const [project, setProject] = useState(FOCUS_TICKETS[0]!.project);
  const [queue, setQueue] = useState(FOCUS_TICKETS.map(t => t.id));
  const [paused, setPaused] = useState(false);
  const [ended, setEnded] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [value, setValue] = useState("");
  const [notice, setNotice] = useState("");
  const [answers, setAnswers] = useState<string[]>([]);
  const [dragged, setDragged] = useState<string | null>(null);
  const [stepsOpen, setStepsOpen] = useState(false);
  const precedentId = useId();
  const waiting = queue.map(id => FOCUS_TICKETS.find(t => t.id === id)!);
  const tickets = waiting.filter(t => t.project === project);
  const ticket = tickets[0];
  useEffect(() => { setSeconds(0); setValue(""); setStepsOpen(false); }, [ticket?.id]);
  useEffect(() => { if (paused || ended || !ticket) return; const timer = setInterval(() => setSeconds(s => s + 1), 1000); return () => clearInterval(timer); }, [paused, ended, ticket?.id]);
  const answer = (text: string) => {
    if (!ticket || paused || ended || !text.trim()) return;
    setAnswers(a => [...a, `${ticket.id}: ${text.trim().slice(0, 4000)}`]);
    setQueue(q => q.filter(id => id !== ticket.id)); setValue(""); setNotice("Answer saved in this demo.");
  };
  const pipeline = <ol aria-label="Ticket pipeline" className="focus-pipeline">{stages.map((s, i) => <li key={`${i}-${s}`} aria-current={s === ticket?.stage ? "step" : undefined} className={s === ticket?.stage ? "font-semibold" : "text-muted-foreground"}>{i + 1} {s}</li>)}</ol>;
  return <section data-focus="" aria-label="Deep Focus">
    <style>{focusCss}</style>
    <header className="focus-head">
      <select aria-label="Focused project" className={`rounded-md border bg-background px-2 text-base ${touch}`} value={project} onChange={e => setProject(e.target.value)}>
        {[...new Set(FOCUS_TICKETS.map(t => t.project))].map(p => <option key={p}>{p}</option>)}
      </select>
      <strong className="shrink-0 text-xs">{ticket?.id ?? "Queue clear"}</strong>
      <span className="shrink-0 text-xs" aria-label="Elapsed on this ticket">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}</span>
      <details className="focus-menu"><summary aria-label="Run controls" className={`max-w-24 cursor-pointer truncate rounded-md border px-2 py-2 ${touch}`} title="Pipeline and run controls">{ticket?.stage ?? "Run"} ⋯</summary><div className="flex-wrap">{pipeline}
        <Btn className={touch} disabled={ended} onClick={() => setPaused(p => !p)}>{paused ? "Resume" : "Pause"}</Btn>
        <Btn className={touch} disabled={ended} onClick={() => setEnded(true)}>End</Btn>
      </div></details>
    </header>
    <div className="focus-grid">
      <aside className="focus-support" aria-label="Queue and pipeline">
        <div className="focus-queue" aria-label="Ticket queue">{tickets.map((t, i) => <Btn key={t.id} size="sm" className={touch} draggable={i > 0} onDragStart={() => setDragged(t.id)} onDragEnd={() => setDragged(null)} onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); if (dragged && i > 0) setQueue(q => moveTicket(q, dragged, t.id)); setDragged(null); }} onClick={() => { if (i > 1) setQueue(q => moveTicket(q, t.id, tickets[1]!.id)); }} aria-label={i ? `Move ${t.id} first in waiting queue` : `Current ticket ${t.id}`}>
          {i === 0 ? "Now " : ""}{t.id}
        </Btn>)}</div>
        {pipeline}
      </aside>
      {ended ? <article className="focus-result rounded-xl border p-4"><h2 className="text-2xl">Run ended</h2><p>{answers.length} tickets answered in this demo.</p><ul>{answers.map(a => <li key={a}>{a}</li>)}</ul><Btn className={touch} onClick={() => { setEnded(false); setPaused(false); }}>Continue demo</Btn></article> : paused ? <p className="focus-result rounded-xl border p-4 text-xl">Paused. Your current card stays here when you resume.</p> : ticket ? <article key={ticket.id} data-focus-card="" className="focus-card bg-card">
        <div className="text-xs font-medium tracking-wide">{ticket.database ? "HUMAN ASK · database" : "LEAD ASKS · decision"}</div>
        {ticket.database && <div className="focus-tags"><span>Quick win · 5 minutes</span><span>High-value client → top of queue</span></div>}
        <h2>{ticket.title}</h2>
        <p className="focus-short"><strong>In short · </strong>{ticket.summary}</p>
        {ticket.database && <>
          <div className="focus-precedents"><span>Done this way before</span>{["PR #14", "Ticket #8", "Runbook"].map(label => <a key={label} href={`#${precedentId}`} className={`inline-flex items-center underline ${touch}`} onClick={() => setStepsOpen(true)}>Made-up {label}</a>)}</div>
          <details id={precedentId} open={stepsOpen} onToggle={e => setStepsOpen(e.currentTarget.open)}>
            <summary className={`cursor-pointer py-2 text-sm ${touch}`}>4 steps · Check, dry run, apply, verify</summary>
            <p className="text-sm">Made-up precedent: save the current state, rehearse with rollback, apply, then verify access. Commands are illustrative.</p>
            <ol className="space-y-3">{DATABASE_STEPS.map((step, i) => <li key={step.label}><p>{i + 1}. {step.label}</p><code className="block whitespace-pre-wrap rounded-md bg-muted p-2 text-sm [overflow-wrap:anywhere]">{step.code}</code><Btn className={touch} onClick={async () => { try { await navigator.clipboard.writeText(step.code); setNotice(`Step ${i + 1} copied.`); } catch { setNotice("Copy unavailable. Select the command to copy it."); } }}>Copy step {i + 1}</Btn>{step.undo && <p className="text-sm">Undo: <code>{step.undo}</code></p>}</li>)}</ol>
          </details>
        </>}
        <div className="focus-actions" aria-label="Answer options">{(ticket.database ? ["Mark done", "Hand to a PR instead", "Snooze"] : ["Use the recommended plan", "Wait for more evidence"]).map((label, i) => <Btn key={label} data-focus-recommended={i === 0 ? "" : undefined} className={touch} tone={i === 0 ? "primary" : "outline"} onClick={() => { if (label === "Snooze") { setQueue(q => [...q.filter(id => id !== ticket.id), ticket.id]); setValue(""); setNotice("Moved to the back of the demo queue."); } else answer(label); }}>{label}{i === 0 ? " · Recommended" : ""}</Btn>)}</div>
        <div className="mt-2"><p className="text-sm font-medium">Something else</p><OtherBox value={value} onChange={setValue} onSend={() => answer(value)} disabled={false} placeholder="Tell the lead what to do instead…" /></div>
        {canDemoMerge(ticket, stages) && <Btn className={`mt-2 ${touch}`} onClick={() => setNotice("Demo only: no merge was performed.")}>Merge · demo</Btn>}
      </article> : <p className="focus-result rounded-xl border p-4 text-xl">All caught up in {project}.</p>}
      <FocusDigest tickets={waiting.filter(t => t.project !== project)} expanded={ended} />
    </div>
    <p role="status" className="mt-2 text-xs text-muted-foreground">{notice || "Made-up demo · local only"}</p>
  </section>;
}
