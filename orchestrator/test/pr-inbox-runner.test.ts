import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../core/db.ts";
import { PR_INBOX_STATUS_ENTRIES_MAX, PR_INBOX_UNSEEN_MS, type Entry, type InboxConfig, type InboxPage, type InboxPr, type SeenHead } from "../core/pr-inbox.ts";
import { PrInboxRunner, type PrInboxPorts } from "../pr-inbox/runner.ts";
import { PrInboxStore } from "../pr-inbox/store.ts";

const H1 = "a".repeat(40);
const H2 = "b".repeat(40);
const T0 = Date.UTC(2026, 11, 17, 12, 0); // Thursday 12:00 UTC, inside the default hours
const MIN = 60_000;

function cfg(over: Partial<InboxConfig> = {}): InboxConfig {
  return { enabled: true, minutes: 15, hours: "8-19", timezone: "UTC", repos: ["acme/app"], owner: "owner", hostId: "", route: "cos", graceMs: 30 * MIN, ...over };
}
const pr = (n: number, over: Partial<InboxPr> = {}): InboxPr => ({ repo: "acme/app", number: n, title: `title ${n}`, updatedAt: T0 - 1000, head: H1, author: "someone", authorIsBot: false, ownerReviewed: false, ...over });
const page = (repo: string, prs: InboxPr[], hasNextPage = false, endCursor: string | null = null): InboxPage => ({ repo, prs, hasNextPage, endCursor, unreadable: 0 });

function rig(over: Partial<InboxConfig> = {}) {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  const store = new PrInboxStore(db);
  let now = T0;
  const config = cfg(over);
  const pages: Record<string, InboxPage[]> = {};
  const confirms: Record<string, "open" | "closed" | "merged" | "removed" | "fail" | "moved"> = {};
  const handed: { line: string; key: string }[] = [];
  const reads: string[] = [];
  const logs: string[] = [];
  let routeLive = true;
  let identity = "owner";
  let seenRecords: SeenHead[] = [];
  let seenFails = false;
  let reached: string | null = null;
  let published = 0;
  let onRead = (_read: string): void => {};
  const read = (what: string) => {
    reads.push(what);
    onRead(what);
  };
  const failing: Record<string, string> = {};
  const ports: PrInboxPorts = {
    now: () => now,
    config: () => config,
    identity: async () => {
      read("identity");
      return identity;
    },
    page: async (a) => {
      read(`page ${a.repo} ${a.after ?? ""}`);
      if (failing[a.repo]) throw new Error(failing[a.repo]!);
      const list = pages[a.repo] ?? [];
      const i = a.after === null ? 0 : list.findIndex((p) => p.endCursor === a.after) + 1;
      const p = list[i];
      if (p === undefined) throw new Error("HTTP 500: server error");
      return p;
    },
    confirm: async (a) => {
      read(`confirm ${a.repo}#${a.number}`);
      const c = confirms[`${a.repo}#${a.number}`] ?? "open";
      if (c === "fail") throw new Error("HTTP 502 bad gateway");
      if (c === "closed") return { kind: "gone", why: "closed" };
      if (c === "merged") return { kind: "gone", why: "merged" };
      if (c === "removed") return { kind: "gone", why: "request removed" };
      return { kind: "present", head: c === "moved" ? H2 : H1 };
    },
    handoff: async (e, line, key) => {
      if (!routeLive) return null;
      handed.push({ line, key });
      return reached ?? config.route;
    },
    seen: () => {
      if (seenFails) throw new Error("the review records could not be read");
      return seenRecords;
    },
    changed: () => void published++,
    log: (m) => logs.push(m),
  };
  const runner = new PrInboxRunner(store, ports);
  return {
    runner, store, handed, reads, logs, config,
    setPages: (repo: string, ...p: InboxPage[]) => void (pages[repo] = p),
    setConfirm: (repo: string, n: number, c: typeof confirms[string]) => void (confirms[`${repo}#${n}`] = c),
    advance: (ms: number) => void (now += ms),
    setRouteLive: (v: boolean) => void (routeLive = v),
    fail: (repo: string, why: string) => void (failing[repo] = why),
    setIdentity: (v: string) => void (identity = v),
    setSeen: (records: SeenHead[]) => void (seenRecords = records),
    setReached: (v: string) => void (reached = v),
    onRead: (f: (read: string) => void) => void (onRead = f),
    published: () => published,
    setSeenFails: (v: boolean) => void (seenFails = v),
    restart: () => new PrInboxRunner(new PrInboxStore(db), ports),
    now: () => now,
  };
}
const key = (repo: string, n: number) => `${repo}#${n}`;

