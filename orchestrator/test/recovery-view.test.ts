import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import plugin, { isOwnInboxNotice } from "../server.ts";
import { Engine, type DeliverResult } from "../core/engine.ts";
import { agentOwnerAction } from "../core/owner-actions.ts";
import { RECOVERY_EXPANDED_MAX_BYTES, RECOVERY_MAX_BYTES } from "../core/recovery-view.ts";

const T0 = Date.parse("2026-12-10T12:00:00Z");
const H = 3_600_000;
const DAY = 24 * H;

function setup(owner = "") {
  let clock = T0;
  const db = new DatabaseSync(":memory:");
  const e = new Engine(
    db as never,
    {
      now: () => clock,
      async deliver(): Promise<DeliverResult> {
        return { delivery: "sent" };
      },
      mirror: () => {},
      changed: () => {},
      log: () => {},
    },
    { owner, batchInbox: true, inboxDebounceMs: 2000, resendMs: 600_000, inboxGapMs: 0 },
  );
  const cos = e.register("T-cos", "cos", null);
  const steward = e.register("T-st", "steward", null);
  const lead = e.register("T-lead", "lead", "kite");
  return { db, e, cos, steward, lead, now: () => clock, advance: (ms: number) => (clock += ms), setNow: (ms: number) => (clock = ms) };
}

function seedIntent(db: DatabaseSync, threadId: string, address: string, body: Record<string, unknown>, createdAt: number) {
  db.prepare(
    `INSERT INTO spawn_intents (key, kind, body, address, slot, lead, context, created_at, state, thread_id)
     VALUES (?, 'plan', ?, ?, NULL, NULL, '{}', ?, 'done', ?)`,
  ).run(`k-${threadId}-${createdAt}`, JSON.stringify(body), address, createdAt, threadId);
}

