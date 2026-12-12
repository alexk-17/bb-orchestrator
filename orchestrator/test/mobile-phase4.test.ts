import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubModule, stubSdkApp } from "./tsx-render.ts";
import { HOW_IT_WORKS } from "../app/guide.ts";
import { LINKED_ONLY, shownTabs } from "../app/hidden-tabs.ts";
import { navOf } from "../app/nav.ts";
import { fromPath, rootOf, toPath, type ViewPath } from "../app/route.ts";

stubSdkApp("test/sdk-app-stub.ts");
stubModule("app/phone.ts", "test/phone-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { MorePage } = await importTsx<typeof import("../app/page-nav.tsx")>("app/page-nav.tsx");
const { RulesView } = await importTsx<typeof import("../app/board.tsx")>("app/board.tsx");

const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

function appViews(): (ViewPath & { label: string })[] {
  const src = read("app.tsx");
  const m = src.match(/const VIEWS = \[([\s\S]*?)\] as const;/);
  assert.ok(m, "VIEWS found in app.tsx");
  const out: (ViewPath & { label: string })[] = [];
  for (const line of m[1]!.split("\n")) {
    const lit = line.match(/\{\s*id:\s*"([^"]+)",\s*subPath:\s*"([^"]*)",\s*label:\s*"([^"]+)"\s*\}/);
    if (lit) out.push({ id: lit[1]!, subPath: lit[2]!, label: lit[3]! });
    else if (line.includes("...HOW_IT_WORKS")) out.push({ ...HOW_IT_WORKS, subPath: HOW_IT_WORKS.id });
  }
  assert.ok(out.length >= 10, "parsed all views from app.tsx");
  return out;
}

test("More is wired through app.tsx VIEWS, switch case, LINKED_ONLY, desktop redirect, and 44 px MorePage rows", () => {
  assert.deepEqual(LINKED_ONLY, [HOW_IT_WORKS.id, "more"]);
  const views = appViews();
  assert.equal(toPath(rootOf("more"), views), "more");
  assert.deepEqual(fromPath("more", views), rootOf("more"));
  assert.ok(!shownTabs(views, new Set(), new Set(["projects"])).some((v) => v.id === "more"));
  assert.ok(shownTabs(views, new Set(), new Set(["more"])).some((v) => v.id === "more"));

  const app = read("app.tsx");
  const sw = app.slice(app.indexOf("switch (route.view)"), app.indexOf("default:", app.indexOf("switch (route.view)")));
  assert.match(sw, /case "more":\s*return <MorePage\b/);
  assert.match(app, /if \(width === 0 \|\| compact\) return;[\s\S]{0,160}p\.route\.view === "more"[\s\S]{0,200}rootOf\("projects"\)/);

  const visible = shownTabs(views, new Set(), new Set(["more"]), new Set(["multiplayer"]));
  const nav = navOf(visible, new Set(["multiplayer"]));
  const html = renderToStaticMarkup(h(MorePage, { nav, counts: { alerts: 3 }, onGo() {} }));
  const buttons = [...html.matchAll(/<button\b([^>]*)data-more-item="([^"]+)"([^>]*)>/g)];
  assert.ok(buttons.length >= 6, "MorePage renders all rows");
  const ids = buttons.map((b) => b[2]);
  assert.deepEqual(ids, ["alerts", "open-prs", "multiplayer", "board", "settings", "how-it-works"]);
  assert.ok(html.includes('data-more-group="watch"'));
  assert.ok(html.includes('data-more-group="setup"'));
  assert.ok(!html.includes('data-more-group="addons"'), "Cloud and Game Boy stay hidden until turned on");
  for (const b of buttons) {
    const attrs = `${b[1]} ${b[3]}`;
    assert.match(attrs, /class="[^"]*\bmin-h-11\b/, `More row ${b[2]} is a 44 px target`);
  }
});

