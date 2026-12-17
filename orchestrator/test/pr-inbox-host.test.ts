// The review inbox's host handlers with a fake gh (2026-12-17): every read, and the one write, decided on the machine
// that holds the credential. A review is posted only after the identity, the configured repository, the current direct
// request, the eligibility, the head and the owner's own reviews are re-read there; a dry run never writes; an uncertain
// write is reconciled against GitHub's review list instead of being repeated.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makePrInboxGitHub, type Run } from "../pr-inbox/host.ts";
import { prInboxArgs, type Verdict, type Facts } from "../core/pr-inbox.ts";

const PR_URL = "https://github.com/acme/app/pull/7";
const DIFF = ["diff --git a/app/x.py b/app/x.py", "--- a/app/x.py", "+++ b/app/x.py", "@@ -1 +1,2 @@", "-a", "+b", "+c"].join("\n");
const ok = (v: unknown) => ({ stdout: JSON.stringify(v), stderr: "", code: 0 });
const fail = (stderr: string, code = 1) => ({ stdout: "", stderr, code });

const revision = (over: Record<string, unknown> = {}) => ({
  id: 11,
  state: "APPROVED",
  commit_id: "head1",
  submitted_at: new Date().toISOString(),
  body: "",
  user: { login: "owner", type: "User" },
  ...over,
});

