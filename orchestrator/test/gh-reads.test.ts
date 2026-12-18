// GitHub reads through plain gh commands (2026-11-17). The Open PRs tab and the PR waits read GitHub only with fixed,
// read-only gh argument lists run without a shell, so nothing the server, the page or an agent passes can make gh write
// or run something else. A PR wait reads its own PR by URL, so a wait on a PR no environment shows still fires.
// Everything here is made up (logins, orgs, repos); the fixtures are the shapes gh 2.100 prints.
import assert from "node:assert/strict";
import { test } from "node:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  CODEOWNERS_PATHS,
  approversOf,
  ghArgs,
  needsReview,
  parsePrFiles,
  parsePrView,
  parseRepoArea,
  parseRequired,
  parseDismissStaleReviews,
  parseSearch,
  parseWaitReading,
  rawPr,
  rollupOf,
  uncoveredWaitUrls,
  type BbPrReading,
} from "../core/open-prs.ts";
import { Engine, PR_READING_RETENTION_MS, RETIRED_PR_READ_CAP, RETIRED_PR_READ_COOLDOWN_MS, type DeliverResult } from "../core/engine.ts";
import { prStateKey, prStates } from "../core/work-board.ts";
import type { Item } from "../core/model.ts";

const PR = "https://github.com/acme-co/widgets/pull/7";
const ELSEWHERE = "https://github.com/other-org/gadgets/pull/42"; // a PR no thread's environment shows

// ---------------------------------------------------------------- fixtures (gh's JSON shapes)

const SEARCH = [
  { url: PR, number: 7, title: "Make the widget spin", repository: { name: "widgets", nameWithOwner: "acme-co/widgets" }, updatedAt: "2026-01-02T03:04:05Z", isDraft: false },
  { url: "https://github.com/acme-co/widgets/issues/8", number: 8, title: "an issue", repository: { name: "widgets", nameWithOwner: "acme-co/widgets" } },
  { number: 9, title: "no url" },
];
const run = (conclusion: string, status = "COMPLETED") => ({ __typename: "CheckRun", name: "ci", status, conclusion, workflowName: "CI" });
const ctx = (state: string) => ({ __typename: "StatusContext", context: "deploy", state, targetUrl: "https://ci.example/1" });
const review = (login: string, state: string, oid = "aaaa") => ({ id: "", author: { login }, authorAssociation: "MEMBER", body: "", state, submittedAt: "2026-01-01T00:00:00Z", commit: { oid } });
const VIEW = {
  url: PR,
  body: "## TL;DR\nSpins the widget.",
  isDraft: false,
  headRefName: "dev-one/spin",
  headRefOid: "aaaa",
  baseRefName: "main",
  reviewDecision: "REVIEW_REQUIRED",
  mergeable: "MERGEABLE",
  mergeStateStatus: "BLOCKED",
  statusCheckRollup: [run("SUCCESS"), run("SKIPPED"), ctx("SUCCESS")],
  reviews: [
    review("rev-a", "APPROVED"),
    review("rev-a", "COMMENTED"), // a comment after an approval doesn't take it back
    review("rev-b", "APPROVED"),
    review("rev-b", "CHANGES_REQUESTED"), // a later change request does
    review("lint-helper[bot]", "APPROVED"),
    review("copilot-pull-request-reviewer", "APPROVED"),
    review("coderabbitai", "APPROVED"), // gh prints CodeRabbit under its bare login
  ],
  author: { id: "U_1", is_bot: false, login: "dev-one", name: "" },
  reviewRequests: [{ __typename: "User", login: "rev-c" }, { __typename: "Team", name: "Reviewers", slug: "reviewers" }],
};
const RULES = [{ type: "deletion" }, { type: "pull_request", parameters: { required_approving_review_count: 2, dismiss_stale_reviews_on_push: true } }];
const wait = (p: Partial<{ state: string; isDraft: boolean; reviewDecision: string; checks: unknown[]; mergeable: string; mergeStateStatus: string; headRefOid: string }>, url = ELSEWHERE) => ({
  url,
  number: Number(url.split("/").pop()),
  state: p.state ?? "OPEN",
  isDraft: p.isDraft ?? false,
  reviewDecision: p.reviewDecision ?? "REVIEW_REQUIRED",
  statusCheckRollup: p.checks ?? [run("SUCCESS")],
  mergeable: p.mergeable ?? "MERGEABLE",
  mergeStateStatus: p.mergeStateStatus ?? "BLOCKED",
  ...(p.headRefOid ? { headRefOid: p.headRefOid } : {}),
});

// ---------------------------------------------------------------- the argument lists

