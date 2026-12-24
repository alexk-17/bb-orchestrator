// Browser smoke test. Replace the native bridge before any application script runs.
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { chromium } = require(
  process.env.PLAYWRIGHT_CORE || "../../../orchestrator/node_modules/playwright-core",
);

async function checkLeadMeters(page, shot) {
  const task = (id) => page.locator('#leads .task[data-value="thr_' + id + '"]');
  const bars = page.locator("#leads .task .meter");
  assert.equal(await bars.count(), 3);
  assert.equal(await page.locator("#home .meter").count(), 0);
  assert.equal(await task(1).locator(".meter").getAttribute("aria-valuenow"), "64");
  assert.equal(await task(2).locator(".waiting").count(), 1);
  assert.equal(await task(3).locator(".idle").count(), 1);
  const fixture = () => {
    const base = window.testBoard;
    const additions = Array.from({ length: 17 }, (_, i) => ({
      ...base[3],
      id: "thr_" + (i + 4),
      title: "Project " + (i + 4),
      updated: Date.now() - (i + 4) * 60000,
    }));
    Object.assign(additions[0], { active: true, title: "Build" });
    Object.assign(additions[1], { title: "Rollout", summary: "The project is on step 3 of 4." });
    Object.assign(additions[2], { title: "API", summary: "See PR #56." });
    Object.assign(additions[3], { title: "Metrics", summary: "Snapshot 2/12. Recall 91%." });
    Object.assign(additions[4], { title: "Mobile", stale: true, progress: base[1].progress });
    Object.assign(additions[5], { title: "Reports", progress: { percent: 100, count: "20 / 20" } });
    Object.assign(additions[6], { title: "Search" });
    Object.assign(additions[7], {
      title: "Import",
      active: true,
      progress: { percent: 0, count: "0 / 50" },
    });
    Object.assign(additions[8], { title: "Release", summary: "See PR #42 and PR #56." });
    const child = {
      ...base[1],
      role: "thread",
      parent: "thr_10",
      id: "thr_child",
      title: "Indexing",
      summary: "The indexer has processed 38 of 100 batches.",
      progress: { percent: 38, count: "38 / 100 batches" },
    };
    window.liveReceive({ kind: "board", data: [...base, ...additions, child] });
  };
  await page.evaluate(fixture);
  await page.evaluate(() => {
    window.savedGitHub = extras.github;
    window.liveReceive({
      kind: "github",
      data: [
        ...extras.github.data,
        {
          number: 56,
          title: "API",
          passed: 5,
          failed: 1,
          skip: 2,
          total: 12,
          url: "https://github.com/example/demo/pull/56",
        },
      ],
    });
  });
  assert.equal(await bars.count(), 20);
  assert(await bars.evaluateAll((nodes) => nodes.every((el) => el.offsetWidth > 80 && el.offsetHeight >= 4)));
  assert.equal(await task(4).locator(".working").count(), 1);
  assert.equal(await task(5).locator(".stages .current").count(), 1);
  assert.equal(await task(5).locator(".stages i").count(), 4);
  assert.match(await task(6).innerText(), /8\/12/);
  assert.equal(await task(6).locator(".failed").count(), 1);
  assert.equal(await task(7).locator(".unmeasured").count(), 1);
  assert.equal(await task(8).locator(".offline").count(), 1);
  assert.equal(await task(9).locator(".meter").getAttribute("aria-valuenow"), "100");
  assert.equal(await task(10).locator(".meter").getAttribute("aria-valuenow"), "38");
  assert.equal(await task(11).locator(".meter").getAttribute("aria-valuenow"), "0");
  assert.equal(await task(12).locator(".checks").count(), 0);
  assert.equal(await page.locator("#leads .unmeasured[aria-valuenow]").count(), 0);
  await shot("leadBars");
  await task(5).click();
  assert.equal(await page.locator("#overview .stages .current").count(), 1);
  await task(6).click();
  assert.match(await page.locator("#overview .leadProgress").innerText(), /8 of 12 checks finished/);
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.liveReceive({ kind: "board", error: true }));
  assert.equal(await page.locator("#leads .meter.offline").count(), 20);
  await page.evaluate(fixture);
  assert.equal(await task(1).locator(".meter").getAttribute("aria-valuenow"), "64");
  assert.equal(await task(6).locator(".checks").count(), 1);
  await page.evaluate(() => window.liveReceive({ kind: "github", error: true }));
  assert.equal(await task(6).locator(".checks").count(), 0);
  await page.evaluate(() => {
    window.liveReceive(window.savedGitHub);
    window.liveReceive({ kind: "board", data: window.testBoard });
  });
}

