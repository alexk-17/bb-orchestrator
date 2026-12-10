import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ownerQueue, projectReviews } from "../app/owner-queue.ts";
import type { Deliverables, NeedsYou } from "../contract.ts";

test("a deliverable in review is a project review, while scoping work stays in Scope and requested actions are owner asks", () => {
  const needs = {
    actions: [{ id: "a", project: "demo", state: "requested", title: "Sign in", updated: 3 }],
    cards: [],
    interactions: [],
  } as unknown as NeedsYou;
  const proofs = [
    { id: "p", project: "demo", state: "review", title: "Guide", updatedAt: 1 },
    { id: "s-proof", project: "demo", state: "review", scope: true },
    { id: "b", project: "demo", state: "review", board: "demo" },
  ] as Deliverables;
  assert.deepEqual(projectReviews(proofs).map(item => item.id), ["p"]);
  assert.deepEqual(
    ownerQueue(needs).map((i) => i.id),
    ["a"],
  );
});

test("the badge, Home and Projects count the same owner queue", () => {
  const app = readFileSync(new URL("../app.tsx", import.meta.url), "utf8");
  assert.match(app, /method: "needsYouCount"/);
  assert.match(app, /const count = q.data \?\? 0/);
  assert.match(app, /const queue = ownerQueue\(needs.data\)/);
  assert.match(app, /<ProjectsView queue=\{queue\}/);
  assert.match(app, /const badges = tabBadges\(phone, queue, reviews, needs\.data, reviewCount\)[\s\S]*projects: badges\.projects \|\|/, "a phone counts what its list shows (phone-lists.test.ts)");
  assert.match(app, /delivered: badges\.delivered, projects: counts\.projects/);
});
