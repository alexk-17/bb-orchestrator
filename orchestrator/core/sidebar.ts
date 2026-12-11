// `bb orchestrator setup sidebar`: the sidebar layout the orchestrator is built for. Every change goes through bb's own
// CLI (settings, thread-list prefs, thread pin); the module only reads the current value first so a second run changes nothing.

import { execFile } from "node:child_process";
import { EngineError } from "./model.ts";

/** Runs one bb CLI call and returns its stdout; rejects when bb exits non-zero. */
export type BbRun = (args: string[]) => Promise<string>;

/**
 * bb's CLI as a BbRun, pointed at `serverUrl`: the bb this plugin runs in (`bb.server.loopbackBaseUrl`). The plugin
 * process's own environment may name no server, or another one, and the CLI's default is the live app's address.
 * 2026-11-18: run in an isolated bb, setup sidebar reached the live app (127.0.0.1:38886) instead.
 */
export function cliRun(bin: string, serverUrl: string, env: NodeJS.ProcessEnv = process.env): BbRun {
  return (args) =>
    new Promise((resolve, reject) =>
      execFile(bin, args, { env: { ...env, BB_SERVER_URL: serverUrl }, timeout: 60_000, maxBuffer: 8 << 20 }, (err, stdout, stderr) =>
        err ? reject(new EngineError("invalid", `bb ${args.join(" ")}: ${stderr || err.message}`.slice(0, 400))) : resolve(stdout),
      ),
    );
}

export const SECTION_ORDER = ["pinned", "projects", "threads"];

export async function setupSidebar(run: BbRun, pinThreads: { label: string; threadId: string }[]): Promise<string[]> {
  const lines: string[] = [];
  const report = (changed: boolean, what: string) => lines.push(changed ? `set: ${what}` : `already set: ${what}`);
  const json = async (args: string[]) => JSON.parse(await run([...args, "--json"]));

  const settings = await json(["settings", "show"]);
  const exp = settings?.experiments?.threadRowMetadata === true;
  if (!exp) await run(["settings", "experiment", "threadRowMetadata", "true"]);
  report(!exp, "experiment threadRowMetadata = true");

  const prefs = await json(["thread-list", "prefs", "list"]);
  if (prefs.showRowMetadata !== true) await run(["thread-list", "prefs", "set", "showRowMetadata", "true"]);
  report(prefs.showRowMetadata !== true, "showRowMetadata = true");

  const order = JSON.stringify(prefs.sectionOrder) === JSON.stringify(SECTION_ORDER);
  if (!order) await run(["thread-list", "prefs", "set", "sectionOrder", JSON.stringify(SECTION_ORDER)]);
  report(!order, `sectionOrder = ${SECTION_ORDER.join(", ")}`);

  if (pinThreads.length) {
    const rows: { id: string; pinnedAt?: string | null }[] = await json(["thread", "list", ...pinThreads.flatMap((t) => ["--thread", t.threadId])]);
    for (const t of pinThreads) {
      const pinned = !!rows.find((r) => r.id === t.threadId)?.pinnedAt;
      if (!pinned) await run(["thread", "pin", t.threadId]);
      report(!pinned, `${t.label} thread ${t.threadId} pinned`);
    }
  }
  return lines;
}

/** bb's pin calls as a move uses them. `reorderPinned` answers bb's pinned list in sidebar order. */
export type PinApi = {
  pinnedAt(threadId: string): Promise<unknown>;
  pin(threadId: string): Promise<unknown>;
  unpin(threadId: string): Promise<unknown>;
  reorderPinned(threadId: string, previousThreadId: string | null, nextThreadId: string | null): Promise<{ id: string }[]>;
};

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Pins `to` where `from` sits in the sidebar's Pinned section, then unpins `from`; `fromPinnedAt` is `from`'s pin as read
 * before the move. Null when `from` wasn't pinned. Never rejects: what it couldn't do is in the sentence it returns.
 */
export async function carryPin(api: PinApi, from: string, fromPinnedAt: unknown, to: string): Promise<string | null> {
  if (typeof fromPinnedAt !== "number") return null;
  try {
    const already = await api.pinnedAt(to).catch(() => null);
    let where = "";
    if (typeof already !== "number") {
      await api.pin(to);
      where = await pinAfter(api, from, to).then(
        () => " in its place",
        (e: unknown) => `, but not in ${from}'s place: ${why(e)}`,
      );
    }
    const left = await api.unpin(from).then(
      () => "",
      (e: unknown) => `; ${from} is still pinned: ${why(e)}`,
    );
    return `${to} is pinned${where}${left}.`;
  } catch (e) {
    return `${to} is not pinned: ${why(e)}; ${from} keeps its pin.`;
  }
}

/**
 * bb keys a reorder between the two neighbours it is given, and with one left out the key can land past, or equal, the pin
 * beyond the other. Placing `to` before `from` first makes bb answer the order with `from`'s real next neighbour after it.
 */
async function pinAfter(api: PinApi, from: string, to: string): Promise<void> {
  const list = await api.reorderPinned(to, null, from);
  const i = list.findIndex((t) => t.id === from);
  if (i < 0) throw new Error(`${from} is not in bb's pinned order`);
  await api.reorderPinned(to, from, list[i + 1]?.id ?? null);
}
