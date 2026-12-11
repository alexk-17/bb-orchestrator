import { HOW_IT_WORKS } from "./guide.ts";
import { rootOf, type Route } from "./route.ts";

export type AddonRow = {
  id: "multiplayer" | "coderabbit" | "cloud" | "gameboy" | "focus";
  title: string;
  description: string;
  on: boolean;
  status: "On" | "Not set up" | "Off";
  actionLabel: "Open" | "Set up";
  route: Route;
};

export const PLUGIN_SETTINGS_HREF = "/settings/plugins/orchestrator";

export function addonRows(inUse: ReadonlySet<string>, reviewQueueDryRun = true): AddonRow[] {
  const guide = (section: string): Route => ({ view: HOW_IT_WORKS.id, path: [section], params: {} });
  const mp = inUse.has("multiplayer");
  const cr = inUse.has("coderabbit");
  const cl = inUse.has("cloud");
  const gb = inUse.has("gameboy");
  return [
    {
      id: "multiplayer",
      title: "Team boards",
      description: "Shared boards for a team, fed from Slack.",
      on: mp,
      status: mp ? "On" : "Not set up",
      actionLabel: mp ? "Open" : "Set up",
      route: mp ? rootOf("multiplayer") : guide("set-up-multiplayer"),
    },
    {
      id: "coderabbit",
      title: "CodeRabbit queue",
      description: reviewQueueDryRun
        ? "Asks for one review at a time. Dry run is on."
        : "Asks for one review at a time.",
      on: cr,
      status: cr ? "On" : "Not set up",
      actionLabel: cr ? "Open" : "Set up",
      route: cr ? rootOf("coderabbit") : guide("set-up-coderabbit"),
    },
    {
      id: "cloud",
      title: "Cloud",
      description: "Switch AWS and gcloud profiles on a machine.",
      on: cl,
      status: cl ? "On" : "Off",
      actionLabel: cl ? "Open" : "Set up",
      route: cl ? rootOf("cloud") : guide("set-up-cloud"),
    },
    {
      id: "gameboy",
      title: "Game Boy",
      description: "Play your own ROM in a pane.",
      on: gb,
      status: gb ? "On" : "Off",
      actionLabel: gb ? "Open" : "Set up",
      route: gb ? rootOf("gameboy") : guide("set-up-game-boy"),
    },
    { id: "focus", title: "Deep Focus", description: "One ticket at a time. Made-up demo.", on: inUse.has("focus"), status: inUse.has("focus") ? "On" : "Off", actionLabel: inUse.has("focus") ? "Open" : "Set up", route: inUse.has("focus") ? rootOf("focus") : guide("set-up-focus") },
  ];
}
