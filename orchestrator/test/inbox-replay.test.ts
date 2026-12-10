import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { formatBenchmarkReport, replayInbox, runBenchmark, type InboxTrace } from "../core/inbox-replay.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(HERE, "fixtures", "inbox-trace.json"), "utf8")) as InboxTrace;

test("synthetic trace replays deterministically in legacy mode with zero recorded wake mismatches", async () => {
  const report = await runBenchmark(FIXTURE, { policy: "legacy" }, 5);
  assert.equal(report.deterministic, true);
  assert.equal(report.runs, 5);
  assert.equal(report.baseline.errors, 0);
  assert.equal(report.baseline.unreadActionableRemaining, 0);
  assert.equal(report.baseline.mailIngested, FIXTURE.mail.length);
  assert.equal(report.baseline.wakes, 17);
  assert.equal(report.baseline.digests, report.baseline.wakes, "digests count delivered wakes only, not agent-fetched pages");
  assert.ok(report.baseline.digestBytes > 0);
  assert.equal(report.baseline.byRole.lead.digests, report.baseline.byRole.lead.wakes);
  assert.equal(report.baseline.noActionWakes, 6);
  assert.ok(report.baseline.estimatedTokens > 0);
  assert.ok(report.wallMs.min <= report.wallMs.median && report.wallMs.median <= report.wallMs.max);
  assert.match(report.limiter.summary, /bound by /);

  assert.ok(report.baseline.recordedComparison);
  assert.equal(report.baseline.recordedComparison.recordedWakes, 17);
  assert.equal(report.baseline.recordedComparison.wakeMismatches, 0);
  assert.equal(report.baseline.recordedComparison.noActionMismatches, 0);
  assert.equal(report.baseline.recordedComparison.mismatchedRecipients, 0);

  const text = formatBenchmarkReport(report);
  assert.match(text, /Inbox Replay Baseline \(synthetic-6h-trace\)/);
  assert.match(text, /deterministic=true/);
  assert.match(text, /errors=0/);
  assert.match(text, /CoS copies:/);
  assert.match(text, /High-item latency/);
  assert.match(text, /CoS decision\.new \(1\): p50=0ms p95=0ms max=0ms \| timeout_before_delivery=0/);
  assert.match(text, /Recorded vs replay:.*wake_mismatches=0 no_action_mismatches=0/);
});

test("urgency mode reduces wakes, shrinks digests and CoS copies, bounds low wait, and never raises high-item latency", async () => {
  const legacyLat = new Map<string, number>();
  const urgencyLat = new Map<string, number>();
  const before = await replayInbox(FIXTURE, { policy: "legacy", perHighItemLatency: legacyLat });
  const after = await replayInbox(FIXTURE, { policy: "urgency", perHighItemLatency: urgencyLat });

  assert.equal(after.errors, 0);
  assert.equal(after.unreadActionableRemaining, 0);
  assert.ok(after.wakes < before.wakes, `expected fewer wakes: ${after.wakes} vs ${before.wakes}`);
  assert.ok(after.digestBytes < before.digestBytes, `expected smaller digests: ${after.digestBytes} vs ${before.digestBytes}`);
  assert.ok(after.lowItemWait.maxMs <= after.options.lowWindowMs, `low wait ${after.lowItemWait.maxMs} exceeded window ${after.options.lowWindowMs}`);
  for (const [id, lat] of urgencyLat) {
    const prev = legacyLat.get(id);
    if (prev !== undefined) {
      assert.ok(lat <= prev, `high item ${id} latency rose: ${lat}ms > ${prev}ms`);
    }
  }
});

test("wider lead wake gap coalesces bursts and reduces wakes and estimated tokens", async () => {
  const noGap = await replayInbox(FIXTURE, { gapMs: 0, policy: "legacy" });
  const withGap = await replayInbox(FIXTURE, { gapMs: 120_000, policy: "legacy" });
  assert.equal(noGap.errors, 0);
  assert.equal(withGap.errors, 0);
  assert.ok(withGap.byRole.lead.wakes < noGap.byRole.lead.wakes);
  assert.ok(withGap.estimatedTokens < noGap.estimatedTokens);
});

