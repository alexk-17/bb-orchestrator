import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readProjectName } from "../core/memory.ts";
import { DEFAULT_IDENTITY, IdentityContext, projectDisplayName } from "../app/identity.ts";
import { offClockActions, tellLeadItems } from "../app/projects-model.ts";
import { buildNeedsYouGroups } from "../app/needs-you-groups.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { DesktopProjects } = await importTsx<typeof import("../app/desktop-projects.tsx")>("app/desktop-projects.tsx");
const { DockedSheet, RailAskRow } = await importTsx<typeof import("../app/projects-rail.tsx")>("app/projects-rail.tsx");
const { DeliverableCard } = await importTsx<typeof import("../app/deliverables.tsx")>("app/deliverables.tsx");
const { PhoneStep } = await importTsx<typeof import("../app/phone-steps.tsx")>("app/phone-steps.tsx");
const { TooltipProvider } = await importTsx<typeof import("../app/ui/tooltip.tsx")>("app/ui/tooltip.tsx");
const { DeliverableIndexProvider } = await importTsx<typeof import("../app/deliverable-prefetch.tsx")>("app/deliverable-prefetch.tsx");

const scratchRoot = join(import.meta.dirname, "..", ".test-project-names-");
const dirs: string[] = [];
function makeFolder(): string {
  const d = mkdtempSync(scratchRoot);
  dirs.push(d);
  return d;
}
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test("readProjectName reads record title/name, then PROJECT.md heading, else returns null", () => {
  const fromRecord = makeFolder();
  writeFileSync(join(fromRecord, "custom-record.json"), JSON.stringify({ slug: "aurora-cli", name: "Aurora, Beacon, and Spark" }));
  writeFileSync(join(fromRecord, "PROJECT.md"), "# Fallback Heading (aurora-cli)\n");
  assert.equal(readProjectName(fromRecord, "aurora-cli", "custom-record.json"), "Aurora, Beacon, and Spark");

  const fromTitle = makeFolder();
  writeFileSync(join(fromTitle, "project.json"), JSON.stringify({ slug: "comet-app", title: "Comet Studio" }));
  assert.equal(readProjectName(fromTitle, "comet-app", "project.json"), "Comet Studio");

  const fromMd = makeFolder();
  writeFileSync(join(fromMd, "PROJECT.md"), "# Lunar Memory on Folders (lunar-mem)\n\n## Goal\n");
  assert.equal(readProjectName(fromMd, "lunar-mem", "project.json"), "Lunar Memory on Folders");

  const empty = makeFolder();
  assert.equal(readProjectName(empty, "no-name", "project.json"), null);
  assert.equal(readProjectName(undefined, "no-folder", "project.json"), null);
});

test("projectDisplayName prefers display name over slug and falls back to slug when missing", () => {
  const names = { "aurora-cli": "Aurora, Beacon, and Spark" };
  assert.equal(projectDisplayName({ slug: "aurora-cli", name: "Custom Name" }, names), "Custom Name");
  assert.equal(projectDisplayName({ slug: "aurora-cli", name: null }, names), "Aurora, Beacon, and Spark");
  assert.equal(projectDisplayName("aurora-cli", names), "Aurora, Beacon, and Spark");
  assert.equal(projectDisplayName({ slug: "unnamed-proj", name: null }, names), "unnamed-proj");
  assert.equal(projectDisplayName("unnamed-proj", names), "unnamed-proj");
  assert.equal(projectDisplayName(null, names), "No project");
});

