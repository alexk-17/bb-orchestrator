// The review inbox's server side (2026-12-17): the settings' defaults, the service that only asks the runner whether a
// pass is due, the reviewer that must be restricted, and the one GitHub write. Everything runs against a fake bb host
// whose machine is a fake gh, so "nothing was posted" is asserted on the argument lists gh would have run, and "nothing
// was started" on every thread bb was asked for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { migrate } from "../core/db.ts";
import { configOf, registerPrInbox, type PrInboxSettings } from "../pr-inbox/server.ts";
import { makePrInboxGitHub, type Run } from "../pr-inbox/host.ts";
import { PR_INBOX_MODEL_DEFAULT } from "../core/pr-inbox.ts";

const now = Date.UTC(2026, 11, 17, 12, 0); // Thursday 12:00 UTC, inside 8-19
const PR_URL = "https://github.com/acme/app/pull/7";
const DIFF = ["diff --git a/app/x.py b/app/x.py", "--- a/app/x.py", "+++ b/app/x.py", "@@ -1 +1,2 @@", "-a", "+b"].join("\n");
const ok = (v: unknown) => ({ stdout: JSON.stringify(v), stderr: "", code: 0 });
const machine = { id: "m1", name: "dev box", type: "persistent", lifecycle: { phase: "active" }, status: "connected" };
const configured: PrInboxSettings = {
  prInboxEnabled: true,
  prInboxRepos: "acme/app",
  prInboxOwner: "owner",
  prInboxProjectId: "proj",
  prInboxTimezone: "UTC",
  prInboxHours: "8-19",
  prInboxDryRun: true,
};

