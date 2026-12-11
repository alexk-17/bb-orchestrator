// 2026-12-11: made-up cards let the owner try one-ticket flow without answering live asks.
export const FOCUS_TICKETS = [
  { id: "DEMO-21", project: "Made-up Atlas", title: "Restore a demo workspace", priority: 1, database: true, stage: "Scope",
    summary: "Restore the demo workspace using the steps below, then mark done. This is quick, but you must verify access yourself." },
  { id: "DEMO-22", project: "Made-up Atlas", title: "Choose the retry window", priority: 2, database: false, stage: "Build",
    summary: "Choose a retry window for the made-up import. Five minutes is recommended to recover sooner, but adds more background requests." },
  { id: "DEMO-23", project: "Made-up Atlas", title: "Review the import fix", priority: 3, database: false, stage: "Ship",
    summary: "Choose whether to send the fix for review. Review now is recommended to keep it moving, but the larger cleanup will wait." },
  { id: "DEMO-31", project: "Made-up Beacon", title: "Choose the alert threshold", priority: 1, database: false, stage: "Scope",
    summary: "Choose when to raise an alert. Waiting five minutes is recommended to reduce noise, but a short failure may go unreported." },
];
export const DATABASE_STEPS = [
  { label: "Check the workspace and save its current state", code: "SELECT id, enabled FROM made_up_workspaces WHERE id = 'demo';" },
  { label: "Dry run: confirm exactly one row, then roll back", code: "BEGIN; UPDATE made_up_workspaces SET enabled = TRUE WHERE id = 'demo'; ROLLBACK;" },
  { label: "Apply after checking the dry run", code: "BEGIN; UPDATE made_up_workspaces SET enabled = TRUE WHERE id = 'demo'; COMMIT;" },
  { label: "Verify access; undo using the saved value if needed", code: "SELECT enabled FROM made_up_workspaces WHERE id = 'demo';", undo: "UPDATE made_up_workspaces SET enabled = FALSE WHERE id = 'demo'; -- only if the saved value was FALSE" },
];
export function moveTicket(queue: string[], from: string, to: string): string[] {
  if (!queue.includes(from) || !queue.includes(to)) return queue;
  const next = queue.filter(id => id !== from); next.splice(queue.indexOf(to), 0, from); return next;
}

// Only the unfiltered Projects root offers the shortcut; detail and work routes retain their context.
export function isFocusEntryRoute(route: { view: string; path: string[]; params: Record<string, string> }): boolean {
  return route.view === "projects" && route.path.length === 0 && Object.keys(route.params).length === 0;
}
export function canDemoMerge(ticket: { database: boolean; stage: string }, stages: string[]): boolean {
  return !ticket.database && ticket.stage === stages.at(-1);
}
