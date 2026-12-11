import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import { proofFiles } from "../app/less-text.ts";
import type { Deliverables } from "../contract.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { DeliverableCard } = await importTsx<typeof import("../app/deliverables.tsx")>("app/deliverables.tsx");
const { PhoneStep } = await importTsx<typeof import("../app/phone-steps.tsx")>("app/phone-steps.tsx");
const { DockedSheet } = await importTsx<typeof import("../app/projects-rail.tsx")>("app/projects-rail.tsx");
const { DeliverableIndexProvider } = await importTsx<typeof import("../app/deliverable-prefetch.tsx")>("app/deliverable-prefetch.tsx");
const { TooltipProvider } = await importTsx<typeof import("../app/ui/tooltip.tsx")>("app/ui/tooltip.tsx");

function sampleDeliverable(over: { points?: boolean; withCheckBlock?: boolean; state?: "review" | "approved" } = {}): Deliverables[number] {
  const { points = true, withCheckBlock = false, state = "review" } = over;
  return {
    id: "v-sample-files",
    project: "maple",
    lead: "lead:maple",
    leadMon: null,
    title: "Release notes and screenshots",
    summary: "All changes verified on the staging host.",
    state,
    rev: 1,
    createdAt: Date.parse("2026-12-01T10:00:00.000Z"),
    updatedAt: Date.parse("2026-12-01T10:30:00.000Z"),
    revisions: [
      {
        rev: 1,
        summary: "All changes verified on the staging host.",
        at: "2026-12-01T10:30:00.000Z",
        proof: [
          { id: "p-img", kind: "image", caption: "Dashboard screenshot", path: "images/shot.png", url: null, hostId: "h-sample", pr: null },
          { id: "p-txt", kind: "text", caption: "Check output log", path: "notes/checks.txt", url: null, hostId: "h-sample", pr: null },
          { id: "p-doc-main", kind: "doc", caption: "Release walkthrough report", path: "docs/report.html", url: null, hostId: "h-sample", pr: null },
          { id: "p-link", kind: "link", caption: "Staging preview link", path: null, url: "https://example.test/preview", hostId: null, pr: null },
          { id: "p-doc-second", kind: "doc", caption: "Appendix notes", path: "docs/appendix.md", url: null, hostId: "h-sample", pr: null },
        ],
        blocks: withCheckBlock
          ? [{ kind: "checks", title: "Smoke checks", items: [{ text: "Build green", ok: true }] }]
          : [],
        points: points
          ? [
              { kind: "decision", headline: "Ship dark theme defaults", why: "Matches every other panel" },
              { kind: "finding", headline: "Zero layout regressions", why: "Verified at 360 and 1440", tone: "good" },
            ]
          : [],
        prs: [],
      },
    ],
    feedback: [],
    withdrawn: null,
    next: null,
  } as Deliverables[number];
}

function proofOrder(html: string): string[] {
  const start = html.indexOf("data-proof-files=");
  assert.ok(start >= 0, "proof files list rendered");
  const end = html.indexOf("data-points=", start);
  const slice = end > start ? html.slice(start, end) : html.slice(start);
  return [...slice.matchAll(/data-proof="([^"]+)"/g)].map((m) => m[1]!);
}

test("proofFiles promotes the first doc-kind proof to the top and excludes images and videos", () => {
  const ordered = proofFiles([
    { id: "v1", kind: "video" },
    { id: "l1", kind: "link" },
    { id: "i1", kind: "image" },
    { id: "d1", kind: "doc" },
    { id: "t1", kind: "text" },
    { id: "d2", kind: "doc" },
  ]);
  assert.deepEqual(ordered.map((p) => p.id), ["d1", "l1", "t1", "d2"]);
});

