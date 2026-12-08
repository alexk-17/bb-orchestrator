// Group by Project (one lane per project in the List's order) and Group by Stage, as the board's model and its drawn
// lanes read them: the stage header's numbers, the one Waiting on you count, the quiet fold and a closed card's word.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFileSync } from "node:fs";
import { createElement as h, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BOARD_COLUMNS, type BoardTask, type NeedsYou, type Projects, type WorkBoard } from "../contract.ts";
import type { BoardLens } from "../app/work-board-model.ts";
import { columnsOf, firstColumn, laneTotals, lanesOf, shipBars, stagesOf, stateWordOf, waitingBadges, waitingOf } from "../app/work-board-model.ts";
import { attentionOrder } from "../app/command-center.ts";
import { cleanTsx, importTsx } from "./tsx-render.ts";

after(cleanTsx);

const none = { threads: [], prs: [], deliverables: [], cards: [] };
const task = (id: string, project: string, column: BoardTask["column"], extra: Partial<BoardTask> = {}): BoardTask => ({ id, project, title: `Task ${id}`, state: "open", step: null, column, derived: column, since: null, why: "planned", hand: null, sig: "0", ...none, ...extra });
const card = (id: string, extra: Partial<BoardTask["cards"][number]> = {}) => ({ id, title: `Card ${id}`, level: "person", ownerWaits: true, deferred: false, held: false, askedAt: 100, ...extra }) as BoardTask["cards"][number];
const pr = (n: number, extra: Partial<BoardTask["prs"][number]> = {}) => ({ url: `https://example.test/pull/${n}`, number: n, state: "open", wait: "review", attention: null, at: 100, ...extra }) as BoardTask["prs"][number];
const board = (slugs: string[], tasks: BoardTask[]): WorkBoard => ({ now: 0, since: 0, projects: slugs.map((slug) => ({ slug, tasks: tasks.filter((t) => t.project === slug), unfiled: none, dropped: [] })) });
const project = (slug: string, extra: Record<string, unknown> = {}) => ({ slug, priority: "normal", heldAt: null, archivedAt: null, lead: null, status: null, plan: null, summary: null, direct: null, ...extra }) as unknown as Projects[number];

// asks-you has a card for the owner, so the List puts it first; quiet-one has nothing on the board at all
const tasks = [
  task("t-1", "alpha", "planned"),
  task("t-2", "alpha", "shipped", { since: 500 }),
  task("t-3", "asks-you", "waiting", { cards: [card("c-1")] }),
  task("t-4", "asks-you", "in_review", { prs: [pr(1), pr(2, { wait: "ci" })] }),
  task("t-5", "asks-you", "waiting", { hand: { holds: true } as BoardTask["hand"] }),
  task("t-6", "beta", "blocked", { prs: [pr(3, { wait: "blocked" })] }),
];
const b = board(["alpha", "asks-you", "beta", "quiet-one"], tasks);
const rows = waitingOf(b, undefined);
const forYou = waitingBadges(rows);
const order = ["alpha", "asks-you", "beta", "quiet-one"].map((s) => project(s)).sort(attentionOrder(new Map(), 1_000, (p) => forYou.get(p.slug) ?? 0)).map((p) => p.slug);

test("lanes follow the List's order: the project whose card waits on the owner comes first, the rest by name", () => {
  assert.equal(order[0], "asks-you");
  assert.deepEqual(lanesOf(b, order, rows).map((l) => l.slug), order);
  assert.deepEqual(lanesOf(b, ["beta"], rows).map((l) => l.slug), ["beta", "alpha", "asks-you", "quiet-one"], "a project the List doesn't hold yet goes last, by name");
});

