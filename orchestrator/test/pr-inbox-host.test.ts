// The review request inbox's host handlers against a fake gh: the three fixed reads, a search that follows its own
// cursors, the confirm read, and the promise that no argument list the host can build writes to GitHub.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { makePrInboxGitHub, prInboxHandlers, type Run } from "../pr-inbox/host.ts";
import { prInboxHostDefs } from "../pr-inbox/host-contract.ts";
import { prInboxArgs } from "../core/pr-inbox.ts";

const H1 = "a".repeat(40);
const H2 = "b".repeat(40);
const ok = (v: unknown) => ({ stdout: JSON.stringify(v), stderr: "", code: 0 });
const searchPage = (nodes: unknown[], info: unknown = { hasNextPage: false, endCursor: null }) => ok({ data: { requested: { nodes, pageInfo: info } } });
const node = (n: number, head = H1) => ({ number: n, title: `t${n}`, updatedAt: "2026-12-17T12:00:00Z", headRefOid: head, author: { login: "someone", __typename: "User" }, reviews: { nodes: [] } });

/** A fake gh that records every argument list and answers from a table. */
type Answer = { stdout: string; stderr: string; code: number };
function fakeGh(answer: (args: string[]) => Answer | undefined) {
  const argv: string[][] = [];
  const run: Run = async (args) => {
    argv.push(args);
    const r = answer(args);
    if (r === undefined) throw new Error(`unexpected gh ${args.join(" ")}`);
    return r;
  };
  return { argv, run, gh: makePrInboxGitHub(run) };
}

test("the host exposes exactly three reads and nothing that could write or spawn", () => {
  assert.deepEqual(Object.keys(prInboxHostDefs).sort(), ["prInbox.discover", "prInbox.identity", "prInbox.requested"]);
  assert.deepEqual(Object.keys(prInboxHandlers).sort(), ["prInbox.discover", "prInbox.identity", "prInbox.requested"]);
  for (const m of Object.values(prInboxHostDefs)) assert.ok(m.experimental_retryable, "a read may be retried");
  const src = readFileSync(new URL("../pr-inbox/host.ts", import.meta.url), "utf8");
  assert.ok(!/"POST"|--method", "(?!GET)|mutation|threads|spawn|sdk\./.test(src), "no write, no spawn in the host");
});

test("identity is the machine's own login; every argument list is a fixed GET or a query built from checked values", async () => {
  const { argv, gh } = fakeGh((a) => (a[3] === "user" ? ok({ login: "owner", type: "User" }) : undefined));
  assert.equal(await gh.identity(), "owner");
  assert.deepEqual(argv[0], ["api", "--method", "GET", "user"]);
  assert.deepEqual(prInboxArgs.user(), argv[0]);
});

test("discovery follows the search's own cursor to the next page, and stops when GitHub says there is no more", async () => {
  const f = fakeGh((a) => {
    if (a[3] === "user") return ok({ login: "owner" });
    const after = a.find((x) => x.startsWith("after="))!.slice(6);
    if (after === "") return searchPage([node(7), node(8)], { hasNextPage: true, endCursor: "Y3Vyc29yMQ" });
    if (after === "Y3Vyc29yMQ") return searchPage([node(9, H2)], { hasNextPage: false, endCursor: "Y3Vyc29yMg" });
    return undefined;
  });
  const p1 = await f.gh.discover({ repo: "acme/app", login: "owner", after: null });
  assert.equal(p1.hasNextPage, true);
  assert.equal(p1.endCursor, "Y3Vyc29yMQ");
  assert.deepEqual(p1.prs.map((p) => p.number), [7, 8]);
  const p2 = await f.gh.discover({ repo: "acme/app", login: "owner", after: p1.endCursor });
  assert.equal(p2.hasNextPage, false);
  assert.equal(p2.prs[0]?.head, H2);
  const queries = f.argv.filter((a) => a[1] === "graphql");
  assert.equal(queries.length, 2);
  assert.deepEqual(queries[0]!.filter((x) => x !== "-f").slice(3), ["q=repo:acme/app is:pr is:open archived:false user-review-requested:owner", "login=owner", "after="], "the first page passes an empty cursor");
  assert.equal(queries[1]!.at(-1), "after=Y3Vyc29yMQ", "the cursor is the page's own endCursor");
  assert.ok(queries.every((a) => a[3]!.startsWith("query=") && !/mutation/.test(a[3]!)), "only queries");
});

