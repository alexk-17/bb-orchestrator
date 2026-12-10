import { mkdirSync } from "node:fs";
import { checkBase } from "./live-guard.ts";

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const base = checkBase(argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")), false);
const slug = flag("--slug") ?? "realtime-voice-agent-platform-migration";
const out = flag("--out");
const phonePageOnly = argv.includes("--phone-page");
if (out) mkdirSync(out, { recursive: true });

const { chromium } = await import("playwright-core");

const failures = [];
const pageErrors = [];
const consoleErrors = [];
const table = [];

const record = (width, name, ok, detail = {}) => {
  table.push({ width, name, ok, detail });
  if (!ok) failures.push(`${width}: ${name}`);
  console.log(`${ok ? "ok  " : "FAIL"} [${width}] ${name}${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ""}`);
};

const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });

const baseUrl = new URL(base);
const daemonOrigin = baseUrl.port ? `${baseUrl.protocol}//${baseUrl.hostname}:${Number(baseUrl.port) + 1}` : null;

async function openProjects(viewport, phone = false, subPath = "projects") {
  const ctx = await browser.newContext({ viewport, colorScheme: "dark", hasTouch: phone, isMobile: phone });
  await ctx.route("**/*", (r) => {
    const origin = new URL(r.request().url()).origin;
    return origin === base || (daemonOrigin && origin === daemonOrigin) ? r.continue() : r.abort();
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(30000);
  p.on("pageerror", (e) => pageErrors.push(e.message.slice(0, 300)));
  p.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(`${msg.text().slice(0, 200)} @ ${msg.location().url ?? ""}`);
  });
  await p.goto(`${base}/plugins/orchestrator/home/${subPath}`, { waitUntil: "commit", timeout: 240000 });
  if (subPath === "projects") {
    await p.locator(`[data-project-item="${slug}"], [data-move-row="${slug}"]`).first().waitFor({ timeout: 120000 });
  } else {
    await p.locator(`[data-project-screen="${slug}"], [data-project-expand="${slug}"]`).first().waitFor({ timeout: 120000 });
  }
  await p.waitForTimeout(1200);
  return { ctx, p };
}

async function measureOverflow(p, containerSel, excludeSel = null) {
  return p.evaluate(({ sel, exc }) => {
    const problems = [];
    const sideways = document.documentElement.scrollWidth > innerWidth + 1;
    if (sideways) problems.push(`document sideways scroll: ${document.documentElement.scrollWidth}px in ${innerWidth}px`);
    const root = document.querySelector(sel);
    if (!root) return { sideways, problems: [`missing container ${sel}`] };
    const rootBox = root.getBoundingClientRect();
    const clips = (el) => {
      const st = getComputedStyle(el);
      const hidden = st.overflowX === "hidden" || st.overflowX === "clip";
      return (hidden && (st.textOverflow === "ellipsis" || el.hasAttribute("title"))) || st.overflowX === "auto" || st.overflowX === "scroll";
    };
    for (const el of root.querySelectorAll("*")) {
      if (problems.length >= 8) break;
      if (exc && el.closest(exc)) continue;
      const st = getComputedStyle(el);
      if (el.closest(".sr-only") || st.display === "contents" || st.position === "absolute" || st.position === "fixed") continue;
      const b = el.getBoundingClientRect();
      if (b.width <= 1 || b.height <= 1) continue;
      let clipped = false;
      for (let anc = el.parentElement; anc && root.contains(anc); anc = anc.parentElement) {
        if (clips(anc)) {
          clipped = true;
          break;
        }
      }
      if (clipped) continue;
      if (b.right > rootBox.right + 2 || b.left < rootBox.left - 2) {
        problems.push(`<${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 30)}"> outside container (${Math.round(b.right - rootBox.right)}px)`);
      }
      if (!clips(el) && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2) {
        problems.push(`<${el.tagName.toLowerCase()} class="${String(el.className).slice(0, 30)}"> scrollWidth ${el.scrollWidth} > clientWidth ${el.clientWidth}`);
      }
    }
    return { sideways, problems };
  }, { sel: containerSel, exc: excludeSel });
}

