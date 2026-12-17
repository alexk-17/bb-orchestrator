import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSelection } from "../core/provider.ts";

function catalog(over: Record<string, unknown> = {}) {
  const calls: unknown[] = [];
  const providers = { models: async (p: unknown) => {
    calls.push(p);
    return { modelLoadError: null, providers: [{ id: "codex", available: true }], models: [{ id: "gpt-6-astra", model: "gpt-6-astra", isDefault: true, reasoningDiscovery: "known", supportedReasoningEfforts: [{ reasoningEffort: "high" }] }], ...over };
  } };
  return { calls, providers: providers as unknown as Parameters<typeof spawnSelection>[0] };
}

test("selection validates on the target host and preserves explicit provider/model/reasoning", async () => {
  const c = catalog();
  assert.deepEqual(await spawnSelection(c.providers, { hostId: "h1", projectId: "p1" }, { provider: "codex", model: "gpt-6-astra", reasoning: "high" }), { providerId: "codex", model: "gpt-6-astra", reasoningLevel: "high" });
  assert.deepEqual(c.calls, [{ hostId: "h1", projectId: "p1", providerId: "codex", preferCached: false }]);
});

test("missing models, unavailable providers, catalog errors and unsupported reasoning fail closed", async () => {
  for (const [over, choice, why] of [
    [{}, { provider: "codex", model: "missing" }, /model missing is unavailable/],
    [{ providers: [{ id: "codex", available: false }] }, { provider: "codex" }, /provider codex is unavailable/],
    [{ modelLoadError: { code: "auth_required" } }, { provider: "codex" }, /auth_required/],
    [{}, { provider: "codex", reasoning: "unsupported" }, /reasoning unsupported/],
    [{ models: [] }, { provider: "codex" }, /select one explicitly/],
    [{}, { provider: " " }, /must not be empty/],
  ] as const) {
    const c = catalog(over);
    await assert.rejects(spawnSelection(c.providers, { environmentId: "env" }, choice), why);
  }
});

test("a model routed to another provider is not a silent provider fallback", async () => {
  const c = catalog({ models: [{ id: "gpt-6-astra", model: "gpt-6-astra", routeProviderId: "other" }] });
  await assert.rejects(spawnSelection(c.providers, { projectId: "p" }, { provider: "codex", model: "gpt-6-astra" }), /unavailable/);
});

// pi's routed models carry their route as the id prefix; refusing them blocked every pi start.
test("a pi model on one of pi's own routes is accepted, explicitly and as the default", async () => {
  const glm = { id: "baseten/zai-org/GLM-5.4", model: "baseten/zai-org/GLM-5.4", routeProviderId: "baseten", isDefault: false, reasoningDiscovery: "known", supportedReasoningEfforts: [{ reasoningEffort: "high" }] };
  const def = { ...glm, id: "baseten/deepseek-ai/DeepSeek-V4.1-Flash", model: "baseten/deepseek-ai/DeepSeek-V4.1-Flash", isDefault: true };
  const c = catalog({ providers: [{ id: "pi", available: true }], models: [def, glm] });
  assert.deepEqual(await spawnSelection(c.providers, { projectId: "p" }, { provider: "pi", model: "baseten/zai-org/GLM-5.4" }), { providerId: "pi", model: "baseten/zai-org/GLM-5.4" });
  assert.deepEqual(await spawnSelection(c.providers, { projectId: "p" }, { provider: "pi", model: "baseten/zai-org/GLM-5.4", reasoning: "high" }), { providerId: "pi", model: "baseten/zai-org/GLM-5.4", reasoningLevel: "high" });
  assert.equal((await spawnSelection(c.providers, { projectId: "p" }, { provider: "pi" })).model, "baseten/deepseek-ai/DeepSeek-V4.1-Flash");
});

test("a routed model whose id doesn't carry its route is still refused", async () => {
  const c = catalog({ providers: [{ id: "pi", available: true }], models: [{ id: "zai-org/GLM-5.4", model: "zai-org/GLM-5.4", routeProviderId: "baseten", isDefault: true, reasoningDiscovery: "known", supportedReasoningEfforts: [] }] });
  await assert.rejects(spawnSelection(c.providers, { projectId: "p" }, { provider: "pi", model: "zai-org/GLM-5.4" }), /unavailable for pi/);
  await assert.rejects(spawnSelection(c.providers, { projectId: "p" }, { provider: "pi" }), /select one explicitly/);
});