test("lead recovery view includes status, live threads, deliverables, timers, recent/older work and all existing sections", () => {
  const s = setup("Sam");
  const { e, db, lead } = s;

  const stask = e.openTask(lead, "Export schema");
  e.ownerMessage("kite", "Keep exports backward-compatible.");
  const rule = e.addRule({ text: "Auto-approve minor doc fixes.", project: "kite", kinds: ["question"], expiresAt: null, source: "test" });
  const practice = e.addRule({ text: "Run typecheck before reporting.", project: "kite", kinds: ["practice"], expiresAt: null, source: "test" });

  const published = e.publishStatus(lead, {
    goal: "Ship v2 export pipeline",
    steps: [
      { title: "Schema design", state: "done" },
      { title: "Build worker", state: "current", blocker: "waiting on API token" },
      { title: "Rollout", state: "next" },
    ],
    waiting_on: [{ kind: "pr", ref: "https://github.com/acme/repo/pull/42", label: "CI green" }],
    blockers: ["staging DB locked"],
    update: { working_on: ["Worker retry loop", "Export tests"], at: "PR #42 under review", needs: "Nothing right now" },
  });
  const currentStep = published.steps.find((st) => st.state === "current")!;
  const doneStep = published.steps.find((st) => st.state === "done")!;

  const t1 = e.register("T-w1", "thread", "kite", lead.threadId);
  e.setStatus(t1.threadId, "active");
  e.setEnvironment(t1.threadId, "env-1");
  seedIntent(db, t1.threadId, t1.address, { title: "Worker retry loop", providerId: "claude-code", model: "claude-sonnet" }, s.now() - 2 * H);
  e.prSeen(t1, "env-1", {
    outcome: "available",
    pullRequest: {
      url: "https://github.com/acme/repo/pull/42",
      number: 42,
      state: "open",
      checks: { state: "passing" },
      review: { state: "approved" },
      mergeability: { mergeable: "MERGEABLE", state: "clean" },
    },
  });
  e.report(t1, "Retry loop green", "All tests pass.", "https://github.com/acme/repo/pull/42");
  const q1 = e.ask(t1, { title: "Keep old flag?", question: "Keep legacy flag?", options: [{ label: "Yes" }, { label: "No" }] });

  const t2 = e.register("T-w2", "thread", "kite", lead.threadId);
  e.setStatus(t2.threadId, "error");
  seedIntent(db, t2.threadId, t2.address, { title: "Migration dry run", provider: "codex", model: "gpt-5", environment: { workspace: { baseBranch: { kind: "named", name: "release/v2" } } } }, s.now() - H);

  const t3 = e.register("T-w3", "thread", "kite", lead.threadId);
  e.setStatus(t3.threadId, "stopped");
  seedIntent(db, t3.threadId, t3.address, { title: "Paused benchmark", providerId: "acp-agy", model: "neon" }, s.now() - 3 * H);

  const place = { roots: [] };
  const dReview = e.deliver(lead, { title: "Export CLI preview", summary: "CLI ready", proof: [{ kind: "link", caption: "Spec", url: "https://example.com/spec" }] }, place);
  const dChanges = e.deliver(lead, { title: "Retry telemetry", summary: "Metrics added", proof: [{ kind: "link", caption: "Dash", url: "https://example.com/dash" }] }, place);
  e.personRequestChanges(dChanges.id, 1, "Include p99 latency.");
  const dNextOpen = e.deliver(lead, { title: "Schema migration", summary: "Dry run ok", proof: [{ kind: "link", caption: "Log", url: "https://example.com/log" }] }, place);
  e.personApprove(dNextOpen.id, 1, null, "Tag v2.0 after merge");
  const dNextDone = e.deliver(lead, { title: "Already acked next", summary: "Done", proof: [{ kind: "link", caption: "Ok", url: "https://example.com/ok" }] }, place);
  const approvedDone = e.personApprove(dNextDone.id, 1, null, "Close ticket");
  e.ack(lead, approvedDone.next!.item, "done", "Closed");

  e.send(s.cos, lead.address, "Confirm release window before cutoff.", null, null, { severity: "ACTION", dueAt: s.now() + H });
  e.send(s.cos, lead.address, "Send changelog draft.", null, null, { severity: "ACTION", dueAt: s.now() + 6 * H });
  e.alarm("disk", { diskPct: 91 }, "Disk at 91%");
  agentOwnerAction(db as never, lead, {
    op: "request",
    key: "prod-key",
    title: "Rotate export API key",
    human_only: "owner_permission",
    manual: "Requires console access",
    due_at: s.now() + 5 * H,
  });
  const ownCard = e.ask(lead, { title: "Merge PR #42?", question: "Merge when green?", options: [{ label: "Yes" }, { label: "No" }] });
  const asked = e.triageAskPerson(s.cos, ownCard.id, { question: "Merge when green?", options: [{ label: "Yes" }, { label: "No" }], allowText: true });
  e.personAnswer(asked.id, asked.rev, asked.ask!.options[0]!.id, null, "desktop");
  e.ack(lead, asked.id, "done", "will merge", { pr: "https://github.com/acme/repo/pull/42", when: "merged" });

  const tRecent = e.register("T-old-recent", "thread", "kite", lead.threadId);
  seedIntent(db, tRecent.threadId, tRecent.address, { title: "Schema draft" }, s.now() - 2 * DAY);
  e.report(tRecent, "Schema draft done", "Merged", null);
  e.resolve(lead, tRecent.address, { holder: tRecent.threadId, prMerged: false, lastReadAt: s.now(), worktree: { clean: true, inBase: true, why: "its branch is in main" } });

  db.prepare(`INSERT INTO tasks (id, project, title, norm, state, created_at, shipped_at) VALUES ('t-aa11bb', 'kite', 'Legacy bootstrap', 'legacy bootstrap', 'shipped', ?, ?)`).run(s.now() - 14 * DAY, s.now() - 10 * DAY);
  db.prepare(`INSERT INTO agents (thread_id, address, role, project, status, created_at, retired_at, retirement_kind) VALUES ('T-very-old', 'thread:kite:99', 'thread', 'kite', 'archived', ?, ?, 'observed_archive')`).run(s.now() - 20 * DAY, s.now() - 12 * DAY);

  s.advance(3 * H);

  const view = e.inbox(lead).text;
  assert.ok(Buffer.byteLength(view, "utf8") <= RECOVERY_MAX_BYTES, "fits under 8 KB");

  assert.match(view, /^You are lead:kite\./);
  assert.match(view, /Project kite: priority normal\./);
  assert.match(view, new RegExp(`Open scoping tasks \\(1\\): ${stask.id} "Export schema"`));
  assert.match(view, /Sam's direct messages still in force/);
  assert.match(view, /Keep exports backward-compatible\./);
  assert.match(view, new RegExp(`Your threads' questions waiting for you \\(1\\):[\\s\\S]*${q1.id}`));
  assert.match(view, /Waiting on PRs \(1\):\n- d-\S+: until https:\/\/github\.com\/acme\/repo\/pull\/42 is merged/);
  assert.match(view, new RegExp(`Standing rules you may cite:[\\s\\S]*${rule.id}`));
  assert.match(view, new RegExp(`Standing practices from Sam[\\s\\S]*${practice.id}`));

  assert.match(view, /Published status \(3h ago, STALE\):/);
  assert.match(view, /- Goal: Ship v2 export pipeline/);
  assert.match(view, new RegExp(`- \\[done\\] ${doneStep.id} "Schema design"`));
  assert.match(view, new RegExp(`- \\* \\[current\\] ${currentStep.id} "Build worker" — blocker: waiting on API token`));
  assert.match(view, /- Waiting on: PR 42 "CI green"/);
  assert.match(view, /- Blockers: "staging DB locked"/);
  assert.match(view, /- Update \(3h ago\): working_on: Worker retry loop \| Export tests; at: PR #42 under review; needs: Nothing right now/);

  assert.match(view, /Live threads \(3\):/);
  assert.match(view, new RegExp(`- ${t2.address} \\[failed\\] "Migration dry run" \\(codex/gpt-5\\) \\| base release/v2`));
  assert.match(view, new RegExp(`- ${t1.address} \\[running\\] "Worker retry loop" \\(claude-code/claude-sonnet\\) \\| PR #42 \\(open, checks passing, approved\\) \\| report: "Retry loop green" \\(3h ago\\) \\| ask: ${q1.id} "Keep old flag\\?"`));
  assert.match(view, new RegExp(`- ${t3.address} \\[stopped\\] "Paused benchmark" \\(acp-agy/neon\\)`));
  const threadsPart = view.slice(view.indexOf("Live threads (3):"));
  assert.ok(threadsPart.indexOf(t2.address) < threadsPart.indexOf(t1.address), "failed threads come before running threads");

  assert.match(view, /Deliverables \(3\):/);
  assert.match(view, new RegExp(`${dChanges.id} "Retry telemetry" \\(rev 1, changes requested`));
  assert.match(view, new RegExp(`${dNextOpen.id} "Schema migration" \\(rev 1, approved; unacked next`));
  assert.match(view, new RegExp(`${dReview.id} "Export CLI preview" \\(rev 1, in review`));
  assert.ok(!view.includes(dNextDone.id), "approved deliverable with acked next action is omitted");
  assert.ok(view.indexOf(dChanges.id) < view.indexOf(dNextOpen.id) && view.indexOf(dNextOpen.id) < view.indexOf(dReview.id), "changes -> unacked next -> review");

  assert.match(view, /Timers \(4\):/);
  assert.match(view, /host alarm a-[a-f0-9]+: disk \(3h ago\)/);
  assert.match(view, /mail due OVERDUE by 2h \(2026-12-10 13:00Z\)/);
  assert.match(view, /mail due in 3h \(2026-12-10 18:00Z\)/);
  assert.match(view, /action for Sam due in 2h.*prod-key "Rotate export API key"/);

  assert.match(view, /Recent work \(last 7d: 1 done task, 1 resolved\/archived thread\):/);
  assert.match(view, new RegExp(`- task ${doneStep.id} "Schema design" \\(done 3h ago\\)`));
  assert.match(view, new RegExp(`- ${tRecent.address} "Schema draft" \\(resolved 3h ago; its branch is in main\\)`));
  assert.match(view, /Older work \(>7d\): 1 done task, 1 resolved\/archived thread — pull with orch_inbox\(recovery=true\)\./);
  assert.ok(!view.includes("Legacy bootstrap"), "older work is counts-only in default view");

  const expanded = e.inbox(lead, { expanded: true }).text;
  assert.match(expanded, /Older work \(>7d: 1 done task, 1 resolved\/archived thread\):/);
  assert.match(expanded, /task t-aa11bb "Legacy bootstrap"/);
  assert.match(expanded, /thread:kite:99/);

  assert.ok(view.indexOf("Open items") < view.indexOf("Deliverables"));
  assert.ok(view.indexOf("Deliverables") < view.indexOf("Published status"));
  assert.ok(view.indexOf("Published status") < view.indexOf("Recent work"));
  assert.ok(view.indexOf("Recent work") < view.indexOf("Standing rules"));
});

test("CoS recovery view includes one line per project plus its own items and uses 'the owner' when ownerName is unset", () => {
  const s = setup("");
  const { e, db, cos, lead } = s;
  const beta = e.register("T-beta", "lead", "beta");
  e.setPriority("kite", "high");
  e.setStatus(lead.threadId, "active");
  e.setStatus(beta.threadId, "idle");
  e.publishStatus(lead, {
    goal: "Kite goal",
    steps: [{ title: "API refactor", state: "current" }, { title: "Ship", state: "next" }],
    waiting_on: [{ kind: "pr", ref: "https://github.com/acme/repo/pull/77" }],
  });
  e.publishStatus(beta, {
    goal: "Beta goal",
    steps: [{ title: "Cleanup", state: "done" }],
  });

  const c1 = e.ask(lead, { title: "Ship kite?", question: "Go live?", options: [{ label: "Yes" }, { label: "No" }] });
  e.triageAskPerson(cos, c1.id, { question: "Go live?", options: [{ label: "Yes" }, { label: "No" }], allowText: true });
  const c2 = e.ask(beta, { title: "Rename module?", question: "Rename it?", options: [{ label: "Yes" }, { label: "No" }] });

  const gamma = e.register("T-gamma", "lead", "gamma");
  e.setStatus(gamma.threadId, "idle");
  e.archiveProject("gamma", "person");

  s.advance(3 * H);
  e.publishStatus(lead, { waiting_on: [{ kind: "pr", ref: "https://github.com/acme/repo/pull/77" }] });

  e.send(lead, "cos", "Check deploy freeze", null, null, { severity: "ACTION", dueAt: s.now() + 2 * H });
  agentOwnerAction(db as never, lead, { op: "request", key: "dns-cut", title: "Flip DNS", human_only: "owner_permission", manual: "Registrar login", due_at: s.now() + 4 * H });

  const view = e.inbox(cos).text;
  assert.ok(Buffer.byteLength(view, "utf8") <= RECOVERY_MAX_BYTES);
  assert.match(view, /^You are cos\./);
  assert.match(view, new RegExp(`Waiting for your triage \\(1\\):[\\s\\S]*${c2.id}`));
  assert.match(view, /Projects \(2\):/);
  assert.match(view, /- kite \[high\]: lead:kite \(running\); Step 1 of 2: API refactor; waiting on PR 77; 1 card on the owner/);
  assert.ok(!/kite.*STALE/.test(view), "fresh status is not flagged stale");
  assert.match(view, /- beta: lead:beta \(idle\); The step is done; 0 cards on the owner; \[STALE 3h\]/);
  assert.ok(!view.includes("gamma"), "archived project is excluded");
  assert.match(view, /Timers \(2\):/);
  assert.match(view, /action for the owner due in 4h.*\[kite\] dns-cut "Flip DNS"/);
  assert.match(view, /Recent shipped tasks \(last 7d: 1\):/);
});

test("thread recovery view includes its task, brief title, last report with age, and lead's open messages", () => {
  const s = setup("Robin");
  const { e, db, lead } = s;
  const st = e.publishStatus(lead, {
    goal: "Fix search",
    steps: [{ title: "Index tuning", state: "current", blocker: "needs fixture" }],
  });
  const taskId = st.steps[0]!.id!;

  const w = e.register("T-w1", "thread", "kite", lead.threadId);
  e.setStatus(w.threadId, "active");
  db.prepare(`INSERT INTO spawns (thread_id, plan_id, via, lead, created_at, task) VALUES (?, NULL, 'plan', ?, ?, ?)`).run(w.threadId, lead.address, s.now() - H, taskId);
  seedIntent(db, w.threadId, w.address, { title: "Tune BM25 weights", providerId: "acp-agy", model: "neon" }, s.now() - H);
  e.report(w, "Baseline benchmark recorded", "Latency 120ms", null);
  s.advance(45 * 60_000);

  e.send(lead, w.address, "Re-run with k1=1.2 and post the delta.", null, null, { severity: "ACTION" });
  e.addRule({ text: "Always include timing numbers.", project: "kite", kinds: ["practice"], expiresAt: null, source: "test" });

  const view = e.inbox(w).text;
  assert.ok(Buffer.byteLength(view, "utf8") <= RECOVERY_MAX_BYTES);
  assert.match(view, new RegExp(`^You are ${w.address}\\.`));
  assert.match(view, /Brief: "Tune BM25 weights" \(acp-agy\/neon\)\./);
  assert.match(view, new RegExp(`Task: ${taskId} "Index tuning" \\(open; blocker: needs fixture\\)\\.`));
  assert.match(view, /Last report: "Baseline benchmark recorded" \(45m ago\)\./);
  assert.match(view, /Open messages from lead:kite \(1\):/);
  assert.match(view, /Re-run with k1=1\.2 and post the delta\./);
  assert.match(view, /Standing practices from Robin/);
});

test("busy fixture enforces section caps, '+N more' pointers, and the 8 KB bound for every role", () => {
  const s = setup("Sam");
  const { e, db, cos, lead } = s;

  for (let i = 1; i <= 25; i++) {
    e.send(cos, lead.address, `Urgent coordination note #${i}: ${"detail ".repeat(80)}`, null, null, { severity: "ACTION", dueAt: i <= 10 ? s.now() + i * H : null });
  }
  e.publishStatus(lead, {
    goal: "Large multi-stream release across backend, CLI, and UI",
    steps: Array.from({ length: 8 }, (_, i) => ({ title: `Stream ${i + 1} milestone`, state: i === 0 ? "done" : i === 1 ? "current" : "next" })),
    waiting_on: [{ kind: "owner", label: "release approval" }, { kind: "ci", label: "matrix" }],
    blockers: ["staging quota", "flaky test"],
    update: { working_on: ["Stream 2", "Triage backlog"], at: "Halfway through wave", needs: "Approval on card" },
  });
  for (let i = 1; i <= 18; i++) {
    const t = e.register(`T-busy-${i}`, "thread", "kite", lead.threadId);
    e.setStatus(t.threadId, i % 4 === 0 ? "error" : i % 3 === 0 ? "active" : "idle");
    seedIntent(db, t.threadId, t.address, { title: `Workstream thread ${i} implementation`, providerId: "claude-code", model: "claude-sonnet" }, s.now() - i * 1000);
    e.report(t, `Report ${i}: completed batch`, "details", null);
  }
  for (let i = 1; i <= 12; i++) {
    e.deliver(lead, { title: `Deliverable ${i} with full proof`, summary: `Summary ${i}`, proof: [{ kind: "link", caption: "Link", url: `https://example.com/${i}` }] }, { roots: [] });
  }
  for (let i = 1; i <= 12; i++) {
    const c = e.ask(lead, { title: `Decision ${i}?`, question: `Pick option for ${i}`, options: [{ label: "Yes" }, { label: "No" }] });
    if (i <= 10) {
      const asked = e.triageAskPerson(cos, c.id, { question: `Pick ${i}`, options: [{ label: "Yes" }, { label: "No" }], allowText: true });
      e.personAnswer(asked.id, asked.rev, asked.ask!.options[0]!.id, null, "desktop");
      e.ack(lead, asked.id, "done", "waiting", { pr: `https://github.com/acme/repo/pull/${1000 + i}`, when: "merged" });
    }
  }
  for (let i = 1; i <= 12; i++) {
    e.addRule({ text: `Rule ${i}: settle routine cards for area ${i} automatically.`, project: "kite", kinds: ["question"], expiresAt: null, source: "test" });
    e.addRule({ text: `Practice ${i}: verify invariant ${i} before reporting work.`, project: "kite", kinds: ["practice"], expiresAt: null, source: "test" });
  }
  for (let i = 1; i <= 15; i++) {
    db.prepare(`INSERT INTO tasks (id, project, title, norm, state, created_at, shipped_at) VALUES (?, 'kite', ?, ?, 'shipped', ?, ?)`).run(
      `t-r${String(i).padStart(5, "0")}`,
      `Recent task ${i}`,
      `recent task ${i}`,
      s.now() - 2 * DAY,
      s.now() - i * H,
    );
  }
  for (let i = 1; i <= 20; i++) {
    db.prepare(`INSERT INTO tasks (id, project, title, norm, state, created_at, shipped_at) VALUES (?, 'kite', ?, ?, 'shipped', ?, ?)`).run(
      `t-o${String(i).padStart(5, "0")}`,
      `Older task ${i}`,
      `older task ${i}`,
      s.now() - 20 * DAY,
      s.now() - (10 + i) * DAY,
    );
  }

  for (let i = 1; i <= 25; i++) {
    const slug = `proj-${String(i).padStart(2, "0")}`;
    const l = e.register(`T-lead-${slug}`, "lead", slug);
    e.setStatus(l.threadId, "idle");
    e.publishStatus(l, { goal: `Goal ${i}`, steps: [{ title: `Step A for ${slug}`, state: "current" }], waiting_on: [{ kind: "owner", label: "signoff" }] });
    e.send(l, "cos", `Status escalation from ${slug}: ${"context ".repeat(60)}`, null, null, { severity: "ACTION" });
  }

  const busyThread = e.agents().find((a) => a.address === "thread:kite:1")!;
  for (let i = 1; i <= 20; i++) {
    e.send(lead, busyThread.address, `Lead instruction #${i}: ${"spec ".repeat(90)}`, null, null, { severity: "ACTION" });
  }
  for (let i = 1; i <= 15; i++) {
    e.send(cos, s.steward.address, `Steward review item #${i}: ${"audit ".repeat(70)}`, null, null, { severity: "ACTION" });
  }

  const leadView = e.inbox(lead).text;
  const cosView = e.inbox(cos).text;
  const stewardView = e.inbox(s.steward).text;
  const threadView = e.inbox(busyThread).text;

  assert.ok(Buffer.byteLength(leadView, "utf8") <= RECOVERY_MAX_BYTES, `lead view ${Buffer.byteLength(leadView, "utf8")} > ${RECOVERY_MAX_BYTES}`);
  assert.ok(Buffer.byteLength(cosView, "utf8") <= RECOVERY_MAX_BYTES, `cos view ${Buffer.byteLength(cosView, "utf8")} > ${RECOVERY_MAX_BYTES}`);
  assert.ok(Buffer.byteLength(stewardView, "utf8") <= RECOVERY_MAX_BYTES, `steward view ${Buffer.byteLength(stewardView, "utf8")} > ${RECOVERY_MAX_BYTES}`);
  assert.ok(Buffer.byteLength(threadView, "utf8") <= RECOVERY_MAX_BYTES, `thread view ${Buffer.byteLength(threadView, "utf8")} > ${RECOVERY_MAX_BYTES}`);

  assert.match(leadView, /\+\d+ more: orch_inbox\(/, "lead view shows +N more pointer");
  assert.match(cosView, /\+\d+ more: orch_inbox\(/, "cos view shows +N more pointer");
  assert.match(stewardView, /\+\d+ more: orch_inbox\(/, "steward view shows +N more pointer");
  assert.match(threadView, /\+\d+ more: orch_inbox\(/, "thread view shows +N more pointer");
  assert.match(leadView, /Older work \(>7d\): 20 done tasks/);

  const expandedLead = e.inbox(lead, { expanded: true }).text;
  const expandedCos = e.inbox(cos, { expanded: true }).text;
  assert.ok(expandedLead.length > leadView.length, "expanded pull includes longer recent and older sections");
  assert.ok(Buffer.byteLength(expandedLead, "utf8") <= RECOVERY_EXPANDED_MAX_BYTES, "expanded lead fits expanded cap");
  assert.ok(Buffer.byteLength(expandedCos, "utf8") <= RECOVERY_EXPANDED_MAX_BYTES, "expanded cos fits expanded cap");
  assert.match(expandedLead, /Older task 1/);
});

const scratchRoot = join(import.meta.dirname, ".scratch");
mkdirSync(scratchRoot, { recursive: true });
const scratch = mkdtempSync(join(scratchRoot, "recovery-view-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("orch_inbox(recovery=true) returns expanded recovery view without acking unread mail, and tool description explains when to call it", async () => {
  const root = mkdtempSync(join(scratch, "srv-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const cos = pre.register("T-cos", "cos", null);
  const lead = pre.register("T-lead", "lead", "otter");
  pre.publishStatus(lead, { goal: "Ship recovery", steps: [{ title: "Implement", state: "current" }] });
  pre.send(cos, lead.address, "Unread actionable ping", null, null, { severity: "ACTION" });
  raw.prepare(`INSERT INTO tasks (id, project, title, norm, state, created_at, shipped_at) VALUES ('t-old001', 'otter', 'Old milestone', 'old milestone', 'shipped', ?, ?)`).run(Date.now() - 20 * DAY, Date.now() - 10 * DAY);

  type ToolDef = { name: string; description: string; execute: (p: unknown, ctx: { threadId: string }) => Promise<{ content: { text: string }[]; isError?: boolean }> };
  const tools = new Map<string, ToolDef>();
  let contributor: ((ctx: { threadId?: string }) => string | null) | null = null;
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
  const bb: any = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "settings")
          return {
            define: (schema: Record<string, { default: unknown }>) => {
              const v: any = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
              Object.assign(v, { batchInbox: true, stateDir: join(root, "state"), projectsDir: join(root, "projects"), memoryConfig: "", prPollMinutes: 0, dreamsEnabled: false, cloudConfigPath: join(root, "no-cloud.json") });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => Object.assign(raw, { name: file }), kv: noop };
        if (k === "agents")
          return {
            registerTool: (t: ToolDef) => tools.set(t.name, t),
            configure: () => {},
            contributeInstructions: (fn: (ctx: { threadId?: string }) => string | null) => {
              contributor = fn;
            },
          };
        if (k === "events") return { on: () => {} };
        if (k === "http") return { route: () => {} };
        if (k === "rpc") return { register: () => {} };
        if (k === "cli") return noop;
        if (k === "background") return { service: () => {} };
        if (k === "server") return { loopbackBaseUrl: "http://127.0.0.1:9", experimental_appUrl: null };
        if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
        return noop;
      },
    },
  );
  await plugin(bb);

  const inboxTool = tools.get("orch_inbox")!;
  assert.ok(inboxTool);
  assert.match(inboxTool.description, /orch_inbox\(recovery=true\).*compact/i, "tool description tells agents when to call recovery pull");

  const contributed = contributor!({ threadId: "T-lead" })!;
  assert.match(contributed, /Published status/);
  assert.match(contributed, /Ship recovery/);
  assert.match(contributed, /Older work \(>7d\): 1 done task/);

  const res = await inboxTool.execute({ recovery: true }, { threadId: "T-lead" });
  assert.ok(!res.isError);
  const text = res.content[0]!.text;
  assert.match(text, /Published status/);
  assert.match(text, /Old milestone/, "recovery=true includes expanded older work");

  const digestRes = await inboxTool.execute({}, { threadId: "T-lead" });
  const digest = JSON.parse(digestRes.content[0]!.text) as { count: number };
  assert.equal(digest.count, 1, "recovery=true does not ack unread mail");

  const bad = await inboxTool.execute({ recovery: true, id: "i-0103" }, { threadId: "T-lead" });
  assert.equal(bad.isError, true);

  raw.close();
});

test("orchestrator-initiated compaction pushes an agent-only recovery view, dedups thread.idle, and skips a cleared role", async () => {
  const root = mkdtempSync(join(scratch, "compact-push-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  pre.register("T-cos", "cos", null);
  const lead = pre.register("T-lead", "lead", "otter");
  pre.setStatus(lead.threadId, "active");
  pre.publishStatus(lead, { goal: "Ship compact hook", steps: [{ title: "CANARY-COS-STEP", state: "current" }] });

  const sends: { threadId: string; mode?: string; input: { type: string; text?: string; visibility?: string }[] }[] = [];
  const events: { seq: number; type: string; createdAt: number; data?: Record<string, unknown> }[] = [];
  const listeners = new Map<string, ((ev: any) => void)[]>();
  let cliRun: ((argv: string[], ctx: { threadId: string | null; cwd: string | null }) => Promise<{ exitCode: number; stdout: string }>) | null = null;
  let onCompact: (() => void) | null = null;

  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
  const bb: any = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "settings")
          return {
            define: (schema: Record<string, { default: unknown }>) => {
              const v: any = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
              Object.assign(v, { batchInbox: true, cosCompactTokens: 300_000, stateDir: join(root, "state"), projectsDir: join(root, "projects"), memoryConfig: "", prPollMinutes: 0, dreamsEnabled: false, cloudConfigPath: join(root, "no-cloud.json") });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => Object.assign(raw, { name: file }), kv: noop };
        if (k === "agents") return { registerTool: () => {}, configure: () => {}, contributeInstructions: () => {} };
        if (k === "events") return { on: (name: string, fn: (ev: any) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]) };
        if (k === "sdk")
          return {
            threads: {
              get: async ({ threadId }: { threadId: string }) => ({ id: threadId, status: "idle", archivedAt: null }),
              context: async () => ({ usage: { usedTokens: 400_000, snapshot: { capturedAt: "2026-12-10T04:00:00Z" } } }),
              compact: async () => {
                onCompact?.();
                return { ok: true };
              },
              send: async (req: { threadId: string; mode?: string; input: { type: string; text?: string; visibility?: string }[] }) => {
                sends.push(req);
                return { delivery: "sent" };
              },
              events: {
                list: async (q: { types?: string[]; afterSeq?: string }) => {
                  const after = q.afterSeq ? Number(q.afterSeq) : 0;
                  return events.filter((e) => e.seq > after && (!q.types || q.types.includes(e.type)));
                },
              },
            },
            plugins: noop,
            environments: noop,
            projects: noop,
          };
        if (k === "cli") return { register: (c: { run: typeof cliRun }) => (cliRun = c.run) };
        if (k === "http") return { route: () => {} };
        if (k === "rpc") return { register: () => {} };
        if (k === "background") return { service: () => {} };
        if (k === "server") return { loopbackBaseUrl: "http://127.0.0.1:9", experimental_appUrl: null };
        if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
        return noop;
      },
    },
  );
  await plugin(bb);

  const out = await cliRun!(["compact-cos"], { threadId: null, cwd: null });
  assert.match(out.stdout, /requested compaction of the CoS's context at 400000 tokens/);
  assert.equal(sends.length, 1);
  assert.equal(sends[0]!.threadId, "T-cos");
  assert.equal(sends[0]!.mode, "queue-if-active");
  assert.equal(sends[0]!.input.length, 1);
  assert.equal(sends[0]!.input[0]!.visibility, "agent-only", "recovery push must be agent-only");
  assert.match(sends[0]!.input[0]!.text ?? "", /Context compacted\. Fresh recovery view/);
  assert.match(sends[0]!.input[0]!.text ?? "", /CANARY-COS-STEP/);
  assert.equal(isOwnInboxNotice("orchestrator", "orchestrator", sends[0]!.input), true);

  events.push({ seq: 50, type: "thread/compacted", createdAt: Date.now() + 1000 });
  for (const fn of listeners.get("thread.idle") ?? []) fn({ thread: { id: "T-cos" }, lastAssistantText: "" });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sends.length, 1, "thread.idle deduplicates the compaction already pushed by compactCos");
  const curAfterDedup = raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-cos'`).get() as { value: number } | undefined;
  assert.equal(curAfterDedup?.value, 50, "compactCursor advances past the deduplicated compaction");

  events.push({ seq: 80, type: "thread/compacted", createdAt: Date.now() + 2000 });
  for (const fn of listeners.get("thread.idle") ?? []) fn({ thread: { id: "T-cos" }, lastAssistantText: "" });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sends.length, 2, "a subsequent compaction after dedupe triggers a new recovery push");
  const curAfterSecond = raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-cos'`).get() as { value: number } | undefined;
  assert.equal(curAfterSecond?.value, 80);

  onCompact = () => {
    raw.prepare(`UPDATE agents SET retired_at = ? WHERE thread_id = 'T-cos'`).run(Date.now());
  };
  await cliRun!(["compact-cos", "--force"], { threadId: null, cwd: null });
  assert.equal(sends.length, 2, "no recovery view sent after role is cleared during compact await");

  raw.close();
});

test("auto-compaction events on thread.idle push an agent-only recovery view for thread/compacted and contextCompaction while ignoring pre-load history", async () => {
  const root = mkdtempSync(join(scratch, "auto-compact-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const leadA = pre.register("T-lead-a", "lead", "alpha");
  const leadB = pre.register("T-lead-b", "lead", "beta");
  pre.publishStatus(leadA, { goal: "Alpha CANARY-AUTO-A", steps: [{ title: "Step A", state: "current" }] });
  pre.publishStatus(leadB, { goal: "Beta CANARY-AUTO-B", steps: [{ title: "Step B", state: "current" }] });

  const sends: { threadId: string; input: { type: string; text?: string; visibility?: string }[] }[] = [];
  const byThread = new Map<string, { seq: number; type: string; createdAt: number; data?: Record<string, unknown> }[]>([
    ["T-lead-a", [{ seq: 10, type: "thread/compacted", createdAt: Date.now() - 60_000 }]],
    ["T-lead-b", []],
  ]);
  const listeners = new Map<string, ((ev: any) => void)[]>();
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
  const bb: any = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "settings")
          return {
            define: (schema: Record<string, { default: unknown }>) => {
              const v: any = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
              Object.assign(v, { batchInbox: true, stateDir: join(root, "state"), projectsDir: join(root, "projects"), memoryConfig: "", prPollMinutes: 0, dreamsEnabled: false, cloudConfigPath: join(root, "no-cloud.json") });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => Object.assign(raw, { name: file }), kv: noop };
        if (k === "agents") return { registerTool: () => {}, configure: () => {}, contributeInstructions: () => {} };
        if (k === "events") return { on: (name: string, fn: (ev: any) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]) };
        if (k === "sdk")
          return {
            threads: {
              get: async ({ threadId }: { threadId: string }) => ({ id: threadId, status: "idle", archivedAt: null }),
              send: async (req: { threadId: string; input: { type: string; text?: string; visibility?: string }[] }) => {
                sends.push(req);
                return { delivery: "sent" };
              },
              events: {
                list: async (q: { threadId: string; types?: string[]; afterSeq?: string }) => {
                  const after = q.afterSeq ? Number(q.afterSeq) : 0;
                  return (byThread.get(q.threadId) ?? []).filter((e) => e.seq > after && (!q.types || q.types.includes(e.type)));
                },
              },
            },
            plugins: noop,
            environments: noop,
            projects: noop,
          };
        if (k === "cli") return noop;
        if (k === "http") return { route: () => {} };
        if (k === "rpc") return { register: () => {} };
        if (k === "background") return { service: () => {} };
        if (k === "server") return { loopbackBaseUrl: "http://127.0.0.1:9", experimental_appUrl: null };
        if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
        return noop;
      },
    },
  );
  await plugin(bb);
  const idle = async (threadId: string) => {
    for (const fn of listeners.get("thread.idle") ?? []) fn({ thread: { id: threadId }, lastAssistantText: "" });
    await new Promise((r) => setTimeout(r, 40));
  };

  await idle("T-lead-a");
  assert.equal(sends.length, 0, "pre-load compaction history is ignored");

  byThread.get("T-lead-a")!.push({ seq: 25, type: "thread/compacted", createdAt: Date.now() + 1000 });
  await idle("T-lead-a");
  assert.equal(sends.length, 1);
  assert.equal(sends[0]!.threadId, "T-lead-a");
  assert.equal(sends[0]!.input[0]!.visibility, "agent-only");
  assert.match(sends[0]!.input[0]!.text ?? "", /CANARY-AUTO-A/);

  await idle("T-lead-a");
  assert.equal(sends.length, 1);

  byThread.get("T-lead-b")!.push({ seq: 15, type: "item/completed", createdAt: Date.now() + 1000, data: { item: { type: "contextCompaction" } } });
  await idle("T-lead-b");
  assert.equal(sends.length, 2);
  assert.equal(sends[1]!.threadId, "T-lead-b");
  assert.equal(sends[1]!.input[0]!.visibility, "agent-only");
  assert.match(sends[1]!.input[0]!.text ?? "", /CANARY-AUTO-B/);

  raw.close();
});


