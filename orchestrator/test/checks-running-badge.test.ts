// The owner: checks running shows only as the pulsing badge, with no loader line along the row's top edge.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("no row draws a checks-running loader line", () => {
  for (const f of readdirSync(new URL("../app/", import.meta.url)).filter((n) => n.endsWith(".tsx")))
    assert.doesNotMatch(src(`app/${f}`), /<HairlineLoader[^>]*tone="ci"/, f);
});

test("the checks-running badge still pulses on PR and checks rows", () => {
  for (const f of ["app/open-prs.tsx", "app/review-queue.tsx", "app/project-expand.tsx", "app/workstream-lines.tsx", "app/thread-flow.tsx"])
    assert.match(src(f), /live=\{ciLive\}|data-bar-live=\{[^}]*ci/i, f);
});