async function checkPlanRefresh(page, shot) {
  const task = (id) => page.locator('#leads .task[data-value="thr_' + id + '"]');
  const refresh = (mode) =>
    page.evaluate((mode) => {
      const data = structuredClone(window.testBoard);
      const plan = {
        updated: Date.now() - 240000,
        steps: [
          { state: "done", title: "Freeze the baseline" },
          { state: "current", title: "Evaluate the retry group" },
          { state: "skipped", title: "Add a third cohort" },
          { state: "done", title: "Prepare the comparison table" },
          { state: "next", title: "Review failure cases" },
        ],
      };
      data[1].plan = plan;
      data[2].plan = plan;
      if (mode === "active") data[1].progress = null;
      data[3].title = "Experiment review";
      data[3].summary = "The comparison table is ready for review.";
      data[3].plan = structuredClone(plan);
      if (mode === "waiting" || mode === "sample" || mode === "expired") {
        data[3].plan.wait = "Confirm access";
        if (mode !== "waiting")
          data[3].checkpoint = {
            updated: Date.now() - (mode === "expired" ? 7200100 : 0),
            percent: 82,
            count: "820 / 1,000 units",
            source: "Evaluation runner · Retry comparison",
          };
      }
      if (mode === "next") {
        data[3].plan.steps[1].state = "done";
        data[3].plan.steps[4].state = "current";
        data[3].plan.steps[4].title = "<img src=x> & QA";
      }
      if (mode === "partial" || mode === "missing") delete data[3].plan;
      if (mode === "old") data[3].plan.updated = Date.now() - 13 * 3600000;
      if (mode.startsWith("run")) {
        data[3].active = true;
        data[3].plan.run = { percent: 34, count: "17 / 50" };
        if (mode === "runOld") data[3].plan.updated = Date.now() - 3 * 3600000;
        if (mode === "runHeld") data[3].plan.held = true;
      }
      window.liveReceive({ kind: "board", data, partial: mode === "partial" });
    }, mode);
  await refresh("first");
  assert.match(await task(1).innerText(), /64%/);
  assert.match(await task(2).innerText(), /Needs input/);
  assert.match(await task(3).innerText(), /2\/4/);
  assert.equal(await task(3).locator(".planMeter .past").count(), 2);
  assert.equal(await task(3).locator(".planMeter i").count(), 4);
  await refresh("active");
  assert.equal(await page.locator("#updates .planMeter").count(), 1);
  assert.match(await page.locator("#updates").innerText(), /Evaluate the retry group/);
  await refresh("first");
  await task(3).click();
  const steps = page.locator("#overview .planSteps");
  assert.equal(await steps.locator("li").count(), 5);
  assert.equal(await steps.locator(".skipped").count(), 1);
  await shot("plan");
  await refresh("waiting");
  assert.match(await task(3).innerText(), /Waiting/);
  assert.match(await page.locator("#overview").innerText(), /Confirm access/);
  await refresh("sample");
  assert.match(await task(3).innerText(), /82%/);
  assert.doesNotMatch(await page.locator("#overview").innerText(), /Confirm access/);
  assert.match(await page.locator("#overview .runRow").innerText(), /820 \/ 1,000 units/);
  assert.match(await page.locator("#overview .projectPlan").innerText(), /2\/4 steps done/);
  await shot("checkpoint");
  await refresh("partial");
  assert.match(await task(3).innerText(), /82%/);
  await refresh("expired");
  assert.match(await task(3).innerText(), /Waiting/);
  assert.equal(await page.locator("#overview .runRow").count(), 0);
  await refresh("first");
  await refresh("partial");
  assert.match(await task(3).innerText(), /2\/4/);
  await refresh("next");
  assert.match(await task(3).innerText(), /3\/4/);
  assert.match(await steps.locator(".current").innerText(), /<img src=x> & QA/);
  assert.equal(await steps.locator("img").count(), 0);
  await refresh("old");
  assert.match(await task(3).innerText(), /Last plan · 13h ago/);
  assert.match(await page.locator(".projectPlan").innerText(), /Last reported plan/);
  await refresh("run");
  assert.match(await task(3).innerText(), /34%/);
  assert.equal(await page.locator("#overview .runRow").count(), 1);
  assert.equal(await page.locator("#overview .planMeter").count(), 1);
  await refresh("runOld");
  assert.doesNotMatch(await task(3).innerText(), /%/);
  await refresh("runHeld");
  assert.match(await task(3).innerText(), /On hold/);
  await refresh("missing");
  assert.equal(await task(3).locator(".planMeter").count(), 0);
  await page.keyboard.press("Escape");
  await page.evaluate(() => window.liveReceive({ kind: "board", data: window.testBoard }));
}