interface FakeState {
  owner: string;
  head: string;
  author: string;
  draft: boolean;
  requested: boolean;
  threads: number;
  checks: string;
  changedFiles: number;
  mergeable: boolean | null;
  mergeableState: string;
  reviews: unknown[];
  diff: string;
  pullFails: string;
  reviewsFail: boolean | "afterPost";
  post: () => { stdout: string; stderr: string; code: number };
}
type Fake = ReturnType<typeof fakeGh>;
function fakeGh(state: Partial<FakeState> = {}) {
  const s: FakeState = {
    owner: "owner",
    head: "head1",
    author: "someone",
    draft: false,
    requested: true,
    threads: 0,
    checks: "pass",
    changedFiles: 1,
    mergeable: true,
    mergeableState: "clean",
    reviews: [] as unknown[],
    diff: DIFF,
    pullFails: "",
    reviewsFail: false,
    post: () => ok({ id: 99, state: "APPROVED" }),
    ...state,
  };
  const argv: string[][] = [];
  const run: Run = async (args) => {
    argv.push(args);
    const path = args.find((a) => a.startsWith("repos/"));
    if (path === "repos/acme/app/pulls/7" && args.includes("Accept: application/vnd.github.diff")) return { stdout: s.diff, stderr: "", code: 0 };
    if (path === "repos/acme/app/pulls/7") {
      if (s.pullFails !== "") throw new Error(s.pullFails);
      return ok({
        title: "Add the tenant filter",
        state: "open",
        merged: false,
        draft: s.draft,
        head: { sha: s.head },
        base: { ref: "dev" },
        user: { login: s.author, type: "User" },
        mergeable: s.mergeable,
        mergeable_state: s.mergeableState,
        changed_files: s.changedFiles,
      });
    }
    if (path?.startsWith("repos/acme/app/pulls/7/requested_reviewers")) return ok({ users: s.requested ? [{ login: s.owner, type: "User" }] : [], teams: [{ slug: "approvers" }] });
    if (path?.startsWith("repos/acme/app/pulls/7/reviews")) {
      if (args.includes("POST")) return s.post();
      if (s.reviewsFail === true || (s.reviewsFail === "afterPost" && argv.some((a) => a.includes("POST")))) throw new Error("network down");
      return ok(s.reviews);
    }
    if (args[3] === "user") return ok({ login: s.owner, type: "User" });
    if (args[0] === "pr" && args[1] === "checks") {
      if (s.checks === "none") return { stdout: "no required checks reported", stderr: "", code: 1 };
      return ok([{ bucket: s.checks }]);
    }
    const query = args.find((a) => a.startsWith("query="));
    if (query !== undefined) {
      if (query.includes("reviewThreads")) {
        return ok({ data: { repository: { pullRequest: { reviewThreads: { nodes: Array.from({ length: s.threads }, () => ({ isResolved: false })), pageInfo: { hasNextPage: false, endCursor: null } } } } } });
      }
      return ok({
        data: {
          requested: {
            nodes: [
              {
                number: 7,
                title: "Add the tenant filter",
                url: PR_URL,
                isDraft: false,
                updatedAt: new Date().toISOString(),
                headRefOid: s.head,
                baseRefName: "dev",
                author: { login: s.author, __typename: "User" },
                reviews: { nodes: s.reviews.filter((r) => (r as { user?: { login?: string } }).user?.login === s.owner) },
              },
            ],
          },
        },
      });
    }
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  return { run, argv, s, writes: () => argv.filter((a) => a.includes("POST")) };
}

const approval: Verdict = { head: "head1", decision: "approved", reason: "nothing wrong", findings: [], earlier: [] };
const changes: Verdict = { head: "head1", decision: "changes", reason: "it breaks", findings: [{ path: "app/x.py", line: 2, what: "it drops the filter", fix: "keep it" }], earlier: [] };
const call = (over: Record<string, unknown> = {}) => ({
  repo: "acme/app",
  number: 7,
  login: "owner",
  head: "head1",
  repos: ["acme/app"],
  decision: "approved" as const,
  verdict: approval,
  kind: "new" as const,
  earlier: null,
  maxLines: 800,
  dryRun: false,
  ...over,
});

// --- reads ---------------------------------------------------------------------------------------------------------------------

test("one pull request's facts: the direct request, the owner's reviews, threads, checks and the whole diff", async () => {
  const gh = fakeGh({ reviews: [revision({ id: 4, state: "CHANGES_REQUESTED", commit_id: "older" }), revision({ id: 5, state: "COMMENTED", commit_id: "head1", body: "note" })] });
  const facts = await makePrInboxGitHub(gh.run).inspect({ repo: "acme/app", number: 7, login: "owner" });
  assert.equal(facts.requested, true);
  assert.equal(facts.evidenceComplete, true);
  assert.equal(facts.requiredChecks, "pass");
  assert.equal(facts.threads, 0);
  assert.equal(facts.diff.complete, true);
  assert.equal(facts.diff.changedLines, 3);
  assert.deepEqual(facts.diff.files, ["app/x.py"]);
  assert.deepEqual(facts.ownerReviews.map((r) => [r.id, r.state, r.commit]), [[4, "CHANGES_REQUESTED", "older"], [5, "COMMENTED", "head1"]]);
  assert.deepEqual(gh.s.reviews, gh.s.reviews, "no write");
  assert.deepEqual(gh.writes(), []);
});

test("a team request alone is not a request for the owner; a cut diff is never whole", async () => {
  const gh = fakeGh({ requested: false, changedFiles: 5 });
  const facts = await makePrInboxGitHub(gh.run).inspect({ repo: "acme/app", number: 7, login: "owner" });
  assert.equal(facts.requested, false, "teams do not count");
  assert.equal(facts.diff.complete, false, "fewer files in the diff than GitHub says changed");
});

test("discovery is one scoped search per configured repository, and a bad answer is an error", async () => {
  const gh = fakeGh();
  const prs = await makePrInboxGitHub(gh.run).discover({ repos: ["acme/app", "acme/api"], login: "owner" });
  assert.equal(prs.length, 2, "each repository answers");
  const searches = gh.argv.filter((a) => a.some((x) => x.startsWith("q=")));
  assert.equal(searches.length, 2);
  assert.ok(searches.every((a) => a.includes("q=repo:acme/app is:pr is:open archived:false user-review-requested:owner") || a.includes("q=repo:acme/api is:pr is:open archived:false user-review-requested:owner")));
  const broken = makePrInboxGitHub(async () => ({ stdout: "<html>", stderr: "", code: 0 }));
  await assert.rejects(() => broken.discover({ repos: ["acme/app"], login: "owner" }), /expected shape/);
  await assert.rejects(() => broken.inspect({ repo: "acme/app", number: 7, login: "owner" }), /not JSON/);
});

// --- the write -----------------------------------------------------------------------------------------------------------------

test("a dry run rechecks everything and posts nothing", async () => {
  const gh = fakeGh();
  const r = await makePrInboxGitHub(gh.run).submit(call({ dryRun: true }));
  assert.equal(r.outcome, "dry_run");
  assert.deepEqual(gh.writes(), [], "gh ran no write");
});

test("a live approval is one review, pinned to the head, with no body", async () => {
  const gh = fakeGh();
  const r = await makePrInboxGitHub(gh.run).submit(call());
  assert.equal(r.outcome, "posted");
  assert.equal(r.reviewId, 99);
  const writes = gh.writes();
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0]!.slice(0, 3), ["api", "--method", "POST"]);
  assert.ok(writes[0]!.includes("repos/acme/app/pulls/7/reviews"));
  assert.ok(writes[0]!.includes("commit_id=head1"), "pinned to the commit that was read");
  assert.ok(writes[0]!.includes("event=APPROVE"));
  assert.ok(!writes[0]!.some((a) => a.startsWith("body=")), "an approval carries no body");
});

