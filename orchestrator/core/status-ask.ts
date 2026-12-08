import type { Db } from "./db.ts";
import { waitsOf, type LeadStatus } from "./status.ts";

export function ownerStatusAsk(status: LeadStatus, owner: string): string | null {
  const line = status.update?.needs.trim();
  if (!line) return null;
  const match = /^([^:,]+)[:,]\s*(.+)$/.exec(line);
  const addressed = match && ["you", "owner", "the owner", owner.trim().toLowerCase()].includes(match[1]!.trim().toLowerCase());
  const ask = addressed ? match[2]!.trim() : line;
  if (/^(nothing|none|n\/a|no|until)\b/i.test(ask)) return null;
  const waits = waitsOf(status).filter((w) => w.kind === "owner");
  if (!addressed && !waits.length) return null;
  if (waits.some((w) => /^(?:d|v|oa)-/.test(w.ref ?? ""))) return null;
  if (status.steps.some((step) => step.ownerBlocker && step.blocker === ask)) return null;
  return line;
}

export function statusAskToFile(db: Db, project: string, status: LeadStatus, owner: string): string | null {
  const ask = ownerStatusAsk(status, owner);
  if (ask && status.askCard?.question === ask) return ask;
  if (!ask || status.steps.some((s) => s.ownerBlocker && s.blocker && (s.state === "current" || s.state === "next"))) return null;
  const exists = db
    .prepare(
      `SELECT 1 WHERE
    EXISTS (SELECT 1 FROM decisions WHERE project=? AND id<>? AND state IN ('open','asked') AND at_level='person')
    OR EXISTS (SELECT 1 FROM deliverables WHERE project=? AND state='review')
    OR EXISTS (SELECT 1 FROM owner_actions WHERE project=? AND state IN ('requested','accepted'))`,
    )
    .get(project, status.askCard?.id ?? "", project, project);
  return exists ? null : ask;
}