test("ShortCard shows non-image proofs always open right under screenshots, main doc first, and drops empty Details", () => {
  const html = renderToStaticMarkup(
    h(DeliverableCard, { d: sampleDeliverable({ points: true, withCheckBlock: false }), refetchAll() {}, outputs: [], outputsAfter() {} }),
  );
  const galleryAt = html.indexOf("data-gallery=");
  const filesAt = html.indexOf("data-proof-files=");
  const pointsAt = html.indexOf("data-points=");
  assert.ok(galleryAt > 0 && filesAt > galleryAt && pointsAt > filesAt, "files sit right under screenshots and above points");
  assert.deepEqual(proofOrder(html), ["p-doc-main", "p-txt", "p-link", "p-doc-second"]);
  assert.ok(html.includes("Release walkthrough report"), "caption is the row label");
  assert.ok(html.includes("Open doc"), "doc row shows Open doc action");
  assert.ok(!html.includes("data-details="), "empty Details footer is dropped");
  assert.equal((html.match(/data-proof="p-doc-main"/g) ?? []).length, 1, "no duplicate proof entries");
});

test("ShortCard keeps Details for remaining non-visual blocks without duplicating proof files", () => {
  const html = renderToStaticMarkup(
    h(DeliverableCard, { d: sampleDeliverable({ points: true, withCheckBlock: true }), refetchAll() {}, outputs: [], outputsAfter() {} }),
  );
  const detailsAt = html.indexOf("data-details=");
  assert.ok(detailsAt > 0, "Details stays for non-visual blocks");
  assert.ok(html.includes("Details: Smoke checks"), "Details names only remaining blocks");
  assert.ok(!html.includes("files</"), "Details label drops file count");
  assert.ok(!html.slice(detailsAt).includes("data-proof="), "no proof items duplicated inside Details");
});

test("WholeCard (no points) renders non-image proofs right under screenshots with main doc first", () => {
  const html = renderToStaticMarkup(
    h(DeliverableCard, { d: sampleDeliverable({ points: false, withCheckBlock: true }), refetchAll() {}, outputs: [], outputsAfter() {} }),
  );
  const galleryAt = html.indexOf("data-gallery=");
  const filesAt = html.indexOf("data-proof-files=");
  const blockAt = html.indexOf('data-block="checks"');
  assert.ok(galleryAt > 0 && filesAt > galleryAt && blockAt > filesAt, "files sit right under screenshots before blocks");
  const listSlice = html.slice(filesAt, blockAt);
  assert.deepEqual([...listSlice.matchAll(/data-proof="([^"]+)"/g)].map((m) => m[1]!), ["p-doc-main", "p-txt", "p-link", "p-doc-second"]);
  assert.equal((html.match(/data-proof="p-doc-main"/g) ?? []).length, 1);
});

test("DockedSheet and PhoneStep render the same always-open proof files list with 44px rows and no empty Details", () => {
  const d = sampleDeliverable({ points: true, withCheckBlock: false, state: "approved" });
  const sheetHtml = renderToStaticMarkup(
    h(
      TooltipProvider,
      null,
      h(
        DeliverableIndexProvider,
        null,
        h(DockedSheet, {
          sheet: { kind: "item", id: d.id, deliverable: true },
          projects: [],
          itemsByAge: [],
          deliverables: [d],
          now: Date.parse("2026-12-01T11:00:00.000Z"),
          cos: "CoS",
          busy: false,
          after() {},
          avatar: () => null,
          onOpenProject() {},
          onTalk() {},
          onClose() {},
        }),
      ),
    ),
  );
  assert.deepEqual(proofOrder(sheetHtml), ["p-doc-main", "p-txt", "p-link", "p-doc-second"]);
  assert.ok(!sheetHtml.includes("data-details="), "DockedSheet drops empty Details");

  const phoneHtml = renderToStaticMarkup(
    h(PhoneStep, {
      item: { kind: "review", proof: sampleDeliverable({ points: true, withCheckBlock: false }), project: "maple", at: d.updatedAt, title: d.title, id: d.id },
      presets: [],
      refetchAll() {},
      onBack() {},
    }),
  );
  assert.deepEqual(proofOrder(phoneHtml), ["p-doc-main", "p-txt", "p-link", "p-doc-second"]);
  assert.ok(!phoneHtml.includes("data-details="), "PhoneStep drops empty Details");
  const filesSection = phoneHtml.slice(phoneHtml.indexOf("data-proof-files="), phoneHtml.indexOf("data-points="));
  assert.match(filesSection, /\bmin-h-11\b/, "phone proof rows are at least 44px tall");
  assert.doesNotMatch(filesSection, /has-\[|:has\(/, "no :has() selectors");
});
