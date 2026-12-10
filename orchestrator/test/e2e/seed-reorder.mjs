import { DatabaseSync } from "node:sqlite";
import { Engine } from "../../core/engine.ts";

export const SYNTHETIC_PROJECTS = [
  { slug: "zinnia-grid", priority: "urgent", needs: 0, activityOffset: 10 },
  { slug: "amber-loom", priority: "low", needs: 2, activityOffset: 50 },
  { slug: "cedar-forge", priority: "normal", needs: 1, activityOffset: 150 },
  { slug: "synthetic-lantern-observatory-sixty-char-project-slug-name01", priority: "high", needs: 0, activityOffset: 90 },
  { slug: "birch-relay", priority: "high", needs: 0, activityOffset: 40 },
  { slug: "cobalt-kiln", priority: "normal", needs: 0, activityOffset: 120 },
  { slug: "synthetic-meadow-compass-workshop-sixty-char-project-slug-02", priority: "normal", needs: 0, activityOffset: 80 },
  { slug: "fern-harbor", priority: "normal", needs: 0, activityOffset: 70 },
  { slug: "granite-dock", priority: "normal", needs: 0, activityOffset: 60 },
  { slug: "hazel-craft", priority: "normal", needs: 0, activityOffset: 30 },
  { slug: "indigo-mill", priority: "normal", needs: 0, activityOffset: 20 },
  { slug: "synthetic-harbor-beacon-telemetry-sixty-char-project-slug-03", priority: "low", needs: 0, activityOffset: 110 },
  { slug: "juniper-bay", priority: "low", needs: 0, activityOffset: 100 },
  { slug: "maple-press", priority: "low", needs: 0, activityOffset: 25 },
  { slug: "quartz-yard", priority: "low", needs: 0, activityOffset: 15 },
];

export const EXCLUDED_PROJECTS = ["held-archive-bay", "quiet-ember-dock", "scoping-prism-lab"];

export const EXPECTED_PRESET_ORDERS = {
  priority: [
    "zinnia-grid",
    "birch-relay",
    "synthetic-lantern-observatory-sixty-char-project-slug-name01",
    "cedar-forge",
    "cobalt-kiln",
    "fern-harbor",
    "granite-dock",
    "hazel-craft",
    "indigo-mill",
    "synthetic-meadow-compass-workshop-sixty-char-project-slug-02",
    "amber-loom",
    "juniper-bay",
    "maple-press",
    "quartz-yard",
    "synthetic-harbor-beacon-telemetry-sixty-char-project-slug-03",
  ],
  alpha: [
    "amber-loom",
    "birch-relay",
    "cedar-forge",
    "cobalt-kiln",
    "fern-harbor",
    "granite-dock",
    "hazel-craft",
    "indigo-mill",
    "juniper-bay",
    "maple-press",
    "quartz-yard",
    "synthetic-harbor-beacon-telemetry-sixty-char-project-slug-03",
    "synthetic-lantern-observatory-sixty-char-project-slug-name01",
    "synthetic-meadow-compass-workshop-sixty-char-project-slug-02",
    "zinnia-grid",
  ],
  needs_you: [
    "amber-loom",
    "cedar-forge",
    "zinnia-grid",
    "birch-relay",
    "synthetic-lantern-observatory-sixty-char-project-slug-name01",
    "cobalt-kiln",
    "fern-harbor",
    "granite-dock",
    "hazel-craft",
    "indigo-mill",
    "synthetic-meadow-compass-workshop-sixty-char-project-slug-02",
    "juniper-bay",
    "maple-press",
    "quartz-yard",
    "synthetic-harbor-beacon-telemetry-sixty-char-project-slug-03",
  ],
  recent: [
    "cedar-forge",
    "cobalt-kiln",
    "synthetic-harbor-beacon-telemetry-sixty-char-project-slug-03",
    "juniper-bay",
    "synthetic-lantern-observatory-sixty-char-project-slug-name01",
    "synthetic-meadow-compass-workshop-sixty-char-project-slug-02",
    "fern-harbor",
    "granite-dock",
    "amber-loom",
    "birch-relay",
    "hazel-craft",
    "maple-press",
    "indigo-mill",
    "quartz-yard",
    "zinnia-grid",
  ],
};

