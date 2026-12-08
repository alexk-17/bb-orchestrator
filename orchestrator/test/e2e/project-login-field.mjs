import assert from "node:assert/strict";
import { checkBase } from "./live-guard.ts";

const base = checkBase(process.argv[2], false);
const slug = process.argv[3];
if (!slug) throw new Error("Supply the project with a pending paste-enabled login card.");
const { chromium } = await import("playwright-core");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.goto(`${base}/plugins/orchestrator/home/projects`, { waitUntil: "commit" });
  const row = page.locator("[data-move-row]").filter({ has: page.getByRole("button", { name: slug, exact: true }) });
  const message = row.getByRole("textbox", { name: `Message to lead:${slug}` });
  await message.waitFor();
  await row.getByRole("button", { name: "Answer", exact: true }).click();
  await row.locator("input[type=password][data-paste]").waitFor();
  assert.equal(await message.count(), 0, "The login code must have only the secure destination.");
  assert.equal(await row.locator("input:not([type=file]):visible,textarea:visible").count(), 1);
  await row.getByRole("button", { name: "Answer", exact: true }).click();
  await message.waitFor();
} finally {
  await browser.close();
}
