import assert from "node:assert/strict";
import { test } from "node:test";
import { gates } from "../app/gate-states.ts";
import { project } from "./fixtures/drilldown.ts";
const now = project.status!.updatedAt;
test("DPR and QA require explicit project evidence for this PR, not just green CI", () => {
  const pr = { url: "https://github.com/owner/repo/pull/3", number: 3, checks: "passing", review: "approved", attention: null, state: "open" };
  assert.deepEqual(
    gates(project, pr, now).map((g) => g.state),
    ["approved", "Unknown", "passing", "Unknown", "open"],
  );
  const p = {
    ...project,
    status: {
      ...project.status!,
      steps: [
        { title: "QA #4", state: "done" as const },
        { title: "DPR #3", state: "done" as const },
      ],
    },
  };
  assert.equal(gates(p, pr, now)[1].state, "done");
  assert.equal(gates(p, pr, now)[3].state, "Unknown");
});