async function checkChips(p, scopeSel) {
  return p.evaluate((sel) => {
    const scope = document.querySelector(sel);
    if (!scope) return null;
    const rows = [...scope.querySelectorAll("[data-workstream]")];
    const items = rows.map((r) => ({
      id: r.getAttribute("data-workstream"),
      stage: r.getAttribute("data-stage"),
      backTo: r.getAttribute("data-back-to") === "true",
      text: (r.textContent ?? "").replace(/\s+/g, " ").trim(),
    }));
    const hasShipping = items.some((i) => i.stage === "shipping");
    const hasBackPlanning = items.some((i) => i.stage === "planning" && i.backTo);
    const hasBackBuilding = items.some((i) => i.stage === "building" && i.backTo);
    const hasFailingReview = items.some((i) => i.stage === "in review" && /checks failing/i.test(i.text));
    const hasScoping = items.some((i) => i.stage === "scoping");
    const hasOldTrack = !!document.querySelector(".st-track");
    return { count: items.length, hasShipping, hasBackPlanning, hasBackBuilding, hasFailingReview, hasScoping, hasOldTrack };
  }, scopeSel);
}

async function checkTitleEllipsis(p, scopeSel) {
  return p.evaluate((sel) => {
    const scope = document.querySelector(sel);
    if (!scope) return { checked: 0, cut: 0, missingEllipsis: ["missing scope"] };
    const titles = [...scope.querySelectorAll(".ws-title, [data-workstream] .line-clamp-2")];
    let cut = 0;
    const missingEllipsis = [];
    for (const el of titles) {
      const st = getComputedStyle(el);
      const isCut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
      if (isCut) {
        cut++;
        const hasEllipsis =
          (st.overflow === "hidden" || st.overflowX === "hidden") &&
          (st.textOverflow === "ellipsis" || Number(st.webkitLineClamp) > 0);
        if (!hasEllipsis) missingEllipsis.push((el.textContent ?? "").slice(0, 40));
      }
    }
    return { checked: titles.length, cut, missingEllipsis };
  }, scopeSel);
}

