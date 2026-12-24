import { defineRpcContract } from "@get-bb/plugin-sdk";
import { humanOnly, ownerActionDetail, ownerActionLine } from "./owner-action-schema.ts";
import { z } from "zod";
import { blockSchema, pointSchema } from "./blocks.ts";
import { reportSchema, runnerSchema } from "./core/run-progress.ts";
import { leadStatusSchema, PLAN_STATES, STEP_STAGES, STEP_STATES } from "./core/status.ts";
import { PROJECT_RE } from "./core/model.ts";
import { PROJECT_ORDER_MODES, type ProjectOrderMode } from "./core/project-order.ts";
export { PROJECT_ORDER_MODES, type ProjectOrderMode };
import { jobMapDeleteBody, jobMapSetBody, profileDeleteBody, profileSaveBody } from "./core/profiles.ts";
import { wakeRuleProposalDecisionBody, wakeRuleResetBody, wakeRuleTierBody, wakeRuleWindowBody, URGENCY_TIERS } from "./core/wake-rules.ts";
import { THREAD_PERMISSION_MODES } from "./core/provider.ts";
export { jobMapDeleteBody, jobMapSetBody, profileDeleteBody, profileSaveBody, wakeRuleProposalDecisionBody, wakeRuleResetBody, wakeRuleTierBody, wakeRuleWindowBody };

export { leadStatusSchema };
import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGES } from "./core/direct-images.ts";
export { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_IMAGES };

export const PLUGIN_ID = "orchestrator";
export const WRITE_BASE = `/api/v1/plugins/${PLUGIN_ID}/http`;
export const CHANGED_CHANNEL = "changed";
export const FOCUS_CHANNEL = "focus";

const opt = z.object({ id: z.string(), label: z.string(), detail: z.string(), recommended: z.boolean() });

const supersedes = z.array(z.string()).optional();

const prSchema = z.object({ url: z.string().nullable(), number: z.number().nullable(), state: z.string().nullable(), attention: z.string().nullable(), checks: z.string().nullable() });

const scopeNoteSchema = z.object({ id: z.string(), text: z.string(), at: z.number() });
export const scopeDiscussionSchema = z.object({
  nextActor: z.enum(["lead", "owner"]).nullable(),
  turn: z.number().int(),
  pendingNotes: z.array(scopeNoteSchema),
  replies: z.array(scopeNoteSchema.extend({ replyTo: z.string(), replyToText: z.string() })),
  latestRevisionReason: z.string().nullable(),
});
export type ScopeDiscussion = z.infer<typeof scopeDiscussionSchema>;
export type ScopeDelta = { id: string; revision: number; discussion: ScopeDiscussion };

export const cardSchema = z.object({
  discussion: scopeDiscussionSchema.optional(),
  id: z.string(),
  rev: z.number(),
  kind: z.enum(["question", "plan"]).optional(),
  project: z.string().nullable(),
  asker: z.string(),
  origin: z.string(),
  title: z.string(),
  question: z.string(),
  context: z.string(),
  options: z.array(opt),
  boardReview: z.object({ deliverable: z.string(), rev: z.number() }).optional(),
  allowText: z.boolean(),
  askedAt: z.string(),
  escalated: z.boolean(),
  merge: z.boolean(),
  deferredUntil: z.string().nullable(),
  deferred: z.boolean(),
  returnedAt: z.string().nullable(),
  blocks: z.array(blockSchema),
  prs: z.array(prSchema),
  supersedes,
  queued: z.number().optional(),
  scopingDone: z.object({ summary: z.string(), projectMd: z.string() }).nullable().optional(),
  scopeTask: z.string().nullable().optional(),
  revised: z.number().optional(),
  prSize: z.object({ url: z.string(), line: z.string(), changed: z.string().nullable() }).nullable().optional(),
});
export type Card = z.infer<typeof cardSchema>;

export const presetSchema = z.object({ id: z.enum(["1h", "evening", "tomorrow", "manual"]), label: z.string(), until: z.string().nullable() });
export type Preset = z.infer<typeof presetSchema>;

export const questionSchema = z.object({
  id: z.string(),
  prompt: z.string(),
  shortLabel: z.string().nullable(),
  allowFreeText: z.boolean(),
  multiSelect: z.boolean(),
  required: z.boolean(),
  options: z.array(z.object({ label: z.string(), value: z.string(), description: z.string().nullable() })),
});

export const interactionSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  address: z.string(),
  title: z.string(),
  kind: z.string(),
  since: z.string().nullable(),
  questions: z.array(questionSchema),
});

const ownerActionSchema = z.object({
  id: z.string(), project: z.string(), key: z.string(), title: z.string(), url: z.httpUrl().nullable(),
  state: z.enum(["requested", "accepted", "agent", "done", "withdrawn"]), actor: z.string(), note: z.string(), rev: z.number(), updated: z.number(),
  due_at: z.number().nullish(), confirmed_at: z.number().nullish(), stale: z.boolean().optional(),
  requested_at: z.number().optional(), requester: z.string().optional(),
  human_only: humanOnly.nullish(),
  action: ownerActionDetail.nullish(), action_unavailable: z.boolean().optional(),
  manual: ownerActionLine(300).nullish(),
});
export type OwnerAction = z.infer<typeof ownerActionSchema>;
const ownerActionTarget = { id: z.string(), rev: z.number().int() };
export const ownerActionBody = z.union([
  z.strictObject({ ...ownerActionTarget, state: z.enum(["accepted", "done", "withdrawn"]) }),
  z.strictObject({ ...ownerActionTarget, state: z.enum(["reply", "done"]), note: z.string().trim().min(1).max(600) }),
]);
export type OwnerActionWrite = z.infer<typeof ownerActionBody>;

export const needsYouSchema = z.object({
  actions: z.array(ownerActionSchema).optional(),
  recentlyWithdrawn: z.array(ownerActionSchema).optional(),
  cards: z.array(cardSchema),
  deferred: z.array(cardSchema),
  triaging: z.array(z.object({ id: z.string(), title: z.string(), origin: z.string(), project: z.string().nullable(), dueAt: z.string().nullable() })),
  interactions: z.array(interactionSchema),
  presets: z.array(presetSchema),
  badge: z.number(),
});
export type NeedsYou = z.infer<typeof needsYouSchema>;

export const watchWaitSchema = z.object({
  id: z.string(),
  owner: z.string(),
  ownerLive: z.boolean(),
  ref: z.string(),
  about: z.string(),
  prUrl: z.string(),
  when: z.string(),
  createdAt: z.number(),
  reading: z.object({ state: z.string().nullable(), checks: z.string().nullable(), review: z.string().nullable(), attention: z.string().nullable(), source: z.enum(["bb", "gh"]), changedAt: z.number(), readAt: z.number().nullable() }).nullable(),
});
export const watchJobSchema = z.object({
  id: z.string(),
  what: z.string(),
  kind: z.enum(["every", "after"]),
  interval: z.string(),
  setting: z.string().nullable(),
  value: z.number().nullable(),
  unit: z.enum(["min", "s"]).nullable(),
  off: z.boolean(),
  last: z.number().nullable(),
  next: z.number().nullable(),
  command: z.string().nullable(),
});
export const watchersSchema = z.object({ waits: z.array(watchWaitSchema), jobs: z.array(watchJobSchema), conditions: z.array(z.string()) });
export type Watchers = z.infer<typeof watchersSchema>;