test("owner direct messages and newest lead messages survive item caps", () => {
  const s = setup("Sam");
  const { e, cos, lead } = s;

  for (let i = 1; i <= 8; i++) {
    s.advance(1000);
    const l = e.register(`T-cap-${i}`, "lead", `p${i}`);
    e.send(l, "cos", `Older lead escalation #${i}`, null, null, { severity: "ACTION" });
    e.send(cos, lead.address, `Older CoS dispatch #${i}`, null, null, { severity: "ACTION" });
  }
  s.advance(1000);
  e.ownerCosMessage("OWNER-COS-CANARY: hold all merges today.");

  const cosView = e.inbox(cos).text;
  assert.match(cosView, /OWNER-COS-CANARY: hold all merges today\./);
  assert.match(cosView, /\+1 more: orch_inbox\(\)/);

  e.ownerMessage("kite", "OWNER-LEAD-CANARY: pause schema rollout.");
  const leadView = e.inbox(lead).text;
  const openItemsBlock = leadView.slice(leadView.indexOf("Open items ("), leadView.indexOf("Sam's direct messages still in force"));
  assert.match(openItemsBlock, /OWNER-LEAD-CANARY: pause schema rollout\./);
  assert.match(openItemsBlock, /\+1 more: orch_inbox\(\)/);

  const worker = e.register("T-cap-w", "thread", "kite", lead.threadId);
  for (let i = 1; i <= 6; i++) {
    s.advance(1000);
    e.send(lead, worker.address, `Older worker order #${i}`, null, null, { severity: "ACTION" });
  }
  s.advance(1000);
  e.send(lead, worker.address, "LATEST-LEAD-INSTRUCTION: rebase before pushing.", null, null, { severity: "ACTION" });

  const workerView = e.inbox(worker).text;
  assert.match(workerView, /LATEST-LEAD-INSTRUCTION: rebase before pushing\./);
  assert.match(workerView, /\+1 more: orch_inbox\(\)/);
});

