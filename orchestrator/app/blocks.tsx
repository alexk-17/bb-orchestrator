import { useActionDraft } from "./action-draft.ts";
// Generative UI: draws an agent's typed blocks (blocks.ts) as components, on Needs you cards (and deliverables).
// Requested 2026-11-13: "different cards for like login codes and flows and also better generative ui components".
// On shadcn/ui since 2026-11-17: the sign-in is a muted Card, its code field an Input, a list's ticks Checkboxes, and
// every colour one of bb's tokens.
import { useContext, useEffect, useState, type ReactNode } from "react";
import { UrlLink, experimental_SourceCode as SourceCode } from "@get-bb/plugin-sdk/app";
import type { Block } from "../blocks.ts";
import type { Card } from "../contract.ts";
import { prKey } from "../core/merge-size.ts";
import { PrChip } from "./agent-bits.tsx";
import { KIND_TONES, css } from "./palette.ts";
import { Changes, Checks, Decisions, Diagram, Facts, FlatBlocks, Rca, Verdicts } from "./visual-blocks.tsx";
import { buttonVariants } from "./ui/button.tsx";
import { Card as Frame } from "./ui/card.tsx";
import { Checkbox } from "./ui/checkbox.tsx";
import { Input } from "./ui/input.tsx";
import { cn } from "./ui/utils.ts";
import { Btn, Tag } from "./ui.tsx";

type Pr = Card["prs"][number];
type PrSize = NonNullable<Card["prSize"]>;

/** The selectable lists' unticked items, by block index: the card names them in the answer. */
export type Unticked = ReadonlyMap<number, ReadonlySet<number>>;

/** A block's small heading: plain words, muted (no uppercase labels). */
const LABEL = "text-xs font-medium text-muted-foreground";

/** Seconds left until `at`, ticking each second; null without a time. */
function useLeft(at: string | undefined): number | null {
  const end = at ? Date.parse(at) : NaN;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (Number.isNaN(end)) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [end]);
  return Number.isNaN(end) ? null : Math.max(0, Math.round((end - now) / 1000));
}

function Copy({ text, label = "Copy" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <Btn
      tone="ghost"
      data-copy=""
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
    >
      {done ? "Copied ✓" : label}
    </Btn>
  );
}

function Login({ b, onPaste, busy, draftKey }: { b: Extract<Block, { kind: "login" }>; onPaste: ((value: string) => void) | null; busy: boolean; draftKey: string }) {
  const left = useLeft(b.expires_at);
  const expired = left === 0;
  const [value, setValue] = useActionDraft(draftKey, "");
  const clock = left === null ? null : expired ? "Expired" : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left`;
  return (
    <Frame data-block="login" data-expired={expired || undefined} className={cn("gap-3 bg-muted/50 p-3 shadow-none", expired && "opacity-70")}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">Sign in · {b.service}</span>
        {b.account ? <Tag>{b.account}</Tag> : null}
        {clock ? (
          <span data-clock="" className={cn("ml-auto text-xs font-semibold tabular-nums", expired ? "text-(--destructive-text)" : left !== null && left < 120 && "text-(--warning-text)")}>
            {clock}
          </span>
        ) : null}
      </div>
      {b.code ? (
        <div className="flex flex-wrap items-center gap-3">
          <code data-code="" className="orch-mono rounded-md border bg-background px-3 py-1.5 text-xl font-bold tracking-[.18em]">
            {b.code}
          </code>
          <Copy text={b.code} label="Copy code" />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <UrlLink href={b.url} data-login-open="" className={cn(buttonVariants({ size: "sm" }), "no-underline")}>
          Open sign-in page ↗
        </UrlLink>
        <Copy text={b.url} label="Copy link" />
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={b.url}>
          {(() => {
            try {
              return new URL(b.url).host;
            } catch {
              return "";
            }
          })()}
        </span>
      </div>
      {b.paste && onPaste ? (
        // never kept in the page or the decision: it goes to the asker as a file path (server.ts, secret route)
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (value.trim()) onPaste(value);
          }}
        >
          <Input
            data-paste=""
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={value}
            maxLength={4000}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Paste the code the page gives you"
            className="h-8 w-auto min-w-0 flex-1 bg-background"
          />
          <Btn type="submit" data-paste-send="" disabled={busy || !value.trim()}>
            Send code
          </Btn>
          <span className="w-full text-xs text-muted-foreground">Sent straight to the agent as a file it reads once; not saved with the card.</span>
        </form>
      ) : null}
    </Frame>
  );
}

function Steps({ b }: { b: Extract<Block, { kind: "steps" }> }) {
  return (
    <div data-block="steps" className="grid gap-1.5">
      {b.title ? <div className={LABEL}>{b.title}</div> : null}
      <ol className="m-0 grid list-none gap-1.5 p-0">
        {b.items.map((s, i) => (
          <li key={i} className="flex items-start gap-2.5">
            <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium tabular-nums">
              {i + 1}
            </span>
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {s.text}
              {s.expect ? <span className="block text-xs text-muted-foreground">You should see: {s.expect}</span> : null}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function PrBlock({ b, pr, size }: { b: Extract<Block, { kind: "pr" }>; pr: Pr | null; size: PrSize | null }) {
  const n = /\/pull\/(\d+)/.exec(b.url)?.[1];
  return (
    <div data-block="pr" className="grid min-w-0 gap-1">
      <div className="flex flex-wrap items-center gap-2">
        {pr ? (
          <PrChip pr={pr} />
        ) : (
          <UrlLink href={b.url} className="no-underline hover:underline">
            <Tag>PR {n ? `#${n}` : "link"}</Tag>
          </UrlLink>
        )}
        {b.note ? <span className="text-xs text-muted-foreground">{b.note}</span> : null}
      </div>
      {size ? (
        <div data-pr-size="" className="text-xs tabular-nums text-muted-foreground">
          {size.line}
        </div>
      ) : null}
      {size?.changed ? (
        <div data-pr-changed="" className="text-xs font-medium tabular-nums" style={{ color: css(KIND_TONES.deferred) }}>
          {size.changed}
        </div>
      ) : null}
    </div>
  );
}

