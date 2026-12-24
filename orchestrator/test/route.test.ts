import assert from "node:assert/strict";
import { test } from "node:test";
import { canonical, fromPath, rootOf, toPath, type Route } from "../app/route.ts";

const VIEWS = [
  { id: "alerts", subPath: "alerts" },
  { id: "chat", subPath: "chat" },
  { id: "projects", subPath: "projects" },
  { id: "multiplayer", subPath: "multiplayer" },
  { id: "settings", subPath: "settings" },
  { id: "board", subPath: "board" },
];
const there = (r: Route) => fromPath(toPath(r, VIEWS), VIEWS);

test("every place a pane can hold survives the URL and back", () => {
  const places: Route[] = [
    rootOf("alerts"),
    rootOf("projects"),
    { view: "alerts", path: [], params: { item: "board:b-12" } },
    { view: "deliverables", path: [], params: { files: "1" } },
    { view: "projects", path: ["ledger-sync"], params: {} },
    { view: "projects", path: ["kite"], params: { pathways: "1" } },
    { view: "projects", path: [], params: { open: "kite" } },
    { view: "projects", path: [], params: { project: "kite" } },
    { view: "projects", path: [], params: { project: "kite", item: "d-1" } },
    { view: "projects", path: [], params: { project: "kite", open: "ledger-sync" } },
    { view: "projects", path: ["ledger-sync"], params: { project: "kite" } },
    { view: "multiplayer", path: ["b 1"], params: {} },
    rootOf("settings"),
    { view: "settings", path: ["rules"], params: {} },
    { view: "settings", path: ["wake-rules"], params: {} },
    { view: "settings", path: ["profiles"], params: {} },
    rootOf("chat"),
    { view: "chat", path: ["ledger-sync"], params: {} },
  ];
  for (const r of places) assert.deepEqual(there(r), r, toPath(r, VIEWS));
});

test("paths serialize cleanly for alerts and projects", () => {
  assert.equal(toPath(rootOf("alerts"), VIEWS), "alerts");
  assert.equal(toPath({ view: "alerts", path: [], params: { item: "board:b-1" } }, VIEWS), "alerts/board%3Ab-1");
  assert.equal(toPath({ view: "projects", path: ["kite"], params: {} }, VIEWS), "projects/kite");
  assert.equal(toPath({ view: "projects", path: [], params: { open: "kite" } }, VIEWS), "projects/@kite");
  assert.equal(toPath({ view: "projects", path: [], params: { project: "kite" } }, VIEWS), "projects/~project/kite");
  assert.equal(toPath({ view: "projects", path: [], params: { project: "kite", item: "d-1" } }, VIEWS), "projects/~project/kite/~ask/d-1");
  assert.deepEqual(fromPath("projects/~project/", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("projects/~project/%E0%A4%A", VIEWS), rootOf("projects"));
});

test("old Feed and Home links land on live pages", () => {
  assert.deepEqual(fromPath("needs-you", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("deliverables", VIEWS), rootOf("deliverables"));
  assert.deepEqual(fromPath("outputs", VIEWS), { view: "deliverables", path: [], params: { files: "1" } });
  assert.deepEqual(fromPath("feed", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("home", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("home/all", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("home/alerts", VIEWS), rootOf("alerts"));
  assert.deepEqual(fromPath("home/alerts/board%3Ab-1", VIEWS), { view: "alerts", path: [], params: { item: "board:b-1" } });
  assert.deepEqual(fromPath("home/all/deliverable%3Asample", VIEWS), { view: "deliverables", path: [], params: { item: "sample" } });
  assert.deepEqual(fromPath("home/all/decision%3Ad-1", VIEWS), { view: "projects", path: [], params: { item: "d-1" } });
  assert.deepEqual(fromPath("home/all/prompt%3Aix-1", VIEWS), { view: "projects", path: [], params: { item: "ix-1" } });
  assert.deepEqual(fromPath("home/needs/prompt%3Aix-1", VIEWS), { view: "projects", path: [], params: { item: "ix-1" } });
  assert.deepEqual(fromPath("home/all/merge%3Apr-42", VIEWS), { view: "projects", path: [], params: { item: "pr-42" } });
  assert.deepEqual(fromPath("home/all/board%3Ab-6b45", VIEWS), { view: "alerts", path: [], params: { item: "board:b-6b45" } });
  assert.deepEqual(fromPath("home/all/msg%3Ai-1", VIEWS), rootOf("chat"));
  assert.deepEqual(fromPath("scope", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("scope/kite%2Fst-1", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("projects/~board", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("projects/~board/kite/t-1", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("projects/~left", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("pathways/kite", VIEWS), { view: "projects", path: ["kite"], params: { pathways: "1" } });
  assert.deepEqual(fromPath("agents", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("rules", VIEWS), { view: "settings", path: ["rules"], params: {} });
  assert.deepEqual(fromPath("wake-rules", VIEWS), { view: "settings", path: ["wake-rules"], params: {} });
  assert.deepEqual(fromPath("profiles", VIEWS), { view: "settings", path: ["profiles"], params: {} });
  assert.deepEqual(fromPath("settings/unknown", VIEWS), rootOf("settings"));
  assert.equal(canonical("rules", VIEWS), "settings/rules");
  assert.equal(canonical("wake-rules", VIEWS), "settings/wake-rules");
  assert.equal(canonical("profiles", VIEWS), "settings/profiles");
  assert.deepEqual(fromPath("no-such-page", VIEWS), rootOf("projects"));
  assert.deepEqual(fromPath("projects/%E0%A4%A", VIEWS), rootOf("projects"));
});

test("the URL bb hands back compares equal to the one we gave it, however often it was encoded", () => {
  const ours = toPath({ view: "alerts", path: [], params: { item: "board:b-6b45" } }, VIEWS);
  assert.equal(canonical(ours, VIEWS), ours);
  assert.equal(canonical("home/all/board%253Ab-6b45", VIEWS), ours);
  assert.equal(canonical("home/all/board:b-6b45", VIEWS), ours);
  assert.equal(canonical("scope/kite%252Fst-1", VIEWS), "projects");
});

test("lead summary has its own deep link and preserves the existing project route",()=>{
  const r={view:"projects",path:["kite"],params:{summary:"1"}} as Route;
  assert.equal(toPath(r,VIEWS),"projects/~summary/kite");
  assert.deepEqual(fromPath(toPath(r,VIEWS),VIEWS),r);
  assert.deepEqual(fromPath("projects/kite",VIEWS),{view:"projects",path:["kite"],params:{}});
});
