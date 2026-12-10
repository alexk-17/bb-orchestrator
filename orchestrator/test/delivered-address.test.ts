// "Done, nothing more" must approve the proof on screen. A Delivered pane once kept its selection in local state, so a
// link could land on a pane whose address named proof A while it showed B, and the button approved B. A pane's proof
// now comes from its own address only, and a decision checks, when sent, that its proof is still the one shown.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { land, panes, parse, type Layout } from "../app/layout.ts";
import { fresh, push, replace, retarget, arrive } from "../app/journal.ts";
import { fromPath, toPath, type Route } from "../app/route.ts";

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const proof = (id: string): Route => fromPath(`deliverables/deliverable%3A${id}`, []);
const two: Layout = {
  v: 2,
  focus: "p3",
  root: {
    kind: "split",
    id: "s",
    dir: "row",
    sizes: [1 / 3, 1 / 3, 1 / 3],
    children: [
      { kind: "pane", id: "p1", route: proof("a") },
      { kind: "pane", id: "p2", route: proof("b") },
      { kind: "pane", id: "p3", route: fromPath("projects", []) },
    ],
  },
};
const routes = (l: Layout) => Object.fromEntries(panes(l.root).map((p) => [p.id, p.route.params.item ?? p.route.view]));

test("A in one pane and B in another: a link to either focuses the pane showing it and changes no pane", () => {
  for (const [id, pane] of [["a", "p1"], ["b", "p2"]] as const) {
    const r = land(two, proof(id), []);
    assert.equal(r.pane, pane);
    assert.deepEqual(routes(r.layout), routes(two), "no pane's proof changes, so no draft is lost");
  }
});

test("a link to a third proof changes exactly one pane; the other keeps its proof and its draft", () => {
  const r = land(two, proof("c"), []);
  const after = routes(r.layout);
  const changed = Object.keys(after).filter((k) => after[k] !== routes(two)[k]);
  assert.deepEqual(changed, [r.pane]);
  assert.equal(after[r.pane], "c");
});

test("a pane's proof comes from its address only, and a pick changes only that pane's address", () => {
  const view = read("app/deliverables.tsx");
  assert.match(view, /const picked = linkedId \?\? null;/);
  assert.doesNotMatch(view, /setPicked|useState<string \| null>\(linkedId/, "no local selection that can drift from the address");
  assert.doesNotMatch(view, /addEventListener\("orch|dispatchEvent|new CustomEvent/, "no channel from one pane's links into another pane's list");
  for (const call of view.matchAll(/onClick=\{\(\) => (\w+)\(d\.id\)\}/g)) assert.equal(call[1], "pick");
  const app = read("app.tsx");
  assert.match(app, /<DeliverablesView q=\{deliverables\} onItem=\{\(id\) => to\(\{ view: "deliverables", path: \[\], params: \{ item: id \} \}, "replace"\)\}/, "a pick goes through this pane's own `to`");
  assert.doesNotMatch(app, /<DeliverablesView key=/, "the address, not a remount, says which proof is shown");
});

test("every decision on a proof checks, when sent, that the pane still shows that proof", () => {
  const view = read("app/deliverables.tsx");
  const writes = [...view.matchAll(/await write\(WRITES\.(approve|requestChanges)/g)];
  assert.equal(writes.length, 2, "approve (with or without a next move) and request changes");
  for (const w of writes) {
    const before = view.slice(0, w.index);
    const fn = before.slice(before.lastIndexOf("= async () => {"));
    assert.match(fn, /^= async \(\) => \{\n\s+if \(stale\(\)\) return;/, `${w[1]} refuses a proof the pane no longer shows`);
  }
  assert.match(view, /showing\.current = \(id\) => !filesView && shown\?\.id === id;/, "wide: the detail's proof only");
  assert.match(view, /showing\.current = \(id\) => review\.some\(\(r\) => r\.d\.id === id\);/, "narrow: the cards drawn");
});

test("a proof's address has one form: a plain id and a prefixed one name the same pane", () => {
  const plain = fromPath("deliverables/a", []);
  assert.deepEqual(plain, proof("a"));
  assert.deepEqual(fromPath("home/delivered/deliverable%3Aa", []), plain, "a Feed post's key names the same proof");
  assert.equal(toPath(plain, []), toPath(proof("a"), []));
  const r = land(two, plain, []);
  assert.equal(r.pane, "p1");
  assert.deepEqual(routes(r.layout), routes(two), "the pane already showing it keeps its draft");
});

test("a layout saved before the address had one form reads back in the plain form", () => {
  const views = ["projects", "deliverables", "home"].map((id) => ({ id, subPath: id }));
  const saved = { v: 2, focus: "p", root: { kind: "pane", id: "p", route: { view: "deliverables", path: [], params: { item: "deliverable:a" } } } };
  assert.deepEqual(panes(parse(saved, views)!.root)[0]!.route.params, { item: "a" });
});

test("a pick that replaces the address moves the journal step with it: Forward and Back land where the pane is", () => {
  const home = fromPath("projects", []);
  const a = proof("a");
  const b = proof("b");
  let j = push(fresh("projects"), toPath(a, []), { pane: "p1", from: home, to: a });
  j = retarget(replace(j, toPath(b, [])), "p1", b);
  const back = arrive(j, "projects");
  assert.equal(back.kind, "back");
  if (back.kind !== "back") return;
  const forward = arrive(back.journal, toPath(b, []));
  assert.equal(forward.kind, "forward");
  if (forward.kind === "forward") assert.deepEqual(forward.step.to, b, "Forward shows B, the proof picked last");
  assert.deepEqual(retarget(j, "p9", home), j, "another pane's replace leaves this step alone");
  assert.match(read("app.tsx"), /journal\(retarget\(jr\.current!, paneId, route\)\);\n\s+followFocus\(\);/);
});
