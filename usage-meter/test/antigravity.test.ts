import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setImmediate as yieldToLoop, setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseAntigravityUsage, readAntigravity, type AntigravityState } from "../lib/antigravity.ts";
import { barOf, toneOf } from "../lib/limits.ts";
import plugin, { type UsageState } from "../server.ts";

const FIXTURE_PATH = fileURLToPath(new URL("./fixtures/agy-usage.json", import.meta.url));
const CHILD_PATH = fileURLToPath(new URL("./fixtures/agy-read-child.ts", import.meta.url));
const PLUGIN_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FIXTURE_RAW = fs.readFileSync(FIXTURE_PATH, "utf8");

function makeScratch(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeFakeAgy(dir: string, scriptBody: string): string {
  const bin = path.join(dir, "agy");
  fs.writeFileSync(bin, `#!/bin/sh\n${scriptBody}\n`, { mode: 0o755 });
  return bin;
}

test("parses today's real agy usage --json fixture with reset times and toneOf conversion", () => {
  const groups = parseAntigravityUsage(FIXTURE_RAW);
  assert.ok(groups, "real fixture should parse");
  assert.equal(groups.length, 2);

  assert.equal(groups[0]?.name, "Gemini Models");
  assert.equal(groups[0]?.windows.length, 2);
  assert.equal(groups[0]?.windows[0]?.label, "Five-hour limit");
  assert.equal(Math.round(groups[0]?.windows[0]?.usedPercent ?? -1), 5);
  assert.equal(groups[0]?.windows[0]?.resetsAt, "2026-12-09T21:46:34Z");
  assert.equal(groups[0]?.windows[1]?.label, "Weekly limit");
  assert.equal(Math.round(groups[0]?.windows[1]?.usedPercent ?? -1), 2);
  assert.equal(groups[0]?.windows[1]?.resetsAt, "2026-12-16T16:46:34Z");

  assert.equal(groups[1]?.name, "Claude and GPT models");
  assert.deepEqual(groups[1]?.windows, [
    { label: "Five-hour limit", usedPercent: 0, resetsAt: null },
    { label: "Weekly limit", usedPercent: 0, resetsAt: null },
  ]);

  const now = new Date("2026-12-09T18:00:00Z");
  const sessionBar = barOf(groups[0]!.windows[0]!, now);
  assert.equal(sessionBar.label, "Session");
  assert.equal(sessionBar.percent, 5);
  assert.equal(sessionBar.tone, "normal");
  assert.ok(sessionBar.reset.startsWith("resets "));

  const warnPayload = JSON.stringify({
    status: "SUCCESS",
    command: {
      name: "usage",
      data: {
        groups: [{
          name: "Gemini Models",
          buckets: [
            { window: "5h", remaining_fraction: 0.35, reset_time: "2026-12-09T21:46:34Z" },
            { window: "weekly", remaining_fraction: 0.1, reset_time: "2026-12-16T16:46:34Z" },
          ],
        }],
      },
    },
  });
  const warnGroups = parseAntigravityUsage(warnPayload);
  assert.ok(warnGroups);
  assert.equal(toneOf(warnGroups[0]!.windows[0]!.usedPercent), "warn");
  assert.equal(toneOf(warnGroups[0]!.windows[1]!.usedPercent), "danger");
});

test("parses tab-separated response lines when command.data.groups is absent", () => {
  const fixture = JSON.parse(FIXTURE_RAW) as Record<string, unknown>;
  const tsvOnly = JSON.stringify({
    status: "SUCCESS",
    response: fixture.response,
    command: { name: "usage", data: { description: "Quota info" } },
  });
  const groups = parseAntigravityUsage(tsvOnly);
  assert.ok(groups);
  assert.deepEqual(groups, [
    {
      name: "Gemini Models",
      windows: [
        { label: "Five-hour limit", usedPercent: 5, resetsAt: "2026-12-09T21:46:34Z" },
        { label: "Weekly limit", usedPercent: 2, resetsAt: "2026-12-16T16:46:34Z" },
      ],
    },
    {
      name: "Claude and GPT models",
      windows: [
        { label: "Five-hour limit", usedPercent: 0, resetsAt: null },
        { label: "Weekly limit", usedPercent: 0, resetsAt: null },
      ],
    },
  ]);
});

test("falls back to tab-separated response when command.data.groups fails to parse", () => {
  const fixture = JSON.parse(FIXTURE_RAW) as Record<string, unknown>;
  const changedGroups = JSON.stringify({
    status: "SUCCESS",
    response: fixture.response,
    command: {
      name: "usage",
      data: {
        groups: [{ name: "Gemini Models", buckets: [{ window: "monthly", remaining_fraction: 0.5 }] }],
      },
    },
  });
  const groups = parseAntigravityUsage(changedGroups);
  assert.ok(groups);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.name, "Gemini Models");
  assert.equal(groups[0]?.windows[0]?.usedPercent, 5);
  assert.equal(groups[0]?.windows[1]?.usedPercent, 2);
});

