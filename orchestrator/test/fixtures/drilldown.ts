// Synthetic asks and proofs for the phone drill-down tests: every kind of block a step draws, nothing from a real project.
import type { Card, Deliverables, OwnerAction, Projects } from "../../contract.ts";

export const card: Card = {
  id: "d-test-ask",
  rev: 3,
  project: "kite",
  asker: "lead:kite",
  origin: "lead:kite",
  title: "Ship the sample login in code?",
  question: "Add a reviewed deploy step that creates a read-only login for the sample site?",
  context: "The planning step reads five boards that are already code.",
  options: [
    { id: "no", label: "No, keep it manual", detail: "An admin creates it by hand." },
    { id: "yes", label: "Yes, create it in code", detail: "Reviewed step, ships with the next release.", recommended: true },
  ],
  allowText: true,
  askedAt: "2026-12-01T10:00:00.000Z",
  escalated: false,
  merge: false,
  deferredUntil: null,
  deferred: false,
  returnedAt: null,
  blocks: [
    { kind: "facts", title: "Risk", items: [{ label: "If the token leaked", value: "It could read any board", tone: "warn" }, { label: "Mitigation", value: "Secret store only", tone: "good" }] },
    { kind: "decisions", items: [{ text: "Viewer-only login", why: "Can read, can't edit", status: "proposed" }, { text: "Manual step withdrawn", status: "made" }] },
    { kind: "list", title: "Boards", selectable: true, items: [{ label: "Climbs" }, { label: "Deploys", meta: "3" }] },
  ],
  prs: [],
  revised: 2,
} as Card;

export const presets = [
  { id: "1h", label: "In an hour", until: null },
  { id: "tomorrow", label: "Tomorrow", until: null },
] as const;

const revision = (points: boolean) => ({
  rev: 1,
  summary: "Ten defect classes are now checks in the review lenses.",
  at: "2026-12-02T03:27:00.000Z",
  proof: [{ id: "p-1", kind: "doc", caption: "Lens table", path: "notes/lens.md", url: null, hostId: null, pr: null }],
  blocks: [
    { kind: "checks", title: "Lens proof", items: [{ text: "Multibyte key", ok: true, how: "fired; quiet on clean" }, { text: "Late writer race", ok: false, how: "fired 1 of 3 runs" }] },
    { kind: "rca", symptom: "Missed defects", cause: "No lens owned them", fix: "A check per class", status: "fixed" },
  ],
  points: points
    ? [
        { kind: "decision", headline: "No new lens", why: "Each check sits in the lens that owns its area" },
        { kind: "finding", headline: "8 of 10 checks catch their sample", why: "Run alone on a pre-fix head", tone: "good" },
        { kind: "finding", headline: "The race check is unreliable", why: "Fired in 1 of 3 runs", tone: "warn" },
      ]
    : [],
  prs: [],
});

export const proof = (points: boolean): Deliverables[number] =>
  ({
    id: points ? "v-test-short" : "v-test-whole",
    project: "kite",
    lead: "lead:kite",
    leadMon: null,
    title: "Review lenses check the missed defect classes",
    summary: "Ten defect classes are now checks in the review lenses.",
    state: "review",
    rev: 1,
    createdAt: Date.parse("2026-12-02T03:00:00.000Z"),
    updatedAt: Date.parse("2026-12-02T03:27:00.000Z"),
    revisions: [revision(points)],
    feedback: [],
    withdrawn: null,
    next: null,
  }) as Deliverables[number];

export const action: OwnerAction = {
  id: "oa-test",
  project: "kite",
  key: "signin",
  title: "Renew the runner's sample sign-in before the slot opens",
  url: null,
  state: "requested",
  actor: "owner",
  note: "",
  rev: 1,
  updated: Date.parse("2026-12-02T08:00:00.000Z"),
  requested_at: Date.parse("2026-12-02T08:00:00.000Z"),
  due_at: Date.parse("2026-12-02T10:00:00.000Z"),
  requester: "lead:kite",
} as OwnerAction;

export const project: Projects[number] = {
  slug: "kite",
  archivedAt: null,
  priority: "normal",
  heldAt: null,
  lead: { address: "lead:kite", threadId: "t-kite", status: "active" },
  threads: 2,
  openPlans: 0,
  status: { waitingOn: { kind: "none" }, blockers: [], updatedAt: Date.parse("2026-12-02T06:00:00.000Z"), steps: [{ title: "Collector", state: "done" }, { title: "Site", state: "current" }], update: { at: "Site slice merged", workingOn: ["Climbs page in progress"], needs: "One yes on the login card", updateAt: Date.parse("2026-12-02T06:00:00.000Z") } },
  monType: null,
  trail: [],
} as unknown as Projects[number];