export const personaSchema = z.object({
  name: z.string(),
  title: z.string(),
  image: z.string(),
  credit: z.string().nullable(),
  team: z.array(z.string()),
  teamDex: z.array(z.number().nullable()).optional(),
  roster: z.array(z.string()).optional(),
  partner: z.string().nullable(),
  type: z.string().nullish(),
});
export type AgentPersona = z.infer<typeof personaSchema>;

export const boardSchema = z.object({
  rows: z.array(z.object({ id: z.string(), kind: z.string(), from: z.string().nullable(), project: z.string().nullable(), title: z.string(), body: z.string(), ref: z.string().nullable(), at: z.number() })),
  dead: z.array(z.object({ id: z.string(), recipient: z.string(), sender: z.string(), kind: z.string(), body: z.string(), note: z.string().nullable(), createdAt: z.number() })),
  agents: z.array(z.object({ threadId: z.string(), address: z.string(), role: z.string(), project: z.string().nullable(), status: z.string(), mon: z.string().nullable(), monType: z.string().nullable(), dex: z.number().nullish(), persona: personaSchema.nullish() })),
  rules: z.array(z.object({ id: z.string(), text: z.string(), project: z.string().nullable(), kinds: z.array(z.string()), expiresAt: z.number().nullable(), source: z.string(), createdAt: z.number(), revokedAt: z.number().nullable() })),
  decisions: z.array(z.object({ id: z.string(), state: z.string(), title: z.string(), origin: z.string(), asker: z.string(), level: z.string(), answer: z.string().nullable(), ack: z.string().nullable(), updatedAt: z.string() })),
  directUnread: z.array(z.string()).optional(),
  moves: z.array(z.object({ from: z.string(), to: z.string().nullable(), address: z.string(), failed: z.array(z.string()) })).optional(),
  watchers: watchersSchema.optional(),
});
export type Board = z.infer<typeof boardSchema>;

export const planSchema = z.object({
  steps: z.array(z.object({ i: z.number(), title: z.string(), state: z.enum(PLAN_STATES) })),
  done: z.number(),
  total: z.number(),
  current: z.object({ i: z.number(), title: z.string() }).nullable(),
});

export const summaryWaitSchema = z.object({
  source: z.enum(["lead", "live"]),
  kind: z.string(),
  ref: z.string().nullable(),
  who: z.string().nullable(),
  label: z.string().nullable(),
  since: z.number().nullable(),
  unchanged: z.boolean(),
  note: z.string().nullable(),
});
export const staleReplyWaitSchema = z.object({
  id: z.string(),
  who: z.string(),
  label: z.string(),
  since: z.number(),
  expired: z.boolean(),
});
export type StaleReplyWait = z.infer<typeof staleReplyWaitSchema>;

export const projectSummarySchema = z.object({
  motion: z.enum(["held", "nolead", "moving", "waiting", "quiet"]),
  threads: z.object({ working: z.number(), total: z.number() }),
  leadWorking: z.boolean(),
  needsYou: z.object({ count: z.number(), id: z.string().nullable(), title: z.string().nullable(), question: z.string().nullable(), since: z.number().nullable() }),
  waits: z.array(summaryWaitSchema),
  staleWaits: z.array(staleReplyWaitSchema).optional(),
  blockers: z.array(z.string()),
  statusOutOfDate: z.boolean(),
  done: z.object({ text: z.string(), at: z.number(), kind: z.enum(["deliverable", "merged", "report"]) }).nullable(),
  last: z.object({ text: z.string(), at: z.number() }).nullable(),
  leadIdleSince: z.number().nullable(),
});
export type SummaryWait = z.infer<typeof summaryWaitSchema>;
export const directMessageSchema = z.object({
  id: z.string(),
  text: z.string(),
  at: z.number(),
  followUp: z.string().nullable(),
  state: z.string(),
  outcome: z.string().nullable(),
  note: z.string().nullable(),
  answeredAt: z.number().nullable(),
  unread: z.boolean().optional(),
  images: z.array(z.object({ name: z.string() })).optional(),
});
export const directLineSchema = z.object({ messages: z.array(directMessageSchema), unread: z.boolean() });
export type DirectLine = z.infer<typeof directLineSchema>;

export const projectBookSchema = z.object({
  decided: z.array(z.object({ id: z.string(), title: z.string(), answer: z.string(), at: z.number() })),
  done: z.array(z.object({ kind: z.enum(["deliverable", "merged", "report"]), text: z.string(), at: z.number(), ref: z.string().nullable(), state: z.string().nullable() })),
  merged: z.array(z.object({ number: z.number().nullable(), url: z.string().nullable(), at: z.number() })),
  mergedTotal: z.number(),
  since: z.array(z.object({ text: z.string(), since: z.number(), bound: z.boolean() })),
  pins: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(["file", "link", "deliverable"]),
      title: z.string(),
      icon: z.enum(["page", "doc", "link", "box"]),
      path: z.string().nullable(),
      hostId: z.string().nullable(),
      url: z.string().nullable(),
      deliverable: z.string().nullable(),
      updatedAt: z.number().nullable(),
      rev: z.number().nullable(),
      missing: z.boolean(),
    }),
  ).optional(),
});
export type ProjectBook = z.infer<typeof projectBookSchema>;
export const cardHitsSchema = z.array(z.object({ id: z.string(), project: z.string().nullable(), title: z.string(), answer: z.string(), at: z.number() }));
export type CardHits = z.infer<typeof cardHitsSchema>;

export const projectsSchema = z.array(
  z.object({
    slug: z.string(),
    name: z.string().nullable().optional(),
    priority: z.enum(["urgent", "high", "normal", "low"]),
    heldAt: z.number().nullable(),
    archivedAt: z.number().nullable(),
    createdAt: z.number().optional(),
    mode: z.enum(["scoping", "active"]).optional(),
    lead: z.object({ address: z.string(), threadId: z.string(), status: z.string(), mon: z.string().nullable(), persona: personaSchema.nullish() }).nullable(),
    threads: z.number(),
    openPlans: z.number(),
    status: leadStatusSchema.nullable(),
    reportedProgress: reportSchema.optional(),
    runs: z.array(runnerSchema).optional(),
    plan: planSchema.nullish(),
    monType: z.string().nullable(),
    summary: projectSummarySchema.nullish(),
    trail: z.array(z.object({ delivery:z.string().nullable(), steer:z.boolean(), id:z.string(), text:z.string(), at:z.number(), copied:z.boolean(), ackAt:z.number().nullable(), note:z.string().nullable(),
      next:z.object({ kind:z.enum(["status","report"]), at:z.number(), text:z.string() }).nullable() })).optional(),
    direct: directLineSchema.nullish(),
    prs: z.array(z.object({ number: z.number(), url: z.string(), state: z.string(), checks: z.string().nullable(), review: z.string().nullable(), attention: z.string().nullable(), seenAt: z.number().optional() })).optional(),
    handedOff: z.array(z.object({ pr: z.string(), owner: z.string(), note: z.string().nullable(), at: z.number(), thread: z.string() })).optional(),
    tasks: z.array(z.object({ id: z.string(), name: z.string(), planner: z.string().nullable() })).optional(),
  }),
);
export type Projects = z.infer<typeof projectsSchema>;
/** Each plan carries `at`, the updatedAt of the status it was built from, so a reader never pairs it with a newer status. */
export const plansSchema = z.array(z.object({ slug: z.string(), at: z.number(), plan: planSchema }));
export type Plans = z.infer<typeof plansSchema>;

