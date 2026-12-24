import assert from "node:assert/strict";
import { test } from "node:test";
import { project } from "./fixtures/drilldown.ts";
import { projectBrief } from "../app/project-brief.ts";
import type { Projects } from "../contract.ts";

const now = project.status!.updatedAt;
const summary = { needsYou: { count: 0 }, waits: [], blockers: [], done: { text: "Shipped a fix", at: now, kind: "merged" } } as unknown as NonNullable<Projects[number]["summary"]>;

test("a live decision outranks a blocker, a wait and a newer activity", () => {
  const brief = projectBrief({ ...project, summary: { ...summary, blockers: ["Access"], needsYou: { count: 1, id: "1", question: "Approve?", title: "Test", since: now } } }, now);
  assert.deepEqual(brief.facts.map(x => x.text), ["Approve?", "Shipped a fix"]);
  assert(brief.facts[0]?.attention);
});

test("a stale blocker is historical and a paused project does not suggest work", () => {
  const p = { ...project, summary: { ...summary, blockers: ["Waiting for QA"] } };
  assert.equal(projectBrief(p, now + 86400000).facts[0]?.label, "Last blocker");
  assert.equal(projectBrief({ ...p, heldAt: now }, now).facts[0]?.label, "Paused");
  assert.deepEqual(projectBrief({ ...project, status: null }, now).steps, []);
});

test("skipped steps disappear and the next milestone is distinct from PR checks", () => {
  const brief = projectBrief({ ...project, status: { ...project.status!, steps: [
    { state: "current", title: "Review" }, { state: "skipped", title: "Extra" }, { state: "next", title: "QA" },
  ] }, prs: [{ number: 42, url: "", review: null, state: "open", checks: "success", attention: null }] }, now);
  assert.equal(brief.steps.length, 2);
  assert.equal(brief.facts[0]?.text, "QA");
  assert.equal(brief.pr?.review, null);
});
