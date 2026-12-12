import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { flushSync } from "react-dom";
import type { Card, NeedsYou } from "../contract.ts";
import {
  buildNeedsProjectChips,
  buildNeedsYouGroups,
  filterNeedsExtras,
  resolveNeedsProject,
} from "../app/needs-you-groups.ts";
import { ownerQueue } from "../app/owner-queue.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import { installDom } from "./mini-dom.ts";
import * as sdkApp from "./sdk-app-stub.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { NeedsWordSection } = await importTsx<typeof import("../app/projects-rail.tsx")>("app/projects-rail.tsx");

const NOW = Date.parse("2026-12-10T12:00:00.000Z");

function makeCard(id: string, project: string | null, over: Partial<Card> = {}): Card {
  return {
    id,
    rev: 1,
    project,
    asker: project ? `lead:${project}` : "cos",
    origin: project ? `lead:${project}` : "cos",
    title: `Ask ${id}`,
    question: `Question for ${id}`,
    context: "",
    options: [
      { id: "go", label: "Go", detail: "", recommended: true },
      { id: "wait", label: "Wait", detail: "", recommended: false },
    ],
    allowText: true,
    askedAt: new Date(NOW - 3600_000).toISOString(),
    escalated: false,
    merge: false,
    deferredUntil: null,
    deferred: false,
    returnedAt: null,
    blocks: [],
    prs: [],
    ...over,
  };
}

function twoProjectNeeds(): NeedsYou {
  return {
    cards: [
      makeCard("d-a1", "alpha-ledger", { merge: true, askedAt: new Date(NOW - 7200_000).toISOString() }),
      makeCard("d-a2", "alpha-ledger", { askedAt: new Date(NOW - 5400_000).toISOString() }),
      makeCard("d-b1", "beta-sync", { askedAt: new Date(NOW - 3600_000).toISOString() }),
      makeCard("d-none", null, { askedAt: new Date(NOW - 1800_000).toISOString() }),
    ],
    deferred: [
      makeCard("d-b-def", "beta-sync", { deferred: true }),
      makeCard("d-none-def", null, { deferred: true }),
    ],
    triaging: [
      { id: "d-a-tri", title: "Triaging alpha", origin: "lead:alpha-ledger", project: "alpha-ledger", dueAt: new Date(NOW + 60_000).toISOString() },
      { id: "d-b-tri", title: "Triaging beta", origin: "lead:beta-sync", project: "beta-sync", dueAt: new Date(NOW + 60_000).toISOString() },
    ],
    interactions: [
      {
        id: "ix-b1",
        threadId: "thr-beta-1",
        address: "thread:beta-sync:1",
        title: "Confirm beta schema",
        kind: "user_question",
        since: new Date(NOW - 600_000).toISOString(),
        questions: [],
      },
    ],
    actions: [],
    presets: [],
    badge: 5,
  };
}

test("project filter chips count cards, deferred and prompts, hide other projects when chosen, and All shows everything", () => {
  const dom = installDom();
  try {
    const needs = twoProjectNeeds();
    const items = ownerQueue(needs);
    const arming = { isArmed: () => true, check: () => true };

    const chips = buildNeedsProjectChips(items, { deferred: needs.deferred, now: NOW });
    assert.deepEqual(chips, [
      { slug: "alpha-ledger", label: "alpha-ledger", count: 2 },
      { slug: "beta-sync", label: "beta-sync", count: 3 },
    ]);

    const view = dom.mount(
      h(NeedsWordSection, {
        items,
        needs,
        arming,
        now: NOW,
        busy: false,
        after() {},
        onInspect() {},
        onOpenExtra() {},
      }),
    );

    const allChip = view.container.querySelector('[data-needs-filter="all"]');
    const alphaChip = view.container.querySelector('[data-needs-project="alpha-ledger"]');
    const betaChip = view.container.querySelector('[data-needs-project="beta-sync"]');
    assert.ok(allChip && alphaChip && betaChip, "renders All and both project chips");
    assert.equal(view.container.querySelectorAll("[data-needs-project]").length, 2, "no chip for no-project items");
    assert.equal(allChip.textContent, "All");
    assert.equal(view.container.querySelector(".p-rail-cnt")?.textContent, "5");
    assert.match(alphaChip.textContent ?? "", /alpha-ledger\s*2/);
    assert.match(betaChip.textContent ?? "", /beta-sync\s*3/);
    assert.equal(allChip.getAttribute("data-active"), "true");

    assert.ok(view.container.querySelector('[data-needs-group="alpha-ledger"]'));
    assert.ok(view.container.querySelector('[data-needs-group="beta-sync"]'));
    assert.ok(view.container.querySelector('[data-needs-group="__none__"]'));

    flushSync(() => betaChip.click());
    assert.equal(view.container.querySelector('[data-needs-project="beta-sync"]')?.getAttribute("data-active"), "true");
    assert.equal(view.container.querySelector('[data-needs-filter="all"]')?.getAttribute("data-active"), null);
    assert.equal(view.container.querySelector('[data-needs-group="alpha-ledger"]'), null, "hides other project");
    assert.equal(view.container.querySelector('[data-needs-group="__none__"]'), null, "hides no-project items");
    assert.ok(view.container.querySelector('[data-needs-group="beta-sync"]'), "shows chosen project");
    assert.ok(view.container.querySelector('[data-ask-item="d-b1"]'), "shows chosen project card");
    assert.ok(view.container.querySelector('[data-ask-item="thr-beta-1/ix-b1"]'), "shows chosen project prompt");
    assert.match(view.container.textContent ?? "", /1 deferred/);
    assert.match(view.container.textContent ?? "", /1 being triaged/);

    flushSync(() => view.container.querySelector('[data-needs-filter="all"]')!.click());
    assert.equal(view.container.querySelector('[data-needs-filter="all"]')?.getAttribute("data-active"), "true");
    assert.ok(view.container.querySelector('[data-needs-group="alpha-ledger"]'));
    assert.ok(view.container.querySelector('[data-needs-group="beta-sync"]'));
    assert.ok(view.container.querySelector('[data-needs-group="__none__"]'));
    assert.match(view.container.textContent ?? "", /2 deferred/);
    assert.match(view.container.textContent ?? "", /2 being triaged/);
  } finally {
    dom.cleanup();
  }
});

