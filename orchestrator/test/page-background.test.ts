// The pageBackground setting reaches the page as one plain CSS colour, bb's theme background, or nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pageBackground } from "../core/page-background.ts";

test("empty keeps the see-through page", () => {
  assert.equal(pageBackground(""), "");
  assert.equal(pageBackground("   "), "");
  assert.equal(pageBackground(undefined), "");
});

test("theme is bb's own background colour", () => {
  assert.equal(pageBackground("theme"), "var(--background)");
  assert.equal(pageBackground(" Theme "), "var(--background)");
});

test("a plain CSS colour passes through, trimmed", () => {
  for (const c of ["#1f2937", "slategray", "rgb(30, 41, 59)", "oklch(0.95 0.02 250)", "hsl(220 20% 15% / 0.9)", "var(--card)"]) {
    assert.equal(pageBackground(` ${c} `), c);
  }
});

test("anything that is not a plain colour is dropped", () => {
  for (const bad of ["url(https://example.com/x.png)", "red; color: blue", "red}", "\"red\"", "red !important", "#".padEnd(80, "f")]) {
    assert.equal(pageBackground(bad), "", bad);
  }
});