test("every gh call is a fixed, read-only argument list: only search, pr view, pr list and two REST GETs", () => {
  assert.deepEqual(ghArgs.openPrs("dev-one"), ["search", "prs", "--author", "dev-one", "--state", "open", "--archived=false", "--sort", "updated", "--order", "desc", "--limit", "251", "--json", "url,number,title,repository,updatedAt,isDraft"]);
  assert.deepEqual(ghArgs.view(PR), ["pr", "view", PR, "--json", "url,body,isDraft,headRefName,headRefOid,baseRefName,reviewDecision,mergeable,mergeStateStatus,statusCheckRollup,reviews,author,reviewRequests"]);
  assert.deepEqual(ghArgs.files(PR), ["pr", "view", PR, "--json", "headRefOid,files"]);
  assert.deepEqual(ghArgs.merged("acme-co/widgets"), ["pr", "list", "--repo", "acme-co/widgets", "--state", "merged", "--search", "sort:updated-desc", "--limit", "40", "--json", "files,reviews"]);
  // headRefOid: a PR a thread reported links to it only when its head commit is the environment's HEAD (pr-links.ts)
  // commits, changedFiles, additions, deletions, baseRefName: a merge card draws the PR's size from GitHub (merge-size.ts)
  assert.deepEqual(ghArgs.wait(ELSEWHERE), ["pr", "view", ELSEWHERE, "--json", "url,number,state,isDraft,reviewDecision,statusCheckRollup,mergeable,mergeStateStatus,headRefOid,commits,changedFiles,additions,deletions,baseRefName"]);
  assert.deepEqual(ghArgs.pathwaysWait(ELSEWHERE), ["pr", "view", ELSEWHERE, "--json", "url,number,title,state,isDraft,createdAt,baseRefName,headRefOid,commits,reviews,reviewDecision,statusCheckRollup,mergeable,mergeStateStatus"]);
  assert.deepEqual(ghArgs.codeowners("acme-co/widgets", ".github/CODEOWNERS"), ["api", "--method", "GET", "-H", "Accept: application/vnd.github.raw+json", "repos/acme-co/widgets/contents/.github/CODEOWNERS"]);
  assert.deepEqual(ghArgs.rules("acme-co/widgets", "release/2026"), ["api", "--method", "GET", "repos/acme-co/widgets/rules/branches/release/2026"]);
  const all = [ghArgs.openPrs("dev-one"), ghArgs.view(PR), ghArgs.files(PR), ghArgs.merged("acme-co/widgets"), ghArgs.wait(PR), ...CODEOWNERS_PATHS.map((p) => ghArgs.codeowners("acme-co/widgets", p)), ghArgs.rules("acme-co/widgets", "main")];
  for (const a of all) {
    const verb = a.slice(0, 2).join(" ");
    assert.ok(["search prs", "pr view", "pr list"].includes(verb) || a[0] === "api", `${verb}: a read command`);
    if (a[0] === "api") {
      // a field (-f/-F/--field/--raw-field/--input) makes gh api POST; --method GET pins the verb
      assert.deepEqual(a.slice(1, 3), ["--method", "GET"]);
      assert.ok(!a.some((x) => ["-f", "-F", "--field", "--raw-field", "--input", "-X"].includes(x)), "no field, no other method");
      assert.ok(!a.some((x) => x.startsWith("graphql")), "no GraphQL");
    }
    assert.ok(!a.some((x) => /^(comment|review|merge|edit|close|reopen|ready|label|create|delete)$/.test(x)), "no write subcommand anywhere");
  }
});

test("feedback sends one fixed query for thread resolution and separate validated PR arguments", () => {
  const first = ghArgs.feedbackThreads(PR);
  const second = ghArgs.feedbackThreads(ELSEWHERE);
  assert.deepEqual(first.slice(0, -1), ["api", "graphql", "-f", "owner=acme-co", "-f", "name=widgets", "-F", "number=7", "-f"]);
  assert.equal(first.at(-1), second.at(-1), "the URL never enters the query text");
  assert.match(first.at(-1)!, /^query=query PrFeedback\(/);
  assert.doesNotMatch(first.at(-1)!, /\bmutation\b/i);
  assert.throws(() => ghArgs.feedbackThreads(`${PR}?name=mutation`), /pull request URL/);
});

test("feedback reads every check-run page, and validates the commit before it can reach a REST path", () => {
  const runs = ghArgs.feedbackCheckRuns("acme-co/widgets", "a".repeat(40));
  assert.deepEqual(runs.slice(0, 4), ["api", "--method", "GET", "--paginate"]);
  assert.ok(runs.includes("--slurp"), "one JSON array of pages, not one object per page");
  assert.match(runs.at(-1)!, /^repos\/acme-co\/widgets\/commits\/a{40}\/check-runs\?per_page=100$/);
  assert.throws(() => ghArgs.feedbackCheckRuns("acme-co/widgets", "main; rm -rf /"), /commit/);
  assert.throws(() => ghArgs.feedbackCheckRuns("acme-co/widgets extra", "a".repeat(40)), /repo/);
  assert.throws(() => ghArgs.feedbackCheckRuns("../../x", "a".repeat(40)), /repo/);
});

test("a value that isn't a login, PR URL, repo or branch never reaches gh: it throws first", () => {
  assert.throws(() => ghArgs.openPrs("--web"), /GitHub login/);
  assert.throws(() => ghArgs.openPrs("dev one"), /GitHub login/);
  assert.throws(() => ghArgs.view(`${PR}; rm -rf /`), /pull request URL/);
  assert.throws(() => ghArgs.wait("https://github.com/acme-co/widgets/issues/7"), /pull request URL/, "an issue is not a PR");
  assert.throws(() => ghArgs.files("--json=x"), /pull request URL/);
  assert.throws(() => ghArgs.merged("acme-co/widgets --web"), /repo/);
  assert.throws(() => ghArgs.rules("acme-co/widgets", "-X POST"), /branch/);
  assert.throws(() => ghArgs.rules("acme-co/widgets", "../../orgs"), /branch/, "no climbing out of the rules path");
  assert.throws(() => ghArgs.codeowners("acme-co/widgets", "secrets.txt" as never), /CODEOWNERS place/);
});

test("the host runs gh with execFile and fixed ghArgs only: no shell, no exec, no command text from outside", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "open-prs", "host.ts"), "utf8");
  assert.match(src, /import \{ execFile \} from "node:child_process"/);
  assert.doesNotMatch(src, /\bexec\(|execSync|spawn|shell:\s*true/i);
  const calls = [...src.matchAll(/(?<!function )\bgh\(([^)]*\))/g)].map((m) => m[1]);
  assert.ok(calls.length >= 5);
  for (const c of calls) assert.match(c!, /^ghArgs\.\w+\(/, `every gh() call takes a ghArgs list: ${c}`);
  assert.match(src, /GH_PROMPT_DISABLED: "1"/);
  assert.match(src, /timeout: 60_000/);
});

// ---------------------------------------------------------------- the parsers

