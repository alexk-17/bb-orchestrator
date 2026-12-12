import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import * as sdkApp from "./sdk-app-stub.ts";
import { TINT } from "../app/palette.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const {
  STAGE_TRACK_STAGES,
  STATUS_KEYS,
  STATUS_TONES,
  StageCountChips,
  StageTrack,
  StatusBadge,
  statusBadgeCss,
  statusForCondition,
  statusForDeliverableState,
  statusForFlowState,
  statusForHeaderPill,
  statusForPrChip,
} = await importTsx<typeof import("../app/status-badge.tsx")>("app/status-badge.tsx");

type Rgb = [number, number, number];
const hex = (v: string): Rgb => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)) as Rgb;
const lin = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
const enc = (y: number) => 255 * (y <= 0.0031308 ? 12.92 * y : 1.055 * y ** (1 / 2.4) - 0.055);
const luminance = ([r, g, b]: Rgb) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const contrast = (a: Rgb, b: Rgb) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};
const over = (top: Rgb, alpha: number, under: Rgb): Rgb => top.map((c, i) => c * alpha + under[i]! * (1 - alpha)) as Rgb;
const grey = (l: number): Rgb => {
  const c = enc(l ** 3);
  return [c, c, c];
};

test("every status badge colour meets >= 4.5:1 WCAG AA contrast on dark and light surfaces", () => {
  const darkBase = grey(0.195);
  const darkSurface = over(grey(0.81), 0.035, darkBase);
  const lightBase = grey(1);

  for (const key of STATUS_KEYS) {
    const tone = STATUS_TONES[key];
    const darkFg = hex(tone.dark);
    const lightFg = hex(tone.light);
    const darkFill = over(darkFg, TINT, darkSurface);
    const lightFill = over(lightFg, TINT, lightBase);

    const dc = contrast(darkFg, darkFill);
    const lc = contrast(lightFg, lightFill);
    assert.ok(dc >= 4.5, `${key} dark contrast ${dc.toFixed(2)} < 4.5`);
    assert.ok(lc >= 4.5, `${key} light contrast ${lc.toFixed(2)} < 4.5`);
  }
  assert.doesNotMatch(statusBadgeCss, /:has\(/);
});

test("StatusBadge renders compact shadcn badge with stable dots for running, needs you and blocked", () => {
  for (const status of STATUS_KEYS) {
    const html = renderToStaticMarkup(h(StatusBadge, { status }));
    assert.match(html, new RegExp(`data-status-badge="${status}"`));
    assert.match(html, /data-slot="badge"/);
    assert.equal(html.includes('class="sb-dot"'), ["running", "needs you", "blocked"].includes(status), status);
    assert.match(html, /min-h-5/);
    assert.match(html, /text-xs/);
  }
  assert.match(renderToStaticMarkup(h(StatusBadge, { status: "running", "data-pulse": "live" })), /class="sb-dot"/);
});

test("status mappers keep the same hue family across workstreams, headers, PRs, flow, and deliverables", () => {
  assert.equal(statusForHeaderPill("Proof in review", "asked"), "in review");
  assert.equal(statusForDeliverableState("review").status, "in review");
  assert.equal(statusForPrChip("in review", "info"), "in review");

  assert.equal(statusForCondition("ready to merge", "muted"), "shipping");
  assert.equal(statusForPrChip("ready to merge", "good"), "shipping");
  assert.equal(statusForCondition("verifying", "muted"), "shipping");

  assert.equal(statusForCondition("conflicts", "bad"), "blocked");
  assert.equal(statusForCondition("changes asked", "muted"), "blocked");
  assert.equal(statusForCondition("failed", "bad"), "blocked");
  assert.equal(statusForPrChip("conflicts", "blocked"), "blocked");
  assert.equal(statusForPrChip("changes asked", "warn"), "blocked");
  assert.equal(statusForDeliverableState("changes").status, "blocked");

  assert.equal(statusForPrChip("merged", "quiet"), "shipped");
  assert.equal(statusForDeliverableState("approved").status, "shipped");
  assert.equal(statusForFlowState("done"), "shipped");

  assert.equal(statusForCondition("running", "ok"), "running");
  assert.equal(statusForFlowState("running"), "running");

  assert.equal(statusForCondition("checks running", "muted"), "waiting");
  assert.equal(statusForCondition("waiting on review 2h", "muted"), "waiting");
  assert.equal(statusForPrChip("CI running", "warn"), "waiting");

  assert.equal(statusForCondition("needs you · merge", "warn"), "needs you");
  assert.equal(statusForCondition("idle 15m", "muted"), "idle");
  assert.equal(statusForCondition("scope open 2h", "muted"), "scoping");
  assert.equal(statusForCondition("said 3h ago", "muted"), "planning");
});

test("StageCountChips renders only stages with positive counts using matching status badges", () => {
  const empty = renderToStaticMarkup(h(StageCountChips, { counts: [] }));
  assert.equal(empty, "");

  const html = renderToStaticMarkup(
    h(StageCountChips, {
      counts: [
        { stage: "building", count: 2 },
        { stage: "in review", count: 1 },
        { stage: "shipping", count: 1 },
      ],
    }),
  );
  assert.match(html, /data-stage-count="building"[^>]*>.*2 building/);
  assert.match(html, /data-stage-count="in review"[^>]*>.*1 in review/);
  assert.match(html, /data-stage-count="shipping"[^>]*>.*1 shipping/);
  assert.doesNotMatch(html, /scoping|planning/);
});

test("StageTrack renders all 5 segments with counts and lights only stages above zero", () => {
  assert.deepEqual(
    STAGE_TRACK_STAGES.map((s) => s.label),
    ["Scope", "Plan", "Build", "Review", "Ship"],
  );

  const empty = renderToStaticMarkup(h(StageTrack, { counts: [] }));
  assert.equal((empty.match(/data-lit="false"/g) ?? []).length, 5);
  assert.equal((empty.match(/data-lit="true"/g) ?? []).length, 0);
  for (const { stage, label } of STAGE_TRACK_STAGES) {
    assert.match(empty, new RegExp(`data-stage-seg="${stage}" data-lit="false"`));
    assert.match(empty, new RegExp(`<span class="st-lbl">${label}</span><span class="st-cnt" data-stage-count="${stage}">0</span>`));
  }

  const mixed = renderToStaticMarkup(
    h(StageTrack, {
      counts: [
        { stage: "building", count: 4 },
        { stage: "in review", count: 2 },
        { stage: "shipping", count: 1 },
      ],
    }),
  );
  assert.match(mixed, /data-stage-seg="scoping" data-lit="false"/);
  assert.match(mixed, /data-stage-seg="planning" data-lit="false"/);
  assert.match(mixed, /data-stage-seg="building" data-lit="true"/);
  assert.match(mixed, /data-stage-seg="in review" data-lit="true"/);
  assert.match(mixed, /data-stage-seg="shipping" data-lit="true"/);
  assert.match(mixed, /data-stage-count="scoping">0</);
  assert.match(mixed, /data-stage-count="planning">0</);
  assert.match(mixed, /data-stage-count="building">4</);
  assert.match(mixed, /data-stage-count="in review">2</);
  assert.match(mixed, /data-stage-count="shipping">1</);
});
