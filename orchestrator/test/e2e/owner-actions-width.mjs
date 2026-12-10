// Owner actions in Other asks on a foldable held sideways, in a real browser, against a seeded bb only (live-guard.ts).
// It needs open owner actions with no project. node test/e2e/owner-actions-width.mjs <base URL> [--live]
// The camera side's safe area leaves Projects about 450-520 px; no element in the box may be wider than the box, and
// nothing may scroll sideways.
import { checkBase } from "./live-guard.ts";
const argv = process.argv.slice(2);
const base = checkBase(argv.find((a) => a !== "--live"), argv.includes("--live"));
const { chromium } = await import("playwright-core");
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
const SIZES = [{ width: 951, height: 669 }, { width: 890, height: 626 }];
const browser = await chromium.launch();
let failed = 0;
try {
  for (const viewport of SIZES) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 3, hasTouch: true, isMobile: true, userAgent: UA });
    await ctx.route("**/*", (r) => {
      const q = r.request(), u = new URL(q.url());
      return u.origin === base && !(q.method() !== "GET" && u.pathname.includes("/http/")) ? r.continue() : r.abort();
    });
    const page = await ctx.newPage();
    await (await ctx.newCDPSession(page)).send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, bottom: 21, left: 0, right: 59 } });
    await page.goto(`${base}/plugins/orchestrator/home/projects`, { waitUntil: "commit", timeout: 120000 });
    await page.locator("[data-move-projects]").waitFor({ timeout: 120000 });
    await page.waitForTimeout(3000);
    const m = await page.evaluate(() => {
      const h2 = [...document.querySelectorAll(".move-group>h2")].find((e) => e.textContent.includes("Other asks"));
      const box = h2?.nextElementSibling;
      if (!box) return null;
      const b = box.getBoundingClientRect();
      const wider = [...box.querySelectorAll("*")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > b.right + 0.5 || r.left < b.left - 0.5); });
      const sideways = [...document.querySelectorAll("[data-orch], [data-orch] *")].filter((e) => /auto|scroll/.test(getComputedStyle(e).overflowX) && e.scrollWidth > e.clientWidth + 1);
      const rows = [...box.querySelectorAll("li[data-card]")].map((e) => e.getBoundingClientRect().height);
      return { box: Math.round(b.width), wider: wider.length, sideways: sideways.length, rows: rows.length, rowMax: Math.round(Math.max(0, ...rows)), headings: box.querySelectorAll("[role=heading]").length };
    });
    const at = `${viewport.width}x${viewport.height}`;
    const fails = !m ? ["no Other asks box: seed open owner actions without a project"] : [
      m.wider && `${m.wider} elements wider than the ${m.box} px box`,
      m.sideways && `${m.sideways} sideways scrollers`,
      !m.rows && "no owner-action rows in the box",
      m.rowMax > 100 && `a collapsed row is ${m.rowMax} px tall`,
      m.headings && `${m.headings} headings inside the box`,
    ].filter(Boolean);
    console.log(`${fails.length ? "FAIL" : "ok  "} ${at} ${JSON.stringify(m)}${fails.length ? `  ${fails.join("; ")}` : ""}`);
    failed += fails.length ? 1 : 0;
    await ctx.close();
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
