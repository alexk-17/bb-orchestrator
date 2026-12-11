import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MOTION, motionCss } from "../app/motion.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { WORKSTREAM_RAIL, WorkstreamRailRow, railBranchPath, workstreamRailCss } = await importTsx<typeof import("../app/workstream-rail.tsx")>(
  "app/workstream-rail.tsx",
);
const { workstreamCss, workstreamPrMeta } = await importTsx<typeof import("../app/workstream-lines.tsx")>("app/workstream-lines.tsx");
const { projectExpandCss } = await importTsx<typeof import("../app/project-expand.tsx")>("app/project-expand.tsx");

function parseEndpoint(d: string): { startX: number; startY: number; endX: number; endY: number } {
  const start = /^M\s+([-\d.]+)\s+([-\d.]+)/.exec(d);
  const end = /([-\d.]+)\s+([-\d.]+)\s*$/.exec(d);
  assert.ok(start && end, `could not parse path endpoints: ${d}`);
  return {
    startX: Number(start[1]),
    startY: Number(start[2]),
    endX: Number(end[1]),
    endY: Number(end[2]),
  };
}

test("WorkstreamRailRow pins dot centre to rail centre and branch end to row vertical centre", () => {
  const middle = renderToStaticMarkup(
    h(WorkstreamRailRow, { stage: "building", isLast: false }, h("div", { className: "ws-row" }, "Middle row")),
  );
  const last = renderToStaticMarkup(
    h(WorkstreamRailRow, { stage: "in review", isLast: true }, h("div", { className: "ws-row" }, "Last row")),
  );

  for (const [label, html, expectedY2] of [
    ["middle", middle, "100%"],
    ["last", last, "50%"],
  ] as const) {
    const stemMatch = /<line[^>]*x1="([^"]+)"[^>]*y1="([^"]+)"[^>]*x2="([^"]+)"[^>]*y2="([^"]+)"[^>]*data-ws-rail-stem="([^"]+)"/.exec(html);
    assert.ok(stemMatch, `${label}: vertical rail stem renders in single SVG`);
    const [, x1, y1, x2, y2, stemKind] = stemMatch;
    assert.equal(Number(x1), WORKSTREAM_RAIL.railX, `${label}: stem x1 equals rail centre`);
    assert.equal(Number(x2), WORKSTREAM_RAIL.railX, `${label}: stem x2 equals rail centre`);
    assert.equal(y1, "0%", `${label}: stem starts at top of row`);
    assert.equal(y2, expectedY2, `${label}: stem ends at ${expectedY2}`);
    assert.equal(stemKind, expectedY2 === "50%" ? "end" : "through");

    const dotMatch = /<circle[^>]*cx="([^"]+)"[^>]*cy="([^"]+)"[^>]*r="([^"]+)"[^>]*data-ws-rail-dot=""/.exec(html);
    assert.ok(dotMatch, `${label}: stage-coloured dot renders`);
    const [, cx, cy] = dotMatch;
    assert.equal(Number(cx), Number(x1), `${label}: dot centre X equals rail centre X`);
    assert.equal(Number(cy), 0, `${label}: dot centre Y sits at nested y=50% row centre`);

    const branchMatch = /<path[^>]*d="([^"]+)"[^>]*data-ws-rail-branch=""/.exec(html);
    assert.ok(branchMatch, `${label}: curved branch renders`);
    const ep = parseEndpoint(branchMatch[1]!);
    assert.equal(ep.startX, WORKSTREAM_RAIL.railX, `${label}: branch starts on rail centre`);
    assert.equal(ep.endX, WORKSTREAM_RAIL.branchEndX, `${label}: branch reaches row edge`);
    assert.equal(ep.endY, 0, `${label}: branch end Y equals row vertical centre (y=50%)`);

    const midSvgs = html.match(/<svg x="0" y="50%"/g) ?? [];
    assert.equal(midSvgs.length, 2, `${label}: both branch and dot anchor to row vertical centre y=50%`);
  }

  assert.equal(railBranchPath(), "M 12 -8 Q 12 0 20 0 L 23 0");
  assert.doesNotMatch(workstreamRailCss, /:has\(/, "no :has() in workstreamRailCss");
  assert.doesNotMatch(workstreamRailCss, /border-left:\s*[1-9]/, "no coloured left edges on rail items");
  assert.match(workstreamRailCss, /\.ws-graph-strokes\s*\{[^}]*stroke:\s*var\(--muted-foreground\)/, "rail strokes stay grey");
  assert.match(workstreamRailCss, /\.ws-graph-dot\s*\{[^}]*fill:\s*var\(--ws-node\)/, "dot takes stage colour");
});