export function seedReorderDb(dbPath) {
  const base = Date.now() - 200_000;
  let now = base;
  const raw = new DatabaseSync(dbPath);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF");
  const engine = new Engine(
    raw,
    {
      now: () => now,
      deliver: async () => ({ delivery: "sent" }),
      mirror: () => {},
      changed: () => {},
      log: () => {},
      files: () => ({ dir: "/tmp/unused", kept: "/tmp/unused" }),
    },
    { escalateMs: 300_000, timeoutPlanRule: "", resendMs: 600_000, owner: "", pokemon: false, batchInbox: false, inboxDebounceMs: 0, inboxGapMs: 0, inboxSteerAfterMs: 0 },
  );

  const cos = engine.register("thr_synth_cos", "cos", null);
  for (let i = 0; i < SYNTHETIC_PROJECTS.length; i++) {
    const p = SYNTHETIC_PROJECTS[i];
    const activityAt = base + p.activityOffset * 1000;
    now = base + i * 10;
    engine.ensureProject(p.slug, null);
    if (p.priority !== "normal") engine.setPriority(p.slug, p.priority);
    const threadId = `thr_synth_lead_${i}`;
    const address = `lead:${p.slug}`;
    raw
      .prepare(`INSERT INTO agents (thread_id, address, role, project, status, active_at, created_at) VALUES (?, ?, 'lead', ?, 'active', ?, ?)`)
      .run(threadId, address, p.slug, activityAt, base);
    const lead = engine.agentByThread(threadId);

    const statusJson = JSON.stringify({
      goal: `Synthetic workstream for ${p.slug}`,
      steps: [
        { id: "s1", title: "Scope synthetic task", state: "done" },
        { id: "s2", title: `Build ${p.slug}`, state: "current" },
        { id: "s3", title: "Ship release", state: "next" },
      ],
      waitingOn: { kind: "none", ref: null, label: null },
      blockers: [],
      update: { workingOn: [`Building ${p.slug}`], at: `Active work on ${p.slug}`, needs: "", updateAt: activityAt },
      updatedAt: activityAt,
    });
    raw
      .prepare(`INSERT OR REPLACE INTO lead_status (project, address, thread_id, json, updated_at) VALUES (?, ?, ?, ?, ?)`)
      .run(p.slug, lead.address, lead.threadId, statusJson, activityAt);

    now = activityAt;
    engine.boardAdd("notice", lead.address, p.slug, `Update for ${p.slug}`, "Synthetic progress check", null);

    for (let k = 0; k < p.needs; k++) {
      now = activityAt - 1000 * (k + 1);
      if (k === 0) {
        const d = engine.ask(lead, {
          title: `Synthetic ask for ${p.slug}`,
          question: `Pick synthetic option for ${p.slug}?`,
          options: [{ label: "Proceed" }, { label: "Wait" }],
        });
        engine.triageAskPerson(cos, d.id, {
          question: `Pick synthetic option for ${p.slug}?`,
          options: [{ label: "Proceed" }, { label: "Wait" }],
          allowText: false,
        });
      } else {
        raw
          .prepare(
            `INSERT INTO owner_actions (id, project, key, title, state, actor, note, rev, updated, manual, requested_at, requester)
             VALUES (?, ?, ?, ?, 'requested', ?, '', 0, ?, ?, ?, ?)`,
          )
          .run(`oa-synth-${p.slug}-${k}`, p.slug, `synth-${k}`, `Synthetic action ${k} for ${p.slug}`, lead.address, now, "Synthetic owner step", now, lead.address);
      }
    }
    raw.prepare(`UPDATE agents SET created_at = ?, active_at = ?, idle_at = NULL WHERE project = ?`).run(base, activityAt, p.slug);
    raw.prepare(`UPDATE events SET at = ? WHERE project = ? AND at > ?`).run(activityAt, p.slug, activityAt);
    raw.prepare(`UPDATE decisions SET updated_at = ? WHERE project = ? AND updated_at > ?`).run(activityAt, p.slug, activityAt);
  }

  // Seed one held, one quiet, and one scoping project so the gate exercises section partitioning.
  now = base + 5_000;
  engine.ensureProject("held-archive-bay", null);
  engine.setPriority("held-archive-bay", "urgent");
  engine.setHold("held-archive-bay", true);
  raw
    .prepare(`INSERT INTO agents (thread_id, address, role, project, status, idle_at, created_at) VALUES (?, ?, 'lead', ?, 'idle', ?, ?)`)
    .run("thr_synth_held", "lead:held-archive-bay", "held-archive-bay", base, base);

  engine.ensureProject("quiet-ember-dock", null);
  engine.setPriority("quiet-ember-dock", "high");
  raw
    .prepare(`INSERT INTO agents (thread_id, address, role, project, status, idle_at, created_at) VALUES (?, ?, 'lead', ?, 'idle', ?, ?)`)
    .run("thr_synth_quiet", "lead:quiet-ember-dock", "quiet-ember-dock", base, base);

  engine.ensureProject("scoping-prism-lab", null);
  engine.setPriority("scoping-prism-lab", "urgent");
  engine.setMode("scoping-prism-lab", "scoping", "person");
  raw
    .prepare(`INSERT INTO agents (thread_id, address, role, project, status, active_at, created_at) VALUES (?, ?, 'lead', ?, 'active', ?, ?)`)
    .run("thr_synth_scoping", "lead:scoping-prism-lab", "scoping-prism-lab", base + 5_000, base);

  raw.prepare(`DELETE FROM project_order`).run();
  raw.close();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dbPath = process.argv[2];
  if (!dbPath) throw new Error("Usage: node test/e2e/seed-reorder.mjs <path/to/data.db>");
  seedReorderDb(dbPath);
  console.log(JSON.stringify({ seeded: SYNTHETIC_PROJECTS.length, excluded: EXCLUDED_PROJECTS, expected: EXPECTED_PRESET_ORDERS }));
}
