import {ProjectPill} from "./project-pill.tsx";
import { VisualButton } from "./ui/visual-button.tsx";
import { LiveContext } from "./chat-widgets.tsx";
import { Button } from "./ui/button.tsx";
import { useContext, useState } from "react";
import { useComposers, type PluginMessageDirectiveProps } from "@get-bb/plugin-sdk/app";
import { proposal, scopeDraft, type Scope } from "./visual-updates.ts";

export function ScopeProposal({ attributes, source, message }: PluginMessageDirectiveProps) {
  const p = proposal(attributes);
  if (!p) return <code>{source}</code>;
  return <ScopeEditor key={source} proposal={p} threadId={message.threadId} />;
}

export function ScopeEditor({ proposal: p, threadId }: { proposal: Scope; threadId: string }) {
  const [off, setOff] = useState<number[]>([]);
  const selected = p.choices.filter((_, i) => !off.includes(i));
  const [count, setCount] = useState(String(p.cases));
  const [hidden, setHidden] = useState(false);
  const matches = useComposers().filter((c) => c.scope.kind === "thread" && c.scope.threadId === threadId);
  const composer = matches.length === 1 ? matches[0] : null;
  const samples = Number(count);
  const draft = scopeDraft(p, selected, samples);
  const estimate = p.costs && samples === p.cases && draft ? p.costs.reduce((sum, c, i) => sum + (off.includes(i) ? 0 : c), 0) : null;
  const insert = () => {
    if (draft && composer) {
      composer.insert(draft, { at: "end", block: true });
      composer.focus();
    }
  };
  if (hidden)
    return (
      <Button type="button" variant="ghost" size="xs" className="text-xs underline" onClick={() => setHidden(false)}>
        Show scope · {p.project}
      </Button>
    );
  return (
    <section
      data-scope-proposal=""
      aria-label="Scope proposal"
      className="my-2 grid grid-cols-1 min-w-0 gap-2 rounded-lg border bg-card p-3 text-sm text-card-foreground"
    >
      <div className="flex items-center justify-between gap-2">
        <strong className="truncate">{p.project} · Experiment scope</strong>
        <Button type="button" variant="ghost" size="xs" className="text-xs text-muted-foreground" onClick={() => setHidden(true)}>
          Hide
        </Button>
      </div>
      {p.choices.map((choice, i) => (
        <label key={choice} className="flex min-w-0 cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5">
          <input
            type="checkbox"
            checked={selected.includes(choice)}
            onChange={(e) => setOff(e.target.checked ? off.filter((x) => x !== i) : [...off, i])}
          />
          <span className="min-w-0 flex-1 truncate" title={choice}>
            {choice}
          </span>
          {p.recommended === i + 1 && <span className="rounded bg-muted px-1 text-xs">Suggested</span>}
          <span className="text-xs tabular-nums text-muted-foreground">{selected.includes(choice) && draft ? samples + " cases" : "—"}</span>
        </label>
      ))}
      <div className="flex h-1.5 gap-1" aria-hidden>
        {p.choices.map((v, i) => (
          <span key={v} className={"flex-1 rounded-sm " + (off.includes(i) ? "bg-muted" : "bg-primary")} />
        ))}
      </div>
      {p.costs && (
        <span className="text-xs text-muted-foreground">
          {estimate == null ? "Re-estimate required for this sample" : "Estimated USD " + estimate.toFixed(2)}
        </span>
      )}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={!draft || samples <= 1}
          onClick={() => setCount(String(Math.ceil(samples / 2)))}
        >
          Halve
        </Button>
        <label>
          Cases each{" "}
          <input
            className="w-20 rounded border bg-background px-1.5 py-1"
            type="number"
            min="1"
            max="99999"
            value={count}
            onChange={(e) => setCount(e.target.value)}
          />
        </label>
        <strong className="tabular-nums">{draft ? selected.length * samples + " total" : "Check selection"}</strong>
        {composer ? (
          <Button
            type="button"
            size="xs"
            data-scope-draft=""
            className="ml-auto rounded-md bg-primary px-2 py-1.5 text-primary-foreground disabled:opacity-50"
            disabled={!draft || !!composer.text?.includes(draft)}
            onClick={insert}
          >
            {draft && composer.text?.includes(draft) ? "In draft" : "Add to draft"}
          </Button>
        ) : null}
      </div>
      {draft && !composer ? <p className="select-text text-xs text-muted-foreground">{draft}</p> : null}
    </section>
  );
}

export function ProjectTag({ attributes, source }: PluginMessageDirectiveProps) {
  const ctx = useContext(LiveContext);
  const name = attributes.project;
  const matches=ctx?.projects.filter(p=>p.slug===name || p.name===name)??[];
  if(ctx && matches.length===1) return <ProjectPill project={matches[0]} select={()=>ctx.onProject?.(matches[0].slug)}/>;
  return name && name.length <= 64 && !/[\n\r]/.test(name) ? (
    <span className="inline-flex max-w-full truncate rounded-full border bg-muted px-2 py-0.5 text-xs font-medium">{name}</span>
  ) : (
    <code>{source}</code>
  );
}
