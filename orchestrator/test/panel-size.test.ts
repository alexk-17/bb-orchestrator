import assert from "node:assert/strict";
import { test } from "node:test";
import { constrain, nextSize } from "../app/panel-size.ts";
test("pane widths cannot consume the chat and recover from invalid or stale preferences", () => {
  assert.equal(constrain(390, 220, 310), 310);
  assert.equal(constrain(12, 220, 100), 220);
  assert.equal(constrain(Number.NaN, 220, 500), 220);
  assert.equal(constrain(300.7, 220, 400), 301);
});
test("arrow keys follow divider movement, including a right or bottom anchor", () => {
  const step = (key: string, x = true, reverse = false) => nextSize(key, 300, 200, 500, 8, x, reverse);
  assert.equal(step("ArrowRight"), 308);
  assert.equal(step("ArrowRight", true, true), 292);
  assert.equal(step("ArrowUp", false, true), 308);
  assert.equal(step("ArrowDown", false), 308);
  assert.equal(step("ArrowUp"), undefined);
  assert.equal(step("Home"), 200);
  assert.equal(step("End"), 500);
});
