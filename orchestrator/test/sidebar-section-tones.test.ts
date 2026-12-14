import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ACCENT_VAR, resolveSectionTone, sectionCss, type SectionAgent, type SidebarSection } from "../app/accent.ts";
import { PROJECT_HUES, css, projectTone } from "../app/palette.ts";
import { STYLE_ID, findSidebarRoots, mountRowIcons, type RowData } from "../app/row-icons.ts";
import { TYPES, typeFamily } from "../mons.ts";

function parseHex(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function luminance([r, g, b]: [number, number, number]): number {
  const c = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}

function mix(fg: [number, number, number], bg: [number, number, number], pct: number): [number, number, number] {
  return [
    Math.round(fg[0] * pct + bg[0] * (1 - pct)),
    Math.round(fg[1] * pct + bg[1] * (1 - pct)),
    Math.round(fg[2] * pct + bg[2] * (1 - pct)),
  ];
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const l1 = luminance(a);
  const l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

test("shared section named Testing Speed backed by two projects gets a tone in both section and project group modes", () => {
  const agents: SectionAgent[] = [
    { project: "kite-app", monType: "fighting", threadId: "t-1", sectionId: "sec-ops", projectId: "bbp-ops" },
    { project: "pine-api", monType: "ice", threadId: "t-2", sectionId: "sec-ops", projectId: "bbp-ops" },
  ];
  const asSection: SidebarSection = { kind: "section", id: "sec-ops", title: "Testing Speed", threadIds: ["t-1", "t-2"] };
  const asProject: SidebarSection = { kind: "project", id: "bbp-ops", title: "Testing Speed", threadIds: ["t-1", "t-2"] };

  const fighting = css(typeFamily("fighting")!.tone);
  assert.deepEqual(resolveSectionTone(asSection, agents), { color: fighting, accent: true });
  assert.deepEqual(resolveSectionTone(asProject, agents), { color: fighting, accent: true });

  const rules = sectionCss(agents, [asSection, asProject]);
  assert.ok(rules.some((r) => r.includes(`[data-sidebar-section-id="sec-ops"]`) && r.includes(fighting)));
  assert.ok(rules.some((r) => r.includes(`[data-sidebar-project-id="bbp-ops"]`) && r.includes(fighting)));
  assert.ok(rules.some((r) => r.includes(`[data-sidebar-section-id="sec-ops"] { ${ACCENT_VAR}: ${fighting}; }`)));
});

test("renamed sections keep their backing project's tone even when collapsed (no DOM threadIds)", () => {
  const agents: SectionAgent[] = [
    { project: "garden", monType: "grass", threadId: "t-g", sectionId: "sec-renamed" },
  ];
  const renamed: SidebarSection = { kind: "section", id: "sec-renamed", title: "Botanical Workspace", threadIds: [] };
  const grass = css(typeFamily("grass")!.tone);
  assert.deepEqual(resolveSectionTone(renamed, agents), { color: grass, accent: true });
  const rules = sectionCss(agents, [renamed]);
  assert.ok(rules.some((r) => r.includes(`[data-sidebar-section-id="sec-renamed"] > [data-sidebar="group-label"]`) && r.includes(grass)));
});

test("new, empty, and non-orchestrator sections always receive a deterministic tone, while pinned and threads are skipped", () => {
  const agentsOn: SectionAgent[] = [{ project: "alpha", monType: "water", threadId: "t-a", sectionId: "sec-a" }];
  const agentsOff: SectionAgent[] = [{ project: "alpha", monType: null, threadId: "t-a", sectionId: "sec-a" }];

  const perfSec: SidebarSection = { kind: "section", id: "sec-new-1", title: "Performance Sandbox" };
  const plainSec: SidebarSection = { kind: "section", id: "sec-new-2", title: "Unrelated Scratchpad" };
  const pinned: SidebarSection = { kind: "section", id: "pinned", title: "Pinned" };
  const threads: SidebarSection = { kind: "section", id: "threads", title: "Threads" };

  assert.deepEqual(resolveSectionTone(perfSec, agentsOn), { color: css(typeFamily("fire")!.tone), accent: true });
  assert.deepEqual(resolveSectionTone(plainSec, agentsOn), { color: css(projectTone("unrelated scratchpad")), accent: false });
  assert.deepEqual(resolveSectionTone(perfSec, agentsOff), { color: css(projectTone("performance sandbox")), accent: false });

  const rules = sectionCss(agentsOn, [perfSec, plainSec, pinned, threads]);
  assert.ok(rules.some((r) => r.includes(`[data-sidebar-section-id="sec-new-1"]`)));
  assert.ok(rules.some((r) => r.includes(`[data-sidebar-section-id="sec-new-2"]`)));
  assert.ok(!rules.some((r) => r.includes(`[data-sidebar-section-id="pinned"]`)));
  assert.ok(!rules.some((r) => r.includes(`[data-sidebar-section-id="threads"]`)));
});

test("section tone logic never special-cases a section name and every palette tone reads >= 4.5:1 in light and dark", () => {
  const accentSrc = readFileSync(new URL("../app/accent.ts", import.meta.url), "utf8");
  const metaSrc = readFileSync(new URL("../app/row-meta.tsx", import.meta.url), "utf8");
  const iconsSrc = readFileSync(new URL("../app/row-icons.ts", import.meta.url), "utf8");
  assert.doesNotMatch(accentSrc, /Testing Speed|kite-app|pine-api/i);
  assert.doesNotMatch(metaSrc, /Testing Speed|kite-app|pine-api/i);
  assert.doesNotMatch(iconsSrc, /Testing Speed|kite-app|pine-api/i);
  assert.doesNotMatch(accentSrc, /(?:section\.title|key)\s*===?\s*["'`]/);

  const lightSidebar = parseHex("#f4f4f5");
  const darkSidebar = parseHex("#18181b");
  const allTones = [...TYPES.map((t) => ({ name: t.type, ...t.tone })), ...PROJECT_HUES.map((t, i) => ({ name: `hue-${i}`, ...t }))];
  for (const t of allTones) {
    const lc = contrast(parseHex(t.light), mix(parseHex(t.light), lightSidebar, 0.14));
    const dc = contrast(parseHex(t.dark), mix(parseHex(t.dark), darkSidebar, 0.14));
    assert.ok(lc >= 4.5, `${t.name} light contrast ${lc.toFixed(2)} < 4.5`);
    assert.ok(dc >= 4.5, `${t.name} dark contrast ${dc.toFixed(2)} < 4.5`);
  }
});

test("Must 1: sectionCss emits only ID-based rules when live sections exist, with :has() strictly as fallback", () => {
  const agents: SectionAgent[] = [
    { project: "kite-app", monType: "ice", threadId: "t-1", sectionId: "sec-ops" },
    { project: "pine-api", monType: "fighting", threadId: "t-2", sectionId: "sec-ops" },
    { project: "alpha", monType: "water", threadId: "t-3", sectionId: "sec-1" },
    { project: "beta", monType: "fire", threadId: "t-4", sectionId: "sec-2" },
  ];
  const live: SidebarSection[] = [
    { kind: "section", id: "sec-ops", title: "Kite App", threadIds: ["t-1", "t-2"] },
    { kind: "section", id: "sec-2", title: "Alpha", threadIds: ["t-4"] },
    { kind: "section", id: "sec-3", title: "Orchestrator", threadIds: [] },
  ];
  const rules = sectionCss(agents, live);
  assert.equal(rules.some((r) => r.includes(":has(")), false, "live sections must emit zero :has() rules");
  assert.ok(rules.some((r) => r.includes('[data-sidebar-section-id="sec-2"]') && r.includes(css(typeFamily("fire")!.tone))));

  const fallback = sectionCss(agents);
  assert.ok(fallback.some((r) => r.includes(":has(")), "omitted sections must fall back to :has() rules");
  const emptyFallback = sectionCss(agents, []);
  assert.ok(emptyFallback.some((r) => r.includes(":has(")), "empty live sections must fall back to :has() rules");
});

test("Should 4: resolveSectionTone ignores title fallback when an agent already belongs to another section or is unsectioned", () => {
  const agents: SectionAgent[] = [
    { project: "alpha", monType: "water", threadId: "t-1", sectionId: "sec-1", projectId: "bbp-1" },
    { project: "beta", monType: "fire", threadId: "t-2", sectionId: "sec-2", projectId: "bbp-2" },
    { project: "gamma", monType: "electric", threadId: "t-3", sectionId: null, projectId: null },
  ];
  const fire = css(typeFamily("fire")!.tone);
  assert.deepEqual(
    resolveSectionTone({ kind: "section", id: "sec-2", title: "Alpha", threadIds: ["t-2"] }, agents),
    { color: fire, accent: true },
  );
  assert.deepEqual(
    resolveSectionTone({ kind: "section", id: "sec-3", title: "Alpha", threadIds: [] }, agents),
    { color: css(projectTone("alpha")), accent: false },
  );
  assert.deepEqual(
    resolveSectionTone({ kind: "section", id: "sec-4", title: "Gamma", threadIds: [] }, agents),
    { color: css(projectTone("gamma")), accent: false },
  );
  assert.deepEqual(
    resolveSectionTone({ kind: "project", id: "bbp-2", title: "Alpha", threadIds: ["t-2"] }, agents),
    { color: fire, accent: true },
  );
  assert.deepEqual(
    resolveSectionTone({ kind: "project", id: "bbp-3", title: "Alpha", threadIds: [] }, agents),
    { color: css(projectTone("alpha")), accent: false },
  );
});

class FakeTextNode {
  readonly nodeType = 3;
  parentElement: FakeEl | null = null;
  nodeValue: string;
  constructor(text: string) {
    this.nodeValue = text;
  }
  get textContent(): string {
    return this.nodeValue;
  }
  set textContent(v: string) {
    this.nodeValue = v;
  }
}

class FakeEl {
  readonly nodeType = 1;
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  readonly children: (FakeEl | FakeTextNode)[] = [];
  parentElement: FakeEl | null = null;
  doc: FakeDoc;
  private _text = "";
  textWrites = 0;

  constructor(doc: FakeDoc, tag: string, attrs: Record<string, string> = {}) {
    this.doc = doc;
    this.tagName = tag.toLowerCase();
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
  }
  get id(): string {
    return this.attrs.get("id") ?? "";
  }
  set id(v: string) {
    this.attrs.set("id", v);
  }
  get isConnected(): boolean {
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur === this.doc.documentElement) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this.children.map((c) => c.textContent).join("");
  }
  set textContent(v: string) {
    this.textWrites++;
    this._text = v;
    this.children.length = 0;
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, val: string): void {
    this.attrs.set(name, val);
  }
  appendChild<T extends FakeEl | FakeTextNode>(child: T): T {
    if (child.parentElement) {
      const i = child.parentElement.children.indexOf(child);
      if (i >= 0) child.parentElement.children.splice(i, 1);
    }
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  remove(): void {
    if (!this.parentElement) return;
    const i = this.parentElement.children.indexOf(this);
    if (i >= 0) this.parentElement.children.splice(i, 1);
    this.parentElement = null;
  }
  contains(node: FakeEl | FakeTextNode | null): boolean {
    let cur: FakeEl | FakeTextNode | null = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => matchSimple(this, part.trim()));
  }
  closest(selector: string): FakeEl | null {
    let cur: FakeEl | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector: string): FakeEl[] {
    const out: FakeEl[] = [];
    for (const part of selector.split(",").map((s) => s.trim())) {
      if (part.startsWith(":scope > ")) {
        const rest = part.slice(":scope > ".length).split(" > ");
        let level: FakeEl[] = [this];
        for (const step of rest) {
          level = level.flatMap((el) => el.children.filter((c): c is FakeEl => c instanceof FakeEl && matchSimple(c, step.trim())));
        }
        for (const hit of level) if (!out.includes(hit)) out.push(hit);
        continue;
      }
      const walk = (el: FakeEl) => {
        for (const c of el.children) {
          if (c instanceof FakeEl) {
            if (matchSimple(c, part) && !out.includes(c)) out.push(c);
            walk(c);
          }
        }
      };
      walk(this);
    }
    return out;
  }
  querySelector(selector: string): FakeEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function matchSimple(el: FakeEl, sel: string): boolean {
  let s = sel;
  const tagMatch = s.match(/^[a-z0-9-]+/i);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toLowerCase()) return false;
    s = s.slice(tagMatch[0].length);
  }
  for (const m of s.matchAll(/\.([a-z0-9_-]+)/gi)) {
    const classes = (el.getAttribute("class") ?? "").split(/\s+/);
    if (!classes.includes(m[1]!)) return false;
  }
  for (const m of s.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)) {
    const val = el.getAttribute(m[1]!);
    if (val === null) return false;
    if (m[2] !== undefined && val !== m[2]) return false;
  }
  return true;
}

class FakeDoc {
  readonly documentElement: FakeEl;
  readonly head: FakeEl;
  readonly body: FakeEl;
  constructor() {
    this.documentElement = new FakeEl(this, "html");
    this.head = this.documentElement.appendChild(new FakeEl(this, "head"));
    this.body = this.documentElement.appendChild(new FakeEl(this, "body"));
  }
  createElement(tag: string): FakeEl {
    return new FakeEl(this, tag);
  }
  getElementById(id: string): FakeEl | null {
    return this.documentElement.querySelector(`[id="${id}"]`);
  }
  querySelectorAll(sel: string): FakeEl[] {
    return this.documentElement.querySelectorAll(sel);
  }
}

interface ObservedEntry {
  observer: FakeMutationObserver;
  target: FakeEl;
  opts: MutationObserverInit;
}

class FakeMutationObserver {
  static entries: ObservedEntry[] = [];
  readonly cb: MutationCallback;
  disconnected = false;
  constructor(cb: MutationCallback) {
    this.cb = cb;
  }
  observe(target: Node, opts: MutationObserverInit): void {
    FakeMutationObserver.entries.push({ observer: this, target: target as unknown as FakeEl, opts });
  }
  disconnect(): void {
    this.disconnected = true;
    FakeMutationObserver.entries = FakeMutationObserver.entries.filter((e) => e.observer !== this);
  }
  takeRecords(): MutationRecord[] {
    return [];
  }
  static emit(record: Omit<Partial<MutationRecord>, "target"> & { target: FakeEl | FakeTextNode; type: MutationRecordType }): void {
    const full = {
      addedNodes: [] as unknown as NodeList,
      removedNodes: [] as unknown as NodeList,
      attributeName: null,
      attributeNamespace: null,
      nextSibling: null,
      oldValue: null,
      previousSibling: null,
      ...record,
    } as unknown as MutationRecord;
    for (const e of [...FakeMutationObserver.entries]) {
      if (e.observer.disconnected) continue;
      if (!e.target.contains(record.target)) continue;
      if (record.type === "characterData" && !e.opts.characterData) continue;
      if (record.type === "attributes" && e.opts.attributeFilter && !e.opts.attributeFilter.includes(record.attributeName ?? "")) continue;
      e.observer.cb([full], e.observer as unknown as MutationObserver);
    }
  }
}

function makeFixtureDoc() {
  FakeMutationObserver.entries = [];
  const doc = new FakeDoc();
  const sidebar = doc.body.appendChild(new FakeEl(doc, "div", { "data-sidebar": "sidebar" }));
  const content = sidebar.appendChild(new FakeEl(doc, "div", { "data-sidebar": "content" }));
  const group = content.appendChild(new FakeEl(doc, "div", { "data-sidebar-section-id": "sec-1" }));
  const label = group.appendChild(new FakeEl(doc, "div", { "data-sidebar": "group-label" }));
  const span = label.appendChild(new FakeEl(doc, "span", { class: "truncate" }));
  const text = span.appendChild(new FakeTextNode("Old Name"));
  const row = group.appendChild(new FakeEl(doc, "div", { "data-sidebar": "menu-item" }));
  const threadLink = row.appendChild(new FakeEl(doc, "a", { "data-sidebar-thread-id": "thr-1" }));
  const rowBadge = row.appendChild(new FakeEl(doc, "span", { title: "idle" }));
  const rowBadgeText = rowBadge.appendChild(new FakeTextNode("1m"));
  const orchPane = doc.body.appendChild(new FakeEl(doc, "div", { "data-orch": "" }));
  orchPane.appendChild(new FakeEl(doc, "div", { "data-sidebar": "content" }));
  const composer = doc.body.appendChild(new FakeEl(doc, "div", { contenteditable: "true" }));
  const stream = doc.body.appendChild(new FakeEl(doc, "div", { "data-thread-stream": "" }));
  return { doc, sidebar, content, group, label, span, text, row, threadLink, rowBadge, rowBadgeText, orchPane, composer, stream };
}

function makeAgents(status = "idle", unread = false): RowData {
  return new Map([
    [
      "thr-1",
      {
        threadId: "thr-1",
        address: "lead:alpha",
        role: "lead",
        project: "alpha",
        priority: "normal",
        status,
        mon: "Squirtle",
        monType: "water",
        persona: null,
        level: 1,
        form: null,
        formDex: null,
        unread,
        sectionId: "sec-1",
        projectId: "bbp-1",
      },
    ],
  ]);
}

test("Must 2: MutationObserver watches only the sidebar root and ignores composer typing, streaming, thread-row noise, and style writes", () => {
  const f = makeFixtureDoc();
  let syncs = 0;
  const frames: (() => void)[] = [];
  const ctrl = mountRowIcons(f.doc as unknown as Document, makeAgents(), {
    MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: () => {},
    onSync: () => syncs++,
  });

  assert.deepEqual(findSidebarRoots(f.doc as unknown as Document), [f.content as unknown as Element]);
  assert.equal(FakeMutationObserver.entries.length, 1);
  assert.equal(FakeMutationObserver.entries[0]!.target, f.content);
  assert.notEqual(FakeMutationObserver.entries[0]!.target, f.doc.body);
  assert.equal(FakeMutationObserver.entries[0]!.opts.characterData, true);

  syncs = 0;
  for (let i = 0; i < 100; i++) {
    const ch = f.composer.appendChild(new FakeEl(f.doc, "span"));
    FakeMutationObserver.emit({ type: "childList", target: f.composer, addedNodes: [ch] as unknown as NodeList });
    const tok = f.stream.appendChild(new FakeEl(f.doc, "span"));
    FakeMutationObserver.emit({ type: "childList", target: f.stream, addedNodes: [tok] as unknown as NodeList });
  }
  const spinner = f.row.appendChild(new FakeEl(f.doc, "svg"));
  FakeMutationObserver.emit({ type: "childList", target: f.row, addedNodes: [spinner] as unknown as NodeList });
  FakeMutationObserver.emit({ type: "attributes", target: f.rowBadge, attributeName: "title" });
  FakeMutationObserver.emit({ type: "characterData", target: f.rowBadgeText });
  const styleEl = f.doc.getElementById(STYLE_ID)!;
  FakeMutationObserver.emit({ type: "childList", target: styleEl, addedNodes: [new FakeTextNode("css")] as unknown as NodeList });

  while (frames.length) frames.shift()!();
  assert.equal(syncs, 0, "unrelated keystrokes, streaming, row noise, and style writes must schedule 0 syncs");
  ctrl.dispose();
});

test("Should 5: agents refetches with unchanged CSS do not rewrite #orch-row-icons", () => {
  const f = makeFixtureDoc();
  const ctrl = mountRowIcons(f.doc as unknown as Document, makeAgents("idle", false), {
    MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
    requestFrame: () => 1,
    cancelFrame: () => {},
  });
  const styleEl = f.doc.getElementById(STYLE_ID)!;
  assert.equal(styleEl.textWrites, 1);

  ctrl.update(makeAgents("running", true));
  ctrl.update(makeAgents("idle", true));
  assert.equal(styleEl.textWrites, 1, "identical CSS on agents refetch must not rewrite style.textContent");
  ctrl.dispose();
});

test("Should 6: in-place characterData rename on span.truncate without title updates section tone", () => {
  const f = makeFixtureDoc();
  const emptyAgents: RowData = new Map([
    [
      "thr-other",
      {
        threadId: "thr-other",
        address: "lead:other",
        role: "lead",
        project: "other",
        priority: "normal",
        status: "idle",
        mon: "Squirtle",
        monType: "water",
        persona: null,
        level: 1,
        form: null,
        formDex: null,
        unread: false,
        sectionId: "sec-other",
        projectId: null,
      },
    ],
  ]);
  const frames: (() => void)[] = [];
  const ctrl = mountRowIcons(f.doc as unknown as Document, emptyAgents, {
    MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
    requestFrame: (cb) => frames.push(cb),
    cancelFrame: () => {},
  });
  const styleEl = f.doc.getElementById(STYLE_ID)!;
  const fire = css(typeFamily("fire")!.tone);
  assert.equal(styleEl.textContent.includes(fire), false);

  f.text.nodeValue = "Performance Lab";
  FakeMutationObserver.emit({ type: "characterData", target: f.text });
  assert.equal(frames.length, 1);
  frames.shift()!();
  assert.ok(styleEl.textContent.includes(fire), "characterData rename must update section CSS tone");
  ctrl.dispose();
});

test("Should 7: overlapping unmount keeps #orch-row-icons attached and sync re-attaches if detached", () => {
  const f = makeFixtureDoc();
  const agents = makeAgents();
  const env = {
    MutationObserverCtor: FakeMutationObserver as unknown as typeof MutationObserver,
    requestFrame: () => 1,
    cancelFrame: () => {},
  };
  const c1 = mountRowIcons(f.doc as unknown as Document, agents, env);
  const c2 = mountRowIcons(f.doc as unknown as Document, agents, env);

  c1.dispose();
  const styleAfterFirstUnmount = f.doc.getElementById(STYLE_ID);
  assert.ok(styleAfterFirstUnmount?.isConnected, "style element must remain connected while second mount is alive");

  styleAfterFirstUnmount!.remove();
  assert.equal(f.doc.getElementById(STYLE_ID), null);
  c2.sync();
  const reattached = f.doc.getElementById(STYLE_ID);
  assert.ok(reattached?.isConnected, "sync() must re-attach detached style element");
  assert.ok(reattached!.textContent.includes('[data-sidebar-section-id="sec-1"]'));

  c2.dispose();
  assert.equal(f.doc.getElementById(STYLE_ID), null, "final unmount removes style element");
});

test("the lead sets the sidebar section color even when its worker is listed first", () => {
  const section: SidebarSection = { kind: "section", id: "demo", title: "Demo" };
  const lead = { role: "lead", project: "demo", sectionId: "demo", monType: "ice" };
  const worker = { ...lead, role: "thread", monType: "fire" };
  const expected = resolveSectionTone(section, [lead]);
  assert.deepEqual(resolveSectionTone(section, [worker, lead]), expected);
  assert.deepEqual(resolveSectionTone(section, [lead, worker]), expected);
});
