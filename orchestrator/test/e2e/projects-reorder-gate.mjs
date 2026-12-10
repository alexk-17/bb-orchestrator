import { mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { checkBase } from "./live-guard.ts";
import { EXCLUDED_PROJECTS, EXPECTED_PRESET_ORDERS, SYNTHETIC_PROJECTS } from "./seed-reorder.mjs";

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const base = checkBase(argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")), false);
const out = flag("--out");
if (out) mkdirSync(out, { recursive: true });
const { chromium } = await import("playwright-core");

const expected = EXPECTED_PRESET_ORDERS;
const YOUR_MOVE_SLUGS = new Set(["amber-loom", "cedar-forge"]);
const failures = [];
const pageErrors = [];
const consoleErrors = [];
const summary = [];

const check = (name, ok, detail = {}) => {
  if (!ok) failures.push({ name, ...detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ""}`);
  return ok;
};

const sameOrder = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });

async function ensureOnboarded() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const p = await ctx.newPage();
  await p.goto(`${base}/plugins/orchestrator/home/projects`, { waitUntil: "commit", timeout: 120000 });
  const skip = p.getByRole("button", { name: "Skip setup" });
  const ready = p.locator("[data-reorder-open]").first();
  const winner = await Promise.any([
    ready.waitFor({ timeout: 90000 }).then(() => "ready"),
    skip.waitFor({ timeout: 90000 }).then(() => "skip"),
  ]);
  if (winner === "skip") {
    await skip.click();
    await ready.waitFor({ timeout: 90000 });
  }
  await ctx.close();
}

async function openPage(viewport, phone = false, recordDir = null) {
  const ctx = await browser.newContext({
    viewport,
    colorScheme: "dark",
    hasTouch: phone,
    isMobile: phone,
    ...(recordDir ? { recordVideo: { dir: recordDir, size: viewport } } : {}),
  });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  const p = await ctx.newPage();
  p.setDefaultTimeout(30000);
  p.on("pageerror", (e) => pageErrors.push(e.message.slice(0, 300)));
  p.on("console", (msg) => {
    if (msg.type() === "error") {
      const loc = msg.location()?.url || "";
      consoleErrors.push(loc ? `${msg.text()} (${loc})`.slice(0, 300) : msg.text().slice(0, 300));
    }
  });
  await p.goto(`${base}/plugins/orchestrator/home/projects`, { waitUntil: "commit", timeout: 120000 });
  const skip = p.getByRole("button", { name: "Skip setup" });
  const ready = p.locator("[data-reorder-open]").first();
  const winner = await Promise.any([
    ready.waitFor({ timeout: 90000 }).then(() => "ready"),
    skip.waitFor({ timeout: 90000 }).then(() => "skip"),
  ]);
  if (winner === "skip") {
    await skip.click();
    await ready.waitFor({ timeout: 90000 });
  }
  await p.locator("[data-move-row]").first().waitFor({ timeout: 60000 });
  await p.waitForTimeout(600);
  return { ctx, p };
}

const dialogSlugs = (p) =>
  p.locator("[data-reorder-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-reorder-row")));

const listSlugs = (p) =>
  p.locator("[data-move-row]").evaluateAll((els) => els.map((e) => e.getAttribute("data-move-row")));

const dialogGone = (p) =>
  p.locator("[data-reorder-dialog]").waitFor({ state: "detached", timeout: 15000 }).then(() => true, () => false);

async function openReorder(p, expectedKind) {
  await p.locator("[data-reorder-open]").first().click();
  const opened = await p.locator(`[data-reorder-dialog="${expectedKind}"]`).waitFor({ timeout: 15000 }).then(() => true, () => false);
  if (!opened) return false;
  await p.locator("[data-reorder-row]").first().waitFor({ timeout: 15000 });
  await p.waitForTimeout(650);
  return true;
}

async function resetOrder(p, expectedKind) {
  await openReorder(p, expectedKind);
  await p.locator('[data-reorder-preset="priority"]').click();
  await p.locator("[data-reorder-save]").click();
  await dialogGone(p);
  await p.waitForTimeout(400);
}

async function dragRowToTop(p, index, touch) {
  const list = p.locator("[data-reorder-list]");
  const row = p.locator("[data-reorder-row]").nth(index);
  await row.scrollIntoViewIfNeeded();
  await p.waitForTimeout(150);
  const handle = row.locator("[data-reorder-handle]");
  const hBox = await handle.boundingBox();
  const lBox = await list.boundingBox();
  if (!hBox || !lBox) throw new Error("missing drag handle or list bounding box");
  const startX = Math.round(hBox.x + hBox.width / 2);
  const startY = Math.round(hBox.y + hBox.height / 2);
  const endY = Math.round(lBox.y - 12);
  const steps = 18;

  if (touch) {
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: startX, y: startY, id: 1 }] });
    for (let i = 1; i <= steps; i++) {
      const y = Math.round(startY + ((endY - startY) * i) / steps);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: startX, y, id: 1 }] });
      await p.waitForTimeout(25);
    }
    await p.waitForTimeout(120);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  } else {
    await p.mouse.move(startX, startY);
    await p.mouse.down();
    for (let i = 1; i <= steps; i++) {
      const y = Math.round(startY + ((endY - startY) * i) / steps);
      await p.mouse.move(startX, y);
      await p.waitForTimeout(25);
    }
    await p.waitForTimeout(120);
    await p.mouse.up();
  }
  await p.waitForTimeout(250);
}

async function runWidth(cfg) {
  const { label, viewport, phone, expectedKind, shotPrefix } = cfg;
  const widthChecks = { label, width: viewport.width, phone, ok: true };
  const record = (name, ok, detail = {}) => {
    if (!ok) widthChecks.ok = false;
    return check(`${label}: ${name}`, ok, detail);
  };

  const { ctx, p } = await openPage(viewport, phone);
  await resetOrder(p, expectedKind);

  const initialList = await listSlugs(p);
  record(
    "shows all 15 active projects in main list (held/quiet/scoping stay in their sections)",
    initialList.length === SYNTHETIC_PROJECTS.length && EXCLUDED_PROJECTS.every((s) => !initialList.includes(s)),
    { count: initialList.length },
  );

  const openBtn = p.locator("[data-reorder-open]").first();
  if (phone) {
    const ob = await openBtn.boundingBox();
    record("Reorder trigger is >= 44px tall on phone", !!ob && ob.height >= 43.5, { height: ob?.height });
  }

  const opened = await openReorder(p, expectedKind);
  record(`opens ${expectedKind}`, opened);
  if (!opened) {
    await ctx.close();
    summary.push(widthChecks);
    return;
  }

  const shownInDialog = await dialogSlugs(p);
  const excludedAttr = await p.locator("[data-reorder-excluded]").getAttribute("data-reorder-excluded");
  record(
    "dialog lists 15 active projects and excludes held, quiet, and scoping",
    shownInDialog.length === SYNTHETIC_PROJECTS.length && EXCLUDED_PROJECTS.every((s) => !shownInDialog.includes(s)) && excludedAttr === "3",
    { count: shownInDialog.length, excludedAttr },
  );

  if (out && shotPrefix) {
    await p.screenshot({ path: join(out, `${shotPrefix}-dialog.png`) });
  }

  const sidewaysOpen = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  record("no sideways scroll with reorder open", !sidewaysOpen);

  const scrollInfo = await p.evaluate(() => {
    const el = document.querySelector("[data-reorder-list]");
    if (!el) return null;
    const before = el.scrollTop;
    el.scrollTop = 120;
    const after = el.scrollTop;
    el.scrollTop = before;
    return { scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, moved: after > before + 20 };
  });
  record("15-project list scrolls inside dialog/sheet", !!scrollInfo && scrollInfo.scrollHeight > scrollInfo.clientHeight + 20 && scrollInfo.moved, scrollInfo ?? {});

  if (phone) {
    const minTarget = await p.evaluate(() => {
      const dlg = document.querySelector("[data-reorder-dialog]");
      if (!dlg) return null;
      const btns = Array.from(dlg.querySelectorAll("button"));
      let minH = Infinity;
      let minIconW = Infinity;
      let worst = null;
      for (const b of btns) {
        const r = b.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) continue;
        if (r.height < minH) {
          minH = r.height;
          worst = { label: b.getAttribute("aria-label") || b.textContent?.trim(), w: Math.round(r.width), h: Math.round(r.height) };
        }
        if (b.hasAttribute("data-reorder-handle") || b.hasAttribute("data-reorder-up") || b.hasAttribute("data-reorder-down") || b.hasAttribute("data-reorder-close")) {
          if (r.width < minIconW) minIconW = r.width;
        }
      }
      return { minH: Math.round(minH * 10) / 10, minIconW: Math.round(minIconW * 10) / 10, worst };
    });
    record("phone targets >= 44px", !!minTarget && minTarget.minH >= 43.5 && minTarget.minIconW >= 43.5, minTarget ?? {});
  }

  // 1. Drag 12th project to 1st (mouse on desktop, touch on phone)
  const beforeDrag = await dialogSlugs(p);
  const slug12 = beforeDrag[11];
  await dragRowToTop(p, 11, phone);
  const afterDrag = await dialogSlugs(p);
  const customActive = await p.locator('[data-reorder-preset="custom"]').getAttribute("aria-pressed");
  record(
    `drag 12th to 1st (${phone ? "touch" : "mouse"}) switches to Custom`,
    afterDrag[0] === slug12 && customActive === "true",
    { slug12, first: afterDrag[0], customActive },
  );

  // 2. Move with Down and Up buttons
  const topSlug = afterDrag[0];
  await p.locator(`[data-reorder-down="${topSlug}"]`).click();
  const afterDown = await dialogSlugs(p);
  await p.locator(`[data-reorder-up="${topSlug}"]`).click();
  const afterUp = await dialogSlugs(p);
  record("up and down buttons move row", afterDown[1] === topSlug && afterUp[0] === topSlug, {
    afterDown1: afterDown[1],
    afterUp0: afterUp[0],
  });

  // 3. Move by keyboard on focused row
  const kbSlug = afterUp[2];
  const kbRow = p.locator(`[data-reorder-row="${kbSlug}"]`);
  await kbRow.scrollIntoViewIfNeeded();
  await kbRow.focus();
  await p.keyboard.press("ArrowUp");
  await p.waitForTimeout(100);
  const afterKeyUp = await dialogSlugs(p);
  await p.keyboard.press("ArrowDown");
  await p.waitForTimeout(100);
  const afterKeyDown = await dialogSlugs(p);
  record("keyboard moves focused row", afterKeyUp[1] === kbSlug && afterKeyDown[2] === kbSlug, {
    kbSlug,
    afterKeyUp1: afterKeyUp[1],
    afterKeyDown2: afterKeyDown[2],
  });

  // 4. Pick each preset and check against hard-coded expected orders
  for (const preset of ["needs_you", "recent", "priority", "alpha"]) {
    await p.locator(`[data-reorder-preset="${preset}"]`).click();
    await p.waitForTimeout(150);
    const got = await dialogSlugs(p);
    record(`preset ${preset} matches expected order`, sameOrder(got, expected[preset]), {
      first3Got: got.slice(0, 3),
      first3Exp: expected[preset].slice(0, 3),
    });
  }

  // 5. Switch to Custom via drag (12th -> 1st from alpha), Save, reload, verify Projects list
  const alphaOrder = await dialogSlugs(p);
  const savedFirst = alphaOrder[11];
  await dragRowToTop(p, 11, phone);
  const expectedSaved = await dialogSlugs(p);

  await p.locator("[data-reorder-save]").click();
  record("Save closes dialog/sheet", await dialogGone(p));

  const checkListMatches = async () => {
    await p
      .waitForFunction(
        (first) => document.querySelector("[data-move-row]")?.getAttribute("data-move-row") === first,
        expectedSaved[0],
        { timeout: 10000 },
      )
      .catch(() => {});
    const got = await listSlugs(p);
    return { ok: sameOrder(got, expectedSaved), detail: { first3Got: got.slice(0, 3), first3Exp: expectedSaved.slice(0, 3) } };
  };

  const afterSave = await checkListMatches();
  record("Projects list updates immediately after Save", afterSave.ok, afterSave.detail);

  await p.reload({ waitUntil: "commit", timeout: 120000 });
  await p.locator("[data-move-row]").first().waitFor({ timeout: 60000 });
  await p.waitForTimeout(600);
  const afterReload = await checkListMatches();
  record("Projects list preserves saved order after reload", afterReload.ok, { ...afterReload.detail, expectedFirst: savedFirst });

  if (out && shotPrefix) {
    await p.screenshot({ path: join(out, `${shotPrefix}-reordered.png`) });
  }

  // 6. Cancel via Cancel button, Esc, and outside click — verify nothing moved
  for (const way of ["Cancel button", "Escape", "outside click"]) {
    await openReorder(p, expectedKind);
    await p.locator('[data-reorder-preset="priority"]').click();
    await p.waitForTimeout(100);
    if (way === "Cancel button") {
      await p.locator("[data-reorder-cancel]").click();
    } else if (way === "Escape") {
      await p.keyboard.press("Escape");
    } else {
      await p.mouse.click(4, 4);
    }
    const closed = await dialogGone(p);
    await p.waitForTimeout(250);
    const still = await checkListMatches();
    record(`cancel by ${way} leaves order unchanged`, closed && still.ok, { closed, ...still.detail });
  }

  await ctx.close();
  summary.push(widthChecks);
}

async function run360SidewaysCheck() {
  const { ctx, p } = await openPage({ width: 360, height: 800 }, true);
  const swClosed = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  await openReorder(p, "sheet");
  const swOpen = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check("360 phone: no sideways scroll (closed & open)", !swClosed && !swOpen, { swClosed, swOpen });
  await ctx.close();
}

async function recordDragVideo() {
  if (!out) return;
  const tmpDir = join(out, ".video-tmp");
  mkdirSync(tmpDir, { recursive: true });
  const { ctx, p } = await openPage({ width: 1440, height: 900 }, false, tmpDir);
  await resetOrder(p, "dialog");
  await p.waitForTimeout(400);
  await openReorder(p, "dialog");
  await p.waitForTimeout(400);
  await dragRowToTop(p, 11, false);
  await p.waitForTimeout(500);
  await p.locator("[data-reorder-save]").click();
  await dialogGone(p);
  await p.waitForTimeout(900);
  const video = p.video();
  const videoPath = video ? await video.path() : null;
  await ctx.close();
  if (videoPath) {
    const dest = join(out, "drag-reorder-1440.webm");
    renameSync(videoPath, dest);
    check("recorded drag reorder video", true, { path: dest });
  }
}

try {
  await ensureOnboarded();
  await runWidth({ label: "1440", viewport: { width: 1440, height: 900 }, phone: false, expectedKind: "dialog", shotPrefix: "1440" });
  await runWidth({ label: "864", viewport: { width: 864, height: 900 }, phone: false, expectedKind: "dialog", shotPrefix: null });
  await runWidth({ label: "390", viewport: { width: 390, height: 844 }, phone: true, expectedKind: "sheet", shotPrefix: "390" });
  await runWidth({ label: "350", viewport: { width: 350, height: 740 }, phone: true, expectedKind: "sheet", shotPrefix: null });
  await run360SidewaysCheck();
  await recordDragVideo();
} catch (e) {
  check(`ran to completion (${e instanceof Error ? e.message.split("\n")[0] : String(e)})`, false);
}

await browser.close();
check("no page errors", pageErrors.length === 0, pageErrors.length ? { pageErrors: pageErrors.slice(0, 5) } : {});
const fromSetup = (e) => /^Failed to load resource/.test(e) && ((/\/status\b/.test(e) && !e.includes(base)) || /404 .*\/api\/v1\/(threads|hosts)\//.test(e));
const countedConsole = consoleErrors.filter((e) => !fromSetup(e));
check("no console errors", countedConsole.length === 0, {
  count: countedConsole.length,
  fromSetup: consoleErrors.length - countedConsole.length,
  ...(countedConsole.length ? { consoleErrors: [...new Set(countedConsole)].slice(0, 8) } : {}),
});
console.log(JSON.stringify({ summary, failed: failures.length, failures }));
process.exit(failures.length ? 1 : 0);