test("budget trimming empties lower sections before compacting or dropping owner direct messages and owed decisions", () => {
  const s = setup("Sam");
  const { e, db, cos, lead } = s;

  const ownerTail = "BINDING-OWNER-TAIL-PAST-250";
  const longOwnerBody = `${"Preserve strict API compatibility across every endpoint. ".repeat(6)}${ownerTail}`;
  assert.ok(longOwnerBody.length > 350);
  e.ownerMessage("kite", longOwnerBody);

  const owedIds: string[] = [];
  for (let i = 1; i <= 4; i++) {
    const w = e.register(`T-owed-${i}`, "thread", "kite", lead.threadId);
    const q = e.ask(w, { title: `Critical thread question #${i}`, question: `Answer question ${i}?`, options: [{ label: "Yes" }, { label: "No" }] });
    owedIds.push(q.id);
  }

  for (let i = 1; i <= 6; i++) {
    e.send(cos, lead.address, `Long coordination note #${i}: ${"context ".repeat(90)}`, null, null, { severity: "ACTION" });
  }
  e.publishStatus(lead, {
    goal: "Very busy release with many parallel streams",
    steps: Array.from({ length: 6 }, (_, i) => ({ title: `Milestone ${i + 1}`, state: i === 0 ? "current" : "next" })),
    waiting_on: [{ kind: "owner", label: "signoff" }],
    blockers: ["staging lock"],
  });
  for (let i = 1; i <= 15; i++) {
    const t = e.register(`T-low-${i}`, "thread", "kite", lead.threadId);
    e.setStatus(t.threadId, "idle");
    seedIntent(db, t.threadId, t.address, { title: `Background stream ${i} implementation details`, providerId: "claude-code", model: "claude-sonnet" }, s.now() - i * 1000);
    e.report(t, `Report ${i}: batch complete`, "details", null);
  }
  for (let i = 1; i <= 10; i++) {
    e.deliver(lead, { title: `Deliverable ${i} full review package`, summary: `Summary ${i}`, proof: [{ kind: "link", caption: "Link", url: `https://example.com/d/${i}` }] }, { roots: [] });
    e.addRule({ text: `Rule ${i}: auto-settle routine question area ${i} with full details.`, project: "kite", kinds: ["question"], expiresAt: null, source: "test" });
    e.addRule({ text: `Practice ${i}: always verify invariant ${i} with full checklist.`, project: "kite", kinds: ["practice"], expiresAt: null, source: "test" });
  }

  const view = e.inbox(lead).text;
  assert.ok(Buffer.byteLength(view, "utf8") <= RECOVERY_MAX_BYTES);

  const openEnd = view.indexOf("Sam's direct messages still in force");
  const owedStart = view.indexOf("Your threads' questions waiting for you");
  assert.ok(openEnd > 0 && owedStart > openEnd);
  assert.ok(view.slice(0, openEnd).includes(ownerTail), "full owner direct message survives uncompacted in Open items");
  assert.ok(view.slice(openEnd, owedStart).includes(ownerTail), "full owner direct message survives uncompacted in directInForce");
  for (const id of owedIds) {
    assert.ok(view.includes(id), `owed question ${id} survives intact under budget pressure`);
  }
});

