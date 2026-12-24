import assert from "node:assert/strict";
import { test } from "node:test";
import { project } from "./fixtures/drilldown.ts";
import { linkedPulls, pullLabel } from "../app/project-links.ts";
import { projectMatcher, projectTags, pendingTurns, poolError, reconcileTurns } from "../app/visual-updates.ts";

const pr = (repo: string, number: number, state = "open") => ({
  number,
  url: "https://github.com/" + repo + "/pull/" + number,
  state,
  checks: null,
  review: null,
  attention: null,
});
const handoff = (pr: string) => ({ pr, owner: "sample", thread: "t", note: null, at: 100 });
const sample = {
  ...project,
  slug: "indexing-proactive",
  name: "Proactive Indexing — ABC-1979",
  prs: [pr("org/repo", 23, "closed"), pr("org/repo", 14, "draft"), pr("org/repo", 12)],
  handedOff: [handoff("https://github.com/Org/Repo/pull/14/files"), handoff("https://github.com/Org/Tools/pull/23"), handoff("unknown")],
};
const review = { ...project, slug: "pr-reviews-patty", name: "PR Reviews — Patty", prs: [pr("org/other", 23)] };
test("linked counts deduplicate handoffs by repository and number and keep actionable links first", () => {
  assert.equal(pullLabel(sample).label, "4 PRs");
  assert.deepEqual(
    linkedPulls(sample).map((x) => [x.number, x.state]),
    [
      [12, "open"],
      [14, "draft"],
      [23, "handed off"],
      [23, "closed"],
    ],
  );
  assert.equal(pullLabel({ ...sample, prs: [], handedOff: [] }).label, "0 PRs");
  assert.equal(pullLabel({ ...sample, prs: undefined, handedOff: [] }).label, "PRs —");
});
test("never open invalid PR targets or trust an embedded mismatch", () => {
  for (const bad of [
    "https://github.com.bad.example/org/repo/pull/12",
    "https://github.com/org/repo/pull/77",
    "javascript:alert(1)",
    "https://someone@github.com/org/repo/pull/12",
  ]) {
    const links = linkedPulls({ ...sample, prs: [{ ...pr("org/repo", 12), url: bad }], handedOff: [] });
    assert.equal(links[0].url, "");
  }
});
test("unqualified numbers need a unique owner, repository links resolve collisions", () => {
  const projects = [sample, review];
  assert.deepEqual(projectTags("PR #23", projects), []);
  assert.deepEqual(projectTags("PR #14 and PR 12", projects), [sample.slug]);
  assert.deepEqual(projectTags("org/Other#23", projects), [review.slug]);
  assert.deepEqual(projectTags("See https://github.com/Org/Repo/pull/23/files", projects), [sample.slug]);
  assert.deepEqual(projectTags("See org/unknown#12", projects), []);
});
test("greetings, code, generic words and explicit tags do not create stray chips", () => {
  const projects = [sample, review, { ...project, slug: "model-tracker", name: "Model tracker" }];
  assert.deepEqual(projectTags("Hi Patty, which model? `#12`", projects), []);
  assert.deepEqual(projectTags("PR Reviews and Indexing (ABC-1979)", projects), [sample.slug, review.slug]);
  assert.deepEqual(projectTags('Indexing PR #14\n::orch-project{project="indexing-proactive"}', projects), []);
  assert.deepEqual(projectMatcher(projects)('::orch-project{project="indexing-proactive"}', true), [sample.slug]);
  assert.deepEqual(projectTags("Code\n```\nPR #14 and Indexing", projects), []);
  assert.deepEqual(projectTags("Indexing", [sample, { ...sample, slug: "indexing-other" }]), []);
});
test("pool failures never satisfy a waiting request and unrelated messages stay visible", () => {
  const user = { id: "q", role: "user", initiator: "user", createdAt: 12, text: "Any update?", turnId: "t" };
  const failure = {
    ...user,
    id: "a",
    role: "assistant",
    text: "API Error: Request rejected (429) · No Account Pooler account is currently eligible.",
  };
  assert(poolError(failure.text));
  assert(!poolError("Provider rate limit reached"));
  assert(!poolError(failure.text + " Recovery steps follow."));
  assert.equal(pendingTurns([user, failure], "kite").length, 1);
  const waiting = reconcileTurns([], [user], "kite");
  assert.equal(reconcileTurns(waiting, [failure], "kite").length, 1);
  assert.equal(reconcileTurns(waiting, [{ ...failure, text: "It is ready." }], "kite").length, 0);
});
