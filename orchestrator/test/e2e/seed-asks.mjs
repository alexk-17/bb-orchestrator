// Seeds open owner asks into a COPY of an orchestrator data.db, for the Projects gate's answer checks (--only clicks):
//   node test/e2e/seed-asks.mjs <copy of data.db> [count]
// Each ask is a clone of an open one, half with a short recommended answer (one click on the rail), half with a long one
// (answered from its sheet). Refuses a database file that bb is using: run it before the isolated bb starts.
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";

const [path, n = "8"] = process.argv.slice(2);
if (!path || !existsSync(path)) throw new Error("usage: seed-asks.mjs <copy of data.db> [count]");
if (existsSync(`${path}-wal`) || existsSync(`${path}-shm`)) throw new Error("this database is open (it has a -wal or -shm file): seed a stopped copy");
const db = new DatabaseSync(path);
// an open owner ask if there is one, else the newest owner ask with options, reopened
const base =
  db.prepare("SELECT * FROM decisions WHERE state = 'asked' AND at_level = 'person' AND action IS NULL ORDER BY updated_at DESC LIMIT 1").get() ??
  db.prepare("SELECT * FROM decisions WHERE at_level = 'person' AND action IS NULL AND json LIKE '%\"options\"%' ORDER BY updated_at DESC LIMIT 1").get();
if (!base) throw new Error("no owner ask to clone");
const now = Date.now();
const insert = db.prepare(
  "INSERT INTO decisions (id, state, at_level, asker, origin, project, action, triage_due_at, deferred_until, deferred_manual, json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
);
for (let i = 0; i < Number(n); i++) {
  const id = `d-gate${String(i).padStart(2, "0")}-${now.toString(36)}`;
  const j = JSON.parse(base.json);
  const short = i % 2 === 0;
  // older than anything real: the rail lists oldest first and shows only its first few
  const t = now - 365 * 86_400_000 + i * 60_000;
  const at = new Date(t).toISOString();
  Object.assign(j, { state: "asked", answer: null, relay: null, ack: null, owed_from: null, merged_into: null, merged: [], withdrawn: null, deferred: null, returned: null });
  j.id = id;
  j.request_key = `gate:ask-${i}`;
  j.created_at = j.updated_at = at;
  j.ask = {
    ...j.ask,
    at,
    title: `Gate ask ${i + 1}: ship the ${short ? "quick" : "longer"} fix?`,
    question: `Gate ask ${i + 1}: should the ${short ? "quick" : "longer"} fix go out with this release?`,
    context: "Seeded for the Projects gate.",
    options: (short
      ? [{ id: "1", label: "Yes, ship", recommended: true }, { id: "2", label: "Hold", recommended: false }]
      : [{ id: "1", label: "Ship it with the release tonight", recommended: true }, { id: "2", label: "Hold it for the next release", recommended: false }]
    ).map((o) => ({ ...j.ask.options?.[0], ...o, detail: o.recommended ? "Goes out tonight." : "Waits a release." })),
  };
  j.history = [{ at, rev: 1, event: "add", state: "asked", by: base.asker, note: "gate seed" }];
  j.rev = 1;
  insert.run(id, "asked", "person", base.asker, base.origin, base.project, null, null, null, 0, JSON.stringify(j), t);
}
console.log(`seeded ${n} asks from ${base.id}`);