test("published status trims done and next steps before current, blockers, waiting_on and emits a +N more pointer", () => {
  const s = setup("Sam");
  const { e, db, cos, lead } = s;

  for (let i = 1; i <= 8; i++) {
    e.send(cos, lead.address, `Priority item #${i}: ${"payload ".repeat(90)}`, null, null, { severity: "ACTION" });
  }
  for (let i = 1; i <= 8; i++) {
    e.deliver(lead, { title: `Deliverable ${i} for release verification with extended scope`, summary: `S${i}`, proof: [{ kind: "link", caption: "Doc", url: `https://example.com/r/${i}` }] }, { roots: [] });
  }
  for (let i = 1; i <= 4; i++) {
    const w = e.register(`T-stq-${i}`, "thread", "kite", lead.threadId);
    e.ask(w, { title: `Open thread question ${i} requiring lead decision soon`, question: `Pick ${i}?`, options: [{ label: "Yes" }, { label: "No" }] });
  }
  e.publishStatus(lead, {
    goal: "GOAL-KEEP: Cut over v3 storage safely",
    steps: [
      { title: "DONE-STEP-1: Initial draft", state: "done" },
      { title: "DONE-STEP-2: Prototype schema", state: "done" },
      { title: "DONE-STEP-3: Dry run A", state: "done" },
      { title: "DONE-STEP-4: Shadow read verification", state: "done" },
      { title: "CURRENT-STEP: Dual-write rollout", state: "current", blocker: "CURRENT-BLOCKER-TOKEN" },
      { title: "NEXT-STEP-1: Flip primary reads", state: "next" },
      { title: "NEXT-STEP-2: Drain legacy queue", state: "next" },
      { title: "NEXT-STEP-3: Drop old tables", state: "next" },
    ],
    waiting_on: [{ kind: "pr", ref: "https://github.com/acme/repo/pull/501", label: "WAIT-KEEP-CI" }],
    blockers: ["TOP-BLOCKER-KEEP"],
    update: { working_on: ["Dual-write rollout"], at: "Halfway", needs: "Nothing" },
  });
  for (let i = 1; i <= 10; i++) {
    const t = e.register(`T-st-${i}`, "thread", "kite", lead.threadId);
    seedIntent(db, t.threadId, t.address, { title: `Helper stream ${i}`, providerId: "claude-code", model: "claude-sonnet" }, s.now() - i * 1000);
  }
  for (let i = 1; i <= 8; i++) {
    e.addRule({ text: `Rule ${i}: standing rule description ${"detail ".repeat(15)}`, project: "kite", kinds: ["question"], expiresAt: null, source: "test" });
    e.addRule({ text: `Practice ${i}: standing practice description ${"check ".repeat(15)}`, project: "kite", kinds: ["practice"], expiresAt: null, source: "test" });
  }

  const view = e.inbox(lead).text;
  assert.ok(Buffer.byteLength(view, "utf8") <= RECOVERY_MAX_BYTES);
  assert.match(view, /GOAL-KEEP: Cut over v3 storage safely/);
  assert.match(view, /\* \[current\].*CURRENT-STEP: Dual-write rollout.*CURRENT-BLOCKER-TOKEN/);
  assert.match(view, /- Blockers: "TOP-BLOCKER-KEEP"/);
  assert.match(view, /- Waiting on: PR 501 "WAIT-KEEP-CI"/);
  assert.ok(!view.includes("DONE-STEP-4"), "finished steps drop before current/blockers/waiting_on");
  assert.match(view, /- \+\d+ more status lines?: orch_inbox\(recovery=true\)/);
});

