// The Projects perf release judgement: the median of at least 5 gate runs per side (projects-gate.mjs --only perf --out
// <dir> writes each run's perf.json), alternating main and the branch on the same database copy and host.
//   node test/e2e/perf-median.mjs --before <main perf.json…> --after <branch perf.json…>
// A run that errored, dropped typed characters or stopped early (its perf.json lists why under failed) is left out of
// the median on either side. Passes when the branch has at least 5 judged runs, their median meets every budget and
// every one of their sends went through. Prints both sides with their load averages; exits 1 otherwise.
import { readFileSync } from "node:fs";
import { BUDGET, median, perfValue as value, runFailures } from "./perf-budget.mjs";

const MIN_RUNS = 5;
const argv = process.argv.slice(2);
const side = (flag) => {
  const i = argv.indexOf(flag);
  if (i < 0) return [];
  const end = argv.findIndex((a, j) => j > i && a.startsWith("--"));
  return argv.slice(i + 1, end < 0 ? undefined : end).map((f) => JSON.parse(readFileSync(f, "utf8")));
};
const judged = (runs, label) =>
  runs.filter((r) => {
    const why = runFailures(r);
    if (why.length) console.log(`left out: ${label} run at ${r.at} (${why.join("; ")})`);
    return !why.length;
  });
const before = judged(side("--before"), "before");
const after = judged(side("--after"), "after");
const ms = (v) => (v === Number.POSITIVE_INFINITY ? "never" : `${v} ms`);
const spread = (runs, get) => {
  const s = runs.map((r) => value(get(r))).sort((a, b) => a - b);
  return s.length ? `${ms(median(s))} (${ms(s[0])}–${ms(s[s.length - 1])})` : "-";
};

const metrics = [];
for (const [path, label] of [["composer", "composer"], ["cmdk", "⌘K"]]) {
  metrics.push({ name: `${label}: key p95`, get: (r) => r[path]?.keyP95Ms, ok: (m) => m < BUDGET.keyP95Ms, budget: `< ${BUDGET.keyP95Ms} ms` });
  metrics.push({ name: `${label}: shown after Send`, get: (r) => r[path]?.shownMs, ok: (m) => m < BUDGET.shownMs, budget: `< ${BUDGET.shownMs} ms` });
  metrics.push({ name: `${label}: longest task around Send`, get: (r) => r[path]?.longestTaskMs, ok: (m) => m <= BUDGET.longTaskMs, budget: `<= ${BUDGET.longTaskMs} ms` });
}

let failed = 0;
const line = (ok, text) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${text}`);
};
const loads = (runs) => runs.map((r) => r.loadBefore?.[0]).filter((x) => x !== undefined);
console.log(`runs: before ${before.length}, after ${after.length}; load before ${loads(before).join(", ") || "-"}; load after ${loads(after).join(", ") || "-"}`);
line(after.length >= MIN_RUNS, `at least ${MIN_RUNS} judged runs of the branch`);
for (const m of metrics) line(m.ok(median(after.map(m.get))), `${m.name} ${m.budget}: before ${spread(before, m.get)}, after ${spread(after, m.get)}`);
for (const path of ["composer", "cmdk"]) line(after.every((r) => r[path]?.sent === true), `${path}: every send went through`);
process.exit(failed ? 1 : 0);
