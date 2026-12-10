// Projects page release gate, against a seeded isolated bb (it really sends messages there, so the live app is always
// refused, with no --live way past):
//   node test/e2e/projects-gate.mjs <base> [--slug <project with a live lead>] [--only scroll|perf|expand|clicks|sendfail] [--panel-width <px>] [--out <dir for frames>]
// scroll: every overlay (Talk to lead, a rail item, the rail's extra lists, ⌘K) opens and closes every way it can, and the
//   project list scrolls with each sheet open and after each close: by wheel in a 1440 and a 390 window, and by touch on a
//   390 phone (a touch screen that narrow gets bb's phone layout, which has no docked sheet).
// arming: answer buttons arm on the page, in a docked sheet and on the feed.
// perf, at 1440: 3 × 40 keys in the Talk to lead composer and in the ⌘K bar (pooled p95 under 50 ms each), the message
//   shown in the sheet under 300 ms after Send (the echo, or the transcript if it comes first), and no long task over
//   200 ms from 2 s before a send until 5 s after. Echo to transcript is reported, not enforced: the lead's session decides it.
//   Each run prints its numbers with the host's load average (and with --out writes them to perf.json). The release
//   judgement is the median of 5 runs, alternating main and the branch on the same database copy:
//   node test/e2e/perf-median.mjs --before <main perf.json…> --after <branch perf.json…>
// clicks: the owner's path three times in a row (open an ask's sheet from the rail, answer it, the list is back and the next
//   ask opens) at 1440 with a 280, 348 and 640 px panel, and from the list on a 390 and a 350 phone. Then, at 1440 and 864
//   and each panel width: 6 asks answered in a row by real clicks, one-click and from the sheet; after
//   each, the rail is drawn and not blank, and a rail ask, the sheet's close and Talk to lead still take a click. Then an
//   ask answered in another window while its sheet is open here closes the sheet and says so, and a thread's question
//   answered from its own sheet (read and answer stubbed in the page) does not. Needs open owner asks titled
//   "Gate ask" (test/e2e/seed-asks.mjs seeds them into the isolated bb's database copy before it starts).
// Exits 1 on any failure or page error.
import { mkdirSync, writeFileSync } from "node:fs";
import { loadavg } from "node:os";
import { checkBase } from "./live-guard.ts";
import { ARM_MS } from "../../app/gate.ts";
import { BUDGET, runFailures } from "./perf-budget.mjs";

// a write on a copy of the full live database can take seconds; the page shows "Sending…" meanwhile
const ANSWER_MS = 30000;
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const base = checkBase(argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")), false);
const only = flag("--only");
const out = flag("--out");
const panelWidthRaw = flag("--panel-width");
const panelWidth = panelWidthRaw !== undefined ? Number(panelWidthRaw) : null;
if (panelWidth !== null && (!Number.isFinite(panelWidth) || panelWidth <= 0)) {
  throw new Error(`invalid --panel-width: ${panelWidthRaw}`);
}
const panelWidths = panelWidth !== null ? [panelWidth] : [null, 280, 348, 640];
if (out) mkdirSync(out, { recursive: true });
const { chromium } = await import("playwright-core");

const failures = [];
const pageErrors = [];
const consoleErrors = [];
const onConsole = (m) => m.type() === "error" && consoleErrors.push(`${m.text().slice(0, 200)} @ ${m.location().url ?? ""}`);
const results = [];
const check = (name, ok, detail = {}) => {
  results.push({ name, ok, ...detail });
  if (!ok) failures.push(name);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ""}`);
};

const INIT = () => {
  window.__lt = [];
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries()) window.__lt.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: "longtask", buffered: true });
  } catch {}
  window.__frames = [];
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        window.__frames.push({ start: e.startTime, dur: e.duration, scripts: e.scripts.map((x) => `${String(x.invoker).slice(0, 60)}${x.sourceFunctionName ? "/" + x.sourceFunctionName : ""}:${Math.round(x.duration)}`) });
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {}
};

const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });
let slug = flag("--slug");

async function open(viewport, phone = false, pw = null, routes = null) {
  const ctx = await browser.newContext({ viewport, colorScheme: "dark", hasTouch: phone, isMobile: phone });
  // the isolated bb only: anything addressed elsewhere is dropped
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.abort()));
  if (routes) await routes(ctx);
  await ctx.addInitScript(INIT);
  if (!phone && pw !== null) {
    await ctx.addInitScript((w) => {
      try {
        localStorage.setItem("orchestrator.projects.rail.v1", JSON.stringify({ rail: w }));
      } catch {}
    }, pw);
  }
  const p = await ctx.newPage();
  p.setDefaultTimeout(30000);
  p.on("pageerror", (e) => pageErrors.push(e.message.slice(0, 300)));
  p.on("console", onConsole);
  await p.goto(`${base}/plugins/orchestrator/home/projects`, { waitUntil: "commit", timeout: 240000 });
  await p.locator("[data-talk]").first().waitFor({ timeout: 180000 });
  await p.waitForTimeout(3000);
  slug ??= await p.locator("[data-talk]").first().getAttribute("data-talk");
  return { ctx, p };
}

let frame = 0;
const shot = async (p, name) => {
  if (out) await p.screenshot({ path: `${out}/${String(++frame).padStart(2, "0")}-${name}.png` });
};

/** Scrolls the project list by wheel or touch from a point of it no overlay covers; true when it moved. */
async function listScrolls(p, touch) {
  const at = await p.evaluate(() => {
    let s = document.querySelector("[data-talk]");
    while (s && !(s.scrollHeight > s.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(s).overflowY))) s = s.parentElement;
    if (!s) return null;
    window.__listScroller = s;
    const r = s.getBoundingClientRect();
    const x = Math.round(r.left + Math.min(40, r.width / 4));
    const y = Math.round(r.top + r.height / 2);
    return { x, y, top: s.scrollTop, room: s.scrollHeight - s.clientHeight };
  });
  if (!at || at.room < 40) return { moved: false, why: "no scrollable project list" };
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
    await p.mouse.wheel(0, 300 * dir);
  }
  await p.waitForTimeout(400);
  const top = await p.evaluate(() => window.__listScroller.scrollTop);
  return { moved: Math.abs(top - at.top) > 20, from: Math.round(at.top), to: Math.round(top) };
}

const focusSheet = (p) => p.locator(".p-sheet .p-sheet-head").first().click({ position: { x: 4, y: 4 } });
const closeX = (p) => p.locator('.p-sheet [data-sheet-back], .p-sheet button[aria-label="Close"]').first().click();
const esc = async (p) => {
  await focusSheet(p);
  await p.keyboard.press("Escape");
};
const gone = (p, sel) => p.locator(sel).waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);

async function scrollChecks(label, viewport, touch, pw = null) {
  const { ctx, p } = await open(viewport, false, pw);
  const how = touch ? "touch" : "wheel";
  const verify = async (step) => {
    const r = await listScrolls(p, touch);
    await shot(p, `${label}-${step}`);
    check(`${label} ${how}: list scrolls ${step}`, r.moved, r);
  };
  await verify("at load");
  if (viewport.width >= 1000) {
    const geom = await p.evaluate(() => {
      const root = document.querySelector("[data-desktop-projects]");
      const rail = document.querySelector(".p-col-rail");
      return { rootW: root ? Math.round(root.getBoundingClientRect().width) : 0, railW: rail ? Math.round(rail.getBoundingClientRect().width) : 0 };
    });
    const targetW = pw ?? 348;
    const expected = Math.max(280, Math.min(640, Math.min(targetW, geom.rootW > 0 ? Math.floor(geom.rootW - 428) : 640)));
    check(`${label}: rail matches ${pw === null ? "default 348" : `width ${pw}`}`, Math.abs(geom.railW - expected) <= 2, { ...geom, expected });
  }

  const sheets = [
    { name: "talk", sel: "[data-talk-sheet]", open: () => p.locator(`[data-talk="${slug}"]`).click() },
    { name: "rail item", sel: "[data-ask-sheet]", open: async () => {
      const q = p.locator("[data-rail-needs] [data-ask-item] .p-rail-q").first();
      if (!(await q.count())) return false;
      await q.click();
    } },
    { name: "extra list", sel: "[data-extra-sheet]", open: async () => {
      const b = p.locator("[data-rail-needs] button").filter({ hasText: /deferred$|being triaged$|actions done$/ }).first();
      if (!(await b.count())) return false;
      await b.click();
    } },
  ];
  for (const s of sheets) {
    for (const [way, close] of [["X", closeX], ["Esc", esc]]) {
      if ((await s.open()) === false) {
        check(`${label}: the seed has a ${s.name} to open`, false);
        break;
      }
      await p.locator(s.sel).waitFor();
      if (viewport.width >= 1000 && way === "X") {
        const sw = await p.evaluate(() => {
          const rail = document.querySelector(".p-col-rail");
          const sheet = document.querySelector(".p-sheet");
          return { railW: rail ? Math.round(rail.getBoundingClientRect().width) : 0, sheetW: sheet ? Math.round(sheet.getBoundingClientRect().width) : 0 };
        });
        check(`${label}: ${s.name} sheet matches rail width`, Math.abs(sw.sheetW - sw.railW) <= 2, sw);
      }
      await verify(`with the ${s.name} sheet open`);
      await close(p);
      check(`${label}: ${s.name} sheet closes by ${way}`, await gone(p, s.sel));
      await verify(`after the ${s.name} sheet closed by ${way}`);
    }
  }

  await p.locator(`[data-talk="${slug}"]`).click();
  if (viewport.width >= 1000) {
    const other = await p.locator("[data-talk]").evaluateAll((els, slug) => els.map((e) => e.getAttribute("data-talk")).find((x) => x !== slug), slug);
    await p.locator(`[data-talk="${other}"]`).click();
    check(`${label}: with a sheet open, another card's Talk to lead still answers`, await p.locator(`[data-talk-sheet="${other}"]`).waitFor({ timeout: 5000 }).then(() => true, () => false));
    await p.locator(`[data-talk="${slug}"]`).click();
  }
  const box = p.locator("[data-talk-sheet] [data-composer] textarea");
  await box.click();
  await p.keyboard.type(`gate ${label} send`);
  await p.locator("[data-talk-sheet] [data-direct-send]").click();
  await p.waitForTimeout(800);
  await verify("after Send in the talk sheet");
  await closeX(p);

  const openCmd = async () => {
    await p.locator("[data-desktop-projects] h1").first().click();
    await p.keyboard.press("Control+k");
    await p.locator("[data-tell-lead-dialog]").waitFor();
  };
  const cmdWays = [
    ["Esc", () => p.keyboard.press("Escape")],
    ["an outside click", () => p.mouse.click(5, Math.round(viewport.height / 2))],
    ["Send", async () => {
      await p.keyboard.type(slug);
      await p.waitForTimeout(300);
      await p.keyboard.press("Enter");
      await p.locator("[data-tell-lead-compose] textarea").waitFor();
      await p.keyboard.type(`gate ${label} tell`);
      await p.keyboard.press("Enter");
    }],
  ];
  for (const [way, close] of cmdWays) {
    await openCmd();
    await close();
    check(`${label}: ⌘K closes by ${way}`, await gone(p, "[data-tell-lead-dialog]"));
    await p.waitForTimeout(600);
    await verify(`after ⌘K closed by ${way}`);
    if (await p.locator(".p-sheet").count()) await closeX(p);
  }
  await ctx.close();
}