test("the stage header counts tasks per stage as the Stage view does, except Waiting on you, which counts the one list, as the lane badges sum", () => {
  const lanes = lanesOf(b, order, rows);
  const totals = laneTotals(lanes);
  const stages = stagesOf(b, null, null, rows, order);
  for (const c of BOARD_COLUMNS) if (c !== "waiting") assert.equal(totals[c], columnsOf(b, null).find((x) => x.column === c)!.tasks.length, c);
  assert.equal(totals.waiting, rows.length);
  assert.equal(totals.waiting, [...waitingBadges(rows).values()].reduce((n, x) => n + x, 0));
  assert.equal(stages.find((c) => c.column === "waiting")!.count, totals.waiting, "Stage's Waiting on you header shows Project's number");
});

test("a task held in Waiting by hand, with nothing waiting on the owner, still shows under the rows but is not counted", () => {
  const asks = lanesOf(b, order, rows).find((l) => l.slug === "asks-you")!;
  assert.deepEqual(asks.rows.map((r) => r.task), ["t-3"]);
  assert.deepEqual(asks.cells.waiting.map((t) => t.id), ["t-5"], "the row covers t-3; t-5 has no row");
  const stage = stagesOf(b, null, null, rows, order).find((c) => c.column === "waiting")!;
  assert.deepEqual([stage.count, stage.tasks.map((t) => t.id)], [1, ["t-5"]]);
});

test("quiet means nothing open and nothing shipped since the picked time; a picked lens narrows the lanes as it narrows the columns", () => {
  assert.deepEqual(lanesOf(b, order, rows).filter((l) => l.quiet).map((l) => l.slug), ["quiet-one"]);
  const lens = { since: 0, moved: { "t-6": { from: null, to: "blocked" as const, at: 1, isNew: true } }, onlyMoved: true };
  const moved = lanesOf(b, order, [], lens);
  assert.deepEqual(moved.filter((l) => !l.quiet).map((l) => l.slug), ["beta"]);
  assert.deepEqual(laneTotals(moved).blocked, columnsOf(b, null, lens).find((c) => c.column === "blocked")!.tasks.length);
});

test("Stage keeps today's columns with cards in the List's project order, and a phone opens on Waiting on you when only rows wait", () => {
  const two = board(["zed", "asks-you"], [task("t-a", "zed", "planned"), task("t-b", "asks-you", "planned")]);
  assert.deepEqual(stagesOf(two, null, null, [], ["asks-you", "zed"])[0]!.tasks.map((t) => t.id), ["t-b", "t-a"]);
  const needs = { cards: [{ id: "c-9", title: "Pick one", project: "zed", askedAt: "2026-12-01T00:00:00Z" }], deferred: [], actions: [], interactions: [] } as unknown as NeedsYou;
  const rowsOnly = waitingOf(board(["zed"], [task("t-a", "zed", "planned")]), needs);
  assert.equal(firstColumn(stagesOf(board(["zed"], [task("t-a", "zed", "planned")]), null, null, rowsOnly, [])), "waiting", "a card on no task still opens the column");
});

test("a closed card keeps one word: what is wrong first, then what is open", () => {
  assert.deepEqual(stateWordOf(task("x", "p", "in_review", { prs: [pr(1, { wait: "blocked" }), pr(2)] })), { text: "1 to fix", group: "alarm" });
  assert.equal(stateWordOf(task("x", "p", "in_review", { prs: [pr(1), pr(2, { wait: "ci" })] }))?.text, "2 PRs");
  assert.equal(stateWordOf(task("x", "p", "in_review", { prs: [pr(1, { wait: "ci" })] }))?.text, "CI");
  assert.equal(stateWordOf(task("x", "p", "in_review", { cards: [card("c", { held: true })], prs: [pr(1)] }))?.text, "card held");
  assert.equal(stateWordOf(task("x", "p", "in_progress", { prs: [pr(1, { state: "draft" })] }))?.text, "draft");
  assert.equal(stateWordOf(task("x", "p", "planned", { prs: [pr(1, { state: "merged" })] })), null, "a merged PR is not open work");
  assert.equal(stateWordOf(task("x", "p", "waiting", { prs: [pr(1, { wait: "merge" })] })), null, "ready to merge waits on the owner: its row says Merge");
});

