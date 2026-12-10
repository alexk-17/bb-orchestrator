import { pressEnter, pressNumber, resolveSelection, step, type Action, type KeyOpt, type KeyRow } from "./keys.ts";
import { emitKeys, keyState, say, selectionFor, selKey, selOf } from "./key-state.ts";

// The one key layer for J/K, 1–4 and Enter, for every pane: views mark rows and answer buttons (answer-option.ts) and
// handle none of these keys themselves.

const ROW = "[data-key-row]";

export function paneEl(root: HTMLElement, pane: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[data-pane="${CSS.escape(pane)}"]`);
}

/**
 * The rows J/K walk: the outermost marked rows on screen, in page order (a card drawn inside a row is part of that
 * row). A row under an inert cover (an open item drawn over its list), under a cover that leaves the list scrollable
 * (data-keys-off: Projects' docked sheet) or not drawn at all is not one.
 */
export function rowsOf(el: HTMLElement): HTMLElement[] {
  return Array.from(el.querySelectorAll<HTMLElement>(ROW)).filter((r) => !r.parentElement?.closest(ROW) && !r.closest("[inert], [data-keys-off], [hidden], [aria-hidden=true]") && r.getClientRects().length > 0);
}

function optionsOf(row: HTMLElement): KeyOpt[] {
  return Array.from(row.querySelectorAll<HTMLButtonElement>("[data-option]")).map((b) => {
    const card = b.closest<HTMLElement>("[data-card]");
    return {
      card: card?.dataset.card ?? "",
      rev: card?.dataset.rev ?? "",
      option: b.dataset.option ?? "",
      number: Number(b.dataset.optionNumber),
      enabled: !b.disabled,
      armed: b.dataset.armed === "true",
    };
  });
}

export function rowModel(row: HTMLElement): KeyRow {
  return { id: row.dataset.keyRow ?? "", card: row.dataset.keyCard ?? null, options: optionsOf(row), expand: !!row.querySelector("[data-key-expand]") };
}

function selection(el: HTMLElement, pane: string): { rows: HTMLElement[]; row: HTMLElement | null } {
  const rows = rowsOf(el);
  const address = selectionFor(pane);
  if (address) {
    const id = address.selected();
    return { rows, row: rows.find((x) => x.dataset.keyRow === id) ?? null };
  }
  const s = selOf(pane, el.dataset.paneView ?? "");
  const r = resolveSelection(rows.map((x) => x.dataset.keyRow ?? ""), s.id, s.index);
  return { rows, row: rows.find((x) => x.dataset.keyRow === r.id) ?? null };
}

export function selectedRow(el: HTMLElement, pane: string): HTMLElement | null {
  return selection(el, pane).row;
}

function buttonFor(row: HTMLElement, o: KeyOpt): HTMLButtonElement | undefined {
  return Array.from(row.querySelectorAll<HTMLButtonElement>(`[data-card="${CSS.escape(o.card)}"][data-rev="${CSS.escape(o.rev)}"] [data-option="${CSS.escape(o.option)}"]`)).find((b) => !b.disabled);
}

/** J/K, a number key or Enter in the focused pane. A number key gates Enter whatever it picks (keys.ts pressNumber). */
export function paneKey(el: HTMLElement | null, pane: string, a: Action): boolean {
  if (a.t === "pick") {
    const first = el ? pressNumber(pane, rowOrNull(el, pane), a.n) : pressNumber(pane, null, a.n);
    keyState.gate = first.gate;
    if (first.say) say(first.say);
    if (first.expand && el) {
      const row = selectedRow(el, pane)!;
      row.querySelector<HTMLElement>("[data-key-expand]")!.click();
      const gate = keyState.gate;
      requestAnimationFrame(() => {
        if (keyState.gate !== gate || !row.isConnected) return;
        const again = pressNumber(pane, { ...rowModel(row), expand: false }, a.n);
        keyState.gate = again.gate;
        if (again.say) say(again.say);
        else pickedSay(row);
      });
    } else if (!first.say && el) pickedSay(selectedRow(el, pane));
    emitKeys();
    return true;
  }
  if (!el) return a.t !== "send" ? false : keyState.gate !== null;
  if (a.t === "send") {
    if (!keyState.gate) return false;
    const row = selectedRow(el, pane);
    const r = pressEnter(keyState.gate, pane, row ? rowModel(row) : null);
    if (r.say) say(r.say);
    if (r.press && row) {
      const button = buttonFor(row, r.press);
      keyState.gate = { pane, pick: null };
      emitKeys();
      button?.click();
    }
    return true;
  }
  if (a.t === "move") {
    const { rows, row } = selection(el, pane);
    const ids = rows.map((x) => x.dataset.keyRow ?? "");
    const id = step(ids, row?.dataset.keyRow ?? null, a.dir);
    if (id === null) return false;
    const index = ids.indexOf(id);
    const next = rows[index]!;
    const address = selectionFor(pane);
    if (address) address.select(id);
    else keyState.sel[selKey(pane, el.dataset.paneView ?? "")] = { id, index };
    keyState.arm = null;
    keyState.note = null;
    keyState.gate = null;
    markPane(el, pane);
    emitKeys();
    next.tabIndex = -1;
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return true;
  }
  return false;
}

function rowOrNull(el: HTMLElement, pane: string): KeyRow | null {
  const row = selectedRow(el, pane);
  return row ? rowModel(row) : null;
}

function pickedSay(row: HTMLElement | null) {
  const p = keyState.gate?.pick;
  if (!p || !row) return;
  const label = row.querySelector<HTMLElement>(`[data-card="${CSS.escape(p.card)}"][data-rev="${CSS.escape(p.rev)}"] [data-option="${CSS.escape(p.option)}"]`)?.dataset.optionLabel;
  say(`Picked ${label ?? "it"}. Enter sends it.`);
}

/** Draws the selection: the selected row, and the 1–4 badges on the answers of the card it names. */
export function markPane(el: HTMLElement, pane: string) {
  const { rows, row } = selection(el, pane);
  const s = selOf(pane, el.dataset.paneView ?? "");
  if (row && !selectionFor(pane)) {
    s.id = row.dataset.keyRow ?? null;
    s.index = rows.indexOf(row);
  }
  for (const r of rows) {
    const on = r === row;
    if (on !== r.hasAttribute("data-selected")) r.toggleAttribute("data-selected", on);
    const card = r.dataset.keyCard;
    r.querySelectorAll<HTMLElement>("[data-option]").forEach((b) => {
      const n = Number(b.dataset.optionNumber);
      const key = on && card && b.closest<HTMLElement>("[data-card]")?.dataset.card === card && n <= 4 ? String(n) : null;
      if (key === b.getAttribute("data-key")) return;
      if (key) b.setAttribute("data-key", key);
      else b.removeAttribute("data-key");
    });
  }
}

export function markAll(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>("[data-pane]").forEach((el) => markPane(el, el.dataset.pane ?? ""));
}