async function checkPhoneTargets(p, scopeSel, excludeSel = null) {
  return p.evaluate(({ sel, exc }) => {
    const scope = document.querySelector(sel);
    if (!scope) return { checked: 0, under44: ["missing scope"] };
    const els = [...scope.querySelectorAll("button, a, [role='button']")].filter((e) => {
      if (exc && e.closest(exc)) return false;
      const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    const under44 = els
      .map((e) => ({ h: Math.round(e.getBoundingClientRect().height), text: (e.textContent ?? "").trim().slice(0, 40) }))
      .filter((x) => x.h < 44);
    return { checked: els.length, under44 };
  }, { sel: scopeSel, exc: excludeSel });
}

async function runDesktopWidth(width, takeShots = false) {
  const { ctx, p } = await openProjects({ width, height: 900 }, false);
  const cardSel = `[data-project-item="${slug}"]`;
  const listSel = `${cardSel} [data-ws-list="${slug}"]`;
  const moreBtn = p.locator(`${cardSel} [data-workstreams-more="${slug}"]`);

  const headerText = await p.locator(".p-top-sub").first().textContent();
  record(width, "header shows live workstream count, no old legend", /\d+\s+live workstreams?/.test(headerText ?? "") && !/Scope · Plan · Build · Review · Ship/.test(headerText ?? ""), { headerText });

  const collapsedCount = await p.locator(`${listSel} [data-workstream]`).count();
  const moreText = ((await moreBtn.textContent()) ?? "").replace(/\s+/g, " ").trim();
  const moreOk = /\+5 more/.test(moreText) && /scoping/.test(moreText) && /planning/.test(moreText) && /building/.test(moreText);
  record(width, "collapsed row caps at 3 lines with +5 more and stage summary", collapsedCount === 3 && (await moreBtn.count()) === 1 && moreOk, { collapsedCount, moreText });

  if (takeShots && out) await p.screenshot({ path: `${out}/${width}-row.png` });

  const ovCollapsed = await measureOverflow(p, cardSel);
  record(width, "collapsed row has no overflow", ovCollapsed.problems.length === 0, ovCollapsed);

  const prHiddenCheck = await p.evaluate((sel) => {
    const list = document.querySelector(sel);
    if (!list) return null;
    const w = Math.round(list.getBoundingClientRect().width);
    const prs = [...list.querySelectorAll(".ws-pr")].filter((el) => (el.textContent ?? "").trim().length > 0);
    const hidden = prs.length > 0 && prs.every((el) => getComputedStyle(el).display === "none");
    const visible = prs.length > 0 && prs.every((el) => getComputedStyle(el).display !== "none");
    return { listWidth: w, prCount: prs.length, prRuleOk: w <= 600 ? hidden : visible };
  }, listSel);
  record(width, "collapsed line drops PR number under 600px (and shows above 600px)", !!prHiddenCheck && prHiddenCheck.prCount > 0 && prHiddenCheck.prRuleOk, prHiddenCheck ?? {});

  // Real click expands +N more
  await moreBtn.click();
  await p.waitForTimeout(300);
  const afterClick = await p.locator(`${listSel} [data-workstream]`).count();
  const chips = await checkChips(p, listSel);
  record(
    width,
    "+N more expands by real click and renders all 8 chips",
    afterClick === 8 && !!chips && chips.hasShipping && chips.hasBackPlanning && chips.hasBackBuilding && chips.hasFailingReview && chips.hasScoping && !chips.hasOldTrack,
    { afterClick, ...chips },
  );

  // Check aligned titles across arrow and plain chips, neutral "changes asked", and ellipsis on cut titles
  const rowDetails = await p.evaluate((sel) => {
    const list = document.querySelector(sel);
    if (!list) return null;
    const listWidth = Math.round(list.getBoundingClientRect().width);
    const titleXs = [...list.querySelectorAll(".ws-row .ws-title")].map((el) => Math.round(el.getBoundingClientRect().left));
    const chipWidths = [...list.querySelectorAll(".ws-row .ws-stg")].map((el) => Math.round(el.getBoundingClientRect().width));
    const titleDelta = titleXs.length ? Math.max(...titleXs) - Math.min(...titleXs) : 0;
    const chipDelta = chipWidths.length ? Math.max(...chipWidths) - Math.min(...chipWidths) : 0;
    const changesRow = [...list.querySelectorAll(".ws-row")].find((r) => /changes asked/i.test(r.textContent ?? ""));
    const condEl = changesRow?.querySelector(".ws-cond");
    const okSpan = changesRow?.querySelector(".ws-cond-ok");
    const condColor = condEl ? getComputedStyle(condEl).color : null;
    const okColor = okSpan ? getComputedStyle(okSpan).color : null;
    return {
      listWidth,
      titleDelta,
      chipDelta,
      okText: okSpan?.textContent ?? null,
      changesNeutral: Boolean(condColor && okColor && condColor !== okColor),
    };
  }, listSel);
  record(
    width,
    "arrow chips share fixed width (aligned titles) and only 'running' is green",
    !!rowDetails && (rowDetails.listWidth <= 400 || (rowDetails.titleDelta <= 1 && rowDetails.chipDelta <= 1)) && rowDetails.changesNeutral && rowDetails.okText === "running",
    rowDetails ?? {},
  );

  const ellipsisRow = await checkTitleEllipsis(p, listSel);
  record(width, "cut titles on row have ellipsis", ellipsisRow.checked > 0 && ellipsisRow.cut > 0 && ellipsisRow.missingEllipsis.length === 0, ellipsisRow);

  if (takeShots && out) await p.screenshot({ path: `${out}/${width}-row-more.png` });

  // Clicking the "needs you · merge" line opens the docked ask sheet, not a thread
  const needsLine = p.locator(`${listSel} [data-workstream][data-stage="shipping"]`).first();
  const beforeUrl = p.url();
  await needsLine.click();
  await p.locator("[data-ask-sheet]").waitFor({ timeout: 5000 });
  const openedAsk = (await p.locator("[data-ask-sheet]").count()) === 1 && p.url() === beforeUrl;
  record(width, "clicking 'needs you' line opens the ask sheet, not the thread", openedAsk, { url: p.url() });
  await p.keyboard.press("Escape");
  await p.waitForTimeout(250);

  // Keyboard collapse + re-expand with Enter/Space
  await moreBtn.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(250);
  const afterKbCollapse = await p.locator(`${listSel} [data-workstream]`).count();
  await p.keyboard.press("Space");
  await p.waitForTimeout(250);
  const afterKbExpand = await p.locator(`${listSel} [data-workstream]`).count();
  record(width, "+N more toggles by keyboard (Enter/Space)", afterKbCollapse === 3 && afterKbExpand === 8, { afterKbCollapse, afterKbExpand });

  const ovExpandedRow = await measureOverflow(p, cardSel);
  record(width, "expanded +N more row has no overflow", ovExpandedRow.problems.length === 0, ovExpandedRow);

  // Open inline expanded card and check Now above Workstreams, PR visible, and grouped workstreams
  await p.locator(`[data-expand-toggle="${slug}"]`).first().click();
  await p.locator(`[data-project-expand="${slug}"]`).waitFor({ timeout: 10000 });
  await p.waitForTimeout(400);
  const cardChips = await checkChips(p, `[data-project-expand="${slug}"] [data-expand-section="workstreams"]`);
  const cardOrder = await p.evaluate((sel) => {
    const exp = document.querySelector(sel);
    const nowEl = exp?.querySelector('[data-expand-section="now"]');
    const wsEl = exp?.querySelector('[data-expand-section="workstreams"]');
    const prShown = [...(wsEl?.querySelectorAll(".ws-pr") ?? [])].some((el) => (el.textContent ?? "").trim().length > 0 && getComputedStyle(el).display !== "none");
    return {
      nowTop: nowEl ? Math.round(nowEl.getBoundingClientRect().top) : null,
      wsTop: wsEl ? Math.round(wsEl.getBoundingClientRect().top) : null,
      prShown,
    };
  }, `[data-project-expand="${slug}"]`);
  const ovCard = await measureOverflow(p, cardSel);
  record(
    width,
    "inline expanded card puts Now above Workstreams, keeps PR numbers, and renders all 8 with no overflow",
    !!cardChips && cardChips.count === 8 && cardChips.hasShipping && cardChips.hasBackPlanning && cardChips.hasBackBuilding && cardChips.hasFailingReview && cardChips.hasScoping && cardOrder.nowTop !== null && cardOrder.wsTop !== null && cardOrder.nowTop < cardOrder.wsTop && cardOrder.prShown && ovCard.problems.length === 0,
    { ...cardChips, ...cardOrder, overflow: ovCard.problems },
  );
  if (takeShots && out) await p.screenshot({ path: `${out}/${width}-card.png` });

  await ctx.close();
}

async function runPhoneWidth(width, takeShots = false) {
  const { ctx, p } = await openProjects({ width, height: 844 }, true);
  const itemSel = `[data-project-item="${slug}"]`;
  const moreBtn = p.locator(`${itemSel} [data-workstreams-more="${slug}"]`);

  const collapsedCount = await p.locator(`${itemSel} [data-ws-list="${slug}"] [data-workstream]`).count();
  const moreText = ((await moreBtn.textContent()) ?? "").replace(/\s+/g, " ").trim();
  const moreOk = /\+5 more/.test(moreText) && /scoping/.test(moreText) && /planning/.test(moreText) && /building/.test(moreText);
  record(width, "phone list caps at 3 lines with +5 more and stage summary", collapsedCount === 3 && (await moreBtn.count()) === 1 && moreOk, { collapsedCount, moreText });

  if (takeShots && out) await p.screenshot({ path: `${out}/${width}-phone-list.png` });

  const ovCollapsed = await measureOverflow(p, itemSel);
  const targetsCollapsed = await checkPhoneTargets(p, itemSel);
  record(width, "phone list has no overflow, no sideways scroll, and targets >= 44px", !ovCollapsed.sideways && ovCollapsed.problems.length === 0 && targetsCollapsed.under44.length === 0, { ovCollapsed, targetsCollapsed });

  await p.locator(`${itemSel} [data-ws-list="${slug}"] [data-workstream][data-stage="shipping"]`).first().tap();
  await p.locator("[data-ask-sheet]").first().waitFor({ timeout: 5000 });
  const openedAsk = (await p.locator("[data-ask-sheet]").count()) === 1 && !/\/threads\//.test(p.url());
  record(width, "phone tap on 'needs you' line opens the ask sheet, not the thread", openedAsk, { url: p.url() });
  await p.locator('[data-ask-sheet] [data-sheet-back], [data-ask-sheet] button[aria-label="Close"]').first().tap();
  await p.locator("[data-ask-sheet]").waitFor({ state: "detached", timeout: 5000 });
  await p.waitForTimeout(250);

  await moreBtn.tap();
  await p.waitForTimeout(300);
  const afterTap = await p.locator(`${itemSel} [data-ws-list="${slug}"] [data-workstream]`).count();
  const chips = await checkChips(p, `${itemSel} [data-ws-list="${slug}"]`);
  record(
    width,
    "phone +N more expands by real tap and shows all 8 chips",
    afterTap === 8 && !!chips && chips.hasShipping && chips.hasBackPlanning && chips.hasBackBuilding && chips.hasFailingReview && chips.hasScoping,
    { afterTap, ...chips },
  );

  await moreBtn.focus();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(250);
  const afterKbCollapse = await p.locator(`${itemSel} [data-ws-list="${slug}"] [data-workstream]`).count();
  await p.keyboard.press("Enter");
  await p.waitForTimeout(250);
  const afterKbExpand = await p.locator(`${itemSel} [data-ws-list="${slug}"] [data-workstream]`).count();
  record(width, "phone +N more toggles by keyboard", afterKbCollapse === 3 && afterKbExpand === 8, { afterKbCollapse, afterKbExpand });

  const ovExpanded = await measureOverflow(p, itemSel);
  const targetsExpanded = await checkPhoneTargets(p, itemSel);
  record(width, "phone expanded list has no overflow and targets >= 44px", !ovExpanded.sideways && ovExpanded.problems.length === 0 && targetsExpanded.under44.length === 0, { ovExpanded, targetsExpanded });

  await p.locator(`[data-expand-toggle="${slug}"]`).first().tap();
  await p.locator(`[data-project-expand="${slug}"]`).waitFor({ timeout: 10000 });
  await p.waitForTimeout(400);
  const ovCard = await measureOverflow(p, `[data-project-expand="${slug}"]`);
  record(width, "phone inline card has no overflow", !ovCard.sideways && ovCard.problems.length === 0, ovCard);
  if (takeShots && out) await p.screenshot({ path: `${out}/${width}-phone-card.png` });

  await ctx.close();
}

async function runPhonePage(width, takeShot = false) {
  const { ctx, p } = await openProjects({ width, height: 844 }, true, `projects/${encodeURIComponent(slug)}`);
  const cardSel = `[data-project-expand="${slug}"]`;
  await p.locator(cardSel).waitFor({ timeout: 10000 });
  const chips = await checkChips(p, `${cardSel} [data-ws-list="${slug}"]`);
  const ov = await measureOverflow(p, cardSel);
  const targets = await checkPhoneTargets(p, cardSel);
  record(
    width,
    "phone deep link expands inline card with all 8 workstreams, no overflow, targets >= 44px",
    !!chips && chips.count === 8 && chips.hasShipping && chips.hasBackPlanning && chips.hasBackBuilding && chips.hasFailingReview && chips.hasScoping && !ov.sideways && ov.problems.length === 0 && targets.under44.length === 0,
    { ...chips, ov, targets },
  );

  if (takeShot && out) await p.screenshot({ path: `${out}/${width}-phone-page.png` });

  await p.locator(`${cardSel} [data-ws-list="${slug}"] [data-workstream][data-stage="shipping"]`).first().tap();
  await p.locator("[data-ask-sheet]").first().waitFor({ timeout: 5000 });
  const openedAsk = (await p.locator("[data-ask-sheet]").count()) === 1 && !/\/threads\//.test(p.url());
  record(width, "phone deep-linked card tap on 'needs you' opens ask sheet, not thread", openedAsk, { url: p.url() });
  await p.locator('[data-ask-sheet] [data-sheet-back], [data-ask-sheet] button[aria-label="Close"]').first().tap();
  await p.locator("[data-ask-sheet]").waitFor({ state: "detached", timeout: 5000 });
  await p.waitForTimeout(250);

  await p.locator(`${cardSel} [data-ws-list="${slug}"] [data-workstream][data-stage="in review"]`).first().tap();
  await p.waitForTimeout(600);
  const openedThread = /thr_stage_2/.test(p.url());
  record(width, "phone deep-linked card tap on 'checks failing' row opens its thread", openedThread, { url: p.url() });

  await ctx.close();
}

try {
  if (phonePageOnly) {
    await runPhonePage(390, true);
    await runPhonePage(360, false);
  } else {
    await runDesktopWidth(1440, true);
    await runDesktopWidth(864, false);
    await runDesktopWidth(350, false);
    await runPhoneWidth(390, true);
    await runPhoneWidth(360, false);
  }
} catch (e) {
  record(0, `gate ran to completion (${e instanceof Error ? e.message.split("\n")[0] : String(e)})`, false);
}

await browser.close();
const syntheticThread404 = (e) => /^Failed to load resource.*404 .*@ .*\/api\/v1\/threads\/thr_stage_/.test(e);
const countedConsoleErrors = consoleErrors.filter((e) => !syntheticThread404(e));
record(0, "pageerror is empty", pageErrors.length === 0, pageErrors.length ? { pageErrors: pageErrors.slice(0, 5) } : {});
record(0, "console error is empty", countedConsoleErrors.length === 0, countedConsoleErrors.length ? { consoleErrors: countedConsoleErrors.slice(0, 5) } : {});
console.log(JSON.stringify({ slug, failed: failures.length, checks: table.length }));
process.exit(failures.length ? 1 : 0);
