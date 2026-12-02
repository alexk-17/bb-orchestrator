import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { pageBackground, pageBackgroundStyle } from "../core/page-background.ts";

test("empty keeps the see-through page", () => {
  assert.equal(pageBackground(""), "");
  assert.equal(pageBackground("   "), "");
  assert.equal(pageBackground(undefined), "");
});

test("theme is bb's own background colour", () => {
  assert.equal(pageBackground("theme"), "var(--background)");
  assert.equal(pageBackground(" Theme "), "var(--background)");
});

test("a plain CSS colour passes through, trimmed, long color-mix() values included", () => {
  const long = "color-mix(in oklch, oklch(0.32 0.045 252.5) 82.5%, rgb(10 20 30 / 0.5)) ";
  assert.ok(long.length > 64);
  for (const c of ["#1f2937", "slategray", "transparent", "rgb(30, 41, 59)", "oklch(0.95 0.02 250)", "hsl(220 20% 15% / 0.9)", "light-dark(white, black)", long.trim()]) {
    assert.equal(pageBackground(` ${c} `), c);
  }
});

test("anything that is not one plain colour is dropped, the browser-valid ones that would paint something else included", () => {
  // CSS.supports('color', v) is true for each of these in Chromium, so the server refuses them itself
  const inherited = ["inherit", "INHERIT", "initial", "unset", "revert", "revert-layer", "var(--card)", "env(safe-area-inset-top)", "attr(data-x)", "color-mix(in oklch, var(--card) 80%, black)"];
  for (const bad of [...inherited, "url(https://example.com/x.png)", "linear-gradient(red, blue)", "image-set(x.png 1x)", "red; color: blue", "red}", "\"red\"", "red !important", "#".padEnd(220, "f")]) {
    assert.equal(pageBackground(bad), "", bad);
  }
});

test("the page sets only background-color, and only to what the browser reads as a colour", () => {
  const asked: [string, string][] = [];
  const supports = (property: string, value: string) => (asked.push([property, value]), value !== "bogus");
  assert.deepEqual(pageBackgroundStyle("slategray", supports), { backgroundColor: "slategray" });
  assert.deepEqual(asked, [["color", "slategray"]]);
  assert.deepEqual(pageBackgroundStyle("var(--background)", () => false), { backgroundColor: "var(--background)" }, "theme needs no browser check");
  assert.equal(pageBackgroundStyle("bogus", supports), undefined);
  assert.equal(pageBackgroundStyle("", supports), undefined);
  assert.equal(pageBackgroundStyle(undefined, supports), undefined);
  // the background shorthand would paint a gradient or image; background-color drops anything that isn't a colour
  const markup = renderToStaticMarkup(h("div", { style: pageBackgroundStyle("linear-gradient(red, blue)", () => true) }));
  assert.match(markup, /style="background-color:linear-gradient\(red, blue\)"/);
  assert.doesNotMatch(markup, /background:/);
});

test("the page's root takes its style from pageBackgroundStyle, never a background of its own", () => {
  const app = readFileSync(join(import.meta.dirname, "..", "app.tsx"), "utf8");
  const root = app.split("\n").find((line) => line.includes('<div ref={root} data-orch=""'));
  assert.ok(root);
  assert.match(root, /style=\{\{ \.\.\.pageBackgroundStyle\(config\.data\?\.pageBackground, cssSupports\), \.\.\.contentWidthStyle\(phone \? undefined : config\.data\?\.contentWidth\) \}\}/);
  assert.doesNotMatch(app, /\bbackground:\s*config\.data|\{\s*background:\s*config/);
});
