import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { checkBase } from "./live-guard.ts";

const base = checkBase(process.argv[2], false);
const browser = await chromium.launch();
try {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 390, reducedMotion: "reduce" });
    let finish;
    const pending = new Promise(resolve => { finish = resolve });
    await page.route("**/http/answer", async route => {
      await pending;
      await route.fulfill({ status: 503, json: { ok: false, error: { message: "Test response" } } });
    });
    await page.goto(base + "/plugins/orchestrator/home/projects");
    const list = page.locator("[data-move-projects]");
    const reply = list.locator(".move-actions > .owner-reply").first();
    await reply.waitFor();
    const tags = await list.locator(".move-tag").evaluateAll(tags => tags.map(tag => ({
      label: tag.textContent,
      icons: tag.querySelectorAll("svg").length,
    })));
    assert.ok(tags.length);
    for (const tag of tags) assert.equal(tag.icons, 1, tag.label);

    await reply.locator("textarea").fill("Test reply");
    const send = reply.getByRole("button", { name: "Send", exact: true });
    await send.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector(".move-actions > .owner-reply button[data-armed=true]"));
    const before = await send.boundingBox();
    await send.click();
    const spinner = send.locator(".move-spin");
    await spinner.waitFor();
    assert.equal(await list.locator(".move-spin").count(), 1);
    assert.equal(await send.getAttribute("aria-busy"), "true");
    assert.deepEqual(await send.boundingBox(), before);
    assert.equal(await spinner.evaluate(el => getComputedStyle(el).animationName), "none");
    finish();
    await spinner.waitFor({ state: "hidden" });
    await page.close();
  }
} finally {
  await browser.close();
}
