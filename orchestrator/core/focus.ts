// 2026-12-11: cap configured pipeline labels on the server before they reach a narrow Focus pane.
export function focusStages(raw: unknown): string[] {
  const stages = typeof raw === "string" ? raw.slice(0, 4096).split(",").map(s => s.trim().slice(0, 40)).filter(Boolean).slice(0, 12) : [];
  return stages.length ? stages : ["Scope", "Build", "Review", "Ship"];
}
