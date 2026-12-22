import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright-core";
import { cleanTsx, importTsx, stubSdkApp } from "../test/tsx-render.ts";
import * as sdkApp from "../test/sdk-app-stub.ts";
import type { FactorySnapshot } from "./contract.ts";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = join(ROOT, "shots");
const ORIGIN = "http://factory-shots.test";

function bbPage(): { dir: string; head: string } {
  for (const bin of (process.env.PATH ?? "").split(delimiter).map((d) => join(d, "bb"))) {
    if (!existsSync(bin)) continue;
    for (let d = dirname(realpathSync(bin)); d !== dirname(d); d = dirname(d)) {
      const index = join(d, "app", "dist", "index.html");
      if (!existsSync(index)) continue;
      const links = readFileSync(index, "utf8").match(/<link[^>]*rel="stylesheet"[^>]*>/g) ?? [];
      if (links.length) return { dir: join(d, "app", "dist"), head: links.join("") };
    }
  }
  throw new Error("no bb CLI with its app build on PATH");
}

async function shot(browser: Awaited<ReturnType<typeof chromium.launch>>, name: string, markup: string, css: string, bb: { dir: string; head: string }, dark: boolean) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: dark ? "dark" : "light" });
  const page = await ctx.newPage();
  const html = `<!doctype html><html class="bb-app-shell-root${dark ? " dark" : ""}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${bb.head}<style>${css}</style></head><body class="bb-app-shell" data-bb-plugin="orchestrator" data-orch=""><main>${markup}</main></body></html>`;
  await ctx.route(`${ORIGIN}/**`, (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/") return r.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    return path.startsWith("/assets/") && existsSync(join(bb.dir, path)) ? r.fulfill({ path: join(bb.dir, path) }) : r.abort();
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>("[data-factory]");
    if (el) { el.style.height = "auto"; el.style.overflow = "visible"; }
    for (let node: HTMLElement | null = el; node; node = node.parentElement) { node.style.height = "auto"; node.style.maxHeight = "none"; node.style.overflow = "visible"; }
    document.documentElement.style.height = "auto";
    document.documentElement.style.overflow = "visible";
    for (const node of document.querySelectorAll<HTMLElement>("[data-factory] *")) {
      if (node.style.maxHeight === "" && getComputedStyle(node).maxHeight !== "none" && getComputedStyle(node).overflowY === "auto") { node.style.maxHeight = "none"; node.style.overflow = "visible"; }
    }
  });
  await page.screenshot({ path: join(OUT, name), fullPage: true });
  await ctx.close();
  console.log(name);
}

async function firstShot(browser: Awaited<ReturnType<typeof chromium.launch>>, name: string, markup: string, css: string, bb: { dir: string; head: string }, dark: boolean) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: dark ? "dark" : "light" });
  const page = await ctx.newPage();
  const html = `<!doctype html><html class="bb-app-shell-root${dark ? " dark" : ""}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${bb.head}<style>${css}</style></head><body class="bb-app-shell" data-bb-plugin="orchestrator" data-orch=""><main>${markup}</main></body></html>`;
  await ctx.route(`${ORIGIN}/**`, (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/") return r.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    return path.startsWith("/assets/") && existsSync(join(bb.dir, path)) ? r.fulfill({ path: join(bb.dir, path) }) : r.abort();
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(OUT, name), fullPage: false });
  await ctx.close();
  console.log(name);
}

async function poolShot(browser: Awaited<ReturnType<typeof chromium.launch>>, name: string, markup: string, css: string, bb: { dir: string; head: string }, dark: boolean) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1200 }, colorScheme: dark ? "dark" : "light" });
  const page = await ctx.newPage();
  const html = `<!doctype html><html class="bb-app-shell-root${dark ? " dark" : ""}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${bb.head}<style>${css}</style></head><body class="bb-app-shell" data-bb-plugin="orchestrator" data-orch=""><main>${markup}</main></body></html>`;
  await ctx.route(`${ORIGIN}/**`, (r) => {
    const path = new URL(r.request().url()).pathname;
    if (path === "/") return r.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    return path.startsWith("/assets/") && existsSync(join(bb.dir, path)) ? r.fulfill({ path: join(bb.dir, path) }) : r.abort();
  });
  await page.goto(`${ORIGIN}/`);
  await page.evaluate(() => document.fonts.ready);
  await page.locator('[data-factory-panel="Worktree pool"]').screenshot({ path: join(OUT, name) });
  await ctx.close();
  console.log(name);
}

