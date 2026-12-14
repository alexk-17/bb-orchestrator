import type { CSSProperties } from "react";
import { TYPES, typeFamily, type TypeFamily } from "../mons.ts";
import { sectionTitle } from "../core/model.ts";
import { css, projectTone, type Tone } from "./palette.ts";

export const ACCENT_VAR = "--orch-project-accent";
export const ACCENT = `var(${ACCENT_VAR})`;

export interface SidebarSection {
  kind: "section" | "project";
  id: string;
  title: string;
  threadIds?: readonly string[];
}

export interface SectionAgent {
  role?: string;
  project: string | null;
  monType?: string | null;
  threadId?: string;
  sectionId?: string | null;
  projectId?: string | null;
}

export const accentTone = (monType: string | null | undefined): Tone | null => typeFamily(monType)?.tone ?? null;

export function accentVars(monType: string | null | undefined, extra?: CSSProperties): CSSProperties | undefined {
  const t = accentTone(monType);
  return t ? ({ [ACCENT_VAR]: css(t), ...extra } as CSSProperties) : undefined;
}

export function accentText(monType: string | null | undefined, otherwise?: string): string | undefined {
  const t = accentTone(monType);
  return t ? css(t) : otherwise;
}

export const sectionColor = (slug: string | null, monType: string | null | undefined): string => css((slug ? accentTone(monType) : null) ?? projectTone(slug));

function splitWords(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

export function matchedType(text: string): TypeFamily | null {
  const words = splitWords(text);
  if (!words.length) return null;
  let best: TypeFamily | null = null;
  let bestCount = 0;
  for (const t of TYPES) {
    const n = t.words.filter((w) => words.includes(w)).length;
    if (n > bestCount) {
      best = t;
      bestCount = n;
    }
  }
  return best;
}

/** Workers keep their project's lead color even in a different sidebar section. */
export function sidebarProjectTypes(agents: Iterable<SectionAgent>): Map<string | null, string | null> {
  const types = new Map<string | null, string | null>();
  for (const agent of agents) {
    if (!types.get(agent.project) || (agent.role === "lead" && agent.monType))
      types.set(agent.project, agent.monType ?? null);
  }
  return types;
}

export function resolveSectionTone(section: SidebarSection, agents: readonly SectionAgent[], projectTypes = sidebarProjectTypes(agents)): { color: string; accent: boolean } {
  const pokemonOn = agents.some((a) => !!a.monType);
  const threads = section.threadIds?.length ? new Set(section.threadIds) : null;
  const bySlug = new Map<string | null, string | null>();
  for (const a of agents) {
    const ownerId = section.kind === "section" ? a.sectionId : a.projectId;
    const belongs =
      (threads !== null && !!a.threadId && threads.has(a.threadId)) ||
      (ownerId !== undefined ? ownerId === section.id : sectionTitle(a.project) === section.title);
    if (!belongs) continue;
    bySlug.set(a.project, projectTypes.get(a.project) ?? null);
  }
  const realSlugs = [...bySlug.entries()].filter(([s]) => s !== null).sort(([a], [b]) => (a! < b! ? -1 : a! > b! ? 1 : 0));
  const backing: [string | null, string | null][] = realSlugs.length ? realSlugs : bySlug.has(null) ? [[null, null]] : [];

  if (backing.length === 1) {
    const [slug, monType] = backing[0]!;
    const accent = slug ? accentTone(monType) : null;
    return { color: sectionColor(slug, monType), accent: accent !== null };
  }

  const key = section.title.trim().toLowerCase();
  if (backing.length > 1) {
    if (pokemonOn) {
      const words = splitWords(section.title);
      let best: { monType: string; score: number } | null = null;
      for (const [, monType] of backing) {
        const fam = typeFamily(monType);
        if (!fam) continue;
        const score = fam.words.filter((w) => words.includes(w)).length;
        if (score > 0 && (!best || score > best.score)) best = { monType: fam.type, score };
      }
      if (best) return { color: css(accentTone(best.monType)!), accent: true };
      const byTitle = matchedType(section.title);
      if (byTitle) return { color: css(byTitle.tone), accent: true };
      const firstTyped = backing.find(([, monType]) => accentTone(monType) !== null);
      if (firstTyped) return { color: css(accentTone(firstTyped[1])!), accent: true };
    }
    return { color: css(projectTone(key || backing[0]![0])), accent: false };
  }

  if (pokemonOn) {
    const byTitle = matchedType(section.title);
    if (byTitle) return { color: css(byTitle.tone), accent: true };
  }
  return { color: css(projectTone(key || section.id)), accent: false };
}

function sectionRules(section: string, head: string, label: string, color: string, accent: boolean): string[] {
  return [
    ...(accent ? [`${section} { ${ACCENT_VAR}: ${color}; }`] : []),
    `${head} { background: color-mix(in srgb, ${color} 14%, var(--sidebar, var(--background))) !important; border-radius: 6px; margin: 6px 0 2px; }`,
    `${label} { color: ${color}; font-weight: 600; letter-spacing: .01em; }`,
  ];
}

export function sectionCss(agents: Iterable<SectionAgent>, sections?: Iterable<SidebarSection>): string[] {
  const list = [...agents];
  const types = sidebarProjectTypes(list);
  const live = sections ? [...sections] : [];
  if (live.length > 0) {
    const rules: string[] = [];
    const seen = new Set<string>();
    for (const s of live) {
      if (!s.id || !s.title.trim() || s.id === "pinned" || s.id === "threads") continue;
      const key = `${s.kind}:${s.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const safeId = s.id.replace(/["\\]/g, "");
      const { color, accent } = resolveSectionTone(s, list, types);
      const sel = s.kind === "project" ? `[data-sidebar-project-id="${safeId}"]` : `[data-sidebar-section-id="${safeId}"]`;
      const head = s.kind === "project" ? `${sel} > [data-sidebar-sticky-group] > [data-sidebar="group-label"]` : `${sel} > [data-sidebar="group-label"]`;
      rules.push(...sectionRules(sel, head, `${head} :is(span[title], span.truncate)`, color, accent));
    }
    return rules;
  }
  types.set(null, null);
  return [...types].flatMap(([slug, monType]) => {
    const title = sectionTitle(slug).replace(/["\\]/g, "");
    const accent = slug ? accentTone(monType) : null;
    const c = sectionColor(slug, monType);
    const head = '[data-sidebar-section-id] > [data-sidebar="group-label"]';
    const label = `span[title="${title}"]`;
    return sectionRules(`[data-sidebar-section-id]:has(> [data-sidebar="group-label"] ${label})`, `${head}:has(${label})`, `${head} ${label}`, c, accent !== null);
  });
}
