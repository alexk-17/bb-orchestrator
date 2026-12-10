import { WRITE_BASE } from "../contract.ts";
import type { Action } from "./action-cache.ts";

type Sample = { kind: Action["kind"]; collapseMs: number | null; writeMs: number };
const batch: Sample[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;

function flush() {
  timer = undefined;
  const samples = batch.splice(0);
  void fetch(WRITE_BASE + "/action-timing", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(samples),
    keepalive: true,
  }).catch(() => {});
}

export function timeAction(kind: Sample["kind"]) {
  const mark = (stage: string, startTime?: number) => {
    const name = "owner-action-" + stage;
    const at = performance.mark(name, { startTime }).startTime;
    performance.clearMarks(name);
    return at;
  };
  const eventAt = typeof window === "undefined" ? undefined : window.event?.timeStamp;
  const start = mark("click", eventAt && eventAt <= performance.now() ? eventAt : undefined);
  const sent = mark("write");
  let collapse: number | null = null;
  let write: number | null = null;
  let logged = false;
  const record = () => {
    if (logged || write === null) return;
    logged = true;
    batch.push({ kind, collapseMs: collapse, writeMs: write });
    if (batch.length >= 32) {
      clearTimeout(timer);
      flush();
    } else timer ??= setTimeout(flush, 1000);
  };
  return {
    collapsed() {
      collapse ??= Math.round(mark("collapse") - start);
      if (write !== null) record();
    },
    finished() {
      write = Math.round(mark("response") - sent);
      if (collapse !== null) record();
      else setTimeout(record, 100);
    },
  };
}