function fakeGh(opts: { diff?: string } = {}) {
  const argv: string[][] = [];
  const run: Run = async (args) => {
    argv.push(args);
    const path = args.find((a) => a.startsWith("repos/"));
    if (path === "repos/acme/app/pulls/7" && args.includes("Accept: application/vnd.github.diff")) return { stdout: opts.diff ?? DIFF, stderr: "", code: 0 };
    if (path === "repos/acme/app/pulls/7")
      return ok({ title: "Add the tenant filter", state: "open", merged: false, draft: false, head: { sha: "head1" }, base: { ref: "dev" }, user: { login: "someone", type: "User" }, mergeable: true, mergeable_state: "clean", changed_files: 1 });
    if (path?.startsWith("repos/acme/app/pulls/7/requested_reviewers")) return ok({ users: [{ login: "owner", type: "User" }], teams: [] });
    if (path?.startsWith("repos/acme/app/pulls/7/reviews")) return args.includes("POST") ? ok({ id: 42, state: "APPROVED" }) : ok([]);
    if (args[3] === "user") return ok({ login: "owner", type: "User" });
    if (args[0] === "pr" && args[1] === "checks") return ok([{ bucket: "pass" }]);
    const query = args.find((a) => a.startsWith("query="));
    if (query?.includes("reviewThreads")) return ok({ data: { repository: { pullRequest: { reviewThreads: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } } });
    if (query !== undefined)
      return ok({
        data: {
          requested: {
            nodes: [
              { number: 7, title: "Add the tenant filter", url: PR_URL, isDraft: false, updatedAt: new Date(now - 60_000).toISOString(), headRefOid: "head1", baseRefName: "dev", author: { login: "someone", __typename: "User" }, reviews: { nodes: [] } },
            ],
          },
        },
      });
    throw new Error(`unexpected gh ${args.join(" ")}`);
  };
  const gh = makePrInboxGitHub(run);
  const client = {
    call: async (method: string, input: any) => {
      if (method === "prInbox.identity") return gh.identity();
      if (method === "prInbox.discover") return gh.discover(input);
      if (method === "prInbox.inspect") return gh.inspect(input);
      if (method === "prInbox.reviews") return gh.reviews(input.repo, input.number);
      if (method === "prInbox.submit") return gh.submit(input);
      throw new Error(`no ${method} here`);
    },
  };
  return { argv, client, writes: () => argv.filter((a) => a.includes("POST")) };
}

/** bb's thread API as the reviewer sees it: every spawn recorded, the answer `answer` (JSON, or raw text). */
function fakeReviewer(opts: { answer?: string; restricted?: boolean; modelsFail?: string } = {}) {
  const spawned: any[] = [];
  const closed: string[] = [];
  const providers = {
    models: async () => {
      if (opts.modelsFail) return { modelLoadError: { code: "offline" }, providers: [], models: [] };
      return {
        modelLoadError: null,
        permissionCeiling: "full",
        providers: [{ id: "codex", available: true, capabilities: { permissionModes: ["accept-edits", "auto", "full"] } }],
        models: [
          {
            id: "gpt-6.2-sol",
            model: "gpt-6.2-sol",
            isDefault: true,
            reasoningDiscovery: "known",
            defaultReasoningEffort: "high",
            supportedReasoningEfforts: [{ reasoningEffort: "high" }],
            // The accepted route: the model's own no-tools policy. `restricted: false` offers only a READ-ONLY tool
            // policy, which must be refused: it still reads the machine and can run read-only commands.
            sessionOptions: [
              {
                id: "tools",
                label: "Tools",
                type: "select",
                value: "auto",
                values: [{ id: "auto", label: "Auto" }, { id: "read-only", label: "Read-only" }, ...(opts.restricted === false ? [] : [{ id: "none", label: "No tools" }])],
              },
            ],
          },
        ],
      };
    },
  };
  const threads = {
    spawn: async (a: any) => {
      spawned.push(a);
      return { id: "t1" };
    },
    wait: async () => ({}),
    output: async () => ({ output: opts.answer ?? '{"head":"head1","decision":"approved","reason":"nothing wrong","findings":[],"earlier":[]}' }),
    stop: async () => {
      closed.push("stopped");
      return { ok: true };
    },
    archive: async () => {
      closed.push("archived");
      return { ok: true };
    },
  };
  return { spawned, closed, providers, threads };
}

/** registerPrInbox alone, with its service tick in the test's hands. */
function inboxAlone(settings: PrInboxSettings, reviewer = fakeReviewer(), opts: { now?: () => number; diff?: string } = {}) {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  const gh = fakeGh({ diff: opts.diff });
  const logs: string[] = [];
  const notices: { body: string; key: string }[] = [];
  const services = new Map<string, { start: (s: AbortSignal) => Promise<void> }>();
  let pending: (() => void) | null = null;
  const bb: any = {
    hosts: { experimental_client: () => gh.client },
    sdk: { hosts: { list: async () => [machine] }, threads: reviewer.threads, providers: reviewer.providers },
    background: { service: (n: string, s: any) => services.set(n, s) },
    onDispose: () => {},
    log: { info: (m: string) => logs.push(m), warn: (m: string) => logs.push(m), error: (m: string) => logs.push(m) },
  };
  const inbox = registerPrInbox(bb, {
    db,
    settings: () => settings,
    notice: (body, key) => {
      notices.push({ body, key });
      return true;
    },
    now: opts.now ?? (() => now),
    timers: {
      set: (f) => {
        pending = f;
        return 1;
      },
      clear: () => {
        pending = null;
      },
    },
  });
  const stop = new AbortController();
  const started = services.get("pr-inbox")!.start(stop.signal).catch(() => {});
  const settle = async () => {
    for (let i = 0; i < 400 && inbox.busy(); i++) await new Promise((r) => setTimeout(r, 5));
  };
  return { db, gh, inbox, logs, notices, stop, pending: () => pending, settle, reviewer, started };
}

// --- defaults -------------------------------------------------------------------------------------------------------------------

test("the settings declare the watcher off and dry-run on, with the port's generic defaults", () => {
  const src = readFileSync(new URL("../server.ts", import.meta.url), "utf8");
  assert.match(src, /prInboxEnabled: \{ type: "boolean",[^\n]*default: false \}/, "off by default");
  assert.match(src, /prInboxDryRun: \{ type: "boolean",[^\n]*default: true \}/, "a dry run until the owner says otherwise");
  assert.match(src, /prInboxMinutes: \{ type: "number",[^\n]*default: 15 \}/);
  assert.match(src, /prInboxHours: \{ type: "string",[^\n]*default: "8-19" \}/);
  assert.match(src, /prInboxModel: \{ type: "string",[^\n]*default: PR_INBOX_MODEL_DEFAULT \}/);
  assert.equal(PR_INBOX_MODEL_DEFAULT, "gpt-6.2-sol");
  assert.match(src, /prInboxProvider: \{ type: "string",[^\n]*default: "codex" \}/);
  assert.match(src, /prInboxApproveMaxLines: \{ type: "number",[^\n]*default: 800 \}/);
  const c = configOf({});
  assert.deepEqual([c.enabled, c.dryRun, c.minutes, c.hours, c.maxConcurrent, c.maxPerHour, c.approveMaxLines], [false, true, 15, "8-19", 2, 5, 800]);
  assert.deepEqual([c.repos, c.owner, c.projectId], [[], "", ""], "nothing is watched until it is configured");
  assert.equal(configOf({ prInboxDryRun: undefined }).dryRun, true, "only an explicit dry-run off is live");
  assert.equal(configOf({ prInboxDryRun: false }).dryRun, false);
});

test("with the watcher off the service reads nothing, starts nothing and takes no lease", async () => {
  const t = inboxAlone({ ...configured, prInboxEnabled: false });
  await t.settle();
  assert.deepEqual(t.gh.argv, [], "no host call at all");
  assert.deepEqual(t.reviewer.spawned, []);
  assert.deepEqual(t.notices, []);
  assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM pr_inbox_lease").get() as { n: number }).n, 0, "no pass took the lease");
  t.stop.abort();
  t.db.close();
});

test("enabled but not set up: it says why once and reads nothing", async () => {
  const t = inboxAlone({ prInboxEnabled: true });
  await t.settle();
  assert.deepEqual(t.gh.argv, []);
  assert.ok(t.logs.some((l) => l.includes("not set up") && l.includes("repositories")), t.logs.join(" | "));
  t.stop.abort();
  t.db.close();
});

// --- a dry-run pass -------------------------------------------------------------------------------------------------------------

test("a dry-run pass reads, starts ONE restricted reviewer, writes nothing and proposes the review", async () => {
  const t = inboxAlone(configured);
  await t.settle();
  assert.equal(t.reviewer.spawned.length, 1, "one reviewer");
  const spawn = t.reviewer.spawned[0]!;
  assert.equal(spawn.projectId, "proj");
  assert.deepEqual(spawn.environment, { type: "host", hostId: "m1", workspace: { type: "personal" } }, "a personal folder, not a repository");
  assert.deepEqual(spawn.sessionOptions, { tools: "none" }, "the model's own no-tools policy is enforced");
  assert.equal(spawn.parentNotifications, "off");
  assert.equal(spawn.providerId, "codex");
  assert.equal(spawn.model, "gpt-6.2-sol");
  assert.match(spawn.prompt, /You have no tools/);
  assert.equal(spawn.permissionMode, undefined, "a permission mode is not the enforcement");
  assert.match(spawn.prompt, /BEGIN UNTRUSTED EVIDENCE/);
  assert.deepEqual(t.reviewer.closed, ["stopped", "archived"], "the reviewer is closed whatever happened");
  assert.deepEqual(t.gh.writes(), [], "gh ran no write");
  assert.equal(t.notices.length, 1);
  assert.match(t.notices[0]!.body, /^\[pr-inbox\] Would approve \(dry-run\) · #7 /);
  const row = t.db.prepare("SELECT json FROM pr_inbox_state WHERE id = 1").get() as { json: string };
  assert.match(row.json, /"outcome":"dry_run"/);
  t.stop.abort();
  t.db.close();
});

test("a provider offering only READ-ONLY tools starts no reviewer and asks the owner", async () => {
  const t = inboxAlone(configured, fakeReviewer({ restricted: false }));
  await t.settle();
  assert.deepEqual(t.reviewer.spawned, [], "nothing is started with tools it could use");
  assert.deepEqual(t.gh.writes(), []);
  assert.equal(t.notices.length, 1);
  assert.match(t.notices[0]!.body, /^\[pr-inbox\] Needs you · #7 /);
  assert.match(t.notices[0]!.body, /no-tools policy|read-only policy is not one/);
  t.stop.abort();
  t.db.close();
});

test("a reviewer whose answer is not a verdict is not acted on", async () => {
  const t = inboxAlone(configured, fakeReviewer({ answer: "looks fine to me" }));
  await t.settle();
  assert.deepEqual(t.gh.writes(), []);
  assert.deepEqual(t.notices, [], "nothing to tell the owner from an unusable answer");
  t.stop.abort();
  t.db.close();
});

// --- live -----------------------------------------------------------------------------------------------------------------------

test("with dry-run explicitly off, exactly one commit-pinned review is posted and the line says so", async () => {
  const t = inboxAlone({ ...configured, prInboxDryRun: false });
  await t.settle();
  const writes = t.gh.writes();
  assert.equal(writes.length, 1, "one review, never more");
  assert.ok(writes[0]!.includes("repos/acme/app/pulls/7/reviews"));
  assert.ok(writes[0]!.includes("commit_id=head1"));
  assert.ok(writes[0]!.includes("event=APPROVE"));
  assert.equal(t.notices.length, 1);
  assert.match(t.notices[0]!.body, /^\[pr-inbox\] Approved · #7 /);
  assert.doesNotMatch(t.notices[0]!.body, /Would|dry-run/);
  t.stop.abort();
  t.db.close();
});

test("the service only asks whether a pass is due, and a held lease stops it before any read", async () => {
  const t = inboxAlone(configured);
  await t.settle();
  assert.equal(t.gh.argv.length > 0, true);
  t.db.prepare("INSERT INTO pr_inbox_lease (id, token, expires) VALUES (1, 'other-generation', ?)").run(now + 5 * 60_000);
  const before = t.gh.argv.length;
  t.pending()!();
  await t.settle();
  assert.equal(t.gh.argv.length, before, "a held lease means no read");
  assert.equal(t.notices.length, 1, "and no second notice");
  t.stop.abort();
  t.db.close();
});

test("another account signed in on the machine reads nothing", async () => {
  const db = new DatabaseSync(":memory:");
  migrate(db);
  const gh = fakeGh();
  gh.client.call = (async (method: string, input: any) => {
    if (method === "prInbox.identity") return "mallory";
    throw new Error("must not read");
  }) as never;
  const services = new Map<string, { start: (s: AbortSignal) => Promise<void> }>();
  const notices: string[] = [];
  const bb: any = {
    hosts: { experimental_client: () => gh.client },
    sdk: { hosts: { list: async () => [machine] }, threads: fakeReviewer().threads, providers: fakeReviewer().providers },
    background: { service: (n: string, s: any) => services.set(n, s) },
    onDispose: () => {},
    log: { info: () => {}, warn: () => {}, error: () => {} },
  };
  const inbox = registerPrInbox(bb, { db, settings: () => configured, notice: (b) => (notices.push(b), true), now: () => now, timers: { set: () => 1, clear: () => {} } });
  const stop = new AbortController();
  void services.get("pr-inbox")!.start(stop.signal);
  for (let i = 0; i < 200 && inbox.busy(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(notices, []);
  assert.deepEqual(gh.writes(), []);
  stop.abort();
  db.close();
});

test("the inbox keeps its own state: it does not touch the CodeRabbit queue's rows", async () => {
  const t = inboxAlone(configured);
  await t.settle();
  assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM review_queue_state").get() !== undefined, true);
  assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM review_queue_state").get() as { n: number }).n, 0);
  assert.equal((t.db.prepare("SELECT COUNT(*) AS n FROM pr_inbox_state").get() as { n: number }).n, 1);
  t.stop.abort();
  t.db.close();
});

// --- the effective settings at the moment of the write -------------------------------------------------------------------------

/** A settings holder the pass's own reviewer flips mid-flight: what the writer dispatches against is what counts. */
function flipped(when: "owner" | "off" | "host" | "cap", settings: PrInboxSettings, diff?: string) {
  const reviewer = fakeReviewer();
  const flip = () => {
    if (when === "owner") settings.prInboxOwner = "someone-else";
    if (when === "off") settings.prInboxEnabled = false;
    if (when === "host") settings.prInboxHostId = "m2";
    if (when === "cap") settings.prInboxApproveMaxLines = 100;
  };
  reviewer.threads.wait = async () => {
    flip();
    return {};
  };
  return inboxAlone(settings, reviewer, diff === undefined ? {} : { diff });
}

test("a write is refused when the owner the reviews would be posted as changed mid-pass", async () => {
  const settings = { ...configured, prInboxDryRun: false };
  const t = flipped("owner", settings);
  await t.settle();
  assert.deepEqual(t.gh.writes(), []);
  assert.equal(t.notices.length, 1);
  assert.match(t.notices[0]!.body, /Needs you/);
  assert.match(t.notices[0]!.body, /configured owner changed/);
  t.stop.abort();
  t.db.close();
});

test("a write is refused when the inbox was turned off mid-pass", async () => {
  const settings = { ...configured, prInboxDryRun: false };
  const t = flipped("off", settings);
  await t.settle();
  assert.deepEqual(t.gh.writes(), []);
  assert.match(t.notices[0]!.body, /turned off/);
  t.stop.abort();
  t.db.close();
});

test("a write is refused when the configured GitHub machine changed mid-pass", async () => {
  const settings = { ...configured, prInboxDryRun: false };
  const t = flipped("host", settings);
  await t.settle();
  assert.deepEqual(t.gh.writes(), []);
  assert.match(t.notices[0]!.body, /machine changed/);
  t.stop.abort();
  t.db.close();
});

test("a line cap the owner lowered mid-pass is honored at the write", async () => {
  const settings = { ...configured, prInboxDryRun: false };
  const big = ["diff --git a/app/x.py b/app/x.py", "--- a/app/x.py", "+++ b/app/x.py", ...Array.from({ length: 150 }, (_, i) => `+line ${i}`)].join("\n");
  const t = flipped("cap", settings, big);
  await t.settle();
  assert.deepEqual(t.gh.writes(), [], "150 changed lines over a cap just lowered to 100 is never posted");
  assert.match(t.notices[0]!.body, /cap 100/);
  t.stop.abort();
  t.db.close();
});
