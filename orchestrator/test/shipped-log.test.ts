// The board keeps 7 days of shipped tasks and the since strip stops at 14, so "what shipped, ever" needs its own read.
// The owner reads it as a per-project count, day bars and a dated list, so:
// - a task counts once, dated when it last went into Shipped (tasks go back and forth), and only while it is shipped;
// - its since count agrees with the strip's on the same moves, and the projects' counts add up to the total;
// - days before the first logged move are not drawn as zero, they are not drawn;
// - the list pages newest first without losing or repeating a task.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Engine } from "../core/engine.ts";
import { statusParams } from "../core/status.ts";
import { shippedLog } from "../core/work-board.ts";
import { countMoves } from "../core/since.ts";
import { presets, shippedDays } from "../server.ts";
import { rpcContract } from "../contract.ts";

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

test("tasks shipped on three days: the since count, the all-time count, a bar per day, and the projects adding up", () => {
  const s = setup();
  s.ship(0, T0 + DAY + 10 * H);
  s.ship(1, T0 + 2 * DAY + 10 * H);
  s.ship(2, T0 + 3 * DAY + 9 * H);
  s.ship(3, T0 + 3 * DAY + 15 * H);
  s.clock.t = T0 + 3 * DAY + 18 * H;
  s.e.publishStatus(s.pine, statusParams.parse({ goal: "Ship", steps: [{ id: s.p1, title: "P", state: "done" }] }));
  const now = T0 + 3 * DAY + 20 * H;
  const since = T0 + 2 * DAY;
  const days = [T0 - DAY, T0, T0 + DAY, T0 + 2 * DAY, T0 + 3 * DAY];
  const log = shippedLog(s.db as never, now, { since, days });
  assert.equal(log.allTime, 5);
  assert.equal(log.count, 4, "B, C, D and P shipped since the picked time");
  assert.deepEqual(log.projects, [{ slug: "kite", since: 3, allTime: 4 }, { slug: "pine", since: 1, allTime: 1 }]);
  assert.equal(log.projects.reduce((n, p) => n + p.since, 0), log.count, "the projects' counts add up to the total");
  assert.deepEqual(log.days.map((d) => d.n), [null, 0, 1, 1, 3], "the day before the first logged move is not charted; today runs to now");
  const strip = countMoves(s.db.prepare(`SELECT * FROM task_moves`).all() as never, since).ids.shipped.length;
  assert.equal(log.count, strip, "with every task still shipped, the strip counts the same tasks");
  const kite = shippedLog(s.db as never, now, { since, project: "kite" });
  assert.equal(kite.count, 3);
  assert.deepEqual(kite.tasks.map((t) => t.title), ["D", "C", "B", "A"], "newest first");
});

test("a task that left Shipped is not counted, and one that came back is dated by its return", () => {
  const s = setup();
  s.ship(0, T0 + DAY);
  s.clock.t = T0 + DAY + H;
  s.e.boardMove(s.ids[0]!, "in_progress");
  const away = shippedLog(s.db as never, T0 + DAY + 2 * H, { since: T0 });
  assert.equal(away.allTime, 0, "moved back out of Shipped: not shipped now");
  s.clock.t = T0 + 2 * DAY;
  s.e.boardMove(s.ids[0]!, "shipped");
  const back = shippedLog(s.db as never, T0 + 2 * DAY + H, { since: T0 + 2 * DAY - H });
  assert.equal(back.count, 1);
  assert.equal(back.tasks[0]!.at, T0 + 2 * DAY, "dated by its latest move into Shipped");
});

test("Show all pages newest first, without losing or repeating a task", () => {
  const s = setup();
  for (let i = 0; i < 4; i++) s.ship(i, T0 + DAY + i * H);
  const now = T0 + 2 * DAY;
  const one = shippedLog(s.db as never, now, { since: T0, limit: 3 });
  assert.equal(one.tasks.length, 3);
  assert.ok(one.next, "more to come");
  const two = shippedLog(s.db as never, now, { since: T0, limit: 3, before: one.next });
  assert.deepEqual([...one.tasks, ...two.tasks].map((t) => t.title), ["D", "C", "B", "A"]);
  assert.equal(two.next, null);
});