/** Below 860px the Needs rows share the scroller a sheet covers: J/K must reach them with no sheet, and never under one. */
async function keyChecks() {
  const { ctx, p } = await open({ width: 800, height: 900 });
  const onRow = () => p.evaluate(() => {
    const r = document.activeElement?.closest("[data-key-row]");
    return r ? { row: r.getAttribute("data-key-row"), inSheet: !!r.closest(".p-sheet"), inRail: !!r.closest(".p-col-rail"), inMain: !!r.closest(".p-col-main") } : null;
  });
  const isWide = () => p.locator("[data-desktop-projects][data-wide]").count().then((n) => n > 0);
  check("800: starts in narrow layout (not [data-wide])", !(await isWide()));
  await p.locator("[data-desktop-projects] h1").first().click();
  await p.keyboard.press("j");
  await p.waitForTimeout(200);
  check("800: with no sheet open, J reaches a Needs row", !!(await onRow()), { focused: await onRow() });
  const q = p.locator("[data-rail-needs] [data-ask-item] .p-rail-q").first();
  if (await q.count()) {
    await q.click();
    await p.locator("[data-ask-sheet]").waitFor();
    await focusSheet(p);
    for (let i = 0; i < 3; i++) {
      await p.keyboard.press("j");
      await p.waitForTimeout(150);
    }
    const at = await onRow();
    check("800: with a sheet open, J/K never land on a row under it", !at || at.inSheet, { focused: at });

    // Crossing the 860px wide/narrow breakpoint while a sheet is open must keep keys out of the underlying rows.
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.locator("[data-desktop-projects][data-wide]").waitFor({ timeout: 5000 });
    check("800->1440: entered wide layout ([data-wide] and inert rail)", (await isWide()) && (await p.locator(".p-col-rail[inert]").count()) > 0);
    await focusSheet(p);
    for (let i = 0; i < 3; i++) {
      await p.keyboard.press("j");
      await p.waitForTimeout(150);
    }
    const atWide = await onRow();
    check("800->1440: with a sheet open, J/K stay inside the sheet (never rail or main)", !atWide || (atWide.inSheet && !atWide.inRail && !atWide.inMain), { focused: atWide });

    await p.setViewportSize({ width: 800, height: 900 });
    await p.locator("[data-desktop-projects][data-wide]").waitFor({ state: "detached", timeout: 5000 });
    check("1440->800: returned to narrow layout (not [data-wide] and [data-keys-off])", !(await isWide()) && (await p.locator(".p-scroll[data-keys-off]").count()) > 0);
    await focusSheet(p);
    for (let i = 0; i < 3; i++) {
      await p.keyboard.press("j");
      await p.waitForTimeout(150);
    }
    const atBack = await onRow();
    check("1440->800: with a sheet open, J/K never land on a row under it", !atBack || atBack.inSheet, { focused: atBack });
    await closeX(p);

    // Also check a sheet with no key rows of its own (Talk to lead): J must reach nothing across wide and narrow.
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.locator("[data-desktop-projects][data-wide]").waitFor({ timeout: 5000 });
    await p.locator(`[data-talk="${slug}"]`).click();
    await p.locator("[data-talk-sheet]").waitFor();
    await focusSheet(p);
    for (let i = 0; i < 3; i++) {
      await p.keyboard.press("j");
      await p.waitForTimeout(150);
    }
    const atTalkWide = await onRow();
    check("1440 talk sheet: J never reaches an underlying row", atTalkWide === null, { focused: atTalkWide });

    await p.setViewportSize({ width: 800, height: 900 });
    await p.locator("[data-desktop-projects][data-wide]").waitFor({ state: "detached", timeout: 5000 });
    await focusSheet(p);
    for (let i = 0; i < 3; i++) {
      await p.keyboard.press("j");
      await p.waitForTimeout(150);
    }
    const atTalkNarrow = await onRow();
    check("1440->800 talk sheet: J never reaches an underlying row", atTalkNarrow === null, { focused: atTalkNarrow });
  } else check("800: the seed has a rail item to open", false);
  await ctx.close();
}