export const agentsSchema = z.array(
  z.object({
    threadId: z.string(),
    address: z.string(),
    role: z.string(),
    project: z.string().nullable(),
    monType: z.string().nullable(),
    priority: z.string().nullable(),
    held: z.boolean(),
    status: z.string(),
    engineStatus: z.string(),
    idleAt: z.number().nullable(),
    title: z.string().nullable(),
    lastReport: z.string().nullable(),
    lastReportAt: z.number().nullable().optional(),
    provider: z.string().nullable(),
    mon: z.string().nullable(),
    form: z.string().nullable(),
    formDex: z.number().nullish(),
    persona: personaSchema.nullish(),
    level: z.number(),
    xp: z.number(),
    xpThis: z.number(),
    xpNext: z.number(),
    model: z.string().nullable(),
    usedTokens: z.number().nullable(),
    contextWindow: z.number().nullable(),
    branch: z.string().nullable(),
    pr: prSchema.extend({ review: z.string().nullable(), seenAt: z.number().optional() }).nullable(),
    unread: z.boolean(),
    flags: z.array(z.string()),
    scopeTask: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
    taskId: z.string().nullable().optional(),
    sectionId: z.string().nullable().optional(),
    projectId: z.string().nullable().optional(),
    stage: z.enum(STEP_STAGES).nullable().optional(),
    stageAt: z.number().nullable().optional(),
  }),
);
const rosterSchema = agentsSchema.element.pick({ threadId: true, address: true, role: true, project: true,
  priority: true, status: true, mon: true, monType: true, persona: true, level: true, form: true, formDex: true, unread: true,
  sectionId: true, projectId: true }).array();
export type Roster = z.infer<typeof rosterSchema>;
export type Agents = z.infer<typeof agentsSchema>;

export const projectHistorySchema = z.object({
  slug: z.string(),
  now: z.number(),
  start: z.number(),
  logSince: z.number().nullable(),
  rows: z.array(
    z.object({
      address: z.string(),
      role: z.string(),
      live: z.boolean(),
      parent: z.string().nullable(),
      holders: z.array(
        z.object({
          threadId: z.string(),
          from: z.number(),
          to: z.number().nullable(),
          provider: z.string().nullable(),
          segments: z.array(z.object({ from: z.number(), to: z.number(), state: z.enum(["working", "idle", "blocked", "released", "unknown", "nolog"]) })),
        }),
      ),
      marks: z.array(z.object({ at: z.number(), kind: z.enum(["pr-open", "pr-draft", "pr-merged", "pr-closed", "handoff", "resolve", "mode"]), label: z.string(), url: z.string().nullable() })),
      asks: z.array(z.object({ id: z.string(), title: z.string(), from: z.number(), to: z.number().nullable() })),
      prs: z.array(z.object({ url: z.string(), number: z.number().nullable(), state: z.string() })),
    }),
  ),
  deps: z.array(
    z.object({
      from: z.string(),
      on: z.string(),
      kind: z.enum(["card", "held", "deferred", "hold", "dead", "reply", "pr", "ci", "review"]),
      label: z.string(),
      since: z.number().nullable(),
      ref: z.string().nullable(),
      block: z.boolean(),
    }),
  ),
});
export type ProjectHistory = z.infer<typeof projectHistorySchema>;

export const outputsSchema = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    kind: z.enum(["doc", "video", "image", "report", "link"]),
    path: z.string().nullable(),
    url: z.string().nullable(),
    hostId: z.string().nullable(),
    note: z.string().nullable(),
    project: z.string().nullable(),
    author: z.string(),
    at: z.number(),
    gone: z.boolean(),
  }),
);
export type Outputs = z.infer<typeof outputsSchema>;

export const GUIDE_IMAGE = "/docs/projects-now.png";
export const PROOF_ROUTE = "/proof";
export const proofSchema = z.object({
  id: z.string(),
  kind: z.enum(["image", "video", "text", "doc", "pr", "link"]),
  caption: z.string(),
  path: z.string().nullable(),
  url: z.string().nullable(),
  hostId: z.string().nullable(),
  pr: prSchema.nullable(),
  source: z.string().nullable().optional(),
  stored: z.enum(["copied", "too_big", "missing", "failed"]).optional(),
  bytes: z.number().optional(),
});
const revisionSchema = z.object({ rev: z.number(), summary: z.string(), at: z.string(), proof: z.array(proofSchema), blocks: z.array(blockSchema), points: z.array(pointSchema), prs: z.array(prSchema) });
export const deliverableSchema = z.object({
  id: z.string(),
  project: z.string().nullable(),
  lead: z.string(),
  leadMon: z.string().nullable(),
  leadPersona: personaSchema.nullish(),
  title: z.string(),
  summary: z.string(),
  state: z.enum(["review", "approved", "changes", "withdrawn"]),
  rev: z.number(),
  createdAt: z.number(),
  updatedAt: z.number(),
  revisions: z.array(revisionSchema),
  feedback: z.array(z.object({ rev: z.number(), by: z.string(), text: z.string().nullable(), at: z.string(), outcome: z.enum(["approved", "changes"]) })),
  withdrawn: z.object({ at: z.string(), reason: z.string().nullable() }).nullable(),
  next: z
    .object({ text: z.string(), rev: z.number(), at: z.string(), item: z.string(), state: z.enum(["open", "closed", "dead"]), outcome: z.string().nullable(), note: z.string().nullable(), closedAt: z.number().nullable() })
    .nullable(),
  scope: z.boolean().optional(),
  scopeTask: z.string().optional(),
  folder: z.string().optional(),
  board: z.object({ id: z.string(), card: z.string().optional(), record: z.string().nullable(), flag: z.string().nullable() }).optional(),
});
export type Deliverables = z.infer<typeof deliverableSchema>[];
export const deliverableRowSchema = deliverableSchema.omit({ revisions: true }).extend({
  latest: z.object({ rev: z.number(), summary: z.string(), at: z.string(), proofs: z.number(), shot: proofSchema.nullable() }).nullable(),
  revisions: z.array(revisionSchema).nullable(),
});
export const deliverablesSchema = z.array(deliverableRowSchema);
export type DeliverableRows = z.infer<typeof deliverablesSchema>;
export const deliverableIndexSchema = z.array(
  z.object({ id: z.string(), rev: z.number(), updatedAt: z.number(), revisions: z.array(z.object({ rev: z.number(), summary: z.string(), at: z.string(), points: z.array(pointSchema), proof: z.array(proofSchema.omit({ pr: true })) })) }),
);
export type DeliverableIndex = z.infer<typeof deliverableIndexSchema>;

export const folderFileSchema = z.object({ path: z.string(), name: z.string(), kind: z.enum(["images", "videos", "artifacts"]), bytes: z.number(), at: z.number(), dir: z.boolean() });
export const deliverableFoldersSchema = z.object({
  hostId: z.string().nullable(),
  folders: z.record(z.string(), z.object({ folder: z.string(), readme: z.string().nullable(), files: z.array(folderFileSchema) })),
});
export type DeliverableFolders = z.infer<typeof deliverableFoldersSchema>;
export type FolderFile = z.infer<typeof folderFileSchema>;

