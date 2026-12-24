import assert from "node:assert/strict";
import { test } from "node:test";
import { proposal, scopeDraft, updates } from "../app/visual-updates.ts";
import { project } from "./fixtures/drilldown.ts";

const data = { project: "Evaluation", options: "Baseline|Retry once|Second review", cases: "80" };
test("only short structured comparisons enter the draft builder", () => {
  for (const options of ["One", "A|A", "A|", "A|B|C|D|E", "A|<a>", "A|B\nC", "A|https://example.org"])
    assert.equal(proposal({ ...data, options }), null);
  for (const cases of ["0", "100000", "3.1", "1e2", "-1"]) assert.equal(proposal({ ...data, cases }), null);
  const p = proposal(data)!;
  assert.match(scopeDraft(p, p.choices.slice(0, 2), 50)!, /100 total/);
  assert.equal(scopeDraft(p, [], 10), null);
  assert.equal(scopeDraft(p, ["Unlisted"], 50), null);
  assert.equal(scopeDraft(p, p.choices, 0), null);
});

const now = project.status!.updatedAt;
const row = (at: string) => ({ ...project, status: { ...project.status!, update: { ...project.status!.update!, at } } });
test("verified counts can change without a new chat and can invalidate one dismissal", () => {
  const first = updates([row("Run processed 0/50 cases")], now)[0]!;
  assert.equal(first.label, "Run · 0%");
  const second = updates([row("Run processed 25/50 cases")], now)[0]!;
  assert.notEqual(second.key, first.key);
  assert.equal(second.label, "Run · 50%");
  assert.deepEqual(updates([row("Recall 99%"), row("Run processed 11/10 cases")], now), []);
  assert.deepEqual(updates([row("Run processed 20/20 cases")], now + 86400000), []);
});

test("only actionable projects appear and an outstanding blocker wins", () => {
  const a = row("Run processed 25/50 cases");
  assert.deepEqual(
    updates(
      [
        { ...a, heldAt: now },
        { ...a, archivedAt: now },
        { ...a, lead: null },
      ],
      now,
    ),
    [],
  );
  a.status.blockers = ["Approval pending"];
  assert.deepEqual(
    updates([a], now).map((x) => x.label),
    ["Blocked", "Run · 50%"],
  );
});

test("runner updates arrive while the lead is idle and heartbeats keep dismissals", () => {
  const r = { id: "smoke-1", done: 7, total: 10, unit: "files", at: now, phase: "running" } as const;
  const p = { ...project, lead: { ...project.lead!, status: "idle" } };
  const [a] = updates([{ ...p, runs: [r] }], now);
  assert.equal(a?.label, "Run · 70%");
  const [b] = updates([{ ...p, runs: [{ ...r, at: now + 60000 }] }], now + 60000);
  assert.equal(b?.key, a?.key);
  const [c] = updates([{ ...p, runs: [{ ...r, phase: "failed" }] }], now);
  assert.equal(c?.label, "Failed · 70%");
  assert.notEqual(c?.key, a?.key);
});

import { card } from "./fixtures/drilldown.ts";
import { comparison, gates, pendingTurns, projectTags, type ChatLine } from "../app/visual-updates.ts";

test("identical run keeps dismissal across a real advance, while retry and terminal events resurface", () => {
  const runner = { id: "bench-1", phase: "running", done: 0, total: 92, unit: "items", at: now } as const;
  const item = (r: Partial<NonNullable<typeof project.runs>[number]>) => updates([{ ...project, runs: [{ ...runner, ...r }] }], now)[0];
  assert.equal(item({ done: 75 })?.key, item({})?.key);
  assert.notEqual(item({ done: 92, phase: "finished" })?.key, item({})?.key);
  assert.notEqual(item({ id: "bench-2" })?.key, item({})?.key);
  assert.equal(item({ done: 92 })?.run?.label, "Finalizing");
});
test("multiple requests stay separate, acknowledgement is not a reply, and a decision keeps its actual recommendation", () => {
  const m = { id: "a", state: "closed", text: "One", note: null, followUp: null, outcome: null, at: now, answeredAt: null };
  const direct = {
    unread: false,
    messages: [m, { ...m, id: "b", state: "delivered" }, { ...m, id: "c", outcome: "replied" }, { ...m, id: "d", outcome: "cancelled" }],
  };
  const rows = updates([{ ...project, direct }], now, [card]);
  assert.equal(rows[0].card?.options.find((o) => o.recommended)?.id, "yes");
  assert.deepEqual(
    rows.filter((r) => r.kind === "request").map((x) => x.ref),
    ["a", "b"],
  );
  assert.equal(updates([project], now, [{ ...card, deferred: true }]).length, 0);
});
test("never treat a worker wake or another turn's answer as a user exchange", () => {
  const a: ChatLine = { id: "one", role: "user", turnId: "turn-1", createdAt: now, text: "A", initiator: "user" };
  const b = { ...a, id: "two", turnId: "turn-2" };
  const rows = [
    a,
    b,
    { ...a, initiator: "agent" },
    { ...a, initiator: "system" },
    { ...a, turnRequest: { status: "rejected" } },
    { ...b, role: "assistant" },
  ];
  assert.deepEqual(
    pendingTurns(rows, "").map((r) => r.ref),
    ["one"],
  );
  assert.equal(pendingTurns([...rows, { ...a, role: "assistant" }], "").length, 0);
});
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
test("only validated, equal-length measured series and cost estimates are rendered", () => {
  const attrs = { ...data, metric: "Success", values: "0|40|90", unit: "%" };
  assert.equal(comparison(attrs)?.max, 100);
  for (const values of ["90|110|100", "20|50", "0|1|-1", "1|2|NaN", "4|3|<a>"]) assert.equal(comparison({ ...attrs, values }), null);
  assert.equal(proposal({ ...data, recommended: "4" }), null);
  assert.equal(proposal({ ...data, costs: "2|3" }), null);
  assert.deepEqual(proposal({ ...data, recommended: "2", costs: "10|20|30" })?.costs, [10, 20, 30]);
  assert.deepEqual(projectTags("kiteboard", [project]), []);
  assert.deepEqual(projectTags("For XYZ today", [{ ...project, name: "XYZ: model comparison" }]), ["kite"]);
  assert.deepEqual(projectTags("Check EX-127 for QA", [{ ...project, name: "Sample — EX-127" }]), ["kite"]);
  assert.deepEqual(projectTags("The Kite project", [project]), ["kite"]);
  assert.deepEqual(
    projectTags("Shared name", [
      { ...project, name: "Shared name" },
      { ...project, slug: "kite-2", name: "Shared name" },
    ]),
    [],
  );
});
import { reconcileTurns } from "../app/visual-updates.ts";
test("a request survives navigation and page rollover until its turn gets a reply", () => {
  const request = { id: "q", initiator: "user", role: "user", turnId: "t", createdAt: 1234, text: "Follow up?" };
  const tracked = reconcileTurns([], [request], "kite");
  const other = { ...request, role: "assistant", id: "another", turnId: "u", text: "Done" };
  const carried = reconcileTurns(tracked, [other], "kite");
  assert.equal(carried[0].row.detail, "Follow up?");
  assert.equal(reconcileTurns(carried, [{ ...other, turnId: "t" }], "kite").length, 0);
});
