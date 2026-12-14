import type { Roster } from "../contract.ts";
import { rowIconCss } from "./faces.ts";
import { sectionColor, sectionCss, sidebarProjectTypes, type SidebarSection } from "./accent.ts";
import { rosterMotionCss } from "./motion.ts";

export type RowData = Map<string, Roster[number]>;

export const GROUP_SEL = "[data-sidebar-section-id], [data-sidebar-project-id]";
const LABEL_SEL = '[data-sidebar="group-label"]';
const THREAD_SEL = "a[data-sidebar-thread-id]";
export const STYLE_ID = "orch-row-icons";
export const OBSERVER_OPTS: MutationObserverInit = {
  childList: true,
  subtree: true,
  attributes: true,
  attributeFilter: ["data-sidebar-section-id", "data-sidebar-project-id", "title"],
  characterData: true,
};

const mountCounts = new WeakMap<Document, number>();

export function findSidebarRoots(doc: Document): Element[] {
  const roots = new Set<Element>();
  for (const group of Array.from(doc.querySelectorAll(GROUP_SEL))) {
    if (group.closest("[data-orch]")) continue;
    const root =
      group.closest('[data-sidebar="content"]') ??
      group.closest('[data-sidebar="sidebar"]') ??
      group.parentElement;
    if (root && root !== doc.body && root !== doc.documentElement) roots.add(root);
  }
  if (roots.size > 0) return [...roots];
  for (const sel of ['[data-sidebar="content"]', '[data-sidebar="sidebar"]']) {
    for (const el of Array.from(doc.querySelectorAll(sel))) {
      if (!el.closest("[data-orch]")) roots.add(el);
    }
    if (roots.size > 0) return [...roots];
  }
  return [];
}

function nodeHasSidebarTarget(node: Node): boolean {
  if (node.nodeType !== 1) return false;
  const el = node as Element;
  if (el.id === STYLE_ID) return false;
  return (
    el.matches(GROUP_SEL) ||
    el.matches(LABEL_SEL) ||
    el.matches(THREAD_SEL) ||
    !!el.querySelector(`${GROUP_SEL}, ${LABEL_SEL}, ${THREAD_SEL}`)
  );
}

export function isRelevantSidebarMutation(record: MutationRecord, roots: readonly Element[]): boolean {
  const target = record.target;
  const targetEl = target.nodeType === 1 ? (target as Element) : target.parentElement;
  if (!targetEl || targetEl.id === STYLE_ID) return false;
  if (!roots.some((r) => r.contains(targetEl))) return false;
  if (record.type === "attributes") {
    if (record.attributeName === "data-sidebar-section-id" || record.attributeName === "data-sidebar-project-id") {
      return true;
    }
    if (record.attributeName === "title") return !!targetEl.closest(LABEL_SEL);
    return false;
  }
  if (record.type === "characterData") return !!targetEl.closest(LABEL_SEL);
  if (record.type === "childList") {
    if (targetEl.closest(LABEL_SEL)) return true;
    for (const n of Array.from(record.addedNodes)) if (nodeHasSidebarTarget(n)) return true;
    for (const n of Array.from(record.removedNodes)) if (nodeHasSidebarTarget(n)) return true;
    return false;
  }
  return false;
}

export function readSidebarSections(doc: Document, roots?: readonly Element[]): SidebarSection[] {
  const scopes = roots && roots.length > 0 ? roots : [doc];
  const groups = new Set<Element>();
  for (const scope of scopes) {
    if ("matches" in scope && scope.matches(GROUP_SEL)) groups.add(scope);
    for (const el of Array.from(scope.querySelectorAll(GROUP_SEL))) groups.add(el);
  }
  const out: SidebarSection[] = [];
  for (const el of groups) {
    if (el.closest("[data-orch]")) continue;
    const sectionId = el.getAttribute("data-sidebar-section-id");
    const projectId = sectionId === null ? el.getAttribute("data-sidebar-project-id") : null;
    const kind = sectionId !== null ? "section" : "project";
    const id = (sectionId ?? projectId ?? "").trim();
    if (!id) continue;
    const labelRoot = kind === "project"
      ? el.querySelector(':scope > [data-sidebar-sticky-group] > [data-sidebar="group-label"]')
      : el.querySelector(':scope > [data-sidebar="group-label"]');
    const title = (
      labelRoot?.querySelector("span[title]")?.getAttribute("title") ??
      labelRoot?.querySelector("span.truncate")?.textContent ??
      ""
    ).trim();
    if (!title) continue;
    const threadIds: string[] = [];
    for (const a of Array.from(el.querySelectorAll(THREAD_SEL))) {
      if (a.closest(GROUP_SEL) !== el) continue;
      const tid = a.getAttribute("data-sidebar-thread-id");
      if (tid) threadIds.push(tid);
    }
    out.push({ kind, id, title, threadIds });
  }
  return out;
}

