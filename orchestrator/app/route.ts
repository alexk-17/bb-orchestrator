export type Route = {
  view: string;
  path: string[];
  params: Record<string, string>;
};
export type ViewPath = { id: string; subPath: string };

export const HOME_FILTERS = ["all", "needs", "delivered", "alerts"] as const;
export const SETTINGS_SECTIONS = ["rules", "wake-rules", "profiles", "add-ons"] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];
export const settingsSectionOf = (raw: string | undefined): SettingsSection =>
  raw && (SETTINGS_SECTIONS as readonly string[]).includes(raw) ? (raw as SettingsSection) : "rules";
export const RENAMED_VIEWS: Record<string, string> = { agents: "projects", outputs: "deliverables", feed: "projects", home: "projects", "needs-you": "projects", scope: "projects", pathways: "projects", rules: "settings", "wake-rules": "settings", profiles: "settings" };

export function homeRoute(filter: string, item?: string | null): Route {
  if (filter === "needs") return { view: "projects", path: [], params: item ? { item: item.replace(/^(?:decision|prompt):/, "") } : {} };
  if (filter === "delivered") return { view: "deliverables", path: [], params: item ? { item: item.replace(/^deliverable:/, "") } : {} };
  if (filter === "alerts") return { view: "alerts", path: [], params: item ? { item } : {} };
  if (item?.startsWith("deliverable:")) return { view: "deliverables", path: [], params: { item: item.slice("deliverable:".length) } };
  if (item?.startsWith("decision:")) return { view: "projects", path: [], params: { item: item.slice("decision:".length) } };
  if (item?.startsWith("prompt:")) return { view: "projects", path: [], params: { item: item.slice("prompt:".length) } };
  if (item?.startsWith("merge:")) return { view: "projects", path: [], params: { item: item.slice("merge:".length) } };
  if (item?.startsWith("board:")) return { view: "alerts", path: [], params: { item } };
  if (item?.startsWith("status:")) return { view: "projects", path: [item.slice("status:".length)], params: {} };
  if (item?.startsWith("msg:")) return rootOf("chat");
  return rootOf("projects");
}

export const rootOf = (view: string): Route => ({ view, path: [], params: {} });

// bb encodes our sub-path once more ("%3A" comes back as "%253A"), so decode until stable.
const dec = (s: string): string | null => {
  try {
    let d = s;
    for (let i = 0; i < 3 && /%[0-9a-fA-F]{2}/.test(d); i++) d = decodeURIComponent(d);
    return d;
  } catch {
    return null;
  }
};
const enc = encodeURIComponent;

export function toPath(r: Route, views: readonly ViewPath[]): string {
  if (r.view === "alerts") return r.params.item ? `alerts/${enc(r.params.item)}` : "alerts";
  if (r.view === "deliverables") return r.params.files ? "outputs" : `deliverables${r.params.item ? `/${enc(r.params.item)}` : ""}`;
  if (r.view === "projects") {
    if (r.params.summary && r.path[0]) return "projects/~summary/" + enc(r.path[0]);
    const prefix = r.params.project ? `projects/~project/${enc(r.params.project)}` : "projects";
    if (r.params.item) return `${prefix}/~ask/${enc(r.params.item)}`;
    if (r.params.open) return `${prefix}/@${enc(r.params.open)}`;
    if (r.path[0]) return `${!r.params.project && r.params.pathways ? "pathways" : prefix}/${enc(r.path[0])}`;
    return prefix;
  }
  const sub = views.find((v) => v.id === r.view)?.subPath ?? r.view;
  return r.path.length ? [sub, ...r.path.map(enc)].join("/") : sub;
}

export function fromPath(subPath: string, views: readonly ViewPath[]): Route {
  const [head = "", ...rest] = subPath.split("/");
  const first = dec(head) ?? head;
  const one = rest[0] !== undefined && rest[0] !== "" ? dec(rest[0]) : null;
  if (!first) return rootOf("projects");
  if (first === "alerts") return { view: "alerts", path: [], params: one ? { item: one } : {} };
  if (first === "home") {
    const f = (HOME_FILTERS as readonly string[]).includes(one ?? "") ? one! : "all";
    const item = rest[1] ? dec(rest[1]) : null;
    return homeRoute(f, item);
  }
  if (first === "projects" && one === "~summary") {
    const slug=rest[1] ? dec(rest[1]) : null;
    return slug ? {view:"projects",path:[slug],params:{summary:"1"}} : rootOf("projects");
  }
  if (first === "projects" && one === "~project") {
    const proj = rest[1] ? dec(rest[1]) : null;
    if (!proj) return rootOf("projects");
    const sub = rest[2] !== undefined && rest[2] !== "" ? dec(rest[2]) : null;
    const arg = rest[3] ? dec(rest[3]) : null;
    if (sub === "~ask" && arg) return { view: "projects", path: [], params: { project: proj, item: arg.replace(/^(?:decision|prompt):/, "") } };
    if (sub?.startsWith("@") && sub.length > 1) return { view: "projects", path: [], params: { project: proj, open: sub.slice(1) } };
    if (sub && sub !== "~left" && sub !== "~board" && sub !== "~ask") return { view: "projects", path: [sub], params: { project: proj } };
    return { view: "projects", path: [], params: { project: proj } };
  }
  if (first === "projects" && one === "~ask") return homeRoute("needs", dec(rest[1] ?? ""));
  if (first === "needs-you") return homeRoute("needs", one);
  if (first === "deliverables") return homeRoute("delivered", one);
  if (first === "outputs") return { ...rootOf("deliverables"), params: { files: "1" } };
  if (first === "scope") return rootOf("projects");
  if (first === "projects" && (one === "~left" || one === "~board")) return rootOf("projects");
  if (first === "projects" && one?.startsWith("@")) return { view: "projects", path: [], params: one.length > 1 ? { open: one.slice(1) } : {} };
  if (first === "projects" || first === "pathways") return { view: "projects", path: one ? [one] : [], params: one && first === "pathways" ? { pathways: "1" } : {} };
  if (first === "rules" || first === "wake-rules" || first === "profiles") return { view: "settings", path: [first], params: {} };
  if (first === "settings") return { view: "settings", path: one && (SETTINGS_SECTIONS as readonly string[]).includes(one) ? [one] : [], params: {} };
  if (Object.hasOwn(RENAMED_VIEWS, first)) return rootOf(RENAMED_VIEWS[first]!);
  const v = views.find((x) => x.subPath === first && x.subPath !== "");
  if (!v) return rootOf("projects");
  return { view: v.id, path: one ? [one] : [], params: {} };
}

export const samePlace = (a: Route, b: Route, views: readonly ViewPath[]) => toPath(a, views) === toPath(b, views);
export const canonical = (subPath: string, views: readonly ViewPath[]) => toPath(fromPath(subPath, views), views);