test("a page that fails, is not JSON, carries errors or has no page info is an error, never an empty page", async () => {
  const bad = (stdout: string) => fakeGh((a) => (a[3] === "user" ? ok({ login: "owner" }) : { stdout, stderr: "", code: 0 }));
  for (const out of ["nope", JSON.stringify({ data: { requested: { nodes: [] } } }), JSON.stringify({ errors: [{ message: "x" }], data: { requested: { nodes: [], pageInfo: { hasNextPage: false } } } }), JSON.stringify({ data: { requested: { nodes: {}, pageInfo: { hasNextPage: false } } } })]) {
    await assert.rejects(bad(out).gh.discover({ repo: "acme/app", login: "owner", after: null }), /not the expected shape|not JSON/);
  }
  const failed = fakeGh((a) => (a[3] === "user" ? ok({ login: "owner" }) : { stdout: "", stderr: "HTTP 403: rate limit", code: 1 }));
  await assert.rejects(failed.gh.discover({ repo: "acme/app", login: "owner", after: null }), /GitHub read failed for acme\/app: HTTP 403: rate limit/);
  const shape = fakeGh((a) => (a[3] === "user" ? ok({ login: "owner" }) : searchPage([node(7, "not-a-sha"), node(8)])));
  const p = await shape.gh.discover({ repo: "acme/app", login: "owner", after: null });
  assert.deepEqual(p.unreadable, 1, "an unreadable result makes the page set incomplete, by count");
  assert.deepEqual(p.prs.map((x) => x.number), [8]);
  const cursor = fakeGh((a) => (a[3] === "user" ? ok({ login: "owner" }) : searchPage([node(7)], { hasNextPage: true, endCursor: "bad cursor" })));
  await assert.rejects(cursor.gh.discover({ repo: "acme/app", login: "owner", after: "bad cursor" }), /not a cursor/);
});

test("the confirm read says whether the pull request is open and the owner still asked; it reads, and nothing else", async () => {
  const f = fakeGh((a) => {
    const path = a.find((x) => x.startsWith("repos/"))!;
    if (path === "repos/acme/app/pulls/7") return ok({ state: "open", merged: false, draft: false, head: { sha: H2 } });
    if (path === "repos/acme/app/pulls/7/requested_reviewers") return ok({ users: [{ login: "owner", type: "User" }], teams: [{ slug: "maintainers" }] });
    return undefined;
  });
  assert.deepEqual(await f.gh.requested({ repo: "acme/app", number: 7, login: "Owner" }), { state: "open", head: H2, requested: true });
  assert.deepEqual(f.argv.map((a) => a.slice(0, 4)), [
    ["api", "--method", "GET", "repos/acme/app/pulls/7"],
    ["api", "--method", "GET", "repos/acme/app/pulls/7/requested_reviewers"],
  ]);
  const merged = fakeGh((a) => (a[3] === "repos/acme/app/pulls/7" ? ok({ state: "closed", merged: true, draft: false, head: { sha: H1 } }) : ok({ users: [], teams: [] })));
  assert.deepEqual(await merged.gh.requested({ repo: "acme/app", number: 7, login: "owner" }), { state: "merged", head: H1, requested: false });
  const team = fakeGh((a) => (a[3] === "repos/acme/app/pulls/7" ? ok({ state: "open", merged: false, draft: true, head: { sha: H1 } }) : ok({ users: [], teams: [{ slug: "maintainers" }] })));
  assert.deepEqual(await team.gh.requested({ repo: "acme/app", number: 7, login: "owner" }), { state: "open", head: H1, requested: false }, "a team request alone does not name the owner");
  const off = fakeGh((a) => ({ stdout: "", stderr: "HTTP 502", code: 1 }));
  await assert.rejects(off.gh.requested({ repo: "acme/app", number: 7, login: "owner" }), /GitHub read failed: HTTP 502/);
  for (const a of [...f.argv, ...merged.argv, ...team.argv, ...off.argv]) {
    assert.ok(a[1] === "--method" && a[2] === "GET", a.join(" "));
    assert.ok(!a.includes("POST") && !a.some((x) => /event=|commit_id/.test(x)));
  }
});

test("gh is run without a shell, with prompts off, and a stderr token is redacted", async () => {
  const src = readFileSync(new URL("../pr-inbox/host.ts", import.meta.url), "utf8");
  assert.ok(src.includes("execFile(") && src.includes("GH_PROMPT_DISABLED") && src.includes("[redacted]"));
  assert.ok(!src.includes("shell: true") && !/exec\(/.test(src));
});