async function checkProjectTags(page) {
  await page.evaluate(() => {
    const data = structuredClone(window.testBoard);
    data[3].title = "VAR";
    window.tagHistory = state().messages;
    window.histories = {
      thr_0: [
        { role: "user", text: "What about VAR?" },
        { role: "assistant", text: "VAR and Evaluation are running. VAR is ahead." },
        { role: "assistant", text: "APP-2 and PR #42 passed." },
        { role: "assistant", text: "A variable in ```VAR``` or var x = 4;" },
        {
          role: "assistant",
          text: "Change the scope?\n| Experiment | Cases | Recall |\n|---|---|---|\n| A | 400 | 85% |\n| B | 400 | 91% |",
        },
      ],
    };
    window.liveReceive({ kind: "board", data });
    requestHistory();
  });
  await page.waitForFunction(() =>
    document.querySelector("#history .draftScope")?.textContent.includes("200 cases"),
  );
  assert.equal(await page.locator(".me .topic").count(), 0);
  assert.equal(await page.locator("button.topic").count(), 3);
  assert.equal(await page.locator(".topic.general").count(), 2);
  assert.equal(await page.locator(".comparison .score").count(), 2);
  await page.locator(".draftScope").click();
  assert.match(await page.locator("#draft").inputValue(), /200 cases/);
  await page.locator("#draft").fill("Don't replace this draft");
  await page.locator(".draftScope").click();
  await page.locator('.topic[data-value="thr_3"]').click();
  assert.equal(await page.locator("#overview h1").innerText(), "VAR");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#draft").inputValue(), "Don't replace this draft");
  assert.equal(await page.evaluate(() => window.testPosts.length), 0);
  await page.locator("#draft").fill("");
  await page.evaluate(() => {
    const data = structuredClone(window.testBoard);
    data[3].summary = "PR #42 and APP-2";
    window.liveReceive({ kind: "board", data });
  });
  assert.equal(await page.locator(".msg").nth(2).locator("button.topic").count(), 0);
  await page.evaluate(() => {
    window.histories = { thr_0: window.tagHistory };
    window.liveReceive({ kind: "board", data: window.testBoard });
    requestHistory();
  });
}

