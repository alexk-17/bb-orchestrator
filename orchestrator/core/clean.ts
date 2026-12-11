// Whether a thread's worktree is safe to archive, from bb's git plugin (bb--git workspaceStatus and branches). Clean
// means nothing would be lost: no uncommitted files, and every commit of its branch is in its base branch (merged,
// also by squash or a local merge without a PR) or on the remote (pushed). Requested 2026-11-14: resolve archives a
// clean thread and refuses a dirty one with the reason. No bb or zod import, so node --test checks it.
import { execFile } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve as resolvePath } from "node:path";

/** What bb--git workspaceStatus returns, as far as this reads it. */
export type WorkspaceRead =
  | {
      outcome: "available";
      workspace: {
        workingTree: { hasUncommittedChanges: boolean; state?: string; fileCount: number; files: { path: string; status?: string }[] };
        checkout: { kind: string; branchName?: string | null };
        branch: { currentBranch: string | null; defaultBranch: string };
        mergeBase: {
          mergeBaseBranch: string;
          aheadCount: number;
          hasCommittedUnmergedChanges: boolean;
          squashMergeCheckComplete?: boolean;
          commits: { shortSha: string; subject: string }[];
        } | null;
      };
    }
  | { outcome: string; reason?: string; message?: string; failure?: { code?: string; message?: string } };

export type Verdict = { clean: true; inBase: boolean; why: string } | { clean: false; kind: "dirty" | "unpushed" | "unread"; why: string };

export const WORKTREE_GONE_WHY = "its worktree no longer exists";

// Only bb--git's structured ENOENT code proves the path is missing on its host; generic unavailable outcomes stay refusals.
export const isWorktreeGone = (r: WorkspaceRead | null): boolean =>
  r?.outcome === "unavailable" && "failure" in r && r.failure?.code === "path_not_found";

export function isEnvironmentGoneError(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const r = e as { code?: unknown; body?: { code?: unknown; error?: { code?: unknown } } };
  return r.code === "environment_not_found" || r.body?.code === "environment_not_found" || r.body?.error?.code === "environment_not_found";
}

export const isEnvironmentDestroyed = (env: { status?: unknown; lifecycle?: { phase?: unknown } } | null | undefined): boolean =>
  env?.status === "destroyed" || env?.lifecycle?.phase === "destroyed";

const available = (r: WorkspaceRead | null): r is Extract<WorkspaceRead, { outcome: "available" }> => r?.outcome === "available";
export const unavailable = (r: WorkspaceRead) => {
  const x = r as { reason?: string; message?: string; failure?: { message?: string } };
  return x.message || x.failure?.message || x.reason || r.outcome;
};
// bb--git's working-tree states; committed_unmerged has nothing uncommitted (its commits are judged below). A state
// this doesn't know refuses: a false clean would lose work.
const COMMITTED = new Set(["clean", "committed_unmerged"]);
/**
 * Untracked notes the orchestrator's process leaves at the worktree root: handoff-<UTC date>.md for a successor and
 * report.md. They never go into a PR branch, so they never get committed; they don't make a worktree dirty (or every
 * handed-off thread would stay dirty for good), and archiving keeps a copy (lead, 2026-11-14). Any other untracked or
 * changed file counts.
 */
export const EXEMPT_NOTE = /^(handoff-[^/]*\.md|report\.md)$/;
const exemptNote = (f: { path: string; status?: string }) => f.status === "??" && EXEMPT_NOTE.test(f.path);
const safeDisplay = (s: string) => s.replace(/[\r\n\t\x00-\x1f\x7f]/g, (c) => (c === "\n" ? "\\n" : c === "\r" ? "\\r" : c === "\t" ? "\\t" : `\\x${c.charCodeAt(0).toString(16).padStart(2, "0")}`));
const list = (items: string[], max = 5) => items.slice(0, max).map(safeDisplay).join(", ") + (items.length > max ? ` (+${items.length - max} more)` : "");

