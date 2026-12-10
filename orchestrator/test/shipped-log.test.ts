import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine } from "../core/engine.ts";
import { statusParams } from "../core/status.ts";
import { presets } from "../server.ts";

const DAY = 86_400_000;
const T0 = Date.parse("2026-11-23T00:00:00Z");
const H = 3_600_000;

function setup() {
  const clock = { t: T0 + 9 * H };
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db as never, { now: () => clock.t, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { owner: "Robin", batchInbox: false });
  e.register("T-cos", "cos", null);
  const kite = e.register("T-kite", "lead", "kite");
  const pine = e.register("T-pine", "lead", "pine");
  const names = ["A", "B", "C", "D"];
  const ids = e.publishStatus(kite, statusParams.parse({ goal: "Ship", steps: names.map((title, i) => ({ title, state: i === 0 ? "current" : "next" })) })).steps.map((x) => x.id!);
  const [p1] = e.publishStatus(pine, statusParams.parse({ goal: "Ship", steps: [{ title: "P", state: "current" }] })).steps.map((x) => x.id!);
  const done = new Set<number>();
  const ship = (i: number, at: number) => {
    clock.t = at;
    done.add(i);
    e.publishStatus(kite, statusParams.parse({ goal: "Ship", steps: names.map((title, j) => ({ id: ids[j], title, state: done.has(j) ? "done" : "next" })) }));
  };
  return { e, db, clock, ids, p1: p1!, pine, ship };
}

test("a project's entire shipping history is newest first, including a task returned to Shipped", () => {
  const s = setup();
  for (let i = 0; i < 4; i++) s.ship(i, T0 + i * H);
  s.clock.t = T0 + DAY;
  s.e.boardMove(s.ids[0]!, "in_progress");
  assert.deepEqual(s.e.boardShipped("kite").map(t => t.title), ["D", "C", "B"]);
  s.e.boardMove(s.ids[0]!, "shipped");
  assert.deepEqual(s.e.boardShipped("kite").map(t => t.title), ["A", "D", "C", "B"]);
  assert.deepEqual(s.e.boardShipped("pine"), []);
});

test("the defer presets land on the owner's 18:00 and 09:00, with one formatter for the request", () => {
  const now = Date.parse("2026-10-25T08:00:00Z");
  const p = presets("Europe/Berlin", now);
  assert.equal(p.find((x) => x.id === "evening")?.until, "2026-10-25T17:00:00.000Z", "18:00 on the day the clocks went back is 17:00 UTC");
  assert.equal(p.find((x) => x.id === "tomorrow")?.until, "2026-10-26T08:00:00.000Z");
  assert.deepEqual(presets("Not/AZone", now).find((x) => x.id === "tomorrow")?.until, "2026-10-26T09:00:00.000Z", "an unknown zone reads as UTC");
});