async function exercise(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    if (!r.url().startsWith("file:")) errors.push("External request");
  });
  page.setDefaultTimeout(8000);
  await page.addInitScript(() => {
    const providers = ["codex", "claude-code", "pi", "acp-opencode", "acp-omp", "acp-grok"].map((id) => ({
      id,
      name: id,
    }));
    const models = [
      "Opus 5.6",
      "Sonnet 5.6",
      "Mythos 5.2",
      "Fable 5.2",
      "Haiku 5.5",
      "Sonnet 5.5",
      "Opus 5.5",
      "Mythos 5.1",
      "Fable 5.1",
      "Opus 5",
    ].map((name, i) => ({
      name,
      id: "test" + i,
      effort: ["low", "medium", "high", "xhigh", "ultracode", "max"],
      default: "high",
      tiers: i === 0 ? ["default", "fast"] : ["default"],
    }));
    window.histories = {};
    window.histories.thr_0 = [
      { role: "user", text: "Can you compare the next experiments before we expand the evaluation?" },
      {
        role: "assistant",
        text: "**Evaluation** has processed 640 of 1,000 cases. Here’s how the three options did in the pilot.\n\n| Experiment | Cases | Budget | Recall |\n| --- | --- | --- | --- |\n| Baseline | 80 | $4 | 75% |\n| Retry once | 80 | $6 | 90% |\n| Second review | 80 | $12 | 95% |\n\nI’d test one retry against the baseline. It recovered 12 more cases for $2.",
      },
      { role: "user", text: "Keep the same sample. What would change in the report?" },
      {
        role: "assistant",
        text: "I’ll compare both runs in Evaluation and list the cases that regressed. I’ll wait for your go-ahead.",
      },
    ];
    window.testPosts = [];
    window.testReads = [];
    window.webkit = {
      messageHandlers: {
        live: {
          postMessage(packet) {
            const { kind, key, id } = packet;
            if (kind === "send") {
              window.testPosts.push(packet);
              return;
            }
            window.testReads.push({ kind, id });
            const data = {
              recap: ["The baseline for APP-2 is ready for comparison with the retry group."],
              history: {
                messages: window.histories?.[id] || [
                  { role: "user", text: "How are the experiments going?" },
                  { role: "assistant", text: "The evaluation has processed 640 of 1,000 cases." },
                ],
              },
              settings: {
                provider: "claude-code",
                providers,
                models,
                current: { model: "test0", effort: "high", tier: "default" },
              },
              context: { used: 30000, limit: 200000 },
              catalog: { provider: packet.provider, models: [] },
              usage: { codex: { windows: [{ usedPercent: 30, label: "Weekly" }] } },
            }[kind];
            if (data) setTimeout(() => window.liveReceive({ kind, key, id, data }), 5);
          },
        },
      },
    };
  });
  await page.goto(pathToFileURL(path.join(__dirname, "../web/index.html")).href);
  await page.evaluate(() => {
    window.testBoard = ["Chief", "Evaluation", "Preview", "Documentation"].map((title, i) => ({
      id: "thr_" + i,
      title,
      role: i ? "lead" : "cos",
      address: "lead:" + i,
      updated: Date.now() - i * 60000,
      state: "idle",
      provider: "claude-code",
      active: i === 1,
      pending: i === 2,
      questions: i === 2 ? ["Which preview should we use for the final QA pass?"] : [],
      summary:
        i === 1
          ? "The baseline is stable. The retry group is now processing. Next checkpoint at 800. PR #42, APP-2."
          : i === 2
            ? "Which preview should we use for the final QA pass?"
            : "Status update",
      progress:
        i === 1
          ? { percent: 64, count: "640 / 1,000 cases", source: "The run has processed 640 of 1,000 cases." }
          : null,
      facts:
        i === 2
          ? { block: "Waiting on access" }
          : i === 1
            ? {
                result: "The baseline is stable. The retry group is now processing.",
                next: "Compare the groups at 800 cases and check the regression list.",
              }
            : {},
    }));
    window.liveReceive({ kind: "board", data: window.testBoard });
    window.liveReceive({
      kind: "github",
      data: [
        {
          number: 42,
          title: "Show a side-by-side evaluation report",
          ci: "SUCCESS",
          decision: "APPROVED",
          labels: ["DPR reviewed", "QA pending"],
          url: "https://github.com/example/demo/pull/42",
        },
        { number: 4, title: "Unrelated PR", ci: "FAILURE", url: "https://github.com/example/demo/pull/4" },
      ],
    });
    window.liveReceive({
      kind: "linear",
      data: [
        {
          id: "APP-2",
          title: "Compare baseline and retry behavior",
          status: "In progress",
          url: "https://linear.app/example/issue/APP-2",
        },
      ],
    });
  });
  const click = (selector) => page.locator(selector).first().click();
  const action = (a, v) => '[data-action="' + a + '"]' + (v ? '[data-value="' + v + '"]' : "");
  const count = () => page.evaluate(() => window.testPosts.length);
  const shot = async (label) => {
    if (process.env.BB_TEST_SHOTS)
      await page.screenshot({
        path: path.join(process.env.BB_TEST_SHOTS, label + ".png"),
        animations: "disabled",
        caret: "hide",
      });
  };
  await page.waitForSelector("#model:not(:disabled)");
  await page.waitForSelector("#history .comparison");
  assert.equal(await page.locator("#history tbody tr").count(), 3);
  assert.equal(await page.locator("#history .score").count(), 3);
  assert.match(await page.locator("#history .draftScope").innerText(), /40 cases/);
  const project = (id) => '#leads .person[data-value="' + id + '"]';
  const talk = async (id) => {
    await click(project(id));
    await click("#overview .talk");
  };
  assert.equal(await page.locator("#updates .update").count(), 2);
  await shot("inline");
  await checkLeadMeters(page, shot);
  await checkPlanRefresh(page, shot);
  await checkProjectTags(page);
  await page.locator("#draft").fill("Preserve this draft");
  await click('#updates .openUpdate[data-value="thr_1"]');
  await page.waitForSelector("#project .talk");
  assert(await page.locator("#composer").isHidden());
  assert.equal(await page.locator("#overview .item").count(), 2);
  assert.doesNotMatch(await page.locator("#overview").innerText(), /Unrelated PR/);
  assert.equal(
    await page.evaluate(() =>
      window.testReads.some((r) => r.id === "thr_1" && ["settings", "history", "context"].includes(r.kind)),
    ),
    false,
  );
  // WebKit sends an empty brief when local summarization fails.
  await page.evaluate(() => {
    const lead = window.testBoard[1];
    window.liveBrief(lead.id, lead.summary, {});
    window.liveBrief(lead.id, "an older message", { next: "This is stale" });
  });
  const summary = await page.locator("#overview").innerText();
  assert.match(summary, /Compare the groups at 800 cases and check the regression list/);
  assert.match(summary, /64%/);
  assert.doesNotMatch(summary, /This is stale/);
  await shot("project");
  for (const [width, height] of [
    [520, 600],
    [780, 610],
    [1080, 720],
    [1300, 850],
    [1300, 924],
  ]) {
    await page.setViewportSize({ width, height });
    const overflow = await page.evaluate(() =>
      ["overview", "projectScroll"].some((id) => {
        const node = document.getElementById(id);
        return node.scrollWidth > node.clientWidth + 1;
      }),
    );
    assert.equal(overflow, false);
    if (width === 520) await shot("projectCompact");
  }
  await click(project("thr_2"));
  await page.locator("#overview .briefNote").getByText("Needs your input").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#draft").inputValue(), "Preserve this draft");
  await click('#updates [data-action="dismiss"][data-value="thr_1/run"]');
  await page.evaluate(() => {
    window.testBoard[1].progress.percent = 68;
    window.liveReceive({ kind: "board", data: window.testBoard });
  });
  assert.equal(await page.locator("#updates .update").count(), 1);
  await click(action("restore"));
  await page.locator("#updates").getByText("68%").waitFor();
  await click(action("toggleUpdates"));
  assert.equal(await page.locator("#updates .update").count(), 0);
  await page.evaluate(() => {
    window.testBoard[1].progress.percent = 64;
    window.liveReceive({ kind: "board", data: window.testBoard });
  });
  await page.getByText("Show updates", { exact: false }).waitFor();
  await click(action("toggleUpdates"));
  await page.locator("#draft").fill("");
  await page.evaluate(() => {
    window.testBoard[3].active = true;
    window.liveReceive({ kind: "board", data: window.testBoard });
  });
  await click('#updates [data-action="dismiss"][data-value="thr_2/input"]');
  assert.equal(await page.locator("#updates .update").count(), 1);
  await click(action("allUpdates"));
  assert.equal(await page.locator("#sheetBody .update").count(), 2);
  await click(action("close"));
  await click(action("restore"));
  await page.evaluate(() => {
    window.testBoard[3].active = false;
    window.liveReceive({ kind: "board", data: window.testBoard });
  });
  await click("#monitor");
  await shot("activity");
  await click("#monitor");
  await talk("thr_1");
  await page.waitForSelector("#model:not(:disabled)");
  const draft = page.locator("#draft");
  assert.match(await page.locator("#destination").innerText(), /Enter to send · Shift\+Enter/);
  await draft.focus();
  await page.keyboard.down("Enter");
  assert.equal(await draft.inputValue(), "");
  // Holding Enter must not submit text that becomes available on a repeat.
  await draft.fill("Which experiment should we try first?");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  assert.equal(await count(), 0);
  await click("#model");
  assert.equal(await page.locator("#providers button").count(), 6);
  assert.equal(await page.locator("#efforts button").count(), 6);
  await shot("picker");
  await click(action("provider", "codex"));
  await page.getByText(/Browse only/).waitFor();
  await click(action("provider", "claude-code"));
  await page.locator("#query").fill("sonnet");
  await page.locator("#query").press("Enter");
  assert.equal(await count(), 0);
  assert.equal(await page.locator("#options button").count(), 2);
  await click(action("model", "test1"));
  assert.equal(await page.locator("#speed button").count(), 0);
  await page.locator("#query").fill("");
  await click(action("model", "test0"));
  await click(action("effort", "xhigh"));
  await click(action("fast"));
  await page.keyboard.press("Escape");
  await draft.fill("Line one");
  await draft.press("Shift+Enter");
  await page.keyboard.insertText("Line two");
  await draft.dispatchEvent("keydown", { key: "Enter", bubbles: true });
  await page.evaluate(() => document.getElementById("send").click());
  assert.equal(await draft.inputValue(), "Line one\nLine two");
  assert.equal(await count(), 0);
  await click(action("chat", "thr_0"));
  await page.waitForSelector("#model:not(:disabled)");
  assert.equal(await page.locator("#draft").inputValue(), "");
  assert.doesNotMatch(await page.locator("#model").innerText(), /Extra High/);
  await talk("thr_1");
  await page.waitForSelector("#send:not(:disabled)");
  assert.match(await page.locator("#model").innerText(), /Extra High/);
  await click(".foot .use");
  await page.getByText("30% used").waitFor();
  await shot("usage");
  await click(action("close"));
  assert.equal(await count(), 0);
  await draft.press("Enter");
  await draft.press("Enter");
  assert.equal(await count(), 1);
  assert(await page.locator("#send").isDisabled());
  const p = await page.evaluate(() => window.testPosts[0]);
  assert.deepEqual(
    [p.id, p.provider, p.model, p.effort, p.tier, p.text],
    ["thr_1", "claude-code", "test0", "xhigh", "fast", "Line one\nLine two"],
  );
  await page.evaluate((p) => window.liveReceive({ ...p, data: { state: "unknown" } }), p);
  assert(await page.locator("#send").isDisabled());
  await draft.press("Enter");
  assert.equal(await count(), 1);
  assert((await page.locator("#draft").inputValue()).includes("Line one"));
  await click(action("review"));
  await click("#send");
  await click(action("chat", "thr_0"));
  await page.evaluate(() => window.liveReceive({ ...window.testPosts[1], data: { state: "queued" } }));
  await page.getByText("Queued", { exact: true }).first().waitFor();
  const refresh = async (answer) =>
    page.evaluate((answer) => {
      window.histories = {
        thr_1: [
          { role: "user", text: "How are the experiments going?" },
          { role: "assistant", text: "The evaluation has processed 640 of 1,000 cases." },
          { role: "user", text: window.testPosts[1].text },
          { role: "assistant", text: answer },
        ],
      };
      window.liveReceive({ kind: "board", data: window.testBoard });
    }, answer);
  await refresh("On it.");
  await page.getByText("Awaiting reply", { exact: true }).first().waitFor();
  await refresh("All cases completed.");
  await page.locator("#pinned .pill").waitFor({ state: "detached" });
  await talk("thr_1");
  await page.getByText("All cases completed.").first().waitFor();
  await page.evaluate(() => {
    window.testBoard[1].progress.percent = 82;
    window.liveReceive({ kind: "board", data: window.testBoard });
  });
  await page.locator("#leads").getByText("82%").waitFor();
  for (const [width, height] of [
    [1420, 870],
    [1060, 720],
    [780, 610],
    [520, 600],
  ]) {
    await page.setViewportSize({ width, height });
    await click("#model");
    await shot("picker" + width);
    const bad = await page.evaluate(() =>
      [...document.querySelectorAll("#app,main,#composer,#efforts,#picker,#options")]
        .filter((x) => x.scrollWidth > x.clientWidth + 2)
        .map((e) => e.id || e.tagName),
    );
    assert.deepEqual(bad, []);
    await page.keyboard.press("Escape");
  }
  await page.evaluate(() => {
    window.liveReceive({ kind: "board", data: window.testBoard });
    window.liveReceive({
      kind: "linear",
      data: [
        {
          id: "APP-2",
          title: "<img onerror='bad()'>",
          status: "In review",
          url: "https://linear.app/example/issue/APP-2",
        },
      ],
    });
    window.liveReceive({
      kind: "reports",
      data: [{ name: "Pilot", note: "Completed", source: "Report", at: Date.now(), address: "lead:1" }],
    });
  });
  await click("#monitor");
  await click('[data-panel="linear"] summary');
  await page
    .getByText(/<img onerror/)
    .first()
    .waitFor();
  assert.equal(await page.locator("img").count(), 0);
  await click('[data-panel="reports"] summary');
  await page.getByText("Pilot", { exact: true }).first().waitFor();
  await click("#rail .head button");
  await page.locator("#draft").fill("Stay offline");
  await page.evaluate(() => window.liveOffline());
  assert(await page.locator("#send").isDisabled());
  await draft.press("Enter");
  assert.equal(await draft.inputValue(), "Stay offline");
  assert.equal(await count(), 2);
  assert.deepEqual(errors, []);
}
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  try {
    await exercise(await browser.newPage({ viewport: { width: 1300, height: 970 } }));
    console.log("Chat tests passed. All deliveries were mocked.");
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