const IGNORED_TOOL_DIRS = new Set([
  "node_modules",
  ".cache",
  "__pycache__",
  ".venv",
  "venv",
  ".scratch-test",
  ".scratch",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".next",
  ".turbo",
  ".nx",
  ".expo",
  ".remote-sim",
  ".tsx-render",
  ".tmp",
  ".vite",
  ".parcel-cache",
  ".eslintcache",
  ".tox",
  ".hypothesis",
  "cdk.out",
  ".cdk.out",
  "out-tsc",
  ".checkpoint-redis",
  ".idea",
  ".temp",
  ".branches",
]);
const IGNORED_BUILD_DIRS = new Set(["dist", "build", "coverage", "target"]);
const IGNORED_JUNK_FILES = new Set([".DS_Store", "next-env.d.ts", "expo-env.d.ts", ".env.worktree"]);
const IGNORED_JUNK_EXTS = [".pyc", ".tsbuildinfo"] as const;
const CLAUDE_RUNTIME_DIRS = new Set([".cc-writes", "checkpoints", "mailbox", ".claude"]);
const CLAUDE_RUNTIME_FILES = new Set([
  "context-receipts.log",
  "CONTEXT.md",
  "context-archive.md",
  "settings.local.json",
  "scheduled_tasks.json",
  "scheduled_tasks.lock",
  "agent-registry.json",
  "first-run",
  "assistant-daemon-state.json",
]);
const CLAUDE_GUARD_FILES = new Set(["commands", "hooks", "launch.json", "loop.md", "output-styles", "routines", "settings.json", "workflows"]);

function isClaudeRuntimePath(parts: string[], dir: boolean): boolean {
  const idx = parts.indexOf(".claude");
  if (idx < 0) return false;
  const rest = parts.slice(idx + 1);
  if (rest.length === 0) return false;
  if (rest.length === 1) return dir ? CLAUDE_RUNTIME_DIRS.has(rest[0]!) : CLAUDE_RUNTIME_FILES.has(rest[0]!);
  if (CLAUDE_RUNTIME_DIRS.has(rest[0]!)) return true;
  return rest[0] === "routines" && rest[1] === ".state" && (dir || rest.length > 2);
}

function isToolJunk(path: string): boolean {
  if (EXEMPT_NOTE.test(path)) return true;
  const dir = path.endsWith("/");
  const parts = (dir ? path.slice(0, -1) : path).split("/");
  const dirParts = dir ? parts : parts.slice(0, -1);
  if (dirParts.some((p) => IGNORED_TOOL_DIRS.has(p) || p.startsWith(".ministack-slot"))) return true;
  for (let i = 0; i + 1 < dirParts.length; i++) {
    if (dirParts[i] === ".pi" && dirParts[i + 1] === ".runtime") return true;
  }
  if (isClaudeRuntimePath(parts, dir)) return true;
  if (dir) return false;
  const base = parts[parts.length - 1] ?? "";
  if (IGNORED_JUNK_FILES.has(base) || IGNORED_JUNK_EXTS.some((ext) => base.endsWith(ext))) return true;
  return base === "install-state.gz" && dirParts[dirParts.length - 1] === ".yarn";
}

function isBuildJunk(path: string): boolean {
  const dir = path.endsWith("/");
  const parts = (dir ? path.slice(0, -1) : path).split("/");
  const dirParts = dir ? parts : parts.slice(0, -1);
  return dirParts.some((p) => IGNORED_BUILD_DIRS.has(p));
}

const isAnyJunk = (path: string) => isToolJunk(path) || isBuildJunk(path);

function dirAncestors(entry: string): string[] {
  const trimmed = entry.endsWith("/") ? entry.slice(0, -1) : entry;
  const out: string[] = [];
  let slash = trimmed.indexOf("/");
  while (slash !== -1) {
    out.push(trimmed.slice(0, slash + 1));
    slash = trimmed.indexOf("/", slash + 1);
  }
  return out;
}

