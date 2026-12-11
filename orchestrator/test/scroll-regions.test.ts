import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const rule = (s: string, selector: string) => s.split("\n").find((l) => l.startsWith(`${selector} {`)) ?? "";

test("the pane hands a [data-fits-pane] tab its height and scrolls nothing itself", () => {
  const panes = src("app/panes.tsx");
  const frame = rule(panes, "[data-orch] .orch-pane__scroll[data-fits]");
  assert.match(frame, /display: flex;/);
  assert.match(frame, /overflow: hidden;/, "the pane would scroll the list and the header with the cards");
  assert.match(frame, /scrollbar-gutter: auto;/);
  assert.match(rule(panes, "[data-orch] .orch-pane__scroll[data-fits] > div"), /flex: 1 1 auto;.*min-height: 0;/);
  assert.match(rule(panes, "[data-orch] [data-fits-pane]"), /flex: 1 1 auto;.*min-height: 0;/);
  assert.doesNotMatch(panes, /orch-pane__scroll:has\(/, "a has-selector on the pane's scroller restyles the pane on every keystroke");
});
