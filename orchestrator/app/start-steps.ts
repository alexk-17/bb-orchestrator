import type { Board, NeedsYou, Projects } from "../contract.ts";

export function showStartHere(
  projects: readonly unknown[] | undefined,
  queueCount: number,
  needs: Pick<NeedsYou, "deferred" | "triaging" | "actions"> | undefined,
): boolean {
  if (!projects || !needs || projects.length > 0 || queueCount > 0) return false;
  return needs.deferred.length === 0 && needs.triaging.length === 0 && !(needs.actions ?? []).some((a) => a.state === "agent");
}

export function startSteps(
  agents: readonly Pick<Board["agents"][number], "address" | "status">[] | undefined,
  projects: readonly Pick<Projects[number], "archivedAt" | "lead">[] | undefined,
) {
  const bound = (address: string) => agents?.some((agent) => agent.address === address && agent.status !== "archived") ?? false;
  const cos = bound("cos");
  const steward = bound("steward");
  const current = projects?.filter((project) => project.archivedAt === null) ?? [];
  const project = current.length > 0;
  const lead = current.some((entry) => entry.lead && entry.lead.status !== "archived");
  return [
    {
      id: "agents",
      title: "Start the standing agents",
      text: "The Chief of Staff (CoS) triages questions. The Steward watches the host and raises alarms.",
      done: cos && steward,
      actions: [!cos && "start-cos", !steward && "start-steward"] as const,
    },
    {
      id: "project",
      title: "Create your first project",
      text: "In Chat, give the CoS a slug, title, goal, existing local Git repo path, and mode. Use a starter prompt to fill in the brief.",
      done: project,
      actions: [cos && "chat", "prompts"] as const,
    },
    {
      id: "lead",
      title: "Start the project lead",
      text: "In Projects, find your project and select Start lead. The lead plans the work and starts workers from approved plans.",
      done: lead,
      actions: [project && "projects"] as const,
    },
    {
      id: "verify",
      title: "Verify setup",
      text: "Check both standing agents and your project in Projects. Follow the guide to check that a message reaches the Steward and the reply reaches the CoS.",
      done: false,
      actions: ["verify"] as const,
    },
    {
      id: "home",
      title: "Answer cards and review work",
      text: "Answer asks in Projects and review proofs in Delivered. For a project in scoping mode, open Scoping in Projects.",
      done: false,
      actions: [] as const,
    },
  ] as const;
}