function underIgnoredWork(ancs: string[], ignoredDirs: ReadonlySet<string>): boolean {
  for (let i = ancs.length - 1; i >= 0; i--) {
    const a = ancs[i]!;
    if (!ignoredDirs.has(a)) return false;
    if (!isAnyJunk(a)) return true;
  }
  return false;
}

export function filterIgnoredWork(raw: string[], ignoredDirs: ReadonlySet<string> = new Set()): string[] {
  const entries = raw.filter(Boolean);
  const present = new Set(entries);
  // git ls-files --directory emits unignored parent dirs alongside their ignored children.
  const parents = new Set<string>();
  for (const entry of entries) for (const anc of dirAncestors(entry)) parents.add(anc);
  return entries.filter((e) => {
    if (e.endsWith("/") && parents.has(e) && !ignoredDirs.has(e)) return false;
    const ancs = dirAncestors(e);
    if (ancs.some((a) => present.has(a) && ignoredDirs.has(a))) return false;
    if (isToolJunk(e)) return false;
    if (underIgnoredWork(ancs, ignoredDirs)) return true;
    return !isBuildJunk(e);
  });
}

const GIT_ENV_STRIP = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"] as const;

function gitExec(dir: string, args: string[], opts?: { stdin?: string; okCodes?: number[] }): Promise<{ code: number; stdout: string }> {
  const env = { ...process.env };
  for (const k of GIT_ENV_STRIP) delete env[k];
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      ["--no-optional-locks", "-C", dir, ...args],
      { encoding: "utf8", timeout: 15_000, maxBuffer: 8 << 20, env },
      (err, stdout, stderr) => {
        if (!err) return resolve({ code: 0, stdout });
        const code = typeof err.code === "number" ? err.code : null;
        if (code !== null && opts?.okCodes?.includes(code)) return resolve({ code, stdout });
        const msg = stderr.trim();
        if (!msg && err.killed) reject(new Error(`git ${args[0]} timed out after 15s`));
        else reject(new Error(msg || err.message));
      },
    );
    if (opts?.stdin !== undefined) {
      child.stdin?.on("error", () => {});
      child.stdin?.end(opts.stdin);
    }
  });
}

const isEnvFile = (p: string) => !p.endsWith("/") && basename(p).startsWith(".env");

async function dropIdenticalEnvFiles(dir: string, work: string[], ignoredDirs: ReadonlySet<string>): Promise<string[]> {
  const eligible = (e: string) => isEnvFile(e) && !underIgnoredWork(dirAncestors(e), ignoredDirs);
  if (!work.some(eligible)) return work;
  const { stdout } = await gitExec(dir, ["rev-parse", "--git-common-dir", "--show-toplevel"]);
  const [commonRaw, topRaw] = stdout.trimEnd().split("\n");
  if (!commonRaw || !topRaw) return work;
  const commonAbs = resolvePath(dir, commonRaw);
  if (basename(commonAbs) !== ".git") return work;
  const mainRoot = dirname(commonAbs);
  const topAbs = resolvePath(dir, topRaw);
  let mainReal: string;
  let topReal: string;
  let dirReal: string;
  try {
    mainReal = realpathSync(mainRoot);
    topReal = realpathSync(topAbs);
    dirReal = realpathSync(dir);
    if (mainReal === topReal) return work;
  } catch {
    return work;
  }
  return work.filter((entry) => {
    if (!eligible(entry)) return true;
    const localFile = resolvePath(dirReal, entry);
    const rel = relative(topReal, localFile);
    if (!rel || rel.startsWith("..") || isAbsolute(rel)) return true;
    const mainFile = join(mainReal, rel);
    try {
      const a = lstatSync(localFile);
      const b = lstatSync(mainFile);
      if (!a.isFile() || !b.isFile() || a.size !== b.size || a.size > 1 << 20) return true;
      return !readFileSync(localFile).equals(readFileSync(mainFile));
    } catch {
      return true;
    }
  });
}