test("the Shipped cell's bars are one per local day from the picked time to today, never more than ten", () => {
  const now = new Date(2026, 11, 7, 15).getTime();
  const fri = new Date(2026, 11, 4, 18).getTime();
  const at = (d: number, hr = 12) => task(`s-${d}-${hr}`, "p", "shipped", { since: new Date(2026, 11, d, hr).getTime() });
  assert.deepEqual(shipBars([at(4, 20), at(5), at(5, 23), at(7, 1)], fri, now), [1, 2, 0, 1], "Fri to Mon");
  assert.equal(shipBars([], new Date(2026, 9, 1).getTime(), now).length, 10, "a long pick still fits the cell");
});

test("the drawn lanes: one sticky header with the totals, a badge per lane that sums to the Waiting header, the quiet fold, and closed cards that are one line each", async () => {
  type Any = ComponentType<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { Lanes } = await importTsx<Record<string, Any>>("app/work-board-lanes.tsx");
  const lanes = lanesOf(b, order, rows);
  const props = { lanes, totals: laneTotals(lanes), open: null, quietOpen: false, projects: new Map(), tones: null, since: 0, now: 1_000, selected: null, onLane: () => {}, onQuiet: () => {}, onOpen: () => {}, card: (t: BoardTask) => h("div", { "data-full": t.id }) };
  const html = renderToStaticMarkup(h(Lanes!, props));
  assert.match(html, /data-stage-total="waiting"><em>Waiting on you<\/em><b class="tabular-nums">1<\/b>/);
  assert.match(html, /data-lane-badge="1"/);
  assert.equal((html.match(/data-lane="/g) ?? []).length, 3, "the quiet project folds into one line");
  assert.match(html, /data-quiet-toggle=""[^>]*>.*1 quiet.*quiet-one/);
  assert.match(html, /<i class="wb-k"[^>]*data-state-word="">2 PRs<\/i>Task t-4/, "a closed card: its word, then its title");
  assert.doesNotMatch(html, /data-full=/, "no full card while every lane is closed");
  const open = renderToStaticMarkup(h(Lanes!, { ...props, open: "beta" }));
  assert.match(open, /data-lane="beta" data-open="true"/);
  assert.match(open, /data-full="t-6"/, "an open lane draws the full cards");
  const folded = renderToStaticMarkup(h(Lanes!, { ...props, quietOpen: true }));
  assert.equal((folded.match(/data-lane="/g) ?? []).length, 4, "unfolded, the quiet lane shows");
});

test("the lanes' styles mark the open lane by its own class and fill only cells with something in them, with no ancestor :has() and no coloured left edge", () => {
  const src = readFileSync(new URL("../app/work-board-lanes.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(src, /:has\(/);
  assert.doesNotMatch(src, /border-left/);
  assert.match(src, /\.wb-lane\.open \{[^}]*box-shadow: 0 0 0 1px/);
  assert.match(src, /\.wb-cell\.empty \{ background: none; \}/);
  assert.match(src, /@media \(pointer: coarse\) \{\n\s+\.wb-mini, \.wb-pcell, \.wb-quiet \{ min-height: 44px; \}/);
});

test("a picked lens narrows Waiting on you to the rows of the tasks it shows, so a pill never opens on an unrelated card", () => {
  const needs = { cards: [{ id: "c-x", title: "Loose", project: "beta", askedAt: "2026-12-01T00:00:00Z" }], deferred: [], actions: [], interactions: [] } as unknown as NeedsYou;
  const all = waitingOf(b, needs);
  const pick = { since: 0, moved: {}, onlyMoved: false, pick: { key: "shipped", ids: ["t-2"] } } as unknown as BoardLens;
  const cols = stagesOf(b, null, pick, all, order);
  assert.deepEqual([cols.find((c) => c.column === "waiting")!.count, firstColumn(cols)], [0, "shipped"], "neither asks-you's card nor beta's loose one is in the pick");
  assert.deepEqual(laneTotals(lanesOf(b, order, all, pick)).waiting, 0);
  const own = { ...pick, pick: { key: "waiting", ids: ["t-3"] } } as BoardLens;
  assert.deepEqual(stagesOf(b, null, own, all, order).find((c) => c.column === "waiting")!.rows.map((r) => r.key), ["card:c-1"], "a picked task keeps its own row");
});

test("an undated Shipped task the lead still lists shows in its lane, but is no shipment in the period: it neither keeps the lane busy nor counts in the line", async () => {
  const old = board(["old"], [task("t-u", "old", "shipped", { since: null })]);
  assert.equal(lanesOf(old, [], [])[0]!.quiet, true);
  assert.equal(lanesOf(board(["old"], [task("t-d", "old", "shipped", { since: 900 })]), [], [])[0]!.quiet, false);
  type Any = ComponentType<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { Lanes } = await importTsx<Record<string, Any>>("app/work-board-lanes.tsx");
  const lanes = lanesOf(old, [], []);
  const html = renderToStaticMarkup(h(Lanes!, { lanes, totals: laneTotals(lanes), open: "old", quietOpen: false, projects: new Map(), tones: null, since: 0, now: 1_000, selected: null, onLane: () => {}, onQuiet: () => {}, onOpen: () => {}, card: (t: BoardTask) => h("div", { "data-full": t.id }) }));
  assert.doesNotMatch(html, /data-ship-line/, "no count and no bars for a task with no date");
  assert.match(html, /data-full="t-u"/, "the task itself still shows");
});

test("until Needs you has loaded, no lane folds as quiet and Waiting on you's total reads as not known, never as 0", async () => {
  const unknown = lanesOf(b, order, waitingOf(b, undefined), null, false);
  assert.equal(unknown.filter((l) => l.quiet).length, 0);
  type Any = ComponentType<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { Lanes } = await importTsx<Record<string, Any>>("app/work-board-lanes.tsx");
  const html = renderToStaticMarkup(h(Lanes!, { lanes: unknown, totals: laneTotals(unknown), open: null, quietOpen: false, waitsKnown: false, projects: new Map(), tones: null, since: 0, now: 1_000, selected: null, onLane: () => {}, onQuiet: () => {}, onOpen: () => {}, card: () => null }));
  assert.match(html, /data-stage-total="waiting"><em>Waiting on you<\/em><b class="tabular-nums" title="Needs you hasn&#x27;t loaded">…<\/b>/);
});

test("a row standing in for a waiting task drags as that task's card would; a row on a task in another column doesn't", async () => {
  const stage = stagesOf(b, null, null, rows, order).find((c) => c.column === "waiting")!;
  assert.deepEqual([...stage.covered], ["t-3"]);
  const { WaitingMini } = await importTsx<Record<string, ComponentType<any>>>("app/work-board-lanes.tsx"); // eslint-disable-line @typescript-eslint/no-explicit-any
  const row = stage.rows[0]!;
  assert.match(renderToStaticMarkup(h(WaitingMini!, { r: row, selected: null, onOpen: () => {}, drags: true })), /data-task="t-3" data-column="waiting"/);
  assert.doesNotMatch(renderToStaticMarkup(h(WaitingMini!, { r: row, selected: null, onOpen: () => {} })), /data-task=/);
});

test("an open quiet lane stays where it was drawn, under the quiet line, so the toggle the viewer pressed keeps focus", async () => {
  type Any = ComponentType<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { Lanes } = await importTsx<Record<string, Any>>("app/work-board-lanes.tsx");
  const lanes = lanesOf(b, order, rows);
  const props = { lanes, totals: laneTotals(lanes), open: "quiet-one", projects: new Map(), tones: null, since: 0, now: 1_000, selected: null, onLane: () => {}, onQuiet: () => {}, onOpen: () => {}, card: () => null };
  for (const quietOpen of [true, false]) {
    const html = renderToStaticMarkup(h(Lanes!, { ...props, quietOpen }));
    assert.ok(html.indexOf('data-lane="quiet-one"') > html.indexOf("data-quiet-toggle"), `quiet line ${quietOpen ? "open" : "folded"}`);
  }
  assert.match(readFileSync(new URL("../app/work-board-lanes.tsx", import.meta.url), "utf8"), /\.wb-quiet \{[^}]*flex-wrap: nowrap;[^}]*overflow: hidden;/, "the folded quiet line stays one line");
});

test("a PR two tasks share keeps its Merge row under a lens that shows only the second task", () => {
  const shared = pr(7, { wait: "merge" });
  const two = board(["kite"], [task("t-a", "kite", "in_review", { prs: [shared] }), task("t-b", "kite", "in_review", { prs: [shared] })]);
  const all = waitingOf(two, undefined);
  assert.deepEqual(all.map((r) => r.task), ["t-a"], "one row per PR");
  const moved = { since: 0, moved: { "t-b": { from: "in_progress", to: "in_review", at: 1, isNew: false } }, onlyMoved: true } as unknown as BoardLens;
  const row = stagesOf(two, null, moved, all, ["kite"]).find((c) => c.column === "waiting")!;
  assert.equal(row.count, 1);
  assert.deepEqual([row.rows[0]!.task, row.rows[0]!.title], ["t-b", "Task t-b: PR #7 is ready"], "the row opens the task the lens shows");
  assert.equal(laneTotals(lanesOf(two, ["kite"], all, moved)).waiting, 1);
});

test("Stage's Waiting on you follows the List's project order, like its other columns", () => {
  const needs = { cards: [{ id: "c-z", title: "Decide", project: "zed", askedAt: "2026-12-01T00:00:00Z" }], deferred: [], actions: [], interactions: [] } as unknown as NeedsYou;
  const two = board(["zed", "asks-you"], [task("t-m", "asks-you", "in_review", { prs: [pr(8, { wait: "merge" })] })]);
  const all = waitingOf(two, needs);
  assert.deepEqual(all.map((r) => r.project), ["zed", "asks-you"], "the one list runs Decide before Merge");
  assert.deepEqual(stagesOf(two, null, null, all, ["asks-you", "zed"]).find((c) => c.column === "waiting")!.rows.map((r) => r.project), ["asks-you", "zed"]);
});

test("until Needs you is read, or while its last read failed, no lane badge shows a part count; the ship line reads the period of the board it draws", async () => {
  type Any = ComponentType<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { Lanes } = await importTsx<Record<string, Any>>("app/work-board-lanes.tsx");
  const lanes = lanesOf(b, order, rows, null, false);
  const html = renderToStaticMarkup(h(Lanes!, { lanes, totals: laneTotals(lanes), open: null, quietOpen: false, waitsKnown: false, projects: new Map(), tones: null, since: 0, now: 1_000, selected: null, onLane: () => {}, onQuiet: () => {}, onOpen: () => {}, card: () => null }));
  assert.doesNotMatch(html, /data-lane-badge/);
  const view = readFileSync(new URL("../app/work-board.tsx", import.meta.url), "utf8");
  assert.match(view, /const waitsKnown = !!reads\.needs && !reads\.needsFailed;/);
  assert.match(view, /since=\{board\.since\}/, "not the picker's new time while the old board still shows");
  assert.match(view, /drags=\{!!x\.row\.task && covered\.has\(x\.row\.task\)\}/, "Stage's rows drag as the tasks they cover");
  assert.match(readFileSync(new URL("../app.tsx", import.meta.url), "utf8"), /needsFailed=\{!!needs\.error\}/, "a failed refresh counts, cached data or not");
});

test("Stage's Waiting on you draws rows and waiting tasks with no row together, in the List's project order", () => {
  const needs = { cards: [{ id: "c-z", title: "Decide", project: "zed", askedAt: "2026-12-01T00:00:00Z" }], deferred: [], actions: [], interactions: [] } as unknown as NeedsYou;
  const two = board(["zed", "asks-you"], [task("t-h", "asks-you", "waiting", { hand: { holds: true } as BoardTask["hand"] })]);
  const col = stagesOf(two, null, null, waitingOf(two, needs), ["asks-you", "zed"]).find((c) => c.column === "waiting")!;
  assert.deepEqual(col.mixed.map((x) => ("row" in x ? x.row.key : x.task.id)), ["t-h", "card:c-z"]);
  assert.match(readFileSync(new URL("../app/work-board.tsx", import.meta.url), "utf8"), /\(rows\.length \? mixed : tasks\.map/, "the column draws that order");
});

test("closing an open quiet lane while the quiet group is folded hands focus to the quiet line", () => {
  const src = readFileSync(new URL("../app/work-board-lanes.tsx", import.meta.url), "utf8");
  assert.match(src, /const hides = !quietOpen && slug === open && quiet\.some\(\(l\) => l\.slug === slug\);/);
  assert.match(src, /if \(hides\) requestAnimationFrame\(\(\) => quietLine\.current\?\.focus\(\)\);/);
  assert.match(src, /<div ref=\{quietLine\} className="wb-quiet"/);
});

test("while the board drawn is from another period than the one picked, Shipped reads as not known, in the header, the lane and Stage's column", async () => {
  type Any = ComponentType<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { Lanes } = await importTsx<Record<string, Any>>("app/work-board-lanes.tsx");
  const lanes = lanesOf(b, order, rows);
  const props = { lanes, totals: laneTotals(lanes), open: null, quietOpen: false, projects: new Map(), tones: null, since: 0, now: 1_000, selected: null, onLane: () => {}, onQuiet: () => {}, onOpen: () => {}, card: () => null };
  const stale = renderToStaticMarkup(h(Lanes!, { ...props, shipKnown: false }));
  assert.match(stale, /data-stage-total="shipped"><em>Shipped<\/em><b class="tabular-nums" title="The picked period hasn&#x27;t loaded">…<\/b>/);
  assert.match(stale, /data-ship-line=""><b title="The picked period hasn&#x27;t loaded">…<\/b>/);
  assert.match(renderToStaticMarkup(h(Lanes!, props)), /data-ship-line=""><b>1<\/b>/);
  const view = readFileSync(new URL("../app/work-board.tsx", import.meta.url), "utf8");
  assert.match(view, /stale: !q\.data && !!last\.current/, "the last board shown while another period's read is pending or failed");
  assert.match(view, /\(c\.column === "shipped" && !shipKnown\) \? "…"/, "Stage's Shipped header too");
});

test("a task that shipped before the period but still holds a review shows in the Shipped cell without counting as shipped in it", async () => {
  type Any = ComponentType<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { Lanes } = await importTsx<Record<string, Any>>("app/work-board-lanes.tsx");
  const old = board(["old"], [task("t-o", "old", "shipped", { since: 100, deliverables: [{ id: "d-1", title: "R", state: "review", rev: 1, at: 100, approvedAt: null }] })]);
  const lanes = lanesOf(old, [], waitingOf(old, undefined));
  const html = renderToStaticMarkup(h(Lanes!, { lanes, totals: laneTotals(lanes), open: null, quietOpen: false, projects: new Map(), tones: null, since: 500, now: 1_000, selected: null, onLane: () => {}, onQuiet: () => {}, onOpen: () => {}, card: () => null }));
  assert.doesNotMatch(html, /data-ship-line/);
  assert.match(html, /data-task="t-o" data-column="shipped"/);
});
