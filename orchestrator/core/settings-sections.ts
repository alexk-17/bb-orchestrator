/**
 * The Settings page lists a plugin's settings flat, in the order they are declared, each by its label. bb has no section
 * field for them, so the plugin makes the sections itself: `organize` puts the settings in section order and starts each
 * label with its section ("Host alarms: Disk alarm (%)"), the way the page already reads for "Open PRs: ..." and
 * "Game Boy AI player: ...". Keys, defaults and secrets are untouched, so saved values, `bb plugin config orchestrator`
 * and every `cfg.<key>` read keep working.
 */

import type { PluginSettingDescriptor } from "@get-bb/plugin-sdk";

export type SectionDef = { title: string; keys: readonly string[] };

export const SECTIONS: readonly SectionDef[] = [
  { title: "General", keys: ["ownerName", "cosTitle", "homeProjectId", "hiddenTabs", "showGameBoy", "showCloud", "pokemon", "personaPack", "pageBackground", "contentWidth"] },
  { title: "Folders", keys: ["stateDir", "projectsDir", "projectRecord"] },
  { title: "Session management", keys: ["cosContextWindow", "stewardContextWindow", "leadContextWindow", "threadContextWindow", "cosCompactTokens"] },
  {
    title: "Starting agents",
    keys: ["leadProvider", "leadModel", "leadReasoning", "cosProvider", "cosModel", "cosReasoning", "stewardProvider", "stewardModel", "stewardReasoning"],
  },
  { title: "Mail and inbox", keys: ["escalateMinutes", "batchInbox", "inboxDebounceMs", "inboxGapMs", "inboxSteerAfterMs", "resendMinutes", "integrationRoutes"] },
  { title: "Host alarms", keys: ["diskPct", "swapPct", "memPct", "cpuPct", "sustainSeconds", "sampleSeconds", "diskPath"] },
  { title: "Notifications", keys: ["pushNeedsYou", "notifyOnlyOrchestrator"] },
  { title: "Retention", keys: ["retentionDays", "activityRetentionDays"] },
  {
    title: "Pull requests",
    keys: ["prPollMinutes", "githubLogin", "reviewChannel", "reviewExcludedProjects", "slackHandleMap", "reviewQueueDryRun", "slackToken"],
  },
  { title: "Linear", keys: ["linearWorkspace", "linearTeams", "linearApiKey"] },
  {
    title: "Memory and dreams",
    keys: ["memoryConfig", "memoryConfigEnv", "memorySearch", "dreamsEnabled", "dreamDailyAt", "dreamZone", "memoryUnits", "memoryTimers"],
  },
  { title: "Cloud", keys: ["cloudConfigPath", "gcpLoginConfig"] },
  {
    title: "Game Boy",
    keys: [
      "aiPlayerEndpoint",
      "aiPlayerModel",
      "aiPlayerKeyFile",
      "aiPlayerKeyName",
      "aiPlayerKey",
      "aiPlayerHeaders",
      "aiPlayerName",
      "aiPlayerGapSeconds",
      "aiPlayerSessionCalls",
      "aiPlayerDayCalls",
    ],
  },
];

/** Labels that already name their area with a prefix; the section title replaces it rather than doubling it. */
const OLD_PREFIX = /^(Open PRs|Game Boy AI player|Tools|Cloud tab): /;

/** The section a key sits in, or null when none lists it. */
export function sectionOf(key: string): string | null {
  return SECTIONS.find((s) => s.keys.includes(key))?.title ?? null;
}

/** The label under its section: "Section: text". A label that already starts "<Section>: " is left as it is. */
export function sectionLabel(title: string, label: string): string {
  if (label.startsWith(`${title}: `)) return label;
  return `${title}: ${label.replace(OLD_PREFIX, "")}`;
}

/**
 * The same descriptors in section order, each label led by its section. A descriptor no section lists goes last under
 * "Other", so a setting added later is never lost, and a section key with no descriptor is skipped.
 */
export function organize<T extends Record<string, PluginSettingDescriptor>>(descriptors: T): T {
  const out: Record<string, PluginSettingDescriptor> = {};
  for (const s of SECTIONS) {
    for (const key of s.keys) {
      const d = descriptors[key];
      if (d) out[key] = { ...d, label: sectionLabel(s.title, d.label) };
    }
  }
  for (const [key, d] of Object.entries(descriptors)) if (!(key in out)) out[key] = { ...d, label: sectionLabel("Other", d.label) };
  return out as T;
}
