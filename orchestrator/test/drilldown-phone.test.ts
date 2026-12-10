// Why: on a phone an ask, a proof and an action each open on their own screen as plain rows. The owner rejected
// cards inside cards there, wants Back to return where the tap came from, and a tap carried over from the list must
// never answer the screen it opened.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import { action, card, presets, project, proof } from "./fixtures/drilldown.ts";
import { backOf, fresh, push } from "../app/journal.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { PhoneStep } = await importTsx<typeof import("../app/phone-steps.tsx")>("app/phone-steps.tsx");

const VOID = new Set(["img", "input", "br", "hr", "meta", "source", "link", "col", "area", "wbr", "track", "embed"]);
const CONTROL = new Set(["button", "input", "textarea", "select"]);

/** A box is a framed, rounded surface (or a card slot); controls and badges don't count. Returns the deepest nesting. */
function boxDepth(html: string): number {
  const stack: boolean[] = [];
  let depth = 0;
  let max = 0;
  for (const m of html.matchAll(/<(\/?)([a-zA-Z0-9-]+)([^>]*?)(\/?)>/g)) {
    const [, close, tag, attrs, self] = m;
    if (close) {
      if (stack.pop()) depth--;
      continue;
    }
    const cls = (/class="([^"]*)"/.exec(attrs)?.[1] ?? "").split(/\s+/);
    const slot = /data-slot="([^"]*)"/.exec(attrs)?.[1];
    const framed = cls.includes("border") && cls.some((c) => c.startsWith("rounded") && c !== "rounded-none");
    const box = !CONTROL.has(tag) && slot !== "badge" && (slot === "card" || framed);
    if (self || VOID.has(tag)) {
      if (box) max = Math.max(max, depth + 1);
      continue;
    }
    stack.push(box);
    if (box) max = Math.max(max, ++depth);
  }
  return max;
}

const draw = (item: unknown) => renderToStaticMarkup(h(PhoneStep, { item: item as never, presets: [...presets], refetchAll() {}, onBack() {} }));
const ask = () => draw({ kind: "card", card, list: "cards" });
const review = (points: boolean) => draw({ kind: "review", proof: proof(points) });

test("phone ask: the answers are the one frame, nothing framed inside a frame", () => {
  const html = ask();
  assert.ok(html.includes('data-step="card"'), "the ask draws as a step screen");
  assert.ok(boxDepth(html) <= 1, `ask nests boxes ${boxDepth(html)} deep`);
  assert.equal((html.match(/data-option=/g) ?? []).length, card.options.length, "every answer is a row");
  assert.ok(html.indexOf("data-option=") < html.indexOf("If the token leaked"), "answers come before the facts on a phone (the owner, phase 2)");
});
test("phone ask: Defer and More stay, Other is one reply line pinned at the bottom, and nothing answers on the first frame", () => {
  const html = ask();
  assert.ok(html.includes("data-defer="), "Defer stays in the header");
  assert.ok(html.includes("data-more="), "More stays");
  assert.doesNotMatch(html, /data-other-open=/, "no Other button");
  const bar = html.indexOf("data-step-bar");
  assert.ok(bar > html.lastIndexOf("data-option=") && /sticky bottom-0/.test(html.slice(html.lastIndexOf("<div", bar), bar)), "the reply line is pinned under the answers");
  assert.match(html.slice(html.lastIndexOf("<div", bar), bar), /_textarea\]:min-h-11/, "the reply line is a 44 px target, like the answers");
  assert.match(html.slice(bar), /<textarea[^>]*data-note=""/);
  assert.match(/<button[^>]*data-note-send=""[^>]*>/.exec(html.slice(bar))?.[0] ?? "", /disabled=""/, "its Send can't fire on the first frame");
  assert.ok(/<button[^>]*data-option="[^"]*"[^>]*>/.exec(html)?.[0].includes('data-armed="false"'), "the first answer is unarmed on the first frame");
  for (const b of html.matchAll(/<button[^>]*data-option="[^"]*"[^>]*>/g)) assert.match(b[0], /disabled=""/, "an unarmed answer is disabled like the reply line, so the carried-over tap isn't silently dead");
});

test("phone proof: no frames at all, and its buttons sit in the bar pinned at the bottom", () => {
  for (const points of [true, false]) {
    const html = review(points);
    assert.ok(html.includes('data-step="review"'));
    assert.equal(boxDepth(html), 0, `proof (points ${points}) nests boxes`);
    const bar = html.indexOf("data-step-bar");
    assert.ok(bar > 0 && /sticky bottom-0/.test(html.slice(html.lastIndexOf("<div", bar), bar)), "the bar is pinned");
    assert.ok(html.indexOf("data-approve=") > bar, "Done sits in the bar");
  }
});

test("phone action: one screen of rows, no frames", () => {
  const html = draw({ kind: "action", action });
  assert.ok(html.includes('data-step="action"'));
  assert.equal(boxDepth(html), 0);
  assert.ok(html.includes("sample sign-in before the slot opens"), "the action shows whole");
});

test("a tap carried over from the list can't answer: the screen opens unarmed, measured as one card", () => {
  const html = ask();
  assert.match(html, new RegExp(`data-card="${card.id}" data-rev="${card.rev}"`), "arming measures the step as the ask it shows");
  const flags = [...html.matchAll(/data-option="[^"]*"[^>]*?data-armed="(true|false)"|data-armed="(true|false)"[^>]*?data-option=/g)].map((m) => m[1] ?? m[2]);
  assert.ok(flags.length > 0 && flags.every((f) => f === "false"), "answers stay unarmed on the first frame");
  const done = /<button[^>]*data-approve="[^"]*"[^>]*>/.exec(review(true))?.[0] ?? "";
  assert.match(done, /disabled=""/, "Done can't be pressed on the first frame");
});

test("Back returns to where the tap came from; a deep link with no history goes to the list", () => {
  const list = { view: "projects", path: [], params: {} } as never;
  const step = { view: "projects", path: [], params: { item: card.id } } as never;
  const tapped = push(fresh("/projects"), "/projects?item=x", { pane: "p1", from: list, to: step });
  assert.equal(backOf(tapped, "p1"), "history");
  assert.equal(backOf(fresh("/projects?item=x"), "p1"), "fallback", "a deep link opens with no step behind it");
  assert.equal(backOf(tapped, "p2"), "fallback", "a step taken in another pane is not this pane's way back");
  const linked = push(fresh("/feed"), "/projects?item=x", null);
  assert.equal(backOf(linked, "p1"), "fallback", "a link that moved no pane reads as a deep link");
});
