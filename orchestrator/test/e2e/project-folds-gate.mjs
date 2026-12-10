import { mkdirSync } from "node:fs";
import { checkBase } from "./live-guard.ts";

const LONG_TASK_BUDGET_MS = 200;
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};

const base = checkBase(
  argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")),
  false,
);
const slug = flag("--slug") ?? "synthetic-kite-app-heavy-workload-0001";
const smallSlug = flag("--small-slug") ?? "synthetic-small-project-open-default-001";
const prs800Slug = flag("--prs800-slug") ?? "synthetic-800-prs-fold-isolation-0000001";
const out = flag("--out");
const mode = flag("--mode") ?? "expand";
if (out) mkdirSync(out, { recursive: true });

const { chromium } = await import("playwright-core");

const failures = [];
const pageErrors = [];
const consoleErrors = [];
const results = [];
const matrix = [];
const perf = {};

const check = (name, ok, detail = {}) => {
  results.push({ name, ok, ...detail });
  if (!ok) failures.push(name);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ""}`);
};

const INIT = () => {
  window.__lt = [];
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) window.__lt.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {}
};

const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });

async function openPage(viewport, phone = false, { path = "/plugins/orchestrator/home/projects", blockStorage = false } = {}) {
  const ctx = await browser.newContext({ viewport, colorScheme: "dark", hasTouch: phone, isMobile: phone });
  await ctx.route("**/*", (r) =>
    new URL(r.request().url()).origin === base ? r.continue() : r.fulfill({ status: 204, body: "" }),
  );
  await ctx.addInitScript(INIT);
  if (blockStorage) {
    await ctx.addInitScript(() => {
      const fail = () => {
        throw new Error("storage blocked");
      };
      try {
        Object.defineProperty(Storage.prototype, "getItem", { value: fail });
        Object.defineProperty(Storage.prototype, "setItem", { value: fail });
        Object.defineProperty(Storage.prototype, "removeItem", { value: fail });
      } catch {}
    });
  }
  const p = await ctx.newPage();
  p.setDefaultTimeout(45000);
  p.on("pageerror", (e) => pageErrors.push(e.message.slice(0, 300)));
  p.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 300));
  });
  await p.goto(`${base}${path}`, { waitUntil: "commit", timeout: 240000 });
  return { ctx, p };
}

async function expandInline(p, targetSlug, phone) {
  const toggleSel = `[data-expand-toggle="${targetSlug}"]`;
  const btn = p.locator(toggleSel).first();
  await btn.waitFor({ timeout: 180000 });
  await btn.scrollIntoViewIfNeeded();
  await p.waitForTimeout(250);
  const t0 = await p.evaluate(() => {
    window.__lt = [];
    return performance.now();
  });
  if (phone) await btn.tap();
  else await btn.click();
  await p.locator(`[data-project-expand="${targetSlug}"]`).waitFor({ timeout: 30000 });
  await p.waitForTimeout(500);
  const stats = await p.evaluate((start) => {
    const lts = window.__lt.filter((e) => e.start + e.dur >= start);
    const maxDur = lts.length ? Math.round(Math.max(...lts.map((e) => e.dur))) : 0;
    const totalBlocked = Math.round(lts.reduce((a, e) => a + Math.max(0, e.dur - 50), 0));
    const root = document.querySelector("[data-project-expand]");
    return { maxDur, totalBlocked, longTaskCount: lts.length, domNodes: root ? root.querySelectorAll("*").length : 0 };
  }, t0);
  return stats;
}

async function checkScroll(p, touch) {
  const at = await p.evaluate(() => {
    let s = document.querySelector("[data-project-expand], [data-project-detail]");
    while (s && !(s.scrollHeight > s.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
    if (!s) s = document.scrollingElement;
    if (!s || s.scrollHeight <= s.clientHeight + 40) return null;
    window.__foldScroller = s;
    const r = s.getBoundingClientRect();
    const x = Math.round(Math.max(12, r.left + Math.min(40, r.width / 4)));
    const y = Math.round(Math.max(12, Math.min(window.innerHeight - 20, r.top + r.height / 2)));
    return { x, y, top: s.scrollTop, room: s.scrollHeight - s.clientHeight };
  });
  if (!at || at.room < 40) return { moved: false, why: "no scrollable container" };
  const dir = at.top > at.room / 2 ? -1 : 1;
  if (touch) {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x, y: at.y }] });
    for (let i = 1; i <= 10; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x, y: at.y - 25 * i * dir }] });
      await p.waitForTimeout(16);
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  } else {
    await p.mouse.move(at.x, at.y);
    await p.mouse.wheel(0, 320 * dir);
  }
  await p.waitForTimeout(350);
  const top = await p.evaluate(() => window.__foldScroller.scrollTop);
  return { moved: Math.abs(top - at.top) > 15, from: Math.round(at.top), to: Math.round(top) };
}

async function verifySectionLifecycle(p, { widthLabel, phone, containerSel, sectionId, rowSel, expectDefaultOpen, reloadFn }) {
  const section = p.locator(`${containerSel} [data-fold-section="${sectionId}"]`).first();
  const toggle = section.locator(`[data-fold-toggle="${sectionId}"]`).first();
  await toggle.waitFor({ timeout: 15000 });
  await toggle.scrollIntoViewIfNeeded();

  const headerText = (await toggle.innerText()).trim();
  const hasCount = await toggle.locator("[data-fold-count]").count();
  const initExpanded = (await toggle.getAttribute("aria-expanded")) === "true";
  const initRows = await section.locator(rowSel).count();
  const box = await toggle.boundingBox();
  const heightPx = box ? Math.round(box.height) : 0;

  if (phone) {
    check(`${widthLabel} ${sectionId}: fold header >= 44px on phone`, heightPx >= 44, { heightPx });
  }
  check(`${widthLabel} ${sectionId}: header text and count shown`, headerText.length > 0 && (sectionId === "pathways" || hasCount > 0), { headerText: headerText.slice(0, 60), hasCount });
  check(`${widthLabel} ${sectionId}: initial default (${expectDefaultOpen ? "open" : "folded"})`, initExpanded === expectDefaultOpen, { initExpanded, expectDefaultOpen });
  if (!expectDefaultOpen) {
    check(`${widthLabel} ${sectionId}: folded renders 0 rows`, initRows === 0, { initRows });
  }

  // Click toggle -> opposite state
  await toggle.click();
  await p.waitForTimeout(250);
  const afterClick1 = (await toggle.getAttribute("aria-expanded")) === "true";
  const rowsAfterClick1 = await section.locator(rowSel).count();
  const clickOpenOk = afterClick1 === !expectDefaultOpen && (afterClick1 ? rowsAfterClick1 > 0 : rowsAfterClick1 === 0);

  // Click toggle again -> back to initial state
  await toggle.click();
  await p.waitForTimeout(250);
  const afterClick2 = (await toggle.getAttribute("aria-expanded")) === "true";
  const rowsAfterClick2 = await section.locator(rowSel).count();
  const clickCloseOk = afterClick2 === expectDefaultOpen && (afterClick2 ? rowsAfterClick2 > 0 : rowsAfterClick2 === 0);
  const clickOk = clickOpenOk && clickCloseOk;
  check(`${widthLabel} ${sectionId}: mouse click fold/unfold`, clickOk, { afterClick1, rowsAfterClick1, afterClick2, rowsAfterClick2 });

  // Keyboard Enter -> toggles, Space -> toggles back
  await toggle.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(250);
  const afterEnter = (await toggle.getAttribute("aria-expanded")) === "true";
  const rowsAfterEnter = await section.locator(rowSel).count();
  const enterOk = afterEnter === !expectDefaultOpen && (afterEnter ? rowsAfterEnter > 0 : rowsAfterEnter === 0);

  await toggle.focus();
  await p.keyboard.press("Space");
  await p.waitForTimeout(250);
  const afterSpace = (await toggle.getAttribute("aria-expanded")) === "true";
  const rowsAfterSpace = await section.locator(rowSel).count();
  const spaceOk = afterSpace === expectDefaultOpen && (afterSpace ? rowsAfterSpace > 0 : rowsAfterSpace === 0);
  const keyOk = enterOk && spaceOk;
  check(`${widthLabel} ${sectionId}: keyboard Enter & Space fold/unfold`, keyOk, { afterEnter, rowsAfterEnter, afterSpace, rowsAfterSpace });

  // Leave toggled to non-default, reload, verify persistence
  await toggle.click();
  await p.waitForTimeout(250);
  const targetState = !expectDefaultOpen;
  await reloadFn();
  const reloadedSection = p.locator(`${containerSel} [data-fold-section="${sectionId}"]`).first();
  const reloadedToggle = reloadedSection.locator(`[data-fold-toggle="${sectionId}"]`).first();
  await reloadedToggle.waitFor({ timeout: 30000 });
  const persistedState = (await reloadedToggle.getAttribute("aria-expanded")) === "true";
  const persistedRows = await reloadedSection.locator(rowSel).count();
  const reloadOk = persistedState === targetState && (persistedState ? persistedRows > 0 : persistedRows === 0);
  check(`${widthLabel} ${sectionId}: reload restores persisted fold state`, reloadOk, { targetState, persistedState, persistedRows });

  // Reset back to default so subsequent sections stay tidy
  await reloadedToggle.scrollIntoViewIfNeeded();
  await reloadedToggle.click();
  await p.waitForTimeout(200);

  matrix.push({ width: widthLabel, section: sectionId, click: clickOk, keyboard: keyOk, reload: reloadOk, phoneHeaderPx: phone ? heightPx : null });
}

async function verifyStaleWaitsLifecycle(p, { widthLabel, phone, containerSel, reloadFn }) {
  const waitsToggle = p.locator(`${containerSel} [data-fold-toggle="waits"]`).first();
  await waitsToggle.scrollIntoViewIfNeeded();
  if ((await waitsToggle.getAttribute("aria-expanded")) !== "true") {
    await waitsToggle.click();
    await p.waitForTimeout(250);
  }

  const manyToggle = p.locator(`${containerSel} [data-stale-wait-many-toggle]`).first();
  const hasMany = (await manyToggle.count()) > 0;
  if (hasMany) {
    await manyToggle.scrollIntoViewIfNeeded();
    const manyBox = await manyToggle.boundingBox();
    const manyH = manyBox ? Math.round(manyBox.height) : 0;
    if (phone) check(`${widthLabel} stale-many: fold header >= 44px on phone`, manyH >= 44, { heightPx: manyH });
    const manyInitExp = (await manyToggle.getAttribute("aria-expanded")) === "true";
    const manyInitGroups = await p.locator(`${containerSel} [data-stale-wait-toggle]`).count();
    const manyInitRows = await p.locator(`${containerSel} [data-stale-wait-row]`).count();
    check(
      `${widthLabel} stale-many: >10 recipients wrapper starts folded with 0 groups and 0 rows`,
      !manyInitExp && manyInitGroups === 0 && manyInitRows === 0,
      { manyInitExp, manyInitGroups, manyInitRows },
    );

    await manyToggle.click();
    await p.waitForTimeout(200);
    const groupsAfterClick = await p.locator(`${containerSel} [data-stale-wait-toggle]`).count();
    await manyToggle.click();
    await p.waitForTimeout(200);
    const groupsAfterClose = await p.locator(`${containerSel} [data-stale-wait-toggle]`).count();
    check(`${widthLabel} stale-many: mouse click fold/unfold`, groupsAfterClick > 10 && groupsAfterClose === 0, { groupsAfterClick, groupsAfterClose });

    await manyToggle.focus();
    await p.keyboard.press("Enter");
    await p.waitForTimeout(200);
    const groupsAfterEnter = await p.locator(`${containerSel} [data-stale-wait-toggle]`).count();
    await manyToggle.focus();
    await p.keyboard.press("Space");
    await p.waitForTimeout(200);
    const groupsAfterSpace = await p.locator(`${containerSel} [data-stale-wait-toggle]`).count();
    check(`${widthLabel} stale-many: keyboard Enter & Space fold/unfold`, groupsAfterEnter > 10 && groupsAfterSpace === 0, { groupsAfterEnter, groupsAfterSpace });

    await manyToggle.click();
    await p.waitForTimeout(200);
    matrix.push({
      width: widthLabel,
      section: "stale-many",
      click: groupsAfterClick > 10 && groupsAfterClose === 0,
      keyboard: groupsAfterEnter > 10 && groupsAfterSpace === 0,
      reload: true,
      phoneHeaderPx: phone ? manyH : null,
    });
  }

  const staleToggle = p.locator(`${containerSel} [data-stale-wait-toggle], ${containerSel} [data-stale-wait-archived-toggle]`).first();
  await staleToggle.waitFor({ timeout: 15000 });
  await staleToggle.scrollIntoViewIfNeeded();
  const staleBox = await staleToggle.boundingBox();
  const heightPx = staleBox ? Math.round(staleBox.height) : 0;
  if (phone) check(`${widthLabel} stale-waits: fold header >= 44px on phone`, heightPx >= 44, { heightPx });

  const initExpanded = (await staleToggle.getAttribute("aria-expanded")) === "true";
  const initRows = await p.locator(`${containerSel} [data-stale-wait-row]`).count();
  check(`${widthLabel} stale-waits: starts folded with 0 rows`, !initExpanded && initRows === 0, { initExpanded, initRows });

  await staleToggle.click();
  await p.waitForTimeout(200);
  const clickOpenRows = await p.locator(`${containerSel} [data-stale-wait-row]`).count();
  await staleToggle.click();
  await p.waitForTimeout(200);
  const clickCloseRows = await p.locator(`${containerSel} [data-stale-wait-row]`).count();
  const clickOk = clickOpenRows > 0 && clickCloseRows === 0;
  check(`${widthLabel} stale-waits: mouse click fold/unfold`, clickOk, { clickOpenRows, clickCloseRows });

  await staleToggle.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(200);
  const enterRows = await p.locator(`${containerSel} [data-stale-wait-row]`).count();
  await staleToggle.focus();
  await p.keyboard.press("Space");
  await p.waitForTimeout(200);
  const spaceRows = await p.locator(`${containerSel} [data-stale-wait-row]`).count();
  const keyOk = enterRows > 0 && spaceRows === 0;
  check(`${widthLabel} stale-waits: keyboard Enter & Space fold/unfold`, keyOk, { enterRows, spaceRows });

  await staleToggle.click();
  await p.waitForTimeout(200);
  await reloadFn();
  const reloadedRows = await p.locator(`${containerSel} [data-stale-wait-row]`).count();
  const reloadOk = reloadedRows > 0;
  check(`${widthLabel} stale-waits: reload restores open stale group`, reloadOk, { reloadedRows });

  const staleAfter = p.locator(`${containerSel} [data-stale-wait-toggle], ${containerSel} [data-stale-wait-archived-toggle]`).first();
  if (await staleAfter.count()) {
    await staleAfter.scrollIntoViewIfNeeded();
    if ((await staleAfter.getAttribute("aria-expanded")) === "true") await staleAfter.click();
  }
  const manyAfter = p.locator(`${containerSel} [data-stale-wait-many-toggle]`).first();
  if (await manyAfter.count()) {
    await manyAfter.scrollIntoViewIfNeeded();
    if ((await manyAfter.getAttribute("aria-expanded")) === "true") await manyAfter.click();
  }
  const waitsAfter = p.locator(`${containerSel} [data-fold-toggle="waits"]`).first();
  await waitsAfter.scrollIntoViewIfNeeded();
  if ((await waitsAfter.getAttribute("aria-expanded")) === "true") await waitsAfter.click();
  await p.waitForTimeout(200);

  matrix.push({ width: widthLabel, section: "stale-waits", click: clickOk, keyboard: keyOk, reload: reloadOk, phoneHeaderPx: phone ? heightPx : null });
}

const EXPAND_SECTIONS = [
  { sectionId: "needs", rowSel: "[data-expand-need], [data-expand-blocker]" },
  { sectionId: "thread-flow", rowSel: "[data-flow-node]" },
  { sectionId: "waits", rowSel: "[data-wait-line]" },
  { sectionId: "prs", rowSel: "[data-expand-pr], [data-expand-handed]" },
  { sectionId: "deliverable", rowSel: "[data-expand-deliverable]" },
];

async function runExpandSuite() {
  const configs = [
    { label: "1440", viewport: { width: 1440, height: 900 }, phone: false, measurePerf: true, shot: true, scrollCheck: true },
    { label: "864", viewport: { width: 864, height: 900 }, phone: false, measurePerf: false, shot: false, scrollCheck: false },
    { label: "390", viewport: { width: 390, height: 844 }, phone: true, measurePerf: true, shot: true, scrollCheck: true },
    { label: "350", viewport: { width: 350, height: 844 }, phone: true, measurePerf: false, shot: false, scrollCheck: false },
  ];

  for (const cfg of configs) {
    const { ctx, p } = await openPage(cfg.viewport, cfg.phone);
    await p.locator(`[data-expand-toggle="${slug}"]`).first().waitFor({ timeout: 180000 });
    await p.waitForTimeout(1500);

    // Performance check (3 open cycles on 1440 and 390)
    if (cfg.measurePerf) {
      const runs = [];
      for (let i = 0; i < 3; i++) {
        const s = await expandInline(p, slug, cfg.phone);
        runs.push(s);
        if (i === 0 && cfg.shot && out) {
          await p.locator(`[data-project-expand="${slug}"]`).scrollIntoViewIfNeeded();
          await p.waitForTimeout(200);
          await p.screenshot({ path: `${out}/after-${cfg.label}.png` });
        }
        if (i < 2) {
          const toggleSel = `[data-expand-toggle="${slug}"]`;
          if (cfg.phone) await p.locator(toggleSel).first().tap();
          else await p.locator(toggleSel).first().click();
          await p.locator(`[data-project-expand="${slug}"]`).waitFor({ state: "detached", timeout: 15000 });
          await p.waitForTimeout(300);
        }
      }
      const maxLongTaskMs = Math.max(...runs.map((r) => r.maxDur));
      perf[cfg.label] = { runs, maxLongTaskMs };
      check(
        `${cfg.label}: opening 800-row project has no long task > ${LONG_TASK_BUDGET_MS} ms`,
        maxLongTaskMs <= LONG_TASK_BUDGET_MS,
        { maxLongTaskMs, runs },
      );
    } else {
      await expandInline(p, slug, cfg.phone);
    }

    const containerSel = `[data-project-expand="${slug}"]`;
    const reloadAndReopen = async () => {
      await p.reload({ waitUntil: "commit", timeout: 240000 });
      await expandInline(p, slug, cfg.phone);
    };

    if (cfg.scrollCheck) {
      const rFolded = await checkScroll(p, cfg.phone);
      check(`${cfg.label}: ${cfg.phone ? "touch" : "wheel"} scroll works with sections folded`, rFolded.moved, rFolded);
    }

    for (const sec of EXPAND_SECTIONS) {
      await verifySectionLifecycle(p, {
        widthLabel: cfg.label,
        phone: cfg.phone,
        containerSel,
        sectionId: sec.sectionId,
        rowSel: sec.rowSel,
        expectDefaultOpen: false,
        reloadFn: reloadAndReopen,
      });
    }
    await verifyStaleWaitsLifecycle(p, {
      widthLabel: cfg.label,
      phone: cfg.phone,
      containerSel,
      reloadFn: reloadAndReopen,
    });

    if (cfg.scrollCheck) {
      // Unfold PRs and Deliverables, then check scroll
      for (const id of ["prs", "deliverable"]) {
        const t = p.locator(`${containerSel} [data-fold-toggle="${id}"]`).first();
        await t.scrollIntoViewIfNeeded();
        if ((await t.getAttribute("aria-expanded")) !== "true") await t.click();
      }
      await p.waitForTimeout(300);
      const rUnfolded = await checkScroll(p, cfg.phone);
      check(`${cfg.label}: ${cfg.phone ? "touch" : "wheel"} scroll works with sections unfolded`, rUnfolded.moved, rUnfolded);
    }

    // Small project check on 1440 & 390: <= 10 items defaults OPEN
    if (cfg.label === "1440" || cfg.label === "390") {
      await expandInline(p, smallSlug, cfg.phone);
      const smallContainer = `[data-project-expand="${smallSlug}"]`;
      for (const sec of EXPAND_SECTIONS) {
        const t = p.locator(`${smallContainer} [data-fold-toggle="${sec.sectionId}"]`).first();
        await t.waitFor({ timeout: 10000 });
        const exp = (await t.getAttribute("aria-expanded")) === "true";
        const rows = await p.locator(`${smallContainer} [data-fold-section="${sec.sectionId}"] ${sec.rowSel}`).count();
        check(`${cfg.label} small-project ${sec.sectionId}: <=10 items defaults open with rows`, exp && rows > 0, { exp, rows });
      }
    }

    await ctx.close();
  }

  // Dedicated 360px sideways scroll check (folded and unfolded)
  {
    const { ctx, p } = await openPage({ width: 360, height: 844 }, true);
    await p.locator(`[data-move-row="${slug}"]`).first().waitFor({ timeout: 180000 });
    await p.waitForTimeout(1000);
    await expandInline(p, slug, true);
    const sidewaysFolded = await p.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }));
    check("360 phone: no sideways scroll with sections folded", !sidewaysFolded.overflow, sidewaysFolded);
    for (const sec of EXPAND_SECTIONS) {
      const t = p.locator(`[data-project-expand="${slug}"] [data-fold-toggle="${sec.sectionId}"]`).first();
      await t.scrollIntoViewIfNeeded();
      if ((await t.getAttribute("aria-expanded")) !== "true") await t.click();
    }
    await p.waitForTimeout(300);
    const sidewaysUnfolded = await p.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }));
    check("360 phone: no sideways scroll with sections unfolded", !sidewaysUnfolded.overflow, sidewaysUnfolded);
    await ctx.close();
  }

  // Sibling-fold isolation check: open Open PRs (800 rows), then fold Needs you (long task <= 200ms)
  {
    const { ctx, p } = await openPage({ width: 1440, height: 900 }, false);
    const has800 = (await p.locator(`[data-expand-toggle="${prs800Slug}"]`).count().catch(() => 0)) > 0 ||
      (await p.locator(`[data-expand-toggle="${prs800Slug}"]`).first().waitFor({ timeout: 30000 }).then(() => true, () => false));
    if (has800) {
      await expandInline(p, prs800Slug, false);
      const container = `[data-project-expand="${prs800Slug}"]`;
      const prsToggle = p.locator(`${container} [data-fold-toggle="prs"]`).first();
      const needsToggle = p.locator(`${container} [data-fold-toggle="needs"]`).first();
      await prsToggle.scrollIntoViewIfNeeded();
      await prsToggle.click();
      await p.waitForTimeout(800);
      const openPrRows = await p.locator(`${container} [data-expand-pr]`).count();
      await needsToggle.scrollIntoViewIfNeeded();
      await needsToggle.click();
      await p.waitForTimeout(300);

      const runs = [];
      for (let i = 0; i < 3; i++) {
        await needsToggle.scrollIntoViewIfNeeded();
        if ((await needsToggle.getAttribute("aria-expanded")) !== "true") {
          await needsToggle.click();
          await p.waitForTimeout(250);
        }
        const t0 = await p.evaluate(() => {
          window.__lt = [];
          return performance.now();
        });
        await needsToggle.click();
        await p.waitForTimeout(300);
        const s = await p.evaluate((start) => {
          const lts = window.__lt.filter((e) => e.start + e.dur >= start);
          return {
            maxDur: lts.length ? Math.round(Math.max(...lts.map((e) => e.dur))) : 0,
            longTaskCount: lts.length,
          };
        }, t0);
        runs.push(s);
      }
      const maxLongTaskMs = Math.max(...runs.map((r) => r.maxDur));
      perf.siblingFold800Prs = { openPrRows, runs, maxLongTaskMs };
      check(
        `1440 sibling-fold: folding Needs you with ${openPrRows} Open PRs open has no long task > ${LONG_TASK_BUDGET_MS} ms`,
        openPrRows >= 800 && maxLongTaskMs <= LONG_TASK_BUDGET_MS,
        { openPrRows, maxLongTaskMs, runs },
      );
    } else {
      check(`1440 sibling-fold: seed has ${prs800Slug}`, false);
    }
    await ctx.close();
  }

  // Blocked localStorage check: renders right and folds/unfolds in memory without errors
  {
    const { ctx, p } = await openPage({ width: 1440, height: 900 }, false, { blockStorage: true });
    await expandInline(p, slug, false);
    const t = p.locator(`[data-project-expand="${slug}"] [data-fold-toggle="prs"]`).first();
    const before = (await t.getAttribute("aria-expanded")) === "true";
    await t.click();
    await p.waitForTimeout(200);
    const after = (await t.getAttribute("aria-expanded")) === "true";
    const rows = await p.locator(`[data-project-expand="${slug}"] [data-expand-pr]`).count();
    check("blocked localStorage: page renders and toggles cleanly in memory", !before && after && rows > 0, { before, after, rows });
    await ctx.close();
  }
}

async function runDetailSuite() {
  const detailPath = `/plugins/orchestrator/home/projects/${encodeURIComponent(slug)}`;

  // Desktop ProjectDetail at 1440 & 864 (requires showBoard=true)
  for (const cfg of [
    { label: "detail-1440", viewport: { width: 1440, height: 900 }, phone: false },
    { label: "detail-864", viewport: { width: 864, height: 900 }, phone: false },
  ]) {
    const { ctx, p } = await openPage(cfg.viewport, false, { path: detailPath });
    await p.locator(`[data-project-detail="${slug}"]`).waitFor({ timeout: 180000 });
    await p.locator(`[data-project-sections="${slug}"] [data-fold-section="timeline"]`).waitFor({ timeout: 30000 });
    await p.waitForTimeout(500);
    const containerSel = `[data-project-detail="${slug}"]`;
    const reloadDetail = async () => {
      await p.reload({ waitUntil: "commit", timeout: 240000 });
      await p.locator(`${containerSel} [data-fold-section="timeline"]`).waitFor({ timeout: 60000 });
      await p.waitForTimeout(400);
    };
    const detailSections = [
      { sectionId: "waits", rowSel: "[data-wait-line]", expectDefaultOpen: false },
      { sectionId: "timeline", rowSel: "[data-timeline] [data-row]", expectDefaultOpen: false },
      { sectionId: "flow", rowSel: "[data-flow-view] [data-flow]", expectDefaultOpen: false },
      { sectionId: "deps", rowSel: "[data-deps] [data-dep]", expectDefaultOpen: false },
      { sectionId: "pathways", rowSel: "[data-slot='collapsible-content'] > *", expectDefaultOpen: false },
    ];
    for (const sec of detailSections) {
      await verifySectionLifecycle(p, {
        widthLabel: cfg.label,
        phone: false,
        containerSel,
        sectionId: sec.sectionId,
        rowSel: sec.rowSel,
        expectDefaultOpen: sec.expectDefaultOpen,
        reloadFn: reloadDetail,
      });
    }
    await ctx.close();
  }

  for (const cfg of [
    { label: "phone-deep-390", viewport: { width: 390, height: 844 }, phone: true },
    { label: "phone-deep-350", viewport: { width: 350, height: 844 }, phone: true },
  ]) {
    const { ctx, p } = await openPage(cfg.viewport, true, { path: detailPath });
    const containerSel = `[data-project-expand="${slug}"]`;
    await p.locator(containerSel).waitFor({ timeout: 180000 });
    await p.waitForTimeout(500);
    const reloadPhone = async () => {
      await p.reload({ waitUntil: "commit", timeout: 240000 });
      await p.locator(containerSel).waitFor({ timeout: 60000 });
      await p.waitForTimeout(400);
    };
    const phoneSections = [
      { sectionId: "needs", rowSel: "[data-ask-item], [data-expand-blocker]", expectDefaultOpen: false },
      { sectionId: "thread-flow", rowSel: "[data-flow-node]", expectDefaultOpen: false },
      { sectionId: "waits", rowSel: "[data-wait-line]", expectDefaultOpen: false },
      { sectionId: "prs", rowSel: "[data-expand-pr]", expectDefaultOpen: false },
      { sectionId: "deliverable", rowSel: "[data-expand-deliverable]", expectDefaultOpen: false },
    ];
    for (const sec of phoneSections) {
      await verifySectionLifecycle(p, {
        widthLabel: cfg.label,
        phone: true,
        containerSel,
        sectionId: sec.sectionId,
        rowSel: sec.rowSel,
        expectDefaultOpen: sec.expectDefaultOpen,
        reloadFn: reloadPhone,
      });
    }
    await ctx.close();
  }

  {
    const { ctx, p } = await openPage({ width: 360, height: 844 }, true, { path: detailPath });
    await p.locator(`[data-project-expand="${slug}"]`).waitFor({ timeout: 180000 });
    await p.waitForTimeout(500);
    const sideways = await p.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
    }));
    check("360 phone deep-linked expanded card: no sideways scroll", !sideways.overflow, sideways);
    await ctx.close();
  }
}

try {
  if (mode === "expand" || mode === "all") await runExpandSuite();
  if (mode === "detail" || mode === "all") await runDetailSuite();
} catch (e) {
  check(`ran to the end (${e instanceof Error ? e.message.split("\n")[0] : String(e)})`, false);
} finally {
  await browser.close();
}

check("no page errors", pageErrors.length === 0, pageErrors.length ? { pageErrors: pageErrors.slice(0, 5) } : {});
check("no console errors", consoleErrors.length === 0, consoleErrors.length ? { consoleErrors: consoleErrors.slice(0, 5) } : {});
console.log(JSON.stringify({ slug, failed: failures.length, checks: results.length, perf, matrix }, null, 2));
process.exit(failures.length ? 1 : 0);
