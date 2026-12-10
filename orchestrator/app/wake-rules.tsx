import { Fragment, useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { z } from "zod";
import { ChevronDown, Lock, RotateCcw } from "lucide-react";
import {
  WRITES,
  type WakeRulesViewData,
  type wakeRuleProposalDecisionBody,
  type wakeRuleResetBody,
  type wakeRuleTierBody,
  type wakeRuleWindowBody,
} from "../contract.ts";
import { DEFAULT_LOW_WINDOW_MINUTES, MAX_LOW_WINDOW_MINUTES, MIN_LOW_WINDOW_MINUTES, type UrgencyTier } from "../core/wake-rules.ts";
import { gate, useGate, write } from "./store.ts";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./ui/alert-dialog.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible.tsx";
import { Input } from "./ui/input.tsx";
import { Item, ItemActions, ItemContent, ItemFooter, ItemGroup, ItemSeparator, ItemTitle } from "./ui/item.tsx";
import { Label } from "./ui/label.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.tsx";
import { Btn, Muted, PageError, ReadState, Section, Tag, when } from "./ui.tsx";

type WakeRulesQuery = {
  data: WakeRulesViewData | undefined;
  error: { message: string } | null;
  refetch: () => Promise<void>;
};

export function WakeRulesView({
  q,
  refetchAll,
  embedded = false,
}: {
  q: WakeRulesQuery;
  refetchAll: () => void;
  embedded?: boolean;
}) {
  useGate();
  const data = q.data;
  const busy = gate.lock !== null;
  const [windowInput, setWindowInput] = useState("");
  const [windowError, setWindowError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [decided, setDecided] = useState<ReadonlySet<string>>(() => new Set());
  const decidedRef = useRef(new Set<string>());
  const [syncRev, setSyncRev] = useState(0);
  const windowId = useId();

  useEffect(() => {
    if (data) setWindowInput(String(data.rules.lowWindowMinutes));
  }, [data?.rules.lowWindowMinutes, data?.rules.updatedAt, syncRev]);

  const afterWrite = () => {
    setWindowError(null);
    setSyncRev((n) => n + 1);
    refetchAll();
  };

  const setTier = (kind: z.input<typeof wakeRuleTierBody>["kind"], tier: UrgencyTier) => {
    const body: z.input<typeof wakeRuleTierBody> = { kind, tier };
    void write(WRITES.wakeRuleTier, body, { kind: "other", where: "wake-rules", after: afterWrite });
  };

  const saveWindow = async (e: FormEvent) => {
    e.preventDefault();
    const n = Number(windowInput.trim());
    if (!Number.isInteger(n) || n < MIN_LOW_WINDOW_MINUTES || n > MAX_LOW_WINDOW_MINUTES) {
      setWindowError(`Enter a whole number from ${MIN_LOW_WINDOW_MINUTES} to ${MAX_LOW_WINDOW_MINUTES} minutes.`);
      return;
    }
    setWindowError(null);
    const body: z.input<typeof wakeRuleWindowBody> = { lowWindowMinutes: n };
    await write(WRITES.wakeRuleWindow, body, { kind: "other", where: "wake-rules", after: afterWrite });
  };

  const decideProposal = async (id: string, decision: "apply" | "dismiss") => {
    if (decidedRef.current.has(id)) return;
    decidedRef.current.add(id);
    setDecided((prev) => new Set(prev).add(id));
    const body: z.input<typeof wakeRuleProposalDecisionBody> = { id, decision };
    const out = await write(WRITES.wakeRuleProposal, body, { kind: "other", where: "wake-rules", after: afterWrite });
    if (!out?.ok) {
      decidedRef.current.delete(id);
      setDecided((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const resetDefaults = async () => {
    const body: z.input<typeof wakeRuleResetBody> = {};
    const out = await write(WRITES.wakeRuleReset, body, { kind: "other", where: "wake-rules", after: afterWrite });
    if (out?.ok) setResetOpen(false);
  };

  const openProposals = (data?.proposals ?? []).filter((p) => p.state === "open" && !decided.has(p.id));

  return (
    <div className={embedded ? "flex w-full min-w-0 flex-col gap-4" : "mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 pb-8"} data-wake-rules-page="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {embedded ? <h2 className="m-0 text-sm font-semibold">Wake rules</h2> : <h1 className="m-0 text-base font-semibold">Wake rules</h1>}
        <AlertDialog open={resetOpen} onOpenChange={setResetOpen}>
          <AlertDialogTrigger asChild>
            <Btn
              size="sm"
              icon={<RotateCcw className="size-3.5" />}
              data-wake-rules-reset=""
              className="[@media(pointer:coarse)]:min-h-11"
              disabled={busy || !data}
            >
              Reset defaults
            </Btn>
          </AlertDialogTrigger>
          <AlertDialogContent size="sm">
            <AlertDialogHeader>
              <AlertDialogTitle>Reset wake rules to defaults?</AlertDialogTitle>
              <AlertDialogDescription>
                Every kind returns to its default tier and the low-urgency batch window resets to {DEFAULT_LOW_WINDOW_MINUTES} minutes.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <PageError where="wake-rules" />
            <AlertDialogFooter>
              <AlertDialogCancel className="[@media(pointer:coarse)]:min-h-11" disabled={busy}>
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                data-wake-rules-reset-confirm=""
                className="[@media(pointer:coarse)]:min-h-11"
                disabled={busy}
                onClick={(e) => {
                  e.preventDefault();
                  void resetDefaults();
                }}
              >
                Reset
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>

      <PageError where="wake-rules" />

      {!data ? (
        <ReadState q={q} what="wake rules" />
      ) : (
        <>
          {openProposals.length > 0 ? (
            <Section title="Proposed changes" count={openProposals.length} data-wake-proposals-section="">
              <ItemGroup>
                {openProposals.map((p, idx) => (
                  <Fragment key={p.id}>
                    {idx > 0 ? <ItemSeparator /> : null}
                    <Item size="sm" className="min-w-0 flex-wrap items-start gap-2 px-0" data-wake-proposal={p.id}>
                      <ItemContent className="min-w-0 flex-1 basis-52">
                        <ItemTitle className="min-w-0 flex-wrap gap-1.5">
                          <span className="font-mono text-xs">{p.target}</span>
                          <span className="text-muted-foreground">→</span>
                          <Tag>{p.target === "low_window_minutes" ? `${p.proposedValue} min` : p.proposedValue}</Tag>
                        </ItemTitle>
                        <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{p.reason}</p>
                        <ItemFooter className="min-w-0 flex-wrap justify-start gap-1.5 text-xs text-muted-foreground">
                          <span>by {p.by}</span>
                          <span>{when(p.createdAt)}</span>
                        </ItemFooter>
                      </ItemContent>
                      <ItemActions className="shrink-0 flex-wrap gap-2">
                        <Btn
                          size="sm"
                          tone="primary"
                          data-wake-proposal-apply={p.id}
                          className="[@media(pointer:coarse)]:min-h-11"
                          disabled={busy}
                          onClick={() => void decideProposal(p.id, "apply")}
                        >
                          Apply
                        </Btn>
                        <Btn
                          size="sm"
                          data-wake-proposal-dismiss={p.id}
                          className="[@media(pointer:coarse)]:min-h-11"
                          disabled={busy}
                          onClick={() => void decideProposal(p.id, "dismiss")}
                        >
                          Dismiss
                        </Btn>
                      </ItemActions>
                    </Item>
                  </Fragment>
                ))}
              </ItemGroup>
            </Section>
          ) : null}

          <Section title="Low-urgency batch window" data-wake-window-section="">
            <form
              noValidate
              onSubmit={(e) => void saveWindow(e)}
              className="flex flex-wrap items-end gap-2"
              data-wake-window-form=""
            >
              <div className="grid w-full min-w-0 gap-1 sm:w-44">
                <Label htmlFor={windowId} className="text-xs font-normal text-muted-foreground">
                  Max wait (minutes)
                </Label>
                <Input
                  id={windowId}
                  name="lowWindowMinutes"
                  type="number"
                  inputMode="numeric"
                  min={MIN_LOW_WINDOW_MINUTES}
                  max={MAX_LOW_WINDOW_MINUTES}
                  data-wake-window-input=""
                  className="min-w-0 [@media(pointer:coarse)]:min-h-11"
                  value={windowInput}
                  onChange={(e) => setWindowInput(e.target.value)}
                  disabled={busy}
                />
              </div>
              <Btn
                type="submit"
                tone="primary"
                data-wake-window-save=""
                className="shrink-0 [@media(pointer:coarse)]:min-h-11"
                disabled={busy}
              >
                Save
              </Btn>
            </form>
            {windowError ? <p className="m-0 mt-1.5 text-xs text-(--orch-danger)">{windowError}</p> : null}
            <p className="m-0 mt-2 text-xs text-muted-foreground">
              Low-urgency mail rides the next high wake or delivers once this window ends.
            </p>
          </Section>

          <Section title="Message kinds" count={data.configurable.length} data-wake-kinds-section="">
            <ItemGroup>
              {data.configurable.map((k, idx) => {
                const tier = (data.rules.tiers[k.id] ?? k.defaultTier) as UrgencyTier;
                return (
                  <Fragment key={k.id}>
                    {idx > 0 ? <ItemSeparator /> : null}
                    <Item size="sm" className="min-w-0 flex-wrap items-center gap-2 px-0" data-wake-kind-row={k.id}>
                      <ItemContent className="min-w-0 flex-1 basis-52">
                        <ItemTitle className="min-w-0 flex-wrap gap-1.5">
                          <span className="font-medium [overflow-wrap:anywhere]">{k.label}</span>
                          {tier !== k.defaultTier ? <Tag>default: {k.defaultTier}</Tag> : null}
                        </ItemTitle>
                        <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{k.description}</p>
                      </ItemContent>
                      <ItemActions className="shrink-0">
                        <Select
                          value={tier}
                          onValueChange={(v) => setTier(k.id as z.input<typeof wakeRuleTierBody>["kind"], v as UrgencyTier)}
                          disabled={busy}
                        >
                          <SelectTrigger
                            aria-label={`${k.label} urgency`}
                            data-wake-kind-select={k.id}
                            className="w-28 [@media(pointer:coarse)]:min-h-11"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="high">High</SelectItem>
                            <SelectItem value="low">Low</SelectItem>
                          </SelectContent>
                        </Select>
                      </ItemActions>
                    </Item>
                  </Fragment>
                );
              })}
            </ItemGroup>
          </Section>

          <Section title="Always high" count={data.alwaysHigh.length} data-wake-fixed-section="">
            <ItemGroup>
              {data.alwaysHigh.map((k, idx) => (
                <Fragment key={k.id}>
                  {idx > 0 ? <ItemSeparator /> : null}
                  <Item size="sm" className="min-w-0 flex-wrap items-center gap-2 px-0" data-wake-fixed-row={k.id}>
                    <ItemContent className="min-w-0 flex-1 basis-52">
                      <ItemTitle className="min-w-0 flex-wrap gap-1.5">
                        <span className="font-medium [overflow-wrap:anywhere]">{k.label}</span>
                      </ItemTitle>
                      <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{k.description}</p>
                    </ItemContent>
                    <ItemActions className="shrink-0">
                      <Tag>
                        <Lock className="mr-1 inline size-3" aria-hidden />
                        High · fixed
                      </Tag>
                    </ItemActions>
                  </Item>
                </Fragment>
              ))}
            </ItemGroup>
          </Section>

          <Section title="History" count={data.history.length} data-wake-history-section="">
            {data.history.length === 0 ? (
              <Muted>No changes yet.</Muted>
            ) : (
              <Collapsible open={historyOpen} onOpenChange={setHistoryOpen}>
                <CollapsibleTrigger asChild>
                  <Btn
                    size="sm"
                    data-wake-history-toggle=""
                    className="[@media(pointer:coarse)]:min-h-11"
                    icon={<ChevronDown className={historyOpen ? "size-3.5 rotate-180 transition-transform" : "size-3.5 transition-transform"} />}
                  >
                    {historyOpen ? "Hide history" : `Show ${data.history.length} changes`}
                  </Btn>
                </CollapsibleTrigger>
                <CollapsibleContent className="mt-3">
                  <ItemGroup>
                    {data.history.map((h, idx) => (
                      <Fragment key={h.seq}>
                        {idx > 0 ? <ItemSeparator /> : null}
                        <Item size="sm" className="min-w-0 px-0" data-wake-history-row={String(h.seq)}>
                          <ItemContent className="min-w-0">
                            <ItemTitle className="min-w-0 flex-wrap gap-1.5 text-xs">
                              <Tag>{h.action}</Tag>
                              <span className="font-mono [overflow-wrap:anywhere]">{h.target}</span>
                              <span className="text-muted-foreground [overflow-wrap:anywhere]">
                                {JSON.stringify(h.prev)} → {JSON.stringify(h.next)}
                              </span>
                            </ItemTitle>
                            {h.note ? <p className="m-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">{h.note}</p> : null}
                            <ItemFooter className="min-w-0 flex-wrap justify-start gap-1.5 text-xs text-muted-foreground">
                              <span>by {h.by}</span>
                              <span>{when(h.at)}</span>
                            </ItemFooter>
                          </ItemContent>
                        </Item>
                      </Fragment>
                    ))}
                  </ItemGroup>
                </CollapsibleContent>
              </Collapsible>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