test("off by default: an inbox that is not enabled reads nothing, hands nothing on and changes no state", async () => {
  const r = rig({ enabled: false });
  await r.runner.run(new AbortController().signal);
  assert.deepEqual(r.reads, []);
  assert.equal(r.handed.length, 0);
  assert.equal(r.store.get().lastRunAt, 0);
});

test("a request found in the search becomes an entry at its head; inside its grace nothing is handed on and it counts as unseen", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  const e = r.store.get().entries[key("acme/app", 7)];
  assert.equal(e?.head, H1);
  assert.equal(e?.firstSeenAt, T0);
  assert.equal(r.handed.length, 0);
  assert.equal(r.runner.status(T0).unseen, 1);
  assert.equal(r.runner.status(T0).unseenOver4h, 0);
  assert.equal(r.store.get().lastRunAt, T0);
  assert.match(r.logs.at(-1)!, /1 unseen, 0 awaiting a review, 0 unseen for 4 h or more, 0 to hand off/);
  assert.ok(!r.logs.some((l) => l.includes("title 7") || l.includes("someone")), "no title or author in the log");
});

test("not due: the interval, the hours and a weekend each hold the pass with no read", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  assert.equal(r.reads.length, 2);
  r.advance(14 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.reads.length, 2, "inside the interval");
  r.advance(2 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.reads.length, 4);
  r.advance(Date.UTC(2026, 11, 17, 19, 0) - r.now()); // Thursday 19:00 UTC
  await r.runner.run(new AbortController().signal);
  assert.equal(r.reads.length, 4, "outside the hours");
  r.advance(Date.UTC(2026, 11, 19, 12, 0) - r.now());
  await r.runner.run(new AbortController().signal);
  assert.equal(r.reads.length, 4, "weekend");
  r.advance(Date.UTC(2026, 11, 20, 12, 0) - r.now());
  await r.runner.run(new AbortController().signal);
  assert.equal(r.reads.length, 4, "weekend");
});

test("past the grace a request is handed to the route once per head: not on a repeat, not after a restart, yes again at a new head", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  r.advance(30 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.handed.length, 1, "aged exactly the grace: handed on");
  assert.match(r.handed[0]!.line.split("\n")[1]!, /^\[pr-inbox\] review requested · acme\/app#7 at a{12} · https:\/\/github\.com\/acme\/app\/pull\/7$/);
  assert.equal(r.handed[0]!.key, `pr-inbox:handoff:acme/app#7:${H1}`);
  assert.equal(r.runner.status(T0 + 30 * MIN).unseen, 0, "a request that reached the route is no longer unseen");
  assert.equal(r.runner.status(T0 + 30 * MIN).awaiting, 1, "it is awaiting a review, still in the inbox");
  assert.equal(r.runner.status(T0 + 30 * MIN).entries[0]?.handoff?.to, "cos");
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  await r.restart().run(new AbortController().signal);
  assert.equal(r.handed.length, 1, "no second handoff at the same head, across a restart");
  r.setPages("acme/app", page("acme/app", [pr(7, { head: H2 })]));
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.handed.length, 1, "the new head waits its own grace");
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.firstSeenAt, T0 + 60 * MIN, "the age anchor starts again at the new head");
  r.advance(30 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.handed.length, 2);
  assert.equal(r.handed[1]!.key, `pr-inbox:handoff:acme/app#7:${H2}`);
});

