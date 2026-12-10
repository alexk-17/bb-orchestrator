// A merge card's PR size comes from GitHub, never from the lead's words. On 2026-12-09 a card said "3 commits" for a PR
// of 24 commits and 29 files (its thread had branched from a local main with unpushed commits), and the owner approved
// on the card's word. The engine reads the PR when the card is filed or revised, keeps reading it while the card is
// open, and tells the lead whether the head it merges is the head the owner approved. Everything here is made up.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine, type DeliverResult, type PrResult } from "../core/engine.ts";
import { cardSize } from "../core/merge-size.ts";
import { ghArgs, parseWaitReading } from "../core/open-prs.ts";
import { prHostDefs } from "../open-prs/host-contract.ts";
import type { Item } from "../core/model.ts";

const BIG = "https://github.com/acme-co/widgets/pull/167";
const OTHER = "https://github.com/acme-co/widgets/pull/168";
const HEAD = "3da350b416cb879e68efcd8a6116c9118c4adb81";
const MOVED = "9f00d1e000000000000000000000000000000001";

const gh = (url: string, p: { commits: number; files: number; add?: number; del?: number; head: string; base?: string; state?: string }) => ({
  url,
  number: Number(url.split("/").pop()),
  state: p.state ?? "OPEN",
  isDraft: false,
  reviewDecision: "REVIEW_REQUIRED",
  statusCheckRollup: [],
  mergeable: "MERGEABLE",
  mergeStateStatus: "BLOCKED",
  headRefOid: p.head,
  commits: Array.from({ length: p.commits }, (_, i) => ({ oid: i === p.commits - 1 ? p.head : `c${i}`, committedDate: "2026-12-09T01:00:00Z" })),
  changedFiles: p.files,
  additions: p.add ?? 5302,
  deletions: p.del ?? 182,
  baseRefName: p.base ?? "main",
});

function setup(read: (url: string) => Promise<PrResult>) {
  let clock = Date.parse("2026-12-09T02:00:00Z");
  const reads: string[] = [];
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, {
    now: () => clock,
    deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }),
    mirror: () => {},
    changed: () => {},
    log: () => {},
    readPr: (url) => {
      reads.push(url);
      return read(url);
    },
  });
  const cos = e.register("T-cos", "cos", null);
  const lead = e.register("T-lead", "lead", "cd");
  const merge = (url = BIG, context = "3 commits, 4 files: small fix") =>
    e.ask(lead, { title: "Merge 167?", question: "Merge it?", context, options: [{ label: "Merge" }, { label: "Hold" }], action: "merge", blocks: [{ kind: "pr", url, note: "green, reviewed" }] });
  const answers = (): Item[] => e.items(500).filter((i) => i.recipient === lead.address && i.kind === "decision.answer");
  return { e, db, cos, lead, merge, answers, reads, advance: (ms: number) => (clock += ms) };
}

test("the 12-09 card: a lead's '3 commits' for a 24-commit, 29-file PR shows GitHub's 24 commits and 29 files", async () => {
  const s = setup(async (url) => parseWaitReading(gh(url, { commits: 24, files: 29, head: HEAD })));
  const d = s.merge();
  await s.e.prSizeReads();
  assert.deepEqual(s.reads, [BIG], "read once, at filing, by its pr block's URL");
  const size = cardSize(s.e.decision(d.id)!);
  assert.equal(size?.line, "24 commits · 29 files · +5302 −182 into main");
  assert.equal(size?.changed, null);
  assert.equal(size?.url, BIG);
});

test("a head that moves after filing shows 'Changed since filed', the answer still lands, and the lead hears the heads differ", async () => {
  const s = setup(async (url) => parseWaitReading(gh(url, { commits: 24, files: 29, head: HEAD })));
  const d = s.merge();
  await s.e.prSizeReads();
  s.e.triageAskPerson(s.cos, d.id, { question: "Merge it?", options: [{ label: "Merge" }, { label: "Hold" }], allowText: true });
  const seenRev = s.e.decision(d.id)!.rev;
  s.advance(60_000);
  s.e.waitPrSeen(parseWaitReading(gh(BIG, { commits: 25, files: 30, add: 5310, head: MOVED })));
  const size = cardSize(s.e.decision(d.id)!);
  assert.equal(size?.line, "24 commits · 29 files · +5302 −182 into main", "the line keeps what was filed");
  assert.equal(size?.changed, "Changed since filed: was 24 commits · 29 files, now 25 commits · 30 files · +5310 −182 into main");
  assert.equal(s.e.decision(d.id)!.rev, seenRev, "a reading never bumps the card's revision: the owner's answer to what they saw isn't refused");
  s.e.personAnswer(d.id, seenRev, "1", null, "phone");
  const [ans] = s.answers();
  assert.ok(ans, "the answer reaches the lead");
  assert.match(ans.body, new RegExp(`approved head ${HEAD}`));
  assert.match(ans.body, new RegExp(`head now ${MOVED}`));
  assert.match(ans.body, /they differ/);
  assert.match(ans.body, /The PR changed after the owner approved; ask again before merging\./);
});

