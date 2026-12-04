import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { checkBase } from "./live-guard.ts";

const { values } = parseArgs({
  options: {
    base: { type: "string" },
    entry: { type: "string" },
    card: { type: "string" },
    remaining: { type: "string" },
    theme: { type: "string", default: "light" },
    out: { type: "string" },
  },
});
const base = checkBase(values.base, false);
const { entry, card, remaining, theme, out } = values;
assert.ok(entry && card && out, "Pass --entry KEY, --card ID and --out DIR from a seeded isolated bb");
assert.ok(theme === "light" || theme === "dark", "Pass --theme light or --theme dark");
mkdirSync(out, { recursive: true });

const { chromium } = await import("playwright-core");
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, colorScheme: theme });
  await page.route("**/*", (route) => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /react error|hooks|plugin .*crashed/i.test(message.text())) errors.push(message.text());
  });
  const crashed = page.getByText("plugin orchestrator crashed", { exact: true });
  const shot = (step) => page.screenshot({ path: join(out, `${theme}-${step}.png`) });
  const scopeEntry = (key) => page.locator(`[data-scope-entry=${JSON.stringify(key)}]`);
  const cardRow = page.locator(`[data-card=${JSON.stringify(card)}]`);
  await page.goto(`${base}/plugins/orchestrator/home/scope/${encodeURIComponent(entry)}`);
  await scopeEntry(entry).waitFor();
  const yes = cardRow.locator('[data-option="1"][data-armed="true"]');
  await yes.waitFor();
  assert.match(await yes.innerText(), /Yes, scoping is done/);
  await shot("before");

  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url() === `${base}/api/v1/plugins/orchestrator/http/answer` && r.request().method() === "POST"),
    yes.click(),
  ]);
  const payload = await response.json();
  console.log(JSON.stringify({ status: response.status(), payload, via: response.request().postDataJSON().via }));
  assert.equal(response.status(), 200);
  assert.equal(payload.ok, true);
  assert.equal(response.request().postDataJSON().via, "desktop");

  const expected = remaining ? scopeEntry(remaining) : page.locator("[data-scope-empty]").getByText("Nothing is scoping", { exact: true });
  try {
    await expected.or(crashed).first().waitFor({ timeout: 10_000 });
    assert.equal(await crashed.count(), 0, "bb rendered its crash boundary after the yes");
    assert.ok(await expected.isVisible());
    assert.equal(await cardRow.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await shot("after");
    if (errors.length) console.error(errors.join("\n"));
  }

  await page.locator('[data-feed-filter="needs"]').click();
  await page.getByText("All caught up", { exact: true }).waitFor();
  assert.equal(await cardRow.count(), 0);
  assert.deepEqual(errors, []);
  await shot("needs-you");
} finally {
  await browser.close();
}