test("future or omitted dueAt on unread INFO does not turn an unrelated no-action wake into action", async () => {
  const t0 = 1_764_691_200_000;
  const trace: InboxTrace = {
    version: 1,
    name: "future-deadline-no-action",
    window: { from: t0, to: t0 + 3_600_000, hours: 1 },
    agents: [{ address: "lead:kite", role: "lead", project: "kite" }],
    costModel: FIXTURE.costModel,
    mail: [
      { id: "f-1", sender: "cos", recipient: "lead:kite", kind: "notice", severity: "INFO", needsReply: false, dueAt: t0 + 6 * 3_600_000, at: t0 + 1000, bytes: 200, triggeredAction: true },
      { id: "f-2", sender: "cos", recipient: "lead:kite", kind: "notice", severity: "INFO", needsReply: false, at: t0 + 1500, bytes: 200, triggeredAction: true },
      { id: "f-3", sender: "thread:kite:1", recipient: "lead:kite", kind: "message", severity: "ACTION", needsReply: false, dueAt: null, at: t0 + 2000, bytes: 300, triggeredAction: false },
    ],
  };
  const r = await replayInbox(trace, { debounceMs: 2000, gapMs: 120_000, policy: "legacy" });
  assert.equal(r.errors, 0);
  assert.equal(r.wakes, 1);
  assert.equal(r.noActionWakes, 1, "only due_at <= now counts as actionable; future and omitted dueAt stay INFO");
});

test("recordedWakes mismatches are reported per recipient and kept separate from errors", async () => {
  const perturbed: InboxTrace = {
    ...FIXTURE,
    recordedWakes: [
      ...(FIXTURE.recordedWakes ?? []).slice(0, -1),
      { recipient: "cos", at: 1764710002000, delivery: "sent", items: 1, actionable: 1, noAction: true },
      { recipient: "lead:wren", at: 1764711000000, delivery: "sent", items: 1, actionable: 1, noAction: false },
    ],
  };
  const r = await replayInbox(perturbed, { policy: "legacy" });
  assert.equal(r.errors, 0, "recorded vs replay drift must not inflate errors");
  assert.ok(r.recordedComparison);
  assert.equal(r.recordedComparison.wakeMismatches, 1);
  assert.equal(r.recordedComparison.noActionMismatches, 1);
  assert.equal(r.recordedComparison.mismatchedRecipients, 2);
});

test("lead-to-lead CoS copies stay quiet while due INFO wakes at its deadline", async () => {
  const t0 = 1_764_691_200_000;
  const trace: InboxTrace = {
    version: 1,
    name: "info-deadline-check",
    window: { from: t0, to: t0 + 3_600_000, hours: 1 },
    agents: [
      { address: "cos", role: "cos", project: null },
      { address: "lead:kite", role: "lead", project: "kite" },
    ],
    costModel: FIXTURE.costModel,
    mail: [
      { id: "q-1", sender: "lead:kite", recipient: "cos", kind: "copy", severity: "INFO", needsReply: false, dueAt: null, at: t0 + 1000, bytes: 300, triggeredAction: false },
      { id: "q-2", sender: "cos", recipient: "lead:kite", kind: "message", severity: "INFO", needsReply: false, dueAt: t0 + 30_000, at: t0 + 2000, bytes: 300, triggeredAction: true },
    ],
  };
  const r = await replayInbox(trace, { debounceMs: 2000, gapMs: 120_000 });
  assert.equal(r.errors, 0);
  assert.equal(r.byRole.cos.wakes, 0);
  assert.equal(r.byRole.lead.wakes, 1);
  assert.equal(r.noActionWakes, 0);
});
