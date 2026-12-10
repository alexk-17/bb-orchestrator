import assert from "node:assert/strict";
import { test } from "node:test";
import { MAIN, WATCH } from "../app/nav.ts";
import { fromPath, toPath } from "../app/route.ts";
import { showStartHere } from "../app/start-steps.ts";
import { TAB_KEYS } from "../app/keys.ts";

test("Projects opens first, Alerts has its own entry, and Feed is gone", () => {
  const emptyNeeds = { deferred: [], triaging: [], actions: [] };
  assert.deepEqual(MAIN.map(x => x.label), ["Projects", "Delivered", "Chat"]);
  assert.deepEqual(WATCH.map(x => x.label), ["Alerts", "Reviews", "Activity"]);
  assert.equal(showStartHere([], 0, emptyNeeds), true);
  assert.equal(showStartHere([{}], 0, emptyNeeds), false);
  assert.equal(showStartHere([], 0, { ...emptyNeeds, deferred: [{} as never] }), false);
  assert.equal(showStartHere([], 0, { ...emptyNeeds, triaging: [{} as never] }), false);
});

test("old addresses retain the card, alert or proof and produce a reloadable new address", () => {
  for (const [path, view, item] of [
    ["home/needs/d-example", "projects", "d-example"],
    ["needs-you/d-example", "projects", "d-example"],
    ["home/delivered/v-example", "deliverables", "v-example"],
    ["home/alerts/board%3Ab-1", "alerts", "board:b-1"],
  ]) {
    const route = fromPath(path!, []);
    assert.deepEqual(route, {view, path: [], params: {item}});
    assert.deepEqual(fromPath(toPath(route, []), []), route);
  }
  assert.deepEqual(fromPath("feed", []), { view: "projects", path: [], params: {} });
  assert.deepEqual(fromPath("home/all", []), { view: "projects", path: [], params: {} });
  assert.equal(TAB_KEYS.KeyN, "projects");
  assert.equal(TAB_KEYS.KeyD, "deliverables");
});