export const scopeSchema = z.object({
  projects: z.array(
    z.object({
      slug: z.string(),
      cards: z.array(cardSchema),
      whole: z.boolean().optional(),
      tasks: z
        .array(
          z.object({
            id: z.string(),
            name: z.string(),
            openedAt: z.number(),
            planner: z
              .object({ address: z.string(), threadId: z.string(), title: z.string().nullable(), status: z.string(), idleAt: z.number().nullable().optional(), report: z.object({ text: z.string(), at: z.number() }).nullable().optional() })
              .nullable()
              .optional(),
          }),
        )
        .optional(),
    }),
  ),
  badge: z.number(),
});
export type Scope = z.infer<typeof scopeSchema>;

export const pathwaysErrorKindSchema = z.enum([
  "invalid-record",
  "auth",
  "rate-limit",
  "timeout",
  "server",
  "graphql",
  "map-missing",
  "project-missing",
  "network",
]);
export type PathwaysErrorKind = z.infer<typeof pathwaysErrorKindSchema>;

export const pathwaysSchema = z.object({
  error: z.string().nullable(),
  errorKind: pathwaysErrorKindSchema.nullable().optional(),
  notice: z.string().nullable().optional(),
  map: z.object({
    identifier: z.string(), title: z.string(), url: z.string(),
    source: z.enum(["linear", "orchestrator"]).optional(),
    tickets: z.array(z.object({ identifier: z.string(), title: z.string(), url: z.string(), state: z.object({ type: z.string(), name: z.string() }), priority: z.number(), estimate: z.number().nullable(), type: z.string(), assignee: z.string().nullable(), unknown: z.array(z.string()), blockers: z.array(z.string()), displayState: z.enum(["done", "needs-you", "blocked", "claimed", "unknown", "ready"]), waitsOnYou: z.boolean(), readiness: z.object({ state: z.enum(["ready", "needs decision", "needs proof plan"]), reasons: z.array(z.string()), source: z.string() }), prLink: z.object({ state: z.enum(["missing", "linked", "ambiguous"]), urls: z.array(z.string()), source: z.enum(["attachment", "description", "both"]).nullable() }), prs: z.array(z.object({ pr: z.object({ url: z.string(), state: z.enum(["unavailable", "blocked", "ready", "merged", "closed"]), number: z.number().nullable(), title: z.string().nullable(), draft: z.boolean().nullable(), head: z.string().nullable(), createdAt: z.number().nullable(), headCommittedAt: z.number().nullable(), checksPendingSince: z.number().nullable(), reviews: z.array(z.object({ login: z.string(), state: z.string(), sha: z.string(), submittedAt: z.number().nullable() })), staleReviewDismissal: z.boolean().nullable(), requiredApprovals: z.number().nullable(), review: z.string(), checks: z.string(), mergeability: z.string(), reason: z.string(), retrievedAt: z.number() }), proof: z.object({ state: z.enum(["unrecorded", "stale", "partial", "blocked", "verified"]), verifiedSha: z.string().nullable(), liveInterface: z.string().nullable(), qaPacketUrl: z.string().nullable(), missing: z.array(z.string()), sourceUrl: z.string().nullable(), sourceLabel: z.string().nullable(), observedAt: z.number().nullable() }), waitLane: z.object({ head: z.string().nullable(), reviewFreshness: z.enum(["current", "stale", "older accepted", "unknown"]), steps: z.array(z.object({ kind: z.enum(["check run", "human review", "QA", "draft decision", "merge go"]), state: z.enum(["done", "pending", "blocked", "unknown"]), since: z.number().nullable(), owner: z.string().nullable(), note: z.string() })) }) })), pr: z.object({ url: z.string(), state: z.enum(["unavailable", "blocked", "ready", "merged", "closed"]), number: z.number().nullable(), title: z.string().nullable(), draft: z.boolean().nullable(), head: z.string().nullable(), createdAt: z.number().nullable(), headCommittedAt: z.number().nullable(), checksPendingSince: z.number().nullable(), reviews: z.array(z.object({ login: z.string(), state: z.string(), sha: z.string(), submittedAt: z.number().nullable() })), staleReviewDismissal: z.boolean().nullable(), requiredApprovals: z.number().nullable(), review: z.string(), checks: z.string(), mergeability: z.string(), reason: z.string(), retrievedAt: z.number() }).nullable(), proof: z.object({ state: z.enum(["unrecorded", "stale", "partial", "blocked", "verified"]), verifiedSha: z.string().nullable(), liveInterface: z.string().nullable(), qaPacketUrl: z.string().nullable(), missing: z.array(z.string()), sourceUrl: z.string().nullable(), sourceLabel: z.string().nullable(), observedAt: z.number().nullable() }).nullable(), waitLane: z.object({ head: z.string().nullable(), reviewFreshness: z.enum(["current", "stale", "older accepted", "unknown"]), steps: z.array(z.object({ kind: z.enum(["check run", "human review", "QA", "draft decision", "merge go"]), state: z.enum(["done", "pending", "blocked", "unknown"]), since: z.number().nullable(), owner: z.string().nullable(), note: z.string() })) }).nullable(), choices: z.array(z.object({ label: z.string(), detail: z.string() })).optional(), decisionDraft: z.object({ ticketId: z.string(), ticketUrl: z.string(), title: z.string(), question: z.string(), context: z.string(), options: z.array(z.object({ label: z.string(), detail: z.string() })), affected: z.array(z.string()) }).nullable(), decision: z.object({ state: z.enum(["missing", "ambiguous", "linked"]), cardId: z.string().nullable(), cardState: z.string().nullable(), title: z.string().nullable(), waiting: z.boolean(), direct: z.array(z.string()), transitive: z.array(z.string()) }), preflight: z.object({ state: z.enum(["not planned", "needs access", "unknown", "blocked", "declared"]), environment: z.string().nullable(), verifier: z.string().nullable(), ownerAction: z.string().nullable(), accessTicket: z.string().nullable(), gaps: z.array(z.string()), source: z.string() }) })),
    external: z.array(z.object({ identifier: z.string(), title: z.string().optional(), url: z.string().optional(), state: z.object({ type: z.string() }) })),
    edges: z.array(z.object({ from: z.string(), to: z.string(), type: z.enum(["blocks", "sub-issue", "related"]) })),
    fog: z.array(z.string()), frontier: z.array(z.string()), claimed: z.array(z.string()), blocked: z.array(z.string()), firstPath: z.array(z.string()),
    ownerActions: z.array(z.object({ identifier: z.string(), url: z.string(), action: z.string(), kind: z.enum(["sign-in", "permission", "approval", "other"]), affected: z.array(z.string()), next: z.string().nullable(), neededBefore: z.number().nullable(), onlyOpenBlocker: z.boolean() })),
    cycles: z.array(z.array(z.string())).optional(),
    ahead: z.array(z.object({ kind: z.enum(["owner-action", "decision", "access"]), ticketId: z.string(), label: z.string(), unblocks: z.array(z.string()), neededBefore: z.number().nullable() })).optional(),
  }).nullable(),
  retro: z.object({ finished: z.array(z.object({ label: z.string(), url: z.string(), prUrl: z.string().nullable() })), mergedPrs: z.array(z.object({ ticket: z.string(), url: z.string() })), decisions: z.array(z.object({ id: z.string(), title: z.string() })), stalled: z.array(z.object({ label: z.string(), url: z.string(), kind: z.string(), durationMs: z.number() })), doc: z.string().nullable(), hostId: z.string().nullable() }).nullable(),
});
export type Pathways = z.infer<typeof pathwaysSchema>;
export const pathwaysViewSchema = pathwaysSchema.extend({ fetchedAt: z.number().nullable(), refreshing: z.boolean() });

