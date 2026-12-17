// The inbox's reviewer (2026-12-17): ONE short thread that reads the evidence it is given and answers one structured
// verdict. It never searches, never runs code and never posts: the only text it sees is bounded, marked untrusted, and
// the only thing carried out of it is a verdict that validates.
//
// The restriction is enforced only where the provider offers a real one: spawnSelection(..., { noTools: true }) requires
// the model's OWN explicit no-tools policy (a session option such as tools=none). A read-only tool policy or a read-only
// permission mode is deliberately not accepted: both still allow reading the machine and running read-only commands,
// so they cannot establish "no shell, no GitHub credential". When the model offers neither, nothing is spawned and the
// capability gap is reported. Prompt wording is never the enforcement.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { parseVerdict, REVIEWER_MS, reviewerPrompt, type ReviewerInput, type Verdict } from "../core/pr-inbox.ts";
import { spawnSelection } from "../core/provider.ts";

export const REVIEWER_TITLE = "Review inbox";
/** bb can start no tool-less thread itself: only a provider/model that declares an explicit no-tools policy qualifies. */
export const RESTRICTION_GAP = "the configured reviewer offers no enforceable no-tools policy (a read-only policy is not one), so no reviewer is started";

type Sdk = {
  threads: Pick<BbPluginApi["sdk"]["threads"], "spawn" | "wait" | "output" | "stop" | "archive">;
  providers: BbPluginApi["sdk"]["providers"];
};

export interface ReviewerChoice {
  hostId: string;
  projectId: string;
  provider: string;
  model: string;
  reasoning: string;
}

export interface ReviewerResult {
  verdict: Verdict | null;
  /** What happened, in words, for the attempt's record. */
  note: string;
  /** Set when the provider can't meet the restriction: the caller records it instead of starting anything. */
  gap: string | null;
}

/** The error message of a refused no-tools resolution marks a capability gap rather than a failure to retry. */
const isRestrictionGap = (e: unknown) => /no-tools policy/i.test(e instanceof Error ? e.message : String(e));

/**
 * One reviewer thread: check the provider, model and its no-tools policy on the machine, spawn, wait for the verdict,
 * read it, then stop and archive whatever happened. A failed check starts nothing.
 */
export async function reviewWithProvider(sdk: Sdk, input: ReviewerInput, choice: ReviewerChoice, signal: AbortSignal): Promise<ReviewerResult> {
  signal.throwIfAborted();
  const budget = AbortSignal.any([signal, AbortSignal.timeout(REVIEWER_MS)]);
  const bounded = <T>(p: Promise<T>) =>
    Promise.race([
      p,
      new Promise<never>((_, reject) => {
        if (budget.aborted) reject(budget.reason);
        budget.addEventListener("abort", () => reject(budget.reason), { once: true });
      }),
    ]);
  let selection: Awaited<ReturnType<typeof spawnSelection>>;
  try {
    selection = await bounded(
      spawnSelection(
        sdk.providers,
        { hostId: choice.hostId, projectId: choice.projectId },
        { provider: choice.provider, model: choice.model, reasoning: choice.reasoning },
        { noTools: true },
      ),
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { verdict: null, note: isRestrictionGap(e) ? `${RESTRICTION_GAP} (${msg})` : `no reviewer started: ${msg}`, gap: isRestrictionGap(e) ? `${RESTRICTION_GAP} (${msg})` : null };
  }
  const { threads } = sdk;
  const close = async (threadId: string) => {
    await threads.stop({ threadId }).catch(() => {});
    await threads.archive({ threadId }).catch(() => {});
  };
  const spawning = threads.spawn({
    title: `${REVIEWER_TITLE} · #${input.number}`,
    projectId: choice.projectId,
    environment: { type: "host", hostId: choice.hostId, workspace: { type: "personal" } },
    ...selection,
    parentNotifications: "off",
    prompt: reviewerPrompt(input),
    pluginMetadata: { reviewInboxPr: input.number, reviewInboxHead: input.head },
  });
  const thread = await bounded(spawning).catch((e: unknown) => {
    void spawning.then((t) => close(t.id)).catch(() => {}); // a spawn that lands after the budget is still archived
    throw e;
  });
  try {
    await bounded(threads.wait({ threadId: thread.id, status: "idle", timeoutMs: REVIEWER_MS, signal: budget }));
    const { output } = await bounded(threads.output({ threadId: thread.id, signal: budget }));
    const parsed = parseVerdict(output ?? "");
    if ("problem" in parsed) return { verdict: null, note: `${parsed.problem}; nothing taken from it`, gap: null };
    if (parsed.verdict.head !== input.head) return { verdict: null, note: "the verdict is about another commit; nothing taken from it", gap: null };
    return { verdict: parsed.verdict, note: `${parsed.verdict.decision}: ${parsed.verdict.reason}`.slice(0, 300), gap: null };
  } finally {
    await close(thread.id);
  }
}