test("an unavailable route hands nothing on: the request stays, waits for a live agent, counts as unseen and is never spawned for", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  r.setRouteLive(false);
  r.advance(45 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.handed.length, 0);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.handoff, null);
  assert.ok(r.logs.some((l) => /no live agent: acme\/app#7 was not handed off/.test(l)));
  assert.equal(r.runner.status(T0 + 45 * MIN).unseen, 1);
  r.setRouteLive(true);
  r.advance(15 * MIN);
  await r.restart().run(new AbortController().signal);
  assert.equal(r.handed.length, 1, "a live route receives it on the next pass");
  for (const k of Object.keys(r.runner)) assert.ok(!/spawn|submit|review/.test(k), `${k} is not a spawn or a write`);
});

test("a request the owner reviewed clears through the search itself; one that left the search clears only on GitHub's direct answer", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7), pr(8), pr(9)]));
  await r.runner.run(new AbortController().signal);
  assert.equal(Object.keys(r.store.get().entries).length, 3);
  r.setPages("acme/app", page("acme/app", [pr(7, { ownerReviewed: true }), pr(9)]));
  r.setConfirm("acme/app", 8, "removed");
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.deepEqual(Object.keys(r.store.get().entries), [key("acme/app", 9)]);
  assert.ok(r.reads.includes("confirm acme/app#8") && !r.reads.includes("confirm acme/app#7"), "a reviewed entry never needs a confirm read");
  r.setPages("acme/app", page("acme/app", []));
  r.setConfirm("acme/app", 9, "closed");
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.deepEqual(Object.keys(r.store.get().entries), []);
  assert.equal(r.runner.status(T0 + 30 * MIN).unseen, 0, "the backlog shrinks after the owner's action");
});

test("a failed confirm read is not evidence that a request vanished: the entry stays exactly as it was", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  r.setPages("acme/app", page("acme/app", []));
  r.setConfirm("acme/app", 7, "fail");
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.head, H1);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.firstSeenAt, T0);
  assert.equal(r.store.get().backoffUntil, T0 + 15 * MIN + 15 * MIN, "a failed read backs the watcher off");
});

test("a request still listed at a new head is a new request: the entry moves to the head and starts a new age", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  r.setPages("acme/app", page("acme/app", []));
  r.setConfirm("acme/app", 7, "moved");
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  const e = r.store.get().entries[key("acme/app", 7)];
  assert.equal(e?.head, H2);
  assert.equal(e?.firstSeenAt, T0 + 15 * MIN);
});

test("the search is followed page by page; an entry beyond the first page is found", async () => {
  const r = rig();
  const first = Array.from({ length: 30 }, (_, i) => pr(i + 1));
  r.setPages("acme/app", page("acme/app", first, true, "c1"), page("acme/app", [pr(31)], false, "c2"));
  await r.runner.run(new AbortController().signal);
  assert.equal(Object.keys(r.store.get().entries).length, 31);
  assert.deepEqual(r.reads.filter((x) => x.startsWith("page")), ["page acme/app ", "page acme/app c1"]);
});