test("RulesView renders list first behind Add rule on touch (including loading and error), and keeps desktop form first", () => {
  const boardData = {
    rules: [
      { id: "r-1", text: "Keep touch targets at least 44 px", project: null, kinds: ["practice"], expiresAt: null, source: "handbook", createdAt: 1700000000000, revokedAt: null },
    ],
    rows: [], dead: [], agents: [], decisions: [],
  };
  const g = globalThis as { __renderPhone?: boolean };
  try {
    g.__renderPhone = false;
    const desktop = renderToStaticMarkup(h(RulesView, { q: { data: boardData as never, error: null, refetch: async () => {} }, refetchAll() {} }));
    assert.ok(desktop.includes('data-rule-form=""'), "desktop renders the form immediately");
    assert.ok(desktop.indexOf('data-rule-form=""') < desktop.indexOf('data-rule="r-1"'), "desktop keeps the form above the list");
    assert.ok(!desktop.includes('data-add-rule=""'), "desktop has no collapsed Add rule toggle");
    assert.doesNotMatch(desktop, /\bafter:-inset-1\b/, "desktop checkbox has no unconditional hit ring");

    g.__renderPhone = true;
    const touchLoaded = renderToStaticMarkup(h(RulesView, { q: { data: boardData as never, error: null, refetch: async () => {} }, refetchAll() {} }));
    assert.ok(touchLoaded.includes('data-rules-list=""'), "touch renders the list card first");
    assert.ok(touchLoaded.includes('data-rule="r-1"'), "touch shows rules immediately");
    assert.ok(touchLoaded.includes('data-add-rule=""'), "touch exposes Add rule trigger");
    assert.ok(!touchLoaded.includes('data-rule-form=""'), "touch hides the form until Add rule is tapped");

    const touchLoading = renderToStaticMarkup(h(RulesView, { q: { data: undefined, error: null, refetch: async () => {} }, refetchAll() {} }));
    assert.ok(touchLoading.includes('data-add-rule=""'), "touch keeps Add rule reachable while loading");

    const touchError = renderToStaticMarkup(h(RulesView, { q: { data: undefined, error: { message: "read failed" }, refetch: async () => {} }, refetchAll() {} }));
    assert.ok(touchError.includes('data-add-rule=""'), "touch keeps Add rule reachable when board read fails");
  } finally {
    g.__renderPhone = false;
  }

  const board = read("app/board.tsx");
  assert.match(board, /<Input id=\{id\} className=\{cn\("\[@media\(pointer:coarse\)\]:h-11", className\)\}/);
  assert.match(board, /<Label key=\{k\}[^>]+:min-h-11[^>]+:min-w-11/);
  assert.doesNotMatch(board, /after:-inset/);
});

test("Multiplayer filters wrap on touch with 44 px targets, and search and PR links are 44 px", () => {
  const mp = read("multiplayer/app.tsx");
  assert.match(mp, /spacing=\{coarse \? 1 : 0\}[\s\S]*className=\{coarse \? "max-w-full flex-wrap gap-1\.5"/);
  assert.match(mp, /\[@media\(pointer:coarse\)\]:h-11 \[@media\(pointer:coarse\)\]:min-w-11/);
  assert.match(mp, /placeholder="PR, repo or words" className="h-8 pl-8 \[@media\(pointer:coarse\)\]:h-11"/);
  assert.match(mp, /const PrLink =[\s\S]*\[@media\(pointer:coarse\)\]:min-h-11/);
});

test("deliverable next-move field and proof links are pinned inside @media (pointer: coarse) in ui.tsx", () => {
  const ui = read("app/ui.tsx");
  const look = ui.slice(ui.indexOf("const LOOK = `"), ui.indexOf("`;", ui.indexOf("const LOOK = `")));
  const split = look.indexOf("@media (pointer: coarse) {");
  assert.ok(split > 0, "@media (pointer: coarse) block present");
  const beforeCoarse = look.slice(0, split);
  const coarse = look.slice(split);

  const nextRule = /:is\(\[data-next-text\], \[data-changes-text\]\)\) \{ min-height: 44px;/;
  const proofRule = /\[data-proof\] a\[data-open-in-bb\]\) \{ display: inline-flex; min-height: 44px; min-width: 44px;/;
  assert.match(coarse, nextRule, "next-move and changes fields are 44 px inside @media (pointer: coarse)");
  assert.match(coarse, proofRule, "proof links are 44 px inside @media (pointer: coarse)");
  assert.doesNotMatch(beforeCoarse, nextRule, "next-move rule must not leak outside @media (pointer: coarse)");
  assert.doesNotMatch(beforeCoarse, proofRule, "proof link rule must not leak outside @media (pointer: coarse)");

  const past = read("app/past-view.tsx");
  assert.match(past, /data-past-search=""[\s\S]*\[@media\(pointer:coarse\)\]:h-11/);
});
