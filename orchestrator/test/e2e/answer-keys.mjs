// Every pane that draws answer buttons, found by visiting every view the nav lists (and every Scope and Board place
// Projects links to), runs the four key paths in a real browser. A pane that draws answers outside the key layer fails
// here. Usage: node test/e2e/answer-keys.mjs <isolated bb base URL>. Answers are intercepted: nothing is written.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkBase } from "./live-guard.ts";
import { MAIN, SECTIONS, TOOLS } from "../../app/nav.ts";

const base = checkBase(process.argv[2], false);
const { chromium } = await import("playwright-core");
const browser = await chromium.launch();
after(() => browser.close());
const url = (place) => `${base}/plugins/orchestrator/home/${place}`;

async function open(place) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(30000);
  const sent = [];
  await page.route("**/http/answer", (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ status: 409, contentType: "application/json", body: "{}" });
  });
  await page.goto(url(place), { waitUntil: "commit" });
  await page.waitForSelector("[data-orch]", { timeout: 60000 });
  await page.waitForTimeout(3000);
  return { page, sent };
}

/** The pane's rows as the key layer walks them: id, the card it answers, its answers by number. */
const rowsOf = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("[data-pane][data-focused] [data-key-row], [data-pane]:only-child [data-key-row]")]
      .filter((r) => !r.parentElement.closest("[data-key-row]"))
      .map((r) => ({
        id: r.dataset.keyRow,
        card: r.dataset.keyCard ?? null,
        options: [...r.querySelectorAll("[data-option]")].filter((b) => b.closest("[data-card]")?.dataset.card === r.dataset.keyCard).map((b) => ({ option: b.dataset.option, n: Number(b.dataset.optionNumber) })),
      })),
  );