test("an incomplete search keeps every entry: a page that fails after the first, an unreadable result, a cursor that does not advance or more pages than the bound", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7), pr(8)]));
  await r.runner.run(new AbortController().signal);
  r.setPages("acme/app", page("acme/app", [pr(8)], true, "c1"));
  r.setConfirm("acme/app", 7, "closed");
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.head, H1, "the search was not read whole: not proven gone");
  assert.equal(r.store.get().reads["acme/app"]?.status, "incomplete");
  assert.ok(!r.reads.includes("confirm acme/app#7"), "no confirm read on an incomplete search");
  assert.ok(r.store.get().backoffUntil > T0, "a failed page backs off");
  r.advance(60 * MIN);
  r.setPages("acme/app", page("acme/app", [pr(8)], true, "c1"), { ...page("acme/app", [pr(9)], false, "c2"), unreadable: 2 });
  await r.runner.run(new AbortController().signal);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.head, H1, "an unreadable result is not whole either");
  assert.equal(r.store.get().reads["acme/app"]?.status, "incomplete");
  r.advance(60 * MIN);
  r.setPages("acme/app", page("acme/app", [pr(8)], true, "c1"), page("acme/app", [pr(9)], true, "c1"));
  await r.runner.run(new AbortController().signal);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.head, H1);
  assert.equal(r.store.get().reads["acme/app"]?.status, "incomplete");
  r.advance(60 * MIN);
  r.setPages("acme/app", page("acme/app", [pr(8), pr(9)]));
  await r.runner.run(new AbortController().signal);
  assert.deepEqual(Object.keys(r.store.get().entries).map((k) => k).sort(), [key("acme/app", 8), key("acme/app", 9)].sort(), "9 was a real request on the unreadable page and stays listed");
  assert.equal(r.store.get().reads["acme/app"]?.status, "ok");
  assert.equal(r.store.get().backoffUntil, 0, "a whole read ends the backoff");
});

test("a repository whose search fails keeps its entries and does not stop the others", async () => {
  const r = rig({ repos: ["acme/app", "acme/api"] });
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  r.setPages("acme/api", page("acme/api", [pr(7, { repo: "acme/api" })]));
  await r.runner.run(new AbortController().signal);
  assert.equal(Object.keys(r.store.get().entries).length, 2, "the same number in two repositories is two entries");
  r.setPages("acme/api", page("acme/api", []));
  r.setConfirm("acme/api", 7, "removed");
  r.advance(15 * MIN);
  r.fail("acme/app", "HTTP 500: server error");
  await r.runner.run(new AbortController().signal);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.head, H1);
  assert.equal(r.store.get().reads["acme/app"]?.status, "failed");
  assert.equal(r.store.get().reads["acme/api"]?.status, "ok");
  assert.equal(r.store.get().entries[key("acme/api", 7)], undefined);
  assert.equal(r.store.get().backoffUntil, T0 + 15 * MIN + 15 * MIN);
});

test("a GitHub limit stops the pass where it is, keeps every entry and sets no backoff: the next pass reads again", async () => {
  const r = rig({ repos: ["acme/app", "acme/api"] });
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  r.setPages("acme/api", page("acme/api", [pr(7, { repo: "acme/api" })]));
  await r.runner.run(new AbortController().signal);
  r.fail("acme/app", "HTTP 403: rate limit exceeded");
  r.setPages("acme/api", page("acme/api", []));
  r.setConfirm("acme/api", 7, "removed");
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(Object.keys(r.store.get().entries).length, 2, "nothing was read whole, nothing cleared");
  assert.ok(!r.reads.slice(3).some((x) => x.startsWith("page acme/api")), "the pass stopped at the limit");
  assert.equal(r.store.get().backoffUntil, 0);
  assert.ok(r.logs.some((l) => l.includes("a GitHub limit stopped the pass")));
});

test("the machine's GitHub login is the owner's: another account reads no repository and changes no entry", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  r.setIdentity("someone-else");
  r.setPages("acme/app", page("acme/app", []));
  r.setConfirm("acme/app", 7, "removed");
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.head, H1);
  assert.deepEqual(r.reads.slice(2), ["identity"]);
  assert.ok(r.logs.some((l) => l.includes("not the configured owner")));
});

