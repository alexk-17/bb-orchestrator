import assert from "node:assert/strict";
import { test } from "node:test";
import { MIN_WINDOW_TOKENS, sessionEnv, sessionRole, windowTokens, WINDOW_ENV } from "../core/session-limits.ts";

test("a role's limit is its own setting: the other roles stay on Claude Code's window", () => {
  const cfg = { cosContextWindow: 300_000, leadContextWindow: 400_000, threadContextWindow: 200_000 };
  assert.deepEqual(sessionEnv("cos", cfg).map((e) => [e.name, e.value]), [[WINDOW_ENV, "300000"]]);
  assert.deepEqual(sessionEnv("lead", cfg).map((e) => [e.name, e.value]), [[WINDOW_ENV, "400000"]]);
  assert.deepEqual(sessionEnv("thread", cfg).map((e) => [e.name, e.value]), [[WINDOW_ENV, "200000"]]);
  assert.deepEqual(sessionEnv("steward", cfg), [], "the Steward's limit is off");
});

test("0, a missing value and a thread with no known role add nothing", () => {
  assert.deepEqual(sessionEnv("cos", { cosContextWindow: 0 }), []);
  assert.deepEqual(sessionEnv("cos", {}), []);
  assert.deepEqual(sessionEnv(null, { cosContextWindow: 300_000, threadContextWindow: 300_000 }), []);
});

test("the limit is a whole number of tokens, at least the floor; nonsense is off", () => {
  assert.equal(windowTokens(250_000.9), 250_000);
  assert.equal(windowTokens(10), MIN_WINDOW_TOKENS);
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "300000", null, undefined]) assert.equal(windowTokens(bad), 0, String(bad));
});

test("only the plugin's four roles count", () => {
  for (const r of ["cos", "steward", "lead", "thread"]) assert.equal(sessionRole(r), r);
  for (const r of ["owner", "", undefined, null, 3]) assert.equal(sessionRole(r), null);
});

test("the reason names the role and the limit, for the provider's environment log", () => {
  assert.match(sessionEnv("lead", { leadContextWindow: 400_000 })[0]!.reason, /lead context window limit is 400000 tokens/);
});
