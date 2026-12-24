import { tx, type Db } from "./db.ts";
import { freshFor, runnerSchema, runId, type Runner } from "./run-progress.ts";

type Row = Runner & { writer: string; lead: string };
export type RunnerScope = { project: string; lead: string; writer: string };
const keep = 7 * 86_400_000;
const maxRunning = 16;
const bound = (raw: string | undefined) => {
  if (!raw || !/^(0|[1-9]\d{0,9})$/.test(raw)) throw new Error("Expected an unsigned integer of up to ten digits");
  return Number(raw);
};

// start ID TOTAL UNIT, then update|finish|fail|cancel ID DONE.
// The CLI supplies the scope. No free-form log, file path or target project
// crosses the runner boundary. Absolute counts make retries safe.
export function reportRun(db: Db, scope: RunnerScope, args: readonly string[], now = Date.now()) {
  const [op, name, raw, unit] = args;
  if (args.length !== (op === "start" ? 4 : 3) || !op || !["start", "update", "finish", "fail", "cancel"].includes(op)) {
    throw new Error("Expected progress start ID TOTAL UNIT or progress update|finish|fail|cancel ID DONE");
  }
  const id = runId.parse(name);
  const n = bound(raw);
  const { project, lead, writer } = scope;
  return tx(db, () => {
    const old = db.prepare("SELECT * FROM runner_progress WHERE project=? AND id=?").get(project, id) as Row | undefined;
    if (old && (old.lead !== lead || old.writer !== writer)) throw new Error("Attempt belongs to a different thread");
    if (op === "start") {
      if (old) {
        if (old.total !== n || old.unit !== unit || old.phase !== "running") throw new Error("Use a new attempt ID");
        return { changed: false, run: runnerSchema.parse(old) };
      }
      const run = runnerSchema.parse({ id, done: 0, total: n, unit, at: now, phase: "running" });
      db.prepare("DELETE FROM runner_progress WHERE at < ?").run(now - keep);
      const active = db.prepare("SELECT count(*) AS n FROM runner_progress WHERE project=? AND lead=? AND phase='running' AND at>?")
        .get(project, lead, now - freshFor) as { n: number };
      if (active.n >= maxRunning) throw new Error("Too many concurrent runs in this project");
      db.prepare("INSERT INTO runner_progress (project,lead,writer,id,done,total,unit,phase,at) VALUES (?,?,?,?,0,?,?,?,?)")
        .run(project, lead, writer, id, n, run.unit, run.phase, now);
      return { changed: true, run };
    }
    if (!old) throw new Error("Start the run before publishing progress");
    const phase = op === "finish" ? "finished" : op === "fail" ? "failed" : op === "cancel" ? "cancelled" : "running";
    if (n > old.total || n < old.done || phase === "finished" && n !== old.total) throw new Error("Invalid cumulative count for this run");
    if (old.phase !== "running" && (phase !== old.phase || n !== old.done)) throw new Error("Attempt already closed");
    // Ignore retries. Allow infrequent same-count heartbeats for long units.
    if (n === old.done && phase === old.phase && (phase !== "running" || now - old.at < 60_000)) {
      return { changed: false, run: runnerSchema.parse(old) };
    }
    const run = runnerSchema.parse({ ...old, done: n, phase, at: now });
    db.prepare("UPDATE runner_progress SET done=?, phase=?, at=? WHERE project=? AND id=?").run(n, phase, now, project, id);
    return { changed: true, run };
  });
}

// One query for the whole board. Never expose writer or lead identifiers in
// a checkpoint. Keep all active attempts and a short tail of terminal ones.
export function readRuns(db: Db, now = Date.now()) {
  const rows = db.prepare("SELECT lead,id,done,total,unit,phase,at FROM runner_progress WHERE at>? ORDER BY at DESC, id")
    .all(now - freshFor) as (Runner & { lead: string })[];
  const byLead = new Map<string, Runner[]>();
  for (const { lead, ...run } of rows) {
    const list = byLead.get(lead) ?? [];
    if (run.phase !== "running" && list.filter(r => r.phase !== "running").length >= 3) continue;
    list.push(run);
    byLead.set(lead, list);
  }
  return byLead;
}
