import { useSdk } from "@get-bb/plugin-sdk/app";
import { savedPool, balances } from "./usage-windows.ts";
import { useEffect, useState, useRef, type RefObject } from "react";
import { ChartNoAxesColumn, ChevronDown, ChevronUp, CircleAlert, X } from "lucide-react";
import { Button } from "./ui/button.tsx";
import { VisualButton } from "./ui/visual-button.tsx";
import { age } from "./lanes.ts";
import { poolError } from "./visual-updates.ts";

type WindowBalance = { remaining: number; minutes: number; reset: number; observed: number; stale: boolean };
type Usage = { at: number; accounts: { provider: string; plan: string; state: string; windows: WindowBalance[] }[] };
type Reader = () => Promise<Usage | null>;
const nativeUsage = '[data-testid="plugin-sidebar-footer-item-bb--provider-usage-usage"]';
const previewReader = () => (typeof window === "undefined" ? undefined : (window as Window & { bbReadVisualUsage?: Reader }).bbReadVisualUsage);

function CreditDialog({ close }: { close: () => void }) {
  const { plugins } = useSdk();
  const dialog = useRef<HTMLDialogElement>(null);
  const backdrop = useRef(false);
  const [data, setData] = useState<Usage | null>();
  const [revision, reload] = useState(0);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    const ctrl = new AbortController();
    const read =
      previewReader() ??
      (async () => {
        const raw = await plugins.callRpc({
          pluginId: "account-pool",
          method: "status.get",
          input: null,
          outputSchema: savedPool,
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(12000)]),
        });
        return balances(raw, Date.now());
      });
    setData(undefined);
    void read()
      .then((d) => {
        if (active) setData(d);
      })
      .catch(() => {
        if (active) setData(null);
      });
    return () => {
      ctrl.abort();
      active = false;
    };
  }, [revision]);
  return (
    <dialog
      ref={dialog}
      data-usage-sheet=""
      aria-label="Usage and credits"
      onClose={close}
      onPointerDown={(e) => {
        // The native resize grip is part of the dialog, just like backdrop clicks.
        // Check where the gesture began so releasing a drag outside cannot dismiss it.
        const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect();
        backdrop.current = e.target === e.currentTarget && (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom);
      }}
      onClick={(e) => {
        if (backdrop.current && e.target === e.currentTarget) close();
        backdrop.current = false;
      }}
      className="m-auto resize min-w-[260px] min-h-[160px] max-h-[86vh] w-[440px] max-w-[94vw] overflow-auto rounded-xl border bg-background p-0 text-sm text-foreground shadow-xl backdrop:bg-black/50"
    >
      <div className="grid min-w-0 grid-cols-1 gap-3 p-4" aria-live="polite" aria-busy={data === undefined}>
        <div className="flex items-center gap-2">
          <ChartNoAxesColumn size={17} />
          <strong>Usage &amp; credits</strong>
          <Button type="button" variant="ghost" size="icon-xs" className="ml-auto" aria-label="Close usage" onClick={close}>
            <X size={15} />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">Subscription quota remaining · Account Pooler</p>
        {data === undefined ? (
          <p className="py-4 text-xs">Reading saved usage…</p>
        ) : !data?.accounts.length ? (
          <p>
            Saved subscription usage is unavailable.
            {typeof document !== "undefined" && document.querySelector(nativeUsage) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  close();
                  document.querySelector<HTMLButtonElement>(nativeUsage)?.click();
                }}
              >
                Open BB usage
              </Button>
            )}
          </p>
        ) : (
          data.accounts.map((a, i) => (
            <section key={i} className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border bg-card p-3" data-credit-plan={a.plan}>
              <div className="flex items-center gap-2">
                <strong>
                  {a.provider} · {a.plan}
                </strong>
                <span
                  className={
                    "ml-auto text-xs " +
                    (a.state === "Ready" ? "text-(--success)" : a.state === "Disabled" ? "text-muted-foreground" : "text-(--warning-text)")
                  }
                >
                  {a.state}
                </span>
              </div>
              {a.windows.length === 0 && <p className="text-xs text-muted-foreground">No current quota available</p>}
              {a.windows.map((w, j) => (
                <div key={j} data-balance={w.stale ? "historical" : "current"} className="grid grid-cols-1 gap-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span>{w.minutes === 10080 ? "Weekly" : w.minutes % 60 === 0 ? w.minutes / 60 + "h window" : w.minutes + " min"}</span>
                    <strong className={w.stale ? "text-muted-foreground" : ""}>
                      {w.stale ? "Last recorded · " : ""}
                      {w.remaining}% left
                    </strong>
                  </div>
                  <div
                    className="h-1.5 overflow-hidden rounded bg-muted"
                    role="meter"
                    aria-label={(w.stale ? "Last recorded " : "") + a.provider + " " + a.plan + " remaining"}
                    aria-valuenow={w.remaining}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className="h-full rounded"
                      style={{
                        width: w.remaining + "%",
                        backgroundColor: w.stale ? "var(--muted-foreground)" : w.remaining < 10 ? "var(--warning)" : "var(--success)",
                        opacity: w.stale ? 0.5 : 1,
                      }}
                    />
                  </div>
                  <div className="flex flex-wrap justify-between gap-x-2 text-[11px] text-muted-foreground">
                    <span>
                      {w.stale ? "Scheduled reset" : "Resets"} ·{" "}
                      {new Date(w.reset).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                    </span>
                    <span>Seen {age(w.observed, data.at)} ago</span>
                  </div>
                </div>
              ))}
            </section>
          ))
        )}
        <p className="text-xs leading-5 text-muted-foreground">
          BB reports the remaining share of each subscription limit. Gray bars show older readings.
        </p>
        <Button type="button" variant="outline" size="sm" disabled={data === undefined} onClick={() => reload((n) => n + 1)}>
          Read usage again
        </Button>
      </div>
    </dialog>
  );
}

