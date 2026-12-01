import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { organize, sectionLabel, sectionOf, SECTIONS } from "../core/settings-sections.ts";

const here = dirname(fileURLToPath(import.meta.url));

/** The keys the plugin declares, read from its own source: the define call is not reachable without a running bb. */
function declaredKeys(): string[] {
  const src = readFileSync(join(here, "..", "server.ts"), "utf8");
  const start = src.indexOf("bb.settings.define(organize({");
  const end = src.indexOf("}));", start);
  assert.ok(start > 0 && end > start, "found the settings declaration");
  return [...src.slice(start, end).matchAll(/^ {4}([A-Za-z0-9]+): \{ type: /gm)].map((m) => m[1]!);
}

test("every declared setting sits in exactly one section, and every section key is declared", () => {
  const declared = declaredKeys();
  assert.ok(declared.length > 60, `read ${declared.length} keys`);
  const listed = SECTIONS.flatMap((s) => s.keys);
  assert.deepEqual([...new Set(listed)].length, listed.length, "no key in two sections");
  assert.deepEqual(declared.filter((k) => !listed.includes(k)), [], "a declared setting no section lists");
  assert.deepEqual(listed.filter((k) => !declared.includes(k)), [], "a section key nothing declares");
});

test("organize puts settings in section order, labels them by section, and changes nothing else", () => {
  const input = {
    diskPct: { type: "number", label: "Disk alarm (%)", default: 85 },
    ownerName: { type: "string", label: "Your name", default: "" },
    slackToken: { type: "string", secret: true, label: "Open PRs: Slack token for Post" },
    brandNew: { type: "boolean", label: "A later setting", default: false },
    showGameBoy: { type: "boolean", label: "Tools: Game Boy", default: false },
  } as const;
  const out = organize(input as never) as Record<string, { label: string; type: string; default?: unknown; secret?: true }>;
  assert.deepEqual(Object.keys(out), ["ownerName", "showGameBoy", "diskPct", "slackToken", "brandNew"], "section order, unlisted last");
  assert.equal(out.ownerName!.label, "General: Your name");
  assert.equal(out.showGameBoy!.label, "General: Game Boy", "an old area prefix is replaced, not doubled");
  assert.equal(out.diskPct!.label, "Host alarms: Disk alarm (%)");
  assert.equal(out.slackToken!.label, "Pull requests: Slack token for Post");
  assert.equal(out.brandNew!.label, "Other: A later setting");
  assert.equal(out.diskPct!.default, 85);
  assert.equal(out.slackToken!.secret, true, "a secret stays a secret");
  assert.equal(input.diskPct.label, "Disk alarm (%)", "the input is not changed");
});

test("a label that already starts with its section is not prefixed twice, and other prefixes are kept", () => {
  assert.equal(sectionLabel("Host alarms", "Host alarms: Disk"), "Host alarms: Disk");
  assert.equal(sectionLabel("Pull requests", "Review queue: dry-run"), "Pull requests: Review queue: dry-run");
  assert.equal(sectionLabel("Linear", "Pathways: Linear personal API key"), "Linear: Pathways: Linear personal API key");
  assert.equal(sectionOf("threadContextWindow"), "Session management");
  assert.equal(sectionOf("nope"), null);
});