test("recovery view uses inbox_entries policy so urgent notices and reports classify as high", () => {
  const s = setup("Sam");
  const { e, lead } = s;

  const w = e.register("T-pol-w", "thread", "kite", lead.threadId);
  const prUrl = "https://github.com/acme/repo/pull/9942";
  const noticeTail = "NOTICE-FAILURE-TAIL-PAST-100";
  e.report(w, `Completed migration audit across every storage partition and benchmarked latency delta`, "All green", prUrl);
  e.notifySupervisor(w, `Worker failed on prompt block ${"trace ".repeat(15)}${noticeTail}`, true);
  e.notifySupervisor(w, "Routine turn ended cleanly", false);

  const view = e.inbox(lead).text;
  assert.ok(!/\[low\].*Completed migration audit/.test(view), "orch_report classifies as high via inbox_entries");
  assert.ok(!/\[low\].*Worker failed on prompt block/.test(view), "urgent notifySupervisor notice classifies as high via inbox_entries");
  assert.match(view, /\[low\].*Routine turn ended cleanly/, "non-wake notice stays [low]");
  assert.ok(view.includes(prUrl), "high report keeps PR URL past the 100-char low truncation limit");
  assert.ok(view.includes(noticeTail), "high urgent notice is not truncated at the 100-char low limit");
});

test("recovery view queries avoid alarms temp sort and filter closed/dead deliverable next actions", () => {
  const s = setup("Sam");
  const { e, db, lead } = s;

  const plan = db
    .prepare(`EXPLAIN QUERY PLAN SELECT id, level, at, item_id FROM alarms ORDER BY rowid DESC LIMIT 1`)
    .all() as { detail: string }[];
  assert.ok(!plan.some((p) => /TEMP B-TREE/i.test(p.detail)), `alarms query should use rowid B-tree without temp sort: ${JSON.stringify(plan)}`);

  const place = { roots: [] };
  for (let i = 1; i <= 12; i++) {
    const d = e.deliver(lead, { title: `Acked deliverable ${i}`, summary: `S${i}`, proof: [{ kind: "link", caption: "L", url: `https://example.com/a/${i}` }] }, place);
    const ap = e.personApprove(d.id, 1, null, `Acked next ${i}`);
    e.ack(lead, ap.next!.item, "done", "ok");
  }
  const deadDeliv = e.deliver(lead, { title: "Dead next deliverable", summary: "S", proof: [{ kind: "link", caption: "L", url: "https://example.com/dead" }] }, place);
  const deadAp = e.personApprove(deadDeliv.id, 1, null, "Dead next action");
  db.prepare(`UPDATE items SET state = 'dead' WHERE id = ?`).run(deadAp.next!.item);

  const openDeliv = e.deliver(lead, { title: "OPEN-NEXT-CANARY", summary: "S", proof: [{ kind: "link", caption: "L", url: "https://example.com/open" }] }, place);
  e.personApprove(openDeliv.id, 1, null, "Must still surface");

  const view = e.inbox(lead).text;
  assert.match(view, /Deliverables \(1\):/);
  assert.match(view, /OPEN-NEXT-CANARY/);
  assert.ok(!view.includes("Dead next deliverable"), "approved deliverable with dead next item is excluded");
  assert.ok(!view.includes("Acked deliverable"), "approved deliverables with closed next items do not consume the SQL LIMIT");
});

type MockEvent = { seq: number; type: string; createdAt: number; data?: Record<string, unknown> };

function listEvents(rows: readonly MockEvent[], q: { types?: string[]; afterSeq?: string; order?: string; limit?: string }): MockEvent[] {
  const after = q.afterSeq ? Number(q.afterSeq) : 0;
  let out = rows.filter((e) => e.seq > after && (!q.types || q.types.includes(e.type)));
  out = [...out].sort((a, b) => (q.order === "desc" ? b.seq - a.seq : a.seq - b.seq));
  const lim = q.limit ? Number(q.limit) : out.length;
  return out.slice(0, lim);
}

test("auto-compaction detection pages forward through >100 item/completed events without skipping a compaction", async () => {
  const root = mkdtempSync(join(scratch, "compact-page-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const lead = pre.register("T-page", "lead", "alpha");
  pre.publishStatus(lead, { goal: "Alpha CANARY-PAGED", steps: [{ title: "Step", state: "current" }] });

  const sends: { threadId: string; input: { type: string; text?: string; visibility?: string }[] }[] = [];
  const events: MockEvent[] = [{ seq: 100, type: "item/completed", createdAt: Date.now() - 10_000, data: { item: { type: "agentMessage" } } }];
  const listeners = new Map<string, ((ev: any) => void)[]>();
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
  const bb: any = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "settings")
          return {
            define: (schema: Record<string, { default: unknown }>) => {
              const v: any = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
              Object.assign(v, { batchInbox: true, stateDir: join(root, "state"), projectsDir: join(root, "projects"), memoryConfig: "", prPollMinutes: 0, dreamsEnabled: false, cloudConfigPath: join(root, "no-cloud.json") });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => Object.assign(raw, { name: file }), kv: noop };
        if (k === "agents") return { registerTool: () => {}, configure: () => {}, contributeInstructions: () => {} };
        if (k === "events") return { on: (name: string, fn: (ev: any) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]) };
        if (k === "sdk")
          return {
            threads: {
              get: async ({ threadId }: { threadId: string }) => ({ id: threadId, status: "idle", archivedAt: null }),
              send: async (req: { threadId: string; input: { type: string; text?: string; visibility?: string }[] }) => {
                sends.push(req);
                return { delivery: "sent" };
              },
              events: { list: async (q: { types?: string[]; afterSeq?: string; order?: string; limit?: string }) => listEvents(events, q) },
            },
            plugins: noop,
            environments: noop,
            projects: noop,
          };
        if (k === "cli") return noop;
        if (k === "http") return { route: () => {} };
        if (k === "rpc") return { register: () => {} };
        if (k === "background") return { service: () => {} };
        if (k === "server") return { loopbackBaseUrl: "http://127.0.0.1:9", experimental_appUrl: null };
        if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
        return noop;
      },
    },
  );
  await plugin(bb);
  const idle = async () => {
    for (const fn of listeners.get("thread.idle") ?? []) fn({ thread: { id: "T-page" }, lastAssistantText: "" });
    await new Promise((r) => setTimeout(r, 40));
  };

  await idle();
  assert.equal(sends.length, 0);

  const now = Date.now() + 1000;
  events.push({ seq: 120, type: "item/completed", createdAt: now, data: { item: { type: "contextCompaction" } } });
  for (let seq = 121; seq <= 250; seq++) {
    events.push({ seq, type: "item/completed", createdAt: now + seq, data: { item: { type: "toolCall" } } });
  }
  await idle();
  assert.equal(sends.length, 1, "compaction >100 items back is found by ascending pagination");
  assert.match(sends[0]!.input[0]!.text ?? "", /CANARY-PAGED/);
  const cur = raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-page'`).get() as { value: number } | undefined;
  assert.equal(cur?.value, 250);

  await idle();
  assert.equal(sends.length, 1);

  raw.close();
});