test("an unchanged head: the answer says the heads match, so the lead merges with that head pinned", async () => {
  const s = setup(async (url) => parseWaitReading(gh(url, { commits: 24, files: 29, head: HEAD })));
  const d = s.merge();
  await s.e.prSizeReads();
  s.e.triageAskPerson(s.cos, d.id, { question: "Merge it?", options: [{ label: "Merge" }, { label: "Hold" }], allowText: true });
  s.e.waitPrSeen(parseWaitReading(gh(BIG, { commits: 24, files: 29, head: HEAD })));
  assert.equal(cardSize(s.e.decision(d.id)!)?.changed, null);
  s.e.personAnswer(d.id, s.e.decision(d.id)!.rev, "1", null, "desktop");
  const body = s.answers()[0]!.body;
  assert.match(body, new RegExp(`approved head ${HEAD}`));
  assert.match(body, /they match/);
  assert.doesNotMatch(body, /ask again/);
});

test("an unreadable PR files the card anyway with 'size unread', and nothing throws", async () => {
  for (const read of [
    async (): Promise<PrResult> => {
      throw new Error("no machine answers");
    },
    async (): Promise<PrResult> => ({ outcome: "unavailable", message: "gh: HTTP 502" }),
    // an older host whose reading carries no size
    async (url: string): Promise<PrResult> => ({ outcome: "available", pullRequest: { url, state: "open", headRefOid: HEAD } }),
  ]) {
    const s = setup(read);
    const d = s.merge();
    assert.equal(s.e.decision(d.id)!.state === "open" || s.e.decision(d.id)!.state === "asked", true, "filed before GitHub answers");
    await s.e.prSizeReads();
    assert.equal(cardSize(s.e.decision(d.id)!)?.line, "size unread");
    s.e.triageAskPerson(s.cos, d.id, { question: "Merge it?", options: [{ label: "Merge" }, { label: "Hold" }], allowText: true });
    s.e.personAnswer(d.id, s.e.decision(d.id)!.rev, "1", null, "desktop");
    assert.match(s.answers()[0]!.body, /never read/);
  }
});

test("a revision re-reads and re-stamps, also one without merge that swaps the pr block for another PR", async () => {
  const sizes: Record<string, { commits: number; files: number; head: string }> = { [BIG]: { commits: 24, files: 29, head: HEAD }, [OTHER]: { commits: 2, files: 3, head: MOVED } };
  const s = setup(async (url) => parseWaitReading(gh(url, { ...sizes[url]!, add: 40, del: 1 })));
  const d = s.merge();
  await s.e.prSizeReads();
  sizes[BIG] = { commits: 26, files: 31, head: MOVED };
  s.e.ask(s.lead, { title: "Merge 167?", question: "Merge it now?", options: [{ label: "Merge" }, { label: "Hold" }], revises: d.id, why: "pushed review fixes" });
  await s.e.prSizeReads();
  assert.equal(cardSize(s.e.decision(d.id)!)?.line, "26 commits · 31 files · +40 −1 into main", "the revision re-stamps what it was filed with");
  assert.equal(cardSize(s.e.decision(d.id)!)?.changed, null, "a revision's own reading is its new baseline");
  s.e.ask(s.lead, { title: "Merge 168?", question: "Merge it?", options: [{ label: "Merge" }, { label: "Hold" }], revises: d.id, why: "split the PR", blocks: [{ kind: "pr", url: OTHER }] });
  await s.e.prSizeReads();
  assert.deepEqual(s.reads, [BIG, BIG, OTHER]);
  const size = cardSize(s.e.decision(d.id)!);
  assert.equal(size?.url, OTHER);
  assert.equal(size?.line, "2 commits · 3 files · +40 −1 into main");
});

