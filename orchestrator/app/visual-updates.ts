import { pullIndex, references } from "./project-links.ts";
import { projectRuns } from "./run-count.ts";
import { awaitingReply } from "./lead-progress.ts";
import type { Projects, Card } from "../contract.ts";
import { stripMarkdown } from "../core/owner.ts";
import { isStale } from "../core/status.ts";

type Attributes = Readonly<Record<string, string>>;
export type Scope = { project: string; choices: string[]; cases: number; recommended?: number; costs?: number[] };
const safeLabel = /^[\p{L}\p{N}][\p{L}\p{N} ._+()-]{0,47}$/u;

// Directive attributes are untrusted. No markup, URLs, commands or send
// actions cross this boundary. An invalid proposal stays plain text.
export function proposal(attrs: Attributes): Scope | null {
  const { project, options, cases } = attrs;
  if (!project || !safeLabel.test(project) || !options || options.length > 200 || !cases || !/^[1-9]\d{0,4}$/.test(cases)) return null;
  const choices = options.split("|").map((s) => s.trim());
  if (choices.length < 2 || choices.length > 4 || !choices.every((s) => safeLabel.test(s)) || new Set(choices).size !== choices.length)
    return null;
  const recommended = attrs.recommended === undefined ? undefined : Number(attrs.recommended);
  if (recommended != null && (!/^[1-4]$/.test(attrs.recommended) || recommended > choices.length)) return null;
  const costs = attrs.costs === undefined ? undefined : values(attrs.costs, choices.length);
  if (costs === null) return null;
  return { project, choices, cases: Number(cases), recommended, costs };
}

export function scopeDraft(p: Scope, selected: string[], samples: number): string | null {
  if (
    !Number.isInteger(samples) ||
    samples < 1 ||
    samples > 99999 ||
    new Set(selected).size !== selected.length ||
    !selected.length ||
    selected.some((s) => !p.choices.includes(s))
  )
    return null;
  return (
    "For " +
    p.project +
    ", revise the plan for " +
    selected.join(" vs ") +
    " with " +
    samples +
    " cases each (" +
    selected.length * samples +
    " total). Show the budget and acceptance criteria before starting. Do not run it yet."
  );
}

function values(raw: string, size: number) {
  const parts = raw.split("|");
  if (parts.length !== size || !parts.every((s) => /^\d{1,9}(?:\.\d{1,5})?$/.test(s))) return null;
  return parts.map(Number);
}

export function comparison(attrs: Attributes) {
  const p = proposal({ project: attrs.project, options: attrs.options, cases: "1" });
  if (!p || !attrs.metric || !safeLabel.test(attrs.metric) || !["%", "ms", "s", "USD", "count"].includes(attrs.unit)) return null;
  const numbers = values(attrs.values ?? "", p.choices.length);
  if (!numbers || (attrs.unit === "%" && numbers.some((v) => v > 100))) return null;
  return { ...p, numbers, max: attrs.unit === "%" ? 100 : Math.max(1, ...numbers), metric: attrs.metric, unit: attrs.unit };
}

export type Project = Projects[number];
export type Pull = NonNullable<Project["prs"]>[number];
export type Kind = "review" | "decision" | "blocked" | "run" | "scope" | "pr" | "request" | "result" | "plan";
export type Update = {
  slug: string;
  kind: Kind;
  label: string;
  detail: string;
  priority: number;
  at: number;
  key: string;
  ref?: string;
  run?: ReturnType<typeof projectRuns>[number];
  pr?: Pull;
  card?: Card;
};

