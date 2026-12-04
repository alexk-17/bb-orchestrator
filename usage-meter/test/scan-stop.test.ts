import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setImmediate as yieldToLoop, setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { createUsageScanner } from "../usage-scan.ts";

const stamp = "2026-12-01T12:00:00.000Z";
const now = () => Date.parse(stamp) + 60_000;

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "usage-meter-stop-"));
  const transcriptsDir = path.join(root, "projects");
  const project = path.join(transcriptsDir, "example");
  const cacheDir = path.join(root, "cache");
  const transcript = path.join(project, "session.jsonl");
  await fs.mkdir(project, { recursive: true });
  const call = (id: string) => JSON.stringify({
    type: "assistant", timestamp: stamp, message: { id, model: "claude-sonnet", usage: { input_tokens: 3 } },
  }) + "\n";
  const prompt = (uuid: string) => JSON.stringify({
    type: "user", timestamp: stamp, uuid, message: { role: "user", content: "Example prompt" },
  }) + "\n";
  await fs.writeFile(transcript, prompt("first") + call("first"));
  return {
    root, transcript, cacheDir, call, prompt,
    options: { transcriptsDir, cacheDir, goRunsDir: path.join(root, "go"), now },
  };
}

async function stopsWithinSecond(poll: Promise<void>) {
  const timer = new AbortController();
  try {
    await Promise.race([
      poll,
      sleep(1000, undefined, { signal: timer.signal }).then(() => assert.fail("Scan exceeded the one-second stop bound")),
    ]);
  } finally {
    timer.abort();
  }
}

test("abort stops an active large transcript scan and reloads the committed cache", { timeout: 4000 }, async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.root, { recursive: true, force: true }));
  const first = createUsageScanner(f.options);
  await first.scan();
  const stateFile = path.join(f.cacheDir, "state.json");
  const before = await fs.readFile(stateFile, "utf8");
  await fs.appendFile(f.transcript, ('{"type":"system","note":"' + "x".repeat(1000) + '"}\n').repeat(24_000) + f.call("second"));

  const controller = new AbortController();
  const running = first.runForever(controller.signal);
  try {
    while (!first.status().bytesDone && first.status().phase === "scanning") await yieldToLoop();
    const { bytesDone, bytesTotal } = first.status();
    assert.ok(bytesDone > 0 && bytesDone < bytesTotal);
  } finally {
    controller.abort();
    await stopsWithinSecond(running);
  }
  assert.equal(await fs.readFile(stateFile, "utf8"), before);
  const reloaded = createUsageScanner(f.options);
  assert.equal((await reloaded.scan()).calls, 2);
});

test("abort cancels a shared scan even when the SDK never settles", { timeout: 3000 }, async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.root, { recursive: true, force: true }));
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => { entered = resolve; });
  const scanner = createUsageScanner({
    ...f.options,
    threads: {
      list: () => { entered(); return new Promise<never>(() => {}); },
      events: { list: async () => [] },
    },
  });
  const shared = scanner.scan();
  await waiting;
  const controller = new AbortController();
  const running = scanner.runForever(controller.signal);
  controller.abort();
  await stopsWithinSecond(running);
  assert.equal((await shared).phase, "idle");
});

test("an interrupted append leaves the previous event and marker byte ranges committed", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.root, { recursive: true, force: true }));
  const scanner = createUsageScanner(f.options);
  await scanner.scan();
  const stateFile = path.join(f.cacheDir, "state.json");
  const before = await fs.readFile(stateFile, "utf8");
  const { generation, eventsBytes, marksBytes } = JSON.parse(before);
  await fs.appendFile(f.transcript, f.prompt("second") + f.call("second"));
  const abort = new AbortController();
  const write = fs.writeFile;
  const intercepted = t.mock.method(fs, "writeFile", async (...args: Parameters<typeof write>) => {
    if (String(args[0]).startsWith(stateFile + ".")) abort.abort();
    return write(...args);
  });
  try {
    assert.equal((await scanner.scan({ signal: abort.signal })).phase, "idle");
  } finally {
    intercepted.mock.restore();
  }
  assert.equal(await fs.readFile(stateFile, "utf8"), before);
  assert.ok((await fs.stat(path.join(f.cacheDir, `events-${generation}.jsonl`))).size > eventsBytes);
  assert.ok((await fs.stat(path.join(f.cacheDir, `marks-${generation}.jsonl`))).size > marksBytes);

  const reloaded = createUsageScanner(f.options);
  assert.equal((await reloaded.scan()).calls, 2);
  const committed = JSON.parse(await fs.readFile(stateFile, "utf8"));
  const marks = await fs.readFile(path.join(f.cacheDir, `marks-${committed.generation}.jsonl`), "utf8");
  assert.equal(marks.trim().split("\n").length, 2);
});

