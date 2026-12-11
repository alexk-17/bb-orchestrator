// A foldable phone: the outer screen is about 466 x 678 CSS px, the inner one about 626 x 890, and both turn sideways,
// where the camera and the rounded corners take about 59 px on each side. Measured on every screen in all four states:
// shadcn's controls are 24 to 36 px tall (Apple's floor is 44), portaled menus reached into the corners, a dialog had no
// height cap, and inputs at 14 px make iOS zoom the page. A desktop pointer must see none of these changes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const ui = read("../app/ui.tsx");
const look = ui.slice(ui.indexOf("const LOOK = `"), ui.indexOf("`;", ui.indexOf("const LOOK = `")));
const coarse = look.slice(look.indexOf("@media (pointer: coarse) {"));

test("touch gets 44 px hit areas, and only touch: a mouse keeps today's layout", () => {
  assert.ok(coarse.length > 0, "the touch rules live in one @media (pointer: coarse) block");
  assert.match(coarse, /::after \{ content: ""; position: absolute; top: 0; left: 50%; width: max\(100%, 44px\); height: max\(100%, 44px\); transform: translateX\(-50%\); \}/, "an invisible box at least 44 px each way, growing down and sideways but never up: a box that grew up covered the face of the control above it");
  assert.match(coarse, /:is\(button, a\[href\], label, input, textarea, select, \[role="button"\], \[role="link"\]/, "every control is positioned, so a later one's face paints over an earlier one's box (a card title's box took taps meant for the link under it)");
  assert.ok(!look.slice(0, look.indexOf("@media (pointer: coarse) {")).includes("44px"), "nothing outside the touch block grows a control");
  assert.match(coarse, /\{ position: relative; \}/);
  assert.match(coarse, /:not\(\[class~="absolute"\], \[class~="fixed"\], \[class~="sticky"\]\) \{ position: relative; \}/, "unlayered CSS beats Tailwind's .absolute: the dialog's close button fell into the flow");
  assert.doesNotMatch(look, /@layer [a-z-]+ *\{/, "a named layer declared from an early style element reorders bb's layers: preflight then beat every utility and the shell lost its padding");
  assert.match(coarse, /\[class\*="after:"\], label \*, /, "a checkbox in a label: the label is the target, and its 44 px box reached into the next row's");
  assert.match(coarse, /\[data-key\]/, "a keyboard hint draws its badge with ::after; the hit area must not replace it");
  assert.match(coarse, /\[class\*="after:"\]/, "a control that already draws its own ::after keeps it");
});

test("a reversed layout gets no invisible boxes: Post sat above Cancel in a stacked footer, and its box took Cancel's top edge", () => {
  assert.match(coarse, /\[class\*="-reverse"\] \*/, "DOM order no longer runs down the screen there, so a later control's box can cover an earlier one's face");
  assert.match(coarse, /:is\(\[data-slot="dialog-footer"\], \[data-slot="alert-dialog-footer"\]\) > :is\(button, a\[href\], \[role="button"\]\)\) \{ min-height: 44px; \}/, "the footer's buttons are 44 px for real instead");
  for (const f of ["dialog", "alert-dialog"]) assert.match(read(`../app/ui/${f}.tsx`), /data-slot="(alert-)?dialog-footer"[\s\S]{0,80}flex-col-reverse/, `${f}: the footer this rule is for`);
});

test("a row that scrolls sideways gets no boxes, or it starts scrolling up and down by the boxes' height", () => {
  assert.match(coarse, /\[class\*="overflow-x-auto"\]:not\(\[data-scroll-row\]\) \*/);
  assert.match(read("../app/scroll-row.tsx"), /data-scroll-row=""/, "ScrollRow keeps its boxes: it pads below for them");
});

test("stacked menu rows grow for real; overlapping invisible boxes would send a tap to the wrong row", () => {
  assert.match(coarse, /:is\(\[role\^="menuitem"\], \[role="option"\]\)\) \{ min-height: 44px; \}/);
  assert.match(coarse, /:not\(\[role\^="menuitem"\], \[role="option"\]/, "menu rows are left out of the invisible hit area");
});

test("text fields are 16 px on touch, or iOS zooms the whole page when one takes focus", () => {
  assert.match(coarse, /input:not\([^)]*\[readonly\]\), textarea:not\(\[readonly\]\)[^{]*\{ font-size: 16px !important; \}/);
});

test("menus, selects and popovers stay inside the panel on a touch screen, clear of the corners and camera", () => {
  const utils = read("../app/ui/utils.ts");
  assert.match(utils, /export const OverlayBoundary = createContext<Element \| null>\(null\)/);
  for (const f of ["dropdown-menu", "popover", "select"]) {
    if (f === "dropdown-menu") assert.equal(read(`../app/ui/${f}.tsx`).match(/collisionBoundary=\{boundary\}/g)?.length, 2, "a submenu (Priority) is bounded too");
    const src = read(`../app/ui/${f}.tsx`);
    assert.match(src, /const boundary = React\.useContext\(OverlayBoundary\) \?\? undefined/, `${f}: reads the boundary`);
    assert.match(src, /collisionBoundary=\{boundary\}/, `${f}: a portal renders into body, outside bb's safe-area padding`);
  }
  const app = read("../app.tsx");
  assert.match(app, /<OverlayBoundary\.Provider value=\{touch \? panel : null\}>/, "by pointer, not width: an unfolded phone sideways is 890 px wide, and a narrow desktop pane keeps Radix's default");
  assert.match(app, /const touch = useCoarsePointer\(\);/);
  assert.match(app, /useEffect\(\(\) => setPanel\(root\.current\), \[\]\);/, "the boundary is the mounted panel, not a null ref");
  assert.match(read("../app/phone.ts"), /matchMedia\("\(pointer: coarse\)"\)/);
});

test("a select drops below its trigger inside a boundary: the item-aligned list ignores it and covered the bottom bar", () => {
  const select = read("../app/ui/select.tsx");
  assert.match(select, /const position = asked \?\? \(boundary \? "popper" : "item-aligned"\)/);
  assert.match(select, /position === "popper" &&\n\s*"max-w-\(--radix-select-content-available-width\) \[overflow-wrap:anywhere\]/, "a long option made an 818 px list on a 678 px screen");
});

test("a popover scrolls when it is taller than the room left", () => {
  assert.ok(read("../app/ui/popover.tsx").includes("max-h-(--radix-popover-content-available-height)"), "a long merged list ran past a landscape screen with its button out of reach");
});

test("a dialog is never taller or wider than the safe screen, and scrolls instead", () => {
  const cap = "max-h-[calc(100dvh_-_2rem_-_env(safe-area-inset-top)_-_env(safe-area-inset-bottom))] overflow-y-auto";
  for (const f of ["dialog", "alert-dialog"]) assert.ok(read(`../app/ui/${f}.tsx`).includes(cap), `${f}: no height cap, and a landscape outer screen is only 466 px tall`);
  const wide = "w-[calc(100%_-_2rem_-_env(safe-area-inset-left)_-_env(safe-area-inset-right))]";
  for (const f of ["dialog", "alert-dialog"]) assert.ok(read(`../app/ui/${f}.tsx`).includes(`w-full [@media(pointer:coarse)]:${wide}`), `${f}: a 672 px dialog on a 678 px screen sideways sat under the camera; a mouse keeps w-full`);
  assert.ok(!read("../app/open-prs.tsx").includes("max-h-[calc(100dvh-2rem)]"), "a caller's own cap would replace the inset-aware one");
  const drawer = read("../app/pathways.tsx").match(/className="(fixed inset-y-0 right-0 [^"]*)"/)?.[1] ?? "";
  for (const c of ["h-dvh", "max-h-dvh", "pt-[max(1.25rem,env(safe-area-inset-top))]", "pr-[max(1.25rem,env(safe-area-inset-right))]", "pb-[max(1.25rem,env(safe-area-inset-bottom))]"])
    assert.ok(drawer.split(" ").includes(c), `the Pathways drawer is full height (the dialog cap would leave a strip under it) and pads the insets: ${c}`);
  assert.match(read("../app/shortcut-help.tsx"), /max-h-\[min\(88vh,calc\(100dvh_-_2rem_-_env\(safe-area-inset-top\)_-_env\(safe-area-inset-bottom\)\)\)\]/, "88vh on a desktop, and clear of the camera on a phone");
});

test("an Open PRs checklist row is a 44 px target on touch: its checkbox has no box of its own inside the label", () => {
  const prs = read("../app/open-prs.tsx");
  assert.ok(prs.includes("[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:items-center"));
  assert.ok(prs.includes('<label className="flex min-h-6 cursor-pointer items-center gap-2 text-sm [@media(pointer:coarse)]:min-h-11">'), "the 'put these changes above' row too");
});

test("every other checkbox row is a 44 px target on touch: a 16 px box in a 24 px row is what a thumb missed", () => {
  assert.ok(read("../app/board.tsx").includes('className="min-h-6 cursor-pointer font-normal [@media(pointer:coarse)]:min-h-11"'), "a rule's kind ticks: the label is the target");
  assert.ok(read("../app/direct-line.tsx").includes('"min-h-6 cursor-pointer [@media(pointer:coarse)]:min-h-11'), "the composer's Follow-up tick");
  const queue = read("../app/review-queue.tsx");
  for (const c of ['flex items-center gap-2 [@media(pointer:coarse)]:min-h-11', "[@media(pointer:coarse)]:after:-inset-[15px]", "[@media(pointer:coarse)]:self-stretch"]) assert.ok(queue.includes(c), `the code-review schedule toggles: ${c}`);
  const blocks = read("../app/blocks.tsx");
  assert.ok(blocks.includes("[@media(pointer:coarse)]:min-h-11") && blocks.includes("[@media(pointer:coarse)]:after:-inset-[15px]"), "a selectable list's ticks: a 14 px padding box plus 15 px each way fills a 44 px row and stops at the next");
});

test("a scroll row leaves room below for the 44 px hit areas it would otherwise clip", () => {
  assert.match(read("../app/scroll-row.tsx"), /\[@media\(pointer:coarse\)\]:-mb-3 \[@media\(pointer:coarse\)\]:pb-3/, "overflow-x: auto clips the vertical overflow too, and a 32 px button's box reaches 12 px below it");
});

test("an owner action's title keeps two lines on a wide touch screen, where a mouse truncates it to one", () => {
  const row = read("../app/owner-actions.tsx").match(/<span className=\{`(block whitespace-normal [^`$]*)\$\{done/)?.[1] ?? "";
  assert.ok(row.includes("whitespace-normal wrap-anywhere @xs:truncate"), "a narrow list wraps the whole title");
  for (const c of ["@xs:[@media(pointer:coarse)]:line-clamp-2", "@xs:[@media(pointer:coarse)]:whitespace-normal"]) assert.ok(row.includes(c), `an unfolded phone's list is wide enough to truncate, and truncate cut its titles after about 20 characters: ${c}`);
  assert.match(read("../app/owner-actions.tsx"), /hidden w-24 shrink-0 truncate text-xs text-muted-foreground @md:block/, "the project column only beside room for the title: in a 337 px open project it left the title 50 px");
  assert.match(read("../app/owner-actions.tsx"), /<li data-card=\{row\.id\} data-rev=\{row\.rev\} className="@container /, "by the list's own width, not the viewport's: Projects beside the nav is 450-520 px on a 890 px screen");
});

test("PR chips keep their density while their touch hit boxes reach 44 px", () => {
  assert.match(coarse, /a:has\(> \[data-pr\]\)/, "a 21 px PR chip needs the invisible hit area, not a taller row");
  assert.doesNotMatch(coarse, /a:has\(> \[data-pr\]\)[^{]*\{[^}]*min-height/, "the chip itself keeps its compact height");
});

test("project titles keep their minimum reading width for either pointer and the 440 px rule agrees", () => {
  const source = read("../app/desktop-projects.tsx");
  assert.match(source, /:where\(\[data-desktop-projects\] \.p-title-wrap\) \{ min-width: min\(100%, 160px\); \}/);
  assert.ok(source.indexOf(":where([data-desktop-projects] .p-title-wrap)") < source.indexOf("@media (pointer: coarse)"), "a narrow desktop pane also needs readable titles");
  assert.match(source, /@container \(max-width: 440px\) \{[\s\S]*?\[data-desktop-projects\] \.p-title-wrap \{ flex: 1 1 160px;/);
});

test("Delivered wraps lead addresses on touch in every card state", () => {
  const source = read("../app/deliverables.tsx");
  assert.match(source, /function DeliverableLead[\s\S]*?useCoarsePointer\(\)[\s\S]*?nowrap=\{!touch\}/);
  assert.equal(source.match(/<DeliverableLead address=\{d\.lead\} \/>/g)?.length, 3, "whole, past and short cards use the same rule");
});

test("sideways phones reclaim dock padding without shrinking 44 px controls", () => {
  const source = read("../app/composer-dock.tsx");
  assert.ok(source.includes("[@media(pointer:coarse)_and_(max-height:500px)]:py-1"));
  assert.ok(source.includes("[&_textarea]:min-h-11") && source.includes("[&_[data-bar-actions]_button]:min-h-11"));
});

test("layout-check skips unrendered text boxes and scopes touch viewports and 44 px audits to phone surfaces", () => {
  const source = read("../layout-check.ts");
  assert.match(source, /if \(!t\.getClientRects\(\)\.length\) continue;/);
  assert.match(source, /if \(tw < min\)/);
  assert.match(source, /s\.phone \? \[undefined, \.\.\.TOUCH_VIEWPORTS\] : \[undefined\]/);
  assert.doesNotMatch(source, /globalThis,\s*\{\s*document:/);
});