test("display name wins over slug in project cards, Needs a word, scoping, sidebar, deliverables, and phone", () => {
  const now = Date.parse("2026-12-05T12:00:00.000Z");
  const named = {
    slug: "aurora-cli",
    name: "Aurora, Beacon, and Spark",
    priority: "high",
    heldAt: null,
    archivedAt: null,
    mode: "active",
    lead: { address: "lead:aurora-cli", threadId: "thr-1", status: "idle", mon: null, persona: null },
    threads: 2,
    openPlans: 0,
    status: null,
    monType: "electric",
    summary: {
      motion: "moving",
      threads: { working: 1, total: 2 },
      leadWorking: false,
      needsYou: { count: 0, id: null, title: null, question: null, since: null },
      waits: [],
      blockers: [],
      statusOutOfDate: false,
      done: null,
      last: null,
      leadIdleSince: now - 60_000,
    },
  };
  const fallbackProj = {
    ...named,
    slug: "bare-slug",
    name: null,
    lead: { address: "lead:bare-slug", threadId: "thr-2", status: "idle", mon: null, persona: null },
  };
  const scopingProj = { ...named, slug: "lunar-mem", name: "Lunar memory on folders", mode: "scoping" as const };
  const archivedProj = { ...named, slug: "old-archive", name: "Old Archive Project", archivedAt: now - 3600_000, lead: null };

  const card = {
    id: "d-1",
    rev: 1,
    project: "aurora-cli",
    asker: "lead:aurora-cli",
    origin: "lead:aurora-cli",
    title: "Ship release?",
    question: "Ship now?",
    context: "",
    options: [{ id: "yes", label: "Yes", detail: "", recommended: true }],
    allowText: true,
    askedAt: new Date(now - 60_000).toISOString(),
    escalated: false,
    merge: false,
    deferredUntil: null,
    deferred: false,
    returnedAt: null,
    blocks: [],
    prs: [],
  };
  const deliverable = {
    id: "v-1",
    project: "aurora-cli",
    lead: "lead:aurora-cli",
    leadMon: null,
    title: "Walkthrough deck",
    summary: "Ready for review.",
    state: "review" as const,
    rev: 1,
    createdAt: now - 120_000,
    updatedAt: now - 60_000,
    revisions: [{ rev: 1, summary: "Ready for review.", at: new Date(now - 60_000).toISOString(), proof: [], blocks: [], points: [], prs: [] }],
    feedback: [],
    withdrawn: null,
    next: null,
  };
  const queue = [{ kind: "card" as const, card, project: "aurora-cli", at: now - 60_000, title: card.title, id: card.id }];
  const identity = { ...DEFAULT_IDENTITY, projectNames: { "aurora-cli": "Aurora, Beacon, and Spark", "lunar-mem": "Lunar memory on folders", "old-archive": "Old Archive Project" } };

  assert.equal(offClockActions([archivedProj as never])[0]?.name, "Old Archive Project");
  assert.equal(tellLeadItems([named as never, fallbackProj as never], "CoS", "")[0]?.label, "Aurora, Beacon, and Spark");
  assert.equal(tellLeadItems([named as never, fallbackProj as never], "CoS", "")[1]?.label, "bare-slug");

  const groups = buildNeedsYouGroups(queue as never, { filter: "all", now, nameByProject: new Map([["aurora-cli", "Aurora, Beacon, and Spark"]]) });
  assert.equal(groups.groups[0]?.label, "Aurora, Beacon, and Spark");

  const deskHtml = renderToStaticMarkup(
    h(
      IdentityContext.Provider,
      { value: identity },
      h(
        TooltipProvider,
        null,
        h(DesktopProjects, {
          projects: [named as never, fallbackProj as never, scopingProj as never, archivedProj as never],
          roster: [],
          queue: queue as never,
          reviews: [],
          needs: { cards: [card as never], deferred: [], triaging: [], interactions: [], actions: [], presets: [], badge: 1 },
          deliverables: [deliverable as never],
          now,
          cos: "CoS",
          after() {},
          openProject() {},
          picked: null,
          onPick() {},
        }),
      ),
    ),
  );
  assert.ok(deskHtml.includes("<span>Aurora, Beacon, and Spark</span>"), "active card header uses display name");
  assert.ok(deskHtml.includes("<span>bare-slug</span>"), "unnamed project falls back to slug");
  assert.ok(deskHtml.includes("<span>Lunar memory on folders</span>"), "scoping project card header uses display name");
  assert.ok(deskHtml.includes("Bring back · Old Archive Project"), "off-clock chip uses display name");
  assert.ok(deskHtml.includes('data-project-item="aurora-cli"'), "internal data attributes keep slug");

  const sheetHtml = renderToStaticMarkup(
    h(
      IdentityContext.Provider,
      { value: identity },
      h(
        TooltipProvider,
        null,
        h(
          DeliverableIndexProvider,
          null,
          h(DockedSheet, {
            sheet: { kind: "item", id: card.id },
            projects: [named as never],
            itemsByAge: queue as never,
            needs: { cards: [card as never], deferred: [], triaging: [], interactions: [], actions: [], presets: [], badge: 1 },
            now,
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
    ),
  );
  assert.ok(sheetHtml.includes('<div class="p-sheet-title">Aurora, Beacon, and Spark</div>'), "sidebar sheet header uses display name");

  const delivHtml = renderToStaticMarkup(
    h(IdentityContext.Provider, { value: identity }, h(DeliverableCard, { d: deliverable as never, refetchAll() {}, outputs: [], outputsAfter() {} })),
  );
  assert.ok(delivHtml.includes("Aurora, Beacon, and Spark"), "deliverable card description uses display name");

  const phoneHtml = renderToStaticMarkup(
    h(IdentityContext.Provider, { value: identity }, h(PhoneStep, { item: queue[0] as never, presets: [], refetchAll() {}, onBack() {} })),
  );
  assert.ok(phoneHtml.includes("Aurora, Beacon, and Spark"), "phone step header uses display name");

  const armingStub = { isArmed: () => true, check: () => true, mark: () => {} } as never;
  const namedAskHtml = renderToStaticMarkup(
    h(
      IdentityContext.Provider,
      { value: identity },
      h(RailAskRow, { item: queue[0] as never, arming: armingStub, now, busy: false, after() {}, onInspect() {} }),
    ),
  );
  assert.ok(
    namedAskHtml.includes('<span class="p-eyebrow-proj" title="Aurora, Beacon, and Spark">Aurora, Beacon, and Spark</span>'),
    "RailAskRow eyebrow uses project display name",
  );
  assert.ok(!namedAskHtml.includes(">aurora-cli<"), "RailAskRow eyebrow hides internal slug when display name is known");

  const fallbackQueueItem = { ...queue[0]!, project: "bare-slug", card: { ...card, project: "bare-slug" } };
  const fallbackAskHtml = renderToStaticMarkup(
    h(
      IdentityContext.Provider,
      { value: identity },
      h(RailAskRow, { item: fallbackQueueItem as never, arming: armingStub, now, busy: false, after() {}, onInspect() {} }),
    ),
  );
  assert.ok(
    fallbackAskHtml.includes('<span class="p-eyebrow-proj" title="bare-slug">bare-slug</span>'),
    "RailAskRow eyebrow falls back to slug when display name is missing",
  );
});
