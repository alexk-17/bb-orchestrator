import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fromPath } from "../app/route.ts";
import { TAB_KEYS } from "../app/keys.ts";

test("the same proof review tab opens from Shift+D, old Home links and Outputs", () => {
  for (const address of ["home/delivered", "deliverables", "outputs"]) assert.equal(fromPath(address, []).view, TAB_KEYS.KeyD);
  assert.equal(fromPath("outputs", []).params.files, "1");
  const view = readFileSync(new URL("../app/deliverables.tsx", import.meta.url), "utf8");
  assert.match(view, /useViewKeys\(\(a, row\) =>/);
  assert.match(view, /keyRowData\(d\.id, null\)/, "Delivered's rows are the key layer's rows, so J/K walk them");
});
