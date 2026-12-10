// A Delivered pane shows the proof its own address names, and nothing else changes it: a link lands on the pane already
// showing that proof (or changes one pane), a draft in another pane survives, and A A approves the proof on screen.
// Usage: node test/e2e/delivered-panes.mjs <isolated bb base URL>. Approvals are intercepted: nothing is written.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkBase } from "./live-guard.ts";

const base = checkBase(process.argv[2], false);
const { chromium } = await import("playwright-core");
const browser = await chromium.launch();
after(() => browser.close());
const home = `${base}/plugins/orchestrator/home`;
const pane = (id, route) => ({ kind: "pane", id, route });
const proof = (id) => ({ view: "deliverables", path: [], params: { item: id } });

async function open(layout, width, place = "projects") {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  await ctx.addInitScript((l) => {
    if (sessionStorage.getItem("seeded")) return;
    localStorage.setItem("orchestrator.layout.v2", JSON.stringify(l));
    sessionStorage.setItem("seeded", "1");
  }, layout);
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const sent = [];
  await page.route("**/deliverables/approve", (r) => {
    sent.push(r.request().postDataJSON());
    return r.fulfill({ status: 409, contentType: "application/json", body: "{}" });
  });
  await page.goto(`${home}/${place}`, { waitUntil: "commit" });
  await page.waitForSelector("[data-orch]", { timeout: 60000 });
  await page.waitForTimeout(3000);
  return { page, sent, close: () => ctx.close() };
}

/** A link from outside the pane: bb's address changes without our router writing it. */
async function link(page, place) {
  await page.evaluate((url) => {
    history.pushState(history.state, "", url);
    dispatchEvent(new PopStateEvent("popstate", { state: history.state }));
  }, `${home}/${place}`);
  await page.waitForTimeout(1200);
}

const focused = (page) => page.evaluate(() => document.querySelector("[data-pane][data-focused]")?.getAttribute("data-pane") ?? null);
const shows = (page, p, id) => page.locator(`[data-pane="${p}"] [data-approve="${id}"]`).count();

let A;
let B;
before(async () => {
  const { page, close } = await open({ v: 2, focus: "p", root: pane("p", { view: "deliverables", path: [], params: {} }) }, 390, "deliverables");
  const ids = await page.evaluate(() => [...new Set([...document.querySelectorAll("[data-approve]")].map((b) => b.getAttribute("data-approve")))]);
  await close();
  [A, B] = ids;
  assert.ok(A && B, `two proofs in review (found ${ids.length})`);
});

// three panes of at least 320 px each beside bb's own sidebars; narrower, the panes page one at a time
const WIDE = 1920;
const split = () => ({ v: 2, focus: "p3", root: { kind: "split", id: "s", dir: "row", sizes: [1 / 3, 1 / 3, 1 / 3], children: [pane("p1", proof(A)), pane("p2", proof(B)), pane("p3", { view: "projects", path: [], params: {} })] } });

test("A in one pane, B in another: links both ways focus the pane showing it, and a draft in the other pane survives", async () => {
  const { page, close } = await open(split(), WIDE);
  assert.equal(await shows(page, "p1", A), 1, "p1 shows A");
  assert.equal(await shows(page, "p2", B), 1, "p2 shows B");
  await page.locator(`[data-pane="p2"] [data-next-text="${B}"]`).fill("keep this draft");
  for (const [place, p] of [[`deliverables/${A}`, "p1"], [`deliverables/${B}`, "p2"], [`deliverables/deliverable%3A${A}`, "p1"], [`home/delivered/deliverable%3A${B}`, "p2"]]) {
    await link(page, place);
    assert.equal(await focused(page), p, `${place} focuses ${p}`);
    assert.equal(await shows(page, "p1", A), 1, `${place}: p1 still shows A`);
    assert.equal(await shows(page, "p2", B), 1, `${place}: p2 still shows B`);
    assert.equal(await page.locator(`[data-pane="p2"] [data-next-text="${B}"]`).inputValue(), "keep this draft", `${place}: the draft in p2 survives`);
  }
  await close();
});

test("a pick (J/K) in one pane changes that pane only; the other pane's proof and draft stay", async () => {
  const { page, close } = await open(split(), WIDE);
  await page.locator(`[data-pane="p2"] [data-next-text="${B}"]`).fill("keep this draft");
  await page.locator('[data-pane="p1"] h1').first().click();
  for (let i = 0; i < 4 && !(await page.locator(`[data-pane="p1"] [data-key-row="${B}"][data-selected]`).count()); i++) {
    await page.keyboard.press("j");
    await page.waitForTimeout(600);
  }
  assert.equal(await shows(page, "p1", B), 1, "p1 now shows B");
  assert.match(page.url(), new RegExp(`/deliverables/${B}$`), "the address is p1's pick");
  assert.equal(await page.locator(`[data-pane="p2"] [data-next-text="${B}"]`).inputValue(), "keep this draft", "p2 keeps its draft");
  await link(page, `deliverables/${A}`);
  assert.equal(await focused(page), "p1", "no pane showed A: the focused Delivered pane takes it");
  assert.equal(await shows(page, "p1", A), 1);
  assert.equal(await page.locator(`[data-pane="p2"] [data-next-text="${B}"]`).inputValue(), "keep this draft", "a link aimed at p1 leaves p2's draft");
  await close();
});

for (const width of [1440, 390]) {
  test(`${width} px: after a link to A, A A approves A, never the proof selected before`, async () => {
    const { page, sent, close } = await open({ v: 2, focus: "p", root: pane("p", proof(B)) }, width, `deliverables/${B}`);
    await page.locator(`[data-approve="${B}"]`).first().waitFor();
    await page.keyboard.press("j");
    await page.keyboard.press("k");
    await link(page, `deliverables/${A}`);
    await page.locator(`[data-approve="${A}"]`).first().waitFor();
    await page.locator("[data-orch]").first().click({ position: { x: 2, y: 2 } }).catch(() => {});
    await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur());
    await page.keyboard.press("a");
    await page.keyboard.press("a");
    await page.waitForTimeout(800);
    assert.deepEqual(sent.map((s) => s.id), [A], `approved ${JSON.stringify(sent.map((s) => s.id))}`);
    await close();
  });
}
