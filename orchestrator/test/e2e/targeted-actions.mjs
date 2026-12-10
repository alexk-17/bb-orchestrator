import assert from "node:assert/strict";
import { after, test } from "node:test";
import { checkBase } from "./live-guard.ts";

const [given, card, proofA, proofB] = process.argv.slice(2);
const base = checkBase(given, false);
assert.ok(card && proofA && proofB && proofA !== proofB, "Supply a card with two options and two separate proofs in review");
const { chromium } = await import("playwright-core");
const browser = await chromium.launch();
after(() => browser.close());
const url = base + "/plugins/orchestrator/home";

async function focusSecondAnswer(page) {
  await page.goto(url + "/projects");
  const row = page.locator(`[data-owner-row][data-key-card="${card}"]`);
  const second = row.locator('[data-option-number="2"]');
  await second.waitFor();
  await page.waitForFunction(el => !el.disabled, await second.elementHandle());
  await second.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  assert.ok(await second.evaluate(el => el === document.activeElement));
  return { row, second };
}

test("a number without a selected row suppresses Enter until focus moves", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  try {
    const { second } = await focusSecondAnswer(page);
    assert.equal(await page.locator("[data-owner-row][data-selected]").count(), 0);
    const answers = [];
    await page.route("**/http/answer", r => {
      answers.push(r.request().postDataJSON());
      return r.fulfill({ status: 409, body: "{}" });
    });
    await page.keyboard.press("1");
    await page.getByText("Select a card first: J / K", { exact: true }).waitFor();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(350);
    assert.deepEqual(answers, []);
    await page.keyboard.press("Tab");
    await second.focus();
    const sent = page.waitForRequest(r => r.url().endsWith("/http/answer"));
    await page.keyboard.press("Enter");
    const body = (await sent).postDataJSON();
    assert.deepEqual([body.id, body.option], [card, await second.getAttribute("data-option")]);
  } finally { await page.close(); }
});

test("plain Enter sends the focused answer", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  try {
    const { second } = await focusSecondAnswer(page);
    const expected = await second.getAttribute("data-option");
    await page.route("**/http/answer", r => r.fulfill({ status: 409, body: "{}" }));
    const sent = page.waitForRequest(r => r.url().endsWith("/http/answer"));
    await page.keyboard.press("Enter");
    const body = (await sent).postDataJSON();
    assert.deepEqual([body.id, body.option], [card, expected]);
  } finally { await page.close(); }
});

test("Enter submits the numbered pick after Tab focused a different option", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  try {
    const { row } = await focusSecondAnswer(page);
    const count = await page.locator("[data-owner-row]").count();
    for (let i = 0; i < count; i++) {
      await page.keyboard.press("j");
      if (await row.evaluate(el => el.hasAttribute("data-selected"))) break;
    }
    assert.ok(await row.evaluate(el => el.hasAttribute("data-selected")));
    const expected = await row.locator('[data-option-number="1"]').getAttribute("data-option");
    await page.route("**/http/answer", r => r.fulfill({ status: 409, body: "{}" }));
    await page.keyboard.press("1");
    const sent = page.waitForRequest(r => r.url().endsWith("/http/answer"));
    await page.keyboard.press("Enter");
    const body = (await sent).postDataJSON();
    assert.deepEqual([body.id, body.option], [card, expected]);
  } finally { await page.close(); }
});

test("Enter sends no answer after a status row rejects a numbered pick", async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(20000);
  try {
    await page.goto(url + "/projects");
    const rows = page.locator("[data-owner-row]");
    const a = rows.and(page.locator(`[data-key-card="${card}"]`));
    const button = a.locator('[data-option-number="2"]');
    const b = rows.filter({ has: page.getByRole("textbox", { name: "Reply to the status ask" }) }).first();
    await button.waitFor();
    await page.waitForFunction(el => !el.disabled, await button.elementHandle());
    assert.notEqual(await a.getAttribute("data-owner-row"), await b.getAttribute("data-owner-row"));
    const answers = [];
    await page.route("**/http/answer", r => {
      answers.push(r.request().postDataJSON());
      return r.fulfill({ status: 409, body: "{}" });
    });
    await button.focus();
    assert.ok(await button.evaluate(el => document.activeElement === el));
    const count = await rows.count();
    for (let i = 0; i < count; i++) {
      await page.keyboard.press("j");
      if (await b.evaluate(el => el.hasAttribute("data-selected"))) break;
    }
    assert.ok(await b.evaluate(el => el.hasAttribute("data-selected")));
    await page.keyboard.press("1");
    await page.getByText("This row has no numbered answers", { exact: true }).waitFor();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(350);
    assert.deepEqual(answers, []);
  } finally { await page.close(); }
});

test("a deep link restored in pane B preserves the draft in pane A", async () => {
  const page = await browser.newPage({ viewport: { width: 2560, height: 1440 } });
  page.setDefaultTimeout(20000);
  try {
    await page.addInitScript(id => {
      const pane = (key, params) => ({ kind: "pane", id: key, route: { view: "deliverables", path: [], params } });
      localStorage.setItem("orchestrator.layout.v2", JSON.stringify({ v: 2, focus: "b",
        root: { kind: "split", id: "split", dir: "col", sizes: [0.5, 0.5], children: [pane("a", {}), pane("b", { item: id })] } }));
    }, proofB);
    await page.goto(url + "/deliverables/" + proofB);
    const a = page.locator("[data-pane=a]");
    const b = page.locator("[data-pane=b]");
    await b.locator(`[data-shown="${proofB}"]`).waitFor();
    await a.locator(`[data-review-row="${proofA}"]`).click();
    await a.locator(`[data-changes="${proofA}"]`).click();
    const draft = a.locator(`[data-changes-text="${proofA}"]`);
    await draft.fill("Please clarify the opening hours.");
    const header = b.locator("[data-pane-header]");
    await header.click({ position: { x: (await header.boundingBox()).width / 2, y: 14 } });
    await page.locator("[data-page-sidebar] [data-nav=projects]").first().click();
    await b.locator("[data-move-projects]").waitFor();
    await page.waitForURL("**/projects");
    await page.waitForTimeout(1200);
    await page.goBack();
    await page.waitForTimeout(800);
    await b.locator(`[data-shown="${proofB}"]`).waitFor();
    await page.waitForTimeout(400);
    assert.deepEqual(await draft.evaluateAll(fields => fields.map(field => field.value)), ["Please clarify the opening hours."]);
  } finally { await page.close(); }
});
