import { z } from "zod";

const units = ["cases", "calls", "jobs", "batches", "units", "items", "samples", "requests", "prompts", "examples", "files", "rows", "tasks"] as const;
export const measureSchema = z.object({
  done: z.number().int().min(0).max(9_999_999_999),
  total: z.number().int().positive().max(9_999_999_999),
  unit: z.enum(units),
});
export type Measure = z.infer<typeof measureSchema>;
export const reportSchema = measureSchema.extend({ at: z.number().finite(), minimum: z.boolean().optional() });
export type Report = z.infer<typeof reportSchema>;
export const freshFor = 2 * 60 * 60 * 1000;
export const fresh = (at: number, now: number) => Number.isFinite(at) && at <= now + 60_000 && now - at < freshFor;

const fraction = /(\d[\d,]*)\s*(?:\/|\bof\b|\bout of\b|\bsu\b)\s*(\d[\d,]*)/gi;
const number = /^(?:\d{1,10}|\d{1,3}(?:,\d{3}){1,3})$/;
const stop = /\b(?:cancelled|canceled|stopped|aborted|failed|paused|parked|restarted|reset|discarded|halted|interrotto|annullato|fermo)\b/i;
const subject = /^(?:the )?(?:(?:paid |grader |model )?(?:run|benchmark|batch|calibration|evaluation|processing|progress|elaborazione|valutazione))\s*[:·-]?\s*(?:is |has )?(processed|completed|finished|reached|at|past|completati|elaborati)?$/i;

// A standalone statement only. Ignore scores, dates, budgets, ranges, code,
// test pass rates, quoted examples and comparisons across multiple runs.
export function measurement(text: string): (Measure & { minimum?: true }) | null {
  if (typeof text !== "string" || text.length > 512 || /[\r\n`<>]/.test(text) || stop.test(text)) return null;
  const matches = Array.from(text.matchAll(fraction));
  if (matches.length !== 1) return null;
  const m = matches[0]!;
  const prefix = text.slice(0, m.index).trim().replace(/\*\*/g, "");
  const signal = subject.exec(prefix);
  if (!signal || !number.test(m[1]!) || !number.test(m[2]!)) return null;
  const rest = text.slice(m.index! + m[0].length);
  const suffix = /^\s+([a-z]+)(?:[.!]?|[;,]\s*(?:results? (?:delivered|ready|sent)(?: for review)?|with no stop|still running|in progress|scoring next)[.!]?)$/i.exec(rest.trimEnd());
  if (!suffix) return null;
  const done = Number(m[1]!.replaceAll(",", ""));
  const total = Number(m[2]!.replaceAll(",", ""));
  const parsed = measureSchema.safeParse({ done, total, unit: suffix[1]!.toLowerCase() });
  if (!parsed.success || done > total) return null;
  const minimum = signal[1]?.toLowerCase() === "past";
  if (minimum && done === total) return null;
  return minimum ? { ...parsed.data, minimum: true } : parsed.data;
}

export const runId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,47}$/);
export const runnerSchema = measureSchema.extend({
  id: runId,
  phase: z.enum(["running", "finished", "failed", "cancelled"]),
  at: z.number().finite(),
});
export type Runner = z.infer<typeof runnerSchema>;