export const projectOrderSchema = z.array(z.object({ slug: z.string(), monType: z.string().nullable() }));
export type ProjectOrder = z.infer<typeof projectOrderSchema>;

export const projectOrderModeSchema = z.enum(PROJECT_ORDER_MODES);
export const projectOrderPrefSchema = z.object({
  mode: projectOrderModeSchema,
  slugs: z.array(z.string()),
  saved: z.boolean(),
});
export type ProjectOrderPref = z.infer<typeof projectOrderPrefSchema>;
export const projectOrderPreviewsSchema = z.object({
  needsYou: z.array(z.string()),
  recent: z.array(z.string()),
});
export type ProjectOrderPreviews = z.infer<typeof projectOrderPreviewsSchema>;
export const projectOrderSetBody = z
  .object({
    mode: projectOrderModeSchema,
    slugs: z.array(z.string().min(1).max(120)).max(500).optional(),
  })
  .strict();

export const configSchema = z.object({ ownerName: z.string(), cosTitle: z.string(), linearWorkspace: z.string().optional(), linearTeams: z.array(z.string()).optional(), hiddenTabs: z.array(z.string()).optional(), pageBackground: z.string().optional(), contentWidth: z.string().optional(), shown: z.array(z.string()).optional(), reviewQueueDryRun: z.boolean().optional(), projectNames: z.record(z.string(), z.string()).optional() });
export type Config = z.infer<typeof configSchema>;

export const feedMsgSchema = z.object({
  id: z.string(),
  who: z.string(),
  text: z.string(),
  at: z.number(),
  rev: z.number().nullable(),
  state: z.string().nullable(),
  tone: z.enum(["ok", "warn"]).nullable(),
  resend: z.boolean(),
  images: z.number(),
  isNew: z.boolean(),
});
export type FeedMsg = z.infer<typeof feedMsgSchema>;
export const feedPostSchema = z.object({
  key: z.string(),
  kind: z.enum(["card", "prompt", "deliverable", "status", "merge", "alarm", "dead", "message"]),
  author: z.string(),
  project: z.string().nullable(),
  line: z.string().nullable(),
  lineLive: z.boolean(),
  held: z.boolean(),
  to: z.string().nullable(),
  title: z.string(),
  text: z.string(),
  at: z.number(),
  activity: z.number(),
  scope: z.boolean(),
  needsOwner: z.boolean(),
  isNew: z.boolean(),
  outcome: z.string().nullable(),
  card: z.object({ discussion: scopeDiscussionSchema.optional(), id: z.string(), rev: z.number(), options: z.array(opt), allowText: z.boolean(), merge: z.boolean(), replacement: z.string().optional(), supersedes }).nullable(),
  deliverable: z.object({ id: z.string(), rev: z.number(), state: z.string(), shots: z.number(), thumb: z.string().nullable(), thumbFile: z.object({ hostId: z.string().nullable(), path: z.string().nullable() }).nullable().optional() }).nullable(),
  status: z.object({ steps: z.array(z.object({ title: z.string(), state: z.string() })), needs: z.string().nullable() }).nullable(),
  url: z.string().nullable(),
  prompt: z.object({ threadId: z.string(), id: z.string() }).nullable(),
  replies: z.number(),
  thread: z.array(feedMsgSchema),
  earlier: z.number(),
  self: feedMsgSchema.nullable(),
});
export type FeedPost = z.infer<typeof feedPostSchema>;
export const FEED_FILTERS = ["all", "needs", "delivered", "alerts"] as const;
export const feedSchema = z.object({
  posts: z.array(feedPostSchema),
  cursor: z.string().nullable(),
  seen: z.number(),
  newCount: z.number(),
  counts: z.object({ needsYou: z.number(), delivered: z.number(), alerts: z.number() }),
  leftOutSince: z.number(),
  now: z.number(),
  last: feedMsgSchema.extend({ to: z.string(), about: z.string() }).nullable(),
  turnsAt: z.number().nullable(),
});
export type Feed = z.infer<typeof feedSchema>;

export const BOARD_COLUMNS = ["planned", "in_progress", "in_review", "waiting", "blocked", "shipped"] as const;
export type BoardColumn = (typeof BOARD_COLUMNS)[number];
export const COLUMN_LABEL: Record<BoardColumn, string> = { planned: "Planned", in_progress: "In progress", in_review: "In review", waiting: "Waiting on you", blocked: "Blocked", shipped: "Shipped" };
const boardThreadSchema = z.object({ address: z.string(), threadId: z.string(), state: z.enum(["working", "idle", "blocked", "released", "unknown"]), live: z.boolean(), stage: z.enum(STEP_STAGES).nullable().optional(), stageAt: z.number().nullable().optional() });
const boardPrSchema = z.object({
  url: z.string(),
  number: z.number().nullable(),
  state: z.string().nullable(),
  checks: z.string().nullable(),
  review: z.string().nullable(),
  attention: z.string().nullable(),
  wait: z.enum(["ci", "review", "merge", "blocked"]).nullable(),
  at: z.number(),
  thread: z.string().nullable(),
  source: z.enum(["orchestrator", "github"]),
});
const boardDeliverableSchema = z.object({ id: z.string(), title: z.string(), state: z.string(), rev: z.number(), at: z.number(), approvedAt: z.number().nullable() });
const boardCardSchema = z.object({ id: z.string(), title: z.string(), kind: z.enum(["question", "plan"]).optional(), level: z.string(), state: z.string(), askedAt: z.number().nullable(), ownerWaits: z.boolean(), deferred: z.boolean(), held: z.boolean(), scope: z.boolean().optional() });
const boardAttachmentsSchema = z.object({ threads: z.array(boardThreadSchema), prs: z.array(boardPrSchema), deliverables: z.array(boardDeliverableSchema), cards: z.array(boardCardSchema) });
export const boardTaskSchema = boardAttachmentsSchema.extend({
  id: z.string(),
  project: z.string(),
  title: z.string(),
  state: z.enum(["open", "shipped", "dropped"]),
  step: z.object({ n: z.number(), state: z.enum(STEP_STATES), stage: z.enum(STEP_STAGES).optional(), stageAt: z.number().optional() }).nullable(),
  column: z.enum(BOARD_COLUMNS),
  derived: z.enum(BOARD_COLUMNS),
  since: z.number().nullable(),
  why: z.string(),
  hand: z.object({ column: z.enum(BOARD_COLUMNS), at: z.number(), holds: z.boolean() }).nullable(),
  sig: z.string(),
});
export const workBoardSchema = z.object({
  now: z.number(),
  since: z.number(),
  projects: z.array(
    z.object({
      slug: z.string(),
      tasks: z.array(boardTaskSchema),
      unfiled: boardAttachmentsSchema,
      dropped: z.array(z.object({ id: z.string(), title: z.string(), droppedAt: z.number().nullable(), unfiled: z.object({ threads: z.array(z.string()), deliverables: z.array(z.string()), cards: z.array(z.string()) }) })),
    }),
  ),
});
export type BoardTask = z.infer<typeof boardTaskSchema>;
export type BoardAttachments = z.infer<typeof boardAttachmentsSchema>;
export type WorkBoard = z.infer<typeof workBoardSchema>;

