import { z } from "zod";
import { measureSchema, type Measure, freshFor } from "./run-progress.ts";
import { fromJson } from "../blocks.ts";
import { ownerRequestFields } from "../owner-action-schema.ts";

export const STEP_STATES = ["done", "current", "next", "skipped"] as const;
export type StepState = (typeof STEP_STATES)[number];
export const STEP_STAGES = ["planning"] as const;
export type StepStage = (typeof STEP_STAGES)[number];
export const WAIT_KINDS = ["owner", "pr", "thread", "ci", "external", "none"] as const;
export type WaitKind = (typeof WAIT_KINDS)[number];
/**
 * Kinds only the `waits` list carries: a named person who isn't the owner, another project's lead, a deploy, a quota, a
 * PR's QA (a test slot or a QA run). The stored `waitingOn` keeps the six kinds above (one of these is written there as
 * external), so an older page or a rollback still reads it.
 */
export const EXTRA_WAIT_KINDS = ["colleague", "lead", "deploy", "quota", "qa"] as const;
export const LIST_WAIT_KINDS = ["owner", "pr", "thread", "ci", "external", ...EXTRA_WAIT_KINDS] as const;
export type ListWaitKind = (typeof LIST_WAIT_KINDS)[number];

/** A status older than this is stale: the page says so, and the lead is nudged once. */
export const STATUS_STALE_MS = freshFor;
/** Short caps ("way less text"). Enforced here, never in the tool schema: a running agent keeps the schema it started with. */
export const STATUS_CAPS = { goal: 100, steps: 8, step: 48, label: 60, ref: 300, who: 40, waits: 3, blockers: 3, blocker: 100, workingOn: 3, bullet: 90, updateLine: 140 } as const;

/** One thing the lead waits on. `since`: when this kind and ref were first published (kept while they stay the same). */
export interface Wait {
  kind: ListWaitKind;
  ref: string | null;
  label: string | null;
  who: string | null;
  since: number;
}

export interface LeadStatus {
  goal: string;
  /**
   * `id`: the step's work-board task (core/tasks.ts), set by the engine on publish; absent on statuses stored before it.
   * `blocker`: what stops this step's task, one line; it marks that task Blocked on the board (the project's blockers
   * still mark the current step's). `ownerBlocker`: only the owner's access or go clears it (one card per task).
   */
  steps: { id?: string; title: string; state: StepState; blocker?: string; ownerBlocker?: true; stage?: StepStage; stageAt?: number }[];
  waitingOn: { kind: WaitKind; ref: string | null; label: string | null };
  /** Up to STATUS_CAPS.waits, the first one mirrored in waitingOn. Absent in statuses stored before the list: waitsOf. */
  waits?: Wait[];
  blockers: string[];
  /**
   * The Lead status card: what the lead has been working on, where it is, what it needs. A new one replaces
   * the last; a publish without one keeps it. `updateAt`: when it was set. Absent until the lead's first update.
   */
  update?: StatusUpdate | null;
  updatedAt: number;
  by: string;
}

export interface StatusUpdate {
  progress?: Measure;
  workingOn: string[];
  at: string;
  needs: string;
  updateAt: number;
}

