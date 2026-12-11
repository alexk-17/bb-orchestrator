// Who the page is for: the ownerName and cosTitle settings, read once by the page (rpc `config`) and handed down.
import { createContext, useContext } from "react";
import type { Config } from "../contract.ts";

export const DEFAULT_IDENTITY: Config = { ownerName: "", cosTitle: "Chief of Staff", linearWorkspace: "", linearTeams: [] };
export const IdentityContext = createContext<Config>(DEFAULT_IDENTITY);
export const useIdentity = (): Config => useContext(IdentityContext);

export type ProjectNames = Readonly<Record<string, string | null | undefined>>;

export function projectDisplayName(
  project: string | { slug: string; name?: string | null } | null | undefined,
  names?: ProjectNames | ReadonlyMap<string, string>,
): string {
  if (!project) return "No project";
  if (typeof project !== "string") {
    const own = project.name?.trim();
    if (own) return own;
    return projectDisplayName(project.slug, names);
  }
  const fromMap = names instanceof Map ? names.get(project) : (names as ProjectNames | undefined)?.[project];
  return fromMap?.trim() || project;
}

export function buildProjectNameMap(
  identityNames?: ProjectNames,
  projects?: readonly { slug: string; name?: string | null }[],
): Map<string, string> {
  const map = new Map<string, string>();
  if (identityNames) {
    for (const [slug, name] of Object.entries(identityNames)) {
      const clean = name?.trim();
      if (clean) map.set(slug, clean);
    }
  }
  if (projects) {
    for (const p of projects) {
      const clean = p.name?.trim();
      if (clean) map.set(p.slug, clean);
    }
  }
  return map;
}

export function useProjectName() {
  const names = useIdentity().projectNames;
  return (project: string | { slug: string; name?: string | null } | null | undefined) => projectDisplayName(project, names);
}
