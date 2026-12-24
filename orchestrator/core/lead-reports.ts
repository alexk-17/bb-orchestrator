import { fresh, measurement, type Report } from "./run-progress.ts";

export type MessageSample = { seq: number; at: number; count: ReturnType<typeof measurement> };

// Consume only the assistant messages BB already delivered to the plugin.
// Never retain the text or infer progress from commands, tool output or owners.
export function observeMessage(seq: number, at: number | null, item: unknown, now: number): MessageSample | null {
  if (at == null || !fresh(at, now) || !item || typeof item !== "object" || !("type" in item) ||
      item.type !== "agentMessage" || !("text" in item) || typeof item.text !== "string") return null;
  return { seq, at, count: measurement(item.text.trim()) };
}

export class ReportCache {
  private readonly rows = new Map<string, MessageSample>();

  accept(thread: string, sample: MessageSample) {
    const prior = this.rows.get(thread);
    if (prior && sample.seq <= prior.seq) return false;
    if (this.rows.size >= 512 && !prior) this.rows.delete(this.rows.keys().next().value!);
    this.rows.set(thread, sample);
    return !!(sample.count || prior?.count);
  }

  read(thread: string, since: number, now: number): Report | undefined {
    const sample = this.rows.get(thread);
    if (!sample?.count || sample.at <= since || !fresh(sample.at, now)) return;
    return { ...sample.count, at: sample.at };
  }
}
