import { test } from "node:test";
import assert from "node:assert/strict";
import { moveOf, delayedNudge } from "../app/move-model.ts";
import { directWrite } from "../app/lead-chat.ts";
import type { Projects } from "../contract.ts";

test("merge waits request a decision card and a nudge only writes to the direct line", () => {
  const p = {
    slug: "demo",
    lead: { status: "idle" },
    status: { waitingOn: { kind: "pr" }, waits: [{ kind: "pr", label: "Review PR #5", who: null }], steps: [], blockers: [] },
  } as unknown as Projects[number];
  const view = moveOf(p, [], [p]);
  assert.equal(view.group, "Unclear whose move");
  assert.deepEqual(
    view.nudges.map((n) => n.label),
    ["What do you need from me?"],
  );
  assert.equal(directWrite("demo", view.nudges[0]!.text, null).path, "/projects/message");
});

test("a project slug containing merge is not itself a merge wait", () => {
  const p = {
    slug: "sample",
    lead: { status: "active" },
    status: { waits: [{ kind: "lead", label: "Coordinate with merge-manager", ref: "lead:merge-manager" }], steps: [], blockers: [] },
  } as unknown as Projects[number];
  const view = moveOf(p, [], [p]);
  assert.equal(view.guarded, false);
  assert.ok(view.nudges.some((n) => n.label === "Go on without it"));
});

test("undo within three seconds cancels the tracked message", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let sent = 0;
  const undo = delayedNudge(() => sent++);
  t.mock.timers.tick(2999);
  undo();
  t.mock.timers.tick(3000);
  assert.equal(sent, 0);
  delayedNudge(() => sent++);
  t.mock.timers.tick(3000);
  assert.equal(sent, 1);
});

test("Show the board restores the original Projects view switcher", async () => {
  const { readFileSync } = await import("node:fs");
  const projects = readFileSync(new URL("../app/projects.tsx", import.meta.url), "utf8");
  assert.match(projects, /const legacy = !target && \(showBoard \|\|/);
  assert.match(projects, /if \(!legacy\) return q.data \? <MoveProjects/);
  for (const tab of ["list", "board", "left"]) assert.ok(projects.includes(`data-view-pick="${tab}"`));
});
