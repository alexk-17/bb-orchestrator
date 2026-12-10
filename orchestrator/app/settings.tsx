import type { Board, ProfileCatalog, ProfilesViewData, WakeRulesViewData } from "../contract.ts";
import { PLUGIN_SETTINGS_HREF, addonRows } from "./addons.ts";
import { RulesView } from "./board.tsx";
import { ProfilesView } from "./profiles.tsx";
import { settingsSectionOf, type Route, type SettingsSection } from "./route.ts";
import { Badge } from "./ui/badge.tsx";
import { Button } from "./ui/button.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs.tsx";
import { WakeRulesView } from "./wake-rules.tsx";

export { settingsSectionOf };

type Query<T> = { data: T | undefined; error: { message: string } | null; refetch: () => Promise<void> };

export const SETTINGS_TABS: readonly { id: SettingsSection; label: string }[] = [
  { id: "rules", label: "Rules" },
  { id: "wake-rules", label: "Wake rules" },
  { id: "profiles", label: "Profiles" },
  { id: "add-ons", label: "Add-ons" },
];

function AddonsView({
  inUse,
  reviewQueueDryRun,
  onOpenRoute,
}: {
  inUse: ReadonlySet<string>;
  reviewQueueDryRun: boolean;
  onOpenRoute: (route: Route) => void;
}) {
  const rows = addonRows(inUse, reviewQueueDryRun);
  return (
    <div className="flex min-w-0 flex-col gap-3" data-addons-page="">
      <h2 className="m-0 text-sm font-semibold">Add-ons</h2>
      <p className="m-0 text-sm text-muted-foreground">
        Optional parts of the Orchestrator. Each stays out of the sidebar until it is on.
      </p>
      <div className="divide-y rounded-lg border bg-card">
        {rows.map((row) => (
          <div
            key={row.id}
            data-addon-row={row.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
          >
            <div className="min-w-0 flex-1 basis-44">
              <div className="text-sm font-medium">{row.title}</div>
              <div className="text-xs text-muted-foreground">{row.description}</div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge variant={row.on ? "default" : "secondary"} data-addon-status={row.on ? "on" : "off"}>
                {row.status}
              </Badge>
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-addon-action={row.id}
                className="min-w-16 [@media(pointer:coarse)]:min-h-11"
                onClick={() => onOpenRoute(row.route)}
              >
                {row.actionLabel}
              </Button>
            </div>
          </div>
        ))}
        <div data-addon-row="plugin-settings" className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
          <div className="min-w-0 flex-1 basis-44">
            <div className="text-sm font-medium">All plugin settings</div>
            <div className="text-xs text-muted-foreground">
              Names, folders, inbox timing, alarms, retention. Opens bb&apos;s settings for this plugin.
            </div>
          </div>
          <Button
            asChild
            variant="outline"
            size="sm"
            className="min-w-16 [@media(pointer:coarse)]:min-h-11"
          >
            <a href={PLUGIN_SETTINGS_HREF} data-all-plugin-settings="">
              Open
            </a>
          </Button>
        </div>
      </div>
    </div>
  );
}

export function SettingsView({
  section,
  onSection,
  board,
  wakeRules,
  profiles,
  profileCatalog,
  inUse,
  reviewQueueDryRun,
  onOpenRoute,
  refetchAll,
}: {
  section: SettingsSection;
  onSection: (next: SettingsSection) => void;
  board: Query<Board>;
  wakeRules: Query<WakeRulesViewData>;
  profiles: Query<ProfilesViewData>;
  profileCatalog: Query<ProfileCatalog>;
  inUse: ReadonlySet<string>;
  reviewQueueDryRun: boolean;
  onOpenRoute: (route: Route) => void;
  refetchAll: () => void;
}) {
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 pb-8" data-settings-page="" data-settings-section={section}>
      <h1 className="m-0 text-base font-semibold">Settings</h1>
      <Tabs value={section} onValueChange={(v) => onSection(settingsSectionOf(v))} className="min-w-0 gap-4">
        <TabsList className="flex w-full max-w-md flex-nowrap justify-start group-data-[orientation=horizontal]/tabs:h-auto" data-settings-tabs="">
          {SETTINGS_TABS.map((t) => (
            <TabsTrigger
              key={t.id}
              value={t.id}
              data-settings-tab={t.id}
              className="min-h-8 min-w-11 flex-1 whitespace-nowrap px-2 text-xs sm:px-3 sm:text-sm [@media(pointer:coarse)]:min-h-11"
            >
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="rules" forceMount className="min-w-0 data-[state=inactive]:hidden" data-settings-panel="rules">
          <RulesView q={board} refetchAll={refetchAll} embedded />
        </TabsContent>
        <TabsContent value="wake-rules" forceMount className="min-w-0 data-[state=inactive]:hidden" data-settings-panel="wake-rules">
          <WakeRulesView q={wakeRules} refetchAll={refetchAll} embedded />
        </TabsContent>
        <TabsContent value="profiles" forceMount className="min-w-0 data-[state=inactive]:hidden" data-settings-panel="profiles">
          <ProfilesView q={profiles} catalog={profileCatalog} refetchAll={refetchAll} embedded />
        </TabsContent>
        <TabsContent value="add-ons" forceMount className="min-w-0 data-[state=inactive]:hidden" data-settings-panel="add-ons">
          <AddonsView inUse={inUse} reviewQueueDryRun={reviewQueueDryRun} onOpenRoute={onOpenRoute} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