/** The rail's state: whether it shows and holds rows (or says nothing is waiting), and what covers it. */
const railState = (p) =>
  p.evaluate(() => {
    const needs = document.querySelector("[data-rail-needs]");
    const col = needs?.closest(".p-col-rail");
    const seen = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest("[inert]");
    const sheet = document.querySelector(".p-sheet");
    return {
      shown: seen(needs),
      rows: needs ? needs.querySelectorAll("[data-owner-row]").length : 0,
      empty: !!needs && /Nothing waiting on you|Nothing needs you/.test(needs.textContent ?? ""),
      inert: !!col?.hasAttribute("inert"),
      sheet: sheet ? { kind: sheet.getAttribute("data-ask-sheet") !== null ? "ask" : sheet.getAttribute("data-talk-sheet") !== null ? "talk" : "other", text: (sheet.textContent ?? "").trim().length } : null,
    };
  });
const notBlank = (r) => (r.shown && (r.rows > 0 || r.empty)) || (r.sheet !== null && r.sheet.text > 0);
const gateAsks = (p) => p.locator("[data-rail-needs] [data-owner-row]").filter({ hasText: "Gate ask" });

/** After an answer: nothing blank, and the rail, a sheet's close and Talk to lead each do what a click asks. */
async function stillClicks(p, tag) {
  const r = await railState(p);
  check(`${tag}: the panel is not blank`, notBlank(r) && r.sheet === null && r.shown, r);
  if (!r.shown) return false;
  const q = p.locator("[data-rail-needs] [data-owner-row] .p-rail-q").first();
  if (await q.count()) {
    await q.click({ timeout: 3000 }).catch(() => {});
    const opened = await p.locator("[data-ask-sheet]").waitFor({ timeout: 3000 }).then(() => true, () => false);
    check(`${tag}: a rail ask opens its sheet`, opened);
    if (opened) {
      await closeX(p).catch(() => {});
      check(`${tag}: the sheet's X closes it`, await gone(p, "[data-ask-sheet]"));
    }
  }
  await p.locator(`[data-talk="${slug}"]`).click({ timeout: 3000 }).catch(() => {});
  const talk = await p.locator("[data-talk-sheet]").waitFor({ timeout: 3000 }).then(() => true, () => false);
  check(`${tag}: Talk to lead opens its sheet`, talk);
  if (talk) {
    await closeX(p).catch(() => {});
    check(`${tag}: Talk to lead's X closes it`, await gone(p, "[data-talk-sheet]"));
  }
  return true;
}

/** One ask answered by a real click: from the rail (one click) or from its sheet; true once it has left the rail. */
/** As the owner clicks: scroll to it, take a second to read, then click. A scroll that disarmed it must have re-armed it by then. */
async function userClick(p, loc) {
  await loc.scrollIntoViewIfNeeded();
  await p.waitForTimeout(1000);
  await loc.click();
}

async function answerOne(p, viaSheet) {
  const rows = gateAsks(p);
  // a narrow rail shows only its first three asks, which may all be of the other kind
  const kind = viaSheet ? rows.filter({ hasNot: p.locator('[data-option][data-armed="true"]') }) : rows.filter({ has: p.locator('[data-option][data-armed="true"]') });
  if (!(await kind.count())) await p.locator("[data-rail-needs] .p-flink").filter({ hasText: /more/ }).first().click({ timeout: 3000 }).catch(() => {});
  const n = await rows.count();
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    const id = await row.getAttribute("data-owner-row");
    const quick = row.locator('[data-option][data-armed="true"]');
    if (!viaSheet && !(await quick.count())) continue;
    if (viaSheet) {
      await row.locator(".p-rail-q").click();
      const sheet = p.locator(`[data-ask-sheet="${id}"]`);
      if (!(await sheet.waitFor({ timeout: 3000 }).then(() => true, () => false))) return { id, ok: false, why: "no sheet" };
      const opt = sheet.locator('[data-option][data-armed="true"]').first();
      if (!(await opt.waitFor({ timeout: 3000 }).then(() => true, () => false))) return { id, ok: false, why: "no armed option in the sheet" };
      await userClick(p, opt);
    } else await userClick(p, quick.first());
    const left = await p
      .waitForFunction((id) => !document.querySelector(`[data-rail-needs] [data-owner-row="${CSS.escape(id)}"]`) && !document.querySelector(`[data-ask-sheet="${CSS.escape(id)}"]`), id, { timeout: ANSWER_MS })
      .then(() => true, () => false);
    await p.waitForTimeout(700);
    return { id, ok: left, why: left ? null : "still there after 30 s" };
  }
  return { id: null, ok: false, why: "no Gate ask to answer this way" };
}

/** The right panel's other ways out of a sheet (Esc, ⌘K's bar, Defer then Bring back) each leave the rail live. */
async function pathChecks(label, viewport) {
  const { p } = await open(viewport, false, null);
  const openAsk = async () => {
    const row = gateAsks(p).first();
    const id = await row.getAttribute("data-owner-row");
    await row.locator(".p-rail-q").click();
    const sheet = p.locator(`[data-ask-sheet="${id}"]`);
    await sheet.waitFor({ timeout: 3000 });
    return { id, sheet };
  };
  const esc = await openAsk();
  await p.keyboard.press("Escape");
  check(`${label} Esc: closes the sheet`, await gone(p, "[data-ask-sheet]"));
  const escFocus = await p
    .waitForFunction((id) => document.activeElement?.closest("[data-owner-row]")?.getAttribute("data-owner-row") === id, esc.id, { timeout: 3000 })
    .then(() => true, () => false);
  check(`${label} Esc: focus is back on the ask's row`, escFocus, { id: esc.id, at: await p.evaluate(() => document.activeElement?.tagName ?? null) });
  await shot(p, `paths-${label}-esc`);
  await stillClicks(p, `${label} after Esc`);

  await p.keyboard.press("Control+k");
  const bar = await p.locator("[data-tell-lead-dialog]").first().waitFor({ timeout: 3000 }).then(() => true, () => false);
  check(`${label} ⌘K: opens the bar`, bar);
  await shot(p, `paths-${label}-cmdk`);
  await p.keyboard.press("Escape");
  check(`${label} ⌘K: Esc closes the bar`, await gone(p, "[data-tell-lead-dialog]"));
  await stillClicks(p, `${label} after ⌘K`);

  const d = await openAsk();
  await userClick(p, d.sheet.locator("[data-defer]").first());
  const preset = p.locator("[data-preset]").first();
  const menu = await preset.waitFor({ timeout: 3000 }).then(() => true, () => false);
  check(`${label} Defer: the menu opens`, menu);
  if (menu) await preset.click();
  const deferred = await p.waitForFunction((id) => !document.querySelector(`[data-ask-sheet="${CSS.escape(id)}"]`) && !document.querySelector(`[data-rail-needs] [data-owner-row="${CSS.escape(id)}"]`), d.id, { timeout: ANSWER_MS }).then(() => true, () => false);
  await p.waitForTimeout(700);
  await shot(p, `paths-${label}-deferred`);
  check(`${label} Defer: the ask leaves the rail and its sheet closes`, deferred, { id: d.id });
  await stillClicks(p, `${label} after Defer`);
  await p.locator("[data-rail-needs] .p-flink").filter({ hasText: /deferred/ }).first().click();
  const list = p.locator('[data-extra-sheet="deferred"]');
  const listed = await list.waitFor({ timeout: 3000 }).then(() => true, () => false);
  check(`${label} Bring back: the deferred list opens`, listed);
  if (listed) {
    const card = list.locator(`[data-card="${d.id}"]`);
    await userClick(p, card.getByRole("button", { name: "Bring back" }));
    const back = await card.waitFor({ state: "detached", timeout: ANSWER_MS }).then(() => true, () => false);
    await p.waitForTimeout(700);
    await shot(p, `paths-${label}-brought-back`);
    const r = await railState(p);
    const emptied = r.sheet === null || (await list.locator("[data-card]").count()) > 0;
    check(`${label} Bring back: the ask leaves the deferred list, and an emptied list closes onto a live rail`, back && notBlank(r) && emptied && (r.sheet !== null || r.shown), { back, ...r });
    if (await list.count()) {
      await closeX(p).catch(() => {});
      check(`${label} Bring back: the deferred list's X closes it`, await gone(p, "[data-extra-sheet]"));
    }
    await stillClicks(p, `${label} after Bring back`);
  }
  await p.context().close();
}

