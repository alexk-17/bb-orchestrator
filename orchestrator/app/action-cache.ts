import { WRITES, type Deliverables, type DeliverableRows, type NeedsYou, type OwnerAction, type Projects, type Scope } from "../contract.ts";

export type Read = "needs" | "scope" | "projects" | "deliverables";
type Kind = "answer" | "defer" | "return" | "approve" | "changes" | "reply" | "ack";
export type Action = {
  kind: Kind;
  id: string;
  rev?: number;
  project?: string | null;
  targets: Read[];
  reads: Set<Read>;
  reviewState?: "approved" | "changes";
  ownerState?: "done" | "withdrawn";
  settled: number;
  patch?: ActionPatch;
};
export type ActionPatch = {
  trail?: Projects[number]["trail"];
  project?: string | null;
  deferredUntil?: string | null;
  rev?: number;
  cardId?: string;
  reviewId?: string;
  reviewRev?: number;
  review?: Pick<Deliverables[number], "state" | "updatedAt" | "next"> & { feedback?: Deliverables[number]["feedback"][number] };
  ownerAction?: OwnerAction;
};

let version = 0;
const listeners = new Set<() => void>();
export const cacheVersion = () => version;
export function subscribeCache(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function publishCache() {
  version++;
  for (const listener of listeners) listener();
}

let clock = 0;
const active = new Set<Action>();
const subscribers = new Map<Read, number>();

function affectsRead(a: Action, read: Read) {
  return a.targets.includes(read);
}

export function registerRead(read: Read) {
  const count = subscribers.get(read) ?? 0;
  subscribers.set(read, count + 1);
  if (!count) {
    let added = false;
    for (const a of active) {
      if (a.settled === Infinity && affectsRead(a, read)) {
        a.reads.add(read);
        added = true;
      }
    }
    if (added) publishCache();
  }
  return () => {
    const remaining = (subscribers.get(read) ?? 1) - 1;
    if (remaining > 0) subscribers.set(read, remaining);
    else {
      subscribers.delete(read);
      actions.readFinished(read, Infinity);
    }
  };
}

export function beginAction(path: string, input: unknown, project?: string | null, where?: string): Action | undefined {
  const body = input as { id: string; interactionId: string; rev: number; slug: string; state?: string; option?: string | null };
  let kind: Kind;
  let reads: Read[];
  let id = body.id;
  let ownerState: Action["ownerState"];
  switch (path) {
    case WRITES.answer:
    case WRITES.secret:
    case WRITES.defer:
    case WRITES.return:
      kind = path === WRITES.defer ? "defer" : path === WRITES.return ? "return" : "answer";
      reads = ["needs", "scope", "projects"];
      if (path === WRITES.answer) reads.push("deliverables");
      break;
    case WRITES.interactionAnswer:
      id = "ix:" + body.interactionId;
      kind = "answer";
      reads = ["needs"];
      break;
    case WRITES.approve:
    case WRITES.requestChanges:
      kind = path === WRITES.approve ? "approve" : "changes";
      reads = ["deliverables", "needs"];
      break;
    case WRITES.cosMessage:
      if (!where?.startsWith("alerts:")) return;
      id = where;
      kind = "reply";
      reads = [];
      break;
    case WRITES.ownerAction:
      if (body.state !== "done" && body.state !== "reply" && body.state !== "withdrawn") return;
      kind = body.state === "reply" ? "reply" : "ack";
      if (body.state === "done" || body.state === "withdrawn") ownerState = body.state;
      reads = ["needs"];
      break;
    default:
      return;
  }
  const action: Action = {
    reviewState: path === WRITES.answer ? (body.option === "1" ? "approved" : "changes") : undefined,
    ownerState,
    id,
    kind,
    rev: body.rev,
    project,
    targets: reads,
    reads: new Set(),
    settled: Infinity,
  };
  for (const read of subscribers.keys()) if (affectsRead(action, read)) action.reads.add(read);
  active.add(action);
  return action;
}

const matches = (a: Action, c: { id: string; rev: number }) => c.id === a.id && c.rev === a.rev;

export function matchesAction(a: Action | undefined, id: string, rev?: number): boolean {
  if (!a || a.id !== id) return false;
  return rev === undefined || a.rev === undefined || a.rev === rev;
}

function trailAt(trail: Projects[number]["trail"] | undefined): number {
  if (!trail?.length) return 0;
  let max = 0;
  for (const e of trail) {
    if (e.at > max) max = e.at;
    if (e.ackAt && e.ackAt > max) max = e.ackAt;
    if (e.next && e.next.at > max) max = e.next.at;
  }
  return max;
}

export const actions = {
  complete(a: Action, result: unknown, patch?: ActionPatch) {
    if (!a.reads.size) active.delete(a);
    a.settled = ++clock;
    a.patch = patch ?? (typeof result === "number" ? { rev: result } : {});
  },
  cancel(a: Action) {
    active.delete(a);
  },
  readStarted: () => clock,
  affects: (read: Read) => Array.from(active).some((a) => a.reads.has(read)),
  readFinished(read: Read, start: number) {
    let changed = false;
    for (const a of active) {
      if (a.settled <= start && a.reads.delete(read)) changed = true;
      if (!a.reads.size && a.settled !== Infinity) active.delete(a);
    }
    return changed;
  },
  needs(data: NeedsYou): NeedsYou {
    for (const a of active) {
      if (!a.reads.has("needs")) continue;
      const review = a.kind === "approve" || a.kind === "changes";
      const card = [...data.cards, ...data.deferred].find((c) =>
        review ? (c.boardReview ? c.boardReview.deliverable === a.id && c.boardReview.rev === a.rev : c.id === a.patch?.cardId) : matches(a, c),
      );
      const ix = data.interactions.find((i) => "ix:" + i.id === a.id);
      const owner = data.actions?.find((row) => matches(a, row));
      if (!card && !ix && !owner) continue;
      let cards = data.cards.filter((c) => c !== card);
      let deferred = data.deferred.filter((c) => c !== card);
      if (card && a.kind === "defer") deferred = [...deferred, { ...card, rev: a.patch?.rev ?? card.rev, deferred: true, deferredUntil: a.patch?.deferredUntil ?? null }];
      if (card && a.kind === "return") cards = [...cards, { ...card, rev: a.patch?.rev ?? card.rev, deferred: false, deferredUntil: null }];
      const interactions = ix ? data.interactions.filter((i) => i !== ix) : data.interactions;
      const rows = owner
        ? data.actions?.map((row) => (row !== owner ? row : a.patch?.ownerAction ?? (a.ownerState ? { ...row, state: a.ownerState } : row)))
        : data.actions;
      const badge = cards.length + interactions.length + (rows?.filter((r) => r.state === "requested" || r.state === "accepted").length ?? 0);
      data = { ...data, cards, deferred, interactions, actions: rows, badge };
    }
    return data;
  },
  scope(data: Scope): Scope {
    for (const a of active) {
      if (!a.reads.has("scope")) continue;
      const group = data.projects.find((p) => p.cards.some((c) => matches(a, c)));
      if (!group) continue;
      const projects = data.projects.map((p) => (p === group ? { ...p, cards: p.cards.filter((c) => !matches(a, c)) } : p));
      data = { ...data, projects, badge: projects.reduce((n, p) => n + p.cards.length, 0) };
    }
    return data;
  },
  projects(data: Projects): Projects {
    for (const a of active) {
      const patch = a.patch;
      if (!a.reads.has("projects") || !patch?.trail) continue;
      data = data.map((p) => {
        if (p.slug !== patch.project) return p;
        const liveAt = trailAt(p.trail);
        const patchAt = trailAt(patch.trail);
        if (liveAt > patchAt || (liveAt === patchAt && (p.trail?.length ?? 0) > patch.trail!.length)) return p;
        return { ...p, trail: patch.trail };
      });
    }
    return data;
  },
  deliverables(data: DeliverableRows): DeliverableRows {
    for (const a of active) {
      if (!a.reads.has("deliverables")) continue;
      const index = data.findIndex((d) => {
        if (d.state !== "review") return false;
        if (!a.reviewState) return matches(a, d);
        return a.patch?.reviewId ? d.id === a.patch.reviewId && d.rev === a.patch.reviewRev : d.board?.card === a.id;
      });
      if (index < 0) continue;
      const d = data[index]!;
      const review = a.patch?.review;
      const rows = data.slice();
      rows[index] = review
        ? { ...d, ...review, feedback: review.feedback ? [...d.feedback, review.feedback] : d.feedback }
        : { ...d, state: a.reviewState ?? (a.kind === "approve" ? "approved" : "changes") };
      data = rows;
    }
    return data;
  },
};
