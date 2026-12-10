import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { capped, contentWidth, contentWidthStyle } from "../core/content-width.ts";

const read = (p: string) => readFileSync(join(import.meta.dirname, "..", p), "utf8");

test("empty or default keeps each column's own cap", () => {
  for (const v of [undefined, "", "  ", "default", " Default "]) assert.equal(contentWidth(v), "", String(v));
});

test("full, none and 100% fill the pane", () => {
  for (const v of ["full", "FULL", "none", "100%", " 100 % "]) assert.equal(contentWidth(v), "100%", v);
});

test("a percentage from 10 to 100 is kept", () => {
  assert.equal(contentWidth("80%"), "80%");
  assert.equal(contentWidth("10%"), "10%");
  assert.equal(contentWidth("62.5%"), "62.5%");
  for (const v of ["5%", "0%", "101%", "150%"]) assert.equal(contentWidth(v), "", v);
});

test("a px width from 320 to 10000 is kept, bare numbers read as px", () => {
  assert.equal(contentWidth("1400"), "1400px");
  assert.equal(contentWidth("1400px"), "1400px");
  assert.equal(contentWidth(" 1400 PX "), "1400px");
  assert.equal(contentWidth("320"), "320px");
  assert.equal(contentWidth("1200.6"), "1201px");
  for (const v of ["100", "319px", "10001", "0", "319.5px", "10000.4"]) assert.equal(contentWidth(v), "", v);
});

test("anything else is ignored", () => {
  for (const v of ["wide", "50vw", "calc(100% - 8px)", "var(--x)", "1400em", "-800", "80%;color:red", "inherit"]) assert.equal(contentWidth(v), "", v);
});

test("capped falls back to the column's own cap", () => {
  assert.equal(capped(1000), "var(--orch-content-max, 1000px)");
  assert.equal(capped("48rem"), "var(--orch-content-max, 48rem)");
  assert.deepEqual(contentWidthStyle("80%"), { "--orch-content-max": "80%" });
  assert.equal(contentWidthStyle(""), undefined);
  assert.equal(contentWidthStyle(undefined), undefined);
});

test("every centred column reads the setting, none keeps a fixed cap", () => {
  assert.match(read("app/projects.tsx"), /maxWidth: capped\(1000\)/);
  assert.match(read("app/scope.tsx"), /maxWidth: capped\(800\)/);
  assert.match(read("app/deliverables.tsx"), /maxWidth: capped\(768\)/);
  assert.match(read("app/alerts.tsx"), /maxWidth: capped\("48rem"\)/);
  const panes = read("app/panes.tsx");
  assert.match(panes, /maxWidth: capped\("48rem"\)/);
  assert.doesNotMatch(panes, /"mx-auto w-full max-w-3xl"/);
  assert.match(panes, /max-width: var\(--orch-content-max, 760px\)/);
});

test("both chat variants widen the transcript with the composer: compact has no 760px class to hook", () => {
  const panes = read("app/panes.tsx");
  assert.match(panes, /\[data-orch\]\[data-content-width\] \[data-pane-view="chat"\] \[data-scroll-attached\] \{ max-width: var\(--orch-content-max\); \}/);
  assert.doesNotMatch(panes, /max-w-\\\\\[760px/);
});

test("a phone keeps each column's own cap: a percentage meant for a wide pane must not narrow a 390 px screen", () => {
  const root = read("app.tsx").split("\n").find((line) => line.includes('<div ref={root} data-orch=""'));
  assert.ok(root);
  assert.match(root, /data-content-width=\{\(!phone && config\.data\?\.contentWidth\) \|\| undefined\}/);
  assert.match(root, /\.\.\.contentWidthStyle\(phone \? undefined : config\.data\?\.contentWidth\)/);
});

test("the server declares the setting, files it under General and serves it parsed", () => {
  const server = read("server.ts");
  assert.match(server, /contentWidth: \{ type: "string", label: "Content width"/);
  assert.match(server, /contentWidth: contentWidth\(cfg\.contentWidth\)/);
  assert.match(read("core/settings-sections.ts"), /"pageBackground", "contentWidth"\]/);
});
