import { useContext, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, LoaderCircle } from "lucide-react";
import { Markdown } from "@get-bb/plugin-sdk/app";
import { Badge } from "./ui/badge.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible.tsx";
import { CompactBar, ReplyField } from "./reply-composer.tsx";
import { cn } from "./ui/utils.ts";
import { Btn } from "./ui.tsx";
import { pickedClass, reservesBadgeRow } from "./option-tiles.ts";
import { optionData } from "./answer-option.ts";
import { FlatBlocks } from "./visual-blocks.tsx";

/** A card's quiet line under its title, and the fixed slot on its right where the time and the mark take turns. */
export const META = "m-0 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground [overflow-wrap:anywhere]";
export const WHEN = "w-28 flex-none text-right text-xs leading-5 whitespace-nowrap text-muted-foreground";

export type Opt = {
  key: string;
  label: string;
  detail?: string | null;
  recommended?: boolean;
  /** Multi-pick: whether it is ticked (undefined for an option that answers at once) */
  pressed?: boolean;
  /** data-* attributes for the button (the tests and the arming read them) */
  data: Record<string, string | undefined>;
  /** A card's answer: numbered for the 1–4 keys in the order drawn */
  answer?: { option: string; armed: boolean };
  busy?: boolean;
  onPick: () => void;
};

export function recommendedFirst<T extends { recommended?: boolean }>(options: readonly T[]) {
  return [...options].sort((a, b) => Number(!!b.recommended) - Number(!!a.recommended));
}

export function Options({ options, disabled, label = "Options", tall = false, extra, flat = false }: { options: Opt[]; disabled: boolean; label?: string; tall?: boolean; extra?: ReactNode; flat?: boolean }) {
  const sorted = recommendedFirst(options);
  if (flat)
    return (
      <div role="group" aria-label={label} data-options="" className="mx-4 mt-3 divide-y divide-input overflow-hidden rounded-lg border border-input bg-input/30">
        {sorted.map((o, i) => (
          <Btn
            key={o.key}
            tone="ghost"
            className="h-auto min-h-11 w-full flex-col items-stretch justify-start gap-1 rounded-none p-3 text-start font-normal whitespace-normal"
            aria-pressed={o.pressed}
            disabled={disabled}
            onClick={o.onPick}
            {...o.data}
            {...(o.answer && optionData(o.answer.option, i + 1, o.answer.armed, o.label))}
          >
            <span className="flex w-full flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 text-[15px] leading-[22px] font-medium [overflow-wrap:anywhere]">{o.label}</span>
              {o.busy ? <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-label="Sending" /> : o.recommended || o.pressed ? <Badge variant="secondary">{o.pressed ? "Picked" : "Recommended"}</Badge> : null}
            </span>
            {o.detail && <span className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{o.detail}</span>}
          </Btn>
        ))}
      </div>
    );
  const tiles = sorted.some((o) => (o.detail && o.detail.trim() !== "") || o.label.length > 32);
  if (!tiles) {
    return (
      <div role="group" aria-label={label} className="mt-3 flex flex-wrap gap-2">
        {sorted.map((o, i) => {
          const primary = o.pressed ?? o.recommended;
          return (
            <Btn key={o.key} tone={primary ? "primary" : "outline"} className={cn("h-auto min-h-8 max-w-full border text-start whitespace-normal [overflow-wrap:anywhere]", primary && "border-transparent", tall && "min-h-11 px-3")} aria-pressed={o.pressed} disabled={disabled} onClick={o.onPick} {...o.data} {...(o.answer && optionData(o.answer.option, i + 1, o.answer.armed, o.label))}>
              {o.label}
            </Btn>
          );
        })}
        {extra ? <span className="ml-auto flex shrink-0 items-center gap-1">{extra}</span> : null}
      </div>
    );
  }
  // Recommended has a row under the words, kept on every tile while any tile has it, so tiles stay equal; none when no tile has one
  const badges = reservesBadgeRow(sorted);
  return (
    <div role="group" aria-label={label} className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-2" data-tiles="">
      {sorted.map((o, i) => (
        <Btn
          key={o.key}
          tone="outline"
          className={cn("h-auto w-full flex-col items-start justify-start gap-1 p-3 text-start whitespace-normal", o.pressed && "border-primary bg-accent [&:is(.dark_*)]:border-primary [&:is(.dark_*)]:bg-accent")}
          aria-pressed={o.pressed}
          disabled={disabled}
          onClick={o.onPick}
          {...o.data}
          {...(o.answer && optionData(o.answer.option, i + 1, o.answer.armed, o.label))}
        >
          {/* Picked is in the title row, always laid out and only shown by a pick, so a pick moves nothing */}
          <span className="flex w-full items-start justify-between gap-2" data-tile-title="">
            <span className="text-sm font-medium [overflow-wrap:anywhere]">{o.label}</span>
            {o.pressed !== undefined ? (
              <Badge variant="outline" className={pickedClass(o.pressed)}>
                Picked
              </Badge>
            ) : null}
          </span>
          {o.detail ? <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{o.detail}</span> : null}
          {badges ? (
            // under the words, so a narrow tile never squeezes its title beside the badge
            <span className="mt-1 flex h-5 gap-1.5">{o.recommended ? <Badge variant="secondary">Recommended</Badge> : null}</span>
          ) : null}
        </Btn>
      ))}
      {extra ? <span className="col-span-full flex justify-end gap-1">{extra}</span> : null}
    </div>
  );
}