test("gh's checks are rolled up fail-closed: any failure fails, anything unfinished or unknown is pending, none is null", () => {
  assert.equal(rollupOf([]), null, "no checks: not passing, not failing");
  assert.equal(rollupOf(undefined), null);
  assert.equal(rollupOf([run("SUCCESS"), run("SKIPPED"), run("NEUTRAL"), ctx("SUCCESS")]), "SUCCESS");
  assert.equal(rollupOf([run("SUCCESS"), run("", "IN_PROGRESS")]), "PENDING", "a running check isn't green yet");
  assert.equal(rollupOf([run("SUCCESS"), ctx("PENDING")]), "PENDING");
  assert.equal(rollupOf([run("SUCCESS"), ctx("EXPECTED")]), "PENDING");
  assert.equal(rollupOf([run("SUCCESS"), run("SOMETHING_NEW")]), "PENDING", "an unknown conclusion is never passing");
  assert.equal(rollupOf([run("SUCCESS"), { __typename: "Mystery" }]), "PENDING", "an unknown kind is never passing");
  for (const bad of ["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]) assert.equal(rollupOf([run("", "IN_PROGRESS"), run(bad)]), "FAILURE", bad);
  assert.equal(rollupOf([run("SUCCESS"), ctx("ERROR")]), "FAILURE");
});

test("a search hit and its view make the RawPr the page has always read; bots' approvals don't count", () => {
  const hits = parseSearch(SEARCH);
  assert.equal(hits.length, 1, "issues and hits without a PR URL are left out");
  const view = parsePrView(VIEW);
  assert.deepEqual(view.approvedBy, ["rev-a"], "rev-a's later comment keeps the approval; rev-b's change request takes it back; bots never count");
  const pr = rawPr(hits[0]!, view, parseRequired(RULES));
  assert.deepEqual(pr, {
    url: PR, number: 7, title: "Make the widget spin", repo: "acme-co/widgets", updatedAt: "2026-01-02T03:04:05Z",
    body: "## TL;DR\nSpins the widget.", draft: false, branch: "dev-one/spin", sha: "aaaa",
    reviewDecision: "REVIEW_REQUIRED", mergeable: "MERGEABLE", mergeState: "BLOCKED", checks: "SUCCESS", approvedBy: ["rev-a"], required: 2,
    author: "dev-one",
    // people's reviews with the commit each was on: bots (CodeRabbit's bare login too) left out; teams never asked
    reviews: [
      { login: "rev-a", state: "APPROVED", sha: "aaaa" },
      { login: "rev-a", state: "COMMENTED", sha: "aaaa" },
      { login: "rev-b", state: "APPROVED", sha: "aaaa" },
      { login: "rev-b", state: "CHANGES_REQUESTED", sha: "aaaa" },
    ],
    requested: ["rev-c"],
  });
  assert.equal(needsReview(pr), true, "1 of 2 approvals, CI passing: still needs review");
  assert.equal(needsReview(rawPr(hits[0]!, parsePrView({ ...VIEW, statusCheckRollup: [run("FAILURE")] }), 2)), false, "failing CI leaves Needs review");
});

test("gh's empty reviewDecision (no review rule) is no decision, so the approvals count decides", () => {
  const v = parsePrView({ ...VIEW, reviewDecision: "", reviews: [review("rev-a", "APPROVED")] });
  assert.equal(v.reviewDecision, null);
  assert.equal(needsReview(rawPr(parseSearch(SEARCH)[0]!, v, null)), false, "no rule: one approval is enough");
  assert.equal(needsReview(rawPr(parseSearch(SEARCH)[0]!, { ...v, approvedBy: [] }, null)), true);
});

test("approvals: each person's latest opinionated review decides, never a later comment, never a bot", () => {
  assert.deepEqual(approversOf([review("a", "APPROVED"), review("a", "COMMENTED"), review("a", "COMMENTED")]), ["a"]);
  assert.deepEqual(approversOf([review("a", "APPROVED"), review("a", "DISMISSED")]), [], "a dismissed approval is gone");
  assert.deepEqual(approversOf([review("a", "CHANGES_REQUESTED"), review("a", "APPROVED")]), ["a"]);
  assert.deepEqual(approversOf([review("ci-helper[bot]", "APPROVED"), review("Copilot-Pull-Request-Reviewer", "APPROVED")]), []);
});

test("the required approvals come from the base branch's pull_request rule; no such rule is no count", () => {
  assert.equal(parseRequired(RULES), 2);
  assert.equal(parseRequired([{ type: "pull_request", parameters: { required_approving_review_count: 1 } }, { type: "pull_request", parameters: { required_approving_review_count: 3 } }]), 3, "two rulesets: the strictest");
  assert.equal(parseRequired([{ type: "deletion" }]), null);
  assert.equal(parseRequired([]), null);
  assert.equal(parseRequired({ message: "Not Found" }), null);
});

test("files, CODEOWNERS and merged PRs keep their shapes; bots aren't reviewers", () => {
  assert.deepEqual(parsePrFiles({ headRefOid: "bbbb", files: [{ path: "apps/api/x.ts", additions: 1, deletions: 0, changeType: "MODIFIED" }, { additions: 1 }] }), { sha: "bbbb", files: ["apps/api/x.ts"] });
  const area = parseRepoArea("apps/api/ @api-team\n", [
    { files: [{ path: "apps/api/y.ts" }], reviews: [review("copilot-pull-request-reviewer", "COMMENTED"), review("rev-c", "COMMENTED"), review("rev-c", "APPROVED")] },
    { files: [{ path: "docs/z.md" }], reviews: [review("docs-bot[bot]", "APPROVED")] },
  ]);
  assert.deepEqual(area, { codeowners: "apps/api/ @api-team\n", recent: [{ files: ["apps/api/y.ts"], reviewers: ["rev-c"] }] }, "a PR only bots reviewed says nothing about who reviews the area");
});

// ---------------------------------------------------------------- PR waits read through gh

test("a gh wait reading maps to bb's words: merged, closed, draft, checks, review, and ready only when GitHub can merge", () => {
  const pr = (d: unknown, rules: unknown = null) => (parseWaitReading(d, rules) as Extract<BbPrReading, { outcome: "available" }>).pullRequest;
  assert(ghArgs.pathwaysWait(PR).at(-1)?.includes("headRefOid"));
  assert.equal(pr({ ...wait({}), headRefOid: "abcdef0123456789" }).sha, "abcdef0123456789");
  assert.equal(pr({ ...wait({}), headRefOid: "abcdef0123456789", commits: [{ oid: "abcdef0123456789", committedDate: "2026-11-18T19:25:29Z" }] }).headCommittedAt, Date.parse("2026-11-18T19:25:29Z"));
  assert.equal(pr({ ...wait({}), title: "A PR" }).title, "A PR");
  assert.deepEqual(pr({ ...wait({}), headRefOid: "bbbb", createdAt: "2026-11-18T00:00:00Z", reviews: [review("rev-a", "APPROVED", "aaaa")], statusCheckRollup: [{ ...run("", "IN_PROGRESS"), startedAt: "2026-11-18T01:00:00Z" }] }).reviews, [{ login: "rev-a", state: "APPROVED", sha: "aaaa", submittedAt: Date.parse("2026-01-01T00:00:00Z") }]);
  assert.equal(pr({ ...wait({}), statusCheckRollup: [{ ...run("", "IN_PROGRESS"), startedAt: "2026-11-18T01:00:00Z" }] }).checksPendingSince, Date.parse("2026-11-18T01:00:00Z"));
  assert.equal(pr({ ...wait({}), baseRefName: "main" }, RULES).staleReviewDismissal, true);
  assert.equal(pr({ ...wait({}), baseRefName: "main" }, RULES).requiredApprovals, 2);
  assert.equal(parseDismissStaleReviews([{ type: "pull_request", parameters: { dismiss_stale_reviews_on_push: false } }]), false);
  assert.equal(parseDismissStaleReviews(null), null);
  assert.equal(pr(wait({ isDraft: true })).draft, true);
  assert.equal(pr(wait({ state: "MERGED" })).state, "merged");
  assert.equal(pr(wait({ state: "CLOSED" })).state, "closed");
  assert.equal(pr(wait({ isDraft: true })).state, "draft");
  assert.deepEqual(pr(wait({ checks: [] })).checks, {}, "no checks is no check state, never passing");
  assert.deepEqual(pr(wait({ checks: [run("", "QUEUED")] })).checks, { state: "pending" });
  assert.deepEqual(pr(wait({ reviewDecision: "APPROVED" })).review, { state: "approved" });
  assert.deepEqual(pr(wait({ reviewDecision: "" })).review, { state: "none" });
  assert.equal(pr(wait({ mergeStateStatus: "CLEAN" })).mergeability!.state, "ready_to_merge");
  assert.equal(pr(wait({ mergeStateStatus: "BLOCKED" })).mergeability!.state, "blocked");
  assert.equal(pr(wait({ mergeable: "CONFLICTING", mergeStateStatus: "CLEAN" })).mergeability!.state, "conflicts", "a conflict wins");
  assert.deepEqual(parseWaitReading({ message: "Could not resolve" }), { outcome: "unavailable", message: "gh gave no PR state" });
  assert.equal(pr(wait({ headRefOid: "0123abcd" })).headRefOid, "0123abcd", "the head commit, for a thread's PR link");
  assert.equal("headRefOid" in pr(wait({})), false, "none when gh gave none");
});

test("only waits no available bb reading covered are read with gh; an unavailable bb reading covers nothing", () => {
  const bbRead: BbPrReading[] = [
    { outcome: "available", pullRequest: { url: `${PR}/`, state: "open" } },
    { outcome: "unavailable", message: "suspended" },
    { outcome: "absent" },
  ];
  assert.deepEqual(uncoveredWaitUrls([PR, ELSEWHERE, ELSEWHERE, "https://github.com/acme-co/widgets/issues/3"], bbRead), [ELSEWHERE], "bb's reading is kept for PR; each URL once; never a non-PR URL");
  assert.deepEqual(uncoveredWaitUrls([PR], [{ outcome: "unavailable" }]), [PR], "bb couldn't read it this pass: gh does");
});

function engine() {
  let clock = Date.parse("2026-11-17T10:00:00Z");
  let changes = 0;
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, { now: () => clock, deliver: async (): Promise<DeliverResult> => ({ delivery: "sent" }), mirror: () => {}, changed: () => void changes++, log: () => {} });
  const cos = e.register("T-cos", "cos", null);
  const lead = e.register("T-lead", "lead", "cd");
  const w1 = e.register("T-w1", "thread", "cd", "T-lead");
  e.setEnvironment("T-w1", "env-1");
  const d = e.ask(lead, { title: "Merge 42 once approved?", question: "Merge it?", options: [{ label: "Merge when approved" }, { label: "Hold" }], action: "merge" });
  e.triageAskPerson(cos, d.id, { question: "Merge it?", options: [{ label: "Merge when approved" }, { label: "Hold" }], allowText: true });
  e.personAnswer(d.id, e.decision(d.id)!.rev, "1", null, "phone");
  const wakes = (): Item[] => e.items(500).filter((i) => i.recipient === lead.address && i.sender === "orchestrator" && i.kind === "message");
  return { e, db, lead, w1, d, wakes, changes: () => changes, advance: (ms: number) => (clock += ms) };
}

test("a wait on a PR no environment shows closes from a gh pr view reading, once, when its condition holds", () => {
  const s = engine();
  const out = s.e.ack(s.lead, s.d.id, "done", null, { pr: ELSEWHERE, when: "approved" });
  assert.match(out, /reads it by its URL on each PR check/, "the bind no longer says nothing can wake it");
  assert.deepEqual(s.e.waitPrSeen(parseWaitReading(wait({ reviewDecision: "REVIEW_REQUIRED" }))), [], "not approved yet");
  assert.equal(s.wakes().length, 0);
  const [closed] = s.e.waitPrSeen(parseWaitReading(wait({ reviewDecision: "APPROVED" })));
  assert.ok(closed, "approved: the wait closes");
  assert.equal(s.wakes().length, 1);
  assert.match(s.wakes()[0]!.body, /PR #42 is approved/);
  assert.match(s.wakes()[0]!.body, /option 1 "Merge when approved"/);
  s.e.waitPrSeen(parseWaitReading(wait({ reviewDecision: "APPROVED", mergeStateStatus: "CLEAN" })));
  assert.equal(s.wakes().length, 1, "once");
  assert.equal(s.e.pruneWaitReadings(), 1, "no open wait names it now: its reading goes");
});

test("green and ready from gh readings follow the engine's one rule for each condition", () => {
  const green = engine();
  green.e.ack(green.lead, green.d.id, "done", null, { pr: ELSEWHERE, when: "green" });
  green.e.waitPrSeen(parseWaitReading(wait({ checks: [run("SUCCESS"), run("", "IN_PROGRESS")] })));
  green.e.waitPrSeen(parseWaitReading(wait({ checks: [] })));
  assert.equal(green.wakes().length, 0, "running or no checks is not green");
  green.e.waitPrSeen(parseWaitReading(wait({ checks: [run("SUCCESS"), ctx("SUCCESS")] })));
  assert.equal(green.wakes().length, 1);

  const ready = engine();
  ready.e.ack(ready.lead, ready.d.id, "done", null, { pr: ELSEWHERE, when: "ready" });
  ready.e.waitPrSeen(parseWaitReading(wait({ reviewDecision: "APPROVED", mergeStateStatus: "BLOCKED" })));
  ready.e.waitPrSeen(parseWaitReading(wait({ isDraft: true, mergeStateStatus: "CLEAN" })));
  assert.equal(ready.wakes().length, 0, "blocked, or a draft, is not ready to merge");
  ready.e.waitPrSeen(parseWaitReading(wait({ reviewDecision: "APPROVED", mergeStateStatus: "CLEAN" })));
  assert.equal(ready.wakes().length, 1);
  assert.match(ready.wakes()[0]!.body, /is ready to merge/);
});

test("a failed gh read writes nothing and closes nothing; closed unmerged ends the wait unmet", () => {
  const s = engine();
  s.e.ack(s.lead, s.d.id, "done", null, { pr: ELSEWHERE, when: "approved" });
  assert.deepEqual(s.e.waitPrSeen({ outcome: "unavailable", message: "gh: HTTP 502" }), []);
  assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM pr_readings`).get() as { n: number }).n, 0);
  assert.equal(s.e.openWaits().length, 1);
  s.e.waitPrSeen(parseWaitReading(wait({ state: "CLOSED" })));
  assert.match(s.wakes()[0]!.body, /closed without merging, so it will never be approved/);
});

test("bb's reading wins: once a live environment reads the PR, the wait's gh reading is dropped and bb's decides", () => {
  const s = engine();
  s.e.ack(s.lead, s.d.id, "done", null, { pr: ELSEWHERE, when: "approved" });
  s.e.waitPrSeen(parseWaitReading(wait({ reviewDecision: "REVIEW_REQUIRED" })));
  assert.equal(s.e.waitPr(ELSEWHERE)?.environmentId, "", "the gh reading");
  s.e.prSeen(s.w1, "env-1", { outcome: "available", pullRequest: { url: ELSEWHERE, number: 42, state: "open", checks: { state: "passing" }, review: { state: "approved" }, mergeability: { mergeable: "MERGEABLE", state: "blocked" } } });
  assert.equal(s.e.waitPr(ELSEWHERE)?.environmentId, "env-1", "bb's reading now");
  assert.equal(s.wakes().length, 1, "bb's approved reading closed the wait");
});

test("a daily reminder for a PR read through gh says what gh last saw, not that the plugin can't see it", () => {
  const s = engine();
  s.e.ack(s.lead, s.d.id, "done", null, { pr: ELSEWHERE, when: "approved" });
  s.e.waitPrSeen(parseWaitReading(wait({ checks: [run("", "IN_PROGRESS")] })));
  s.advance(24 * 3_600_000);
  s.e.tick();
  const nudge = s.e.items(500).find((i) => i.recipient === s.lead.address && i.body.startsWith("Still waiting"));
  assert.match(nudge!.body, /unchanged for 1d: open, checks pending, review review required/);
});

test("a retired thread's frozen open/pending prs row loses to a newer merged pr_readings row in knownPrs and the lane PR", () => {
  const s = engine();
  const retired = s.e.register("T-ret", "thread", "cd", "T-lead");
  s.e.setEnvironment("T-ret", "env-ret");
  s.e.prSeen(retired, "env-ret", {
    outcome: "available",
    pullRequest: {
      url: PR,
      number: 7,
      state: "open",
      attention: "review_requested",
      checks: { state: "pending" },
      review: { state: "review_required" },
      mergeability: { mergeable: "MERGEABLE", state: "blocked" },
    },
  });
  s.e.retire("T-ret");
  s.advance(60_000);
  const beforeChanges = s.changes();
  s.e.waitPrSeen(
    parseWaitReading({
      url: PR,
      number: 7,
      state: "MERGED",
      isDraft: false,
      reviewDecision: "APPROVED",
      statusCheckRollup: [],
      mergeable: "UNKNOWN",
      mergeStateStatus: "UNKNOWN",
    }),
  );
  assert.ok(s.changes() > beforeChanges);
  const afterChange = s.changes();
  s.advance(1_000);
  s.e.waitPrSeen(
    parseWaitReading({
      url: PR,
      number: 7,
      state: "MERGED",
      isDraft: false,
      reviewDecision: "APPROVED",
      statusCheckRollup: [],
      mergeable: "UNKNOWN",
      mergeStateStatus: "UNKNOWN",
    }),
  );
  assert.equal(s.changes(), afterChange);

  const known = s.e.knownPrs().find((p) => p.url === PR);
  assert.equal(known?.project, "cd");
  assert.equal(known?.state, "merged");
  assert.equal(known?.checks, null);
  assert.notEqual(known?.attention, "review_requested");

  for (const lane of [s.e.prFor("env-ret"), s.e.prFor("env-ret", s.e.prStates()), s.e.prsForEnvironments(["env-ret"]).get("env-ret")]) {
    assert.equal(lane?.url, PR);
    assert.equal(lane?.state, "merged");
    assert.equal(lane?.checks, null);
    assert.notEqual(lane?.attention, "review_requested");
  }
  assert.equal(s.e.prByUrl(PR)?.state, "merged");

  s.db.prepare(`DELETE FROM pr_readings WHERE url = ?`).run(PR);
  const fromLog = s.e.knownPrs().find((p) => p.url === PR);
  assert.equal(fromLog?.state, "merged");
  assert.equal(fromLog?.checks, null);
  assert.equal(fromLog?.review, null);
  assert.equal(fromLog?.attention, null);
  assert.equal(s.e.prFor("env-ret")?.state, "merged");
  assert.equal(s.e.prByUrl(PR)?.state, "merged");
});

test("retired-only open PRs with no gh reading are queued for the gh pass, bounded oldest-first, and keep their readings across prune", () => {
  const s = engine();
  const url = (n: number) => `https://github.com/acme-co/widgets/pull/${n}`;
  const openPr = (n: number, state: "open" | "draft" = "open"): BbPrReading => ({
    outcome: "available",
    pullRequest: { url: url(n), number: n, state, checks: { state: "pending" }, review: { state: "review_required" } },
  });

  s.e.prSeen(s.w1, "env-1", openPr(999));

  const sharedRet = s.e.register("T-sh", "thread", "cd", "T-lead");
  s.e.setEnvironment("T-sh", "env-sh");
  s.e.prSeen(sharedRet, "env-sh", openPr(997));
  s.e.retire("T-sh");
  s.e.prSeen(s.w1, "env-1", openPr(997));

  const handoff = s.e.register("T-ho1", "thread", "cd", "T-lead");
  s.e.setEnvironment("T-ho1", "env-ho");
  s.e.prSeen(handoff, "env-ho", openPr(998));
  s.e.takeOver("T-ho1", "T-ho2", "swap");

  const total = RETIRED_PR_READ_CAP + 5;
  for (let i = 1; i <= total; i++) {
    s.advance(1_000);
    const tid = `T-r${i}`;
    const env = `env-r${i}`;
    const a = s.e.register(tid, "thread", "cd", "T-lead");
    s.e.setEnvironment(tid, env);
    s.e.prSeen(a, env, openPr(i, i === 1 ? "draft" : "open"));
    s.e.retire(tid);
  }

  const batch1 = s.e.waitUrlsToRead();
  assert.equal(batch1.length, RETIRED_PR_READ_CAP);
  assert.deepEqual(batch1, Array.from({ length: RETIRED_PR_READ_CAP }, (_, i) => url(i + 1)));
  assert.ok(!batch1.includes(url(999)) && !batch1.includes(url(998)) && !batch1.includes(url(997)));

  s.advance(60_000);
  for (let i = 1; i <= RETIRED_PR_READ_CAP; i++) {
    s.e.waitPrSeen(
      parseWaitReading({
        url: url(i),
        number: i,
        state: i <= 10 ? "MERGED" : "OPEN",
        isDraft: false,
        reviewDecision: "REVIEW_REQUIRED",
        statusCheckRollup: [],
        mergeable: "MERGEABLE",
        mergeStateStatus: "BLOCKED",
      }),
    );
  }
  s.e.waitPrSeen(parseWaitReading(wait({ state: "OPEN" })));
  assert.equal(s.e.pruneWaitReadings(), 1);
  assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM pr_readings`).get() as { n: number }).n, RETIRED_PR_READ_CAP);

  const batch2 = s.e.retiredOpenPrsToRead();
  assert.deepEqual(batch2, Array.from({ length: 5 }, (_, i) => url(RETIRED_PR_READ_CAP + i + 1)));

  s.advance(RETIRED_PR_READ_COOLDOWN_MS + 1_000);
  const batch3 = s.e.retiredOpenPrsToRead();
  assert.deepEqual(batch3, [
    ...Array.from({ length: 5 }, (_, i) => url(RETIRED_PR_READ_CAP + i + 1)),
    ...Array.from({ length: RETIRED_PR_READ_CAP - 10 }, (_, i) => url(i + 11)),
  ]);

  s.advance(PR_READING_RETENTION_MS + 1_000);
  assert.equal(s.e.pruneWaitReadings(), 10);
  assert.equal((s.db.prepare(`SELECT COUNT(*) AS n FROM pr_readings`).get() as { n: number }).n, RETIRED_PR_READ_CAP - 10);
  assert.equal(s.e.knownPrs().find((p) => p.url === url(1))?.state, "merged");
});

test("a failed gh read for a retired open PR still cools down for 30 minutes so newer PRs get read", () => {
  const s = engine();
  const url = (n: number) => `https://github.com/acme-co/widgets/pull/${n}`;
  for (let i = 1; i <= RETIRED_PR_READ_CAP + 2; i++) {
    s.advance(1_000);
    const a = s.e.register(`T-f${i}`, "thread", "cd", "T-lead");
    s.e.setEnvironment(`T-f${i}`, `env-f${i}`);
    s.e.prSeen(a, `env-f${i}`, { outcome: "available", pullRequest: { url: url(i), number: i, state: "open" } });
    s.e.retire(`T-f${i}`);
  }

  const first = s.e.retiredOpenPrsToRead();
  assert.equal(first.length, RETIRED_PR_READ_CAP);
  assert.equal(first[0], url(1));

  s.advance(5 * 60_000);
  const second = s.e.retiredOpenPrsToRead();
  assert.deepEqual(second, [url(RETIRED_PR_READ_CAP + 1), url(RETIRED_PR_READ_CAP + 2)]);

  s.advance(RETIRED_PR_READ_COOLDOWN_MS - 5 * 60_000 + 1_000);
  const third = s.e.retiredOpenPrsToRead();
  assert.equal(third.length, RETIRED_PR_READ_CAP);
  assert.equal(third[0], url(1));
});

test("a just-read retired open PR is skipped until its gh reading is older than 30 minutes", () => {
  const s = engine();
  const a = s.e.register("T-cool", "thread", "cd", "T-lead");
  s.e.setEnvironment("T-cool", "env-cool");
  s.e.prSeen(a, "env-cool", { outcome: "available", pullRequest: { url: PR, number: 7, state: "open" } });
  s.e.retire("T-cool");

  s.advance(60_000);
  s.e.waitPrSeen(
    parseWaitReading({
      url: PR,
      number: 7,
      state: "OPEN",
      isDraft: false,
      reviewDecision: "REVIEW_REQUIRED",
      statusCheckRollup: [],
      mergeable: "MERGEABLE",
      mergeStateStatus: "BLOCKED",
    }),
  );
  assert.deepEqual(s.e.retiredOpenPrsToRead(), []);

  s.advance(RETIRED_PR_READ_COOLDOWN_MS - 1_000);
  assert.deepEqual(s.e.retiredOpenPrsToRead(), []);

  s.advance(2_000);
  assert.deepEqual(s.e.retiredOpenPrsToRead(), [PR]);
});

test("owner/repo case differences merge into one reading across knownPrs, prFor, prByUrl, projectSummaries and pruneWaitReadings", () => {
  const s = engine();
  s.e.ensureProject("cd", null);
  const lower = "https://github.com/acme-co/widgets/pull/77";
  const upper = "https://github.com/Acme-Co/Widgets/pull/77";
  const a = s.e.register("T-case", "thread", "cd", "T-lead");
  s.e.setEnvironment("T-case", "env-case");
  s.e.prSeen(a, "env-case", {
    outcome: "available",
    pullRequest: { url: lower, number: 77, state: "open", checks: { state: "pending" }, review: { state: "review_required" } },
  });
  s.e.retire("T-case");
  s.e.publishStatus(s.lead, {
    goal: "Ship",
    steps: [{ title: "Land 77", state: "current" }],
    waiting_on: { kind: "pr", ref: lower, label: "PR #77" },
    blockers: [],
  });
  assert.equal(s.e.projectSummaries().get("cd")?.waits.length, 1);

  s.advance(60_000);
  s.e.waitPrSeen(
    parseWaitReading({
      url: upper,
      number: 77,
      state: "MERGED",
      isDraft: false,
      reviewDecision: "APPROVED",
      statusCheckRollup: [],
      mergeable: "UNKNOWN",
      mergeStateStatus: "UNKNOWN",
    }),
  );
  assert.equal(s.e.pruneWaitReadings(), 0);

  const known = s.e.knownPrs().filter((p) => p.number === 77);
  assert.equal(known.length, 1);
  assert.equal(known[0]?.state, "merged");
  assert.equal(known[0]?.project, "cd");
  assert.equal(s.e.prFor("env-case")?.state, "merged");
  assert.equal(s.e.prByUrl(lower)?.state, "merged");
  assert.deepEqual(s.e.retiredOpenPrsToRead(), []);
  assert.equal(s.e.projectSummaries().get("cd")?.waits.length, 0);

  const liveMixed = s.e.register("T-case-ret", "thread", "cd", "T-lead");
  s.e.setEnvironment("T-case-ret", "env-case-ret");
  s.e.prSeen(liveMixed, "env-case-ret", { outcome: "available", pullRequest: { url: "https://github.com/acme-co/widgets/pull/78", number: 78, state: "open" } });
  s.e.retire("T-case-ret");
  s.e.prSeen(s.w1, "env-1", { outcome: "available", pullRequest: { url: "https://github.com/Acme-Co/Widgets/pull/78", number: 78, state: "open" } });
  assert.deepEqual(s.e.retiredOpenPrsToRead(), []);
});

test("prStates fills missing fields on same-state partial readings, clears them on state changes, and filters >200 or multi-slash URLs", () => {
  const s = engine();
  const uSame = "https://github.com/acme-co/widgets/pull/501";
  const a1 = s.e.register("T-p1", "thread", "cd", "T-lead");
  const a2 = s.e.register("T-p2", "thread", "cd", "T-lead");
  s.e.prSeen(a1, "env-p1", {
    outcome: "available",
    pullRequest: {
      url: uSame,
      number: 501,
      state: "open",
      attention: "conflicts",
      checks: { state: "failing" },
      review: { state: "changes_requested" },
      mergeability: { mergeable: "CONFLICTING", state: "conflicts" },
    },
  });
  s.advance(10_000);
  s.e.prSeen(a2, "env-p2", { outcome: "available", pullRequest: { url: uSame, number: 501, state: "open" } });
  const same = prStates(s.db as never, new Map(), [uSame]).get(prStateKey(uSame));
  assert.equal(same?.state, "open");
  assert.equal(same?.checks, "failing");
  assert.equal(same?.review, "changes_requested");
  assert.equal(same?.attention, "conflicts");

  s.advance(10_000);
  s.e.prSeen(a2, "env-p2", { outcome: "available", pullRequest: { url: uSame, number: 501, state: "merged" } });
  const diff = prStates(s.db as never, new Map(), [uSame]).get(prStateKey(uSame));
  assert.equal(diff?.state, "merged");
  assert.equal(diff?.checks, null);
  assert.equal(diff?.review, null);
  assert.equal(diff?.attention, null);

  s.db.prepare(`INSERT INTO prs (environment_id, thread_id, url, number, state, attention, checks, sig, seen_at) VALUES ('env-sl', 'T-p1', '  https://github.com/acme-co/widgets/pull/502//  ', 502, 'open', NULL, NULL, 'v2|x', 1)`).run();
  const padded = prStates(s.db as never, new Map(), ["https://github.com/acme-co/widgets/pull/502"]);
  assert.equal(padded.get("https://github.com/acme-co/widgets/pull/502")?.number, 502);

  const many = Array.from({ length: 205 }, (_, i) => `https://github.com/acme-co/widgets/pull/${1000 + i}`);
  const filtered = prStates(s.db as never, new Map(), many);
  assert.equal(filtered.size, 0);

  const multi = s.e.register("T-multi", "thread", "cd", "T-lead");
  s.e.setEnvironment("T-multi", "env-multi");
  s.e.prSeen(multi, "env-multi", { outcome: "available", pullRequest: { url: "https://github.com/acme-co/widgets/pull/600", number: 600, state: "open" } });
  s.e.prSeen(multi, "env-multi", { outcome: "available", pullRequest: { url: "https://github.com/acme-co/widgets/pull/601", number: 601, state: "open" } });
  s.advance(10_000);
  s.e.waitPrSeen(parseWaitReading({ url: "https://github.com/acme-co/widgets/pull/601", number: 601, state: "MERGED", isDraft: false, reviewDecision: "", statusCheckRollup: [], mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }));
  assert.equal(s.e.prFor("env-multi")?.number, 600);
});

// ---------------------------------------------------------------- the host handlers, against a stand-in gh on PATH

/** A stand-in `gh` that logs its argv and environment and answers from a table keyed by its arguments. */
function fakeGh(table: { args: string; stdout?: string; stderr?: string; code?: number }[]) {
  const root = join(import.meta.dirname, ".scratch");
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "gh-"));
  const log = join(dir, "calls.jsonl");
  writeFileSync(join(dir, "table.json"), JSON.stringify(table));
  writeFileSync(
    join(dir, "gh"),
    `#!/usr/bin/env node
import * as fs from "node:fs";
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, prompt: process.env.GH_PROMPT_DISABLED ?? null }) + "\\n");
const hit = JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, "table.json"))}, "utf8")).find((r) => r.args === args.join(" "));
if (!hit) { process.stderr.write("unexpected: " + args.join(" ")); process.exit(9); }
if (hit.stdout) process.stdout.write(hit.stdout);
if (hit.stderr) process.stderr.write(hit.stderr);
process.exit(hit.code ?? 0);
`,
  );
  chmodSync(join(dir, "gh"), 0o755);
  const calls = () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as { args: string[]; prompt: string | null });
  return { dir, calls };
}