test("fewer than 2 projects renders no project chips", () => {
  const dom = installDom();
  try {
    const needs: NeedsYou = {
      cards: [makeCard("d-a1", "alpha-ledger"), makeCard("d-none", null)],
      deferred: [],
      triaging: [],
      interactions: [],
      actions: [],
      presets: [],
      badge: 2,
    };
    const items = ownerQueue(needs);
    const arming = { isArmed: () => true, check: () => true };

    const view = dom.mount(
      h(NeedsWordSection, {
        items,
        needs,
        arming,
        now: NOW,
        busy: false,
        after() {},
        onInspect() {},
        onOpenExtra() {},
      }),
    );

    assert.equal(view.container.querySelectorAll("[data-needs-project]").length, 0);
    assert.ok(view.container.querySelector('[data-needs-filter="all"]'));
  } finally {
    dom.cleanup();
  }
});

test("when the selected project has no items left, falls back to All and clears route param", () => {
  const dom = installDom();
  try {
    const needs = twoProjectNeeds();
    const items = ownerQueue(needs);
    const arming = { isArmed: () => true, check: () => true };
    const updates: Array<string | null> = [];

    const draw = (nextItems: typeof items, nextNeeds: NeedsYou, selected: string | null) =>
      h(NeedsWordSection, {
        items: nextItems,
        needs: nextNeeds,
        projectFilter: selected,
        onProjectFilter: (slug) => updates.push(slug),
        arming,
        now: NOW,
        busy: false,
        after() {},
        onInspect() {},
        onOpenExtra() {},
      });

    const view = dom.mount(draw(items, needs, "alpha-ledger"));
    assert.equal(view.container.querySelector('[data-needs-group="beta-sync"]'), null);
    assert.ok(view.container.querySelector('[data-needs-group="alpha-ledger"]'));

    const afterAnswered: NeedsYou = {
      ...needs,
      cards: needs.cards.filter((c) => c.project !== "alpha-ledger"),
    };
    const nextItems = ownerQueue(afterAnswered);
    view.rerender(draw(nextItems, afterAnswered, "alpha-ledger"));

    assert.ok(view.container.querySelector('[data-needs-group="beta-sync"]'), "immediately shows remaining projects");
    assert.ok(view.container.querySelector('[data-needs-group="__none__"]'), "immediately shows no-project items");
    assert.deepEqual(updates, [null], "notifies route handler to clear project param");
  } finally {
    dom.cleanup();
  }
});

test("resolveNeedsProject, buildNeedsYouGroups and filterNeedsExtras enforce project scoping", () => {
  const needs = twoProjectNeeds();
  const items = ownerQueue(needs);
  const chips = buildNeedsProjectChips(items, { deferred: needs.deferred, now: NOW });

  assert.equal(resolveNeedsProject("alpha-ledger", chips), "alpha-ledger");
  assert.equal(resolveNeedsProject("missing", chips), null);
  assert.equal(resolveNeedsProject("alpha-ledger", chips.slice(0, 1)), null);

  const grouped = buildNeedsYouGroups(items, { filter: "all", project: "alpha-ledger", now: NOW });
  assert.equal(grouped.counts.all, 5);
  assert.equal(grouped.counts.merge, 1);
  assert.equal(grouped.groups.length, 1);
  assert.equal(grouped.groups[0]!.key, "alpha-ledger");

  const extras = filterNeedsExtras(needs, "beta-sync");
  assert.equal(extras.deferred.length, 1);
  assert.equal(extras.deferred[0]!.id, "d-b-def");
  assert.equal(extras.triaging.length, 1);
  assert.equal(extras.triaging[0]!.id, "d-b-tri");
});
