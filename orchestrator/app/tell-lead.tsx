import { useEffect, useState } from "react";
import { parseTellLeadQuery, tellLeadItems, tellLeadWrite, type Project, type TellLeadItem } from "./projects-model.ts";
import { echoResult, echoSending, markSeenAfterSend } from "./direct-line.tsx";
import { gate, write } from "./store.ts";
import { Button } from "./ui/button.tsx";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "./ui/command.tsx";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog.tsx";
import { ReplyField } from "./reply-composer.tsx";
import { Kbd } from "./ui/kbd.tsx";
import { ArrowLeft, MessageSquare, Play, RotateCcw, Send } from "lucide-react";

export const tellLeadCss = `
[data-desktop-projects] .p-cmd-btn {
  width: 100%;
  height: 36px;
  padding: 0 10px;
  border-radius: 8px;
  border-color: var(--input);
  background: var(--background);
  justify-content: flex-start;
  gap: 8px;
  font-size: 13px;
  font-weight: 400;
  color: var(--p-subtle);
}
[data-desktop-projects] .p-cmd-btn:hover {
  color: var(--foreground);
}
[data-desktop-projects] .p-cmd-kbd {
  margin-left: auto;
  font-size: 11px;
}
@media (pointer: coarse) {
  [data-desktop-projects] .p-cmd-btn {
    min-height: 44px;
    height: 44px;
  }
}
`;

export function TellLeadTrigger({ onOpen }: { onOpen: () => void }) {
  return (
    <Button
      type="button"
      variant="outline"
      className="p-cmd-btn"
      aria-label="Tell a lead what to do"
      data-cmd-open=""
      onClick={onOpen}
    >
      <MessageSquare className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">Tell a lead what to do…</span>
      <Kbd className="p-cmd-kbd">⌘K</Kbd>
    </Button>
  );
}

type Target = { kind: "lead"; slug: string; label: string } | { kind: "cos"; label: string };

