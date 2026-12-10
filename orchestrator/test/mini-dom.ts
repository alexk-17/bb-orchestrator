// Minimal DOM harness for running React 19 createRoot + flushSync component and hook tests in node --test.
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import type { ReactNode } from "react";

class MiniEvent {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  defaultPrevented = false;
  cancelBubble = false;
  target: MiniNode | null = null;
  currentTarget: MiniNode | null = null;
  timeStamp = performance.now();
  constructor(type: string, init?: { bubbles?: boolean; cancelable?: boolean }) {
    this.type = type;
    this.bubbles = init?.bubbles ?? false;
    this.cancelable = init?.cancelable ?? false;
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this.cancelBubble = true;
  }
  stopImmediatePropagation() {
    this.cancelBubble = true;
  }
}

class MiniNode {
  nodeType: number;
  ownerDocument: MiniDocument;
  parentNode: MiniNode | null = null;
  childNodes: MiniNode[] = [];
  private listeners = new Map<string, Set<{ fn: (e: MiniEvent) => void; capture: boolean }>>();

  constructor(nodeType: number, doc: MiniDocument) {
    this.nodeType = nodeType;
    this.ownerDocument = doc;
  }

  [Symbol.for("nodejs.util.inspect.custom")]() {
    return `<MiniNode type=${this.nodeType}>`;
  }

