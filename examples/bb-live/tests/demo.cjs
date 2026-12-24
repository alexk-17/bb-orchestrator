const { chromium } = require(
    process.env.PLAYWRIGHT_CORE || "../../../orchestrator/node_modules/playwright-core",
  ),
  assert = require("node:assert/strict"),
  path = require("path");
const { pathToFileURL } = require("url");
const demoFile = process.argv[2] || path.join(__dirname, "../build/simulation.html");
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    const p = await b.newPage({ viewport: { width: 520, height: 660 } });
    p.setDefaultTimeout(8000);
    const err = [];
    p.on("pageerror", (e) => err.push(e.message));
    p.on("request", (r) => {
      if (!r.url().startsWith("file:")) err.push(r.resourceType());
    });
    await p.goto(pathToFileURL(path.resolve(demoFile)).href);
    const click = (q) => p.locator(q).first().click();
    await click("#pauseDemo");
    assert.equal(await p.locator("#pauseDemo").innerText(), "Resume");
    const first = await p.evaluate(() => board.find((row) => row.id === "sim1"));
    await click("#advance");
    assert.equal(await p.locator(".runDial").first().innerText(), "82%");
    const next = await p.evaluate(() => board.find((row) => row.id === "sim1"));
    assert.equal(first.checkpoint.percent, 64);
    assert.equal(next.checkpoint.percent, 82);
    assert.equal(next.updated, first.updated);
    assert.equal(next.active, false);
    assert.deepEqual(next.plan, first.plan);
    await click("#advance");
    await p.locator(".score").first().waitFor();
    await click("#resetDemo");
    await p.locator(".runDial").first().waitFor();
    assert.equal(await p.locator(".runDial").first().innerText(), "64%");
    await click("#pauseDemo");
    for (const width of [520, 710, 810, 1110, 1300, 1500]) {
      await p.setViewportSize({ width, height: 740 });
      assert(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.getElementById("stream").scrollWidth <=
              document.getElementById("stream").clientWidth + 1,
        ),
        "overflow " + width,
      );
    }
    for (let i = 1; i <= 20; i++) {
      await click(".person[data-value=sim" + i + "]");
      await p.locator("#overview .planSteps").waitFor();
      await click("#overview .talk");
      await p.waitForFunction((id) => active === id && state()?.loaded, "sim" + i);
      assert.equal(await p.locator("#history .topics").count(), 0);
    }
    await click(".person[data-value=sim0]");
    await p.waitForSelector("#history button.topic");
    assert(!(await p.evaluate(() => !!window.webkit?.messageHandlers?.live)));
    await click(".person[data-value=sim1]");
    await click("#overview .talk");
    await click(".draftScope");
    assert.match(await p.locator("#draft").inputValue(), /200 cases/);
    await click("#send");
    await p.waitForFunction(() => document.querySelector("#history").innerText.includes("Revised plan"));
    assert.match(await p.locator("#history").innerText(), /\$16.00/);
    await click(".person[data-value=sim0]");
    await p.waitForSelector('#updates .openUpdate[data-value="sim3"]');
    await p.fill("#draft", "Use the mobile QA slot");
    await p.locator("#draft").press("Enter");
    await p.waitForFunction(() => document.querySelector("#history").innerText.includes("Mobile QA is next"));
    assert.equal(await p.locator('#updates .openUpdate[data-value="sim3"]').count(), 0);
    assert.equal(await p.evaluate(() => localStorage.length), 0);
    assert.deepEqual(err, []);
    console.log(
      "Demo passed. Timeline, 6 widths, 20 summaries and chats, scope edit and QA decision. No external requests.",
    );
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