export interface RowIconsController {
  update(map: RowData): void;
  sync(): void;
  dispose(): void;
}

export function mountRowIcons(
  doc: Document,
  initial: RowData,
  env?: {
    MutationObserverCtor?: typeof MutationObserver;
    requestFrame?: (cb: () => void) => number;
    cancelFrame?: (id: number) => void;
    onSync?: () => void;
  },
): RowIconsController {
  const ObserverCtor = env?.MutationObserverCtor ?? MutationObserver;
  const reqFrame = env?.requestFrame ?? ((cb) => requestAnimationFrame(cb));
  const cancelFr = env?.cancelFrame ?? ((id) => cancelAnimationFrame(id));

  mountCounts.set(doc, (mountCounts.get(doc) ?? 0) + 1);
  let current = initial;
  let roots: Element[] = [];
  let frame = 0;
  let disposed = false;

  const getOrAttachStyle = (): HTMLStyleElement => {
    let el = doc.getElementById(STYLE_ID) as HTMLStyleElement | null;
    if (!el) {
      el = doc.createElement("style");
      el.id = STYLE_ID;
    }
    if (!el.isConnected && doc.head) doc.head.appendChild(el);
    return el;
  };

  let observer: MutationObserver | null = null;
  const ensureObserver = () => {
    if (disposed) return;
    const stale = roots.length === 0 || roots.some((r) => !r.isConnected);
    if (!stale && observer) return;
    observer?.disconnect();
    roots = findSidebarRoots(doc);
    if (roots.length === 0) {
      observer = null;
      return;
    }
    observer = new ObserverCtor((records) => {
      if (records.some((r) => isRelevantSidebarMutation(r, roots))) schedule();
    });
    for (const r of roots) observer.observe(r, OBSERVER_OPTS);
  };

  const sync = () => {
    if (disposed) return;
    env?.onSync?.();
    ensureObserver();
    const el = getOrAttachStyle();
    const sections = roots.length > 0 ? readSidebarSections(doc, roots) : [];
    const projectTypes = sidebarProjectTypes(current.values());
    const rowAccents = [...current.values()].flatMap(a => {
      if (!a.project || !/^[\w-]+$/.test(a.threadId)) return [];
      const color = sectionColor(a.project, projectTypes.get(a.project));
      return [`a[data-sidebar-thread-id="${a.threadId}"] + span { border-inline-start: 3px solid ${color}; padding-inline-start: 4px; }`];
    });
    const next = rowIconCss(current.values())
      .concat(rowAccents)
      .concat(sectionCss(current.values(), sections))
      .concat(rosterMotionCss())
      .join("\n");
    if (el.textContent !== next) el.textContent = next;
  };

  const schedule = () => {
    if (disposed || frame) return;
    frame = reqFrame(() => {
      frame = 0;
      sync();
    });
  };

  sync();

  return {
    update(next: RowData) {
      if (next === current) return;
      current = next;
      sync();
    },
    sync,
    dispose() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      observer = null;
      if (frame) cancelFr(frame);
      frame = 0;
      const left = (mountCounts.get(doc) ?? 1) - 1;
      if (left <= 0) {
        mountCounts.delete(doc);
        doc.getElementById(STYLE_ID)?.remove();
      } else {
        mountCounts.set(doc, left);
      }
    },
  };
}