  get parentElement(): MiniElement | null {
    return this.parentNode instanceof MiniElement ? this.parentNode : null;
  }
  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): MiniNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i >= 0 ? (this.parentNode.childNodes[i + 1] ?? null) : null;
  }
  get previousSibling(): MiniNode | null {
    if (!this.parentNode) return null;
    const i = this.parentNode.childNodes.indexOf(this);
    return i > 0 ? (this.parentNode.childNodes[i - 1] ?? null) : null;
  }
  get isConnected(): boolean {
    let cur: MiniNode | null = this;
    while (cur) {
      if (cur === this.ownerDocument || cur === this.ownerDocument.documentElement) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v: string) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (v) this.appendChild(this.ownerDocument.createTextNode(v));
  }
  appendChild<T extends MiniNode>(node: T): T {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  insertBefore<T extends MiniNode>(node: T, ref: MiniNode | null): T {
    if (!ref) return this.appendChild(node);
    if (node.parentNode) node.parentNode.removeChild(node);
    const i = this.childNodes.indexOf(ref);
    if (i < 0) return this.appendChild(node);
    node.parentNode = this;
    this.childNodes.splice(i, 0, node);
    return node;
  }
  removeChild<T extends MiniNode>(node: T): T {
    const i = this.childNodes.indexOf(node);
    if (i >= 0) {
      this.childNodes.splice(i, 1);
      node.parentNode = null;
    }
    return node;
  }
  contains(other: MiniNode | null): boolean {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  addEventListener(type: string, fn: (e: MiniEvent) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === "boolean" ? opts : !!opts?.capture;
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add({ fn, capture });
  }
  removeEventListener(type: string, fn: (e: MiniEvent) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === "boolean" ? opts : !!opts?.capture;
    const set = this.listeners.get(type);
    if (!set) return;
    for (const entry of set) {
      if (entry.fn === fn && entry.capture === capture) set.delete(entry);
    }
  }
  dispatchEvent(event: MiniEvent): boolean {
    event.target = this;
    const path: MiniNode[] = [];
    let cur: MiniNode | null = this;
    while (cur) {
      path.push(cur);
      cur = cur.parentNode;
    }
    path.reverse();
    for (const node of path) {
      if (event.cancelBubble) break;
      event.currentTarget = node;
      const set = node.listeners.get(event.type);
      if (set) for (const entry of [...set]) if (entry.capture) entry.fn(event);
    }
    path.reverse();
    for (const node of path) {
      if (event.cancelBubble) break;
      if (node !== this && !event.bubbles) break;
      event.currentTarget = node;
      const set = node.listeners.get(event.type);
      if (set) for (const entry of [...set]) if (!entry.capture) entry.fn(event);
    }
    return !event.defaultPrevented;
  }
}

class MiniText extends MiniNode {
  data: string;
  constructor(text: string, doc: MiniDocument) {
    super(3, doc);
    this.data = String(text);
  }
  get nodeValue(): string {
    return this.data;
  }
  set nodeValue(v: string) {
    this.data = String(v);
  }
  override get textContent(): string {
    return this.data;
  }
  override set textContent(v: string) {
    this.data = String(v);
  }
}

class MiniComment extends MiniNode {
  data: string;
  constructor(text: string, doc: MiniDocument) {
    super(8, doc);
    this.data = String(text);
  }
  override get textContent(): string {
    return "";
  }
}

export class MiniElement extends MiniNode {
  tagName: string;
  nodeName: string;
  namespaceURI = "http://www.w3.org/1999/xhtml";
  private attrs = new Map<string, string>();
  style: Record<string, string> & { setProperty(k: string, v: string): void; removeProperty(k: string): void };
  private _value = "";
  checked = false;
  disabled = false;
  files: File[] = [];

  constructor(tag: string, doc: MiniDocument) {
    super(1, doc);
    this.tagName = tag.toUpperCase();
    this.nodeName = this.tagName;
    const styleObj: Record<string, string> = {};
    this.style = Object.assign(styleObj, {
      setProperty(k: string, v: string) {
        styleObj[k] = v;
      },
      removeProperty(k: string) {
        delete styleObj[k];
      },
    });
  }

  [Symbol.for("nodejs.util.inspect.custom")]() {
    return `<${this.tagName.toLowerCase()}>`;
  }
  get options(): MiniElement[] {
    return this.querySelectorAll("option");
  }
  get type(): string {
    return this.attrs.get("type") ?? "";
  }
  set type(v: string) {
    this.attrs.set("type", String(v));
  }
  get value(): string {
    return this._value;
  }
  set value(v: string) {
    this._value = v == null ? "" : String(v);
  }
  get defaultValue(): string {
    return this.attrs.get("value") ?? "";
  }
  set defaultValue(v: string) {
    this.attrs.set("value", String(v));
  }
  get className(): string {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
  }
  get id(): string {
    return this.attrs.get("id") ?? "";
  }
  set id(v: string) {
    this.attrs.set("id", v);
  }
  get dataset(): Record<string, string | undefined> {
    const out: Record<string, string | undefined> = {};
    for (const [k, v] of this.attrs) {
      if (!k.startsWith("data-")) continue;
      const camel = k.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
      out[camel] = v;
    }
    return out;
  }
  get children(): MiniElement[] {
    return this.childNodes.filter((n): n is MiniElement => n instanceof MiniElement);
  }
  get innerHTML(): string {
    return this.textContent;
  }
  set innerHTML(v: string) {
    this.textContent = v;
  }
  setAttribute(name: string, value: string) {
    const k = name.toLowerCase();
    this.attrs.set(k, String(value));
    if (k === "disabled") this.disabled = true;
  }
  setAttributeNS(_ns: string | null, name: string, value: string) {
    this.setAttribute(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name.toLowerCase()) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attrs.has(name.toLowerCase());
  }
  removeAttribute(name: string) {
    const k = name.toLowerCase();
    this.attrs.delete(k);
    if (k === "disabled") this.disabled = false;
  }
  toggleAttribute(name: string, force?: boolean): boolean {
    const has = this.hasAttribute(name);
    const next = force !== undefined ? Boolean(force) : !has;
    if (next) this.setAttribute(name, "");
    else this.removeAttribute(name);
    return next;
  }
  focus() {
    this.ownerDocument.activeElement = this;
  }
  blur() {
    if (this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
  }
  scrollIntoView() {}
  getBoundingClientRect() {
    const w = this.ownerDocument.viewportWidth;
    return { top: 0, left: 0, right: w, bottom: 20, width: w, height: 20, x: 0, y: 0, toJSON() {} };
  }
  getClientRects() {
    return [{ top: 0, left: 0, right: 100, bottom: 20, width: 100, height: 20 }];
  }
  click() {
    if (this.disabled) return;
    flushSync(() => {
      this.dispatchEvent(new MiniEvent("click", { bubbles: true, cancelable: true }));
    });
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => matchOne(this, part.trim()));
  }
  closest(selector: string): MiniElement | null {
    let cur: MiniElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector: string): MiniElement[] {
    const out: MiniElement[] = [];
    const walk = (n: MiniNode) => {
      for (const c of n.childNodes) {
        if (c instanceof MiniElement) {
          if (c.matches(selector)) out.push(c);
          walk(c);
        }
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector: string): MiniElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

function matchOne(el: MiniElement, sel: string): boolean {
  if (!sel) return false;
  const parts = sel.split(/\s+/);
  if (parts.length > 1) {
    const leaf = parts[parts.length - 1]!;
    if (!matchSimple(el, leaf)) return false;
    let cur = el.parentElement;
    let idx = parts.length - 2;
    while (cur && idx >= 0) {
      if (matchSimple(cur, parts[idx]!)) idx--;
      cur = cur.parentElement;
    }
    return idx < 0;
  }
  return matchSimple(el, sel);
}

function matchSimple(el: MiniElement, sel: string): boolean {
  let rest = sel;
  const tag = rest.match(/^[a-zA-Z0-9-]+/);
  if (tag) {
    if (el.tagName !== tag[0].toUpperCase()) return false;
    rest = rest.slice(tag[0].length);
  }
  while (rest.length > 0) {
    const attr = rest.match(/^\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/);
    if (attr) {
      const name = attr[1]!;
      const expected = attr[2] ?? attr[3] ?? attr[4];
      if (!el.hasAttribute(name)) return false;
      if (expected !== undefined && el.getAttribute(name) !== expected) return false;
      rest = rest.slice(attr[0].length);
      continue;
    }
    const cls = rest.match(/^\.([a-zA-Z0-9_-]+)/);
    if (cls) {
      const classes = el.className.split(/\s+/);
      if (!classes.includes(cls[1]!)) return false;
      rest = rest.slice(cls[0].length);
      continue;
    }
    return false;
  }
  return true;
}

class MiniDocument extends MiniNode {
  documentElement: MiniElement;
  head: MiniElement;
  body: MiniElement;
  activeElement: MiniElement | null = null;
  visibilityState: "visible" | "hidden" = "visible";
  viewportWidth = 100;
  defaultView: unknown = null;

  constructor() {
    super(9, null as unknown as MiniDocument);
    this.ownerDocument = this;
    this.documentElement = new MiniElement("html", this);
    this.head = new MiniElement("head", this);
    this.body = new MiniElement("body", this);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }
  createElement(tag: string) {
    return new MiniElement(tag, this);
  }
  createElementNS(_ns: string, tag: string) {
    return new MiniElement(tag, this);
  }
  createTextNode(text: string) {
    return new MiniText(text, this);
  }
  createComment(text: string) {
    return new MiniComment(text, this);
  }
  querySelector(sel: string) {
    return this.documentElement.querySelector(sel);
  }
  querySelectorAll(sel: string) {
    return this.documentElement.querySelectorAll(sel);
  }
}

export function installDom(opts?: { coarsePointer?: boolean; width?: number }) {
  const prev = {
    window: (globalThis as Record<string, unknown>).window,
    document: (globalThis as Record<string, unknown>).document,
    HTMLElement: (globalThis as Record<string, unknown>).HTMLElement,
    Element: (globalThis as Record<string, unknown>).Element,
    Node: (globalThis as Record<string, unknown>).Node,
    Event: (globalThis as Record<string, unknown>).Event,
    MouseEvent: (globalThis as Record<string, unknown>).MouseEvent,
    navigator: Object.getOwnPropertyDescriptor(globalThis, "navigator"),
    matchMedia: (globalThis as Record<string, unknown>).matchMedia,
    getComputedStyle: (globalThis as Record<string, unknown>).getComputedStyle,
    CSS: (globalThis as Record<string, unknown>).CSS,
    HTMLSelectElement: (globalThis as Record<string, unknown>).HTMLSelectElement,
    HTMLFormElement: (globalThis as Record<string, unknown>).HTMLFormElement,
    ResizeObserver: (globalThis as Record<string, unknown>).ResizeObserver,
    requestAnimationFrame: (globalThis as Record<string, unknown>).requestAnimationFrame,
    cancelAnimationFrame: (globalThis as Record<string, unknown>).cancelAnimationFrame,
  };
  const doc = new MiniDocument();
  if (opts?.width !== undefined) doc.viewportWidth = opts.width;
  const winListeners = new Map<string, Set<(...a: unknown[]) => void>>();
  const win = {
    document: doc,
    Event: MiniEvent,
    MouseEvent: MiniEvent,
    HTMLElement: MiniElement,
    Element: MiniElement,
    Node: MiniNode,
    HTMLInputElement: MiniElement,
    HTMLTextAreaElement: MiniElement,
    HTMLSelectElement: MiniElement,
    HTMLFormElement: MiniElement,
    HTMLIFrameElement: class HTMLIFrameElement extends MiniElement {},
    ResizeObserver: class ResizeObserver {
      private cb: (entries: { contentRect: { width: number; height: number } }[]) => void;
      constructor(cb: (entries: { contentRect: { width: number; height: number } }[]) => void) {
        this.cb = cb;
      }
      observe(el: MiniElement) {
        const w = el?.ownerDocument?.viewportWidth ?? 100;
        flushSync(() => this.cb([{ contentRect: { width: w, height: 800 } }]));
      }
      unobserve() {}
      disconnect() {}
    },
    addEventListener(type: string, fn: (...a: unknown[]) => void) {
      let s = winListeners.get(type);
      if (!s) {
        s = new Set();
        winListeners.set(type, s);
      }
      s.add(fn);
    },
    removeEventListener(type: string, fn: (...a: unknown[]) => void) {
      winListeners.get(type)?.delete(fn);
    },
    matchMedia(query: string) {
      const coarse = opts?.coarsePointer ?? false;
      const matches = query.includes("coarse") ? coarse : false;
      return { matches, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
    },
    getComputedStyle() {
      return { getPropertyValue: () => "" };
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    requestAnimationFrame(cb: () => void) {
      return setTimeout(cb, 0);
    },
    cancelAnimationFrame(id: ReturnType<typeof setTimeout>) {
      clearTimeout(id);
    },
    location: { pathname: "/plugins/orchestrator/home/projects", href: "http://127.0.0.1/plugins/orchestrator/home/projects" },
  };
  doc.defaultView = win;
  Object.assign(globalThis, {
    window: win,
    document: doc,
    HTMLElement: MiniElement,
    Element: MiniElement,
    Node: MiniNode,
    HTMLInputElement: MiniElement,
    HTMLTextAreaElement: MiniElement,
    HTMLSelectElement: MiniElement,
    HTMLFormElement: MiniElement,
    HTMLIFrameElement: class HTMLIFrameElement extends MiniElement {},
    ResizeObserver: win.ResizeObserver,
    matchMedia: win.matchMedia,
    getComputedStyle: win.getComputedStyle,
    CSS: { escape: (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "\\$&") },
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
  });

  const roots: Root[] = [];
  const mount = (node: ReactNode) => {
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    roots.push(root);
    flushSync(() => {
      root.render(node);
    });
    return {
      container,
      rerender(next: ReactNode) {
        flushSync(() => {
          root.render(next);
        });
      },
      unmount() {
        flushSync(() => {
          root.unmount();
        });
        if (container.parentNode) container.parentNode.removeChild(container);
      },
    };
  };

  const setInputValue = (el: MiniElement, value: string) => {
    const reactPropsKey = Object.keys(el).find((k) => k.startsWith("__reactProps$"));
    el.value = value;
    const props = reactPropsKey ? (el as unknown as Record<string, { onChange?: (e: unknown) => void }>)[reactPropsKey] : undefined;
    flushSync(() => {
      props?.onChange?.({ target: el, currentTarget: el, preventDefault() {}, stopPropagation() {} });
    });
  };

  const cleanup = async () => {
    for (const r of roots.splice(0)) {
      try {
        flushSync(() => r.unmount());
      } catch {
      }
    }
    await new Promise((r) => setImmediate(r));
    for (const [k, v] of Object.entries(prev)) {
      if (k === "navigator") continue;
      if (v === undefined) delete (globalThis as Record<string, unknown>)[k];
      else (globalThis as Record<string, unknown>)[k] = v;
    }
  };

  return { doc, win, mount, setInputValue, cleanup };
}
