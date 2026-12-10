// Enter after a number key must never press the button that happens to have focus. Five reviews each found one more
// pane or path where a number key was rejected or not armed and Enter then answered the focused card, so the rule lives
// in one key layer (key-layer.ts, gated in app.tsx) and every pane that draws answer buttons is found from the sources.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { digitGates, layerAction, pressEnter, pressNumber, step, type Gate, type KeyOpt, type KeyRow, type TargetLike } from "../app/keys.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);

const ROOT = new URL("../", import.meta.url);
const read = (f: string) => readFileSync(new URL(f, ROOT), "utf8");
const sources = ["app.tsx", ...readdirSync(new URL("app/", ROOT), { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f)).map((f) => `app/${f}`)];

/** The files that draw answer buttons: through the one writer of their attributes, or through CardView, which does. */
const panes = sources.filter((f) => f !== "app/answer-option.ts" && f !== "app/answer-ui.tsx" && /optionData\(|<CardView\b/.test(read(f))).sort();

test("answer buttons get their key attributes in one place only", () => {
  const writers = sources.filter((f) => /data-option=\{|"data-option":|data-option-number=\{|"data-option-number":/.test(read(f)));
  assert.deepEqual(writers, ["app/answer-option.ts"], "a pane writing data-option itself skips the key layer");
});

test("the panes drawing answer buttons are found from the sources, and each marks its rows for the key layer", () => {
  for (const known of ["app/projects-rail.tsx", "app/scope.tsx", "app/work-board-panel.tsx"]) assert.ok(panes.includes(known), `${known} draws answers`);
  for (const f of panes) {
    const src = read(f);
    const direct = /optionData\(/.test(src);
    assert.ok(!direct || /keyRowData\(/.test(src), `${f} draws answer buttons itself, so it must mark the rows that hold them`);
    assert.doesNotMatch(src, /useViewKeys\("|t === "pick"|t === "send"/, `${f} handles 1–4 or Enter itself`);
  }
});

type El = { attrs: Record<string, string>; parent: El | null };
/** The answer rows in rendered markup, as the key layer reads them from the page (key-layer.ts rowModel). */
function rowsIn(html: string): KeyRow[] {
  const rows = new Map<El, KeyRow>();
  const order: KeyRow[] = [];
  let at: El | null = null;
  const up = (e: El | null, attr: string): El | null => (e === null ? null : attr in e.attrs ? e : up(e.parent, attr));
  const outer = (e: El | null): El | null => {
    let found: El | null = null;
    for (let x = e; x; x = x.parent) if ("data-key-row" in x.attrs) found = x;
    return found;
  };
  for (const m of html.matchAll(/<(\/?)([a-zA-Z0-9-]+)([^>]*?)(\/?)>/g)) {
    const [, close, tag, rest, self] = m;
    if (close) {
      at = (at as El | null)?.parent ?? null;
      continue;
    }
    const attrs: Record<string, string> = {};
    for (const a of rest!.matchAll(/([a-zA-Z0-9-:]+)(?:="([^"]*)")?/g)) attrs[a[1]!] = a[2] ?? "";
    const el: El = { attrs, parent: at };
    if ("data-key-row" in attrs && !outer(at)) {
      const row: KeyRow = { id: attrs["data-key-row"]!, card: attrs["data-key-card"] ?? null, options: [], expand: false };
      rows.set(el, row);
      order.push(row);
    }
    if ("data-option" in attrs) {
      const row = outer(el);
      assert.ok(row, `answer ${attrs["data-option"]} is drawn outside any key row`);
      const card = up(el, "data-card")!;
      rows.get(row)!.options.push({ card: card.attrs["data-card"]!, rev: card.attrs["data-rev"]!, option: attrs["data-option"]!, number: Number(attrs["data-option-number"]), enabled: !("disabled" in attrs), armed: attrs["data-armed"] === "true" });
    }
    if ("data-key-expand" in attrs) rows.get(outer(el)!)!.expand = true;
    const voids = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;
    if (!self && !voids.test(tag!)) at = el;
  }
  return order;
}

const card = (id: string, rev: number) => ({ id, rev, origin: "lead:x", asker: "lead:x", title: `Card ${id}`, options: [{ id: `${id}-hold`, label: "Hold" }, { id: `${id}-go`, label: "Go", recommended: true }], blocks: [], prs: [], allowText: false });
const act = { answer() {}, defer() {}, secret() {}, bringBack() {} };

/**
 * One pane, driven through the functions app.tsx calls in the order it calls them: the gate first, then decide, then
 * the layer. A focused answer button is pressed by the browser only when decide leaves Enter to it.
 */
class Page {
  gate: Gate = null;
  sel: string | null = null;
  focus: { row: string; option: KeyOpt } | null = null;
  sent: string[] = [];
  rows: KeyRow[];
  pane: string;
  constructor(rows: KeyRow[], pane = "p1") {
    this.rows = rows;
    this.pane = pane;
  }
  row = () => this.rows.find((r) => r.id === this.sel) ?? null;
  target = (): TargetLike => (this.focus ? { tagName: "BUTTON" } : null);
  key(k: string) {
    const { gated, a } = layerAction(this.gate, { key: k, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false }, this.target());
    if (!a) {
      if ((k === "Enter" || k === " ") && !gated && this.focus) this.sent.push(this.focus.option.option);
      return;
    }
    if (a.t === "pick") this.gate = pressNumber(this.pane, this.row(), a.n).gate;
    if (a.t === "send" && this.gate) {
      const r = pressEnter(this.gate, this.pane, this.row());
      if (r.press) this.sent.push(r.press.option);
    }
    if (a.t === "move") {
      this.sel = step(this.rows.map((r) => r.id), this.sel, a.dir);
      this.gate = null;
      this.focus = null; // the layer focuses the row itself
    }
  }
  tabTo(row: string, n: number) {
    this.gate = null; // focusin
    this.focus = { row, option: this.rows.find((r) => r.id === row)!.options.find((o) => o.number === n)! };
  }
}

const { CardView } = await importTsx<typeof import("../app/needs-you.tsx")>("app/needs-you.tsx");
const drawn = (cards: ReturnType<typeof card>[]) => rowsIn(cards.map((c) => renderToStaticMarkup(h(CardView, { card: c as never, list: "cards", presets: [], isArmed: true, act: act as never, mon: null }))).join(""));

for (const pane of panes) {
  test(`${pane}: a number after Tab to an answer, with no card selected, sends nothing`, () => {
    const p = new Page(drawn([card("a", 1), card("b", 1)]));
    p.tabTo("a", 2);
    p.key("1");
    p.key("Enter");
    p.key(" ");
    assert.deepEqual(p.sent, []);
  });

  test(`${pane}: focus on A's answer, J/K to B, a number, Enter: A is never sent; B's option is, if B has one`, () => {
    const withAnswers = new Page(drawn([card("a", 1), card("b", 1)]));
    withAnswers.tabTo("a", 2);
    withAnswers.key("j");
    withAnswers.key("j");
    withAnswers.key("1");
    withAnswers.key("Enter");
    assert.deepEqual(withAnswers.sent, ["b-go"], "the pick on B, never the focused A");

    const rows = drawn([card("a", 1)]);
    const status: KeyRow = { id: "b", card: null, options: [], expand: false };
    const without = new Page([...rows, status]);
    without.tabTo("a", 2);
    without.focus = { row: "a", option: rows[0]!.options[1]! };
    without.sel = "b"; // J/K by mouse-free selection, focus left on A (a project row's status ask has no answers)
    without.key("1");
    without.key("Enter");
    assert.deepEqual(without.sent, [], "a rejected number leaves nothing for Enter to press");
  });

  test(`${pane}: J/K to a card, a number, Enter sends that option on that card`, () => {
    const p = new Page(drawn([card("a", 1), card("b", 3)]));
    p.key("j");
    p.key("2");
    p.key("Enter");
    assert.deepEqual(p.sent, ["a-hold"], "2 is the second answer as drawn: recommended first");
    p.key("j");
    p.key("1");
    p.key(" ");
    assert.deepEqual(p.sent, ["a-hold", "b-go"]);
  });

  test(`${pane}: plain Enter on a focused answer still sends it`, () => {
    const p = new Page(drawn([card("a", 1)]));
    p.tabTo("a", 2);
    p.key("Enter");
    assert.deepEqual(p.sent, ["a-hold"]);
  });
}

for (const k of ["0", "5", "6", "7", "8", "9"]) {
  test(`a digit with no answer (${k}) still gates Enter: a selected card or a focused answer is never sent`, () => {
    const p = new Page(drawn([card("a", 1), card("b", 1)]));
    p.key("j");
    p.key(k);
    p.key("Enter");
    p.tabTo("b", 2);
    p.gate = null;
    p.key(k);
    p.key("Enter");
    p.key(" ");
    assert.deepEqual(p.sent, []);
  });
}

test("a digit after an earlier pick drops it: Enter then sends nothing", () => {
  const p = new Page(drawn([card("a", 1)]));
  p.key("j");
  p.key("1");
  p.key("7");
  p.key("Enter");
  assert.deepEqual(p.sent, []);
});

test("our dialogs and popovers are drawn outside the panel, and a number there still gates Enter", () => {
  assert.match(read("app/ui/utils.ts"), /export const PORTAL = \{[^}]*"data-orch-portal": ""/);
  const portaled = sources.filter((f) => /<\w+\.Portal\b|createPortal\(/.test(read(f)));
  for (const f of ["app/ui/dialog.tsx", "app/ui/dropdown-menu.tsx", "app/ui/select.tsx", "app/image-popout.tsx"]) assert.ok(portaled.includes(f), `${f} draws outside the panel`);
  for (const f of portaled) {
    const src = read(f);
    const opened = [...src.matchAll(/<\w+\.Portal\b|createPortal\(/g)].length;
    assert.ok(src.split("{...PORTAL}").length - 1 >= opened, `${f}: everything drawn outside the panel spreads PORTAL, which marks it as ours`);
  }
  const app = read("app.tsx");
  assert.match(app, /if \(!gated && active\.closest\("\[data-orch-portal\]"\) && digitGates\(e, targetOf\(e\.target\)\)\) keyState\.gate = \{ pane: "", pick: null \};/);
  assert.match(app, /if \(!a\) \{\n\s+if \(!gated && digitGates\(e, targetOf\(e\.target\)\)\) keyState\.gate = \{ pane: "", pick: null \};/, "a digit in a menu inside the panel gates too");
  const k = (key: string) => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false });
  assert.equal(digitGates(k("1"), { tagName: "DIV", role: "option", insideRole: "listbox" }), true, "a list's typeahead digit still gates Enter");
  assert.equal(digitGates(k("7"), { tagName: "DIV", role: "menuitem", insideRole: "menu" }), true);
  assert.equal(digitGates(k("1"), { tagName: "TEXTAREA" }), false, "a digit typed into a box is text: Enter there still works");
  assert.equal(digitGates(k("a"), { tagName: "BUTTON" }), false);
  const sim = layerAction({ pane: "", pick: null }, { key: "Enter", shiftKey: false, metaKey: false, ctrlKey: false, altKey: false }, { tagName: "BUTTON" });
  assert.equal(sim.gated, true, "the dialog's focused confirm button is not pressed");
});

test("J/K walk only rows on screen: a list covered by an open item (inert, or keys off under Projects' sheet), hidden or not drawn is skipped", () => {
  const layer = read("app/key-layer.ts");
  assert.match(layer, /!r\.closest\("\[inert\], \[data-keys-off\], \[hidden\], \[aria-hidden=true\]"\) && r\.getClientRects\(\)\.length > 0/);
  // below 860px the Needs rows share the scroller the docked sheet covers: scrollable, but a key must never answer one
  assert.match(read("app/desktop-projects.tsx"), /className=\{wide \|\| inTwoPane \? "p-layout" : "p-layout orch-pane__scroll p-scroll"\}\s+data-keys-off=\{\(!wide && shown !== null\) \|\| undefined\}/);
  assert.doesNotMatch(layer, /document\.querySelector/, "the layer reads its own pane only");
  assert.match(read("app/alerts.tsx"), /ref=\{scroller\} className=\{[^\n]*\} inert=\{itemOpen \|\| undefined\}/, "a phone's open alert covers the list: the list is inert");
});

test("a pane whose selection is its address (Delivered) selects through the address, so a link moves the selection", () => {
  assert.match(read("app/deliverables.tsx"), /\}, \{ selected: picked, select: pick \}\);/);
  const layer = read("app/key-layer.ts");
  assert.match(layer, /const address = selectionFor\(pane\);\n\s+if \(address\) \{\n\s+const id = address\.selected\(\);/, "the selected row is the one the address names");
  assert.match(layer, /if \(address\) address\.select\(id\);/, "J/K change the address, not a selection of their own");
});

test("\"Picked …\" names the answer's own words, never the badge drawn beside them", () => {
  const html = renderToStaticMarkup(h(CardView, { card: card("a", 1) as never, list: "cards", presets: [], isArmed: true, act: act as never, mon: null }));
  assert.match(html, /data-option="a-go"[^>]*data-option-label="Go"/);
  assert.match(read("app/key-layer.ts"), /\?\.dataset\.optionLabel;/);
});

test("a pick is for the card revision it was made on, and for its own pane", () => {
  const [row] = drawn([card("a", 1)]);
  const gate = pressNumber("p1", row!, 1).gate;
  assert.equal(pressEnter(gate, "p2", row!).press, null, "the pane the pick was made in only");
  const [revised] = drawn([card("a", 2)]);
  assert.equal(pressEnter(gate, "p1", revised!).press, null, "a revised card needs a new pick");
  assert.equal(pressEnter(gate, "p1", row!).press?.option, "a-go");
});

test("app.tsx gates Enter and Space before anything else reads the key, and the layer owns J/K, 1–4 and Enter", () => {
  const app = read("app.tsx");
  const gate = app.indexOf("const { gated, a } = layerAction(keyState.gate, e, targetOf(e.target), keyState.help);");
  assert.ok(gate > 0 && gate < app.indexOf("const active = document.activeElement;"), "the gate runs before the focus-elsewhere return");
  assert.match(app, /a\.t === "move" \|\| a\.t === "pick" \|\| a\.t === "send" \? paneKey\(/);
  for (const ev of ["focusin", "pointerdown", "blur"]) assert.match(app, new RegExp(`addEventListener\\("${ev}", clearGate, true\\)`), `${ev} clears the gate: moving focus ends it`);
  assert.match(app, /addEventListener\("keyup", onKeyUp, true\)/, "Space presses a button on keyup");
});
