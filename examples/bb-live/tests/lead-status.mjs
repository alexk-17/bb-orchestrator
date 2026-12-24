// Exercise the skill's status format through the real engine, without a BB server.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { Engine } from "../../../orchestrator/core/engine.ts";
import { statusParams } from "../../../orchestrator/core/status.ts";

const skill = readFileSync(new URL("../skills/bb-lead-progress/SKILL.md", import.meta.url), "utf8");
const example = skill.match(/`(Run processed \d+\/\d+ cases)`/)?.[1];
assert.ok(example, "Missing run checkpoint in the shared skill");
const db = new DatabaseSync(":memory:");
let time = Date.now() - 10000;
try {
  const engine = new Engine(
    db,
    {
      now: () => time,
      deliver: async () => assert.fail("Unexpected outbound delivery"),
      mirror() {},
      changed() {},
      log() {},
    },
    { owner: "Example" },
  );
  const lead = engine.register("thr_sample", "lead", "evaluation");
  const snapshots = [];
  function submit(fields) {
    time += 1000;
    const value = engine.publishStatus(lead, statusParams.parse(fields));
    const stored = engine.leadStatus(lead.project);
    assert.deepEqual(stored, value);
    snapshots.push(stored);
    return stored.steps;
  }
  const first = submit({
    goal: "Review evaluation results",
    steps: [
      { title: "Prepare cases", state: "done" },
      { title: "Extra sample", state: "skipped" },
      { title: "Run", state: "current" },
      { title: "Review", state: "next" },
    ],
    update: { working_on: ["Checking outputs"], at: example },
  });
  const steps = first.map(({ id, title }, i) => ({
    id,
    title,
    state: ["done", "skipped", "done", "current"][i],
  }));
  const second = submit({ steps });
  assert.deepEqual(
    second.map((s) => s.id),
    first.map((s) => s.id),
  );
  // Orchestrator keeps the previous card when only the plan changes.
  assert.ok(snapshots[1].update.updateAt < snapshots[1].updatedAt);
  submit({ update: { working_on: ["Reviewing results"], at: "Run processed 1000/1000 cases" } });

  const plans = JSON.parse(
    execFileSync(
      "python3",
      [
        "-B",
        "-c",
        "import bb,json,sys; print(json.dumps([bb.project_plan(s) for s in json.load(sys.stdin)]))",
      ],
      { cwd: new URL("../", import.meta.url), input: JSON.stringify(snapshots), encoding: "utf8" },
    ),
  );
  assert.equal(plans[0].run.percent, 64);
  assert.equal(plans[1].run, undefined);
  assert.deepEqual(
    plans[1].steps.map((s) => s.state),
    ["done", "skipped", "done", "current"],
  );
  assert.equal(plans[2].run.percent, 100);
  console.log("Lead status passed. Skipped steps, stable IDs, expired checkpoint and new count verified.");
} finally {
  db.close();
}