test("a change request's text is built by the writer from the validated findings; the call carries none", async () => {
  const gh = fakeGh();
  const r = await makePrInboxGitHub(gh.run).submit(call({ decision: "changes", verdict: changes }));
  assert.equal(r.outcome, "posted");
  const w = gh.writes()[0]!;
  assert.ok(w.includes("event=REQUEST_CHANGES"));
  assert.ok(w.includes("body=- app/x.py:2 — it drops the filter Suggested fix: keep it"), "only the findings, as bullets");
});

test("an approval is never given a body, whatever the verdict's findings say", async () => {
  const gh = fakeGh();
  const r = await makePrInboxGitHub(gh.run).submit(call({ decision: "approved", verdict: { ...approval, findings: changes.findings } }));
  assert.equal(r.outcome, "refused", "an approval carrying findings is refused before any write");
  assert.deepEqual(gh.writes(), []);
});

test("the writer refuses another identity, another repository, a moved head or a head the owner already reviewed", async () => {
  const other = fakeGh({ owner: "mallory" });
  assert.equal((await makePrInboxGitHub(other.run).submit(call())).outcome, "refused");
  assert.match((await makePrInboxGitHub(other.run).submit(call())).note, /login is not the configured owner/);
  assert.deepEqual(other.writes(), []);

  const unconfigured = fakeGh();
  assert.equal((await makePrInboxGitHub(unconfigured.run).submit(call({ repos: ["acme/other"] }))).outcome, "refused");
  assert.deepEqual(unconfigured.writes(), []);

  const moved = fakeGh({ head: "head2" });
  const r = await makePrInboxGitHub(moved.run).submit(call());
  assert.equal(r.outcome, "refused");
  assert.match(r.note, /head moved/);
  assert.deepEqual(moved.writes(), []);

  const reviewed = fakeGh({ reviews: [revision({ state: "APPROVED", commit_id: "head1" })] });
  const r2 = await makePrInboxGitHub(reviewed.run).submit(call());
  assert.equal(r2.outcome, "refused");
  assert.match(r2.note, /already reviewed this head/);
  assert.deepEqual(reviewed.writes(), []);

  const unrequested = fakeGh({ requested: false });
  assert.match((await makePrInboxGitHub(unrequested.run).submit(call())).note, /no current review request/);
  assert.deepEqual(unrequested.writes(), []);
});

test("the writer refuses a partial diff, an over-cap diff and a sensitive one", async () => {
  const partial = fakeGh({ changedFiles: 9 });
  assert.match((await makePrInboxGitHub(partial.run).submit(call())).note, /diff was not read whole/);
  assert.deepEqual(partial.writes(), []);

  const cap = fakeGh({ diff: ["diff --git a/app/x.py b/app/x.py", "--- a/app/x.py", "+++ b/app/x.py", ...Array.from({ length: 900 }, (_, i) => `+line ${i}`)].join("\n") });
  assert.match((await makePrInboxGitHub(cap.run).submit(call({ maxLines: 800 }))).note, /cap 800/);
  assert.deepEqual(cap.writes(), []);

  const sensitive = fakeGh({ diff: ["diff --git a/db/migrations/001.sql b/db/migrations/001.sql", "--- a/db/migrations/001.sql", "+++ b/db/migrations/001.sql", "+alter table t add column c int"].join("\n") });
  assert.match((await makePrInboxGitHub(sensitive.run).submit(call())).note, /sensitive files/);
  assert.deepEqual(sensitive.writes(), []);
});