function fixtureSnapshot(filled: boolean): FactorySnapshot {
  const takenAt = Date.now();
  const thr = (s: string) => ["thr", s].join("_");
  const slot = (n: number, state: string, extra: Record<string, unknown> = {}) => ({
    slot: n, status: state === "working" ? "leased" : state === "idle" ? "available" : state === "stale" ? "leased" : "quarantined",
    state, holder: "lead:demo-app", branch: "feature/sample-branch", leasedAt: (takenAt - 3600_000) / 1000,
    quarantined: state === "quarantined", reason: state === "quarantined" ? "demo: admin link broken" : null,
    path: `/srv/pools/${n}/demo-app`, activityAt: takenAt - 300_000, sizeBytes: 2 * 2 ** 30, sizeAt: takenAt - 600_000,
    large: false, checkout: true, project: n <= 4 ? "demo-app" : null,
    procCpuPct: 12.5, procRssKb: 512 * 1024, procCount: 3,
    topProcesses: [{ name: "node", cpuPct: 9 }, { name: "worker", cpuPct: 3.5 }], ancestorThreads: [thr("demo1")],
    ...extra,
  });
  return {
    takenAt,
    refreshMinutes: 5,
    hostId: "demo-host",
    hostName: "Demo host",
    disk: { ok: true, data: { mounts: [
      { filesystem: "demo-root", size: "100G", used: "40G", avail: "60G", percent: 40, mount: "/" },
      { filesystem: "demo-data", size: "1T", used: "500G", avail: "500G", percent: 50, mount: "/srv" },
    ], tmpInodes: { filesystem: "demo-tmp", usedI: "1000", availI: "9000", percent: 10, mount: "/tmp" } } },
    cpu: { ok: true, data: { busyPct: 25, idlePct: 70, iowaitPct: 5, load1: 1.2, load5: 1.4, load15: 1.1, cores: 8 } },
    memory: { ok: true, data: { memTotalKb: 16 * 1048576, memAvailableKb: 8 * 1048576, swapTotalKb: 0, swapFreeKb: 0, swapPct: 0, swapPagesPerSec: 0 } },
    pool: filled ? { ok: true, data: { total: 6, available: 1, leased: 4, quarantined: 1, updatedAt: takenAt - 60_000, slots: [
      slot(3, "working"), slot(4, "stale"), slot(5, "idle", { holder: null, branch: null, procCpuPct: null, procRssKb: null, procCount: 0, topProcesses: [], project: null }),
      slot(6, "quarantined", { project: null }), slot(7, "working", { checkout: false, sizeBytes: null, sizeAt: null, project: null }),
      slot(8, "stale"),
    ] } } : { ok: false, reason: "pool dir not configured" },
    docker: { ok: true, data: { containers: [
      { name: "demo-app-slot01", image: "demo/app:1", state: "running", status: "Up 2 hours (healthy)" },
      { name: "stack-alpha-slot03", image: "demo/stack:2", state: "running", status: "Up 3 hours (healthy)" },
      { name: "cache-slot02", image: "demo/cache:1", state: "created", status: "Created" },
    ] } },
    preview: filled ? { ok: true, data: {
      branch: ["bb/stack-alpha-slot03-thr", "demoxyz"].join("_"), servingSha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      baseSha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", readAt: new Date(takenAt - 600_000).toISOString(), members: [4242],
      verified: false, healthConfigured: false, liveSha: null, rowsState: "unknown", rowsSignalAt: null,
      preparing: ["stack-beta-slot04"], preparingCount: 1, frozen: [{ at: new Date(takenAt - 3600_000).toISOString(), label: "stack-alpha-slot03 FROZEN tip aaaaaaaaaaaa on dev bbbbbbbbbbbb: #4242 dddddddddddd" }],
      latestRunDir: "slot03-run", latestRunAt: takenAt - 3600_000,
    } } : { ok: false, reason: "mega dir not configured" },
    qaQueue: filled ? { ok: true, data: {
      queued: [{ wrapper: "w001", pr: "4242", sha: "dddddddddddddddddddddddddddddddddddddddd", lane: "lane501" }],
      running: [{ lane: "lane501", pr: "4242", sha: "ddddddddddd", startedAt: "10:15Z" }],
      results: [{ time: "10:21Z", pr: "4242", sha: "", outcome: "pass" }],
      lastLaunched: { pr: "4242", lane: "lane501", time: "10:15Z" },
      queueUpdatedAt: takenAt - 60_000,
    } } : { ok: false, reason: "qa receipt dir not configured" },
    threads: { ok: true, data: { groups: [{ lead: "lead:demo-app", project: "demo-app", active: 1, idle: 1, error: 0, total: 2, threads: [
      { address: "thread:demo-app:1", role: "thread", status: "active", project: "demo-app", threadId: thr("demo1") },
      { address: "thread:demo-app:2", role: "thread", status: "idle", project: "demo-app", threadId: thr("demo2") },
    ] }] } },
    alarms: { ok: true, data: { alarms: [{ id: "a-demo", level: "ok", at: takenAt - 600_000, text: "disk 40%; mem 50%" }] } },
  };
}

