// Owner actions on a foldable held sideways: each was its own "My actions" card in Other asks, with a tall reply bar and a
// secrets hint per card, wider than the box, so the page scrolled sideways. Node has no layout engine; the real widths are
// measured by test/e2e/owner-actions-width.mjs against a seeded bb.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { NeedsYou, OwnerAction } from "../contract.ts";
import { ownerQueue } from "../app/owner-queue.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });
const { OwnerActionList, OwnerActionRow, replyShown } = await importTsx<typeof import("../app/owner-actions.tsx")>("app/owner-actions.tsx");
const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");

const HINT = /Don’t paste secrets here/g;
const controls = { check: () => true, isArmed: () => true, refetch() {} };
const action = (id: string, extra: Partial<OwnerAction> = {}) => ({
  id, rev: 1, state: "requested", requester: "cos", project: "", title: `Sign in to account ${id}`, updated: 1, requested_at: 1,
  action: { kind: "command", command: "made-up-cli login", host: "build-host" }, due_at: 2, ...extra,
}) as OwnerAction;
const three = [action("a"), action("b"), action("c", { action: { kind: "link", url: "https://example.com/" } } as Partial<OwnerAction>)];
const otherAsks = (actions: OwnerAction[], phone = true) => renderToStaticMarkup(h(MoveProjects, {
  phone, projects: [], reviews: [], now: 10, cos: "CoS", after() {}, openProject() {}, picked: null, onPick() {}, scopeChildren: new Map(), onScope() {}, roster: [],
  queue: ownerQueue({ cards: [], actions, deferred: [], triaging: [], interactions: [], presets: [], badge: actions.length } as unknown as NeedsYou),
} as never));

test("a collapsed owner action is one row: title, project, age and I'll do it, with no reply bar, host line or due line", () => {
  const html = renderToStaticMarkup(h(OwnerActionList, { actions: three, ...controls }));
  assert.equal((html.match(/<li data-card=/g) ?? []).length, 3, "the rows rendered");
  assert.doesNotMatch(html, /<textarea/, "a collapsed row has no composer: it opens with the row or keeps one that holds focus or a draft");
  assert.doesNotMatch(html, /build-host ·|Working directory unavailable/, "the host line waits for the open row");
  assert.doesNotMatch(html, /Due /, "the due date waits for the open row");
  assert.equal((html.match(/I’ll do it/g) ?? []).length, 3);
});

test("the reply bar opens with the row, and stays while it holds focus or a typed draft", () => {
  assert.equal(replyShown({ expanded: false, focused: false, draft: "" }), false, "a collapsed row is one line");
  assert.equal(replyShown({ expanded: false, focused: false, draft: "  " }), false, "whitespace is not a draft");
  assert.equal(replyShown({ expanded: true, focused: false, draft: "" }), true);
  assert.equal(replyShown({ expanded: false, focused: true, draft: "" }), true);
  assert.equal(replyShown({ expanded: false, focused: false, draft: "half a reply" }), true, "collapsing must not throw away what was typed");
});

test("the reply bar is one line wherever it fits: the field and its buttons side by side, the hint never under it", () => {
  const step = renderToStaticMarkup(h(OwnerActionRow, { step: true, row: action("a"), now: 10, moved() {}, ...controls }));
  const bar = step.match(/<div class="([^"]*)" data-bar-row="">/)?.[1] ?? "";
  assert.ok(bar.includes("grid-cols-[minmax(0,1fr)_auto]"), "the field, then its actions beside it");
  const root = step.match(/<div data-compact-bar="" class="([^"]*)"/)?.[1]?.replaceAll("&amp;", "&").split(" ") ?? [];
  assert.ok(root.includes("@container") && root.includes("@max-sm:[&_[data-bar-row]]:grid-cols-1"), "only a bar under 384 px wraps its buttons: at 343 px one line left the field 90 px wide");
  assert.ok(!root.some((c) => c.startsWith("max-sm:")), "by the bar's own width: the foldable sideways is 890 px wide with a 450 px list, and the viewport said phone or desktop wrongly");
  assert.match(step, /Send and mark done/);
  assert.equal((step.match(HINT) ?? []).length, 1, "the step screen is one action, so one hint");
});

test("the secrets hint renders once per list, and a list inside a box shares the box's", () => {
  const list = renderToStaticMarkup(h(OwnerActionList, { actions: three, ...controls }));
  assert.equal((list.match(HINT) ?? []).length, 1, "My actions: one hint for all its rows");
  assert.match(list, /<p id="[^"]+" hidden="" data-secrets-hint=""/, "hidden until a reply bar opens");
  assert.doesNotMatch(otherAsks(three), new RegExp(HINT.source), "a phone list row has no reply bar, so no hint: it is on the action's own screen");
});

test("Other asks draws its actions in Needs a word on both phone and desktop", () => {
  for (const [label, html] of [
    ["phone", otherAsks(three, true)],
    ["desktop", otherAsks(three, false)],
  ] as const) {
    assert.doesNotMatch(html, /My actions/, `${label}: no repeated heading`);
    assert.match(html, /data-rail-needs=""/, `${label}: renders Needs a word`);
    assert.match(html, /data-needs-group="__none__"[^>]*data-open="true"/, `${label}: nests ungrouped actions under No project`);
    assert.match(html, /data-needs-urgency="overdue"[^>]*>3 overdue</, `${label}: No project header carries overdue urgency badge`);
    for (const a of three.slice(0, 2)) assert.ok(html.includes(`data-ask-item="${a.id}"`), `${label}: renders top ungrouped actions`);
    assert.match(html, /Show 1 more/, `${label}: caps initial group items with Show more`);
  }
  assert.match(otherAsks(three, true), /data-needs-collapsible=""/, "phone renders Needs a word as a collapsible top section");
});

test("My actions keeps its one heading where it is a list of its own (Needs you)", () => {
  const html = renderToStaticMarkup(h(OwnerActionList, { actions: three, ...controls }));
  assert.equal((html.match(/My actions/g) ?? []).length, 1);
  assert.doesNotMatch(renderToStaticMarkup(h(OwnerActionList, { actions: three, heading: false, ...controls })), /My actions/);
});