test("only building animates slowly (2-3s) and prefers-reduced-motion turns it off", () => {
  assert.ok(MOTION.buildShimmerMs >= 2000 && MOTION.buildShimmerMs <= 3000, "Build stage-bar shimmer is 2-3s");
  assert.ok(MOTION.buildDotMs >= 2000 && MOTION.buildDotMs <= 3000, "building chip dot pulse is 2-3s");

  assert.match(
    motionCss,
    /\[data-stage-track\]\s+\.st-col\[data-stage-seg="building"\]\[data-lit="true"\]\s+\.st-seg::after\s*\{[^}]*animation:\s*orch-build-shimmer/,
    "Build stage-bar segment shimmers only when lit",
  );
  assert.match(
    motionCss,
    /\[data-stage-chip="building"\]\s+\.sb-dot\s*\{[^}]*animation:\s*orch-build-dot/,
    "building chip dot pulses softly",
  );
  assert.match(
    motionCss,
    /\[data-workstream\]\[data-stage="building"\]\[data-live\]\s+\.ws-stg::after/,
    "workstream live sheen restricted to building",
  );

  for (const still of ["scoping", "planning", "in review", "shipping"]) {
    assert.doesNotMatch(
      motionCss,
      new RegExp(`data-stage-(?:seg|chip)="${still}"`),
      `${still} does not animate`,
    );
  }

  const reducedBlock = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*)\}\s*$/.exec(motionCss);
  assert.ok(reducedBlock, "prefers-reduced-motion block exists");
  const reduced = reducedBlock[1]!;
  assert.match(reduced, /--motion-build-shimmer:\s*0ms;/, "reduced motion zeroes build shimmer duration");
  assert.match(reduced, /--motion-build-dot:\s*0ms;/, "reduced motion zeroes build dot duration");
  assert.match(
    reduced,
    /\[data-stage-track\]\s+\.st-col\[data-stage-seg="building"\]\[data-lit="true"\]\s+\.st-seg::after[\s\S]*animation:\s*none;/,
    "reduced motion disables Build stage-bar shimmer",
  );
  assert.match(
    reduced,
    /\[data-stage-chip="building"\]\s+\.sb-dot[\s\S]*animation:\s*none;/,
    "reduced motion disables building chip dot pulse",
  );
});

test("workstreamPrMeta avoids duplicating a PR number already in the title", () => {
  const pr = (number: number | null, draft = false) => ({ number, url: "https://github.com/example-org/repo/pull/1", draft });
  assert.equal(workstreamPrMeta("PR #9210", pr(9210, true)), "draft");
  assert.equal(workstreamPrMeta("PR #8540", pr(8540, false)), "");
  assert.equal(workstreamPrMeta("PR #8540: fix race", pr(8540, true)), "draft");
  assert.equal(workstreamPrMeta("DB · erasure interlock", pr(12271, false)), "#12271");
  assert.equal(workstreamPrMeta("DB · erasure interlock", pr(12271, true)), "#12271 draft");
  assert.equal(workstreamPrMeta("Fix #9210", pr(921, false)), "#921");
  assert.equal(workstreamPrMeta("Draft work", pr(null, true)), "draft");
  assert.equal(workstreamPrMeta("Open work", pr(null, false)), "PR");
  assert.equal(workstreamPrMeta("Plain task", null), "");
});

test("expanded card right columns give title flex 1, size meta to content with max, fix badge width, and use zero :has()", () => {
  assert.match(workstreamCss, /\.ws-row\s*>\s*\.ws-title\s*\{[^}]*flex:\s*1 1 0;/);
  assert.match(workstreamCss, /\.ws-meta\s*\{[^}]*flex:\s*0 1 auto;[^}]*max-width:\s*\d+px;/);
  assert.match(workstreamCss, /--ws-badge-col:\s*\d+px;/);
  assert.match(projectExpandCss, /--pe-badge-col:\s*\d+px;/);
  assert.match(projectExpandCss, /--pe-pr-badge-col:\s*\d+px;/);
  assert.doesNotMatch(workstreamCss, /:has\(/);
  assert.doesNotMatch(projectExpandCss, /:has\(/);
});
