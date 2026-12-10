import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { navOf } from "../app/nav.ts";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const alerts = src("app/alerts.tsx");
const app = src("app.tsx");

test("at 390 px Alerts draws one header row with its count, the mic and a 44 px Mark all read button", () => {
  assert.doesNotMatch(alerts, /<Tabs |\{tabs\}/);
  const header = alerts.slice(alerts.indexOf("const header = ("), alerts.indexOf("const list = ("));
  assert.match(header, /<h1 className=\{cx\("m-0 text-base font-semibold", touch && "sr-only"\)\}>Alerts<\/h1>/);
  assert.match(header, /phone \? \(\s*<Button type="button" variant="ghost" size="icon" className="size-11" aria-label="Mark all read"/);
  assert.doesNotMatch(header, /data-key-hint/);
  const nav = navOf([{ id: "alerts", label: "Alerts" }, { id: "deliverables", label: "Deliverables" }, { id: "needs-you", label: "Needs you" }], new Set());
  assert.deepEqual(nav.watch.find((m) => m.id === "alerts")!.subs, []);
  assert.match(src("app/page-nav.tsx"), /if \(!place \|\| !place\.subs\.length\) return null;/);
  assert.match(app, /\{phoneNav \? <PlaceLinks /);
});
