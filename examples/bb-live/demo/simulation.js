// Self-contained test fixture. No agent, network, native messaging or real workspace.
const preferences = new Map();
const demoStorage = {
  getItem: (key) => preferences.get(key) ?? null,
  setItem: (key, value) => preferences.set(key, String(value)),
};
const demo = (() => {
  const now = Date.now();
  const user = (text) => ({ role: "user", text }),
    reply = (text) => ({ role: "assistant", text });
  const examples = [
    ["Chief of Staff", ""],
    ["Evaluation", "The retry run is processing the remaining evaluation cases."],
    [
      "Benchmarks",
      "Four prompts, three models, four repeats. I’ll compare accepted answers, time and credits.",
    ],
    ["Release", "PR #42 · APP-2. All 12 checks passed. We need a mobile QA slot."],
    ["Routing", "Replaying one traffic sample at a time."],
    ["Search", "The search pilot is scoped. Dataset access is pending."],
    ["Rollout", "The internal cohort is covered. We still need to check external eligibility."],
    ["Travel", "The comparison covers prices, schedules and source quality."],
    ["Preview", "The preview is ready for a mobile check."],
    ["Response time", "The baseline is recorded. I’ll measure time to the first visible answer."],
    ["Documentation", "The setup guide is ready for review."],
    ["Build", "Testing a smaller package with the same inputs."],
    ["Usage", "The cost breakdown is ready."],
    ["Reviews", "Two reviews are complete. The next branch is queued."],
    ["Sources", "Checking citations against the original documents."],
    ["Replay", "The test suite is ready for a replay."],
    ["Digest", "The weekly summary is ready."],
    ["Import", "The sample data is ready."],
    ["Reconnect", "Checking delivery after a dropped connection."],
    ["Upload", "File uploads passed the first check."],
    ["Activity", "Comparing the summary with the full transcript."],
  ];
  const plan = (titles, states) => ({
    updated: now - 180000,
    steps: titles.map((title, i) => ({
      title,
      state: { d: "done", s: "skipped", c: "current", n: "next" }[states[i]],
    })),
  });
  const rows = examples.map(([title, summary], i) => ({
    id: "sim" + i,
    title,
    address: i ? "lead:" + title.toLowerCase().replaceAll(" ", "-") : "cos",
    role: i ? "lead" : "cos",
    parent: i ? "sim0" : "none",
    summary,
    provider: i === 3 ? "codex" : "claude-code",
    active: [2, 4].includes(i),
    state: "idle",
    updated: now - i * 22000,
    facts: {},
    plan: i
      ? plan(
          ["Confirm scope", "Review baseline", "Validate the change", "Record results"],
          i % 4 === 0 ? "ddcn" : i % 3 === 0 ? "dcnn" : "dddc",
        )
      : undefined,
  }));
  const [chief, run, bench, review, routing, search, gate, trip] = rows;
  run.plan = plan(
    [
      "Freeze the test set",
      "Verify baseline answers",
      "Add a third variant",
      "Run the retry test",
      "Review misses",
    ],
    "ddscn",
  );
  const record = (row, n, total) => {
    // Evaluation uses a separate runner. The lead stays idle throughout.
    if (row === run) {
      row.checkpoint = {
        updated: Date.now(),
        percent: Math.floor((100 * n) / total),
        count: n + " / " + total.toLocaleString("en-US") + " units",
        source: "Evaluation runner · Retry comparison",
      };
      return;
    }
    if (row.progress) row.updated = Date.now();
    row.progress = {
      percent: Math.floor((100 * n) / total),
      count: n.toLocaleString("en-US") + " / " + total.toLocaleString("en-US") + " cases",
      source: "Run processed " + n + "/" + total + " cases.",
    };
  };
  record(run, 640, 1000);
  record(bench, 24, 48);
  record(routing, 7, 20);
  review.pending = true;
  review.questions = ["Use the preview slot for mobile QA before merging?"];
  review.plan = plan(
    ["Review output limit", "Review changes", "Pass all 12 checks", "Test mobile layout", "Merge after QA"],
    "dddcn",
  );
  bench.plan = plan(
    ["Build four datasets", "Freeze the prompt", "Evaluate models", "Compare quality and cost"],
    "ddcn",
  );
  routing.plan = plan(["Inventory models", "Replay traffic", "Compare routing cost"], "dcn");
  search.plan = plan(
    ["Review search queries", "Scope the pilot", "Verify dataset access", "Run the trial"],
    "ddcn",
  );
  gate.plan = plan(["Check internal users", "Inspect external eligibility", "Review rollout"], "dcn");
  trip.plan = plan(["Collect the brief", "Compare itineraries", "Verify fares", "Check sources"], "ddcn");
  rows[8].plan.updated = now - 13 * 3600000;
  const pr = {
    number: 42,
    title: "Limit automatic model output",
    passed: 12,
    failed: 0,
    total: 12,
    skip: 0,
    decision: "APPROVED",
    ci: "SUCCESS",
    labels: ["Reviewed", "QA pending"],
    url: "#demo",
  };
  const issues = [
    { id: "APP-2", title: "Finish mobile QA", status: "In review", url: "#demo" },
    { id: "APP-3", title: "Verify rollout access", status: "In progress", url: "#demo" },
  ];
  const published = [
    {
      name: "Evaluation · Baseline",
      note: "1,000 cases · 79% recall",
      source: "Evaluation",
      at: now - 3600000,
      address: run.address,
    },
    {
      name: "Pilot",
      note: "12 cases · 3 models",
      source: "Benchmark",
      at: now - 7200000,
      address: bench.address,
    },
  ];
  const table = (n) =>
    "| Experiment | Cases | Budget | Focus |\n|---|---|---|---|\n| Baseline | " +
    n +
    " | $" +
    (n * 0.03).toFixed(2) +
    " | Speed |\n| Retry | " +
    n +
    " | $" +
    (n * 0.05).toFixed(2) +
    " | Recall |";
  const chats = Object.fromEntries(
    rows.map((r) => [r.id, [user("What’s the next checkpoint?"), reply(r.summary)]]),
  );
  chats.sim0 = [
    user("What should I look at first?"),
    reply("Release needs a decision on mobile QA. The rest can keep moving."),
    user("And the experiments?"),
    reply(
      "Evaluation is testing retries. Benchmarks is comparing model quality against credits. I’ll flag the trade-offs when the results come in.",
    ),
  ];
  chats.sim1 = [
    user("Scope two options for the next run. Keep it under $35."),
    reply(
      "I’d run both on the same cases. That isolates the value of a retry.\n" +
        table(400) +
        "\nTogether they cost $32.00. The current run can finish independently.",
    ),
  ];
  chats.sim2 = [
    user("Which model gives us the best usable answer per credit?"),
    reply(
      "I’ll test all four variants with matched prompts. I’m scoring completed answers and checking time and credits separately.",
    ),
  ];
  chats.sim3 = [user("Is the output cap ready to merge?"), reply(review.summary)];
  chats.sim4 = [user("Are the new routes being used?"), reply(routing.summary)];
  chats.sim5 = [user("Can we test a small search pilot first?"), reply(search.summary)];
  chats.sim6 = [user("Does this reach external users?"), reply(gate.summary)];
  chats.sim7 = [user("Compare both travel plans on the same brief."), reply(trip.summary)];
  const providers = ["codex", "claude-code", "pi", "acp-opencode", "acp-omp", "acp-grok"].map((id, i) => ({
    id,
    name: ["Codex", "Claude Code", "Pi", "OpenCode", "OMP", "Grok"][i],
  }));
  const models = (pid) =>
    (pid === "claude-code"
      ? [
          "Opus 5.6",
          "Sonnet 5.6",
          "Mythos 5.2",
          "Fable 5.2",
          "Haiku 5.5",
          "Sonnet 5.5",
          "Opus 5.5",
          "Mythos 5.1",
          "Fable 5.1",
        ]
      : ["GPT-5.4", "GPT-5.4 mini"]
    ).map((name, i) => ({
      name,
      id: "model" + i,
      effort: ["low", "medium", "high", "xhigh", "ultracode", "max"],
      default: "medium",
      tiers: ["default", "fast"],
    }));
  function publish() {
    window.liveReceive({ kind: "board", data: structuredClone(rows) });
  }
  function push(id, text) {
    chats[id].push(reply(text));
    const s = sessions.get(id);
    if (s) requestHistory(s);
  }
  let elapsed = 0,
    paused = false,
    finish = false;
  function step() {
    if (finish) return;
    elapsed++;
    if (elapsed >= 24 && elapsed <= 27) record(run, 640 + 45 * (elapsed - 23), 1000);
    if (elapsed === 41) record(routing, 13, 20);
    if (elapsed === 59) record(bench, 36, 48);
    if (elapsed === 76) record(run, 930, 1000);
    if (elapsed === 86) {
      finish = true;
      record(bench, 48, 48);
      bench.active = false;
      bench.plan.steps[2].state = "done";
      bench.plan.steps[3].state = "current";
      bench.summary = "Model B used fewer credits. Model A returned more usable answers.";
      const result =
        "Benchmarks finished all 48 cases. Model A leads on quality. Model B uses the fewest credits.\n\n| Model | Pass rate | Credits | Median |\n|---|---|---|---|\n| Model A | 94% | 42 | 6.2 s |\n| Model B | 88% | 18 | 3.8 s |\n| Model C | 88% | 69 | 9.1 s |";
      push("sim2", result);
      push("sim0", result);
      published.unshift({
        name: "Benchmarks",
        note: "48 cases · 3 models compared",
        source: "Evaluation",
        at: Date.now(),
        address: bench.address,
      });
      window.liveReceive({ kind: "reports", data: published });
      document.getElementById("advance").textContent = "Replay";
    }
    if ([24, 25, 26, 27, 41, 59, 76, 86].includes(elapsed)) publish();
  }
  function answer(id, text) {
    const n = Number(text.match(/\b(\d{1,5})\s*(?:cases|samples)\b/i)?.[1]);
    if (n > 0)
      return (
        "Revised plan · " +
        n +
        " cases each. The combined budget is $" +
        (n * 0.08).toFixed(2) +
        ".\n" +
        table(n) +
        "\nI’ll keep both arms on the same dataset."
      );
    if (/scope|experiment|plan|budget|compare/i.test(text))
      return "Here are two options for Evaluation. I’d compare both on the same test set.\n" + table(400);
    if (
      /mobile|preview|qa/i.test(text) &&
      /yes|use|proceed|go ahead/i.test(text) &&
      !/[?]/.test(text)
    ) {
      review.pending = false;
      review.questions = [];
      review.summary = "Release · Mobile QA is next for PR #42. Merge stays on hold.";
      publish();
      return review.summary;
    }
    const project =
      rows.slice(1).find((r) => text.toLowerCase().includes(r.title.toLowerCase())) ||
      rows.find((r) => r.id === id);
    if (project === chief)
      return review.pending
        ? "Release needs your decision on the mobile preview. Evaluation is at " +
            run.checkpoint.percent +
            "%."
        : "Evaluation is at " + run.checkpoint.percent + "%. Release is waiting for mobile QA.";
    return (
      project.title + " · " + project.summary + (reported(project) ? " " + reported(project).count + "." : "")
    );
  }
  function postMessage(packet) {
    const { id, kind, key, text } = packet;
    if (kind === "refresh") {
      publish();
      return;
    }
    if (kind === "copy") return;
    const row = rows.find((r) => r.id === id);
    if (!row) return;
    const provider = row.provider;
    if (kind === "send") {
      chats[id].push(user(text));
      setTimeout(() => window.liveReceive({ kind, id, key, data: { state: "sent", display: text } }), 75);
      setTimeout(() => push(id, "I’m on it."), 350);
      setTimeout(() => push(id, answer(id, text)), 1400);
      return;
    }
    const data = {
      history: {
        messages: structuredClone(chats[id].slice(-packet.limit)),
        older: chats[id].length > packet.limit,
      },
      recap: [row.summary, "The initial checks passed. I’ll keep the remaining steps visible."],
      settings: {
        provider,
        providers,
        models: models(provider),
        current: { model: provider === "codex" ? "model0" : "model1", effort: "medium", tier: "default" },
      },
      catalog: { provider: packet.provider, models: models(packet.provider) },
      context: {
        used: 68000,
        limit: 200000,
        categories: [
          { label: "Conversation", tokens: 41000 },
          { label: "Tools", tokens: 19000 },
          { label: "Instructions", tokens: 8000 },
        ],
      },
      usage: {
        "claude-code": {
          windows: [
            { label: "Current session", usedPercent: 38 },
            { label: "Weekly", usedPercent: 61 },
          ],
        },
        codex: { windows: [{ label: "Weekly", usedPercent: 26 }] },
      },
    }[kind];
    if (data) queueMicrotask(() => window.liveReceive({ id, kind, key, data }));
  }
  function boot() {
    for (const [kind, data] of [
      ["github", [pr]],
      ["linear", issues],
      ["reports", published],
    ])
      window.liveReceive({ kind, data });
    publish();
    setInterval(() => {
      if (!paused && !document.hidden) step();
    }, 1000);
    $("advance").onclick = () => {
      if (finish) {
        location.reload();
        return;
      }
      const target = elapsed < 27 ? 27 : 86;
      while (elapsed < target) step();
    };
    $("pauseDemo").onclick = () => {
      paused = !paused;
      $("pauseDemo").textContent = paused ? "Resume" : "Pause";
    };
    $("resetDemo").onclick = () => location.reload();
    document.addEventListener("click", (e) => {
      if (e.target.closest('a[href="#demo"]')) {
        e.preventDefault();
        sheet("Simulated item", "mock", "<p>External links are disabled in this local simulation.</p>");
      }
    });
  }
  return { postMessage, boot };
})();