// Every parameter optional, nullable, and accepted as a JSON string too: agents on an older schema send what they can.
const blockerObject = z.object({ text: z.string().max(4000), owner: z.boolean().nullish() });
const encodedBlocker = blockerObject.strict();
const blockerIn = z.preprocess((v) => {
  if (typeof v !== "string" || !/^\s*\{/.test(v)) return v;
  const parsed = fromJson(v);
  if (!parsed || typeof parsed !== "object") return v;
  return Object.keys(parsed).length === 0 || encodedBlocker.safeParse(parsed).success ? parsed : v;
}, z.union([z.string().max(4000), blockerObject]));
const stepIn = z.union([z.string(), z.object({ id: z.string().max(80).nullish(), title: z.string().nullish(), state: z.string().nullish(), blocker: blockerIn.nullish(), stage: z.string().nullish() })]);
const waitIn = z.union([z.string(), z.object({ kind: z.string().nullish(), ref: z.string().nullish(), label: z.string().nullish(), who: z.string().nullish() })]);
export const statusParams = z.object({
  owner_actions: z.preprocess(fromJson, z.array(z.object(ownerRequestFields)).max(50)).optional()
    .describe("Provide human_only for each new owner-only step on Needs You with a stable key, title, and structured action (command, interactive, link, paste or bb) or url. For manual work, give a one-line manual reason. Identical retries, including legacy requests, are safe. Omitting an item leaves it open."),
  goal: z.string().max(4000).nullish().describe(`The project's goal in one line, at most ${STATUS_CAPS.goal} characters`),
  steps: z
    .preprocess(fromJson, z.array(stepIn).max(50))
    .nullish()
    .describe(
      `Your plan in order, at most ${STATUS_CAPS.steps}: {id (the t-… the last reply gave this step; keep it when you reword the step), title (at most ${STATUS_CAPS.step}), state: done|current|next|skipped, stage (optional: planning while planning this step), blocker (optional, at most ${STATUS_CAPS.blocker}): what stops this step, or {text, owner: true} when only the owner's access or go clears it}; at most one current`,
    ),
  waiting_on: z
    .preprocess(fromJson, z.union([waitIn, z.array(waitIn).max(20)]))
    .nullish()
    .describe(
      `What you wait on now, one wait or a list of at most ${STATUS_CAPS.waits}: {kind: owner|pr|thread|ci|external|colleague|lead|deploy|quota|qa|none (qa: a PR waits on a test slot or a QA run; ref the PR), ref: a PR URL, thread address, card id or URL, ` +
        `label (at most ${STATUS_CAPS.label}), who: the person, the project of another lead, or a PR's reviewer (at most ${STATUS_CAPS.who})}; null or [] clears it`,
    ),
  blockers: z
    .preprocess(fromJson, z.union([z.string(), z.array(blockerIn)]))
    .nullish()
    .describe(`What stops you, at most ${STATUS_CAPS.blockers}, one line each (at most ${STATUS_CAPS.blocker}); [] clears them. An owner blocker goes on its step (steps[].blocker)`),
  update: z
    .preprocess(
      fromJson,
      z.object({
        progress: z.preprocess(fromJson, measureSchema).nullish().describe("Verified count from one run: {done,total,unit}. Never estimate or use scores. Omit if unknown."),
        working_on: z.preprocess(fromJson, z.union([z.string(), z.array(z.string()).max(20)])).nullish(),
        at: z.string().max(4000).nullish(),
        needs: z.string().max(4000).nullish(),
      }),
    )
    .nullish()
    .describe(
      `The Lead status card on your project: {working_on: 1-${STATUS_CAPS.workingOn} bullets of what you have been working on (at most ${STATUS_CAPS.bullet} each), ` +
        `at: where it stands (at most ${STATUS_CAPS.updateLine}), needs: a plain summary. File an owner ask with orch_ask or a step owner blocker (at most ${STATUS_CAPS.updateLine})}. Plain words about the task and what is done; no SHAs, run ids or tool names. Replaces the last one; null clears it`,
    ),
  // leads whose session loaded the tool before `update` send its fields at the top level: kept (not stripped) and read as
  // the update when `update` is absent; `update` wins when both are given
  working_on: z.preprocess(fromJson, z.union([z.string(), z.array(z.string()).max(20)])).nullish().describe("Same as update.working_on; prefer update"),
  at: z.string().max(4000).nullish().describe("Same as update.at; prefer update"),
  needs: z.string().max(4000).nullish().describe("Same as update.needs; prefer update"),
});
export type StatusParams = z.infer<typeof statusParams>;

const TOP_LEVEL_UPDATE = ["working_on", "at", "needs"] as const;
/** The top-level update fields given (working_on, at, needs), in that order. */
export const topLevelUpdateFields = (p: StatusParams): string[] => TOP_LEVEL_UPDATE.filter((k) => p[k] !== undefined);
/** The top-level update fields ignored because `update` was given too; the tool's result text names them. */
export const ignoredTopLevelUpdate = (p: StatusParams): string[] => (p.update !== undefined ? topLevelUpdateFields(p) : []);

/** A step title as the task matcher compares it: case, spacing and punctuation ignored. */
export const normTitle = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const canMarkOwnerBlocker = (state: StepState): boolean => state === "current" || state === "next";

const STATE_ALIAS: Record<string, StepState> = { todo: "next", pending: "next", active: "current", doing: "current", in_progress: "current", complete: "done", completed: "done", skip: "skipped" };
const line = (s: string) => s.replace(/\s+/g, " ").trim();
const over = (what: string, n: number, cap: number, how: string) => `${what} is ${n} characters; the cap is ${cap}. ${how}`;

/** "owner", or the owner's own name as agents say it (so an agent can write their name). */
function waitKind(raw: string, ownerName: string): ListWaitKind | "none" | null {
  const k = line(raw).toLowerCase().replace(/[\s-]+/g, "_");
  if (k === "none" || (LIST_WAIT_KINDS as readonly string[]).includes(k)) return k as ListWaitKind | "none";
  if (k === "person" || (ownerName.trim() && k === ownerName.trim().toLowerCase())) return "owner";
  return null;
}

// a time readers turn into a Date: outside this range toISOString throws
const stamp = z.number().min(-8.64e15).max(8.64e15);

/** A status as the page reads it; decodeStatus holds every stored row to it. */
export const leadStatusSchema = z.object({
  goal: z.string(),
  steps: z.array(z.object({ id: z.string().optional(), title: z.string(), state: z.enum(STEP_STATES), blocker: z.string().optional(), stage: z.enum(STEP_STAGES).optional(), stageAt: stamp.optional() })),
  waitingOn: z.object({ kind: z.enum(WAIT_KINDS), ref: z.string().nullable(), label: z.string().nullable() }),
  waits: z.array(z.object({ kind: z.enum(LIST_WAIT_KINDS), ref: z.string().nullable(), label: z.string().nullable(), who: z.string().nullable(), since: stamp })).optional(),
  blockers: z.array(z.string()),
  update: z.object({ progress: measureSchema.optional(), workingOn: z.array(z.string()), at: z.string(), needs: z.string(), updateAt: stamp }).nullish(),
  updatedAt: stamp,
  by: z.string(),
});
const storedStatus = leadStatusSchema.extend({
  steps: z.array(z.object({ id: z.string().optional(), title: z.string(), state: z.enum(STEP_STATES), blocker: z.string().optional(), ownerBlocker: z.literal(true).optional(), stage: z.enum(STEP_STAGES).optional(), stageAt: stamp.optional() })),
});

export function decodeStatus(json: string): LeadStatus | null {
  const r = storedStatus.safeParse(fromJson(json));
  return r.success ? (r.data as LeadStatus) : null;
}

/** A status's waits: its list, or (stored before the list) its one waitingOn, dated from the status. */
export function waitsOf(s: Pick<LeadStatus, "waitingOn" | "waits" | "updatedAt">): Wait[] {
  if (s.waits) return s.waits;
  const w = s.waitingOn;
  return w.kind === "none" ? [] : [{ kind: w.kind, ref: w.ref, label: w.label, who: null, since: s.updatedAt }];
}

/** The one wait the legacy waitingOn field holds: the six old kinds only, a newer kind written as external. */
export function legacyWait(w: Wait | undefined): LeadStatus["waitingOn"] {
  if (!w) return { kind: "none", ref: null, label: null };
  if ((WAIT_KINDS as readonly string[]).includes(w.kind)) return { kind: w.kind as WaitKind, ref: w.ref, label: w.label };
  return { kind: "external", ref: w.ref, label: w.label ?? w.who };
}

/** The same wait: kind and ref both match. */
export const sameWait = (a: { kind: string; ref: string | null }, b: { kind: string; ref: string | null }) => a.kind === b.kind && (a.ref ?? null) === (b.ref ?? null);

/**
 * The status to store: the previous one with the fields given replaced (a missing field keeps its old value; null or
 * [] clears it), stamped `now`. A refusal names the field, its size and the cap, as the card caps do.
 */
export function normalizeStatus(
  p: StatusParams,
  prev: LeadStatus | null,
  ctx: { now: number; by: string; ownerName: string; legacySince?: number | null },
): { status: LeadStatus; inheritOwnerBlocker: number[] } | { refusal: string } {
  // a status stored before the list keeps its one wait, dated from the log when the engine knows (legacySince)
  const prevWaits = prev ? (prev.waits ? prev.waits.map((w) => ({ ...w })) : waitsOf(prev).map((w) => ({ ...w, since: ctx.legacySince ?? w.since }))) : [];
  const out: LeadStatus = prev
    ? { ...prev, steps: [...prev.steps], blockers: [...prev.blockers], waitingOn: { ...prev.waitingOn }, waits: prevWaits }
    : { goal: "", steps: [], waitingOn: { kind: "none", ref: null, label: null }, waits: [], blockers: [], updatedAt: ctx.now, by: ctx.by };
  const inheritOwnerBlocker: number[] = [];
  if (p.goal !== undefined) {
    const g = line(p.goal ?? "");
    if (g.length > STATUS_CAPS.goal) return { refusal: over("goal", g.length, STATUS_CAPS.goal, "Say it in one short line") };
    out.goal = g;
  }
  if (p.steps !== undefined) {
    const steps = p.steps ?? [];
    if (steps.length > STATUS_CAPS.steps) return { refusal: `${steps.length} steps; the cap is ${STATUS_CAPS.steps}. Merge small ones into one step` };
    out.steps = [];
    const seen = new Map<string, number>();
    const ids = new Map<string, number>();
    for (const [i, s] of steps.entries()) {
      const title = line(typeof s === "string" ? s : (s.title ?? ""));
      if (!title) return { refusal: `step ${i + 1} has no title` };
      if (title.length > STATUS_CAPS.step) return { refusal: over(`step ${i + 1}'s title`, title.length, STATUS_CAPS.step, "Name the step in a few words") };
      const raw = typeof s === "string" ? "next" : line(s.state ?? "next").toLowerCase().replace(/[\s-]+/g, "_");
      const state = (STEP_STATES as readonly string[]).includes(raw) ? (raw as StepState) : STATE_ALIAS[raw];
      if (!state) return { refusal: `step ${i + 1}'s state "${raw}" is not one of ${STEP_STATES.join(", ")}` };
      // one task per step: the same title twice (case, spacing and punctuation aside), or the same id twice, is refused
      const n = normTitle(title);
      if (seen.has(n)) return { refusal: `steps ${seen.get(n)! + 1} and ${i + 1} have the same title once case, spacing and punctuation are ignored: merge them or name them apart` };
      seen.set(n, i);
      const id = typeof s === "string" ? "" : line(s.id ?? "");
      if (id && ids.has(id)) return { refusal: `steps ${ids.get(id)! + 1} and ${i + 1} both give id ${id}: each task id names one step` };
      if (id) ids.set(id, i);
      const b = typeof s === "string" ? null : s.blocker;
      const blocker = line(typeof b === "string" ? b : (b?.text ?? ""));
      if (blocker.length > STATUS_CAPS.blocker) return { refusal: over(`step ${i + 1}'s blocker`, blocker.length, STATUS_CAPS.blocker, "One line: what stops this step") };
      const mark = typeof b === "object" ? b?.owner : null;
      const canMark = !!blocker && canMarkOwnerBlocker(state);
      if (canMark && mark == null) inheritOwnerBlocker.push(i);
      const owner = canMark && mark === true;
      const rawStage = typeof s === "string" ? "" : line(s.stage ?? "").toLowerCase();
      let stage: StepStage | undefined;
      if (rawStage) {
        if (!(STEP_STAGES as readonly string[]).includes(rawStage)) {
          return { refusal: `step ${i + 1}'s stage "${rawStage}" is not one of ${STEP_STAGES.join(", ")}` };
        }
        if (state !== "done" && state !== "skipped") stage = rawStage as StepStage;
      }
      const prevStep = prev?.steps.find((ps) => (id && ps.id === id) || normTitle(ps.title) === n);
      const stageAt = stage ? (prevStep?.stage === stage && prevStep.stageAt != null ? prevStep.stageAt : ctx.now) : undefined;
      out.steps.push({
        ...(id ? { id } : {}),
        title,
        state,
        ...(blocker ? { blocker } : {}),
        ...(owner ? { ownerBlocker: true as const } : {}),
        ...(stage ? { stage, stageAt } : {}),
      });
    }
  } else {
    out.steps = out.steps.map((step) => {
      if (!step.ownerBlocker || canMarkOwnerBlocker(step.state)) return step;
      const unmarked = { ...step };
      delete unmarked.ownerBlocker;
      return unmarked;
    });
  }
  if (p.waiting_on !== undefined) {
    const raw = p.waiting_on === null ? [] : Array.isArray(p.waiting_on) ? p.waiting_on : [p.waiting_on];
    const list: Wait[] = [];
    for (const [i, w] of raw.entries()) {
      const at = raw.length > 1 ? `waiting_on[${i}]` : "waiting_on";
      const o = typeof w === "string" ? { kind: w, ref: null, label: null, who: null } : w;
      const ref = line(o.ref ?? "") || null;
      const label = line(o.label ?? "") || null;
      const who = line(("who" in o ? o.who : null) ?? "") || null;
      // no kind: what the ref says (a PR link, a thread address), else something outside
      const kind = o.kind ? waitKind(o.kind, ctx.ownerName) : !ref && !label && !who ? "none" : ref && /\/pull\/\d+/.test(ref) ? "pr" : ref?.startsWith("thread:") ? "thread" : "external";
      if (!kind) return { refusal: `${at}.kind "${o.kind}" is not one of ${[...LIST_WAIT_KINDS, "none"].join(", ")}` };
      if (ref && ref.length > STATUS_CAPS.ref) return { refusal: over(`${at}.ref`, ref.length, STATUS_CAPS.ref, "Give one id, address or URL") };
      if (label && label.length > STATUS_CAPS.label) return { refusal: over(`${at}.label`, label.length, STATUS_CAPS.label, "Say what you wait for in a few words") };
      if (who && who.length > STATUS_CAPS.who) return { refusal: over(`${at}.who`, who.length, STATUS_CAPS.who, "Name one person, project or reviewer") };
      if (kind === "none") continue;
      // the same wait as before keeps its start, so its age is how long it has been waited on
      const since = prevWaits.find((x) => sameWait(x, { kind, ref }))?.since ?? ctx.now;
      list.push({ kind, ref, label, who, since });
    }
    if (list.length > STATUS_CAPS.waits) return { refusal: `${list.length} waits; the cap is ${STATUS_CAPS.waits}. Keep the ones that hold you up most` };
    out.waits = list;
    out.waitingOn = legacyWait(list[0]);
  }
  if (p.blockers !== undefined) {
    const raw = typeof p.blockers === "string" ? [p.blockers] : (p.blockers ?? []);
    const marked = raw.findIndex((b) => typeof b === "object" && b.owner);
    if (marked >= 0) return { refusal: `blocker ${marked + 1} is marked owner: put it on the step it stops, as steps[].blocker {text, owner: true}, so its card stays with that task` };
    const list = raw.map((b) => line(typeof b === "string" ? b : (b.text ?? ""))).filter(Boolean);
    if (list.length > STATUS_CAPS.blockers) return { refusal: `${list.length} blockers; the cap is ${STATUS_CAPS.blockers}. Keep the ones that stop you now` };
    for (const [i, b] of list.entries()) if (b.length > STATUS_CAPS.blocker) return { refusal: over(`blocker ${i + 1}`, b.length, STATUS_CAPS.blocker, "One line: what stops you") };
    out.blockers = list;
  }
  // no update but its fields at the top level (a lead on the schema before update): those are the update
  const top = p.update === undefined && topLevelUpdateFields(p).length > 0;
  const upd = top ? { working_on: p.working_on, at: p.at, needs: p.needs } : p.update;
  const f = top ? "" : "update.";
  if (upd !== undefined) {
    if (upd === null) out.update = null;
    else {
      const u = upd;
      const workingOn = (typeof u.working_on === "string" ? [u.working_on] : (u.working_on ?? [])).map(line).filter(Boolean);
      if (!workingOn.length) return { refusal: `${f}working_on is empty: give 1-3 bullets of what you have been working on` };
      if (workingOn.length > STATUS_CAPS.workingOn) return { refusal: `${f}working_on has ${workingOn.length} bullets; the cap is ${STATUS_CAPS.workingOn}. Keep the main ones` };
      for (const [i, b] of workingOn.entries()) if (b.length > STATUS_CAPS.bullet) return { refusal: over(`${f}working_on[${i}]`, b.length, STATUS_CAPS.bullet, "One short line per bullet: shorter, plain words") };
      const at = line(u.at ?? "");
      const needs = line(u.needs ?? "");
      if (at.length > STATUS_CAPS.updateLine) return { refusal: over(`${f}at`, at.length, STATUS_CAPS.updateLine, "Say where it stands in one line: shorter, plain words") };
      if (needs.length > STATUS_CAPS.updateLine) return { refusal: over(`${f}needs`, needs.length, STATUS_CAPS.updateLine, "Say what it needs in one line: shorter, plain words") };
      const progress = p.update?.progress;
      if (progress && progress.done > progress.total) return { refusal: "update.progress.done cannot exceed total" };
      out.update = { workingOn, at, needs, updateAt: ctx.now, ...(progress ? { progress } : {}) };
    }
  }
  const current = out.steps.filter((s) => s.state === "current").length;
  if (current > 1) return { refusal: `${current} steps are current; at most one is. Mark the others done or next` };
  if (!out.goal && out.steps.length === 0) return { refusal: "nothing to publish: give at least goal and steps" };
  out.updatedAt = ctx.now;
  out.by = ctx.by;
  return { status: out, inheritOwnerBlocker };
}

// ---------------------------------------------------------------- words (the page, the Projects line and the nudge)

export function isStale(s: Pick<LeadStatus, "updatedAt">, now: number): boolean {
  return now - s.updatedAt > STATUS_STALE_MS;
}

/** Where the lead is: the current step, else the next one to start, else all done. Numbers count from 1. */
export function position(s: Pick<LeadStatus, "steps">): { at: number; total: number; title: string; kind: "current" | "next" | "done" | "none" } {
  const total = s.steps.length;
  if (!total) return { at: 0, total, title: "", kind: "none" };
  const cur = s.steps.findIndex((x) => x.state === "current");
  if (cur >= 0) return { at: cur + 1, total, title: s.steps[cur]!.title, kind: "current" };
  const next = s.steps.findIndex((x) => x.state === "next");
  if (next >= 0) return { at: next + 1, total, title: s.steps[next]!.title, kind: "next" };
  return { at: total, total, title: "", kind: "done" };
}

/** "Step 3 of 5: Title", "Next: step 3 of 5: Title", "All 5 steps done". */
export function stepHeadline(s: Pick<LeadStatus, "steps">): string {
  const p = position(s);
  if (p.kind === "current") return `Step ${p.at} of ${p.total}: ${p.title}`;
  if (p.kind === "next") return `Next: step ${p.at} of ${p.total}: ${p.title}`;
  if (p.kind === "done") return p.total === 1 ? "The step is done" : `All ${p.total} steps done`;
  return "";
}

export const PLAN_STATES = ["done", "active", "waiting", "blocked", "next"] as const;
export type PlanState = (typeof PLAN_STATES)[number];
export interface Plan {
  /** The steps the lead didn't skip; `i` is the step's index in the status. */
  steps: { i: number; title: string; state: PlanState }[];
  done: number;
  total: number;
  /** The step in progress: the lead's current one unless it is done, else the first one under way. */
  current: { i: number; title: string } | null;
}

/**
 * Plan progress, the one rule the board, the status bar and the List share: a step with a task is done when its task's
 * column is Shipped, and otherwise takes that column's state; a step without a task (or whose task was dropped) is done
 * when the lead ticked it. `columnOf` gives a task's board column, or null for none.
 */
export function planOf(s: Pick<LeadStatus, "steps">, columnOf: (task: string) => string | null): Plan {
  const steps: Plan["steps"] = [];
  let current: Plan["current"] = null;
  s.steps.forEach((x, i) => {
    if (x.state === "skipped") return;
    const col = x.id ? columnOf(x.id) : null;
    const state: PlanState = (col ? col === "shipped" : x.state === "done")
      ? "done"
      : col === "blocked"
        ? "blocked"
        : col === "waiting"
          ? "waiting"
          : x.state === "current" || (col !== null && col !== "planned")
            ? "active"
            : "next";
    if (x.state === "current" && state !== "done" && current === null) current = { i, title: x.title };
    steps.push({ i, title: x.title, state });
  });
  if (!current) {
    const a = steps.find((x) => x.state === "active");
    current = a ? { i: a.i, title: a.title } : null;
  }
  return { steps, done: steps.filter((x) => x.state === "done").length, total: steps.length, current };
}

const BAR_ORDER: Record<PlanState, number> = { done: 0, active: 1, waiting: 2, blocked: 2, next: 3 };
/** The meter's segments, filled from the left: done, in progress, waiting or blocked, to do. */
export const planBar = (p: Plan): PlanState[] => p.steps.map((x) => x.state).sort((a, b) => BAR_ORDER[a] - BAR_ORDER[b]);

/** "4 of 8 done", "All 8 steps done", "" with no steps. */
export function planWords(p: Pick<Plan, "done" | "total">): string {
  if (!p.total) return "";
  if (p.done === p.total) return p.total === 1 ? "The step is done" : `All ${p.total} steps done`;
  return `${p.done} of ${p.total} done`;
}

const PR_NUMBER = /\/pull\/(\d+)/;
/** What the lead waits on, in two or three words ("PR 1301", the owner's name, "thread 22"), or null when it waits on nothing. */
export function waitTarget(w: { kind: ListWaitKind | WaitKind; ref: string | null; label: string | null; who?: string | null }, ownerName: string): string | null {
  switch (w.kind) {
    case "colleague":
      return w.who ?? w.label ?? "a colleague";
    case "lead":
      return w.who ? `the ${w.who} lead` : (w.label ?? "another lead");
    case "deploy":
      return w.label ?? "a deploy";
    case "quota":
      return w.label ?? "a quota";
    case "qa":
      return w.label ?? "QA";
    case "none":
      return null;
    case "owner":
      return ownerName;
    case "pr": {
      const n = w.ref ? PR_NUMBER.exec(w.ref)?.[1] : null;
      return n ? `PR ${n}` : (w.label ?? "a PR");
    }
    case "thread": {
      const m = w.ref ? /^thread:[^:]+:(\d+)$/.exec(w.ref) : null;
      return m ? `thread ${m[1]}` : (w.label ?? w.ref ?? "a thread");
    }
    case "ci":
      return "CI";
    case "external":
      return w.label ?? (w.ref ? hostOf(w.ref) : null) ?? "something outside";
  }
}
const hostOf = (ref: string) => {
  try {
    return new URL(ref).host || null;
  } catch {
    return ref;
  }
};

/** The Projects list's line: "step 3/5 · waiting on PR 1301". */
export function statusLine(s: Pick<LeadStatus, "steps" | "waitingOn" | "waits">, ownerName: string): string {
  const p = position(s);
  const step = p.kind === "current" ? `step ${p.at}/${p.total}` : p.kind === "next" ? `next ${p.at}/${p.total}` : p.kind === "done" ? `done ${p.total}/${p.total}` : null;
  const first = s.waits ? s.waits[0] : s.waitingOn;
  const on = first ? waitTarget(first, ownerName) : null;
  return [step, on ? `waiting on ${on}` : null].filter(Boolean).join(" · ");
}