test("a slow read of the old PR can't stamp a card revised to another PR meanwhile", async () => {
  const slow: ((r: PrResult) => void)[] = [];
  const s = setup((url) => (url === BIG ? new Promise<PrResult>((res) => slow.push(res)) : Promise.resolve(parseWaitReading(gh(url, { commits: 2, files: 3, head: MOVED })))));
  const d = s.merge();
  s.e.ask(s.lead, { title: "Merge 168?", question: "Merge it?", options: [{ label: "Merge" }, { label: "Hold" }], revises: d.id, why: "split", blocks: [{ kind: "pr", url: OTHER }] });
  slow[0]!(parseWaitReading(gh(BIG, { commits: 24, files: 29, head: HEAD })));
  await s.e.prSizeReads();
  assert.equal(cardSize(s.e.decision(d.id)!)?.line, "2 commits · 3 files · +5302 −182 into main");
});

test("the live pass reads every open merge card's PR, a thread's too, and never a closed card's", async () => {
  const s = setup(async (url) => parseWaitReading(gh(url, { commits: 24, files: 29, head: HEAD })));
  const w = s.e.register("T-w", "thread", "cd", "T-lead");
  const mine = s.e.ask(w, { title: "Merge 168?", question: "Merge it?", options: [{ label: "Merge" }, { label: "Hold" }], action: "merge", blocks: [{ kind: "pr", url: OTHER }] });
  const d = s.merge();
  await s.e.prSizeReads();
  assert.deepEqual(s.e.mergeCardPrUrls().sort(), [BIG, OTHER]);
  s.e.triageAskPerson(s.cos, d.id, { question: "Merge it?", options: [{ label: "Merge" }, { label: "Hold" }], allowText: true });
  s.e.personAnswer(d.id, s.e.decision(d.id)!.rev, "2", null, "desktop");
  assert.deepEqual(s.e.mergeCardPrUrls(), [OTHER]);
  assert.equal(cardSize(s.e.decision(mine.id)!)?.line, "24 commits · 29 files · +5302 −182 into main");
});

test("gh lists at most 100 commits: a 331-commit PR reads as 100+, never a short exact count", () => {
  const d = { orchestrator: { action: "merge", pr_size: { url: BIG, rev: 0, since: 0, filed: { commits: 100, files: 1472, additions: 1, deletions: 1, base: "main", head: HEAD, at: 0 }, now: null } } };
  assert.match(cardSize(d as never)!.line, /^100\+ commits · 1472 files/);
  assert.match(cardSize({ orchestrator: { ...d.orchestrator, pr_size: { ...d.orchestrator.pr_size, filed: { ...d.orchestrator.pr_size.filed, commits: 99 } } } } as never)!.line, /^99 commits/);
});

test("a live reading that started before a revision can't become that revision's filed size", async () => {
  const s = setup(async (url) => ({ outcome: "unavailable", message: `no machine for ${url}` }));
  const d = s.merge();
  await s.e.prSizeReads();
  const before = Date.parse("2026-12-09T02:00:00Z");
  s.advance(60_000);
  s.e.ask(s.lead, { title: "Merge 167?", question: "Merge it now?", options: [{ label: "Merge" }, { label: "Hold" }], revises: d.id, why: "pushed fixes" });
  await s.e.prSizeReads();
  s.e.waitPrSeen(parseWaitReading(gh(BIG, { commits: 24, files: 29, head: HEAD })), { requestedUrl: BIG, startedAt: before });
  assert.equal(cardSize(s.e.decision(d.id)!)?.line, "size unread", "read before the revision: it may show the old head");
  s.e.waitPrSeen(parseWaitReading(gh(BIG, { commits: 26, files: 31, head: MOVED })));
  assert.equal(cardSize(s.e.decision(d.id)!)?.line, "26 commits · 31 files · +5302 −182 into main");
});

test("a pr block that isn't a PR URL is never handed to the live pass", async () => {
  const s = setup(async (url) => ({ outcome: "unavailable", message: url }));
  s.merge(`${BIG}/files`);
  await s.e.prSizeReads();
  assert.deepEqual(s.e.mergeCardPrUrls(), []);
});

test("the size fields ride the existing read-only gh pr view, and the host contract keeps them", () => {
  const args = ghArgs.wait(BIG);
  assert.deepEqual(args.slice(0, 3), ["pr", "view", BIG]);
  const fields = args[4]!.split(",");
  for (const f of ["commits", "changedFiles", "additions", "deletions", "headRefOid", "baseRefName"]) assert.ok(fields.includes(f), f);
  const reading = parseWaitReading(gh(BIG, { commits: 24, files: 29, head: HEAD }));
  const kept = prHostDefs["prs.wait"].output.parse(reading) as PrResult;
  assert.ok(kept.outcome === "available");
  assert.deepEqual(kept.pullRequest.size, { commits: 24, files: 29, additions: 5302, deletions: 182, base: "main" }, "bb parses host output with this schema, which drops a field it doesn't name");
});