async function withGh<T>(dir: string, f: () => Promise<T>): Promise<T> {
  const was = process.env.PATH;
  process.env.PATH = `${dir}:${was}`;
  try {
    return await f();
  } finally {
    process.env.PATH = was;
  }
}

test("prs.wait runs exactly ghArgs.wait without a prompt, and its reading closes the wait", async () => {
  const { prHandlers } = await import("../open-prs/host.ts");
  const gh = fakeGh([{ args: ghArgs.wait(ELSEWHERE).join(" "), stdout: JSON.stringify(wait({ reviewDecision: "APPROVED" })) }]);
  const s = engine();
  s.e.ack(s.lead, s.d.id, "done", null, { pr: ELSEWHERE, when: "approved" });
  const r = await withGh(gh.dir, () => prHandlers["prs.wait"]({ url: ELSEWHERE }));
  assert.deepEqual(gh.calls(), [{ args: ghArgs.wait(ELSEWHERE), prompt: "1" }]);
  assert.equal(s.e.waitPrSeen(r).length, 1);
  assert.equal(s.wakes().length, 1);
});

test("prs.open: one search, a view per PR, one rules read per base; the page's RawPr comes out", async () => {
  const { prHandlers } = await import("../open-prs/host.ts");
  const second = "https://github.com/acme-co/widgets/pull/11";
  const gh = fakeGh([
    { args: ghArgs.openPrs("dev-one").join(" "), stdout: JSON.stringify([SEARCH[0], { ...SEARCH[0], url: second, number: 11 }]) },
    { args: ghArgs.view(PR).join(" "), stdout: JSON.stringify(VIEW) },
    { args: ghArgs.view(second).join(" "), stdout: JSON.stringify({ ...VIEW, url: second }) },
    { args: ghArgs.rules("acme-co/widgets", "main").join(" "), stdout: JSON.stringify(RULES) },
  ]);
  const out = await withGh(gh.dir, () => prHandlers["prs.open"]({ login: "dev-one" }));
  assert.equal(out.more, false);
  assert.deepEqual(out.prs.map((p) => [p.url, p.required, p.checks]), [[PR, 2, "SUCCESS"], [second, 2, "SUCCESS"]]);
  assert.equal(gh.calls().filter((c) => c.args[0] === "api").length, 1, "the rules of acme-co/widgets@main are read once");
  assert.ok(gh.calls().every((c) => c.prompt === "1"));
});

