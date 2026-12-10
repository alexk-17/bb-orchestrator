// Grouped Needs-you expand + real-click gate against a seeded isolated bb (25+ cards across 8 projects).
// Refuses the live app (live-guard.ts).
// Usage:
//   node test/e2e/needs-you-groups-gate.mjs <base> [--reseed "<cmd>"] [--out <dir>] [--only 1440|864|390|350]
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { checkBase } from "./live-guard.ts";

const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const base = checkBase(argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")), false);
const reseedCmd = flag("--reseed");
const only = flag("--only");
const out = flag("--out");
if (out) mkdirSync(out, { recursive: true });

const { chromium } = await import("playwright-core");

const failures = [];
const pageErrors = [];
const consoleErrors = [];
const results = [];
const check = (name, ok, detail = {}) => {
  results.push({ name, ok, ...detail });
  if (!ok) failures.push(name);
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${Object.keys(detail).length ? ` ${JSON.stringify(detail)}` : ""}`);
};

let shotIdx = 0;
const snap = async (p, name) => {
  if (out) await p.screenshot({ path: `${out}/${String(++shotIdx).padStart(2, "0")}-${name}.png` });
};

const browser = await chromium.launch({ args: ["--disable-dev-shm-usage"] });

async function openProjects(viewport, phone = false, onNeedsYou) {
  const ctx = await browser.newContext({ viewport, colorScheme: "dark", hasTouch: phone, isMobile: phone });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === base ? r.continue() : r.fulfill({ status: 204, body: "" })));
  if (onNeedsYou) {
    await ctx.route("**/rpc/needsYou", async (r) => {
      if (!onNeedsYou.active()) return r.continue();
      const resp = await r.fetch();
      const body = await resp.json();
      onNeedsYou.mutate(body);
      await r.fulfill({ response: resp, json: body });
    });
  }
  const p = await ctx.newPage();
  p.setDefaultTimeout(25000);
  p.on("pageerror", (e) => pageErrors.push(e.message.slice(0, 300)));
  p.on("response", (r) => {
    if (r.status() >= 400 && new URL(r.url()).origin === base) {
      consoleErrors.push(`HTTP ${r.status()} ${new URL(r.url()).pathname}`);
    }
  });
  p.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text().slice(0, 300));
  });
  await p.goto(`${base}/plugins/orchestrator/home/projects`, { waitUntil: "commit", timeout: 120000 });
  await p.locator("[data-rail-needs]").first().waitFor({ timeout: 90000 });
  await p.waitForTimeout(1500);
  return { ctx, p };
}

async function readHealth(p) {
  return p.evaluate(() => {
    const rail = document.querySelector("[data-rail-needs]");
    const aside = document.querySelector(".p-col-rail");
    const sheet = document.querySelector(".p-sheet");
    const badge = Number(rail?.querySelector(".p-rail-cnt")?.textContent?.trim() ?? "NaN");
    const projects = document.querySelectorAll("[data-project-item]").length;
    const askRows = document.querySelectorAll("[data-rail-needs] [data-ask-item]").length;
    const groups = document.querySelectorAll("[data-needs-group]").length;
    const railBox = rail?.getBoundingClientRect();
    const railVis = rail ? getComputedStyle(rail).visibility : "missing";
    const asideVis = aside ? getComputedStyle(aside).visibility : "none";
    const asideInert = aside ? aside.hasAttribute("inert") : false;
    const scroller = document.querySelector("[data-desktop-projects] .p-scroll");
    return {
      badge,
      projects,
      askRows,
      groups,
      sheetOpen: !!sheet,
      railH: railBox ? Math.round(railBox.height) : 0,
      railVis,
      asideVis,
      asideInert,
      scrollTop: scroller ? Math.round(scroller.scrollTop) : 0,
      overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    };
  });
}

async function startWatch(p, id) {
  await p.evaluate((targetId) => {
    const w = { id: targetId, marks: [], vanished: false, reappeared: false };
    const sample = () => {
      const esc = CSS.escape(targetId);
      const present = !!document.querySelector(
        `[data-rail-needs] [data-ask-item="${esc}"], [data-project-expand] [data-ask-item="${esc}"], [data-ask-sheet="${esc}"]`,
      );
      const markEls = document.querySelectorAll(`[data-ask-item="${esc}"] [data-mark], [data-ask-sheet="${esc}"] [data-mark]`);
      for (const m of markEls) {
        const txt = (m.textContent ?? "").trim();
        if (txt && !w.marks.includes(txt)) w.marks.push(txt);
      }
      if (!present) w.vanished = true;
      else if (w.vanished) w.reappeared = true;
    };
    sample();
    const obs = new MutationObserver(sample);
    obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
    window.__gateWatch = { w, stop: () => obs.disconnect() };
  }, id);
}

async function waitItemGone(p, id, timeout = 12000) {
  const start = Date.now();
  let closed = false;
  while (Date.now() - start < timeout) {
    const present = await p.evaluate((targetId) => {
      const esc = CSS.escape(targetId);
      return !!document.querySelector(
        `[data-rail-needs] [data-ask-item="${esc}"], [data-project-expand] [data-ask-item="${esc}"], [data-ask-sheet="${esc}"]`,
      );
    }, id);
    if (!present) {
      closed = true;
      break;
    }
    await p.waitForTimeout(80);
  }
  if (closed) await p.waitForTimeout(500);
  const w = await p.evaluate(() => {
    const gw = window.__gateWatch;
    gw?.stop();
    window.__gateWatch = null;
    return gw?.w ?? { marks: [], vanished: false, reappeared: false };
  });
  return { closed, marks: w.marks, reappeared: w.reappeared };
}

async function waitArmed(locator, timeout = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const ok = await locator.evaluate((el) => !el.hasAttribute("disabled") && el.getAttribute("data-armed") === "true").catch(() => false);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

async function verifyAfterClick(p, label, stepName, beforeScroll, prevBadge) {
  await p.waitForTimeout(700);
  const h = await readHealth(p);
  const notBlank = h.railH > 50 && h.railVis !== "hidden" && h.asideVis !== "hidden" && !h.asideInert && !h.sheetOpen && h.projects >= 6 && (h.askRows > 0 || h.groups > 0);
  check(`${label} ${stepName}: list rendered, never blank, sheet closed`, notBlank, {
    badge: h.badge,
    prevBadge,
    railH: h.railH,
    asideVis: h.asideVis,
    asideInert: h.asideInert,
    sheetOpen: h.sheetOpen,
    askRows: h.askRows,
    groups: h.groups,
  });
  check(`${label} ${stepName}: count decremented`, h.badge < prevBadge, { prevBadge, badge: h.badge });
  check(`${label} ${stepName}: no wild scroll jump`, Math.abs(h.scrollTop - beforeScroll) < 400, { beforeScroll, scrollTop: h.scrollTop });
  check(`${label} ${stepName}: no sideways scroll`, !h.overflow, { scrollW: h.scrollW, innerW: h.innerW });
  return h;
}

async function runViewport(vp) {
  if (reseedCmd) {
    for (let tries = 0; ; tries++) {
      try {
        execSync(reseedCmd, { stdio: "pipe" });
        break;
      } catch (err) {
        if (tries >= 2) throw err;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
  }
  let injectQuartzReturn = false;
  let quartzInjected = false;
  const isPhone = vp.width <= 767;
  const { ctx, p } = await openProjects({ width: vp.width, height: vp.height }, isPhone, {
    active: () => injectQuartzReturn,
    mutate: (body) => {
      for (const o of [body, body?.result, body?.data]) {
        if (o && Array.isArray(o.actions)) {
          o.actions = o.actions.map((a) =>
            a.project === "cobalt-permissions-gateway"
              ? { ...a, project: "quartz-release-automation-pipeline", due_at: Date.now() - 3 * 3600_000 }
              : a,
          );
          quartzInjected = true;
          break;
        }
      }
    },
  });
  const label = vp.label;
  try {
    const init = await readHealth(p);
    check(`${label}: loaded 25+ waiting items across projects`, init.badge >= 25 && init.projects >= 8, init);
    check(`${label}: zero sideways scroll at load`, !init.overflow, { scrollW: init.scrollW, innerW: init.innerW });
    await snap(p, `${label}-01-load`);

    if (vp.width < 860) {
      const secToggle = p.locator("[data-needs-section-toggle]");
      await secToggle.click();
      await p.waitForTimeout(200);
      const folded = await p.locator('[data-rail-needs][data-section-open="false"]').count();
      const foldedGroups = await p.locator("[data-rail-needs] [data-needs-group]").count();
      const foldedItems = await p.locator("[data-rail-needs] [data-ask-item]").count();
      await secToggle.click();
      await p.waitForTimeout(200);
      const unfolded = await p.locator('[data-rail-needs][data-section-open="true"]').count();
      const unfoldedGroups = await p.locator("[data-rail-needs] [data-needs-group]").count();
      check(
        `${label}: Needs a word section folds (0 groups/items mounted) and unfolds`,
        folded === 1 && foldedGroups === 0 && foldedItems === 0 && unfolded === 1 && unfoldedGroups > 0,
        { folded, foldedGroups, foldedItems, unfolded, unfoldedGroups },
      );
    }

    // Expand gate checks: no flat pinned strip, urgency on headers, most urgent group open, 0 hidden mounts
    const structure = await p.evaluate(() => {
      const pinnedCount = document.querySelectorAll("[data-needs-pinned]").length;
      const groups = [...document.querySelectorAll("[data-needs-group]")].map((g) => ({
        key: g.getAttribute("data-needs-group"),
        open: g.getAttribute("data-open") === "true",
        count: Number(g.querySelector(".p-grp-cnt")?.textContent?.trim() ?? "0"),
        urgency: g.querySelector("[data-needs-urgency]")?.getAttribute("data-needs-urgency") ?? null,
        mountedRows: g.querySelectorAll("[data-ask-item]").length,
      }));
      const openGroups = groups.filter((g) => g.open);
      const closedWithMountedRows = groups.filter((g) => !g.open && g.mountedRows > 0).length;
      const sumCounts = groups.reduce((n, g) => n + g.count, 0);
      const urgentIdx = groups.map((g, i) => (g.urgency ? i : -1)).filter((i) => i >= 0);
      const plainIdx = groups.map((g, i) => (!g.urgency ? i : -1)).filter((i) => i >= 0);
      const urgentBeforePlain = urgentIdx.length > 0 && plainIdx.length > 0 && Math.max(...urgentIdx) < Math.min(...plainIdx);
      return {
        pinnedCount,
        groupCount: groups.length,
        sumCounts,
        openCount: openGroups.length,
        firstKey: groups[0]?.key ?? null,
        firstOpen: groups[0]?.open ?? false,
        firstUrgency: groups[0]?.urgency ?? null,
        secondUrgency: groups[1]?.urgency ?? null,
        hasMergeUrgency: groups.some((g) => g.urgency === "merge"),
        urgentBeforePlain,
        closedWithMountedRows,
      };
    });
    check(
      `${label}: no pinned strip, all items nested, urgent headers first, top group open, 0 hidden mounts`,
      structure.pinnedCount === 0 &&
        structure.groupCount >= 8 &&
        structure.sumCounts === init.badge &&
        structure.openCount === 1 &&
        structure.firstKey === "solstice-billing-ledger" &&
        structure.firstOpen &&
        structure.firstUrgency === "overdue" &&
        structure.secondUrgency === "due-soon" &&
        structure.hasMergeUrgency &&
        structure.urgentBeforePlain &&
        structure.closedWithMountedRows === 0,
      structure,
    );

    // Keyboard: focus a collapsed group header, Enter opens it, Esc collapses it and returns focus to trigger
    const collapsedTrigger = p.locator('[data-needs-group]:not([data-open]) [data-needs-group-trigger]').first();
    const targetGroupKey = await collapsedTrigger.getAttribute("data-needs-group-trigger");
    await collapsedTrigger.focus();
    await p.keyboard.press("Enter");
    await p.waitForTimeout(250);
    const openedByEnter = await p.locator(`[data-needs-group="${targetGroupKey}"][data-open="true"] [data-ask-item]`).count();
    check(`${label}: Enter opens collapsed group and mounts its cards`, openedByEnter > 0, { targetGroupKey, openedByEnter });
    await p.locator(`[data-needs-group="${targetGroupKey}"] [data-ask-item] .p-rail-q`).first().focus();
    await p.keyboard.press("Escape");
    await p.waitForTimeout(250);
    const closedByEsc = await p.locator(`[data-needs-group="${targetGroupKey}"][data-open="true"]`).count();
    const focusBack = await p.evaluate((k) => document.activeElement?.getAttribute("data-needs-group-trigger") === k, targetGroupKey);
    check(`${label}: Esc collapses open group and restores trigger focus`, closedByEsc === 0 && focusBack, { closedByEsc, focusBack });

    // Filter chips: Merge -> Review -> All
    await p.locator('[data-needs-filter="merge"]').click();
    await p.waitForTimeout(250);
    const mergeRows = await p.locator("[data-rail-needs] [data-ask-item]").count();
    check(`${label}: Merge filter chip shows merge cards auto-expanded`, mergeRows >= 4, { mergeRows });
    await p.locator('[data-needs-filter="review"]').click();
    await p.waitForTimeout(250);
    const reviewRows = await p.locator("[data-rail-needs] [data-ask-item]").count();
    check(`${label}: Review filter chip shows proofs and plans`, reviewRows >= 6, { reviewRows });
    await p.locator('[data-needs-filter="all"]').click();
    await p.waitForTimeout(250);

    // Row pill opens 208's inline card with that project's Needs-you cards as the first section
    const firstPill = p.locator('[data-project-needs-pill="northwind-checkout-orchestration-engine"]');
    await firstPill.click();
    await p.waitForTimeout(250);
    const inlineRows = await p.locator('[data-project-expand="northwind-checkout-orchestration-engine"] [data-expand-section="needs"] [data-ask-item]').count();
    const firstSection = await p.locator('[data-project-expand="northwind-checkout-orchestration-engine"] [data-expand-section]').first().getAttribute("data-expand-section");
    check(`${label}: row pill expands 208 inline card with Needs you first`, inlineRows >= 4 && firstSection === "needs", { inlineRows, firstSection });
    await snap(p, `${label}-02-inline`);
    await firstPill.click();
    await p.waitForTimeout(250);

    // === REAL-CLICK GATE: 8+ consecutive real presses mixing every button kind ===
    let cur = await readHealth(p);

    // Press 1: collapse default group so quartz is the ONLY open group on All, then answer its one-click card (leaving 1 merge)
    {
      const defaultTrig = p.locator('[data-needs-group="solstice-billing-ledger"][data-open="true"] [data-needs-group-trigger]');
      if (await defaultTrig.count()) {
        await defaultTrig.click();
        await p.waitForTimeout(200);
      }
      const trig = p.locator('[data-needs-group-trigger="quartz-release-automation-pipeline"]');
      if (!(await p.locator('[data-needs-group="quartz-release-automation-pipeline"][data-open="true"]').count())) {
        await trig.click();
        await p.waitForTimeout(300);
      }
      const onlyQuartz = await p.evaluate(() => {
        const open = [...document.querySelectorAll('[data-needs-group][data-open="true"]')].map((g) => g.getAttribute("data-needs-group"));
        return open.length === 1 && open[0] === "quartz-release-automation-pipeline";
      });
      check(`${label} press 1 setup: quartz is the only open group on All`, onlyQuartz);
      const oneClick = p.locator('[data-needs-group="quartz-release-automation-pipeline"] [data-ask-item] button[data-option]').first();
      const id = await oneClick.locator("xpath=ancestor::*[@data-ask-item][1]").getAttribute("data-ask-item");
      await oneClick.scrollIntoViewIfNeeded();
      // onScrollWithin re-arms the moved card 400 ms after scroll without re-rendering data-armed
      await p.waitForTimeout(550);
      const armed = await waitArmed(oneClick);
      check(`${label} press 1 (one-click rail): button armed`, armed, { id });
      const beforeScroll = (await readHealth(p)).scrollTop;
      await startWatch(p, id);
      await oneClick.click();
      const closed = await waitItemGone(p, id);
      check(`${label} press 1 (one-click rail): answered, marked, stayed gone`, closed.closed && !closed.reappeared && closed.marks.includes("Answered ✓"), { id, marks: closed.marks, reappeared: closed.reappeared });
      cur = await verifyAfterClick(p, label, "press 1 (one-click rail)", beforeScroll, cur.badge);
    }

    // Press 2: Merge card (last item in the ONLY open group quartz on All) -> Accept merge in DockedSheet.
    // Do not touch filter chips: verifies the open-group fallback transition itself opens the next most urgent group (solstice).
    {
      const emptiedGroup = "quartz-release-automation-pipeline";
      const mergeBtn = p.locator(`[data-needs-group="${emptiedGroup}"] button[data-open-sheet]`).first();
      const id = await mergeBtn.getAttribute("data-open-sheet");
      const beforeScroll = cur.scrollTop;
      await mergeBtn.click();
      await p.locator(`[data-ask-sheet="${id}"]`).waitFor();
      const acceptOpt = p.locator(`[data-ask-sheet="${id}"] [data-option]`).first();
      const armed = await waitArmed(acceptOpt);
      check(`${label} press 2 (Merge Accept in sheet): armed`, armed, { id });
      await startWatch(p, id);
      await acceptOpt.click();
      const closed = await waitItemGone(p, id);
      check(`${label} press 2 (Merge Accept in sheet): answered, marked & stayed gone`, closed.closed && !closed.reappeared && closed.marks.includes("Answered ✓"), { id, marks: closed.marks, reappeared: closed.reappeared });
      cur = await verifyAfterClick(p, label, "press 2 (Merge Accept)", beforeScroll, cur.badge);
      const afterEmpty = await p.evaluate((g) => {
        const open = [...document.querySelectorAll('[data-needs-group][data-open="true"]')].map((el) => el.getAttribute("data-needs-group"));
        return {
          oldGroupGone: !document.querySelector(`[data-needs-group="${CSS.escape(g)}"]`),
          openGroups: open.length,
          openKey: open[0] ?? null,
          nextRows: document.querySelectorAll('[data-needs-group][data-open="true"] [data-ask-item]').length,
        };
      }, emptiedGroup);
      const nextCardBtn = p.locator('[data-needs-group][data-open="true"] [data-ask-item] .p-rail-q').first();
      const nextOpened = (await nextCardBtn.count()) > 0 &&
        (await nextCardBtn.click().then(() => p.locator("[data-ask-sheet]").waitFor({ timeout: 5000 }).then(() => true, () => false), () => false));
      if (nextOpened) await p.locator('.p-sheet [data-sheet-back], .p-sheet button[aria-label="Close"]').first().click();
      const nextClosed = nextOpened
        ? await p.locator("[data-ask-sheet]").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false)
        : false;
      check(
        `${label} press 2 (emptied group transition): rail live, solstice auto-opened without filter reset, card clickable`,
        afterEmpty.oldGroupGone &&
          afterEmpty.openGroups === 1 &&
          afterEmpty.openKey === "solstice-billing-ledger" &&
          afterEmpty.nextRows > 0 &&
          nextOpened &&
          nextClosed,
        { emptiedGroup, ...afterEmpty, nextOpened, nextClosed },
      );
    }

    // Press 3: Answer button on long-option card in fallback-opened solstice (without toggling any group header).
    // During its refetch, simulate quartz returning with an earlier overdue action: persisted fallback must keep solstice open.
    {
      injectQuartzReturn = true;
      quartzInjected = false;
      try {
        const showMore = p.locator('[data-group-more="solstice-billing-ledger"]');
        if (await showMore.count()) {
          await showMore.click();
          await p.waitForTimeout(200);
        }
        const ansBtn = p.locator('[data-needs-group="solstice-billing-ledger"] button[data-open-sheet]').filter({ hasText: "Answer" }).first();
        const id = await ansBtn.getAttribute("data-open-sheet");
        const beforeScroll = cur.scrollTop;
        await ansBtn.click();
        await p.locator(`[data-ask-sheet="${id}"]`).waitFor();
        const recOpt = p.locator(`[data-ask-sheet="${id}"] [data-option][data-recommended="true"]`).first();
        const armed = await waitArmed(recOpt);
        check(`${label} press 3 (Answer sheet recommended): armed`, armed, { id });
        await startWatch(p, id);
        await recOpt.click();
        const closed = await waitItemGone(p, id);
        check(`${label} press 3 (Answer sheet recommended): answered, marked & stayed gone`, closed.closed && !closed.reappeared && closed.marks.includes("Answered ✓"), { id, marks: closed.marks, reappeared: closed.reappeared });
        cur = await verifyAfterClick(p, label, "press 3 (Answer sheet)", beforeScroll, cur.badge);
        const persist = await p.evaluate(() => ({
          quartzPresent: !!document.querySelector('[data-needs-group="quartz-release-automation-pipeline"]'),
          quartzOpen: !!document.querySelector('[data-needs-group="quartz-release-automation-pipeline"][data-open="true"]'),
          solsticeOpen: !!document.querySelector('[data-needs-group="solstice-billing-ledger"][data-open="true"]'),
        }));
        check(
          `${label} press 3 (persisted fallback): returning urgent emptied group does not steal focus from solstice`,
          quartzInjected && persist.quartzPresent && !persist.quartzOpen && persist.solsticeOpen,
          { quartzInjected, ...persist },
        );
      } finally {
        injectQuartzReturn = false;
      }
    }

    // Press 4: Open card via title -> click NON-recommended ("other") option in DockedSheet
    {
      const trig = p.locator('[data-needs-group-trigger="kestrel-mobile-sync"]');
      if (!(await p.locator('[data-needs-group="kestrel-mobile-sync"][data-open="true"]').count())) {
        await trig.click();
        await p.waitForTimeout(300);
      }
      const showMore = p.locator('[data-group-more="kestrel-mobile-sync"]');
      if (await showMore.count()) {
        await showMore.click();
        await p.waitForTimeout(200);
      }
      const row = p.locator('[data-needs-group="kestrel-mobile-sync"] [data-ask-item]').filter({ hasText: "SQLite" }).first();
      const id = await row.getAttribute("data-ask-item");
      await row.locator(".p-rail-q").scrollIntoViewIfNeeded();
      const beforeScroll = (await readHealth(p)).scrollTop;
      await row.locator(".p-rail-q").click();
      await p.locator(`[data-ask-sheet="${id}"]`).waitFor();
      const otherOpt = p.locator(`[data-ask-sheet="${id}"] [data-option]:not([data-recommended="true"])`).first();
      const armed = await waitArmed(otherOpt);
      check(`${label} press 4 (sheet non-recommended option): armed`, armed, { id });
      await startWatch(p, id);
      await otherOpt.click();
      const closed = await waitItemGone(p, id);
      check(`${label} press 4 (sheet non-recommended option): answered, marked & stayed gone`, closed.closed && !closed.reappeared && closed.marks.includes("Answered ✓"), { id, marks: closed.marks, reappeared: closed.reappeared });
      cur = await verifyAfterClick(p, label, "press 4 (other option)", beforeScroll, cur.badge);
    }

    // Press 5: Proof Deliverable -> Approve ("Done, nothing more") in DockedSheet
    {
      await p.locator('[data-needs-filter="review"]').click();
      await p.waitForTimeout(300);
      const proofRow = p.locator("[data-rail-needs] [data-ask-item]").filter({ hasText: "Proof ·" }).first();
      const id = await proofRow.getAttribute("data-ask-item");
      await proofRow.locator("button[data-open-sheet]").scrollIntoViewIfNeeded();
      const beforeScroll = (await readHealth(p)).scrollTop;
      await proofRow.locator("button[data-open-sheet]").click();
      await p.locator(`[data-ask-sheet="${id}"]`).waitFor();
      await p.waitForTimeout(600);
      const approveBtn = p.locator(`[data-ask-sheet="${id}"] button[data-approve]`).first();
      await approveBtn.waitFor({ state: "visible" });
      await p.waitForFunction((sel) => {
        const b = document.querySelector(sel);
        return b && !b.hasAttribute("disabled") && !b.closest("fieldset[disabled]");
      }, `[data-ask-sheet="${id}"] button[data-approve]`, { timeout: 8000 });
      await startWatch(p, id);
      await approveBtn.click();
      const closed = await waitItemGone(p, id);
      check(`${label} press 5 (Deliverable Approve): approved & stayed gone`, closed.closed && !closed.reappeared, { id, reappeared: closed.reappeared });
      await p.locator('[data-needs-filter="all"]').click();
      await p.waitForTimeout(250);
      cur = await verifyAfterClick(p, label, "press 5 (Approve proof)", beforeScroll, cur.badge);
    }

    // Press 6: Plan card -> Defer (1 hour) in DockedSheet
    {
      await p.locator('[data-needs-filter="review"]').click();
      await p.waitForTimeout(300);
      const planRow = p.locator("[data-rail-needs] [data-ask-item]").filter({ hasText: "Plan ·" }).first();
      const id = await planRow.getAttribute("data-ask-item");
      const beforeScroll = cur.scrollTop;
      await planRow.locator("button[data-open-sheet]").click();
      await p.locator(`[data-ask-sheet="${id}"]`).waitFor();
      await p.waitForTimeout(550);
      await p.locator(`[data-ask-sheet="${id}"] [data-defer]`).click();
      await p.locator('[data-preset="1h"]').waitFor();
      await startWatch(p, id);
      await p.locator('[data-preset="1h"]').click();
      const closed = await waitItemGone(p, id);
      check(`${label} press 6 (Plan Defer 1h): deferred, marked & stayed gone`, closed.closed && !closed.reappeared && closed.marks.includes("Deferred"), { id, marks: closed.marks, reappeared: closed.reappeared });
      await p.locator('[data-needs-filter="all"]').click();
      await p.waitForTimeout(250);
      cur = await verifyAfterClick(p, label, "press 6 (Defer)", beforeScroll, cur.badge);
    }

    // Press 7: Open card via title -> submit custom "Other" text answer
    {
      const trig = p.locator('[data-needs-group-trigger="meadow-docs-portal"]');
      if (!(await p.locator('[data-needs-group="meadow-docs-portal"][data-open="true"]').count())) {
        await trig.click();
        await p.waitForTimeout(300);
      }
      const row = p.locator('[data-needs-group="meadow-docs-portal"] [data-ask-item]').first();
      const id = await row.getAttribute("data-ask-item");
      await row.locator(".p-rail-q").scrollIntoViewIfNeeded();
      const beforeScroll = (await readHealth(p)).scrollTop;
      await row.locator(".p-rail-q").click();
      await p.locator(`[data-ask-sheet="${id}"]`).waitFor();
      await p.waitForTimeout(550);
      const otherOpenBtn = p.locator(`[data-ask-sheet="${id}"] [data-other-open]`);
      if (await otherOpenBtn.count()) await otherOpenBtn.click();
      const note = p.locator(`[data-ask-sheet="${id}"] textarea[data-note]`);
      await note.click();
      await note.fill("Ship after Friday check");
      await startWatch(p, id);
      await p.locator(`[data-ask-sheet="${id}"] [data-note-send]`).click();
      const closed = await waitItemGone(p, id);
      check(`${label} press 7 (Open + Other text): answered, marked & stayed gone`, closed.closed && !closed.reappeared && closed.marks.includes("Answered ✓"), { id, marks: closed.marks, reappeared: closed.reappeared });
      cur = await verifyAfterClick(p, label, "press 7 (Other text)", beforeScroll, cur.badge);
    }

    // Press 8: Project row pill -> 208 inline card one-click answer (same path!)
    {
      const pill = p.locator('[data-project-needs-pill="northwind-checkout-orchestration-engine"]');
      await pill.click();
      await p.waitForTimeout(300);
      const inlineOpt = p.locator('[data-project-expand="northwind-checkout-orchestration-engine"] [data-expand-section="needs"] button[data-option]').first();
      const id = await inlineOpt.locator("xpath=ancestor::*[@data-ask-item][1]").getAttribute("data-ask-item");
      await inlineOpt.scrollIntoViewIfNeeded();
      await p.waitForTimeout(550);
      const armed = await waitArmed(inlineOpt);
      check(`${label} press 8 (inline row one-click): armed`, armed, { id });
      // Expand the same project's rail group to force rail reflow; inline card's own arming root must stay armed.
      const railTrig = p.locator('[data-needs-group-trigger="northwind-checkout-orchestration-engine"]');
      if (await railTrig.count()) {
        await railTrig.click();
        await p.waitForTimeout(60);
      }
      const stillArmed = await inlineOpt.evaluate((el) => !el.hasAttribute("disabled") && el.getAttribute("data-armed") === "true");
      check(`${label} press 8 (inline arming isolation): rail reflow leaves inline button armed`, stillArmed, { id });
      await inlineOpt.scrollIntoViewIfNeeded();
      const beforeScroll = (await readHealth(p)).scrollTop;
      await startWatch(p, id);
      await inlineOpt.click();
      const closed = await waitItemGone(p, id);
      check(`${label} press 8 (inline row one-click): answered, marked & stayed gone`, closed.closed && !closed.reappeared && closed.marks.includes("Answered ✓"), { id, marks: closed.marks, reappeared: closed.reappeared });
      cur = await verifyAfterClick(p, label, "press 8 (inline row)", beforeScroll, cur.badge);
    }

    // Press 9: Verify controls are still completely responsive after 8 real writes
    {
      await p.locator('[data-needs-filter="merge"]').click();
      await p.waitForTimeout(200);
      await p.locator('[data-needs-filter="all"]').click();
      await p.waitForTimeout(200);
      const nextQ = p.locator("[data-rail-needs] [data-ask-item] .p-rail-q").first();
      await nextQ.click();
      await p.locator("[data-ask-sheet]").waitFor();
      await p.locator('.p-sheet [data-sheet-back], .p-sheet button[aria-label="Close"]').first().click();
      const closed = await p.locator("[data-ask-sheet]").waitFor({ state: "detached", timeout: 5000 }).then(() => true, () => false);
      check(`${label} post-8-clicks: filters, sheet open and close still respond`, closed);
      await snap(p, `${label}-03-after-8-clicks`);
    }
  } finally {
    await ctx.close();
  }
}

const viewports = [
  { label: "1440", width: 1440, height: 900 },
  { label: "864", width: 864, height: 900 },
  { label: "390", width: 390, height: 844 },
  { label: "350", width: 350, height: 844 },
].filter((v) => !only || v.label === only);

try {
  for (const vp of viewports) {
    await runViewport(vp);
  }
} catch (e) {
  check(`ran to completion (${e instanceof Error ? e.message.split("\n")[0] : String(e)})`, false);
}

await browser.close();
check("zero pageerror", pageErrors.length === 0, pageErrors.length ? { pageErrors: pageErrors.slice(0, 5) } : {});
check("zero console errors", consoleErrors.length === 0, consoleErrors.length ? { consoleErrors: consoleErrors.slice(0, 5) } : {});
console.log(JSON.stringify({ failed: failures.length, checks: results.length }));
process.exit(failures.length ? 1 : 0);