async function legacyCache(f: Awaited<ReturnType<typeof fixture>>) {
  await createUsageScanner(f.options).scan();
  const stateFile = path.join(f.cacheDir, "state.json");
  const state = JSON.parse(await fs.readFile(stateFile, "utf8"));
  for (const kind of ["events", "marks"]) {
    await fs.rename(
      path.join(f.cacheDir, `${kind}-${state.generation}.jsonl`),
      path.join(f.cacheDir, `${kind}.jsonl`),
    );
  }
  const legacy = JSON.stringify({ version: 2, transcriptsDir: state.transcriptsDir, sharedIds: state.sharedIds, files: state.files });
  await fs.writeFile(stateFile, legacy);
  return { stateFile, legacy };
}

test("a legacy row-read error preserves v2 and an uncommitted marker is never imported on rebuild", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.root, { recursive: true, force: true }));
  const { stateFile, legacy } = await legacyCache(f);
  const marksFile = path.join(f.cacheDir, "marks.jsonl");
  const marker = JSON.parse((await fs.readFile(marksFile, "utf8")).trim());
  await fs.appendFile(marksFile, JSON.stringify(marker) + "\n");

  const open = fs.open;
  const intercepted = t.mock.method(fs, "open", async (...args: Parameters<typeof open>) => {
    if (args[0] === marksFile) throw Object.assign(new Error("Fixture read error"), { code: "EIO" });
    return open(...args);
  });
  try {
    assert.equal((await createUsageScanner(f.options).scan()).phase, "error");
  } finally {
    intercepted.mock.restore();
  }
  assert.equal(await fs.readFile(stateFile, "utf8"), legacy);
  assert.equal((await fs.readFile(marksFile, "utf8")).trim().split("\n").length, 2);
  const next = await createUsageScanner(f.options).scan();
  assert.equal(next.calls, 1);
  assert.ok(next.bytesDone > 0);
  const committed = JSON.parse(await fs.readFile(stateFile, "utf8"));
  assert.equal(committed.version, 3);
  const rows = await fs.readFile(path.join(f.cacheDir, `marks-${committed.generation}.jsonl`), "utf8");
  assert.equal(rows.trim().split("\n").length, 1);
});

test("a changed transcript root never appends to the old cache generation", async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.root, { recursive: true, force: true }));
  await createUsageScanner(f.options).scan();
  const stateFile = path.join(f.cacheDir, "state.json");
  const oldGeneration = JSON.parse(await fs.readFile(stateFile, "utf8")).generation;
  const transcriptsDir = path.join(f.root, "other-projects");
  const nextFile = path.join(transcriptsDir, "example", "session.jsonl");
  await fs.mkdir(path.dirname(nextFile), { recursive: true });
  await fs.writeFile(nextFile, f.call("new-root"));
  const options = { ...f.options, transcriptsDir };
  assert.equal((await createUsageScanner(options).scan()).calls, 1);
  const committed = JSON.parse(await fs.readFile(stateFile, "utf8"));
  assert.notEqual(committed.generation, oldGeneration);
  assert.equal(committed.transcriptsDir, transcriptsDir);
  assert.equal((await createUsageScanner(options).scan()).calls, 1);
});

test("a pending cursor read logs its phase and stops on abort", { timeout: 3000 }, async (t) => {
  const f = await fixture();
  t.after(() => fs.rm(f.root, { recursive: true, force: true }));
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => { entered = resolve; });
  const read = fs.readFile;
  t.mock.method(fs, "readFile", (...args: Parameters<typeof read>) => {
    if (String(args[0]).endsWith("bb-threads.json")) {
      entered();
      return new Promise<never>(() => {});
    }
    return read(...args);
  });
  const phases: string[] = [];
  const scanner = createUsageScanner({
    ...f.options,
    log: (_, message) => phases.push(message),
    threads: { list: async () => assert.fail("Thread list started after stop"), events: { list: async () => [] } },
  });
  const controller = new AbortController();
  const running = scanner.runForever(controller.signal);
  await waiting;
  controller.abort();
  await stopsWithinSecond(running);
  assert.deepEqual(phases, ["Usage scan stopped during: reading thread cursors."]);
});