export function updates(projects: Projects, now: number, cards: Card[] = []): Update[] {
  const rows: Update[] = [];
  for (const p of projects) {
    if (!p.lead || p.archivedAt != null) continue;
    function add(kind: Kind, label: string, text: string, priority: number, at: number, identity: unknown, extra: Partial<Update> = {}) {
      const detail = stripMarkdown(text).trim();
      if (detail) rows.push({ slug: p.slug, kind, label, detail, priority, at, key: JSON.stringify([p.slug, kind, identity]), ...extra });
    }
    const s = p.summary;
    const need = s?.needsYou;
    const asks = cards.filter((c) => !c.deferred && (c.project === p.slug || c.id === need?.id));
    for (const card of asks)
      add("decision", "Needs you", card.question || card.title, 0, Date.parse(card.askedAt) || 0, [card.id, card.rev], { card, ref: card.id });
    if (need?.count && !asks.length)
      add("decision", "Needs you", need.question || need.title || "Review a decision", 0, need.since ?? 0, [need.id, need.since, need.question]);
    for (const m of awaitingReply(p.direct)) add("request", "Awaiting reply", m.text || "Attachment", 2, m.at, m.id, { ref: m.id });
    if (p.heldAt != null) continue;
    const st = p.status;
    const fresh = st && !isStale(st, now) && !s?.statusOutOfDate;
    const blockers = s?.blockers.length ? s.blockers : fresh ? st.blockers : [];
    for (const blocker of new Set(blockers)) add("blocked", "Blocked", blocker, 1, st?.updatedAt ?? 0, blocker);
    for (const run of projectRuns(p, now)) {
      const r = run.runner;
      // Changing counts in the same attempt must not undo a dismissal. A terminal event can.
      const identity = r ? [r.id, r.phase] : [run.at, run.counts];
      add("run", run.label + " · " + run.percent, (r ? r.id + " · " : "") + run.counts, r?.phase === "failed" ? 1 : 3, run.at, identity, {
        run,
        ref: r?.id,
      });
    }
    if (p.mode === "scoping" || p.tasks?.length)
      add("scope", "Scoping", p.tasks?.[0]?.name || st?.goal || "Review scope", 4, st?.updatedAt ?? 0, [p.tasks?.[0]?.id, st?.goal]);
    for (const pr of p.prs ?? []) {
      if (pr.state !== "open") continue;
      add(
        "pr",
        "PR #" + pr.number,
        pr.attention?.replaceAll("_", " ") || [pr.review, pr.checks].filter(Boolean).join(" · ") || "Awaiting evidence",
        pr.attention ? 4 : 6,
        pr.seenAt ?? 0,
        [pr.url, pr.review, pr.checks, pr.attention],
        { pr, ref: String(pr.number) },
      );
    }
    if (s?.done) add("result", s.done.kind === "merged" ? "Merged" : "Latest result", s.done.text, 7, s.done.at, s.done.at);
  }
  return rows.sort((a, b) => a.priority - b.priority || b.at - a.at);
}

export function planRow(p: Project): Update | null {
  const detail = p.plan?.current?.title || p.status?.update?.workingOn?.[0] || p.status?.goal || p.summary?.last?.text;
  if (!detail) return null;
  const at = p.status?.updatedAt ?? p.summary?.last?.at ?? 0;
  return {
    slug: p.slug,
    kind: "plan",
    label: p.summary?.statusOutOfDate || (p.status && isStale(p.status, Date.now())) ? "Last plan" : "Project plan",
    detail: stripMarkdown(detail),
    priority: 8,
    at,
    key: JSON.stringify([p.slug, "plan", at]),
  };
}

export { gates } from "./gate-states.ts";

export type ChatLine = {
  id: string;
  role: string;
  text: string;
  turnId: string | null;
  createdAt: number;
  senderThreadId?: string | null;
  initiator?: string;
  turnRequest?: { status: string } | null;
};

// Filter out agent notifications. An unrelated turn cannot acknowledge an owner request.
export function pendingTurns(lines: ChatLine[], slug: string): Update[] {
  const answered = new Set(lines.filter((l) => l.role === "assistant" && l.text.trim() && !poolError(l.text) && l.turnId).map((l) => l.turnId));
  return lines
    .filter(
      (l) =>
        l.role === "user" &&
        !l.senderThreadId &&
        l.initiator === "user" &&
        l.turnRequest?.status !== "rejected" &&
        (!l.turnId || !answered.has(l.turnId)),
    )
    .map((l) => ({
      slug,
      kind: "request",
      label: "Awaiting reply",
      detail: stripMarkdown(l.text).trim() || "Attachment",
      at: l.createdAt,
      priority: 2,
      key: JSON.stringify(["turn", l.id]),
      ref: l.id,
    }));
}

