import type { Projects } from "../contract.ts";

type Project = Projects[number];
type Link = { number: number; repository: string; url: string; state: string };
function parsed(raw: string, number?: number) {
  try {
    const url = new URL(raw);
    const m = /^\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d{0,9})(?:\/|$)/i.exec(url.pathname);
    if (!m || url.origin !== "https://github.com" || url.username || url.password || (number != null && Number(m[2]) !== number)) return null;
    const repository = m[1].toLowerCase();
    return { repository, number: Number(m[2]), url: "https://github.com/" + repository + "/pull/" + m[2] };
  } catch {
    return null;
  }
}

// One linked PR per repository and number. Include hand-offs only when BB supplied a concrete PR link.
export function linkedPulls(project: Project) {
  const links = new Map<string, Link>();
  for (const pr of project.prs ?? []) {
    if (!Number.isSafeInteger(pr.number) || pr.number <= 0) continue;
    const ref = parsed(pr.url, pr.number) ?? { repository: "", url: "", number: pr.number };
    links.set(ref.repository + "#" + ref.number, { ...ref, state: pr.state });
  }
  for (const h of project.handedOff ?? []) {
    const ref = parsed(h.pr);
    if (ref && !links.has(ref.repository + "#" + ref.number)) links.set(ref.repository + "#" + ref.number, { ...ref, state: "handed off" });
  }
  const rank = (state: string) => (state === "open" ? 0 : state === "draft" ? 1 : state === "handed off" ? 2 : 3);
  return [...links.values()].sort((a, b) => rank(a.state) - rank(b.state) || b.number - a.number);
}

export function pullLabel(p: Project) {
  const refs = linkedPulls(p);
  return {
    refs,
    label: p.prs == null && !refs.length ? "PRs —" : refs.length + " PR" + (refs.length === 1 ? "" : "s"),
    description: refs.map((r) => (r.repository ? r.repository + " " : "") + "#" + r.number + " · " + r.state).join("\n"),
  };
}

// Only a unique link may identify a project by number. The same number can exist in several repositories.
export function pullIndex(projects: Projects) {
  const index = new Map<string, string | null>();
  function add(key: string, slug: string) {
    if (!index.has(key)) index.set(key, slug);
    else if (index.get(key) !== slug) index.set(key, null);
  }
  for (const p of projects)
    for (const ref of linkedPulls(p)) {
      add("#" + ref.number, p.slug);
      if (ref.repository) add(ref.repository + "#" + ref.number, p.slug);
    }
  return index;
}

export function references(text: string, index: ReturnType<typeof pullIndex>) {
  const matched = new Set<string>();
  for (const m of text.matchAll(
    /(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/|(?<![\w/])(?:([\w.-]+\/[\w.-]+))?#|\bPR\s+)([1-9]\d{0,9})\b/gi,
  )) {
    const repository = (m[1] || m[2] || "").toLowerCase();
    const slug = index.get(repository + "#" + m[3]);
    if (slug) matched.add(slug);
  }
  return matched;
}