test("changed, signed-out or garbled agy output returns null (unavailable), never a wrong number", async () => {
  const badPayloads = [
    "",
    "not json",
    "{}",
    JSON.stringify({ status: "ERROR", response: "Not signed in" }),
    JSON.stringify({ status: "UNAUTHENTICATED", response: "" }),
    JSON.stringify({ status: "SUCCESS", command: { name: "other", data: {} } }),
    JSON.stringify({ status: "SUCCESS", command: { name: "usage", data: { groups: [] } } }),
    JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: { groups: [{ name: "Gemini Models", buckets: [{ window: "5h", used_fraction: 0.2 }] }] },
      },
    }),
    JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: { groups: [{ name: "Gemini Models", buckets: [{ window: "monthly", remaining_fraction: 0.5 }] }] },
      },
    }),
    JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: { groups: [{ name: "Gemini Models", buckets: [{ window: "5h", remaining_fraction: 1.5 }] }] },
      },
    }),
    JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: { groups: [{ name: "Gemini Models", buckets: [{ window: "5h", remaining_fraction: 0.5, reset_time: "tomorrow" }] }] },
      },
    }),
    JSON.stringify({
      status: "SUCCESS",
      response: "Gemini Models\tWeekly Limit Used\t20%\t2026-12-16T16:46:34Z\n",
      command: { name: "usage", data: {} },
    }),
    JSON.stringify({
      status: "SUCCESS",
      response: "garbled line without tabs\n",
      command: { name: "usage", data: {} },
    }),
    JSON.stringify({
      status: "SUCCESS",
      response: "Gemini Models\tWeekly Limit Remaining\t150%\t\n",
      command: { name: "usage", data: {} },
    }),
  ];
  for (const payload of badPayloads) {
    assert.equal(parseAntigravityUsage(payload), null, `should reject: ${payload}`);
  }

  const root = makeScratch("usage-meter-agy-bad-");
  try {
    const fake = makeFakeAgy(root, 'printf "%s" "unexpected output"');
    const result = await readAntigravity({ agyPath: fake, signal: new AbortController().signal });
    assert.deepEqual(result, { status: "unavailable", snapshot: null });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function waitForFile(filePath: string, timeoutMs = 3000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, "utf8").trim();
      if (content) return content;
    }
    await sleep(25);
  }
  throw new Error(`Timed out waiting for ${filePath}`);
}

