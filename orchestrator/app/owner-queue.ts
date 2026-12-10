import type { Card, Deliverables, NeedsYou, OwnerAction } from "../contract.ts";

/** An interaction's id on the rail and in its sheet. */
export const interactionItemId = (prompt: { threadId: string; id: string }) => `${prompt.threadId}/${prompt.id}`;

type Item =
  | { kind: "card"; card: Card }
  | { kind: "review"; proof: Deliverables[number] }
  | { kind: "action"; action: OwnerAction }
  | { kind: "interaction"; prompt: NeedsYou["interactions"][number] };
export type OwnerItem = Item & { project: string | null; at: number; title: string; id: string };

export const ITEM_WORD: Record<OwnerItem["kind"], string> = { card: "Ask", review: "Proof", action: "Action", interaction: "Question" };

export type ProjectReview = Extract<OwnerItem, { kind: "review" }>;
export type OwnerAsk = Exclude<OwnerItem, { kind: "review" }>;

export function ownerQueue(needs: NeedsYou | undefined): OwnerAsk[] {
  const items: OwnerAsk[] = [];
  for (const card of needs?.cards ?? [])
    items.push({ kind: "card", card, project: card.project, at: Date.parse(card.askedAt), title: card.question || card.title, id: card.id });
  for (const action of needs?.actions ?? [])
    if (action.state === "requested" || action.state === "accepted")
      items.push({
        kind: "action",
        action,
        project: action.project,
        at: action.requested_at ?? action.updated,
        title: action.title,
        id: action.id,
      });
  for (const prompt of needs?.interactions ?? [])
    items.push({
      kind: "interaction",
      prompt,
      project: prompt.address.split(":")[1] || null,
      at: prompt.since ? Date.parse(prompt.since) : 0,
      title: prompt.title,
      id: interactionItemId(prompt),
    });
  return items.sort((a, b) => a.at - b.at);
}

export function projectReviews(proofs: Deliverables | undefined): ProjectReview[] {
  return (proofs ?? [])
    .filter(proof => proof.state === "review" && !proof.board && !proof.scope)
    .map(proof => ({ kind: "review", proof, project: proof.project, at: proof.updatedAt, title: proof.title, id: proof.id }));
}

/** Everything the Projects list shows as an ask: the queue, proofs to review and actions handed to an agent, oldest first. */
export function moveItems(queue: OwnerAsk[], reviews: ProjectReview[], needs: NeedsYou | undefined): OwnerItem[] {
  const delegated: OwnerAsk[] = (needs?.actions ?? [])
    .filter((action) => action.state === "agent")
    .map((action) => ({ kind: "action", action, project: action.project, at: action.updated, title: action.title, id: action.id }));
  return [...queue, ...reviews, ...delegated].sort((a, b) => a.at - b.at);
}

/** A phone's Projects list holds the proofs in review, so its Delivered badge counts only the rest. */
export function tabBadges(phone: boolean, queue: OwnerAsk[], reviews: ProjectReview[], needs: NeedsYou | undefined, inReview: number) {
  return phone ? { projects: moveItems(queue, reviews, needs).length, delivered: inReview - reviews.length } : { projects: queue.length, delivered: inReview };
}