test("compactCos dedupe survives concurrent thread.idle, long compactions, and plugin restarts, then pushes on a subsequent compaction", async () => {
  const root = mkdtempSync(join(scratch, "compact-dedupe-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  pre.register("T-cos", "cos", null);
  const lead = pre.register("T-lead", "lead", "otter");
  pre.publishStatus(lead, { goal: "Ship dedupe", steps: [{ title: "CANARY-DEDUPE", state: "current" }] });

  const events: MockEvent[] = [{ seq: 40, type: "item/completed", createdAt: Date.now() - 5000, data: { item: { type: "agentMessage" } } }];

  const boot = async (opts: { fireIdleDuringCompact?: boolean; fireIdleDuringSend?: boolean } = {}) => {
    const sends: { threadId: string; input: { type: string; text?: string; visibility?: string }[] }[] = [];
    const listeners = new Map<string, ((ev: any) => void)[]>();
    let cliRun: ((argv: string[], ctx: { threadId: string | null; cwd: string | null }) => Promise<{ exitCode: number; stdout: string }>) | null = null;
    const fireIdle = () => {
      for (const fn of listeners.get("thread.idle") ?? []) fn({ thread: { id: "T-cos" }, lastAssistantText: "" });
    };
    const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
    const bb: any = new Proxy(
      {},
      {
        get(_t, k) {
          if (k === "pluginId") return "orchestrator";
          if (k === "settings")
            return {
              define: (schema: Record<string, { default: unknown }>) => {
                const v: any = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
                Object.assign(v, { batchInbox: true, cosCompactTokens: 300_000, stateDir: join(root, "state"), projectsDir: join(root, "projects"), memoryConfig: "", prPollMinutes: 0, dreamsEnabled: false, cloudConfigPath: join(root, "no-cloud.json") });
                return { get: async () => v, onChange: () => {} };
              },
            };
          if (k === "storage") return { database: () => Object.assign(raw, { name: file }), kv: noop };
          if (k === "agents") return { registerTool: () => {}, configure: () => {}, contributeInstructions: () => {} };
          if (k === "events") return { on: (name: string, fn: (ev: any) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]) };
          if (k === "sdk")
            return {
              threads: {
                get: async ({ threadId }: { threadId: string }) => ({ id: threadId, status: "idle", archivedAt: null }),
                context: async () => ({ usage: { usedTokens: 400_000, snapshot: { capturedAt: "2026-12-10T04:00:00Z" } } }),
                compact: async () => {
                  if (opts.fireIdleDuringCompact) {
                    events.push({ seq: 50, type: "thread/compacted", createdAt: Date.now() + 1000 });
                    fireIdle();
                    await new Promise((r) => setTimeout(r, 20));
                  }
                  return { ok: true };
                },
                send: async (req: { threadId: string; input: { type: string; text?: string; visibility?: string }[] }) => {
                  if (opts.fireIdleDuringSend) {
                    fireIdle();
                    await new Promise((r) => setTimeout(r, 20));
                  }
                  sends.push(req);
                  return { delivery: "sent" };
                },
                events: { list: async (q: { types?: string[]; afterSeq?: string; order?: string; limit?: string }) => listEvents(events, q) },
              },
              plugins: noop,
              environments: noop,
              projects: noop,
            };
          if (k === "cli") return { register: (c: { run: typeof cliRun }) => (cliRun = c.run) };
          if (k === "http") return { route: () => {} };
          if (k === "rpc") return { register: () => {} };
          if (k === "background") return { service: () => {} };
          if (k === "server") return { loopbackBaseUrl: "http://127.0.0.1:9", experimental_appUrl: null };
          if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
          return noop;
        },
      },
    );
    await plugin(bb);
    return {
      sends,
      cliRun: cliRun!,
      idle: async () => {
        fireIdle();
        await new Promise((r) => setTimeout(r, 40));
      },
    };
  };

  const first = await boot({ fireIdleDuringCompact: true, fireIdleDuringSend: true });
  await first.cliRun(["compact-cos"], { threadId: null, cwd: null });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(first.sends.length, 1, "in-flight thread.idle during compact/send does not double-push");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-cos'`).get() as { value: number } | undefined)?.value, 50);

  await first.cliRun(["compact-cos", "--force"], { threadId: null, cwd: null });
  assert.equal(first.sends.length, 2);

  const reloaded = await boot();
  events.push({ seq: 59, type: "item/completed", createdAt: Date.now() + 10_000, data: { item: { type: "contextCompaction" } } });
  events.push({ seq: 60, type: "thread/compacted", createdAt: Date.now() + 10_001 });
  await reloaded.idle();
  assert.equal(reloaded.sends.length, 0, "persisted compact.pushed_from deduplicates across reload and paired compaction events");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-cos'`).get() as { value: number } | undefined)?.value, 60);
  assert.equal(raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.pushed_from:T-cos'`).get(), undefined);

  events.push({ seq: 90, type: "thread/compacted", createdAt: Date.now() + 20_000 });
  await reloaded.idle();
  assert.equal(reloaded.sends.length, 1, "subsequent auto-compaction pushes normally");
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-cos'`).get() as { value: number } | undefined)?.value, 90);

  raw.close();
});

test("queued recovery view push updates the queued message with a visible label and retries on transient send failure", async () => {
  const root = mkdtempSync(join(scratch, "compact-queued-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const pre = new Engine(raw as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: true });
  const lead = pre.register("T-qlead", "lead", "alpha");
  pre.publishStatus(lead, { goal: "Alpha CANARY-QUEUED", steps: [{ title: "Step", state: "current" }] });

  const updates: { threadId: string; queuedMessageId: string; expectedUpdatedAt: number; input: { type: string; text?: string; visibility?: string }[] }[] = [];
  const events: MockEvent[] = [];
  const listeners = new Map<string, ((ev: any) => void)[]>();
  let failNextSend = true;
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
  const bb: any = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "settings")
          return {
            define: (schema: Record<string, { default: unknown }>) => {
              const v: any = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
              Object.assign(v, { batchInbox: true, stateDir: join(root, "state"), projectsDir: join(root, "projects"), memoryConfig: "", prPollMinutes: 0, dreamsEnabled: false, cloudConfigPath: join(root, "no-cloud.json") });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => Object.assign(raw, { name: file }), kv: noop };
        if (k === "agents") return { registerTool: () => {}, configure: () => {}, contributeInstructions: () => {} };
        if (k === "events") return { on: (name: string, fn: (ev: any) => void) => listeners.set(name, [...(listeners.get(name) ?? []), fn]) };
        if (k === "sdk")
          return {
            threads: {
              get: async ({ threadId }: { threadId: string }) => ({ id: threadId, status: "idle", archivedAt: null }),
              send: async () => {
                if (failNextSend) {
                  failNextSend = false;
                  throw new Error("transient transport timeout");
                }
                return { delivery: "queued", queuedMessage: { id: "qm-42", updatedAt: 987654 } };
              },
              queuedMessages: {
                update: async (req: { threadId: string; queuedMessageId: string; expectedUpdatedAt: number; input: { type: string; text?: string; visibility?: string }[] }) => {
                  updates.push(req);
                },
              },
              events: { list: async (q: { types?: string[]; afterSeq?: string; order?: string; limit?: string }) => listEvents(events, q) },
            },
            plugins: noop,
            environments: noop,
            projects: noop,
          };
        if (k === "cli") return noop;
        if (k === "http") return { route: () => {} };
        if (k === "rpc") return { register: () => {} };
        if (k === "background") return { service: () => {} };
        if (k === "server") return { loopbackBaseUrl: "http://127.0.0.1:9", experimental_appUrl: null };
        if (k === "log") return { info: () => {}, warn: () => {}, error: () => {} };
        return noop;
      },
    },
  );
  await plugin(bb);
  const idle = async () => {
    for (const fn of listeners.get("thread.idle") ?? []) fn({ thread: { id: "T-qlead" }, lastAssistantText: "" });
    await new Promise((r) => setTimeout(r, 40));
  };

  events.push({ seq: 25, type: "thread/compacted", createdAt: Date.now() + 1000 });
  await idle();
  assert.equal(updates.length, 0);
  assert.equal(raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-qlead'`).get(), undefined, "failed push does not advance compactCursor");

  await idle();
  assert.equal(updates.length, 1, "next thread.idle retries and updates queued message label");
  assert.equal(updates[0]!.queuedMessageId, "qm-42");
  assert.equal(updates[0]!.expectedUpdatedAt, 987654);
  assert.equal(updates[0]!.input[0]!.text, "Orchestrator · recovery view");
  assert.equal(updates[0]!.input[0]!.visibility, undefined);
  assert.equal(updates[0]!.input[1]!.visibility, "agent-only");
  assert.match(updates[0]!.input[1]!.text ?? "", /CANARY-QUEUED/);
  assert.equal((raw.prepare(`SELECT value FROM cursors WHERE name = 'compact.seq:T-qlead'`).get() as { value: number } | undefined)?.value, 25);

  raw.close();
});

test("lead recovery view flags waits older than 6h oldest-first when every task is done", () => {
  // Why: after compaction a lead with all steps done needs a prompt to chase or clear old published waits.
  const s = setup("");
  const { e, db, lead } = s;

  e.publishStatus(lead, {
    goal: "Ship shard pipeline",
    steps: [{ title: "Verify export", state: "done" }],
    waiting_on: [{ kind: "thread", ref: "thread:kite:4", label: "Shard receipts" }],
  });

  s.advance(3 * H);
  e.publishStatus(lead, {
    waiting_on: [
      { kind: "deploy", label: "Canary rollout" },
      { kind: "lead", who: "infra", label: "Cluster window" },
      { kind: "thread", ref: "thread:kite:4", label: "Shard receipts" },
    ],
  });
  s.advance(7 * H);
  e.publishStatus(lead, {
    waiting_on: [
      { kind: "deploy", label: "Canary rollout" },
      { kind: "lead", who: "infra", label: "Cluster window" },
      { kind: "thread", ref: "thread:kite:4", label: "Shard receipts" },
    ],
  });
  s.advance(H);

  const view = e.inbox(lead).text;
  assert.match(view, /Dropped or gone quiet \(3\):/);
  const oldestLine = '- [waiting 11h, no active step] thread:kite:4 "Shard receipts"';
  const deployLine = '- [waiting 8h, no active step] deploy "Canary rollout"';
  const leadLine = '- [waiting 8h, no active step] the infra lead "Cluster window"';
  assert.ok(view.includes(oldestLine), view);
  assert.ok(view.includes(deployLine), view);
  assert.ok(view.includes(leadLine), view);
  assert.ok(view.indexOf(oldestLine) < view.indexOf(deployLine), "oldest stale wait sorts first");
  assert.ok(view.indexOf(deployLine) < view.indexOf(leadLine), "equal-age waits preserve order");

  const legacy = e.register("T-lead-legacy", "lead", "birch");
  e.publishStatus(legacy, {
    goal: "Legacy wait fallback",
    steps: [{ title: "Close rollout", state: "done" }],
    waiting_on: [{ kind: "thread", ref: "thread:birch:2", label: "Batch summary" }],
  });
  const row = db.prepare(`SELECT json FROM lead_status WHERE project = 'birch'`).get() as { json: string };
  const parsed = JSON.parse(row.json) as Record<string, unknown>;
  delete parsed.waits;
  parsed.updatedAt = s.now() - 8 * H;
  db.prepare(`UPDATE lead_status SET json = ? WHERE project = 'birch'`).run(JSON.stringify(parsed));

  const legacyView = e.inbox(legacy).text;
  assert.match(legacyView, /Dropped or gone quiet \(1\):/);
  assert.match(legacyView, /- \[waiting 8h, no active step\] thread:birch:2 "Batch summary"/);
});

test("lead recovery view does not flag a fresh wait until it exceeds 6h", () => {
  // Why: short waits under 6h are normal churn and should not add noise to Dropped or gone quiet.
  const s = setup("");
  const { e, lead } = s;

  e.publishStatus(lead, {
    goal: "Ship shard pipeline",
    steps: [{ title: "Verify export", state: "done" }],
    waiting_on: [{ kind: "thread", ref: "thread:kite:4", label: "Shard receipts" }],
  });

  s.advance(5 * H);
  e.publishStatus(lead, {
    waiting_on: [{ kind: "thread", ref: "thread:kite:4", label: "Shard receipts" }],
  });
  s.advance(H);

  const atSixHours = e.inbox(lead).text;
  assert.ok(!atSixHours.includes("Dropped or gone quiet"), "wait at 6h with fresh status is not flagged");

  s.advance(H);
  const atSevenHours = e.inbox(lead).text;
  assert.match(atSevenHours, /Dropped or gone quiet \(1\):/);
  assert.match(atSevenHours, /- \[waiting 7h, no active step\] thread:kite:4 "Shard receipts"/);
});

test("lead recovery view does not flag an old wait or stale status while a current or next open step exists", () => {
  // Why: an active current or next step already tracks the work, so only orphaned waits should surface.
  const s = setup("");
  const { e, lead } = s;

  const st = e.publishStatus(lead, {
    goal: "Ship shard pipeline",
    steps: [{ title: "Run verification", state: "current" }],
    waiting_on: [{ kind: "thread", ref: "thread:kite:4", label: "Shard receipts" }],
  });

  s.advance(8 * H);
  assert.ok(!e.inbox(lead).text.includes("no active step"), "old wait with a current open step is not flagged");

  e.publishStatus(lead, {
    steps: [{ id: st.steps[0]!.id, title: "Run verification", state: "next" }],
    waiting_on: [{ kind: "thread", ref: "thread:kite:4", label: "Shard receipts" }],
  });
  s.advance(3 * H);
  const withNext = e.inbox(lead).text;
  assert.ok(!withNext.includes("no active step"), "old wait and stale status with a next open step are not flagged");

  e.publishStatus(lead, {
    steps: [{ id: st.steps[0]!.id, title: "Run verification", state: "done" }],
    waiting_on: [{ kind: "thread", ref: "thread:kite:4", label: "Shard receipts" }],
  });
  assert.match(e.inbox(lead).text, /- \[waiting 11h, no active step\] thread:kite:4 "Shard receipts"/);
});

test("lead recovery view flags a stale status with a wait without duplicating a wait line, and stays quiet on finished or held projects", () => {
  // Why: an active wait under 6h on a stale status still deserves a nudge before it lingers, while finished or held projects have nothing to chase.
  const s = setup("");
  const { e, lead } = s;

  e.publishStatus(lead, {
    goal: "Ship shard pipeline",
    steps: [{ title: "Verify export", state: "done" }],
    waiting_on: [{ kind: "thread", ref: "thread:kite:4", label: "Shard receipts" }],
  });

  s.advance(4 * H);
  const staleOnly = e.inbox(lead).text;
  assert.match(staleOnly, /Dropped or gone quiet \(1\):/);
  assert.match(staleOnly, /- \[status stale 4h, no active step\] publish orch_status or clear the wait/);
  assert.ok(!staleOnly.includes("[waiting "), "wait under 6h does not add a wait line");

  s.advance(3 * H);
  const withStaleWait = e.inbox(lead).text;
  assert.match(withStaleWait, /Dropped or gone quiet \(1\):/);
  assert.match(withStaleWait, /- \[waiting 7h, no active step\] thread:kite:4 "Shard receipts"/);
  assert.ok(!withStaleWait.includes("[status stale "), "stale status line is not duplicated when a wait line exists");

  e.setHold("kite", true);
  assert.ok(!e.inbox(lead).text.includes("Dropped or gone quiet"), "held project suppresses stale-wait and stale-status lines");
  e.setHold("kite", false);
  assert.match(e.inbox(lead).text, /- \[waiting 7h, no active step\] thread:kite:4 "Shard receipts"/);

  const finished = e.register("T-lead-done", "lead", "cedar");
  e.publishStatus(finished, {
    goal: "Complete archive",
    steps: [{ title: "Close checklist", state: "done" }],
    waiting_on: [],
  });
  s.advance(5 * H);
  assert.ok(!e.inbox(finished).text.includes("Dropped or gone quiet"), "all-done status with no waits is not nagged past 2h");
});

test("lead recovery view keeps dropped tasks ahead of stale waits under the cap of 6", () => {
  // Why: orphaned waits must not crowd out dropped tasks when Dropped or gone quiet hits its 6-line cap.
  const s = setup("");
  const { e, db, lead } = s;

  e.publishStatus(lead, {
    goal: "Ship shard pipeline",
    steps: [{ title: "Verify export", state: "done" }],
    waiting_on: [{ kind: "thread", ref: "thread:kite:4", label: "First stale wait" }],
  });
  s.advance(2 * H);
  e.publishStatus(lead, {
    waiting_on: [
      { kind: "thread", ref: "thread:kite:4", label: "First stale wait" },
      { kind: "owner", label: "Second stale wait" },
    ],
  });
  for (let i = 1; i <= 5; i++) {
    db.prepare(`INSERT INTO tasks (id, project, title, norm, state, created_at, dropped_at) VALUES (?, 'kite', ?, ?, 'dropped', ?, ?)`).run(
      `t-dr100${i}`,
      `Dropped cleanup ${i}`,
      `dropped cleanup ${i}`,
      s.now() - 2 * DAY,
      s.now() - i * H,
    );
  }
  s.advance(7 * H);

  const compact = e.inbox(lead).text;
  const droppedStart = compact.indexOf("Dropped or gone quiet (7):");
  assert.ok(droppedStart >= 0, compact);
  const droppedSec = compact.slice(droppedStart);
  const firstWaitLine = '- [waiting 9h, no active step] thread:kite:4 "First stale wait"';
  assert.ok(droppedSec.includes(firstWaitLine), "oldest stale wait fills slot 6");
  for (let i = 1; i <= 5; i++) {
    const idx = droppedSec.indexOf(`t-dr100${i}`);
    assert.ok(idx >= 0 && idx < droppedSec.indexOf(firstWaitLine), `dropped row ${i} stays ahead of stale waits`);
  }
  assert.ok(!droppedSec.includes("Second stale wait"), "second stale wait overflows past cap of 6");
  assert.match(droppedSec, /- \+1 more: orch_inbox\(recovery=true\)/);

  const expanded = e.inbox(lead, { expanded: true }).text;
  const expandedSec = expanded.slice(expanded.indexOf("Dropped or gone quiet (7):"));
  assert.ok(expandedSec.includes('- [waiting 7h, no active step] the owner "Second stale wait"'), "expanded view shows overflow stale wait");
});
