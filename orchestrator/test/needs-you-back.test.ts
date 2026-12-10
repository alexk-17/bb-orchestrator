import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildNeedsYou25Fixture } from "./fixtures/needs-you-25.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { DockedSheet, ExtraSheetPanel, railCss } = await importTsx<typeof import("../app/projects-rail.tsx")>("app/projects-rail.tsx");
const { shouldCloseSheetOnEscape } = await import("../app/projects-model.ts");

const fx = buildNeedsYou25Fixture();
const items = [...fx.queue, ...fx.reviews];

test("DockedSheet renders a 28 px Back button with left-arrow in place of X for item, talk, and extra sheets", () => {
  const reviewItem = items.find((i) => i.kind === "review")!;
  const askItem = items.find((i) => i.kind === "card")!;
  const common = {
    projects: fx.projects,
    roster: fx.roster,
    itemsByAge: items,
    needs: fx.needs,
    deliverables: fx.deliverables,
    now: fx.now,
    cos: "CoS",
    busy: false,
    after() {},
    avatar: () => null,
    onOpenProject() {},
    onTalk() {},
    onClose() {},
  };

  for (const sheet of [
    { kind: "item" as const, id: reviewItem.id },
    { kind: "item" as const, id: askItem.id },
    { kind: "talk" as const, slug: fx.projects[0]!.slug },
    { kind: "extra" as const, tab: "deferred" as const },
  ]) {
    const html = renderToStaticMarkup(h(DockedSheet, { ...common, sheet }));
    assert.match(html, /data-sheet-back=""/, `${sheet.kind}: has data-sheet-back`);
    assert.match(html, /aria-label="Back"/, `${sheet.kind}: has aria-label Back`);
    assert.match(html, /data-size="sm"[^>]*aria-label="Back"|aria-label="Back"[^>]*data-size="sm"/, `${sheet.kind}: uses 28 px sm button`);
    assert.match(html, /lucide-arrow-left/, `${sheet.kind}: uses left-arrow icon`);
    assert.match(html, /<span>Back<\/span>/, `${sheet.kind}: includes Back label`);
    assert.doesNotMatch(html, /aria-label="Close"/, `${sheet.kind}: no Close X in sheet head`);
  }

  const inlineExtra = renderToStaticMarkup(
    h(ExtraSheetPanel, {
      tab: "deferred",
      needs: fx.needs,
      now: fx.now,
      cos: "CoS",
      busy: false,
      after() {},
      onClose() {},
      inline: true,
    }),
  );
  assert.match(inlineExtra, /data-sheet-back=""/, "inline extra panel renders Back");
  assert.doesNotMatch(inlineExtra, /aria-label="Close"/, "inline extra panel has no Close X");
});

test("sheet Back button stays 44 px on touch and Escape still closes the sheet", () => {
  const coarse = railCss.slice(railCss.indexOf("@media (pointer: coarse)"));
  assert.match(coarse, /\.p-sheet-head \[data-slot="button"\] \{ min-height: 44px; min-width: 44px; \}/);
  assert.equal(shouldCloseSheetOnEscape({ key: "Escape", defaultPrevented: false }, { inSheet: true, target: null }), true);
});

test("desktop-projects captures and restores Needs a word scroll position with no extra history step", () => {
  const desktop = readFileSync("app/desktop-projects.tsx", "utf8");
  assert.match(desktop, /captureNeedsScroll/);
  assert.match(desktop, /savedScroll\.current/);
  assert.match(desktop, /snap\.el\.scrollTop = snap\.top/);
  assert.match(desktop, /props\.onTarget\?\.\(id, "replace"\)/);
  assert.match(desktop, /props\.onPick\(null, "replace"\)/);

  const projects = readFileSync("app/projects.tsx", "utf8");
  assert.doesNotMatch(projects, /if \(phone \|\| scopeOpen \|\| \(picked && !wide\)\)/, "closing a sheet on phone must not scroll list back to top");
});

test("two-pane shows Back on Talk only when opened from Needs a word, and phone-steps keeps its form Cancel X", () => {
  const twoPane = readFileSync("app/two-pane.tsx", "utf8");
  assert.match(twoPane, /talkFromNeeds \? <SheetBackButton onBack=\{handleCloseTalk\} \/> : null/);
  assert.match(twoPane, /talkFromNeeds \? null : \(\s*<Button[^>]*aria-label="Close"[^>]*onClick=\{handleCloseTalk\}/);

  const phoneSteps = readFileSync("app/phone-steps.tsx", "utf8");
  assert.match(phoneSteps, /aria-label="Cancel"[^\n]*icon=\{<X aria-hidden \/>\}/);
});