export function UsageShortcut({ rail = false, inline = false }: { rail?: boolean; inline?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        size={rail ? "icon-sm" : "sm"}
        variant={inline ? "ghost" : "outline"}
        aria-label="Usage and credits"
        data-provider-usage={inline ? "inline" : "sidebar"}
        title="Usage and credits"
        className={inline ? "shrink-0 text-xs" : rail ? "mx-auto" : "w-full justify-start text-xs"}
        onClick={() => setOpen(true)}
      >
        <ChartNoAxesColumn className="size-4 text-(--success)" />
        {!rail && (inline ? "Usage" : "Usage & credits")}
      </Button>
      {open && <CreditDialog close={() => setOpen(false)} />}
    </>
  );
}

// Host timeline is virtualized. Fold only exact, rendered Account Pooler failures and their adjacent
// rate-limit labels. No mutation of BB rows, no replacement transcript and no suppression of other 429s.
export function PoolErrors({ root }: { root: RefObject<HTMLDivElement | null> }) {
  const [show, setShow] = useState(false);
  const [count, setCount] = useState(0);
  useEffect(() => {
    const container = root.current;
    if (!container) return;
    let frame = 0;
    const touched = new Set<HTMLElement>();
    const clear = () => {
      for (const row of touched) row.removeAttribute("data-pool-fold");
      touched.clear();
    };
    const inspect = () => {
      frame = 0;
      const list = Array.from(container.querySelectorAll<HTMLElement>("[data-timeline-row-id]"));
      const mask = new Set<HTMLElement>();
      let failures = 0;
      for (const [i, row] of list.entries()) {
        const body = row.querySelector<HTMLElement>('[data-message-column="assistant"] [data-markdown-preview]');
        if (!body || !poolError(body.textContent || "")) continue;
        failures++;
        mask.add(row);
        for (const other of [list[i - 1], list[i + 1]]) {
          if (!other?.dataset.timelineRowId?.includes(":error:")) continue;
          const text = other.textContent?.replace(/\s+/g, " ").trim() ?? "";
          const rest = text.replace(/^Provider rate limit reached\s*(?:error)?\s*/i, "");
          if (rest !== text && (!rest || poolError(rest))) mask.add(other);
        }
      }
      for (const old of touched)
        if (!mask.has(old) || show) {
          old.removeAttribute("data-pool-fold");
          touched.delete(old);
        }
      if (!show)
        for (const row of mask)
          if (!touched.has(row)) {
            row.setAttribute("data-pool-fold", "");
            touched.add(row);
          }
      setCount(failures);
    };
    const monitor = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(inspect);
    });
    monitor.observe(container, { subtree: true, childList: true, characterData: true });
    inspect();
    return () => {
      monitor.disconnect();
      cancelAnimationFrame(frame);
      clear();
    };
  }, [root, show]);
  return (
    <>
      <style>{"[data-visual-chat] [data-timeline-row-id][data-pool-fold]{display:none!important}"}</style>
      {count > 0 && (
        <div data-pool-notice={count} className="flex shrink-0 flex-wrap items-center gap-x-2 border-b bg-muted/30 px-3 py-1 text-xs">
          <CircleAlert size={14} className="text-(--warning-text)" />
          <strong>
            {count} provider {count === 1 ? "error" : "errors"}
          </strong>
          <span className="text-muted-foreground">Account Pooler had no eligible account · 429</span>
          <VisualButton
            type="button"
            data-pool-toggle=""
            className="ml-auto inline-flex items-center gap-1 px-1 py-1 text-xs"
            aria-expanded={show}
            onClick={() => setShow(!show)}
          >
            {show ? "Collapse errors" : "Show errors"} {show ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </VisualButton>
          <UsageShortcut inline />
        </div>
      )}
    </>
  );
}
