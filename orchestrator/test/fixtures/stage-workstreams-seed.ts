import { DatabaseSync } from "node:sqlite";
import { Engine, type PrResult } from "../../core/engine.ts";
import { statusParams } from "../../core/status.ts";
import { settleColumns } from "../../core/work-board.ts";

export const SYNTHETIC_PROJECT = "realtime-voice-agent-platform-migration";
export const SECONDARY_PROJECT = "docs-site-refresh";

const MIN = 60_000;
const HOUR = 3_600_000;

const prResult = (
  n: number,
  state: string,
  over: { checks?: string; review?: string; attention?: string; mergeable?: string; mergeState?: string } = {},
): PrResult =>
  ({
    outcome: "available",
    pullRequest: {
      url: `https://github.com/example-org/voice-migration/pull/${n}`,
      number: n,
      state,
      attention: over.attention ?? "none",
      checks: { state: over.checks ?? "passing" },
      review: { state: over.review ?? "review_required" },
      mergeability: { mergeable: over.mergeable ?? "MERGEABLE", state: over.mergeState ?? "clean" },
    },
  }) as never;

export function seedStageWorkstreamsDb(dbPath: string, now = Date.now()) {
  const db = new DatabaseSync(dbPath);
  let clock = now - 3 * HOUR;
  const engine = new Engine(
    db as never,
    { now: () => clock, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} },
    { owner: "the owner", batchInbox: false },
  );

  const cos = engine.register("thr_stage_cos", "cos", null);
  engine.register("thr_stage_steward", "steward", null);
  const lead = engine.register("thr_stage_lead_voice", "lead", SYNTHETIC_PROJECT);
  const leadDocs = engine.register("thr_stage_lead_docs", "lead", SECONDARY_PROJECT);

  const status = engine.publishStatus(
    lead,
    statusParams.parse({
      goal: "Migrate realtime voice agents with zero dropped calls",
      steps: [
        { title: "Gateway hardening", state: "current" },
        { title: "Layer B permissions", state: "next" },
        { title: "Realtime relay", state: "next" },
        { title: "Usage billing", state: "next" },
        { title: "Multi-region handoff", state: "next", stage: "planning" },
        { title: "Future cleanup", state: "next" },
      ],
      update: {
        working_on: [
          "Gateway cap is ready to merge",
          "Layer B went back to planning after review",
          "Relay reconnect and greeting fix are building",
        ],
        at: "Gateway cap is ready to merge; relay reconnect is building; Layer B went back to planning after review.",
        needs: "",
      },
    }),
  );
  const stepId = (title: string) => status.steps.find((s) => s.title === title)!.id!;

  const spawnThread = (
    threadId: string,
    title: string,
    taskId: string | null,
    statusWord: "active" | "idle",
    idleOffsetMs = 0,
    envId?: string,
  ) => {
    const a = engine.register(threadId, "thread", SYNTHETIC_PROJECT, lead.threadId);
    db.prepare(`INSERT OR REPLACE INTO spawns (thread_id, plan_id, via, lead, created_at, task) VALUES (?, NULL, 'plan', ?, ?, ?)`).run(
      threadId,
      lead.address,
      now - 2 * MIN,
      taskId,
    );
    db.prepare(`INSERT OR REPLACE INTO spawn_intents (key, kind, body, address, lead, context, created_at, state, thread_id) VALUES (?, 'thread', ?, ?, ?, '{}', ?, 'settled', ?)`).run(
      `intent:${threadId}`,
      JSON.stringify({ title, providerId: "claude-code", model: "sonnet" }),
      a.address,
      lead.address,
      now - 2 * MIN,
      threadId,
    );
    if (envId) db.prepare(`UPDATE agents SET environment_id = ? WHERE thread_id = ?`).run(envId, threadId);
    db.prepare(`UPDATE agents SET status = ?, idle_at = ?, created_at = ? WHERE thread_id = ?`).run(
      statusWord,
      statusWord === "idle" ? now - idleOffsetMs : null,
      now - 2 * MIN,
      threadId,
    );
    return engine.agentByThread(threadId) ?? a;
  };

  // 1. Shipping + merge card waiting on the owner
  const t1 = spawnThread(
    "thr_stage_1",
    "Websocket gateway: raise the per-tenant connection cap and add back-pressure signals across nodes",
    stepId("Gateway hardening"),
    "idle",
    14 * MIN,
    "env_stage_1",
  );
  clock = now - 14 * MIN;
  engine.prSeen(t1, "env_stage_1", prResult(4098, "open", { checks: "passing", review: "approved", attention: "ready_to_merge" }));
  const mergeDec = engine.ask(lead, {
    title: "Merge the websocket gateway connection cap",
    question: "Merge PR #4098 for the per-tenant connection cap?",
    action: "merge",
    task: stepId("Gateway hardening"),
    blocks: [{ kind: "pr", url: "https://github.com/example-org/voice-migration/pull/4098" }],
    options: [{ label: "Merge" }, { label: "Wait" }],
  });
  engine.triageAskPerson(cos, mergeDec.id, {
    question: "Merge PR #4098 for the per-tenant connection cap?",
    options: [{ label: "Merge" }, { label: "Wait" }],
    allowText: true,
  });

  // 2. Failing checks staying in review
  const t2 = spawnThread(
    "thr_stage_2",
    "Streaming billing meter: count partial audio seconds per workspace and emit audit logs",
    stepId("Usage billing"),
    "idle",
    40 * MIN,
    "env_stage_2",
  );
  clock = now - 40 * MIN;
  engine.prSeen(t2, "env_stage_2", prResult(4127, "open", { checks: "failing", review: "review_required", attention: "checks_failed" }));

  // 3. Back to planning after a review (PR #4102 already open)
  const t3 = spawnThread(
    "thr_stage_3",
    "Layer B permission model: re-plan the tenant boundary after security review notes",
    stepId("Layer B permissions"),
    "idle",
    20 * MIN,
    "env_stage_3",
  );
  clock = now - 2 * HOUR;
  engine.prSeen(t3, "env_stage_3", prResult(4102, "open", { checks: "passing", review: "review_required", attention: "review_requested" }));
  clock = now - 20 * MIN;
  engine.report(t3, "Re-planning tenant boundary after review", "Returning to planning after security review notes.", null, null, "planning");

  // 4. Back to building on changes requested
  const t4 = spawnThread(
    "thr_stage_4",
    "Fix the dropped first syllable when a caller speaks during the greeting prompt playback",
    stepId("Gateway hardening"),
    "active",
    0,
    "env_stage_4",
  );
  clock = now - 30 * MIN;
  engine.prSeen(t4, "env_stage_4", prResult(4131, "open", { checks: "passing", review: "changes_requested", attention: "changes_requested" }));

  // 5. Building (running, no PR)
  const t5 = spawnThread(
    "thr_stage_5",
    "Realtime transcription relay: reconnect cleanly with resume tokens after network drops",
    stepId("Realtime relay"),
    "active",
    0,
    "env_stage_5",
  );
  clock = now - 10 * MIN;
  engine.report(t5, "Relay reconnect progress", "Implementing resume token handshake.", null);

  // 6. Scoping task + planner thread
  clock = now - 2 * HOUR;
  const scopeTask = engine.openTask(lead, "Latency dashboard percentiles");
  const t6 = spawnThread(
    "thr_stage_6",
    "Latency dashboard: scope which percentiles the on-call page should display first",
    null,
    "idle",
    90 * MIN,
    "env_stage_6",
  );
  db.prepare(`UPDATE spawns SET scope_task = ? WHERE thread_id = ?`).run(scopeTask.id, t6.threadId);

  // 7. Building (draft PR, idle)
  const t7 = spawnThread(
    "thr_stage_7",
    "Voice activity detection: tune the silence threshold for noisy call-centre audio",
    stepId("Realtime relay"),
    "idle",
    2 * HOUR,
    "env_stage_7",
  );
  clock = now - 2 * HOUR;
  engine.prSeen(t7, "env_stage_7", prResult(4135, "draft", { checks: "pending", review: "none", attention: "none" }));

  // Secondary project with 1 live building workstream
  clock = now - 15 * MIN;
  const docsStatus = engine.publishStatus(
    leadDocs,
    statusParams.parse({
      goal: "Refresh quickstart docs for the new CLI",
      steps: [{ title: "Quickstart rewrite", state: "current" }],
      update: { working_on: ["Rewriting quickstart"], at: "Rewriting the quickstart for the new command line.", needs: "" },
    }),
  );
  const td = engine.register("thr_stage_docs_1", "thread", SECONDARY_PROJECT, leadDocs.threadId);
  db.prepare(`INSERT OR REPLACE INTO spawns (thread_id, plan_id, via, lead, created_at, task) VALUES (?, NULL, 'plan', ?, ?, ?)`).run(
    td.threadId,
    leadDocs.address,
    now - 2 * MIN,
    docsStatus.steps[0]!.id!,
  );
  db.prepare(`INSERT OR REPLACE INTO spawn_intents (key, kind, body, address, lead, context, created_at, state, thread_id) VALUES (?, 'thread', ?, ?, ?, '{}', ?, 'settled', ?)`).run(
    `intent:${td.threadId}`,
    JSON.stringify({ title: "Quickstart: rewrite the first five minutes for the new command line walkthrough", providerId: "claude-code", model: "sonnet" }),
    td.address,
    leadDocs.address,
    now - 2 * MIN,
    td.threadId,
  );
  db.prepare(`UPDATE agents SET status = 'active', idle_at = NULL, created_at = ? WHERE thread_id = ?`).run(now - 2 * MIN, td.threadId);

  // Keep lead timestamps fresh so status isn't stale
  db.prepare(`UPDATE agents SET status = 'idle', idle_at = ?, created_at = ? WHERE role IN ('cos','steward','lead')`).run(now - 5 * MIN, now - 2 * MIN);
  settleColumns(db as never, now, { log: false });
  db.close();
}
