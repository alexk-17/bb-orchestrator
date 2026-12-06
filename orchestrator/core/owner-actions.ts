import { randomUUID } from "node:crypto";
import { z } from "zod";
import { fromPath } from "../app/route.ts";
import { type Db, tx } from "./db.ts";
import { EngineError, type Agent } from "./model.ts";
import { humanOnly, humanOnlyHelp, ownerActionGuidance, ownerActionDetail, ownerRequestFields } from "../owner-action-schema.ts";
import type { OwnerAction } from "../contract.ts";

const line = (max: number) => z.string().trim().min(1).max(max);
export const ownerActionParams = z.object({
  op: z.enum(["list", "request", "accept", "take_over", "return", "complete"]),
  project: line(80).optional().describe("Project for a CoS or Steward call; defaults to your own scope"),
  key: ownerRequestFields.key.optional().describe("Stable per-project key for request, e.g. demo-preview-access"),
  title: ownerRequestFields.title.optional(),
  url: ownerRequestFields.url,
  action: ownerRequestFields.action,
  manual: ownerRequestFields.manual,
  human_only: ownerRequestFields.human_only,
  id: line(80).optional(),
  rev: z.number().int().nonnegative().optional(),
  note: line(600).optional().describe("Owner's confirmation, handoff reason, or evidence of completion"),
});

type OwnerActionRow = Omit<OwnerAction, "action"> & { action: string | null };

function readAction(row: OwnerActionRow): OwnerAction {
  return { ...row, action: row.action ? ownerActionDetail.parse(JSON.parse(row.action)) : row.url ? { kind: "link", url: row.url } : null };
}

export function ownerActions(db: Db, project?: string) {
  const rows = db.prepare("SELECT * FROM owner_actions " + (project === undefined ? "" : "WHERE project = ? ") + "ORDER BY updated DESC, id").all(...(project === undefined ? [] : [project])) as OwnerActionRow[];
  return rows.map(readAction);
}

export function changeOwnerAction(db: Db, id: string, rev: number, state: OwnerAction["state"], actor: string, note: string, project?: string) {
  return tx(db, () => {
    const row = db.prepare("SELECT * FROM owner_actions WHERE id = ?").get(id) as OwnerActionRow | undefined;
    if (!row || (project !== undefined && row.project !== project)) throw new EngineError("not_found", "Action not found in this project");
    if (row.rev !== rev) throw new EngineError("conflict", "This action changed. Try again.");
    if (row.state === "done" && !(actor === "owner" && state === "accepted")) throw new EngineError("bad_state", "The owner can reopen a completed action");
    if (row.state === "agent" && state === "agent" && row.actor !== actor) throw new EngineError("conflict", "Another agent is already working on this");
    const updated = Date.now();
    db.prepare("UPDATE owner_actions SET state=?, actor=?, note=?, updated=?, rev=rev+1 WHERE id=?").run(state, actor, note, updated, id);
    return { ...readAction(row), state, actor, note, updated, rev: rev + 1 };
  });
}

function reviewPanel(subPath: string) {
  const route = fromPath(subPath, []);
  return route.view === "home" && (route.params.filter === "delivered" || !!route.params.item?.startsWith("deliverable:"));
}

function reviewDestination(value: string) {
  const url = new URL(value);
  const path = url.pathname.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  const host = url.hostname.replace(/\.$/, "");
  const github = host === "github.com" || host === "www.github.com";
  const page = github ? path.split("/").slice(3).join("/") : path;
  if (github && /^(?:pull|issues)\/\d+(?:\.(?:diff|patch))?(?:\/|$)/i.test(page)) return true;
  if (host === "api.github.com" && /^\/repos\/[^/]+\/[^/]+\/(?:pulls|issues)\/\d+(?:\/|$)/i.test(path)) return true;
  const panel = url.pathname.match(/\/plugins\/orchestrator\/home\/(.*)$/i);
  if (panel) return reviewPanel(panel[1]!);
  return /\/api\/v1\/plugins\/orchestrator\/http\/proof\/?$/i.test(path)
    || /(?:^|\/)(?:deliverables?|artifacts?)(?:\/|$)/i.test(page)
    || /^#\/?(?:deliverables?|artifacts?)(?:[/?]|$)/i.test(url.hash);
}

export function agentOwnerAction(db: Db, agent: Agent, p: z.infer<typeof ownerActionParams>, defaultHost?: string | null) {
  const project = p.project ?? agent.project ?? "";
  if (agent.project && project !== agent.project) throw new EngineError("forbidden", "Use your own project");
  if (p.op === "list") return ownerActions(db, project);
  if (p.op === "request") {
    if (agent.role === "thread") throw new EngineError("forbidden", "Ask your lead with orch_ask to file the owner action.");
    if (!p.key || !p.title) throw new EngineError("invalid", "Provide a stable key and an actionable title");
    const action = ownerActionDetail.optional().parse(p.action) ?? (p.url ? { kind: "link" as const, url: p.url } : null);
    const manual = ownerRequestFields.manual.parse(p.manual);
    if (action?.kind === "command" || action?.kind === "interactive") {
      action.host ??= defaultHost ?? undefined;
    }
    return tx(db, () => {
      const serialized = action ? JSON.stringify(ownerActionDetail.parse(action)) : null;
      const url = p.url ?? (action?.kind === "link" ? action.url : null);
      const existing = db.prepare("SELECT * FROM owner_actions WHERE project=? AND key=?").get(project, p.key) as OwnerActionRow | undefined;
      if (existing) {
        const row = readAction(existing);
        if ((row.human_only ?? null) !== (p.human_only ?? null) || row.title !== p.title || row.url !== url || (row.action ? JSON.stringify(row.action) : null) !== serialized || (row.manual ?? null) !== (manual ?? null)) {
          throw new EngineError("conflict", `That key already identifies another request ("${p.key}"). List existing actions and use a new key for distinct work.`);
        }
        return row;
      }
      const category = humanOnly.safeParse(p.human_only);
      if (!action && !manual) {
        throw new EngineError("invalid", `Owner action "${p.key}": provide action.command, action.url or url, action.name for a Secrets request, action.target and action.step for work in bb, or manual with a one-line reason. ${ownerActionGuidance}${category.success ? "" : " " + humanOnlyHelp}`);
      }
      if (!category.success) throw new EngineError("invalid", `${ownerActionGuidance} ${humanOnlyHelp}`);
      if ((p.url && reviewDestination(p.url)) || (action?.kind === "link" && reviewDestination(action.url))
        || (action?.kind === "bb" && action.target.kind === "page" && reviewPanel(action.target.subPath ?? ""))) {
        throw new EngineError("invalid", ownerActionGuidance);
      }
      if ((action?.kind === "command" || action?.kind === "interactive") && !action.host) {
        throw new EngineError("invalid", `Owner action "${p.key}": could not find the asker's machine. Provide action.host with a bb host ID. ${ownerActionGuidance}`);
      }
      const now = Date.now();
      const inserted = db.prepare(`INSERT INTO owner_actions (id, project, key, title, url, actor, updated, action, manual, note, requested_at, requester, human_only)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`).get(randomUUID(), project, p.key, p.title, url, agent.address, now, serialized, manual ?? null, p.note ?? "", now, agent.address, category.data);
      return readAction(inserted as OwnerActionRow);
    });
  }
  if (!p.id || p.rev === undefined || !p.note) throw new EngineError("invalid", "Provide the action id, current rev and a note");
  const states = { accept: "accepted", take_over: "agent", return: "requested", complete: "done" } as const;
  return changeOwnerAction(db, p.id, p.rev, states[p.op], agent.address, p.note, project);
}
