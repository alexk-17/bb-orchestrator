// The review request inbox's host handlers: gh on the connected machine, with that machine's own login. Every call
// is a prInboxArgs list run with execFile, never a shell, and gh's errors leave with tokens redacted. There are three
// reads and no write: the machine's login, one page of the search, and the confirm read of an entry the search stopped
// listing (the pull request's state and the people still asked to review it).
import { execFile } from "node:child_process";
import { z } from "zod";
import { redact } from "../cloud/core/mask.ts";
import { cursorOf, parseInbox, prInboxArgs, type InboxPage } from "../core/pr-inbox.ts";

type Result = { stdout: string; stderr: string; code: number };
export type Run = (args: string[], signal?: AbortSignal) => Promise<Result>;

const GH_TOKEN = /\b(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,})/g;
const clean = (s: string) => redact(s.replace(GH_TOKEN, "[redacted]")).slice(0, 800);

/** gh with its exit code kept: the handlers read a failed read's stderr, redacted and cut. */
export const gh: Run = (args, signal) =>
  new Promise((resolve, reject) => {
    execFile("gh", args, { signal, timeout: 60_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } }, (e, stdout, stderr) => {
      if (signal?.aborted) return reject(new Error("GitHub read cancelled"));
      resolve({ stdout, stderr: clean(stderr), code: e ? Number(e.code) || 1 : 0 });
    });
  });

const user = z.object({ login: z.string(), type: z.string() });
const asked = z.object({ users: z.array(user), teams: z.array(z.unknown()) });
const pull = z.object({ state: z.enum(["open", "closed"]), merged: z.boolean(), draft: z.boolean(), head: z.object({ sha: z.string() }) });

export function makePrInboxGitHub(run: Run = gh) {
  async function json(args: string[], signal?: AbortSignal): Promise<unknown> {
    const r = await run(args, signal);
    if (r.code) throw new Error(`GitHub read failed: ${r.stderr || `gh exited ${r.code}`}`);
    try {
      return JSON.parse(r.stdout);
    } catch {
      throw new Error("GitHub gave an answer that is not JSON");
    }
  }
  async function identity(signal?: AbortSignal): Promise<string> {
    return user.parse(await json(prInboxArgs.user(), signal)).login;
  }
  /** One search page for one repository. An answer that is not the expected shape is an error, never an empty page. */
  async function discover(a: { repo: string; login: string; after: string | null }, signal?: AbortSignal): Promise<InboxPage> {
    const r = await run(prInboxArgs.inbox(a.repo, a.login, a.after === "" || a.after === null ? null : cursorOf(a.after)), signal);
    if (r.code) throw new Error(`GitHub read failed for ${a.repo}: ${r.stderr || `gh exited ${r.code}`}`);
    const parsed = parseInbox(r.stdout, a.repo);
    if (parsed === null) throw new Error(`the search answer for ${a.repo} is not the expected shape`);
    return parsed.page;
  }
  /** The confirm read: the pull request's own state and head, and whether a person's request still names the owner. */
  async function requested(a: { repo: string; number: number; login: string }, signal?: AbortSignal) {
    const p = pull.parse(await json(prInboxArgs.pull(a.repo, a.number), signal));
    const req = asked.parse(await json(prInboxArgs.requested(a.repo, a.number), signal));
    return {
      state: p.merged ? ("merged" as const) : p.state,
      head: p.head.sha,
      requested: req.users.some((u: { login: string }) => u.login.toLowerCase() === a.login.toLowerCase()),
    };
  }
  return { identity, discover, requested };
}

const github = makePrInboxGitHub();
type Context = { signal: AbortSignal };

export const prInboxHandlers = {
  "prInbox.identity": (_: null, c: Context) => github.identity(c.signal),
  "prInbox.discover": (a: { repo: string; login: string; after: string | null }, c: Context) => github.discover(a, c.signal),
  "prInbox.requested": (a: { repo: string; number: number; login: string }, c: Context) => github.requested(a, c.signal),
};
