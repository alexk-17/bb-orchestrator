export const BUDGET = { keyP95Ms: 50, shownMs: 300, longTaskMs: 200 };

// a message never shown counts as slower than any shown one
export const perfValue = (v) => (v === null || v === undefined ? Number.POSITIVE_INFINITY : v);

/** The true median: the mean of the middle two on an even count, so half the runs over a budget never pass as under it. */
export function median(xs) {
  const s = xs.map(perfValue).sort((a, b) => a - b);
  if (!s.length) return Number.NaN;
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Why a perf run can't be judged (empty when it can): it errored, dropped typed characters or stopped early. */
export function runFailures(run) {
  const why = [];
  if (!run.composer || !run.cmdk) why.push("incomplete");
  if (run.composer && !run.composer.typed) why.push("composer: typed text dropped");
  if (run.cmdk && !run.cmdk.typed) why.push("⌘K: typed text dropped");
  if (run.pageErrors !== 0) why.push(`page errors: ${run.pageErrors ?? "not recorded"}`);
  if (run.consoleErrors !== 0) why.push(`console errors: ${run.consoleErrors ?? "not recorded"}`);
  return why;
}