function List({ b, off, toggle }: { b: Extract<Block, { kind: "list" }>; off: ReadonlySet<number>; toggle: ((i: number) => void) | null }) {
  const n = b.items.length - off.size;
  return (
    <div data-block="list" className="grid gap-1">
      <div className="flex items-center gap-2 text-xs">
        {b.title ? <span className={LABEL}>{b.title}</span> : null}
        <span className="ml-auto text-muted-foreground">{b.selectable ? `${n} of ${b.items.length} selected` : `${b.items.length} items`}</span>
      </div>
      <ul className="m-0 grid max-h-64 list-none gap-0 divide-y overflow-y-auto rounded-lg border p-0">
        {b.items.map((it, i) => (
          <li key={i} className={cn("flex min-h-9 items-center [@media(pointer:coarse)]:min-h-11 gap-2 px-3 py-1.5 text-sm", off.has(i) && "text-muted-foreground line-through")}>
            {b.selectable && toggle ? <Checkbox data-list-item={i} checked={!off.has(i)} onCheckedChange={() => toggle(i)} aria-label={it.label} className="relative after:absolute after:-inset-1 after:content-[''] [@media(pointer:coarse)]:after:-inset-[15px]" /> : null}
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{it.url ? <UrlLink href={it.url}>{it.label}</UrlLink> : it.label}</span>
            {it.meta ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{it.meta}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Command({ b }: { b: Extract<Block, { kind: "command" }> }) {
  return (
    <div data-block="command" className="grid min-w-0 gap-1">
      <div className="flex items-center gap-2 text-xs">
        <span className={LABEL}>Command</span>
        {b.where ? <Tag>{b.where}</Tag> : null}
        <span className="ml-auto" />
        <Copy text={b.text} />
      </div>
      <div className="min-w-0 max-w-full overflow-hidden rounded-lg border">
        <SourceCode content={b.text} path={`command.${b.language ?? "sh"}`} overflow="wrap" />
      </div>
    </div>
  );
}

/**
 * Every block in order. `onPaste` sends a login block's pasted code (null where nothing can be answered); `unticked`
 * and `onToggle` hold a selectable list's choices for the card's answer. `only` draws just those indices (a list's
 * choices stay keyed by its index in `blocks`).
 */
export function Blocks({ blocks, draftKey, prs, prSize = null, onPaste = null, busy = false, unticked = new Map(), onToggle = null, only = null }: { blocks: readonly Block[]; draftKey?: string; prs?: readonly Pr[]; prSize?: PrSize | null; onPaste?: ((value: string) => void) | null; busy?: boolean; unticked?: Unticked; onToggle?: ((block: number, item: number) => void) | null; only?: readonly number[] | null }) {
  const shown = only ? blocks.map((_, i) => i).filter((i) => only.includes(i)) : blocks.map((_, i) => i);
  const flat = useContext(FlatBlocks);
  if (shown.length === 0) return null;
  const none = new Set<number>();
  const pad = (key: number, el: ReactNode) => (flat ? <div key={key} className="px-4 pt-3">{el}</div> : el);
  return (
    <div data-blocks="" className={flat ? "grid min-w-0" : "mt-3 grid min-w-0 gap-3"}>
      {shown.map((i) => {
        const b = blocks[i]!;
        switch (b.kind) {
          case "login":
            return pad(i, <Login key={i} draftKey={`${draftKey}:login:${i}`} b={b} onPaste={onPaste} busy={busy} />);
          case "steps":
            return pad(i, <Steps key={i} b={b} />);
          case "pr":
            return pad(i, <PrBlock key={i} b={b} pr={prs?.find((p) => p.url === b.url) ?? null} size={prSize && prKey(prSize.url) === prKey(b.url) ? prSize : null} />);
          case "list":
            return pad(i, <List key={i} b={b} off={unticked.get(i) ?? none} toggle={onToggle ? (j) => onToggle(i, j) : null} />);
          case "facts":
            return <Facts key={i} b={b} />;
          case "command":
            return pad(i, <Command key={i} b={b} />);
          case "checks":
            return <Checks key={i} b={b} />;
          case "diagram":
            return <Diagram key={i} b={b} />;
          case "decisions":
            return <Decisions key={i} b={b} />;
          case "changes":
            return <Changes key={i} b={b} />;
          case "rca":
            return <Rca key={i} b={b} />;
          case "verdicts":
            return <Verdicts key={i} b={b} />;
        }
      })}
    </div>
  );
}

/** The answer's words for what the owner unticked, or "" when they left every list whole. */
export function untickedText(blocks: readonly Block[], unticked: Unticked): string {
  return blocks
    .flatMap((b, i) => {
      const off = unticked.get(i);
      if (b.kind !== "list" || !off || off.size === 0) return [];
      return [`Left out of ${b.title ? JSON.stringify(b.title) : "the list"}: ${[...off].sort((x, y) => x - y).map((j) => b.items[j]?.label ?? "").join("; ")}`];
    })
    .join("\n");
}