test("prs.area: a 404 moves on to CODEOWNERS' next place; any other failure fails the read, token redacted", async () => {
  const { prHandlers } = await import("../open-prs/host.ts");
  const repo = "acme-co/widgets";
  const merged = { args: ghArgs.merged(repo).join(" "), stdout: JSON.stringify([{ files: [{ path: "apps/api/y.ts" }], reviews: [review("rev-c", "APPROVED")] }]) };
  const found = fakeGh([
    { args: ghArgs.codeowners(repo, ".github/CODEOWNERS").join(" "), stderr: "gh: Not Found (HTTP 404)", code: 1 },
    { args: ghArgs.codeowners(repo, "CODEOWNERS").join(" "), stdout: "apps/api/ @api-team\n" },
    merged,
  ]);
  assert.deepEqual(await withGh(found.dir, () => prHandlers["prs.area"]({ repo })), { codeowners: "apps/api/ @api-team\n", recent: [{ files: ["apps/api/y.ts"], reviewers: ["rev-c"] }] });
  assert.equal(found.calls().length, 3, "docs/CODEOWNERS isn't read once one is found");
  const limited = fakeGh([{ args: ghArgs.codeowners(repo, ".github/CODEOWNERS").join(" "), stderr: "gh: API rate limit exceeded for ghp_abcdef123456 (HTTP 403)", code: 1 }, merged]);
  await assert.rejects(
    () => withGh(limited.dir, () => prHandlers["prs.area"]({ repo })),
    (e: Error) => /rate limit/.test(e.message) && !/ghp_/.test(e.message) && /\[redacted\]/.test(e.message),
    "a rate limit is an error (else six hours of 'no CODEOWNERS'), and the token never leaves",
  );
});