test("each day bar starts at local midnight, also on the days the clocks change", () => {
  const midnight = (zone: string, at: number) => new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  const sydney = shippedDays("Australia/Sydney", Date.parse("2026-10-05T01:00:00Z"));
  assert.ok(sydney.every((d) => midnight("Australia/Sydney", d) === "00:00"), "clocks go forward on 4 October");
  assert.equal(sydney.at(-2), Date.parse("2026-10-03T14:00:00Z"), "4 October starts on standard time");
  assert.equal(sydney.at(-1), Date.parse("2026-10-04T13:00:00Z"), "5 October starts on summer time");
  const berlin = shippedDays("Europe/Berlin", Date.parse("2026-10-26T09:00:00Z"));
  assert.ok(berlin.every((d) => midnight("Europe/Berlin", d) === "00:00"), "clocks go back on 25 October");
  assert.equal(berlin.at(-1)! - berlin.at(-2)!, 25 * 3_600_000, "the day the clocks go back has 25 hours");
  const santiago = shippedDays("America/Santiago", Date.parse("2026-09-07T15:00:00Z"));
  assert.equal(santiago.at(-2), Date.parse("2026-09-06T04:00:00Z"), "6 September has no midnight: it starts at 01:00, when the clocks jump");
  assert.equal(midnight("America/Santiago", santiago.at(-2)! - 1), "23:59", "the instant before is still 5 September");
});

test("the defer presets land on the owner's 18:00 and 09:00, with one formatter for the request", () => {
  const now = Date.parse("2026-10-25T08:00:00Z");
  const p = presets("Europe/Berlin", now);
  assert.equal(p.find((x) => x.id === "evening")?.until, "2026-10-25T17:00:00.000Z", "18:00 on the day the clocks went back is 17:00 UTC");
  assert.equal(p.find((x) => x.id === "tomorrow")?.until, "2026-10-26T08:00:00.000Z");
  assert.deepEqual(presets("Not/AZone", now).find((x) => x.id === "tomorrow")?.until, "2026-10-26T09:00:00.000Z", "an unknown zone reads as UTC");
});

test("a project's history never shows another project's moves, not even when its chart starts", () => {
  const s = setup();
  s.ship(0, T0 + DAY);
  s.clock.t = T0 + 2 * DAY + H;
  const fir = s.e.register("T-fir", "lead", "fir");
  s.e.publishStatus(fir, statusParams.parse({ goal: "Ship", steps: [{ title: "F", state: "done" }] }));
  const now = T0 + 4 * DAY;
  const days = [T0, T0 + DAY, T0 + 2 * DAY, T0 + 3 * DAY];
  const firLog = shippedLog(s.db as never, now, { since: T0, project: "fir", days });
  assert.equal(firLog.chartFrom, T0 + 2 * DAY + H, "fir's chart starts at fir's first move, not kite's");
  assert.deepEqual(firLog.days.map((d) => d.n), [null, null, 1, 0]);
  const nobody = shippedLog(s.db as never, now, { since: T0, project: "no-such-project", days });
  assert.equal(nobody.chartFrom, null, "an unknown project learns nothing");
  assert.deepEqual(nobody.days.map((d) => d.n), [null, null, null, null]);
});

test("since is null or a whole epoch time in ms from 0 to now", () => {
  const input = rpcContract.boardShipped.input;
  assert.ok(input.safeParse({ since: null, zone: "UTC" }).success);
  assert.ok(input.safeParse({ since: 0, zone: "UTC" }).success);
  assert.ok(!input.safeParse({ since: 1e20, zone: "UTC" }).success, "past what a Date holds");
  assert.ok(!input.safeParse({ since: -1, zone: "UTC" }).success);
  assert.ok(!input.safeParse({ since: 1.5, zone: "UTC" }).success);
  const s = setup();
  assert.throws(() => s.e.boardShipped({ since: s.clock.t + DAY, days: () => [] }), /later than now/);
  assert.equal(s.e.boardShipped({ since: null, days: () => [] }).since, s.clock.t - 7 * DAY, "null keeps the board's week");
});