// Project qualifiers after a dash or colon often name the owner, a ticket or an incidental topic.
// A standalone alias must be meaningful in the title and present in the project slug.
const genericWords = new Set([
  "team",
  "project",
  "usage",
  "preview",
  "first",
  "review",
  "tests",
  "report",
  "model",
  "context",
  "benchmark",
  "harness",
  "routing",
  "platform",
  "issues",
  "current",
  "single",
  "adaptive",
  "tools",
  "answer",
  "changes",
  "status",
  "results",
  "release",
  "research",
  "local",
  "credit",
  "reviews",
  "pulse",
  "decision",
  "continuous",
]);
export function projectMatcher(projects: Projects) {
  const names = new Map<string, Set<string>>();
  const pulls = pullIndex(projects);
  for (const p of projects) {
    const title = p.name?.split(/(?:\s+[—–-]\s+|:|\s+\()/, 1)[0]?.trim() ?? "";
    const aliases: string[] = p.name?.match(/\b[A-Z]{2,8}-[0-9]{2,7}\b/g) ?? [];
    const slugParts = p.slug.split("-");
    const short =
      title.match(/\b[A-Z][a-z]{4,}\b/g)?.filter((part) => slugParts.includes(part.toLowerCase()) && !genericWords.has(part.toLowerCase())) ??
      [];
    if (/^[A-Z]{3,8}$/.test(title) || /\s/.test(title)) aliases.push(title);
    for (const raw of [p.slug, p.name, ...aliases, ...short]) {
      const key = raw?.toLowerCase().trim();
      if (!key || key.length < 3 || key.length > 110) continue;
      const entries = names.get(key) ?? new Set();
      entries.add(p.slug);
      names.set(key, entries);
    }
  }
  return (text: string, includeDirectives = false) => {
    if (!text) return [];
    const prose = text.slice(0, 12000).replace(/`{3}[\s\S]*?(?:`{3}|$)|`[^`\n]+`/g, " ");
    const explicit = new Set(Array.from(prose.matchAll(/::orch-project\{\s*project="([^"]+)"/g), (m) => m[1]));
    const plain = prose.replace(/::orch-(?:project|scope|live|result)\{[^}]*\}/g, " ");
    const words = plain.toLowerCase();
    const found = references(plain, pulls);
    for (const [key, entries] of names) {
      if (entries.size !== 1) continue;
      let from = 0;
      while ((from = words.indexOf(key, from)) >= 0) {
        const ends = (words[from - 1] ?? "") + (words[from + key.length] ?? "");
        if (!/[\p{L}\p{N}_-]/u.test(ends)) {
          found.add([...entries][0]);
          break;
        }
        from += key.length;
      }
    }
    // The compact replies strip has no native directive renderer.
    if (includeDirectives) for (const p of projects) if (explicit.has(p.slug)) found.add(p.slug);
    return [...found].filter((slug) => includeDirectives || !explicit.has(slug));
  };
}

export function projectTags(text: string, projects: Projects) {
  return projectMatcher(projects)(text);
}

// A recent page can roll past a long-running request. Only a reply in its own turn
// or a rejected request removes a tracked entry. No mailbox traffic counts as an answer.
export type WatchedTurn = { row: Update; turn: string | null };
export function reconcileTurns(previous: WatchedTurn[], lines: ChatLine[], slug: string) {
  const next = new Map(previous.map((w) => [w.row.ref, w]));
  for (const row of pendingTurns(lines, slug)) next.set(row.ref, { row, turn: lines.find((l) => l.id === row.ref)?.turnId ?? null });
  for (const l of lines) {
    if (l.role === "user" && l.turnRequest?.status === "rejected") next.delete(l.id);
    if (l.role !== "assistant" || !l.text.trim() || poolError(l.text) || !l.turnId) continue;
    for (const [id, old] of next) if (old.turn === l.turnId || lines.some((m) => m.id === id && m.turnId === l.turnId)) next.delete(id);
  }
  return [...next.values()];
}

export function poolError(text: string) {
  return /^API Error: Request rejected \(429\)\s*[·-]\s*No Account Pooler account is currently eligible\.?$/i.test(text.trim());
}