async function main() {
  const data = fixtureSnapshot(true);
  const empty = fixtureSnapshot(false);
  const unavailable: FactorySnapshot = {
    ...data,
    docker: { ok: false, reason: "docker not found (ENOENT)" },
    preview: { ok: false, reason: "serving identity receipt not found (ENOENT)" },
  };
  stubSdkApp("test/sdk-app-stub.ts");
  Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });
  const { FactorySnapshotView } = await importTsx<typeof import("./app.tsx")>("factory/app.tsx");
  const { Look } = await importTsx<typeof import("../app/ui.tsx")>("app/ui.tsx");
  const css = readFileSync(join(ROOT, "dist", "app.css"), "utf8");
  const bb = bbPage();
  mkdirSync(OUT, { recursive: true });
  const render = (snapshot: FactorySnapshot, loading: boolean, selectedSlot?: number) => renderToStaticMarkup(h("div", null, h(Look), h(FactorySnapshotView, { data: snapshot, loading, onRefresh: () => {}, selectedSlot: selectedSlot ?? null })));
  const browser = await chromium.launch({ args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
  try {
    await shot(browser, "factory-light.png", render(data, false), css, bb, false);
    await shot(browser, "factory-dark.png", render(data, false), css, bb, true);
    await shot(browser, "factory-unavailable.png", render(unavailable, false), css, bb, false);
    await shot(browser, "factory-refreshing.png", render(data, true), css, bb, false);
    await firstShot(browser, "factory-first-light.png", render(data, false), css, bb, false);
    await firstShot(browser, "factory-first-dark.png", render(data, false), css, bb, true);
    const workingSlot = data.pool.ok ? data.pool.data.slots.find((s) => s.state === "working")?.slot : undefined;
    await shot(browser, "factory-pool-hover.png", render(data, false, workingSlot), css, bb, false);
    await poolShot(browser, "factory-pool-light.png", render(data, false), css, bb, false);
    await poolShot(browser, "factory-pool-dark.png", render(data, false), css, bb, true);
    const { DesktopProjects } = await importTsx<typeof import("../app/desktop-projects.tsx")>("app/desktop-projects.tsx");
    const { desktopCss } = await importTsx<typeof import("../app/desktop-projects.tsx")>("app/desktop-projects.tsx");
    const fixtureProject = {
      slug: "demo-app", priority: "normal", heldAt: null, archivedAt: null, mode: "active",
      lead: { address: "lead:demo-app", threadId: ["thr", "leadfm"].join("_"), status: "idle", mon: null },
      threads: 5, openPlans: 0,
      status: { by: "lead:fjord-mobile", goal: "Ship the mobile refresh", steps: [{ title: "Plan", state: "done" }, { title: "Build", state: "current" }, { title: "Ship", state: "next" }], waitingOn: { kind: "none", ref: null, label: null }, waits: [], blockers: [], updatedAt: data.takenAt - 3 * 3600_000 },
      monType: null,
      summary: { motion: "moving", threads: { working: 2, total: 5 }, leadWorking: false, needsYou: { count: 0, id: null, title: null, question: null, since: null }, waits: [], blockers: [], statusOutOfDate: false, done: null, last: { text: "Two threads building tests", at: data.takenAt - 60_000 }, leadIdleSince: data.takenAt - 600_000 },
      prs: [],
    };
    const projectsMarkup = (dark: boolean) => renderToStaticMarkup(h("div", null,
      h(Look),
      h("style", null, desktopCss),
      h(DesktopProjects, {
        projects: [fixtureProject], queue: [], reviews: [], now: data.takenAt, cos: "CoS",
        after() {}, openProject() {}, picked: null, onPick() {},
        poolInitial: data.pool.ok ? { slots: data.pool.data.slots, takenAt: data.takenAt } : undefined,
      } as never),
    ));
    await shot(browser, "projects-pool-light.png", projectsMarkup(false), css, bb, false);
    await shot(browser, "projects-pool-dark.png", projectsMarkup(true), css, bb, true);
    const expandedMarkup = renderToStaticMarkup(h("div", null,
      h(Look), h("style", null, desktopCss),
      h(DesktopProjects, {
        projects: [fixtureProject], queue: [], reviews: [], now: data.takenAt, cos: "CoS", after() {}, openProject() {}, picked: null, onPick() {},
        expandOnOpen: "demo-app",
        poolInitial: data.pool.ok ? { slots: data.pool.data.slots, takenAt: data.takenAt } : undefined,
      } as never),
    ));
    await shot(browser, "projects-slot-light.png", expandedMarkup, css, bb, false);
    await shot(browser, "projects-slot-dark.png", expandedMarkup, css, bb, true);
    await shot(browser, "upstream-empty-light.png", render(empty, false), css, bb, false);
    await shot(browser, "upstream-empty-dark.png", render(empty, false), css, bb, true);
    await shot(browser, "upstream-filled-light.png", render(data, false), css, bb, false);
    await shot(browser, "upstream-filled-dark.png", render(data, false), css, bb, true);
  } finally {
    await browser.close();
    cleanTsx();
  }
}

await main();