/** The owner's path: open a rail ask's sheet, answer it, and the list is back with the next ask, which a click opens. Three in a row. */
async function sheetPathChecks(label, viewport, pw) {
  const { ctx, p } = await open(viewport, false, pw);
  const openNext = async (tag) => {
    const row = gateAsks(p).first();
    const visible = await row.isVisible().catch(() => false);
    const id = visible ? await row.getAttribute("data-owner-row") : null;
    if (id) await userClick(p, row.locator(".p-rail-q"));
    const opened = !!id && (await p.locator(`[data-ask-sheet="${id}"]`).waitFor({ timeout: 3000 }).then(() => true, () => false));
    check(`${tag}: the next ask is on the list and a click opens it`, opened, { id, visible });
    return opened ? id : null;
  };
  let id = await openNext(`${label} path start`);
  for (let i = 1; i <= 3 && id; i++) {
    const tag = `${label} path ${i}`;
    await userClick(p, p.locator(`[data-ask-sheet="${id}"] [data-option][data-armed="true"]`).first());
    const left = await p
      .waitForFunction((id) => !document.querySelector(`[data-rail-needs] [data-owner-row="${CSS.escape(id)}"]`) && !document.querySelector(`[data-ask-sheet="${CSS.escape(id)}"]`), id, { timeout: ANSWER_MS })
      .then(() => true, () => false);
    await p.waitForTimeout(700);
    await shot(p, `path-${label}-${i}`);
    const r = await railState(p);
    check(`${tag}: answered, and the list is drawn, not blank, covered or inert`, left && r.shown && !r.inert && r.sheet === null && notBlank(r), { left, ...r });
    id = await openNext(tag);
  }
  await ctx.close();
}

/** The same on a phone: an ask's step opens from the list, an answer returns to the list, and the next ask opens. */
async function phonePathChecks(width) {
  const { ctx, p } = await open({ width, height: 844 }, true);
  const asks = p.locator("[data-rail-needs] [data-ask-item]").filter({ hasText: "Gate ask" });
  const tap = async (loc) => {
    await loc.scrollIntoViewIfNeeded();
    await p.waitForTimeout(600);
    await loc.tap();
  };
  const openNext = async (tag) => {
    const row = asks.first();
    const id = (await row.count()) ? await row.getAttribute("data-ask-item") : null;
    if (id) await tap(row.locator(".p-rail-q").first());
    const opened = !!id && (await p.locator(`[data-ask-sheet="${id}"]`).first().waitFor({ timeout: 5000 }).then(() => true, () => false));
    check(`${tag}: the next ask is in Needs a word and a tap opens its sheet`, opened, { id });
    return opened ? id : null;
  };
  let id = await openNext(`${width} phone path start`);
  for (let i = 1; i <= 3 && id; i++) {
    const tag = `${width} phone path ${i}`;
    await tap(p.locator(`[data-ask-sheet="${id}"] [data-option][data-armed="true"]`).first());
    const closed = await p.locator(`[data-ask-sheet="${id}"]`).waitFor({ state: "detached", timeout: ANSWER_MS }).then(() => true, () => false);
    await p.waitForTimeout(700);
    await shot(p, `path-${width}-phone-${i}`);
    const gone = await p.locator(`[data-rail-needs] [data-ask-item="${id}"]`).waitFor({ state: "detached", timeout: ANSWER_MS }).then(() => true, () => false);
    const drawn = await p.evaluate(() => {
      const list = document.querySelector("[data-desktop-projects]");
      return !!list && list.getClientRects().length > 0 && getComputedStyle(list).visibility !== "hidden" && !list.closest("[inert]") && (list.textContent ?? "").trim().length > 0;
    });
    check(`${tag}: answered, and the list is back, drawn and not blank`, closed && gone && drawn, { closed, gone, drawn });
    id = await openNext(tag);
  }
  await ctx.close();
}

/** A thread's question, answered from its rail sheet, closes onto a live rail and never says it was handled elsewhere. */
async function questionChecks(label, viewport, pw) {
  const ix = {
    id: "ix-gate",
    threadId: "thr_gate",
    address: `lead:${slug}`,
    title: "Gate question: ship it?",
    kind: "user_question",
    since: new Date(Date.now() - 400 * 86_400_000).toISOString(),
    questions: [{ id: "q1", prompt: "Gate question: ship it?", shortLabel: null, allowFreeText: false, multiSelect: false, required: true, options: [{ label: "Ship", value: "ship", description: null }, { label: "Hold", value: "hold", description: null }] }],
  };
  let injected = false;
  let answered = false;
  const { ctx, p } = await open(viewport, false, pw, async (c) => {
    // the isolated bb has no thread waiting on a question: the read gets one, until it is answered
    await c.route("**/rpc/needsYou", async (r) => {
      const res = await r.fetch();
      const json = await res.json();
      for (const o of [json, json?.result, json?.data]) {
        if (!answered && o && Array.isArray(o.interactions)) {
          o.interactions = [...o.interactions, ix];
          injected = true;
          break;
        }
      }
      await r.fulfill({ response: res, json });
    });
    // there is no such thread: the answer is taken here and goes nowhere
    await c.route("**/interactions/answer", async (r) => {
      answered = true;
      await r.fulfill({ json: { ok: true, result: null } });
    });
  });
  const id = `${ix.threadId}/${ix.id}`;
  const row = p.locator(`[data-rail-needs] [data-owner-row="${id}"]`);
  // the rail groups asks by project and opens only the most urgent group
  const group = p.locator(`[data-needs-group="${slug}"]`);
  if ((await group.waitFor({ timeout: 10000 }).then(() => true, () => false)) && (await group.getAttribute("data-open")) !== "true")
    await userClick(p, group.locator(`[data-needs-group-trigger="${slug}"]`));
  const more = group.locator(`[data-group-more="${slug}"]`);
  if (!(await row.count()) && (await more.count())) await userClick(p, more);
  const listed = await row.waitFor({ timeout: 10000 }).then(() => true, () => false);
  check(`${label} question: on the rail`, injected && listed, { injected, listed });
  if (listed) {
    await userClick(p, row.locator(".p-rail-q"));
    const sheet = p.locator(`[data-ask-sheet="${id}"]`);
    const opened = await sheet.waitFor({ timeout: 5000 }).then(() => true, () => false);
    check(`${label} question: a click opens its sheet`, opened);
    if (opened) {
      await userClick(p, sheet.locator('[data-ix-option][data-armed="true"]').first());
      const closed = await sheet.waitFor({ state: "detached", timeout: ANSWER_MS }).then(() => true, () => false);
      await p.waitForTimeout(700);
      await shot(p, `question-${label}`);
      const said = await p.locator("[data-key-note]").filter({ hasText: /already handled/i }).count();
      const r = await railState(p);
      check(`${label} question: answered from its sheet, it closes onto a live rail without "already handled elsewhere"`, answered && closed && said === 0 && r.shown && !r.inert, { answered, closed, said, ...r });
    }
  }
  await ctx.close();
}