test("a repository removed from the settings is no longer watched: its entries go by the owner's choice, and stay otherwise", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  r.config.repos = ["acme/app"];
  r.advance(15 * MIN);
  r.setPages("acme/app", page("acme/app", []));
  r.setConfirm("acme/app", 7, "fail");
  await r.runner.run(new AbortController().signal);
  assert.ok(r.store.get().entries[key("acme/app", 7)], "a failed read never ages an entry out");
  r.config.repos = ["acme/api"];
  r.advance(60 * MIN);
  r.setPages("acme/api", page("acme/api", []));
  await r.runner.run(new AbortController().signal);
  assert.deepEqual(Object.keys(r.store.get().entries), []);
});

test("the status counts a request after four hours by its first-seen age, and keeps counting it across a restart until the owner acts", async () => {
  const r = rig({ route: "lead:web" });
  r.setRouteLive(false);
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  r.advance(PR_INBOX_UNSEEN_MS - MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.runner.status(T0 + PR_INBOX_UNSEEN_MS - MIN).unseenOver4h, 0);
  r.advance(MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.runner.status(T0 + PR_INBOX_UNSEEN_MS).unseenOver4h, 1, "four hours exactly: counted");
  assert.equal(r.runner.status(T0 + PR_INBOX_UNSEEN_MS).oldestFirstSeenAt, T0);
  assert.equal(r.runner.status(T0 + PR_INBOX_UNSEEN_MS).awaiting, 0, "never handed off: not awaiting");
  const fresh = r.restart();
  assert.equal(fresh.status(T0 + PR_INBOX_UNSEEN_MS).unseenOver4h, 1, "the count survives a restart");
  r.advance(3_600_000);
  await fresh.run(new AbortController().signal);
  assert.equal(fresh.status(T0 + PR_INBOX_UNSEEN_MS + 3_600_000).unseenOver4h, 1);
  r.setPages("acme/app", page("acme/app", [pr(7, { ownerReviewed: true })]));
  r.advance(15 * MIN);
  await r.restart().run(new AbortController().signal);
  assert.equal(r.store.get().entries[key("acme/app", 7)], undefined, "the owner's review at the head clears it");
  assert.equal(r.runner.status(T0 + PR_INBOX_UNSEEN_MS + 3_600_000).unseenOver4h, 0);
});

test("another route's exact-head review record suppresses the handoff before any GitHub review exists", async () => {
  const r = rig({ route: "lead:web" });
  r.setSeen([{ repo: "acme/app", number: 7, head: H1, at: T0 - 5 * MIN, source: "review record rr-1" }]);
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  r.advance(30 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.handed.length, 0, "the request was already seen another way: nothing is handed on");
  const e = r.store.get().entries[key("acme/app", 7)];
  assert.deepEqual(e?.seen, { at: T0 - 5 * MIN, source: "review record rr-1" }, "the evidence is kept on the entry");
  assert.equal(e?.handoff, null);
  const st = r.runner.status(T0 + 30 * MIN);
  assert.equal(st.unseen, 0);
  assert.equal(st.awaiting, 1, "awaiting a GitHub review, not unseen");
  assert.equal(st.entries[0]?.seen?.source, "review record rr-1");
  r.setSeen([]);
  r.advance(15 * MIN);
  await r.restart().run(new AbortController().signal);
  assert.equal(r.handed.length, 0, "the mark is durable: a restart hands nothing on");
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.seen?.source, "review record rr-1", "a mark once seen is kept");
});

