import assert from "node:assert/strict";
import { test } from "node:test";
import { parse, panes } from "../app/layout.ts";

test("old Needs you and Delivered panes retain their targets", () => {
  const views = ["projects", "deliverables", "home"].map(id => ({id, subPath: id}));
  for (const [filter, view] of [["needs", "projects"], ["delivered", "deliverables"]]) {
    const saved = {root: {kind: "pane", id: "p", route: {view: "home", path: [], params: {filter, item: "example"}}}, focus: "p"};
    assert.deepEqual(panes(parse(saved, views)!.root)[0]!.route, {view, path: [], params: {item: "example"}});
  }
});