test("missing agy binary, non-string path, non-zero exit and forked-helper timeout return unavailable", { timeout: 5000 }, async () => {
  const root = makeScratch("usage-meter-agy-missing-");
  const emptyDir = makeScratch("usage-meter-agy-empty-");
  try {
    const missing = await readAntigravity({
      agyPath: path.join(root, "does-not-exist-agy"),
      signal: new AbortController().signal,
    });
    assert.deepEqual(missing, { status: "unavailable", snapshot: null });

    const noPath = await readAntigravity({
      agyPath: "",
      signal: new AbortController().signal,
      env: { ...process.env, PATH: emptyDir },
    });
    assert.deepEqual(noPath, { status: "unavailable", snapshot: null });

    const nonStringPath = await readAntigravity({
      agyPath: null as unknown as string,
      signal: new AbortController().signal,
      env: { ...process.env, PATH: emptyDir },
    });
    assert.deepEqual(nonStringPath, { status: "unavailable", snapshot: null });

    const failing = makeFakeAgy(root, "exit 1");
    const signedOut = await readAntigravity({ agyPath: failing, signal: new AbortController().signal });
    assert.deepEqual(signedOut, { status: "unavailable", snapshot: null });

    const pidFile = path.join(root, "helper.pid");
    const forkedHelper = makeFakeAgy(
      root,
      `trap '' TERM\n"${process.execPath}" -e "process.on('SIGTERM', () => {}); require('node:fs').writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)" "${pidFile}" &\nwait`,
    );
    const started = Date.now();
    const timedOut = await readAntigravity({
      agyPath: forkedHelper,
      signal: new AbortController().signal,
      timeoutMs: 300,
    });
    assert.deepEqual(timedOut, { status: "unavailable", snapshot: null });
    assert.ok(Date.now() - started < 2000, "process-group SIGKILL timeout should finish promptly");
    const helperPid = Number(fs.readFileSync(pidFile, "utf8").trim());
    assert.ok(Number.isInteger(helperPid) && helperPid > 0);
    await sleep(50);
    assert.equal(isAlive(helperPid), false, "forked helper holding stdout must be killed with process group");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("failed read keeps last good rows with readAt, and state() retries after 60s unavailable", { timeout: 5000 }, async (t) => {
  const root = makeScratch("usage-meter-agy-stale-");
  try {
    const modeFile = path.join(root, "mode");
    fs.writeFileSync(modeFile, "ok");
    const fake = makeFakeAgy(
      root,
      `if [ "$(cat "${modeFile}")" = "ok" ]; then cat "${FIXTURE_PATH}"; else exit 1; fi`,
    );

    let state!: () => Promise<UsageState>;
    let refreshAntigravity!: () => Promise<AntigravityState>;
    let startPoll!: (signal: AbortSignal) => Promise<void>;
    let dispose!: () => void;
    let currentSettings = { antigravityEnabled: true, agyPath: fake };
    const listeners: Array<(next: typeof currentSettings, prev: typeof currentSettings) => void> = [];

    await plugin({
      onDispose: (fn: () => void) => { dispose = fn; },
      settings: {
        define: () => ({
          get: async () => ({ ...currentSettings }),
          onChange: (fn: (next: typeof currentSettings, prev: typeof currentSettings) => void) => {
            listeners.push(fn);
          },
        }),
      },
      sdk: {
        system: { usageLimits: async () => ({ "claude-code": { status: "unauthenticated" } }) },
        plugins: {
          callRpc: async () => { throw new Error("off"); },
          list: async () => ({ plugins: [] }),
        },
      },
      rpc: {
        register: (_contract: unknown, handlers: {
          state: typeof state;
          refreshAntigravity: typeof refreshAntigravity;
        }) => {
          state = handlers.state;
          refreshAntigravity = handlers.refreshAntigravity;
        },
      },
      background: {
        service: (name: string, service: { start: typeof startPoll }) => {
          if (name === "poll") startPoll = service.start;
        },
      },
      log: { info: () => {} },
    } as unknown as Parameters<typeof plugin>[0]);

    const stop = new AbortController();
    const running = startPoll(stop.signal);
    try {
      const first = await refreshAntigravity();
      assert.equal(first.status, "ok");
      const firstReadAt = first.readAt;

      fs.writeFileSync(modeFile, "fail");
      const failed = await refreshAntigravity();
      assert.equal(failed.status, "unavailable");
      assert.ok(failed.snapshot, "failed read must preserve last good snapshot");
      assert.equal(failed.snapshot.readAt, firstReadAt);
      assert.equal(failed.snapshot.groups.length, 2);

      // Simulate >60s passing while agy recovers, then trigger state() (popover open).
      fs.writeFileSync(modeFile, "ok");
      const realNow = Date.now;
      const baseNow = realNow();
      t.mock.method(Date, "now", () => baseNow + 61_000);
      await state();
      const deadline = realNow() + 3000;
      let recovered = (await state()).antigravity;
      while (recovered.status !== "ok" && realNow() < deadline) {
        await sleep(30);
        recovered = (await state()).antigravity;
      }
      assert.equal(recovered.status, "ok");
    } finally {
      stop.abort();
      await running;
      dispose();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("stop with antigravity enabled aborts the active read, kills the child group and resolves start()", { timeout: 5000 }, async () => {
  const root = makeScratch("usage-meter-agy-stop-");
  try {
    const pidFile = path.join(root, "pids.txt");
    const hanging = makeFakeAgy(
      root,
      `trap '' TERM\n"${process.execPath}" -e "process.on('SIGTERM', () => {}); require('node:fs').writeFileSync(process.argv[1], process.ppid + ' ' + process.pid); setInterval(() => {}, 1000)" "${pidFile}" &\nwait`,
    );

    let state!: () => Promise<UsageState>;
    let startPoll!: (signal: AbortSignal) => Promise<void>;
    let dispose!: () => void;

    await plugin({
      onDispose: (fn: () => void) => { dispose = fn; },
      settings: {
        define: () => ({
          get: async () => ({ antigravityEnabled: true, agyPath: hanging }),
          onChange: () => {},
        }),
      },
      sdk: {
        system: { usageLimits: async () => ({ "claude-code": { status: "unauthenticated" } }) },
        plugins: {
          callRpc: async () => { throw new Error("off"); },
          list: async () => ({ plugins: [] }),
        },
      },
      rpc: {
        register: (_contract: unknown, handlers: { state: typeof state }) => {
          state = handlers.state;
        },
      },
      background: {
        service: (name: string, service: { start: typeof startPoll }) => {
          if (name === "poll") startPoll = service.start;
        },
      },
      log: { info: () => {} },
    } as unknown as Parameters<typeof plugin>[0]);

    const stop = new AbortController();
    const running = startPoll(stop.signal);
    try {
      const pids = (await waitForFile(pidFile)).split(/\s+/).map(Number);
      assert.equal(pids.length, 2);
      assert.ok(pids.every((pid) => Number.isInteger(pid) && pid > 0));

      stop.abort();
      const timer = new AbortController();
      try {
        await Promise.race([
          running,
          sleep(1000, undefined, { signal: timer.signal }).then(() =>
            assert.fail("poll start() did not resolve within 1s after stop with agy enabled")),
        ]);
      } finally {
        timer.abort();
      }

      await sleep(50);
      for (const pid of pids) {
        assert.equal(isAlive(pid), false, `child pid ${pid} must be killed on stop`);
      }
      assert.equal((await state()).antigravity.status, "loading");
    } finally {
      stop.abort();
      dispose();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("a failing settings.get at plugin load falls back to antigravity off without breaking the plugin", { timeout: 5000 }, async () => {
  let state!: () => Promise<UsageState>;
  let startPoll!: (signal: AbortSignal) => Promise<void>;
  let dispose!: () => void;
  await plugin({
    onDispose: (fn: () => void) => { dispose = fn; },
    settings: {
      define: () => ({
        get: async () => { throw new Error("settings store unavailable"); },
        onChange: () => {},
      }),
    },
    sdk: {
      system: {
        usageLimits: async () => ({
          "claude-code": {
            status: "ok",
            planLabel: "Max",
            accountEmail: "you@example.com",
            windows: [{ label: "Current session", usedPercent: 12, resetsAt: null }],
          },
        }),
      },
      plugins: {
        callRpc: async () => { throw new Error("off"); },
        list: async () => ({ plugins: [] }),
      },
    },
    rpc: {
      register: (_contract: unknown, handlers: { state: typeof state }) => {
        state = handlers.state;
      },
    },
    background: {
      service: (name: string, service: { start: typeof startPoll }) => {
        if (name === "poll") startPoll = service.start;
      },
    },
    log: { info: () => {} },
  } as unknown as Parameters<typeof plugin>[0]);

  const stop = new AbortController();
  const running = startPoll(stop.signal);
  try {
    const snapshot = await state();
    assert.deepEqual(snapshot.antigravity, { status: "off" });
  } finally {
    stop.abort();
    await running;
    dispose();
  }
});

test("Antigravity source is off by default and turns on cleanly through settings", { timeout: 5000 }, async () => {
  const root = makeScratch("usage-meter-agy-default-");
  try {
    const marker = path.join(root, "called");
    const fake = makeFakeAgy(
      root,
      `touch "${marker}"\ncat "${FIXTURE_PATH}"`,
    );

    let state!: () => Promise<UsageState>;
    let refreshAntigravity!: () => Promise<AntigravityState>;
    let startPoll!: (signal: AbortSignal) => Promise<void>;
    let dispose!: () => void;
    let definedDescriptors: Record<string, { default?: unknown }> = {};
    let currentSettings: Record<string, unknown> = {};
    const listeners: Array<(next: Record<string, unknown>, prev: Record<string, unknown>) => void> = [];

    await plugin({
      onDispose: (fn: () => void) => { dispose = fn; },
      settings: {
        define: (descriptors: Record<string, { default?: unknown }>) => {
          definedDescriptors = descriptors;
          currentSettings = Object.fromEntries(
            Object.entries(descriptors).map(([k, v]) => [k, v.default]),
          );
          return {
            get: async () => ({ ...currentSettings }),
            onChange: (fn: (next: Record<string, unknown>, prev: Record<string, unknown>) => void) => {
              listeners.push(fn);
            },
          };
        },
      },
      sdk: {
        system: { usageLimits: async () => ({ "claude-code": { status: "unauthenticated" } }) },
        plugins: {
          callRpc: async () => { throw new Error("off"); },
          list: async () => ({ plugins: [] }),
        },
      },
      rpc: {
        register: (_contract: unknown, handlers: {
          state: typeof state;
          refreshAntigravity: typeof refreshAntigravity;
        }) => {
          state = handlers.state;
          refreshAntigravity = handlers.refreshAntigravity;
        },
      },
      background: {
        service: (name: string, service: { start: typeof startPoll }) => {
          if (name === "poll") startPoll = service.start;
        },
      },
      log: { info: () => {} },
    } as unknown as Parameters<typeof plugin>[0]);

    const stop = new AbortController();
    const running = startPoll(stop.signal);
    try {
      assert.equal(definedDescriptors.antigravityEnabled?.default, false);
      const initial = await state();
      assert.deepEqual(initial.antigravity, { status: "off" });
      assert.deepEqual(await refreshAntigravity(), { status: "off" });
      await yieldToLoop();
      assert.equal(fs.existsSync(marker), false, "agy must never run while off by default");

      const prev = { ...currentSettings };
      currentSettings = { ...currentSettings, antigravityEnabled: true, agyPath: fake };
      for (const listener of listeners) listener({ ...currentSettings }, prev);

      const refreshed = await refreshAntigravity();
      assert.equal(refreshed.status, "ok");
      assert.equal(refreshed.groups.length, 2);
      assert.equal(fs.existsSync(marker), true);
      assert.equal((await state()).antigravity.status, "ok");

      const prevOn = { ...currentSettings };
      currentSettings = { ...currentSettings, antigravityEnabled: false };
      for (const listener of listeners) listener({ ...currentSettings }, prevOn);
      assert.deepEqual((await state()).antigravity, { status: "off" });
    } finally {
      stop.abort();
      await running;
      dispose();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Antigravity reader never opens, stats or lists any path under ~/.gemini", () => {
  const strace = spawnSync("strace", ["-V"], { encoding: "utf8" });
  assert.equal(strace.status, 0, "strace is required for this test");

  const root = makeScratch("usage-meter-no-gemini-");
  try {
    const home = path.join(root, "home");
    const geminiDir = path.join(home, ".gemini");
    fs.mkdirSync(geminiDir, { recursive: true });
    fs.writeFileSync(path.join(geminiDir, "oauth_creds.json"), '{"access_token":"bait"}\n');
    const fake = makeFakeAgy(root, `cat "${FIXTURE_PATH}"`);
    const trace = path.join(root, "trace.txt");

    const run = spawnSync(
      "strace",
      [
        "-f",
        "-qq",
        "-e",
        "trace=openat,open,newfstatat,stat,lstat,getdents64",
        "-o",
        trace,
        process.execPath,
        "--disable-warning=ExperimentalWarning",
        CHILD_PATH,
      ],
      {
        encoding: "utf8",
        env: { ...process.env, HOME: home, PATH: "/usr/bin:/bin", AGY_BIN: fake },
      },
    );
    assert.equal(run.status, 0, run.stderr);
    const parsed = JSON.parse(run.stdout) as AntigravityState;
    assert.equal(parsed.status, "ok");

    const geminiTouches = fs
      .readFileSync(trace, "utf8")
      .split("\n")
      .filter((line) => line.includes(".gemini"));
    assert.deepEqual(geminiTouches, [], "Antigravity reader touched ~/.gemini");

    for (const rel of ["server.ts", "app.tsx", "lib/antigravity.ts", "components/UsagePopover.tsx", "components/UsagePage.tsx"]) {
      const src = fs.readFileSync(path.join(PLUGIN_ROOT, rel), "utf8");
      assert.equal(src.includes(".gemini"), false, `${rel} must not reference .gemini`);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
