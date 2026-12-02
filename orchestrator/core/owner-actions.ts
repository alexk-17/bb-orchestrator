import { randomUUID } from "node:crypto";
import { z } from "zod";
import { type Db, tx } from "./db.ts";
import { EngineError, type Agent } from "./model.ts";
import type { OwnerAction } from "../contract.ts";

import { ownerRequestFields } from "./status.ts";

const line = (max: number) => z.string().trim().min(1).max(max);
export const ownerActionParams = z.object({
  op: z.enum(["list", "request", "accept", "take_over", "return", "complete"]),
  project: line(80).optional().describe("Project for a CoS or Steward call; defaults to your own scope"),
  key: ownerRequestFields.key.optional().describe("Stable per-project key for request, e.g. demo-preview-access"),
  title: ownerRequestFields.title.optional(),
  url: ownerRequestFields.url,
  id: line(80).optional(),
  rev: z.number().int().nonnegative().optional(),
  note: line(600).optional().describe("Owner's confirmation, handoff reason, or evidence of completion"),
});

export function ownerActions(db: Db, project?: string) {
  return db.prepare("SELECT * FROM owner_actions " + (project === undefined ? "" : "WHERE project = ? ") + "ORDER BY updated DESC, id").all(...(project === undefined ? [] : [project])) as OwnerAction[];
}

export function changeOwnerAction(db: Db, id: string, rev: number, state: OwnerAction["state"], actor: string, note: string, project?: string) {
  return tx(db, () => {
    const row = db.prepare("SELECT * FROM owner_actions WHERE id = ?").get(id) as OwnerAction | undefined;
    if (!row || (project !== undefined && row.project !== project)) throw new EngineError("not_found", "Action not found in this project");
    if (row.rev !== rev) throw new EngineError("conflict", "This action changed. Read its current state first.");
    if (row.state === "done" && !(actor === "owner" && state === "accepted")) throw new EngineError("bad_state", "The owner can reopen a completed action");
    if (row.state === "agent" && state === "agent" && row.actor !== actor) throw new EngineError("conflict", "Another agent is already working on this");
    const updated = Date.now();
    db.prepare("UPDATE owner_actions SET state=?, actor=?, note=?, updated=?, rev=rev+1 WHERE id=?").run(state, actor, note, updated, id);
    return { ...row, state, actor, note, updated, rev: rev + 1 };
  });
}

export function agentOwnerAction(db: Db, agent: Agent, p: z.infer<typeof ownerActionParams>) {
  const project = p.project ?? agent.project ?? "";
  if (agent.project && project !== agent.project) throw new EngineError("forbidden", "Use your own project");
  if (p.op === "list") return ownerActions(db, project);
  if (p.op === "request") {
    if (!p.key || !p.title) throw new EngineError("invalid", "Provide a stable key and an actionable title");
    return tx(db, () => {
      db.prepare(`INSERT INTO owner_actions (id, project, key, title, url, actor, updated)
        VALUES (?,?,?,?,?,?,?) ON CONFLICT(project,key) DO NOTHING`).run(randomUUID(), project, p.key, p.title, p.url ?? null, agent.address, Date.now());
      const row = db.prepare("SELECT * FROM owner_actions WHERE project=? AND key=?").get(project, p.key) as OwnerAction;
      if (row.title !== p.title || (p.url && row.url !== p.url)) {
        throw new EngineError("conflict", "That key already identifies another request. List existing actions and use a new key for distinct work.");
      }
      return row;
    });
  }
  if (!p.id || p.rev === undefined || !p.note) throw new EngineError("invalid", "Provide the action id, current rev and a note");
  const states = { accept: "accepted", take_over: "agent", return: "requested", complete: "done" } as const;
  return changeOwnerAction(db, p.id, p.rev, states[p.op], agent.address, p.note, project);
}
