import { z } from "zod";

// Only the fields needed to calculate a saved window. The SDK strips unknown
// fields, including identities, credentials, and routing configuration.
const reading = z.number().nullish();
export const savedPool = z.object({
  accounts: z.array(
    z.object({
      provider: z.string(),
      status: z.string(),
      enabled: z.boolean(),
      subscriptionType: z.string().nullish(),
      error: z.string().nullish(),
      observedAt: reading,
      kind: z.string().optional(),
      limitWindows: z.array(z.object({ windowMinutes: reading, observedAt: reading, resetAt: reading, utilization: reading })).nullish(),
    }),
  ),
});
const plans = new Map([
  ["max", "Max"],
  ["claude_team", "Team"],
  ["team", "Team"],
  ["pro", "Pro"],
  ["plus", "Plus"],
]);

export function balances(data: z.infer<typeof savedPool>, now: number) {
  return {
    at: now,
    accounts: data.accounts
      .filter((a) => (a.provider === "claude" || a.provider === "codex") && a.kind !== "api-key")
      .map((a) => {
        const state = !a.enabled
          ? "Disabled"
          : /invalid_grant|token expired/i.test(a.error ?? "")
            ? "Sign-in expired"
            : a.status === "ready"
              ? "Ready"
              : "Unavailable";
        const windows = (a.limitWindows ?? []).flatMap((w) => {
          const observed = w.observedAt ?? a.observedAt;
          if (
            !observed ||
            observed > now + 60000 ||
            !w.windowMinutes ||
            w.windowMinutes < 0 ||
            !w.resetAt ||
            w.resetAt <= now ||
            w.utilization == null ||
            w.utilization < 0 ||
            w.utilization > 1
          )
            return [];
          return [
            {
              observed,
              reset: w.resetAt,
              minutes: w.windowMinutes,
              remaining: Math.floor((1 - w.utilization) * 100 + 1e-8),
              stale: state !== "Ready" || now - observed > 1800000,
            },
          ];
        });
        return {
          provider: a.provider === "claude" ? "Claude" : "Codex",
          plan: plans.get(a.subscriptionType ?? "") ?? "Subscription",
          state,
          windows,
        };
      }),
  };
}