const places = [];
before(async () => {
  const views = [...MAIN.map((m) => m.id), ...Object.keys(SECTIONS), ...TOOLS];
  const found = new Set(views);
  const { page } = await open("projects");
  for (const pick of ["board", "left"]) if (await page.locator(`[data-view-pick="${pick}"]`).count()) found.add(`projects?${pick === "board" ? "board=1" : "left=1"}`);
  const scopes = await page.locator("button", { hasText: /^Open Scope/ }).count();
  for (let i = 0; i < scopes; i++) {
    await page.goto(url("projects"), { waitUntil: "commit" });
    await page.waitForSelector("[data-orch]");
    await page.waitForTimeout(2000);
    await page.locator("button", { hasText: /^Open Scope/ }).nth(i).click();
    await page.waitForTimeout(1500);
    found.add(new URL(page.url()).pathname.replace(/^.*\/home\//, "") + new URL(page.url()).search);
  }
  await page.close();
  for (const place of found) {
    const { page: p } = await open(place);
    const answers = await p.locator("[data-option]").count();
    if (answers) places.push(place);
    const orphans = await p.evaluate(() => [...document.querySelectorAll("[data-option]")].filter((b) => {
      const row = b.closest("[data-key-row]");
      let outer = row;
      while (outer?.parentElement?.closest("[data-key-row]")) outer = outer.parentElement.closest("[data-key-row]");
      return !outer || !outer.dataset.keyCard;
    }).length);
    assert.equal(orphans, 0, `${place}: answer buttons outside a key row that names their card`);
    await p.close();
  }
  console.log(`# answer panes: ${places.join(", ")}`);
  assert.ok(places.length >= 3, "the fixture puts answers in Projects, Scope and Feed at least");
});

async function armed(page, row, n) {
  const r = `[data-key-row="${row.id}"]`;
  const o = `[data-option-number="${n}"]`;
  // the row may be the card itself (a Feed post) or hold it
  const b = page.locator(`${r}[data-card="${row.card}"] ${o}, ${r} [data-card="${row.card}"] ${o}`).first();
  await b.waitFor();
  await page.waitForFunction((el) => el.dataset.armed === "true" && !el.disabled, await b.elementHandle());
  return b;
}

async function select(page, rows, target) {
  const at = rows.findIndex((r) => r.id === target.id);
  for (let i = 0; i <= at; i++) await page.keyboard.press("j");
  const sel = await page.evaluate(() => document.querySelector("[data-key-row][data-selected]")?.dataset.keyRow);
  assert.equal(sel, target.id, "J walked to the row");
}

const settle = (page) => page.waitForTimeout(400);
const answerable = (rows) => rows.filter((r) => r.card && r.options.some((o) => o.n === 1) && r.options.some((o) => o.n === 2));

test("each answer pane: a digit after Tab to answer 2, with no card selected, sends nothing on Enter or Space", async () => {
  for (const [place, digit] of places.flatMap((p) => [[p, "1"], [p, "7"]])) {
    const { page, sent } = await open(place);
    const [a] = answerable(await rowsOf(page));
    assert.ok(a, `${place}: an answer pane with no card to answer`);
    await (await armed(page, a, 2)).focus();
    await page.keyboard.press(digit);
    await page.keyboard.press("Enter");
    await page.keyboard.press(" ");
    await settle(page);
    assert.deepEqual(sent, [], `${place}, ${digit}: the focused answer was sent`);
    await page.close();
  }
});

test("each answer pane: focus on A's answer, J/K to B, a number, Enter: never A; B's option 1 when B has answers", async () => {
  for (const place of places) {
    const { page, sent } = await open(place);
    const rows = await rowsOf(page);
    const [a] = answerable(rows);
    const b = rows.find((r) => r.id !== a?.id);
    if (!a || !b) {
      await page.close();
      continue;
    }
    await (await armed(page, a, 2)).focus();
    if (b.options.length) await armed(page, b, 1);
    await select(page, rows, b);
    await page.keyboard.press("1");
    await page.waitForTimeout(300);
    await page.keyboard.press("Enter");
    await settle(page);
    assert.ok(!sent.some((s) => s.id === a.card), `${place}: A's focused answer was sent`);
    const one = b.options.find((o) => o.n === 1);
    assert.deepEqual(sent.map((s) => [s.id, s.option]), one ? [[b.card, one.option]] : [], `${place}: B (${b.id})`);
    await page.close();
  }
});

test("each answer pane: J/K to a card, a number, then Enter sends that option on that card", async () => {
  for (const place of places) {
    const { page, sent } = await open(place);
    const rows = await rowsOf(page);
    const [a] = answerable(rows);
    assert.ok(a, `${place}: an answer pane with no card to answer`);
    await armed(page, a, 2);
    await select(page, rows, a);
    await page.keyboard.press("2");
    await page.waitForTimeout(300);
    await page.keyboard.press("Enter");
    await settle(page);
    assert.deepEqual(sent.map((s) => [s.id, s.option]), [[a.card, a.options.find((o) => o.n === 2).option]], place);
    await page.close();
  }
});

test("each answer pane: plain Enter on a focused answer still sends it", async () => {
  for (const place of places) {
    const { page, sent } = await open(place);
    const [a] = answerable(await rowsOf(page));
    assert.ok(a, `${place}: an answer pane with no card to answer`);
    const b = await armed(page, a, 2);
    await b.focus();
    await page.keyboard.press("Enter");
    await settle(page);
    assert.deepEqual(sent.map((s) => [s.id, s.option]), [[a.card, await b.getAttribute("data-option")]], place);
    await page.close();
  }
});

test("a digit in one of our menus (Delivered's project list), then Enter or Space, chooses nothing until focus moves", async () => {
  const { page } = await open("deliverables");
  const trigger = page.locator("[data-past-project]:visible").first();
  const before = (await trigger.textContent()).trim();
  await trigger.focus();
  await page.keyboard.press("Enter");
  const list = page.locator('[role="listbox"]');
  await list.waitFor();
  await page.keyboard.press("ArrowDown");
  await page.waitForFunction(() => document.activeElement?.closest("[data-orch-portal]") && document.activeElement.getAttribute("role") === "option");
  const focused = await page.evaluate(() => document.activeElement.textContent.trim());
  for (const digit of ["1", "7"]) {
    await page.keyboard.press(digit);
    await page.keyboard.press("Enter");
    await page.keyboard.press(" ");
    await settle(page);
    assert.equal(await list.count(), 1, `${digit}: the list is still open, nothing chosen`);
  }
  await page.keyboard.press("Escape");
  await settle(page);
  assert.equal((await trigger.textContent()).trim(), before, `the project filter stayed ${before} (focus was on ${focused})`);
  await page.close();
});

test("a phone with a post open over the Feed: J/K never select a post under it, and a number then Enter sends nothing", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const sent = [];
  await page.route("**/http/answer", (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ status: 409, contentType: "application/json", body: "{}" });
  });
  await page.goto(url("home"), { waitUntil: "commit" });
  await page.waitForSelector("[data-orch]", { timeout: 60000 });
  await page.waitForTimeout(3000);
  await page.locator("[data-feed] [data-key-row] button", { hasText: /^Open$/ }).first().click();
  await page.locator(".k-overlay").waitFor();
  assert.equal(await page.locator("[data-feed-scroll][inert]").count(), 1, "the covered list is inert");
  for (const k of ["j", "j", "k"]) await page.keyboard.press(k);
  const covered = await page.evaluate(() => !!document.querySelector("[inert] [data-key-row][data-selected], [data-key-row][inert][data-selected]"));
  assert.equal(covered, false, "a post under the open one was selected");
  await page.keyboard.press("1");
  await page.keyboard.press("Enter");
  await settle(page);
  const inOverlay = await page.evaluate(() => !!document.querySelector(".k-overlay [data-key-row][data-selected]"));
  if (!inOverlay) assert.deepEqual(sent, [], "nothing selected on screen, so nothing is sent");
  await page.close();
});
