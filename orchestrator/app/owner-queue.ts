import type { Card, Deliverables, NeedsYou, OwnerAction } from "../contract.ts";

type Item =
  | { kind: "card"; card: Card }
  | { kind: "review"; proof: Deliverables[number] }
  | { kind: "action"; action: OwnerAction }
  | { kind: "interaction"; prompt: NeedsYou["interactions"][number] };
export type OwnerItem = Item & { project: string | null; at: number; title: string; id: string };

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
      id: prompt.threadId + "/" + prompt.id,
    });
  return items.sort((a, b) => a.at - b.at);
}

export function projectReviews(proofs: Deliverables | undefined): ProjectReview[] {
  return (proofs ?? [])
    .filter(proof => proof.state === "review" && !proof.board && !proof.scope)
    .map(proof => ({ kind: "review", proof, project: proof.project, at: proof.updatedAt, title: proof.title, id: proof.id }));
}