export function TellLeadPanel({
  projects,
  cos,
  busy,
  onSendLead,
  onSendCos,
  onWake,
  onClose,
}: {
  projects: readonly Project[];
  cos: string;
  busy: boolean;
  onSendLead: (slug: string, text: string) => void;
  onSendCos: (text: string) => void;
  onWake: (action: { kind: "resume" | "startLead" | "restore"; slug: string }) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [target, setTarget] = useState<Target | null>(null);
  const [text, setText] = useState("");
  const items = tellLeadItems(projects, cos, query);
  const messageItems = items.filter((i) => i.kind === "lead" || i.kind === "cos");
  const wakeItems = items.filter((i): i is Extract<TellLeadItem, { kind: "resume" | "startLead" | "restore" }> =>
    i.kind === "resume" || i.kind === "startLead" || i.kind === "restore",
  );
  const [selected, setSelected] = useState(() => items[0]?.id ?? "");

  const pickItem = (item: TellLeadItem) => {
    if (item.kind === "lead") {
      const { inlineText } = parseTellLeadQuery(query);
      setTarget({ kind: "lead", slug: item.slug, label: `lead:${item.slug}` });
      setText(inlineText);
      return;
    }
    if (item.kind === "cos") {
      const { inlineText } = parseTellLeadQuery(query);
      setTarget({ kind: "cos", label: cos });
      setText(inlineText);
      return;
    }
    onWake({ kind: item.kind, slug: item.slug });
    onClose();
  };

  const submit = () => {
    const trimmed = text.trim();
    // the live lock, not the prop: a second press before the bar closes would be refused and put the sent words back
    if (!target || !trimmed || busy || gate.lock) return;
    if (target.kind === "lead") onSendLead(target.slug, trimmed);
    else onSendCos(trimmed);
    onClose();
  };

  if (target) {
    return (
      <div className="flex flex-col gap-3 p-4" data-tell-lead-dialog="" data-tell-lead-compose={target.label}>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="[@media(pointer:coarse)]:min-h-11"
            onClick={() => setTarget(null)}
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Back
          </Button>
          <span className="truncate text-sm font-semibold text-foreground">To {target.label}</span>
        </div>
        <ReplyField
          autoFocus
          maxLength={4000}
          value={text}
          placeholder={`Message ${target.label}…`}
          aria-label={`Message ${target.label}`}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey) && !e.nativeEvent.isComposing) {
              e.preventDefault();
              // a held Enter that picked the lead must not also send
              if (!e.repeat) submit();
            }
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {target.kind === "lead"
              ? `Tracked direct message · ${cos} gets a copy · Holds 48h · Not an approval`
              : `Tracked message to ${cos}`}
          </span>
          <Button
            type="button"
            size="sm"
            className="[@media(pointer:coarse)]:min-h-11"
            disabled={busy || !text.trim()}
            data-tell-lead-send=""
            onClick={submit}
          >
            <Send className="size-3.5" aria-hidden />
            Send
          </Button>
        </div>
      </div>
    );
  }

  const allItems = tellLeadItems(projects, cos, "");
  const shownIds = new Set(items.map((i) => i.id));
  const hidden = { display: "none" } as const;
  const allMsg = allItems.filter((i) => i.kind === "lead" || i.kind === "cos");
  const allWake = allItems.filter((i): i is Extract<TellLeadItem, { kind: "resume" | "startLead" | "restore" }> =>
    i.kind === "resume" || i.kind === "startLead" || i.kind === "restore",
  );

  return (
    <Command
      shouldFilter={false}
      loop
      value={selected}
      onValueChange={setSelected}
      data-tell-lead-dialog=""
      className="h-auto"
    >
      <CommandInput
        autoFocus
        value={query}
        onValueChange={(next) => {
          setQuery(next);
          const m = tellLeadItems(projects, cos, next);
          setSelected(m[0]?.id ?? "");
        }}
        placeholder="Tell a lead what to do, or wake a project…"
        aria-label="Tell a lead what to do"
      />
      <CommandList>
        {items.length === 0 ? <div className="py-6 text-center text-sm text-muted-foreground">No matching leads or projects.</div> : null}
        {allMsg.length > 0 ? (
          <CommandGroup heading="Message a lead" style={messageItems.length > 0 ? undefined : hidden}>
            {allMsg.map((item) => (
              <CommandItem
                key={item.id}
                value={item.id}
                disabled={!shownIds.has(item.id)}
                style={shownIds.has(item.id) ? undefined : hidden}
                className="min-h-10 [@media(pointer:coarse)]:min-h-11"
                onSelect={() => pickItem(item)}
              >
                <MessageSquare className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{item.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.sub}</span>
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
        {allMsg.length > 0 && allWake.length > 0 ? (
          <CommandSeparator style={messageItems.length > 0 && wakeItems.length > 0 ? undefined : hidden} />
        ) : null}
        {allWake.length > 0 ? (
          <CommandGroup heading="Off the clock" style={wakeItems.length > 0 ? undefined : hidden}>
            {allWake.map((item) => (
              <CommandItem
                key={item.id}
                value={item.id}
                disabled={!shownIds.has(item.id)}
                style={shownIds.has(item.id) ? undefined : hidden}
                className="min-h-10 [@media(pointer:coarse)]:min-h-11"
                onSelect={() => pickItem(item)}
              >
                {item.kind === "restore" ? (
                  <RotateCcw className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                ) : (
                  <Play className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{item.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.sub}</span>
                </span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}
      </CommandList>
    </Command>
  );
}

export function TellLeadDialog({
  open,
  onOpenChange,
  projects,
  cos,
  busy,
  after,
  onTalk,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projects: readonly Project[];
  cos: string;
  busy: boolean;
  after: () => void;
  onTalk: (slug: string, seen?: boolean) => void;
}) {
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (open) setNonce((n) => n + 1);
  }, [open]);

  const sendLead = (slug: string, text: string) => {
    const w = tellLeadWrite({ kind: "lead", slug }, text);
    // the sheet opens at once and shows the message as sent; a failed send says so there and puts the words back.
    // The replies are marked seen only once the message is through: a write before it would lock it out.
    const sent = echoSending(slug, text);
    // a task of its own: closing the bar and opening the sheet each restyle bb's page, and together they block too long
    setTimeout(() => onTalk(slug, false), 0);
    const p = projects.find((x) => x.slug === slug);
    void write(w.path, w.body, { kind: "other", where: w.where, after }).then((res) => {
      echoResult(slug, sent, text, res, true);
      if (res?.ok && p) void markSeenAfterSend(p, after);
    });
  };
  const sendCos = (text: string) => {
    const w = tellLeadWrite({ kind: "cos" }, text);
    void write(w.path, w.body, { kind: "other", where: w.where, after });
  };
  const wake = (action: { kind: "resume" | "startLead" | "restore"; slug: string }) => {
    const w = tellLeadWrite(action);
    void write(w.path, w.body, { kind: "other", where: w.where, after });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader className="sr-only">
        <DialogTitle>Tell a lead what to do</DialogTitle>
        <DialogDescription>Send a tracked direct message or wake an off-the-clock project.</DialogDescription>
      </DialogHeader>
      <DialogContent className="overflow-hidden p-0 sm:max-w-lg">
        {open ? (
          <TellLeadPanel
            key={nonce}
            projects={projects}
            cos={cos}
            busy={busy}
            onSendLead={sendLead}
            onSendCos={sendCos}
            onWake={wake}
            onClose={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
