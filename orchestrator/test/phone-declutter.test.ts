// Why: the owner, 2026-11-21, on the phone: "mobile view definitely needs a new pass. there's too much wasted space and
// it's very cluttered", and "the feed is really just if you need just a quick scroll to see status updates but mostly
// you're still living in 'needs you' and 'delivered'". The pass about doubled the cards per phone screen (measured at
// 390x844 and 360x800 with the iPhone safe areas). What must not regress:
// - every control a finger uses stays 44 px or more on a phone;
// - nothing floats over a card (the "N new" pill);
// - nothing is dropped: what a closed card hides is one tap away;
// - the web keeps its look: every change is behind bb's touch phone (useTouchPhone / [data-phone]), never a pane's width.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { projectDisplayName } from "../app/identity.ts";
import { plainSummary, sameText } from "../app/less-text.ts";

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const fn = (s: string, name: string) => s.slice(s.indexOf(`function ${name}(`), s.indexOf("\n}\n", s.indexOf(`function ${name}(`)));

test("the 'N new' notice never covers an alert on a phone: it is a bar in the flow under the header row", () => {
  const alerts = src("app/alerts.tsx");
  assert.match(alerts, /\{waiting > 0 && !touch \? \(\s*<div className="k-pill">/);
  assert.match(alerts, /\{header\}\s*\{touch && waiting > 0 && view \? \(\s*<Button[\s\S]*?className="k-newbar h-11/);
  assert.match(alerts, /\.k-newbar \{ display: flex; width: 100%; min-height: 44px;/);
  assert.doesNotMatch(alerts.match(/\.k-newbar \{[^}]*\}/)![0], /position: (sticky|absolute|fixed)/);
});

test("a Needs you card says its question once on a phone", () => {
  assert.equal(sameText("Ship the example fix today?", "ship the example fix today"), true);
  assert.equal(sameText("  Merge   it now? ", "Merge it now"), true);
  assert.equal(sameText("Merge it now?", "Merge it tomorrow?"), false, "a question that adds something stays");
  assert.match(src("app/needs-you.tsx"), /\{phone && sameText\(card\.question, card\.title\) \? null : \(\s*<p data-question-text=""/);
});

test("a Needs you card on a phone: 44 px answers, More on the title, Defer in the corner, Other a tap away", () => {
  const card = fn(src("app/needs-you.tsx"), "CardView");
  assert.match(card, /size=\{phone \? 20 : 28\}/, "a smaller face");
  assert.match(card, /tall=\{phone\}/, "the answers are 44 px");
  assert.match(src("app/answer-ui.tsx"), /tall && "min-h-11 px-3"/, "44 px at least; a long answer still wraps");
  assert.match(card, /className="relative z-10 -my-2\.5 -mr-2 size-11 shrink-0 text-muted-foreground" data-defer="" aria-label="Defer"/, "Defer: a 44 px clock in the header's corner, not a row of its own");
  assert.match(card, /className="relative z-10 -my-3 -mr-2 size-11 shrink-0 text-muted-foreground" data-more=""/, "More: a 44 px chevron on the meta line, above the question under it so all of it takes the tap; the title opens it too");
  // the lead's condition when it made the call: only whether the box shows changes, never its look
  assert.match(card, /const showOther = card\.allowText && \(!phone \|\| otherOpen \|\| note !== ""\);/, "a typed note keeps the box open");
  assert.match(card, /data-other-open="" onClick=\{\(\) => setOtherOpen\(true\)\}/);
  assert.match(card, /<OtherBox value=\{note\} onChange=\{setNote\} disabled=\{busy\} onSend=\{[^}]*\} placeholder="Other: your own answer, or a note to go with an option\. ⌘↵ sends" \/>/, "the usual box, unchanged");
  assert.match(card, /\{phone \? null : \(\s*<footer className="mt-2 flex items-center gap-2">/, "the web keeps its footer row");
  // More opens where the web's does, above the blocks and answers: under them, a long card put it a screen from the tap
  assert.ok(card.indexOf('<div className="mt-2" data-context="" data-open="">') < card.indexOf("<Options"), "More's context above the answers");
});

test("on a phone the Needs you list doesn't repeat the header row's 'Needs you N', but keeps its count and Stale notice", () => {
  const view = fn(src("app/needs-you.tsx"), "NeedsYouView");
  assert.match(view, /<h3 className=\{phone && !q\.error \? "sr-only" : "m-0 flex items-center gap-2 text-sm font-semibold"\}>/);
});

test("a deliverable on a phone opens closed: title, project, state, a small shot and the two answers; a tap opens all of it", () => {
  const d = src("app/deliverables.tsx");
  // WholeCard: DeliverableCard once its deliverable is whole (a row in review always is)
  assert.match(fn(d, "WholeCard"), /if \(closed && phone && !opened\) return <CompactCard/, "one card used to fill the whole screen (2,692 px)");
  // only Delivered's own list starts closed: where a deliverable is already the opened item it must be whole, or a tap
  // in the feed would open the closed card again
  assert.equal(d.match(/<DeliverableCard [^>]*\bclosed\b/g)?.length, 1, "Delivered's narrow list only");
  assert.doesNotMatch(src("app/scope.tsx"), /<DeliverableCard [^>]*\bclosed\b/);
  const c = fn(d, "CompactCard");
  assert.match(c, /line-clamp-2 text-sm leading-5 font-semibold/, "the title, two lines at most");
  assert.match(c, /const projectName = useProjectName\(\);[\s\S]*\{projectName\(d\.project\)\} · <span data-compact-state=\{d\.state\}>/, "the project and its state stay visible (the lead's condition)");
  assert.equal(projectDisplayName("alpha", { alpha: "Alpha" }), "Alpha");
  assert.equal(projectDisplayName(null), "No project");
  assert.match(c, /className="size-14 shrink-0 overflow-hidden rounded-md border p-0"/, "the screenshot as a 56 px square beside the title");
  assert.match(c, /line-clamp-2 cursor-pointer text-sm text-muted-foreground/, "the summary in two lines");
  assert.match(c, /<Review d=\{d\} refetchAll=\{refetchAll\} compact \/>/);
  const r = fn(d, "Review");
  assert.match(r, /<Btn className="h-11 w-full px-2 text-\[14px\]" data-changes=\{d\.id\}/, "44 px");
  assert.match(r, /<Btn tone="primary" className="h-11 w-full px-2 text-\[14px\]" data-approve=\{d\.id\}/, "44 px, and still the button A presses");
  assert.equal(plainSummary("**Your ask:** see [the shot](https://example.com/x.png) and `code`"), "Your ask: see the shot and code");
});

test("a PR card on a phone is two lines: the title, then the facts on one line with CI as its colour", () => {
  const prs = src("app/open-prs.tsx");
  assert.match(prs, /phone \? "line-clamp-1 \[overflow-wrap:anywhere\]" : "line-clamp-2 \[overflow-wrap:anywhere\]"/);
  assert.match(prs, /phone \? "flex min-w-0 flex-nowrap items-center gap-x-1\.5 overflow-hidden pl-5\.5 text-xs"/);
  assert.match(fn(prs, "CiDot"), /role="img" aria-label=\{c\.text\} title=\{c\.text\}/, "the dot keeps CI's words for a screen reader and a long press");
});

test("Projects on a phone: the list comes first; the standing agents follow it, and search is one tap on an icon", () => {
  const p = src("app/projects.tsx");
  assert.match(p, /\{phone \? null : <StandingAgents/, "not above the list on a phone");
  assert.match(p, /\{phone \? <StandingAgents agents=\{agents\} moves=\{moves\} full=\{lanesFrom\} busy=\{busy\} refetchAll=\{refetchAll\} \/> : null\}/);
  assert.match(p, /className="size-11 shrink-0" icon=\{<Search aria-hidden \/>\} aria-label="Search the projects"[^>]*onClick=\{\(\) => setSearching\(true\)\}/, "a 44 px icon");
  assert.match(p, /<SearchBox value=\{query\} onChange=\{setQuery\} autoFocus=\{searching\} \/>/, "the same search, focused (the lead's condition)");
  assert.match(src("app/search.tsx"), /autoFocus=\{autoFocus\}/);
});

test("every new phone rule is scoped to bb's phone layout, so the web is unchanged", () => {
  for (const f of ["app/alerts.tsx", "app/projects.tsx"]) {
    const s = src(f);
    for (const sel of [".k-newbar", "[data-earlier]", '[data-group="scoping"]', "[data-scope-row]", ".k-chip"]) {
      for (const m of s.matchAll(new RegExp(`^\\[data-orch\\][^{\\n]*${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^{\\n]*\\{`, "gm"))) assert.match(m[0], /\[data-phone\]/, `${f}: ${m[0]}`);
    }
  }
  assert.match(src("app/alerts.tsx"), /const touch = useTouchPhone\(\);/);
});