// A catalog that can't be read must not stop the owner's ordinary starts (the Projects tab's Start buttons, a lead's
// plan threads without a choice): those spawn as they did before the check, with a warning. Only a choice someone made
// is held to what the catalog confirms.
test("a start with the defaults fails open with a warning when the catalog throws, errors or lacks the default", async () => {
  const down = { models: async () => { throw new Error("host offline"); } } as unknown as Parameters<typeof spawnSelection>[0];
  const startButton = { provider: "claude-code", model: "claude-opus-5-5", reasoning: "high" }; // the lead Start button's settings
  for (const providers of [down, catalog({ modelLoadError: { code: "auth_required" } }).providers, catalog().providers]) {
    const warned: string[] = [];
    assert.deepEqual(
      await spawnSelection(providers, { hostId: "h", projectId: "p" }, startButton, { defaults: startButton, warn: (m) => warned.push(m) }),
      { providerId: "claude-code", model: "claude-opus-5-5", reasoningLevel: "high" },
    );
    assert.equal(warned.length, 1, "the fail-open is never silent");
    const plain: string[] = [];
    assert.deepEqual(await spawnSelection(providers, { projectId: "p" }, {}, { defaults: {}, warn: (m) => plain.push(m) }), { providerId: "claude-code" }, "no choice: bb picks its default model");
    assert.equal(plain.length, 1);
  }
});

test("an explicit choice is still refused when the catalog can't confirm it, defaults or not", async () => {
  const down = { models: async () => { throw new Error("host offline"); } } as unknown as Parameters<typeof spawnSelection>[0];
  const defaults = { provider: "claude-code", model: "claude-opus-5-5", reasoning: "high" };
  await assert.rejects(spawnSelection(down, { projectId: "p" }, { ...defaults, model: "claude-typo" }, { defaults }), /host offline/, "a changed setting is a choice");
  await assert.rejects(spawnSelection(catalog().providers, { projectId: "p" }, { provider: "codex", model: "missing" }, { defaults: {} }), /model missing is unavailable/);
  await assert.rejects(spawnSelection(down, { environmentId: "e" }, { provider: "codex" }), /host offline/, "a handoff names its provider: no fail-open");
  await assert.rejects(spawnSelection(catalog().providers, { projectId: "p" }, { provider: " " }, { defaults: {} }), /must not be empty/);
});

// The review inbox's reviewer must lack shell and GitHub access entirely. bb can start no tool-less thread, so the only
// enforceable route is a model that declares its own no-tools policy. A read-only tool policy or a read-only permission
// mode is NOT that: both still read the machine and run read-only commands.
const sessionModel = (sessionOptions: unknown[]) => ({
  models: [{ id: "gpt-6-astra", model: "gpt-6-astra", isDefault: true, reasoningDiscovery: "known", supportedReasoningEfforts: [{ reasoningEffort: "high" }], sessionOptions }],
});

test("noTools accepts only the model's explicit no-tools policy", async () => {
  const selected = catalog(sessionModel([{ id: "tools", label: "Tools", type: "select", value: "auto", values: [{ id: "auto", label: "Auto" }, { id: "none", label: "No tools" }] }]));
  assert.deepEqual(await spawnSelection(selected.providers, { hostId: "h1" }, { provider: "codex", model: "gpt-6-astra" }, { noTools: true }), {
    providerId: "codex",
    model: "gpt-6-astra",
    sessionOptions: { tools: "none" },
  });
  const flag = catalog(sessionModel([{ id: "noTools", label: "Run without tools", type: "boolean", value: false }]));
  const flagged = await spawnSelection(flag.providers, { hostId: "h1" }, { provider: "codex", model: "gpt-6-astra" }, { noTools: true });
  assert.deepEqual("sessionOptions" in flagged ? flagged.sessionOptions : null, { noTools: true });
});

test("noTools refuses a read-only policy, a read-only permission mode, and a model that offers neither", async () => {
  const readOnlyTools = catalog(sessionModel([{ id: "tools", label: "Tools", type: "select", value: "auto", values: [{ id: "auto", label: "Auto" }, { id: "read-only", label: "Read-only" }] }]));
  await assert.rejects(spawnSelection(readOnlyTools.providers, { hostId: "h1" }, { provider: "codex", model: "gpt-6-astra" }, { noTools: true }), /offers no enforceable no-tools policy; a read-only policy is not one/);

  const readOnlyMode = catalog({
    providers: [{ id: "codex", available: true, capabilities: { permissionModes: ["accept-edits", "auto", "full", "read-only"] } }],
  });
  await assert.rejects(spawnSelection(readOnlyMode.providers, { hostId: "h1" }, { provider: "codex", model: "gpt-6-astra" }, { noTools: true }), /no-tools policy/);

  const neither = catalog();
  await assert.rejects(spawnSelection(neither.providers, { hostId: "h1" }, { provider: "codex", model: "gpt-6-astra" }, { noTools: true }), /no-tools policy/);
});