/** What More opens: the context as Markdown, then the parts that explain (Details, and a phone card's title tap). */
export function MoreBody({ markdown, children }: { markdown: string; children?: ReactNode }) {
  return (
    <div className="orch-md mt-1 text-sm text-foreground [overflow-wrap:anywhere]">
      {markdown ? <Markdown content={markdown} /> : null}
      {children}
    </div>
  );
}

/** Context, and the parts that explain rather than act: always closed behind a quiet "More" (2026-11-14, no prose on cards). */
export function Details({ markdown, children }: { markdown: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2" data-context="" data-open={open ? "" : undefined}>
      <Btn tone="ghost" size="sm" className="-ml-2 gap-1 text-muted-foreground" data-more="" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} aria-hidden />
        {open ? "Less" : "More"}
      </Btn>
      {open ? <MoreBody markdown={markdown}>{children}</MoreBody> : null}
    </div>
  );
}

/**
 * A closed fold (shadcn's Collapsible) for a deliverable's Details, History and outputs. Its content stays in the page
 * while closed, only hidden, so its order is the same open or closed (the less-text rules read it there).
 */
export function Fold({ label, className, children, ...data }: { label: ReactNode; className?: string; children: ReactNode; [data: `data-${string}`]: string | undefined }) {
  const [open, setOpen] = useState(false);
  if (useContext(FlatBlocks))
    return (
      <Collapsible open={open} onOpenChange={setOpen} className="mt-3.5" {...data}>
        <CollapsibleTrigger asChild>
          <Btn tone="ghost" className="h-auto min-h-11 w-full max-w-full justify-start gap-2 rounded-none border-y px-4 py-3 text-start font-medium whitespace-normal" data-fold-toggle="">
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{label}</span>
            <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden />
          </Btn>
        </CollapsibleTrigger>
        <CollapsibleContent forceMount className="data-[state=closed]:hidden">
          {children}
        </CollapsibleContent>
      </Collapsible>
    );
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={className} {...data}>
      <CollapsibleTrigger asChild>
        {/* the label wraps (2026-11-21): one long "Details: …" line pushed the phone's whole page sideways */}
        <Btn tone="ghost" size="sm" className="-ml-2 h-auto min-h-7 max-w-full items-start justify-start gap-1 py-1.5 text-start font-normal whitespace-normal text-muted-foreground" data-fold-toggle="">
          <ChevronRight className={cn("mt-px size-3.5 transition-transform", open && "rotate-90")} aria-hidden />
          <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
        </Btn>
      </CollapsibleTrigger>
      <CollapsibleContent forceMount className="data-[state=closed]:hidden">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * "Other": always open (on a phone, a tap on Other opens it, focused). 2026-11-21, the owner: "we need to fix the text
 * bars for like the 'other' option or request changes back to the same one that's there for the talk directly to lead":
 * the compact bar, a bordered field that grows with the text and Send beside it. ⌘/Ctrl+Enter sends from inside it.
 */
export function OtherBox({ value, onChange, onSend, disabled, placeholder, sendLabel = "Send" }: { value: string; onChange: (v: string) => void; onSend: () => void; disabled: boolean; placeholder: string; sendLabel?: string }) {
  return (
    <CompactBar
      className="mt-3"
      field={
        <ReplyField
          data-note=""
          aria-label="Your own answer"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              if (!disabled && value.trim() !== "") onSend();
            }
          }}
          maxLength={4000}
          placeholder={placeholder}
        />
      }
      actions={
        <Btn tone="primary" data-note-send="" disabled={disabled || value.trim() === ""} onClick={onSend}>
          {sendLabel}
        </Btn>
      }
    />
  );
}

/**
 * Only what bb's host Markdown needs inside a card: its paragraphs, lists and headings at the card's own size. Scope
 * injects it too (scope.tsx), so the name stays.
 */
export const answerCss = /* css */ `
[data-orch] .orch-md :where(p, li, td, th, blockquote) { font-size: 13px !important; line-height: 20px !important; }
[data-orch] .orch-md :where(p) { margin: 0 0 6px !important; }
[data-orch] .orch-md :where(ul, ol) { margin: 0 0 6px !important; padding-left: 18px !important; }
[data-orch] .orch-md :where(li) { margin: 2px 0 !important; }
[data-orch] .orch-md :where(h1, h2, h3, h4) { margin: 8px 0 4px !important; font-size: 13px !important; line-height: 20px !important; font-weight: 600; }
[data-orch] .orch-md > :last-child, [data-orch] .orch-md > * > :last-child { margin-bottom: 0 !important; }
`;