test("only the exact head suppresses: a record with the pull request's link alone, or an older head, leaves the handoff due", async () => {
  const r = rig({ route: "lead:web" });
  r.setSeen([
    { repo: "acme/app", number: 7, head: H2, at: T0 - 5 * MIN, source: "review record rr-old" },
    { repo: "acme/app", number: 8, head: H1, at: T0 - 5 * MIN, source: "review record rr-other" },
  ]);
  r.setPages("acme/app", page("acme/app", [pr(7), pr(9)]));
  await r.runner.run(new AbortController().signal);
  r.advance(30 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.deepEqual(r.handed.map((h) => h.key), [`pr-inbox:handoff:acme/app#7:${H1}`, `pr-inbox:handoff:acme/app#9:${H1}`], "both requests were handed on: an older head and a bare link suppress nothing");
  assert.deepEqual(r.store.get().entries[key("acme/app", 7)]?.seen, null);
  r.setPages("acme/app", page("acme/app", [pr(7, { head: H2 }), pr(9)]));
  r.advance(45 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.deepEqual(r.store.get().entries[key("acme/app", 7)]?.seen, { at: T0 - 5 * MIN, source: "review record rr-old" });
  assert.equal(r.handed.length, 2, "the record for H2 now covers the renewed request at H2");
});

test("the same pull request number in two repositories is two requests: a record for one never suppresses the other", async () => {
  const r = rig({ repos: ["acme/app", "acme/api"], route: "lead:web" });
  r.setSeen([{ repo: "acme/app", number: 7, head: H1, at: T0 - 5 * MIN, source: "review record rr-1" }]);
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  r.setPages("acme/api", page("acme/api", [pr(7, { repo: "acme/api" })]));
  await r.runner.run(new AbortController().signal);
  r.advance(30 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.deepEqual(r.handed.map((h) => h.key), [`pr-inbox:handoff:acme/api#7:${H1}`], "only acme/api's request is handed on");
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.seen?.source, "review record rr-1");
  assert.equal(r.store.get().entries[key("acme/api", 7)]?.seen, null);
  assert.equal(r.runner.status(T0 + 30 * MIN).awaiting, 2, "one seen another way, one handed on");
  assert.equal(r.runner.status(T0 + 30 * MIN).unseen, 0);
});

test("no route set: nothing is handed on, the request stays unseen and due, and the log says why", async () => {
  const r = rig({ route: "" });
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  r.advance(45 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.handed.length, 0);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.handoff, null);
  assert.ok(r.logs.some((l) => /1 request\(s\) are past their grace but no handoff route is set/.test(l)));
  assert.equal(r.runner.status(T0 + 45 * MIN).unseen, 1, "no recipient is known: it is still unseen, and still counted");
  assert.equal(r.runner.status(T0 + 45 * MIN).awaiting, 0);
  r.config.route = "thread:web:1";
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.handed.length, 1);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.handoff?.to, "thread:web:1");
});

test("a failed read of the review records suppresses nothing and hands nothing on: the request waits, unseen, for the next pass", async () => {
  const r = rig({ route: "lead:web" });
  r.setSeen([{ repo: "acme/app", number: 7, head: H1, at: T0 - 5 * MIN, source: "review record rr-1" }]);
  r.setSeenFails(true);
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  r.advance(30 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.handed.length, 0, "nothing was handed on while the evidence could not be read");
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.seen, null, "and nothing was suppressed on a guess");
  assert.ok(r.logs.some((l) => l.includes("the review records could not be read")));
  assert.equal(r.runner.status(T0 + 30 * MIN).unseen, 1);
  r.setSeenFails(false);
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.handed.length, 0, "the record, read again, suppresses it");
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.seen?.source, "review record rr-1");
});

test("a partial search never re-opens a seen request and never suppresses a fresh one: the mark follows the exact head", async () => {
  const r = rig({ route: "lead:web" });
  r.setSeen([{ repo: "acme/app", number: 7, head: H1, at: T0 - 5 * MIN, source: "review record rr-1" }]);
  r.setPages("acme/app", page("acme/app", [pr(7), pr(8)]));
  await r.runner.run(new AbortController().signal);
  r.setPages("acme/app", page("acme/app", [pr(7)], true, "c1"));
  r.advance(15 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.seen?.source, "review record rr-1", "still seen");
  assert.equal(r.store.get().entries[key("acme/app", 8)]?.seen, null);
  assert.equal(r.store.get().reads["acme/app"]?.status, "incomplete");
  assert.equal(r.handed.length, 0, "inside its grace and nothing proven gone");
  r.advance(30 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.deepEqual(r.handed.map((h) => h.key), [`pr-inbox:handoff:acme/app#8:${H1}`], "only the request nobody saw is handed on");
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.seen?.source, "review record rr-1");
});

