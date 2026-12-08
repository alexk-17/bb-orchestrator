import type { Db } from "./db.ts";
import { decodeStatus } from "./status.ts";
import type { Projects } from "../contract.ts";

type Trail = NonNullable<Projects[number]["trail"]>;
export function projectTrails(db: Db, projects: string[]): Map<string, Trail> {
  const messages =
    db.prepare(`SELECT i.id, i.state delivery, (i.about IS NULL OR i.about NOT LIKE 'decision:%') steer, i.body text, i.created_at at, a.at ackAt, i.note,
    EXISTS (SELECT 1 FROM items WHERE sender='person' AND send_key='copy:cos:'||i.id) copied
    FROM items i LEFT JOIN events a ON a.seq=(SELECT seq FROM events WHERE project=? AND at >= i.closed_at
      AND ref=i.id AND kind='direct-answer' ORDER BY at LIMIT 1)
    WHERE i.recipient=? AND i.kind='owner.message' ORDER BY i.created_at DESC LIMIT 3`);
  const cards = db.prepare(`SELECT id, NULL delivery, 0 steer, trim(coalesce(json_extract(json,'$.answer.label'),'') || ' ' ||
    coalesce(json_extract(json,'$.answer.text'),'')) text, json_extract(json,'$.answer.at') at,
    json_extract(json,'$.ack.at') ackAt, json_extract(json,'$.ack.note') note,
    EXISTS (SELECT 1 FROM items WHERE sender='person' AND send_key='cos-copy:'||decisions.id) copied
    FROM decisions WHERE project=? AND json_extract(json,'$.answer.at') IS NOT NULL
    AND json_extract(json,'$.orchestrator.status_ask') IS NULL AND asker=? AND json_extract(json,'$.answer.by')='person' ORDER BY json_extract(json,'$.answer.at') DESC LIMIT 3`);
  const nextStatus = db.prepare("SELECT at, value FROM events WHERE project=? AND kind='lead-status' AND at>? ORDER BY at,seq LIMIT 1");
  const nextReport = db.prepare("SELECT at, title FROM board WHERE from_address=? AND kind IN ('report','pr') AND at>? ORDER BY at LIMIT 1");
  const result = new Map<string, Trail>();
  for (const project of projects) {
    const address = `lead:${project}`;
    const rows = [...messages.all(project, address), ...cards.all(project, address)] as {
      id: string;
      delivery: string | null;
      steer: number;
      text: string;
      at: string | number;
      ackAt: string | number | null;
      note: string | null;
      copied: number;
    }[];
    const recent = rows
      .map((row) => ({
        id: row.id,
        delivery: row.delivery,
        steer: !!row.steer,
        text: row.text,
        at: new Date(row.at).getTime(),
        copied: !!row.copied,
        ackAt: row.ackAt == null ? null : new Date(row.ackAt).getTime(),
        note: row.note,
      }))
      .sort((a, b) => b.at - a.at)
      .slice(0, 3);
    result.set(
      project,
      recent.map((row) => {
        if (row.ackAt === null) return { ...row, next: null };
        const status = nextStatus.get(project, row.ackAt) as { at: number; value: string } | undefined;
        const report = nextReport.get(address, row.ackAt) as { at: number; title: string } | undefined;
        if (report && (!status || report.at < status.at)) return { ...row, next: { kind: "report", at: report.at, text: report.title } };
        const s = status && decodeStatus(status.value);
        return { ...row, next: status && s ? { kind: "status", at: status.at, text: s.update?.at || s.goal } : null };
      }),
    );
  }
  return result;
}
