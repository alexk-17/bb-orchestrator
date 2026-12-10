import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { fromJson } from "../blocks.ts";
import { fromPath } from "../app/route.ts";
import { DROPPED } from "./batch-inbox.ts";
import { type Db, tx } from "./db.ts";
import { EngineError, type Agent } from "./model.ts";
import { humanOnly, humanOnlyHelp, ownerActionGuidance, ownerActionDetail, ownerRequestFields } from "../owner-action-schema.ts";
import type { OwnerAction } from "../contract.ts";

const line = (max: number) => z.string().trim().min(1).max(max);
export const ownerActionParams = z.object({
  op: z.enum(["list", "request", "accept", "take_over", "return", "complete", "confirm", "withdraw"]),
  project: line(80).optional().describe("Project for a CoS or Steward call; defaults to your own scope"),
  key: ownerRequestFields.key.optional().describe("Stable per-project key for request, e.g. demo-preview-access"),
  due_at: ownerRequestFields.due_at,
  reason: line(600).optional().describe("Reason for withdrawing the request"),
  title: ownerRequestFields.title.optional(),
  url: ownerRequestFields.url,
  action: ownerRequestFields.action,
  manual: ownerRequestFields.manual,
  human_only: ownerRequestFields.human_only,
  id: line(80).optional(),
  rev: ownerRequestFields.rev,
  note: line(600).optional().describe("Owner's confirmation, handoff reason, or evidence of completion"),
});

type OwnerActionRow = Omit<OwnerAction, "action" | "stale"> & { action: string | null; stale: number; recheck_item: string | null };

const timestampColumns = ["updated", "requested_at", "due_at", "confirmed_at"]
  .map(name => `CASE WHEN typeof(${name}) IN ('integer','real') THEN CAST(${name} AS REAL) END AS ${name}`).join(", ");
const actionColumns = `id,project,key,title,url,state,actor,note,rev,action,manual,requester,human_only,
  ${timestampColumns},recheck_item,stale`;

function readAction({ recheck_item, ...row }: OwnerActionRow): OwnerAction {
  const url = ownerRequestFields.url.safeParse(row.url);
  const detail = row.action != null ? fromJson(row.action) : row.url != null ? { kind: "link", url: row.url } : null;
  const action = ownerActionDetail.nullable().safeParse(detail);
  return { ...row, stale: !!row.stale,
    human_only: humanOnly.safeParse(row.human_only).data ?? null,
    manual: ownerRequestFields.manual.safeParse(row.manual).data ?? null,
    action: action.data ?? null, url: action.success ? url.data ?? null : null,
    action_unavailable: !action.success, updated: Number.isFinite(row.updated) ? row.updated : 0,
    requested_at: Number.isFinite(row.requested_at) ? row.requested_at : undefined,
    confirmed_at: Number.isFinite(row.confirmed_at) ? row.confirmed_at : null,
    due_at: Number.isFinite(row.due_at) ? row.due_at : null };
}

function requireRequester(db: Db, row: OwnerActionRow, actor: string) {
  if (actor === row.requester) return;
  if (actor === "cos" && row.recheck_item && db.prepare("SELECT 1 FROM items WHERE id=? AND recipient='cos'").get(row.recheck_item)) return;
  throw new EngineError("forbidden", "Only the requester or the CoS handling its routed recheck can change this request.");
}

export function ownerActionRow(db: Db, id: string) {
  const row = db.prepare(`SELECT ${actionColumns} FROM owner_actions WHERE id = ?`).get(id) as OwnerActionRow | undefined;
  return row && readAction(row);
}

export function ownerActions(db: Db, project?: string) {
  const rows = db.prepare(`SELECT ${actionColumns} FROM owner_actions ` + (project === undefined ? "" : "WHERE project = ? ") + "ORDER BY updated DESC, id").all(...(project === undefined ? [] : [project])) as OwnerActionRow[];
  return rows.map(readAction);
}

