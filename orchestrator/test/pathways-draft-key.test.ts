import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("the ticket dialog's decision editor starts over for each ticket, so a blocker link never carries the last ticket's options", () => {
  const src = readFileSync(join(import.meta.dirname, "..", "app", "pathways.tsx"), "utf8");
  const mounts = [...src.matchAll(/<PathwaysDecisionDraftView\b[\s\S]*?\/>/g)].map((m) => m[0]);
  assert.equal(mounts.length, 1);
  assert.match(mounts[0]!, /\bkey=\{selected\.identifier\}/);
  assert.match(mounts[0]!, /\bticket=\{selected\}/);
});
