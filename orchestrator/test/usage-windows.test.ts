import { test } from "node:test";
import assert from "node:assert/strict";
import { balances, savedPool } from "../app/usage-windows.ts";
const now = 5000000;
const w = { windowMinutes: 10080, utilization: 0.64, resetAt: now + 600000 };
const plan = {
  provider: "claude",
  enabled: true,
  status: "ready",
  subscriptionType: "claude_team",
  email: "hidden",
  observedAt: now - 4000,
  limitWindows: [w],
};
const read = (extra: object) => balances(savedPool.parse({ accounts: [{ ...plan, ...extra }] }), now).accounts[0];
test("saved readings expose only the remaining balance and anonymous plan data", () => {
  assert.deepEqual(read({}), {
    provider: "Claude",
    plan: "Team",
    state: "Ready",
    windows: [{ observed: now - 4000, minutes: 10080, remaining: 36, reset: now + 600000, stale: false }],
  });
  assert.equal(read({ kind: "api-key" }), undefined);
  assert.equal(read({ limitWindows: [{ ...w, utilization: 1 }] }).windows[0].remaining, 0);
});
test("missing readings stay unknown and disabled or old observations are historical", () => {
  for (const patch of [{ utilization: null }, { utilization: 1.1 }, { resetAt: now }])
    assert.equal(read({ limitWindows: [{ ...w, ...patch }] }).windows.length, 0);
  for (const patch of [{ observedAt: now - 2000000 }, { enabled: false }, { error: "invalid_grant" }]) assert.ok(read(patch).windows[0].stale);
});
