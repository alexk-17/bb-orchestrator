import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { ensureLooks, lookReceipts, shownLooks, snapshotLooks } from "../../core/whats-left-look.ts";
import { OPEN_PRS_CHANNEL } from "../../open-prs/contract.ts";
import { CHANGED_CHANNEL, FOCUS_CHANNEL, FOCUS_MAX, WRITE_BASE, WRITES, viewPrefsSchema } from "../../contract.ts";

const url = "https://whats-left.test/";
const min = 60_000;
const long = "w".repeat(40);
let now = 10_000_000;
let prefs = { projectsView: "left", focus: ["kite-app"], boardFolds: {}, rev: 0, looks: {} };
prefs.looks = ensureLooks(prefs.looks, prefs.focus, now);
const receipts = lookReceipts();
const reports = [];
const merges = [];
const failed = new Set();
const reads = new Map();
const lastProjects = new Map();
let skipFocusNotice;
let holdReport;
let holdRead;
const bundle = execFileSync("bun", ["build", fileURLToPath(new URL("fixtures/whats-left.tsx", import.meta.url)), "--target=browser"], { maxBuffer: 8 * 1024 * 1024 });
const css = readFileSync(new URL("../../dist/app.css", import.meta.url));
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    globalThis.fixture = { read: (method, input) => globalThis.readFixture(method, input) };
    Object.defineProperty(document, "visibilityState", { get: () => globalThis.fixture.hidden ? "hidden" : "visible" });
  });
  await context.exposeBinding("readFixture", async ({ page }, method, input) => {
    const waitForRelease = async () => {
      if (holdRead?.page !== page || (holdRead.method ?? "whatsLeft") !== method) return;
      const hold = holdRead;
      holdRead = undefined;
      hold.started();
      await hold.until;
    };
    if (method === "viewPrefs") {
      const data = viewPrefsSchema.parse(prefs);
      await waitForRelease();
      return data;
    }
    assert.equal(method, "whatsLeft");
    reads.set(page, (reads.get(page) ?? 0) + 1);
    lastProjects.set(page, input.projects);
    if (failed.delete(page)) throw new Error("Read failed");
    const snapshot = snapshotLooks(prefs, input.projects, now);
    const since = new Map(snapshot.projects.map(([slug, from]) => [slug, from]));
    const focus = [...since.keys()];
    const open = focus.includes(long) ? [{
      url: "https://github.com/example/app/pull/5", number: 5, repo: "example/app", project: long, projects: [long],
      task: null, state: "open", at: now, wait: { kind: "ci", who: [], detail: "running", card: null },
    }] : [];
    const data = {
      focus, open, reviewersAt: null,
      shown: focus.length ? receipts.issue(snapshot) : null,
      merged: merges.filter((p) => since.has(p.project) && p.mergedAt >= since.get(p.project)),
    };
    await waitForRelease();
    return data;
  });
  await context.route(`${url}**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ contentType: "text/html", body: '<link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>' });
    if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
    if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
    const body = route.request().postDataJSON();
    if (path === WRITE_BASE + WRITES.viewPref) {
      const { slug, selected } = body.focusPick;
      const focus = [...new Set(selected ? [...prefs.focus, slug] : prefs.focus.filter((p) => p !== slug))];
      prefs = { ...prefs, focus, looks: ensureLooks(prefs.looks, focus, now), rev: prefs.rev + 1 };
      await Promise.all(context.pages().filter((p) => p !== skipFocusNotice).map((p) => emit(p, FOCUS_CHANNEL).catch(() => undefined)));
      return route.fulfill({ json: { ok: true, result: { rev: prefs.rev } } });
    }
    assert.equal(path, WRITE_BASE + WRITES.whatsLeftShown);
    const page = route.request().frame().page();
    if (holdReport?.page === page) {
      const hold = holdReport;
      holdReport = undefined;
      hold.started();
      await hold.until;
    }
    const receipt = receipts.verify(body.shown);
    assert.ok(receipt);
    const { looks, accepted } = shownLooks(prefs, receipt, now);
    reports.push({ page, accepted, at: now, receipt });
    prefs = { ...prefs, looks };
    return route.fulfill({ json: { ok: true, result: accepted } });
  });
  const emit = (p, channel, detail) => p.evaluate(([type, detail]) => window.dispatchEvent(new CustomEvent(type, { detail })), [channel, detail]);
  const newPage = async () => {
    const p = await context.newPage();
    p.setDefaultTimeout(8000);
    p.on("pageerror", (error) => { throw error; });
    await p.clock.install({ time: new Date(now) });
    return p;
  };
  const advance = async (p, minutes) => {
    now += minutes * min;
    await p.clock.fastForward(minutes * min);
  };
  const merge = (project, number, task = { id: "build", title: "Build" }) => {
    const pr = { project, number, url: `https://github.com/example/app/pull/${number}`, task, mergedAt: now };
    merges.push(pr);
    return `[data-wl-merged-pr="${pr.url}"]`;
  };
  const shown = async (p, action) => {
    const report = p.waitForResponse((r) => r.url().endsWith(WRITES.whatsLeftShown));
    await action();
    await report;
  };

  const a = await newPage();
  await advance(a, 1);
  const kite = merge("kite-app", 1, null);
  failed.add(a);
  await a.goto(url);
  await a.getByText("Can't read what's left").waitFor();
  assert.deepEqual(reports, []);
  await advance(a, 31);
  await shown(a, () => a.getByRole("button", { name: "Retry" }).click());
  await a.locator(kite).filter({ hasText: "kite-app" }).waitFor();
  assert.equal(prefs.looks["kite-app"].seen, now);

  for (let i = 0; i < 8; i++) {
    await shown(a, () => advance(a, 5));
  }
  assert.equal(prefs.looks["kite-app"].seen, reports[0].receipt.at, "a heartbeat records activity without claiming a newer snapshot");
  await shown(a, () => a.reload());
  await a.locator(kite).waitFor();

  await a.evaluate(() => { globalThis.fixture.hidden = true; document.dispatchEvent(new Event("visibilitychange")); });
  failed.add(a);
  now += min;
  await a.evaluate(() => { globalThis.fixture.hidden = false; document.dispatchEvent(new Event("visibilitychange")); });
  await a.getByText("Stale: Read failed").waitFor();
  await a.locator(kite).waitFor();
  const failedRefreshReports = reports.length;
  await advance(a, 5);
  assert.equal(reports.length, failedRefreshReports);
  await shown(a, () => a.getByRole("button", { name: "Retry" }).click());
  await a.getByText("Stale: Read failed").waitFor({ state: "detached" });

  failed.add(a);
  await emit(a, CHANGED_CHANNEL, { tables: ["prs"] });
  await a.getByText("Stale: Read failed").waitFor();
  const visibleErrorReports = reports.length;
  await advance(a, 5);
  await a.waitForTimeout(100);
  assert.equal(reports.length, visibleErrorReports);
  await shown(a, () => a.getByRole("button", { name: "Retry" }).click());

  await a.evaluate(() => { globalThis.fixture.hidden = true; document.dispatchEvent(new Event("visibilitychange")); });
  const whileHidden = reports.length;
  await advance(a, 6);
  assert.equal(reports.length, whileHidden);
  await shown(a, () => a.evaluate(() => { globalThis.fixture.hidden = false; document.dispatchEvent(new Event("visibilitychange")); }));
  await a.locator(kite).waitFor();

  await a.locator("[data-wl-edit]").click();
  await advance(a, 1);
  const beforePine = merge("pine-api", 2);
  await advance(a, 1);
  await shown(a, () => a.locator('[data-wl-pick="pine-api"]').click());
  assert.equal(await a.locator(beforePine).count(), 0);
  await advance(a, 1);
  const pine = merge("pine-api", 3);
  await shown(a, () => a.evaluate(() => window.dispatchEvent(new CustomEvent("changed", { detail: { tables: ["events"] } }))));
  await a.locator(pine).waitFor();
  await shown(a, () => a.locator('[data-wl-pick="pine-api"]').click());
  assert.equal(await a.locator(pine).count(), 0);
  await shown(a, () => a.locator('[data-wl-pick="pine-api"]').click());
  await a.locator(pine).waitFor();

  let started;
  let release;
  const pending = new Promise((resolve) => { started = resolve; });
  holdReport = { page: a, started, until: new Promise((resolve) => { release = resolve; }) };
  await advance(a, 5);
  await pending;
  now += 31 * min;
  const b = await newPage();
  await shown(b, () => b.goto(url));
  await b.locator(kite).waitFor({ state: "detached" });
  const current = prefs.looks["kite-app"].since;
  await shown(a, release);
  const delayed = reports.at(-1);
  assert.equal(delayed.accepted, false, "a delayed heartbeat cannot renew a look another tab already advanced");
  assert.equal(prefs.looks["kite-app"].since, current);
  await a.clock.fastForward(1000);
  await a.locator(kite).waitFor({ state: "detached" });

  const c = await newPage();
  const reading = new Promise((resolve) => { started = resolve; });
  holdRead = { page: c, started, until: new Promise((resolve) => { release = resolve; }) };
  await c.goto(url);
  await reading;
  now += min;
  const lateMerge = merge("kite-app", 4);
  await c.evaluate((channel) => window.dispatchEvent(new CustomEvent(channel)), OPEN_PRS_CHANNEL);
  await c.clock.fastForward(1000);
  release();
  await c.locator(lateMerge).waitFor();

  const failedThenHidden = await newPage();
  failed.add(failedThenHidden);
  await failedThenHidden.goto(url);
  const retry = failedThenHidden.getByRole("button", { name: "Retry" });
  await retry.waitFor();
  await failedThenHidden.evaluate(() => { globalThis.fixture.hidden = true; document.dispatchEvent(new Event("visibilitychange")); });
  await retry.click();
  await failedThenHidden.locator(lateMerge).waitFor();
  await failedThenHidden.clock.fastForward(100);
  assert.equal(reports.filter(({ page }) => page === failedThenHidden).length, 0);
  const beforeReturn = reads.get(failedThenHidden);
  await emit(failedThenHidden, CHANGED_CHANNEL, { tables: ["prs"] });
  await emit(failedThenHidden, OPEN_PRS_CHANNEL);
  now += min;
  await shown(failedThenHidden, () => failedThenHidden.evaluate(() => {
    globalThis.fixture.hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
  }));
  await failedThenHidden.clock.fastForward(1000);
  assert.equal(reads.get(failedThenHidden), beforeReturn + 1, "returning consumes the queued notices in one read");

  await failedThenHidden.evaluate(() => { globalThis.fixture.hidden = true; document.dispatchEvent(new Event("visibilitychange")); });
  const resumes = new Promise((resolve) => { started = resolve; });
  holdRead = { page: failedThenHidden, started, until: new Promise((resolve) => { release = resolve; }) };
  await failedThenHidden.evaluate(() => { globalThis.fixture.hidden = false; document.dispatchEvent(new Event("visibilitychange")); });
  await resumes;
  const beforePaint = reports.filter(({ page }) => page === failedThenHidden).length;
  await failedThenHidden.clock.fastForward(5 * min);
  await failedThenHidden.waitForTimeout(100);
  assert.equal(reports.filter(({ page }) => page === failedThenHidden).length, beforePaint, "a resumed view waits for a fresh snapshot before sending another heartbeat");
  release();

  const other = await newPage();
  await other.goto(url);
  const pineChip = other.locator('[data-wl-pick="pine-api"][aria-pressed=true]');
  await pineChip.waitFor();
  await failedThenHidden.locator("[data-wl-edit]").click();
  await failedThenHidden.locator('[data-wl-pick="pine-api"]').click();
  await pineChip.waitFor({ state: "detached" });
  await failedThenHidden.locator('[data-wl-pick="pine-api"]').click();
  await pineChip.waitFor();
  skipFocusNotice = other;
  await failedThenHidden.locator('[data-wl-pick="pine-api"]').click();
  await failedThenHidden.locator('[data-wl-pick="pine-api"][aria-pressed=false]').waitFor();
  assert.ok(await pineChip.isVisible());
  await other.locator("[data-wl-edit]").click();
  await other.locator('[data-wl-pick="made-up-0"]').click();
  await pineChip.waitFor({ state: "detached" });
  assert.deepEqual(prefs.focus, ["kite-app", "made-up-0"]);
  skipFocusNotice = undefined;

  await other.evaluate(() => { globalThis.fixture.hidden = true; document.dispatchEvent(new Event("visibilitychange")); });
  const beforeChangedFocus = reads.get(other);
  prefs = { ...prefs, focus: ["kite-app"], rev: prefs.rev + 1 };
  await emit(other, FOCUS_CHANNEL);
  await emit(other, CHANGED_CHANNEL, { tables: ["prs"] });
  const readingPrefs = new Promise((resolve) => { started = resolve; });
  holdRead = { page: other, method: "viewPrefs", started, until: new Promise((resolve) => { release = resolve; }) };
  await other.evaluate(() => { globalThis.fixture.hidden = false; document.dispatchEvent(new Event("visibilitychange")); });
  await readingPrefs;
  await other.clock.fastForward(1000);
  assert.equal(reads.get(other), beforeChangedFocus, "PR reads wait for fresh focus on return");
  await shown(other, release);
  assert.equal(reads.get(other), beforeChangedFocus + 1);
  assert.deepEqual(lastProjects.get(other), ["kite-app"]);

  prefs = { ...prefs, focus: [], rev: prefs.rev + 1 };
  const empty = await newPage();
  await empty.goto(url);
  await empty.locator("[data-wl-empty]").waitFor();
  await emit(empty, CHANGED_CHANNEL, { tables: ["prs"] });
  await emit(empty, OPEN_PRS_CHANNEL);
  await empty.clock.fastForward(1000);
  assert.equal(reads.get(empty) ?? 0, 0);

  const focus = ["kite-app", "pine-api", long, ...Array.from({ length: 9 }, (_, i) => `made-up-${i}`)];
  assert.equal(focus.length, FOCUS_MAX);
  prefs = { ...prefs, focus, rev: prefs.rev + 1, looks: ensureLooks(prefs.looks, focus, now) };
  const narrow = await newPage();
  await narrow.setViewportSize({ width: 390, height: 820 });
  await narrow.goto(url);
  await narrow.locator("[data-wl-edit]").click();
  assert.equal(await narrow.locator("[data-wl-pick][aria-pressed=true]").count(), FOCUS_MAX);
  assert.ok(await narrow.locator('[data-wl-pick="made-up-9"]').isDisabled());
  assert.ok(await narrow.getByText(`Focus can hold ${FOCUS_MAX} projects.`, { exact: false }).isVisible());
  await narrow.locator(".wl-proj").getByText(long).waitFor();
  assert.ok(await narrow.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await narrow.locator(`[data-wl-pick="${long}"]`).click();
  await narrow.locator('[data-wl-pick="made-up-9"]:enabled').waitFor();
  console.log("What's left mounted regression passed");
} finally {
  await browser.close();
}