const sinceColumn = z.enum([...BOARD_COLUMNS, "dropped"]);
export const boardSinceSchema = z.object({
  since: z.number(),
  now: z.number(),
  looked: z.number().nullable(),
  counts: z.object({ shipped: z.number(), new: z.number(), waiting: z.number(), blocked: z.number(), dropped: z.number() }),
  moved: z.record(z.string(), z.object({ from: sinceColumn.nullable(), to: sinceColumn, at: z.number(), isNew: z.boolean() })),
  merged: z.number(),
  releases: z.array(z.object({ tag: z.string(), name: z.string(), at: z.number(), url: z.string() })),
  approved: z.number(),
  whose: z.discriminatedUnion("by", [z.object({ by: z.enum(["setting", "gh"]), login: z.string() }), z.object({ by: z.literal("tasked"), login: z.null() })]),
  picks: z.object({ shipped: z.array(z.string()), new: z.array(z.string()), waiting: z.array(z.string()), blocked: z.array(z.string()), merged: z.array(z.string()) }),
  dropped: z.array(z.object({ id: z.string(), title: z.string(), project: z.string() })),
  noTask: z.array(z.object({ url: z.string(), number: z.number().nullable(), title: z.string(), mergedAt: z.number() })),
  github: z.object({ at: z.number().nullable(), repos: z.number(), errors: z.array(z.string()), pending: z.number() }),
});
export type BoardSince = z.infer<typeof boardSinceSchema>;

export const boardShippedSchema = z.array(
    z.object({
      id: z.string(),
      project: z.string(),
      title: z.string(),
      at: z.number().nullable(),
      prs: z.array(z.object({ url: z.string(), number: z.number().nullable(), state: z.string().nullable() })),
      deliverables: z.array(z.object({ id: z.string(), title: z.string(), state: z.string() })),
    }),
);
export type BoardShipped = z.infer<typeof boardShippedSchema>;

export const WHATS_LEFT_WAITS = ["owner", "thread", "ci", "qa", "review", "declared", "unknown"] as const;
const whatsLeftWait = z.object({ kind: z.enum(WHATS_LEFT_WAITS), who: z.array(z.string()), detail: z.string().nullable(), card: z.string().nullable() });
export type WhatsLeftWait = z.infer<typeof whatsLeftWait>;
const whatsLeftPr = z.object({ url: z.string(), number: z.number().nullable(), repo: z.string().nullable(), project: z.string(), projects: z.array(z.string()), task: z.object({ id: z.string(), title: z.string() }).nullable() });
export const whatsLeftSchema = z.object({
  shown: z.string().nullable(),
  focus: z.array(z.string()),
  open: z.array(whatsLeftPr.extend({ state: z.string().nullable(), wait: whatsLeftWait, at: z.number() })),
  merged: z.array(whatsLeftPr.extend({ mergedAt: z.number() })),
  reviewersAt: z.number().nullable(),
});
export type WhatsLeft = z.infer<typeof whatsLeftSchema>;

export const PROJECTS_VIEWS = ["list", "board", "left"] as const;
export type ProjectsViewPick = (typeof PROJECTS_VIEWS)[number];
export const FOCUS_MAX = 12;
const focusSlugs = z.array(z.string().min(1).max(40)).max(FOCUS_MAX);
export const BOARD_GROUPS = ["project", "stage"] as const;
export type BoardGroup = (typeof BOARD_GROUPS)[number];
const boardLanes = z.object({ open: z.string().min(1).max(64).nullable(), quiet: z.boolean() }).strict();
export type BoardLanes = z.infer<typeof boardLanes>;
export const viewPrefsSchema = z.object({
  projectsView: z.enum(PROJECTS_VIEWS).nullable().catch(null),
  boardFolds: z.record(z.string(), z.array(z.string())).catch({}),
  focus: focusSlugs.catch([]),
  boardGroup: z.enum(BOARD_GROUPS).optional().catch(undefined),
  boardLanes: boardLanes.optional().catch(undefined),
  rev: z.number().int().nonnegative().catch(0),
});
export type ViewPrefs = z.infer<typeof viewPrefsSchema>;
export const viewPrefBody = z.union([
  z.object({ projectsView: z.enum(PROJECTS_VIEWS) }).strict(),
  z.object({ board: z.union([z.literal("-"), z.string().regex(PROJECT_RE)]), folded: z.array(z.enum(BOARD_COLUMNS)).max(BOARD_COLUMNS.length) }).strict(),
  z.object({ focusPick: z.object({ slug: z.string().min(1).max(40), selected: z.boolean() }).strict() }).strict(),
  z.object({ boardGroup: z.enum(BOARD_GROUPS) }).strict(),
  z.object({ lanes: boardLanes }).strict(),
]);
export type ViewPrefBody = z.infer<typeof viewPrefBody>;

export const agentProfileSchema = z.object({
  name: z.string(),
  provider: z.string(),
  model: z.string(),
  reasoning: z.string().nullable(),
  permissionMode: z.enum(THREAD_PERMISSION_MODES).nullable(),
  cachePolicy: z.string().nullable(),
  readOnly: z.boolean(),
  createdAt: z.number(),
  updatedAt: z.number(),
  updatedBy: z.string(),
});
export const jobMappingSchema = z.object({
  job: z.string(),
  profile: z.string(),
  fallbacks: z.array(z.string()).optional(),
  updatedAt: z.number(),
  updatedBy: z.string(),
});
export const profileHistorySchema = z.object({
  seq: z.number(),
  kind: z.enum(["profile", "mapping"]),
  action: z.enum(["set", "delete"]),
  name: z.string(),
  prev: z.unknown(),
  next: z.unknown(),
  by: z.string(),
  at: z.number(),
});
export const profilesViewSchema = z.object({
  profiles: z.array(agentProfileSchema),
  mappings: z.array(jobMappingSchema),
  history: z.array(profileHistorySchema),
});
export type ProfilesViewData = z.infer<typeof profilesViewSchema>;

export const profileCatalogModelSchema = z.object({
  id: z.string(),
  model: z.string(),
  displayName: z.string(),
  isDefault: z.boolean(),
  reasoningDiscovery: z.enum(["known", "unknown"]),
  defaultReasoningEffort: z.string(),
  supportedReasoningEfforts: z.array(z.string()),
  cachePolicyOption: z.object({ id: z.string(), label: z.string(), values: z.array(z.string()) }).nullable(),
  readOnlySupported: z.boolean(),
});
export const profileCatalogProviderSchema = z.object({
  id: z.string(),
  displayName: z.string(),
  available: z.boolean(),
  permissionModes: z.array(z.enum(THREAD_PERMISSION_MODES)),
  models: z.array(profileCatalogModelSchema),
  error: z.string().nullable(),
});
export const profileCatalogSchema = z.object({
  providers: z.array(profileCatalogProviderSchema),
  permissionCeiling: z.enum(THREAD_PERMISSION_MODES).nullable(),
});
export type ProfileCatalog = z.infer<typeof profileCatalogSchema>;