test("a mergeability GitHub has not computed stays unknown, whatever its neighbour says, and refuses the approval", async () => {
  const gh = fakeGh({ mergeable: null, mergeableState: "clean" });
  const facts = await makePrInboxGitHub(gh.run).inspect({ repo: "acme/app", number: 7, login: "owner" });
  assert.equal(facts.mergeState, "UNKNOWN");
  const r = await makePrInboxGitHub(gh.run).submit(call());
  assert.equal(r.outcome, "refused");
  assert.match(r.note, /merge state unknown/);
  assert.equal(r.transient, true, "GitHub may still compute it");
  assert.deepEqual(gh.writes(), []);
});

test("an under-cap diff whose evidence block would be cut is never approved, and does not retry", async () => {
  const gh = fakeGh({ diff: ["diff --git a/app/x.py b/app/x.py", "--- a/app/x.py", "+++ b/app/x.py", `+${"x".repeat(70_000)}`].join("\n") });
  const r = await makePrInboxGitHub(gh.run).submit(call());
  assert.equal(r.outcome, "refused");
  assert.match(r.note, /the evidence given to the reviewer was cut/);
  assert.equal(r.transient, false, "a cut evidence block does not change with time");
  assert.deepEqual(gh.writes(), []);
});

test("a pending-check refusal is transient; a head that moved is final", async () => {
  const pending = fakeGh({ checks: "pending" });
  const pr = await makePrInboxGitHub(pending.run).submit(call());
  assert.equal(pr.outcome, "refused");
  assert.match(pr.note, /required checks: pending/);
  assert.equal(pr.transient, true);
  assert.deepEqual(pending.writes(), []);

  const moved = fakeGh({ head: "head2" });
  const mr = await makePrInboxGitHub(moved.run).submit(call());
  assert.equal(mr.transient, false);
});

test("an uncertain write is reconciled by GitHub's review list, and never repeated", async () => {
  const recovered = fakeGh();
  // The write lands on GitHub, but its answer never arrives.
  recovered.s.post = () => {
    recovered.s.reviews = [revision({ id: 77, state: "APPROVED", commit_id: "head1" })];
    return fail("gateway timeout after the request was sent");
  };
  const r = await makePrInboxGitHub(recovered.run).submit(call());
  assert.equal(r.outcome, "posted");
  assert.equal(r.reviewId, 77);
  assert.equal(recovered.writes().length, 1, "one write, never a second");
});

test("a definite rejection with no matching review is refused; an unreadable list is unknown", async () => {
  const rejected = fakeGh();
  rejected.s.post = () => fail("HTTP 422 Unprocessable Entity");
  const r = await makePrInboxGitHub(rejected.run).submit(call());
  assert.equal(r.outcome, "refused");
  assert.match(r.note, /GitHub rejected the review/);

  const unclear = fakeGh({ reviewsFail: "afterPost" });
  unclear.s.post = () => fail("connection reset");
  const u = await makePrInboxGitHub(unclear.run).submit(call());
  assert.equal(u.outcome, "unknown");
  assert.match(u.note, /could not be read/);
});

test("the one write's argument list is built from checked values only", async () => {
  const args = prInboxArgs.review("acme/app", 7, { head: "abc123", decision: "approved", body: "" });
  assert.ok(!args.some((a) => a.includes(";") || a.includes("&&")), "no shell text");
  assert.throws(() => prInboxArgs.review("acme", 7, { head: "abc", decision: "approved", body: "" }));
  assert.throws(() => prInboxArgs.review("acme/app", 0, { head: "abc", decision: "approved", body: "" }));
});

test("a fact carries no verdict and no write: a reviewer cannot smuggle a decision into the read", async () => {
  const gh = fakeGh();
  const facts: Facts = await makePrInboxGitHub(gh.run).inspect({ repo: "acme/app", number: 7, login: "owner" });
  assert.ok(!("decision" in facts));
  assert.ok(!("body" in facts));
  assert.deepEqual(gh.writes(), []);
});