test("the status list is bounded while its counts stay exact, so one read cannot grow with the backlog", async () => {
  const r = rig({ route: "lead:web" });
  r.setRouteLive(false);
  const many = Array.from({ length: PR_INBOX_STATUS_ENTRIES_MAX + 5 }, (_, i) => pr(i + 1));
  r.setPages("acme/app", page("acme/app", many));
  await r.runner.run(new AbortController().signal);
  r.advance(30 * MIN);
  await r.runner.run(new AbortController().signal);
  const st = r.runner.status(T0 + 30 * MIN);
  assert.equal(st.entriesTotal, PR_INBOX_STATUS_ENTRIES_MAX + 5);
  assert.equal(st.entries.length, PR_INBOX_STATUS_ENTRIES_MAX);
  assert.equal(st.unseen, PR_INBOX_STATUS_ENTRIES_MAX + 5, "the count covers every request, not just the listed ones");
  assert.deepEqual(st.entries.slice(0, 2).map((e) => e.number), [1, 2], "oldest first");
});

test("two runners on one store: the lease keeps one pass at a time", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await Promise.all([r.runner.run(new AbortController().signal), r.restart().run(new AbortController().signal)]);
  assert.equal(r.reads.filter((x) => x === "identity").length, 1);
});

test("turned off in the middle of a pass: no further read, no handoff and no write to the kept state", async () => {
  for (const during of ["identity", "page acme/app ", "page acme/api ", "confirm acme/app#9"]) {
    const r = rig({ repos: ["acme/app", "acme/api"], graceMs: 0 });
    r.setPages("acme/app", page("acme/app", [pr(7), pr(9)]));
    r.setPages("acme/api", page("acme/api", []));
    await r.runner.run(new AbortController().signal);
    r.setPages("acme/app", page("acme/app", [pr(8)]));
    r.setConfirm("acme/app", 9, "closed");
    r.advance(16 * MIN);
    r.reads.length = 0;
    const [handed, off] = [r.handed.length, new AbortController()];
    let kept = "";
    r.onRead((read) => {
      if (read !== during) return;
      off.abort();
      kept = JSON.stringify(r.store.get());
    });
    await r.runner.run(off.signal);
    assert.equal(r.reads.at(-1), during, `the pass read on after ${during}`);
    assert.equal(r.handed.length, handed);
    assert.equal(JSON.stringify(r.store.get()), kept, `state written after ${during}`);
  }
});

test("a handoff records the agent it reached, not the route the pass started with", async () => {
  const r = rig({ graceMs: 0 });
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  r.setReached("lead:web");
  await r.runner.run(new AbortController().signal);
  assert.equal(r.store.get().entries[key("acme/app", 7)]?.handoff?.to, "lead:web");
});

test("a tick that is not due takes no lease and publishes nothing", async () => {
  const r = rig();
  r.setPages("acme/app", page("acme/app", [pr(7)]));
  await r.runner.run(new AbortController().signal);
  assert.equal(r.published(), 1);
  let claims = 0;
  const claim = r.store.claim.bind(r.store);
  r.store.claim = (...a) => (claims++, claim(...a));
  r.advance(MIN);
  await r.runner.run(new AbortController().signal);
  assert.deepEqual([claims, r.published()], [0, 1]);
});

test("a repository taken out of the settings leaves no read status behind", async () => {
  const r = rig({ repos: ["acme/app", "acme/api"] });
  r.setPages("acme/app", page("acme/app", []));
  r.fail("acme/api", "HTTP 500");
  await r.runner.run(new AbortController().signal);
  r.config.repos = ["acme/app"];
  r.advance(60 * MIN);
  await r.runner.run(new AbortController().signal);
  assert.deepEqual(Object.keys(r.store.get().reads), ["acme/app"]);
});