export const wakeRuleKindSpecSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  defaultTier: z.enum(URGENCY_TIERS),
});
export const fixedWakeKindSpecSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
});
export const wakeRuleHistorySchema = z.object({
  seq: z.number(),
  action: z.enum(["set_tier", "set_window", "reset", "propose", "apply_proposal", "dismiss_proposal"]),
  target: z.string(),
  prev: z.unknown(),
  next: z.unknown(),
  note: z.string().nullable(),
  by: z.string(),
  at: z.number(),
});
export const wakeRuleProposalSchema = z.object({
  id: z.string(),
  target: z.string(),
  proposedValue: z.string(),
  reason: z.string(),
  by: z.string(),
  state: z.enum(["open", "applied", "dismissed"]),
  createdAt: z.number(),
  decidedAt: z.number().nullable(),
  decidedBy: z.string().nullable(),
});
export const wakeRulesViewSchema = z.object({
  rules: z.object({
    lowWindowMinutes: z.number().int(),
    tiers: z.record(z.string(), z.enum(URGENCY_TIERS)),
    updatedAt: z.number().nullable(),
    updatedBy: z.string().nullable(),
  }),
  configurable: z.array(wakeRuleKindSpecSchema),
  alwaysHigh: z.array(fixedWakeKindSpecSchema),
  proposals: z.array(wakeRuleProposalSchema),
  history: z.array(wakeRuleHistorySchema),
});
export type WakeRulesViewData = z.infer<typeof wakeRulesViewSchema>;

export const rpcContract = defineRpcContract({
  config: { input: z.null(), output: configSchema },
  howItWorks: { input: z.null(), output: z.object({ markdown: z.string() }) },
  needsYouCount: { input: z.null(), output: z.number() },
  needsYou: { input: z.object({ zone: z.string().max(64) }).strict(), output: needsYouSchema },
  board: { input: z.null(), output: boardSchema },
  projects: { input: z.null(), output: projectsSchema },
  plans: { input: z.null(), output: plansSchema },
  agents: { input: z.null(), output: rosterSchema },
  projectAgents: { input: z.null(), output: agentsSchema },
  agentDetail: { input: z.object({ threadId: z.string() }), output: agentsSchema.element.pick({ model: true, usedTokens: true, contextWindow: true }).nullable() },
  chatNav: { input: z.null(), output: z.object({ cos: z.object({ threadId: z.string() }).nullable(), directUnread: z.boolean() }) },
  projectHistory: { input: z.object({ slug: z.string().min(1).max(40) }).strict(), output: projectHistorySchema },
  projectBook: { input: z.object({ slug: z.string().min(1).max(40), dayStart: z.number().optional() }).strict(), output: projectBookSchema },
  searchCards: { input: z.object({ q: z.string().max(80) }).strict(), output: cardHitsSchema },
  outputs: { input: z.null(), output: outputsSchema },
  deliverableFolders: { input: z.null(), output: deliverableFoldersSchema },
  deliverables: { input: z.null(), output: deliverablesSchema },
  deliverable: { input: z.object({ id: z.string().min(1).max(80) }).strict(), output: deliverableSchema.nullable() },
  deliverableIndex: { input: z.null(), output: deliverableIndexSchema },
  scope: { input: z.null(), output: scopeSchema },
  pathways: { input: z.object({ slug: z.string().min(1).max(40), refresh: z.boolean().optional() }).strict(), output: pathwaysViewSchema },
  projectOrder: { input: z.null(), output: projectOrderSchema },
  projectOrderPref: { input: z.null(), output: projectOrderPrefSchema },
  projectOrderPreviews: { input: z.null(), output: projectOrderPreviewsSchema },
  directHistory: { input: z.object({ slug: z.string().min(1).max(40), before: z.number().nullable().optional(), limit: z.number().int().min(1).max(100).optional() }).strict(), output: z.object({ messages: z.array(directMessageSchema), more: z.boolean() }) },
  feed: { input: z.object({ cursor: z.string().max(200).nullable(), filter: z.enum(FEED_FILTERS) }).strict(), output: feedSchema },
  cosLine: { input: z.object({ before: z.number().nullable() }).strict(), output: z.object({ entries: z.array(z.object({ kind: z.enum(["owner", "cos", "hidden"]), msg: feedMsgSchema.nullable(), re: z.string().nullable(), hidden: z.number() })), more: z.boolean() }) },
  workBoard: { input: z.object({ since: z.number().nullable().optional(), project: z.string().min(1).max(40).nullable().optional() }).strict(), output: workBoardSchema },
  boardSince: { input: z.object({ since: z.number().nullable(), project: z.string().min(1).max(40).nullable().optional() }).strict(), output: boardSinceSchema },
  boardShipped: {
    input: z.object({ project: z.string().min(1).max(40) }).strict(),
    output: boardShippedSchema,
  },
  viewPrefs: { input: z.null(), output: viewPrefsSchema },
  whatsLeft: { input: z.object({ projects: focusSlugs }).strict(), output: whatsLeftSchema },
  feedThread: { input: z.object({ about: z.string().min(1).max(400), before: z.number().nullable() }).strict(), output: z.object({ messages: z.array(feedMsgSchema), more: z.boolean(), now: z.number(), turnsAt: z.number().nullable() }) },
  profiles: { input: z.null(), output: profilesViewSchema },
  profileCatalog: { input: z.null(), output: profileCatalogSchema },
  wakeRules: { input: z.null(), output: wakeRulesViewSchema },
});

export const secretBody = z.object({ id: z.string(), rev: z.number().int(), value: z.string().min(1).max(4000), via: z.enum(["desktop", "phone"]) }).strict();
export const answerBody = z.object({ id: z.string(), rev: z.number().int(), option: z.string().nullable(), text: z.string().max(4000).nullable(), supersedes, via: z.enum(["desktop", "phone", "voice"]) }).strict();
export function cardAnswer(card: Pick<Card, "id" | "rev" | "supersedes">, option: string | null, text: string | null, via: "desktop" | "phone" | "voice"): z.input<typeof answerBody> {
  return { id: card.id, rev: card.rev, option, text, via, ...(option === "1" && card.supersedes ? { supersedes: card.supersedes } : {}) };
}
export const deferBody = z.object({ id: z.string(), rev: z.number().int(), preset: z.enum(["1h", "evening", "tomorrow", "manual"]), zone: z.string().max(64), via: z.enum(["desktop", "phone", "voice"]) }).strict();
export const returnBody = z.object({ id: z.string(), rev: z.number().int() }).strict();
export const ruleAddBody = z.object({ text: z.string().min(1).max(300), project: z.string().nullable(), kinds: z.array(z.enum(["question", "plan", "practice"])).min(1), expiresInDays: z.number().positive().nullable(), source: z.string().min(1).max(200) }).strict();
export const ruleRevokeBody = z.object({ id: z.string() }).strict();
export const resendBody = z.object({ id: z.string() }).strict();
export const priorityBody = z.object({ slug: z.string(), priority: z.enum(["urgent", "high", "normal", "low"]) }).strict();
export const holdBody = z.object({ slug: z.string(), held: z.boolean() }).strict();
const directMessageFields = z
  .object({ slug: z.string(), text: z.string().max(4000), followUp: z.string().nullable().optional(), images: z.array(z.string().min(1).max(40)).max(MAX_IMAGES).optional(), about: z.string().min(1).max(400).nullable().optional(), task: z.string().min(1).max(40).optional() })
  .strict();
