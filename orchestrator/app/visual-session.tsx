import { visualGuidance } from "../core/visual-guidance.ts";
import { fingerprint } from "./chat-state.ts";
import { VisualButton } from "./ui/visual-button.tsx";
import { useEffect, useState } from "react";
import { CheckCircle2, CircleHelp, Play, X, Pause } from "lucide-react";
import { actionClass } from "./chat-widgets.tsx";

type Frame = { n: number; t: number; phase: string; state: string };
export type Recording = {
  project: string;
  name: string;
  unit: string;
  total: number;
  run: string;
  started: number;
  passed?: number;
  frames: Frame[];
};
type Preview = { guides: Record<"lead" | "cos", string>; recording?: Recording };

// Optional data from the isolated test window only. Historical checkpoints are never fed into projectRuns.
export function previewSession() {
  return typeof window === "undefined" ? undefined : (window as Window & { bbVisualPreview?: Preview }).bbVisualPreview;
}

export function Guide({ role, threadId }: { role: "lead" | "cos"; threadId: string }) {
  const [open, setOpen] = useState(false);
  const key = "bb:preview-guidance:" + fingerprint(threadId);
  const [enabled, setEnabled] = useState(() => {
    try {
      return sessionStorage.getItem(key) !== "off";
    } catch {
      return true;
    }
  });
  const guide = previewSession()?.guides[role];
  const preview = !!guide;
  const name = role === "cos" ? "CoS" : "Lead";
  return (
    <>
      <VisualButton
        type="button"
        data-role-guide={enabled ? "on" : "off"}
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 hover:bg-muted"
        aria-expanded={open}
      >
        <CircleHelp size={13} />
        {name} guidance{preview ? (enabled ? " · On" : " · Off") : ""}
      </VisualButton>
      {open && (
        <dialog
          aria-label={preview ? "Preview guidance" : "Role guidance"}
          ref={(d) => {
            if (d && !d.open) d.showModal();
          }}
          onClose={() => setOpen(false)}
          className="m-auto resize min-w-[260px] min-h-[160px] max-h-[80vh] w-[590px] max-w-[92vw] overflow-auto rounded-xl border bg-background p-5 text-sm text-foreground shadow-xl backdrop:bg-black/50"
        >
          <div className="mb-3 flex items-center justify-between">
            <strong>
              {name} guidance{preview ? " · Preview" : ""}
            </strong>
            <VisualButton type="button" aria-label="Close guidance" onClick={() => setOpen(false)}>
              <X size={16} />
            </VisualButton>
          </div>
          {preview ? (
            <>
              <label className="inline-flex items-center gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => {
                    setEnabled(e.target.checked);
                    try {
                      sessionStorage.setItem(key, e.target.checked ? "on" : "off");
                    } catch {
                      /* in-memory preference only */
                    }
                  }}
                />
                Include guidance when I send from this chat
              </label>
              <p className="my-2 text-xs text-muted-foreground">
                This adds the context below to your real message for the model. It is not displayed in the transcript. No separate turn or
                installation. Other BB windows and background workers keep their own settings.
              </p>
            </>
          ) : (
            <p className="my-2 text-xs text-muted-foreground">
              Role instructions for the matching Orchestrator backend. Opening this view never wakes an agent.
            </p>
          )}
          <div className="select-text whitespace-pre-wrap rounded-md bg-muted p-3 text-xs leading-5 [overflow-wrap:anywhere]">
            {guide ?? visualGuidance(role)}
          </div>
        </dialog>
      )}
    </>
  );
}

export function RecordedRun({ data, close }: { data: Recording; close: () => void }) {
  const last = data.frames.at(-1)!;
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(last.t);
  useEffect(() => {
    if (!playing) return;
    const start = performance.now();
    const timer = setInterval(() => {
      const next = Math.min(last.t, elapsed + 10 * (performance.now() - start));
      setElapsed(next);
      if (next === last.t) setPlaying(false);
    }, 100);
    return () => clearInterval(timer);
  }, [playing, last.t]);
  const current = data.frames.filter((f) => f.t <= elapsed).at(-1) ?? data.frames[0];
  const final = current.phase === "finished" && current.n === data.total;
  const pct = Math.floor((100 * current.n) / data.total);
  const time = (t: number) => Math.floor(t / 60000) + ":" + String(Math.floor(t / 1000) % 60).padStart(2, "0");
  return (
    <section data-recorded-run="" className="grid min-w-0 grid-cols-1 gap-2 rounded-xl border bg-card px-3 py-2.5 text-xs text-card-foreground">
      <div className="flex min-w-0 items-center gap-2">
        <strong className="truncate">{data.name}</strong>
        <span className="rounded-md bg-muted px-1.5 py-0.5">Recorded run · {new Date(data.started).toLocaleDateString()}</span>
        <VisualButton type="button" className="ml-auto" aria-label="Close replay" onClick={close}>
          <X size={15} />
        </VisualButton>
      </div>
      <div className="flex flex-wrap items-baseline gap-2">
        <strong className="text-lg tabular-nums">
          {current.n} / {data.total}
        </strong>
        {data.unit}
        <span className="text-muted-foreground">Lead {current.state.toLowerCase()}</span>
        {final && data.passed === data.total && (
          <span className="inline-flex items-center gap-1 text-(--success)">
            <CheckCircle2 size={13} />
            Tests passed
          </span>
        )}
        <strong className="ml-auto tabular-nums">{pct}%</strong>
      </div>
      <div className="flex h-2 gap-0.5" role="progressbar" aria-label="Recorded progress" aria-valuenow={current.n} aria-valuemax={data.total}>
        {data.frames
          .filter((f, i) => f.n > (data.frames[i - 1]?.n ?? 0))
          .map((f) => (
            <div key={f.t} className={"flex-1 rounded-sm " + (f.n <= current.n ? "bg-(--success)" : "bg-muted")} />
          ))}
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <VisualButton
          type="button"
          className={actionClass}
          onClick={() => {
            if (elapsed === last.t) setElapsed(0);
            setPlaying(!playing);
          }}
        >
          {playing ? (
            <>
              <Pause size={12} />
              Pause
            </>
          ) : (
            <>
              <Play size={12} />
              Replay 10×
            </>
          )}
        </VisualButton>
        <input
          type="range"
          aria-label="Recorded run time"
          className="min-w-0 flex-1"
          min={0}
          max={last.t}
          value={elapsed}
          onChange={(e) => {
            setPlaying(false);
            setElapsed(+e.target.value);
          }}
        />
        <span className="tabular-nums text-muted-foreground">
          {time(elapsed)} / {time(last.t)}
        </span>
      </div>
      <details>
        <summary className="cursor-pointer text-muted-foreground">Source · {data.run}</summary>
        <p>Isolated Factory test · recorded checkpoints · no job starts during replay</p>
        <div className="flex flex-wrap gap-1">
          {data.frames.map((f) => (
            <span key={f.t} className="rounded border px-1.5 py-1">
              {time(f.t)} · {f.n}
            </span>
          ))}
        </div>
      </details>
    </section>
  );
}