export function changeOwnerAction(db: Db, id: string, rev: number, state: OwnerAction["state"] | "confirm" | "reply", actor: string, note: string, project?: string, now = Date.now()) {
  return tx(db, () => {
    const row = db.prepare(`SELECT ${actionColumns} FROM owner_actions WHERE id = ?`).get(id) as OwnerActionRow | undefined;
    if (!row || (project !== undefined && row.project !== project)) throw new EngineError("not_found", "Action not found in this project");
    if (state === "confirm" || (state === "withdrawn" && actor !== "owner")) requireRequester(db, row, actor);
    if (row.rev !== rev) throw new EngineError("conflict", "This action changed. Try again.");
    if (row.state === "done" && !(actor === "owner" && state === "accepted")) throw new EngineError("bad_state", "The owner can reopen a completed action");
    if (row.state === "agent" && state === "agent" && row.actor !== actor) throw new EngineError("conflict", "Another agent is already working on this");
    if (row.state === "withdrawn") throw new EngineError("bad_state", "This action was withdrawn");
    if (actor === "owner" && note && (state === "reply" || state === "done")) {
      const action = readAction(row);
      if (action.action?.kind === "paste" || action.human_only === "secrets_paste" || action.action_unavailable) {
        throw new EngineError("invalid", "Use the Secrets form for this action.");
      }
    }
    if (state === "withdrawn" && (!note.trim() || (actor === "owner" && !row.stale))) throw new EngineError("bad_state", "Withdrawal needs a reason and owner dismissal requires a stale action");
    if (state === "confirm" || state === "withdrawn" || state === "done" || row.state === "done") {
      resetRecheck(db, row, actor, now, state === "confirm");
    }
    const result = state === "confirm"
      ? db.prepare(`UPDATE owner_actions SET confirmed_at=?, updated=?, rev=rev+1 WHERE id=? RETURNING ${actionColumns}`).get(now, now, id)
      : db.prepare(`UPDATE owner_actions SET state=?, actor=?, note=?, updated=?, rev=rev+1 WHERE id=? RETURNING ${actionColumns}`)
        .get(state === "reply" ? row.state : state, state === "reply" ? row.actor : actor, note || row.note, now, id);
    return readAction(result as OwnerActionRow);
  });
}

function resetRecheck(db: Db, row: OwnerActionRow, actor: string, now: number, keepIssued = false) {
  if (row.recheck_item) {
    db.prepare("UPDATE items SET state='closed', outcome='superseded', closed_at=? WHERE id=? AND state!='closed'").run(now, row.recheck_item);
    db.prepare(`UPDATE inbox_entries SET acked_at=CASE WHEN recipient=? THEN ? ELSE ? END
      WHERE item_id=? AND (acked_at IS NULL OR acked_at=?)`).run(actor, now, DROPPED, row.recheck_item, DROPPED);
  }
  db.prepare("UPDATE owner_actions SET recheck_item=NULL, recheck_at=CASE WHEN ? THEN recheck_at END, upgrade_recheck=0, stale=0 WHERE id=?").run(Number(keepIssued), row.id);
}

export function answerOwnerRecheck(db: Db, item: string, actor: string, outcome: string, note: string | null, now: number) {
  const row = db.prepare("SELECT id,rev FROM owner_actions WHERE recheck_item=?").get(item) as OwnerActionRow | undefined;
  if (!row) return;
  if (outcome === "done") changeOwnerAction(db, row.id, row.rev, "confirm", actor, "", undefined, now);
  else if (["superseded", "refused"].includes(outcome) && note?.trim()) changeOwnerAction(db, row.id, row.rev, "withdrawn", actor, note.trim(), undefined, now);
  else throw new EngineError("invalid", "Confirm with done, or withdraw with superseded or refused and a reason in note");
}

type Recheck = Pick<OwnerAction, "id" | "title" | "key" | "project"> & { recipient: string };

export function sweepOwnerActions(db: Db, now: number, interval: number, wait: number, send: (row: Recheck) => string) {
  return tx(db, () => {
    const due = db.prepare(`WITH eligible AS (
        SELECT o.id, o.title, o.key, o.project, COALESCE(a.address,'cos') AS recipient,
          COALESCE(o.confirmed_at,o.requested_at) AS since
        FROM owner_actions o LEFT JOIN agents a ON a.address=o.requester AND a.retired_at IS NULL AND a.status!='archived'
        WHERE o.state IN ('requested','accepted','agent') AND o.recheck_item IS NULL
          AND (o.recheck_at IS NULL OR MAX(o.recheck_at,COALESCE(o.confirmed_at,o.recheck_at))<=?)
          AND (o.upgrade_recheck=1 OR COALESCE(o.confirmed_at,o.requested_at)<=?
            OR (o.due_at<=? AND (o.confirmed_at IS NULL OR o.due_at>o.confirmed_at)))
      ), ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY recipient ORDER BY since,id) AS rank FROM eligible
      )
      SELECT id,title,key,project,recipient FROM ranked WHERE rank<=2 ORDER BY rank,since,id LIMIT 20`).all(now - interval, now - interval, now) as Recheck[];
    for (const row of due) {
      const item = send(row);
      db.prepare("UPDATE owner_actions SET recheck_item=?, recheck_at=?, upgrade_recheck=0 WHERE id=?").run(item, now, row.id);
    }
    const stale = db.prepare(`UPDATE owner_actions SET stale=1, rev=rev+1 WHERE id IN (
      SELECT id FROM owner_actions WHERE state IN ('requested','accepted','agent') AND stale=0 AND recheck_at<=?
        AND (recheck_item IS NOT NULL OR confirmed_at IS NULL OR confirmed_at<recheck_at)
      ORDER BY recheck_at,id LIMIT 20
    ) RETURNING id`).all(now - wait);
    return due.length > 0 || stale.length > 0;
  });
}