function isZeroByteFile(full: string): boolean {
  try {
    const st = lstatSync(full);
    return st.isFile() && st.size === 0;
  } catch {
    return false;
  }
}

function isOnDiskToolArtifact(dir: string, entry: string): boolean {
  const full = resolvePath(dir, entry);
  if (!entry.endsWith("/")) {
    const parts = entry.split("/");
    const base = parts[parts.length - 1] ?? "";
    if (base === ".idea") return isZeroByteFile(full);
    if (parts.length >= 2 && parts[parts.length - 2] === ".claude" && CLAUDE_GUARD_FILES.has(base)) return isZeroByteFile(full);
    return false;
  }
  const trimmed = entry.slice(0, -1);
  if (basename(trimmed) !== ".claude") return false;
  try {
    for (const child of readdirSync(full, { withFileTypes: true })) {
      if (child.isDirectory()) {
        if (CLAUDE_RUNTIME_DIRS.has(child.name)) continue;
        if (child.name === "routines") {
          const rKids = readdirSync(join(full, "routines"), { withFileTypes: true });
          if (rKids.every((k) => k.isDirectory() && k.name === ".state")) continue;
        }
        return false;
      }
      if (child.isFile()) {
        if (CLAUDE_RUNTIME_FILES.has(child.name)) continue;
        if (CLAUDE_GUARD_FILES.has(child.name) && isZeroByteFile(join(full, child.name))) continue;
        return false;
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function normalizeSymlinkDir(dir: string, entry: string): string {
  if (entry.endsWith("/")) return entry;
  const base = basename(entry);
  if (!IGNORED_TOOL_DIRS.has(base) && !IGNORED_BUILD_DIRS.has(base) && !base.startsWith(".ministack-slot")) return entry;
  try {
    const full = resolvePath(dir, entry);
    return lstatSync(full).isSymbolicLink() && statSync(full).isDirectory() ? `${entry}/` : entry;
  } catch {
    return entry;
  }
}

export async function listIgnoredWork(dir: string): Promise<string[]> {
  const { stdout } = await gitExec(dir, ["ls-files", "-z", "-o", "-i", "--exclude-standard", "--directory"]);
  const entries = stdout
    .split("\0")
    .filter(Boolean)
    .map((e) => normalizeSymlinkDir(dir, e));
  const candidateDirs = new Set<string>();
  for (const e of entries) for (const anc of dirAncestors(e)) candidateDirs.add(anc);
  let ignoredDirs = new Set<string>();
  if (candidateDirs.size > 0) {
    const ci = await gitExec(dir, ["check-ignore", "--no-index", "-z", "--stdin"], {
      stdin: `${[...candidateDirs].join("\0")}\0`,
      okCodes: [1],
    });
    ignoredDirs = new Set(ci.stdout.split("\0").filter(Boolean));
  }
  const work = filterIgnoredWork(entries, ignoredDirs).filter((e) => !isOnDiskToolArtifact(dir, e));
  return dropIdenticalEnvFiles(dir, work, ignoredDirs);
}

/** The remote copy of `branch`: origin's, else the only remote's. */
export function remoteBranchFor(branch: string | null, remoteBranches: string[]): string | null {
  if (!branch) return null;
  if (remoteBranches.includes(`origin/${branch}`)) return `origin/${branch}`;
  const others = remoteBranches.filter((r) => r.endsWith(`/${branch}`));
  return others.length === 1 ? others[0]! : null;
}

/**
 * The remote copy of the base branch `base` was compared with, to compare with instead; null when there is none (a repo
 * with no remote, like a local-only repo, keeps its local base) or it already is a remote branch. A local base branch can be far
 * behind: worktrees of one repo share its .git, so its local dev is whatever an old checkout left (a large monorepo: thousands of
 * commits behind origin/dev, 2026-11-15), and every branch read as thousands of commits "not in dev".
 */
export function remoteBase(base: WorkspaceRead, remoteBranches: string[]): string | null {
  const name = baseBranchOf(base);
  return !name || remoteBranches.includes(name) ? null : remoteBranchFor(name, remoteBranches);
}

/** The base branch a reading compared with (else the repo's default branch), or null when it couldn't be read. */
export function baseBranchOf(base: WorkspaceRead): string | null {
  return available(base) ? (base.workspace.mergeBase?.mergeBaseBranch ?? base.workspace.branch.defaultBranch) : null;
}

/**
 * The verdict for one worktree. `base` is workspaceStatus against the base branch; `pushed` is workspaceStatus against
 * the branch's remote copy (null when it has none); `remoteBranches` is every remote branch bb lists (none: no remote).
 */
export function worktreeVerdict(
  base: WorkspaceRead,
  remoteBranches: string[],
  pushed: WorkspaceRead | null,
  baseUnread: string | null = null,
  ignoredWork: string[] | null = null,
  ignoredUnread: string | null = null,
): Verdict {
  if (isWorktreeGone(base)) return { clean: true, inBase: false, why: WORKTREE_GONE_WHY };
  if (!available(base)) return { clean: false, kind: "unread", why: `its git status is unavailable (${unavailable(base)})` };
  const w = base.workspace;
  if (w.workingTree.hasUncommittedChanges || (w.workingTree.state !== undefined && !COMMITTED.has(w.workingTree.state))) {
    const counted = w.workingTree.files.filter((f) => !exemptNote(f));
    // only when bb listed every file: a truncated list may hide a real change
    const onlyNotes = counted.length === 0 && w.workingTree.files.length > 0 && w.workingTree.fileCount === w.workingTree.files.length;
    if (!onlyNotes) {
      const n = w.workingTree.fileCount - (w.workingTree.files.length - counted.length);
      return { clean: false, kind: "dirty", why: `uncommitted changes in ${n} file(s): ${list(counted.map((f) => f.path))}` };
    }
  }
  if (ignoredUnread !== null) return { clean: false, kind: "unread", why: `its ignored files couldn't be read (${ignoredUnread})` };
  if (ignoredWork && ignoredWork.length > 0) {
    return { clean: false, kind: "dirty", why: `ignored work in ${ignoredWork.length} path(s): ${list(ignoredWork)}` };
  }
  const mb = baseUnread === null ? w.mergeBase : null;
  // ahead by sha but squash-merged counts only once bb finished that check: a false clean would lose work
  if (mb && (mb.aheadCount === 0 || (!mb.hasCommittedUnmergedChanges && mb.squashMergeCheckComplete === true))) {
    return { clean: true, inBase: true, why: `its branch is in ${mb.mergeBaseBranch}` };
  }
  const branch = w.checkout.kind === "branch" ? (w.checkout.branchName ?? w.branch.currentBranch) : null;
  const remote = remoteBranchFor(branch, remoteBranches);
  if (remote && available(pushed) && pushed.workspace.mergeBase && pushed.workspace.mergeBase.aheadCount === 0) {
    return { clean: true, inBase: false, why: `its branch is pushed (${remote})` };
  }
  const where = remoteBranches.length === 0 ? "there is no remote" : remote ? `${remote} is behind` : `${branch ?? "the detached HEAD"} isn't pushed`;
  if (baseUnread !== null) return { clean: false, kind: "unread", why: `its branch couldn't be compared with its base (${baseUnread}) and ${where}` };
  if (!mb) return { clean: false, kind: "unread", why: "its branch can't be compared with a base branch" };
  const commits = list(mb.commits.map((c) => `${c.shortSha} ${c.subject}`), 3);
  return { clean: false, kind: "unpushed", why: `${mb.aheadCount} commit(s) not in ${mb.mergeBaseBranch} and ${where}: ${commits}` };
}