const hasMessage = (b: { text: string; images?: string[] }) => !!b.text.trim() || !!b.images?.length;
export const directMessageBody = directMessageFields.refine(hasMessage, "a message needs words or an image");
const decisionId = z.string().min(1);
const revision = z.number().int().nonnegative();
const retryKey = z.string().trim().min(1).max(200);
export const scopeDiscussBody = directMessageFields.pick({ text: true, images: true }).extend({ decisionId, revision, retryKey }).strict()
  .refine(hasMessage, "a message needs words or an image");
export const scopeRespondBody = z.object({ decisionId, replyTo: z.string().min(1), text: z.string().trim().min(1).max(4000), retryKey }).strict();
export const withdrawAndChooseBody = z.object({ decisionId, revision, turn: z.number().int().nonnegative(), pendingNoteIds: z.array(z.string().min(1)).min(1), option: z.string().min(1) }).strict();
export type ScopeDiscuss = z.infer<typeof scopeDiscussBody>;
export type ScopeRespond = z.infer<typeof scopeRespondBody>;
export type WithdrawAndChoose = z.infer<typeof withdrawAndChooseBody>;
export const boardMoveBody = z.object({ task: z.string().min(1).max(40), to: z.enum(BOARD_COLUMNS) }).strict();
export const directImageBody = z
  .object({ slug: z.string().min(1).max(40), name: z.string().min(1).max(200), mime: z.enum(IMAGE_TYPES), data: z.string().min(1).max(Math.ceil(MAX_IMAGE_BYTES / 3) * 4) })
  .strict();
export const directSeenBody = z.object({ slug: z.string(), upTo: z.number() }).strict();
export const archiveBody = z.object({ threadId: z.string() }).strict();
export const archiveProjectBody = z.object({ slug: z.string().min(1).max(40), force: z.boolean().optional() }).strict();
export const restoreProjectBody = z.object({ slug: z.string().min(1).max(40) }).strict();
export const outputRemoveBody = z.object({ id: z.string() }).strict();
export const pinBody = z.object({ slug: z.string().min(1).max(40), target: z.string().trim().min(1).max(4000), title: z.string().max(120).nullable().optional() }).strict();
export const unpinBody = z.object({ id: z.string().min(1).max(40) }).strict();
export const startLeadBody = z.object({ slug: z.string().min(1).max(40) }).strict();
export const cosMessageBody = z
  .object({ text: z.string().trim().max(8000), images: z.array(z.string().min(1).max(40)).max(MAX_IMAGES).optional(), about: z.string().min(1).max(400).nullable().optional() })
  .strict()
  .refine((b) => b.text.length > 0 || (b.images?.length ?? 0) > 0, { message: "a message needs words or an image" });
export const cosImageBody = directImageBody.omit({ slug: true });
export const interactionAnswerBody = z
  .object({
    threadId: z.string(),
    interactionId: z.string(),
    answers: z.record(z.string(), z.object({ selected: z.array(z.string().max(500)).max(50), freeText: z.string().max(4000).optional() }).strict()),
  })
  .strict();
export const feedSeenBody = z.object({ upTo: z.number() }).strict();
export const feedResendBody = z.object({ id: z.string().min(1).max(40) }).strict();
export const roleStartBody = z.object({ role: z.enum(["cos", "steward"]) }).strict();
export const moveFreshBody = z.object({ threadId: z.string().min(1).max(80) }).strict();
export const approveBody = z.object({ id: z.string(), rev: z.number().int(), note: z.string().max(4000).nullable(), next: z.string().max(4000).nullable().optional() }).strict();
export const requestChangesBody = z.object({ id: z.string(), rev: z.number().int(), text: z.string().min(1).max(4000) }).strict();
export const projectModeBody = z.object({ slug: z.string().min(1).max(40), mode: z.enum(["scoping", "active"]) }).strict();
export const scopeThreadBody = z.object({ threadId: z.string().min(1), task: z.string().max(80).nullable().optional(), name: z.string().max(200).nullable().optional() }).strict();
export const unscopeThreadBody = z.object({ threadId: z.string().min(1) }).strict();
const waitWhen = z.enum(["approved", "green", "ready", "merged"]);
export const watchAddBody = z.object({ to: z.string().min(1).max(120), pr: z.string().trim().min(1).max(300), when: waitWhen, note: z.string().trim().min(1).max(600) }).strict();
export const watchRetargetBody = z.object({ id: z.string().min(1).max(40), pr: z.string().trim().max(300).nullable().optional(), when: waitWhen.nullable().optional() }).strict();
export const watchMoveBody = z.object({ id: z.string().min(1).max(40), to: z.string().min(1).max(120) }).strict();
export const watchDropBody = z.object({ id: z.string().min(1).max(40) }).strict();

export const pathwaysDecisionSubmitBody = z.object({ slug: z.string().min(1).max(40), ticketId: z.string().min(1).max(40), question: z.string().min(1).max(600), options: z.array(z.object({ label: z.string().min(1).max(80), detail: z.string().max(300) }).strict()).min(2).max(4) }).strict();

export const WRITES = {
  ownerAction: "/owner-action",
  answer: "/answer",
  scopeDiscuss: "/scope/discuss",
  withdrawAndChoose: "/scope/withdraw-and-choose",
  pathwaysDecision: "/pathways/decision",
  secret: "/secret",
  defer: "/defer",
  return: "/return",
  ruleAdd: "/rules/add",
  ruleRevoke: "/rules/revoke",
  resend: "/resend",
  priority: "/projects/priority",
  hold: "/projects/hold",
  projectOrder: "/projects/order",
  directMessage: "/projects/message",
  directImage: "/projects/message/image",
  cosImage: "/cos/message/image",
  directSeen: "/projects/message-seen",
  archive: "/archive",
  archiveProject: "/projects/archive",
  restoreProject: "/projects/restore",
  outputRemove: "/outputs/remove",
  pin: "/projects/pin",
  unpin: "/projects/unpin",
  startLead: "/projects/start-lead",
  roleStart: "/roles/start",
  moveFresh: "/roles/move-fresh",
  cosMessage: "/cos/message",
  interactionAnswer: "/interactions/answer",
  approve: "/deliverables/approve",
  requestChanges: "/deliverables/changes",
  projectMode: "/projects/mode",
  scopeThread: "/threads/scope",
  unscopeThread: "/threads/unscope",
  watchAdd: "/watchers/add",
  watchRetarget: "/watchers/retarget",
  watchMove: "/watchers/move",
  watchDrop: "/watchers/drop",
  feedSeen: "/feed/seen",
  feedResend: "/feed/resend",
  boardMove: "/board/move",
  viewPref: "/view-pref",
  whatsLeftShown: "/whats-left-shown",
  profileSave: "/profiles/save",
  profileDelete: "/profiles/delete",
  jobMapSet: "/profiles/job-set",
  jobMapDelete: "/profiles/job-delete",
  wakeRuleTier: "/wake-rules/tier",
  wakeRuleWindow: "/wake-rules/window",
  wakeRuleProposal: "/wake-rules/proposal",
  wakeRuleReset: "/wake-rules/reset",
} as const;