function reviewPanel(subPath: string) {
  const route = fromPath(subPath, []);
  return route.view === "deliverables";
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
    const terminal = action?.kind === "command" || action?.kind === "interactive" ? action : null;
    const manual = ownerRequestFields.manual.parse(p.manual);
    return tx(db, () => {
      const url = p.url ?? (action?.kind === "link" ? action.url : null);
      const existing = db.prepare(`SELECT ${actionColumns} FROM owner_actions WHERE project=? AND key=? ORDER BY rev DESC LIMIT 1`).get(project, p.key) as OwnerActionRow | undefined;
      if (!existing && p.rev !== undefined) throw new EngineError("conflict", "The request is no longer open. List actions before requesting it again.");
      const deadline = p.due_at === undefined ? existing?.due_at ?? null : p.due_at;
      if (existing) {
        const row = readAction(existing);
        const storedHost = row.action?.kind === "command" || row.action?.kind === "interactive" ? row.action.host : undefined;
        const comparable = terminal && !terminal.host && storedHost ? { ...terminal, host: storedHost } : action;
        if (!row.action_unavailable && (row.due_at ?? null) === deadline && (row.human_only ?? null) === (p.human_only ?? null)
          && row.title === p.title && row.url === url && isDeepStrictEqual(row.action, comparable)
          && (row.manual ?? null) === (manual ?? null)) return row;
        if (row.state === "withdrawn" && p.rev !== undefined) throw new EngineError("conflict", "The request is no longer open. List actions before requesting it again.");
        requireRequester(db, existing, agent.address);
        if (p.rev !== undefined && p.rev !== row.rev) throw new EngineError("conflict", "This action changed. List it before updating.");
        if (row.state === "done") throw new EngineError("conflict", "This key belongs to a completed request");
        if (row.state !== "withdrawn" && terminal && storedHost) terminal.host ??= storedHost;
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
      if (terminal) terminal.host ??= defaultHost ?? undefined;
      if (terminal && !terminal.host) {
        throw new EngineError("invalid", `Owner action "${p.key}": could not find the asker's machine. Provide action.host with a bb host ID. ${ownerActionGuidance}`);
      }
      const serialized = action ? JSON.stringify(ownerActionDetail.parse(action)) : null;
      const now = Date.now();
      if (existing && existing.state !== "withdrawn") {
        resetRecheck(db, existing, agent.address, now, existing.due_at === deadline);
        const updated = db.prepare(`UPDATE owner_actions SET title=?,url=?,action=?,manual=?,human_only=?,due_at=?,confirmed_at=?,
          upgrade_recheck=?,updated=?,state='requested',actor=?,note=?,rev=rev+1 WHERE id=? RETURNING ${actionColumns}`)
          .get(p.title, url, serialized, manual ?? null, category.data, deadline, now, Number(deadline !== null && deadline <= now && existing.due_at !== deadline), now, agent.address, p.note ?? "", existing.id);
        return readAction(updated as OwnerActionRow);
      }
      const inserted = db.prepare(`INSERT INTO owner_actions (id, project, key, title, url, actor, updated, action, manual, note, requested_at, requester, human_only, due_at, rev)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(rev)+1,0) FROM owner_actions WHERE project=? AND key=?)) RETURNING ${actionColumns}`).get(randomUUID(), project, p.key, p.title, url, agent.address, now, serialized, manual ?? null, p.note ?? "", now, agent.address, category.data, p.due_at ?? null, project, p.key);
      return readAction(inserted as OwnerActionRow);
    });
  }
  const note = p.op === "withdraw" ? p.reason ?? p.note : p.note;
  if (p.op === "withdraw" && !note?.trim()) throw new EngineError("invalid", "Provide the withdrawal reason");
  if (!p.id || p.rev === undefined || (!note && p.op !== "confirm")) throw new EngineError("invalid", "Provide the action id, current rev and a note");
  const states = { confirm: "confirm", withdraw: "withdrawn", accept: "accepted", take_over: "agent", return: "requested", complete: "done" } as const;
  return changeOwnerAction(db, p.id, p.rev, states[p.op], agent.address, note ?? "", project);
}
