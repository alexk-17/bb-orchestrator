import type { WhatsLeftWait } from "../contract.ts";


export function waitWords(w: WhatsLeftWait): string {
  const who = w.who.join(", ");
  return [who, w.detail].filter(Boolean).join(" · ") || (w.kind === "unknown" ? "no wait read" : "");
}