async function clickChecks(label, viewport, pw) {
  const { ctx, p } = await open(viewport, false, pw);
  const have = await gateAsks(p).count();
  check(`${label}: the seed has Gate asks on the rail`, have > 0, { have });
  for (let i = 0; i < 6; i++) {
    const viaSheet = i % 2 === 1;
    const a = await answerOne(p, viaSheet);
    const tag = `${label} answer ${i + 1} (${viaSheet ? "sheet" : "one click"})`;
    await shot(p, `clicks-${label}-${i + 1}`);
    check(`${tag}: answered and gone from the rail`, a.ok, a);
    const focus = await p.evaluate(() => {
      const el = document.activeElement;
      return { onRow: !!el?.closest("[data-rail-needs] [data-owner-row]"), rows: document.querySelectorAll("[data-rail-needs] [data-owner-row]").length, at: el ? `${el.tagName}.${el.className}`.slice(0, 80) : null };
    });
    check(`${tag}: focus lands on the next ask`, focus.onRow || focus.rows === 0, focus);
    if (!(await stillClicks(p, tag))) break;
  }
  const row = gateAsks(p).first();
  if (await row.count()) {
    const id = await row.getAttribute("data-owner-row");
    await row.locator(".p-rail-q").click();
    const openHere = await p.locator(`[data-ask-sheet="${id}"]`).waitFor({ timeout: 3000 }).then(() => true, () => false);
    // the note shows for 2.5 s, and the other window can take longer than that to see its own answer through
    await p.evaluate(() => {
      window.__said = false;
      const mo = new MutationObserver(() => {
        if (/already handled/i.test(document.querySelector("[data-key-note]")?.textContent ?? "")) {
          window.__said = true;
          mo.disconnect();
        }
      });
      mo.observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    const other = await ctx.newPage();
    other.on("pageerror", (e) => pageErrors.push(e.message.slice(0, 300)));
    other.on("console", onConsole);
    await other.goto(`${base}/plugins/orchestrator/home/projects`, { waitUntil: "commit" });
    const there = other.locator(`[data-rail-needs] [data-owner-row="${id}"]`);
    await there.waitFor({ timeout: 60000 });
    await there.locator(".p-rail-q").click();
    const opt = other.locator(`[data-ask-sheet="${id}"] [data-option][data-armed="true"]`).first();
    await opt.waitFor({ timeout: 5000 });
    await userClick(other, opt);
    await other.waitForFunction((id) => !document.querySelector(`[data-rail-needs] [data-owner-row="${CSS.escape(id)}"]`), id, { timeout: ANSWER_MS }).catch(() => {});
    await other.close();
    await p.bringToFront();
    const closed = await p.locator(`[data-ask-sheet="${id}"]`).waitFor({ state: "detached", timeout: 20000 }).then(() => true, () => false);
    const said = closed && (await p.evaluate(() => window.__said));
    await shot(p, `clicks-${label}-elsewhere`);
    check(`${label}: an ask answered elsewhere while open closes its sheet and says so`, openHere && closed && said, { openHere, closed, said });
    await stillClicks(p, `${label} after the ask left`);
  } else check(`${label}: a Gate ask is left for the answered-elsewhere check`, false);
  await ctx.close();
}

/**
 * Arming in a real page: an answer button turns armed once its card has sat still, on the page and in a docked sheet
 * (its own root), and on the feed, another page that arms its cards.
 */
async function armChecks() {
  const { ctx, p } = await open({ width: 1440, height: 900 }, false);
  // an answer button must be there: none at all is a failure, never a pass
  const armsWithin = async (scope, ms = 2500) => {
    const found = await p.locator(`${scope} [data-armed]`).first().waitFor({ timeout: 10000 }).then(() => true, () => false);
    const armed = found && (await p.locator(`${scope} [data-armed="true"]`).first().waitFor({ timeout: ms }).then(() => true, () => false));
    return { found, armed };
  };
  const rail = await armsWithin("[data-rail-needs]");
  check("arming: the rail's answer buttons arm", rail.armed, rail);
  const q = p.locator("[data-rail-needs] [data-ask-item] .p-rail-q").first();
  const asked = await q.waitFor({ timeout: 10000 }).then(() => true, () => false);
  check("arming: the rail has an ask to open in a sheet", asked);
  if (asked) {
    // timed in the page: on a busy page the card may already have sat still long enough when a later read comes back
    await p.evaluate(() => {
      const t = (window.__armTimes = { shown: null, armed: null });
      const mo = new MutationObserver(() => {
        const now = performance.now();
        if (t.shown === null && document.querySelector("[data-ask-sheet]")) t.shown = now;
        if (t.shown !== null && t.armed === null && document.querySelector('[data-ask-sheet] [data-armed="true"]')) t.armed = now;
        if (t.armed !== null) mo.disconnect();
      });
      mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-armed"] });
    });
    await q.click();
    await p.locator("[data-ask-sheet]").waitFor();
    const armed = await armsWithin("[data-ask-sheet]");
    const t = await p.evaluate(() => window.__armTimes);
    const gap = t.shown !== null && t.armed !== null ? Math.round(t.armed - t.shown) : null;
    check(`arming: a sheet's card arms only after sitting still ${ARM_MS} ms`, armed.armed && gap !== null && gap >= ARM_MS - 20, { ...armed, gap });
  }
  await p.goto(`${base}/plugins/orchestrator/home/feed`, { waitUntil: "commit" });
  await p.locator("[data-orch]").first().waitFor({ timeout: 60000 });
  await p.waitForTimeout(3000);
  const feed = await armsWithin("[data-orch]");
  check("arming: the feed's answer buttons arm", feed.armed, feed);
  await ctx.close();
}

/** Keydown to the next frame, per key, typing the text `passes` times into the field (cleared between), pooled. */
async function keyCost(p, field, text, passes = 3) {
  await p.evaluate(() => {
    window.__keys = [];
    window.__kd = () => {
      const t0 = performance.now();
      requestAnimationFrame(() => setTimeout(() => window.__keys.push(performance.now() - t0), 0));
    };
    document.addEventListener("keydown", window.__kd, true);
  });
  for (let i = 0; i < passes; i++) {
    if (i) {
      await p.evaluate(() => document.removeEventListener("keydown", window.__kd, true));
      await field.fill("");
      await p.waitForTimeout(300);
      await p.evaluate(() => document.addEventListener("keydown", window.__kd, true));
    }
    for (const ch of text) {
      await p.keyboard.type(ch);
      await p.waitForTimeout(80);
    }
    await p.waitForTimeout(300);
  }
  const k = await p.evaluate(() => {
    document.removeEventListener("keydown", window.__kd, true);
    return window.__keys.slice().sort((a, b) => a - b);
  });
  return { keys: k.length, median: Math.round(k[Math.floor(k.length / 2)]), p95: Math.round(k[Math.min(k.length - 1, Math.floor(k.length * 0.95))]) };
}

/**
 * A send's failure and a double send, in a real page; the message POST is answered here, never by a server, when it
 * fails. A ⌘K send whose sheet closed before it failed keeps its words and says it failed when the sheet opens again;
 * a double click on Send, or Enter pressed twice, posts once and leaves no "not sent" and no sent words behind.
 */
let injected500 = false;
async function sendFailChecks() {
  const isMessage = (r) => r.request().method() === "POST" && new URL(r.request().url()).pathname.endsWith("/projects/message");
  {
    let release;
    const held = new Promise((res) => (release = res));
    const { ctx, p } = await open({ width: 1440, height: 900 }, false, null, (c) =>
      c.route((u) => u.pathname.endsWith("/projects/message"), async (r) => {
        if (!isMessage(r)) return r.continue();
        await held;
        await r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "gate: refused on purpose" }) });
      }),
    );
    const t = `gate fail ${Date.now().toString(36)} keep these words`;
    await p.locator("[data-desktop-projects] h1").first().click();
    await p.keyboard.press("Control+k");
    await p.locator("[data-tell-lead-dialog]").waitFor();
    await p.keyboard.type(slug);
    await p.waitForTimeout(300);
    await p.keyboard.press("Enter");
    const field = p.locator("[data-tell-lead-compose] textarea");
    await field.waitFor();
    await field.fill(t);
    await p.keyboard.press("Enter");
    await p.locator("[data-talk-sheet]").waitFor();
    await p.locator('[data-talk-sheet] [data-sheet-back], [data-talk-sheet] button[aria-label="Close"]').first().click();
    const closed = await p.locator("[data-talk-sheet]").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);
    check("send fails after its sheet closed: the sheet closes with the send in flight", closed);
    injected500 = true;
    release();
    await p.waitForTimeout(1500);
    await p.locator(`[data-talk="${slug}"]`).first().click();
    const echo = p.locator(`[data-talk-sheet] [data-direct-echo="${slug}"]`);
    await echo.waitFor({ state: "attached" });
    const failed = (await echo.getAttribute("data-echo-state")) === "failed" && (await echo.isVisible()) && ((await echo.textContent()) ?? "").includes(t);
    const box = p.locator("[data-talk-sheet] [data-composer] textarea");
    const words = (await box.inputValue().catch(() => "")) === t;
    check("send fails after its sheet closed: reopened, the sheet says it wasn't sent, and the words are in the composer", failed && words, { failed, words, echo: ((await echo.textContent()) ?? "").slice(0, 120) });
    await shot(p, "send-failed-reopened");
    await ctx.close();
  }
  for (const how of ["composer double click", "⌘K Enter twice"]) {
    let posts = 0;
    const { ctx, p } = await open({ width: 1440, height: 900 }, false, null, (c) =>
      c.route((u) => u.pathname.endsWith("/projects/message"), (r) => {
        if (isMessage(r)) posts++;
        return r.continue();
      }),
    );
    const t = `gate twice ${Date.now().toString(36)} ship it`;
    await p.evaluate(() => {
      window.__states = [];
      new MutationObserver(() => {
        const s = document.querySelector("[data-talk-sheet] [data-direct-echo]")?.getAttribute("data-echo-state");
        if (s && window.__states.at(-1) !== s) window.__states.push(s);
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-echo-state"] });
    });
    if (how === "composer double click") {
      await p.locator(`[data-talk="${slug}"]`).first().click();
      const box = p.locator("[data-talk-sheet] [data-composer] textarea");
      await box.waitFor();
      await box.fill(t);
      // both in one task: the second lands before React draws the first's lock
      await p.locator("[data-talk-sheet] [data-direct-send]").evaluate((b) => {
        b.click();
        b.click();
      });
    } else {
      await p.locator("[data-desktop-projects] h1").first().click();
      await p.keyboard.press("Control+k");
      await p.locator("[data-tell-lead-dialog]").waitFor();
      await p.keyboard.type(slug);
      await p.waitForTimeout(300);
      await p.keyboard.press("Enter");
      const field = p.locator("[data-tell-lead-compose] textarea");
      await field.waitFor();
      await field.fill(t);
      await field.evaluate((f) => {
        for (let i = 0; i < 2; i++) f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
    }
    await p.waitForTimeout(4000);
    const states = await p.evaluate(() => window.__states);
    const left = await p.locator("[data-talk-sheet] [data-composer] textarea").inputValue().catch(() => null);
    check(`${how}: one message posted, no "not sent", the composer empty`, posts === 1 && !states.includes("failed") && left === "", { posts, states, left });
    await ctx.close();
  }
}

/**
 * From Send until the words show in the talk sheet outside its text box and outside anything hidden: first in the echo,
 * then in the transcript; the long tasks from 2 s before to 5 s after.
 */
async function sendCost(p, text, send) {
  await p.waitForTimeout(2000);
  await p.evaluate((text) => {
    window.__sent = null;
    window.__echo = null;
    window.__log = null;
    const look = () => {
      if (window.__sent === null || (window.__echo !== null && window.__log !== null)) return;
      const sheet = document.querySelector("[data-talk-sheet]");
      if (!sheet) return;
      const w = document.createTreeWalker(sheet, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const el = n.parentElement;
        if (!el || el.closest("textarea,input,[hidden]") || !n.data.includes(text)) continue;
        if (el.closest("[data-direct-echo]")) window.__echo ??= performance.now();
        else window.__log ??= performance.now();
      }
    };
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
    const mark = () => {
      window.__sent ??= performance.now();
    };
    document.addEventListener("click", (e) => e.target instanceof Element && e.target.closest("[data-direct-send]") && mark(), true);
    document.addEventListener("keydown", (e) => e.key === "Enter" && mark(), true);
  }, text);
  await send();
  await p.waitForTimeout(5000);
  const timing = await p.evaluate(() => {
    const t = window.__sent;
    const win = window.__lt.filter((e) => e.start + e.dur >= t - 2000 && e.start <= t + 5000);
    const ms = (at) => (at === null ? null : Math.round(at - t));
    const shown = [window.__echo, window.__log].filter((x) => x !== null);
    return {
      shownMs: shown.length ? ms(Math.min(...shown)) : null,
      echoMs: ms(window.__echo),
      transcriptMs: ms(window.__log),
      echoToTranscriptMs: window.__echo !== null && window.__log !== null ? Math.round(window.__log - window.__echo) : null,
      longestTaskMs: Math.round(Math.max(0, ...win.map((e) => e.dur))),
      blockedMs: Math.round(win.reduce((a, e) => a + Math.max(0, e.dur - 50), 0)),
      // what the longest frame in the window ran, so a failure names its cause
      longestFrame: window.__frames.filter((f) => f.start + f.dur >= t - 2000 && f.start <= t + 5000).sort((a, b) => b.dur - a.dur).slice(0, 1).map((f) => ({ at: Math.round(f.start - t), dur: Math.round(f.dur), scripts: f.scripts.slice(0, 4) }))[0] ?? null,
    };
  });
  // a write on a copy of the full live database can outlast the timing window
  const state = () => document.querySelector("[data-talk-sheet] [data-direct-echo]")?.getAttribute("data-echo-state") ?? null;
  await p.waitForFunction(() => !["sending", null, undefined].includes(document.querySelector("[data-talk-sheet] [data-direct-echo]")?.getAttribute("data-echo-state")), null, { timeout: ANSWER_MS }).catch(() => {});
  return { ...timing, echoState: await p.evaluate(state) };
}

const load = () => loadavg().map((x) => Math.round(x * 10) / 10);

let perfRun = null;
async function perfChecks() {
  const run = (perfRun = { at: new Date().toISOString(), loadBefore: load() });
  const text = (tag) => `gate ${tag} ${Date.now().toString(36)} ship it once CI is green`.slice(0, 40).trim();
  {
    const { ctx, p } = await open({ width: 1440, height: 900 }, false);
    await p.locator(`[data-talk="${slug}"]`).click();
    const box = p.locator("[data-talk-sheet] [data-composer] textarea");
    await box.waitFor();
    await p.waitForTimeout(1000);
    await box.click();
    const t = text("composer");
    const keys = await keyCost(p, box, t);
    check(`composer: key p95 under ${BUDGET.keyP95Ms} ms`, keys.p95 < BUDGET.keyP95Ms, keys);
    const typed = (await box.inputValue()) === t;
    check("composer: the typed text reads back", typed);
    const sent = await sendCost(p, t, () => p.locator("[data-talk-sheet] [data-direct-send]").click());
    check("composer: the send went through (a failed send shows its words too)", sent.echoState === "sent", sent);
    check(`composer: shown under ${BUDGET.shownMs} ms after Send`, sent.shownMs !== null && sent.shownMs < BUDGET.shownMs, sent);
    check(`composer: no long task over ${BUDGET.longTaskMs} ms around Send`, sent.longestTaskMs <= BUDGET.longTaskMs, sent);
    run.composer = { keyP95Ms: keys.p95, shownMs: sent.shownMs, longestTaskMs: sent.longestTaskMs, sent: sent.echoState === "sent", typed };
    await shot(p, "perf-composer-sent");
    await ctx.close();
  }
  {
    const { ctx, p } = await open({ width: 1440, height: 900 }, false);
    await p.locator("[data-desktop-projects] h1").first().click();
    await p.keyboard.press("Control+k");
    await p.locator("[data-tell-lead-dialog]").waitFor();
    await p.keyboard.type(slug);
    await p.waitForTimeout(300);
    await p.keyboard.press("Enter");
    const field = p.locator("[data-tell-lead-compose] textarea");
    await field.waitFor();
    await p.waitForTimeout(500);
    const t = text("cmdk");
    const keys = await keyCost(p, field, t);
    check(`⌘K: key p95 under ${BUDGET.keyP95Ms} ms`, keys.p95 < BUDGET.keyP95Ms, keys);
    const typed = (await field.inputValue()) === t;
    check("⌘K: the typed text reads back", typed);
    const sent = await sendCost(p, t, () => p.keyboard.press("Enter"));
    check("⌘K: the send went through (a failed send shows its words too)", sent.echoState === "sent", sent);
    check(`⌘K: shown under ${BUDGET.shownMs} ms after Send`, sent.shownMs !== null && sent.shownMs < BUDGET.shownMs, sent);
    check(`⌘K: no long task over ${BUDGET.longTaskMs} ms around Send`, sent.longestTaskMs <= BUDGET.longTaskMs, sent);
    run.cmdk = { keyP95Ms: keys.p95, shownMs: sent.shownMs, longestTaskMs: sent.longestTaskMs, sent: sent.echoState === "sent", typed };
    await shot(p, "perf-cmdk-sent");
    await ctx.close();
  }
  run.loadAfter = load();
}

async function expandChecks() {
  // Desktop 1440: expand & collapse >=5 rows (preferring long names / busy projects), keyboard Enter/Space/Esc, Talk to lead from inside card, diagram node click, and deep link
  {
    const { ctx, p } = await open({ width: 1440, height: 900 }, false);
    const startUrl = p.url();
    const toggles = await p.locator("[data-expand-toggle]").evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-expand-toggle")).filter(Boolean),
    );
    // Prioritize longer project names first so long-name / busy projects are guaranteed covered
    const picked = [...toggles].sort((a, b) => b.length - a.length).slice(0, Math.max(5, Math.min(6, toggles.length)));
    check("expand: at least 5 project rows available", picked.length >= 5, { count: picked.length, picked });

    let expandedCount = 0;
    let talkSlug = null;
    for (const s of picked) {
      const btn = p.locator(`[data-expand-toggle="${s}"]`).first();
      await btn.scrollIntoViewIfNeeded();
      await btn.click();
      await p.locator(`[data-project-expand="${s}"]`).waitFor({ timeout: 10000 });
      const openCount = await p.locator("[data-project-expand]").count();
      const sideways = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
      check(`expand 1440: ${s} expands inline without navigating`, openCount === 1 && p.url() === startUrl && !sideways, { openCount, sideways });
      if (!talkSlug && (await p.locator(`[data-expand-talk="${s}"]`).count())) talkSlug = s;
      expandedCount++;
      await btn.click();
      check(`expand 1440: ${s} collapses on second click`, await gone(p, `[data-project-expand="${s}"]`));
    }
    check("expand 1440: expanded and collapsed at least 5 rows", expandedCount >= 5, { expandedCount });

    // Keyboard Enter/Space toggles and Esc collapses (when no sheet is open)
    const kbSlug = picked[0];
    if (kbSlug) {
      const btn = p.locator(`[data-expand-toggle="${kbSlug}"]`).first();
      await btn.focus();
      await p.keyboard.press("Enter");
      await p.locator(`[data-project-expand="${kbSlug}"]`).waitFor({ timeout: 5000 });
      await p.keyboard.press("Escape");
      check("expand 1440: Enter opens and Escape collapses expanded card", await gone(p, `[data-project-expand="${kbSlug}"]`));
    }

    // Open Talk to lead from inside an expanded card, and verify Esc closes sheet (not card) when focus is in sheet
    const talkTarget = talkSlug ?? slug;
    if (talkTarget) {
      const btn = p.locator(`[data-expand-toggle="${talkTarget}"]`).first();
      await btn.scrollIntoViewIfNeeded();
      await btn.click();
      await p.locator(`[data-project-expand="${talkTarget}"]`).waitFor({ timeout: 10000 });
      await p.locator(`[data-expand-talk="${talkTarget}"]`).first().click();
      await p.locator(`[data-talk-sheet="${talkTarget}"]`).waitFor({ timeout: 10000 });
      check("expand 1440: Talk to lead opens docked sheet from inside expanded card", true, { slug: talkTarget });
      await esc(p);
      const sheetClosed = await gone(p, `[data-talk-sheet="${talkTarget}"]`);
      const cardStillOpen = (await p.locator(`[data-project-expand="${talkTarget}"]`).count()) === 1;
      check("expand 1440: Esc inside open sheet closes sheet while leaving expanded card open", sheetClosed && cardStillOpen, { sheetClosed, cardStillOpen });
      await btn.click();
    }

    // Click a flow diagram node (preferring a thread or deliverable node inside a busy project)
    let clickedNode = false;
    for (const s of toggles) {
      const btn = p.locator(`[data-expand-toggle="${s}"]`).first();
      await btn.scrollIntoViewIfNeeded();
      await btn.click();
      await p.locator(`[data-project-expand="${s}"]`).waitFor({ timeout: 10000 });
      const node = p.locator(`[data-project-expand="${s}"] [data-flow-node="deliverable"], [data-project-expand="${s}"] [data-flow-node="thread"]`).first();
      if (await node.count()) {
        const kind = await node.getAttribute("data-flow-node");
        const beforeUrl = p.url();
        await node.click();
        await p.waitForTimeout(800);
        const afterUrl = p.url();
        clickedNode = afterUrl !== beforeUrl;
        check(`expand 1440: clicking diagram ${kind} node opens target`, clickedNode, { slug: s, kind, afterUrl });
        break;
      }
      await btn.click();
    }
    if (!clickedNode) check("expand 1440: found and clicked a diagram node", false);

    // Deep link from Alerts -> /projects/<slug>: expands inline, collapse replaces URL, Back returns to Alerts (not reopening the row)
    const deepSlug = picked[0] ?? slug;
    if (deepSlug) {
      const alertsUrl = `${base}/plugins/orchestrator/home/alerts`;
      await p.goto(alertsUrl, { waitUntil: "commit", timeout: 240000 });
      await p.locator("[data-alerts], main").first().waitFor({ timeout: 30000 });
      await p.waitForTimeout(800);
      await p.goto(`${base}/plugins/orchestrator/home/projects/${encodeURIComponent(deepSlug)}`, { waitUntil: "commit", timeout: 240000 });
      await p.locator(`[data-desktop-projects] [data-project-expand="${deepSlug}"]`).waitFor({ timeout: 30000 });
      check("expand 1440: deep link opens list with row expanded inline", true, { deepSlug });
      await p.locator(`[data-expand-toggle="${deepSlug}"]`).first().click();
      const collapsed = await gone(p, `[data-project-expand="${deepSlug}"]`);
      check("expand 1440: deep-linked row collapses cleanly", collapsed, { deepSlug, urlAfterCollapse: p.url() });
      await p.goBack({ waitUntil: "commit", timeout: 30000 });
      await p.waitForTimeout(1000);
      const backUrl = p.url();
      const returnedToAlerts = backUrl.includes("/home/alerts") && !backUrl.includes(`/projects/${deepSlug}`);
      check("expand 1440: Back after collapsing deep-linked row returns to Alerts", returnedToAlerts, { backUrl });
    }
    await ctx.close();
  }

  // Phone 390: tap row expands inline with 0 sideways scroll, tap again collapses
  {
    const { ctx, p } = await open({ width: 390, height: 844 }, true);
    const firstRow = p.locator("[data-project-item]").first();
    const rowSlug = await firstRow.getAttribute("data-project-item");
    const toggle = p.locator(`[data-expand-toggle="${rowSlug}"]`).first();
    const beforeUrl = p.url();
    await toggle.tap();
    await p.locator(`[data-project-expand="${rowSlug}"]`).waitFor({ timeout: 10000 });
    const sideways = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    check("expand 390 phone: card expands inline with route synced for unfold and no sideways scroll", p.url().includes(`/${encodeURIComponent(rowSlug)}`) && !sideways, { rowSlug, url: p.url(), sideways });
    await toggle.tap();
    check("expand 390 phone: second tap collapses card", await gone(p, `[data-project-expand="${rowSlug}"]`));
    await ctx.close();
  }
}

try {
  if (!only || only === "clicks") {
    for (const pw of panelWidth !== null ? [panelWidth] : [280, 348, 640]) await sheetPathChecks(`1440-p${pw}`, { width: 1440, height: 900 }, pw);
    if (panelWidth === null) for (const w of [390, 350]) await phonePathChecks(w);
    for (const pw of panelWidth !== null ? [panelWidth] : [280, 348, 640]) await questionChecks(`1440-p${pw}`, { width: 1440, height: 900 }, pw);
    for (const vw of [1440, 864]) for (const pw of panelWidths) await clickChecks(`${vw}${pw === null ? "" : `-p${pw}`}`, { width: vw, height: 900 }, pw);
    if (panelWidth === null) await pathChecks("1440", { width: 1440, height: 900 });
    await sendFailChecks();
  }
  if (only === "sendfail") await sendFailChecks();
  if (!only || only === "scroll") {
    for (const pw of panelWidths) {
      await scrollChecks(pw === null ? "1440" : `1440-p${pw}`, { width: 1440, height: 900 }, false, pw);
    }
    await scrollChecks("390", { width: 390, height: 844 }, false, null);
    await keyChecks();
    await armChecks();
    const { ctx, p } = await open({ width: 390, height: 844 }, true);
    const r = await listScrolls(p, true);
    const handles = await p.locator("[data-rail-handle]").count();
    await shot(p, "390-phone");
    check("390 phone touch: list scrolls", r.moved, r);
    check("390 phone touch: no resize handle", handles === 0, { handles });
    await ctx.close();
  }
  if (!only || only === "perf") await perfChecks();
  if (!only || only === "expand") await expandChecks();
} catch (e) {
  check(`ran to the end (${e instanceof Error ? e.message.split("\n")[0] : String(e)})`, false);
}
await browser.close();
check("no page errors", pageErrors.length === 0, pageErrors.length ? { pageErrors: pageErrors.slice(0, 5) } : {});
// An isolated bb on a copied database: its daemon's /status isn't served to the page, and the copy names lead threads
// and hosts this bb never had. Those resource errors come from the setup, not the page; everything else counts.
const fromSetup = (e) => /^Failed to load resource/.test(e) && (/\/status$/.test(e) && !e.includes(base) || /404 .*\/api\/v1\/(threads|hosts)\//.test(e));
// the send failure checks answer one message POST with a 500 on purpose
const injected = (e) => injected500 && /status of 500 .*\/projects\/message$/.test(e);
const counted = consoleErrors.filter((e) => !fromSetup(e) && !injected(e));
check("no console errors", counted.length === 0, { count: counted.length, fromSetup: consoleErrors.length - counted.length, ...(counted.length ? { consoleErrors: [...new Set(counted)].slice(0, 8) } : {}) });
// written last, with the run's errors: a run that errored or dropped keys is marked failed, never judged
if (perfRun) {
  perfRun.pageErrors = pageErrors.length;
  perfRun.consoleErrors = counted.length;
  perfRun.failed = runFailures(perfRun);
  console.log(`perf ${JSON.stringify(perfRun)}`);
  if (out) writeFileSync(`${out}/perf.json`, JSON.stringify(perfRun, null, 1));
}
console.log(JSON.stringify({ slug, failed: failures.length, checks: results.length, load: load() }));
process.exit(failures.length ? 1 : 0);
