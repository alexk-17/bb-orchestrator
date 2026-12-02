import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import plugin from "../server.ts";
import { Engine } from "../core/engine.ts";
import { pathwaysDecisionKey } from "../core/pathways.ts";
import { WRITES, pathwaysViewSchema } from "../contract.ts";

const scratchRoot = join(import.meta.dirname, ".scratch");
mkdirSync(scratchRoot, { recursive: true });
const scratch = mkdtempSync(join(scratchRoot, "pathways-decision-route-"));
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  rmSync(scratch, { recursive: true, force: true });
});

type Route = (c: unknown) => Promise<Response>;

const linearIssue = (id: string) => ({
  identifier: id,
  title: id === "MAP-1" ? "Vendor map" : "Pick the status vendor",
  url: `https://linear.app/test/issue/${id}`,
  description: id === "MAP-1" ? "" : "## Question\nWhich vendor supplies status?\n## Options\n- Statuspage — hosted, paid\n- Instatus\n## Acceptance criteria\nDecided.",
  updatedAt: "2026-11-30T12:00:00.000Z",
  state: { type: "unstarted", name: "Todo" },
  priority: 2,
  estimate: 1,
  assignee: null,
  labels: { nodes: [{ name: id === "MAP-1" ? "wayfinder:map" : "wayfinder:research" }] },
  parent: id === "MAP-1" ? null : { identifier: "MAP-1" },
  attachments: { nodes: [] },
  relations: { nodes: [] },
  inverseRelations: { nodes: [] },
});

async function harness() {
  const root = mkdtempSync(join(scratch, "h-"));
  const file = join(root, "data.db");
  const raw = new DatabaseSync(file);
  const engine = new Engine(raw as never, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror: () => {}, changed: () => {}, log: () => {} }, { batchInbox: false });
  engine.register("T-cos", "cos", null);
  engine.register("T-lead", "lead", "otter");
  engine.setStatus("T-lead", "idle");
  const record = join(root, "projects", "otter", "project.json");
  mkdirSync(join(root, "projects", "otter"), { recursive: true });
  const link = (linearProjectId: string) => writeFileSync(record, JSON.stringify({ slug: "otter", linearProjectId, linearMapIssue: "MAP-1" }));
  link("proj-vendors");

  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string; variables?: { id?: string } };
    if (body.query?.includes("project(id:")) {
      return new Response(JSON.stringify({ data: { project: { issues: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [
        { identifier: "MAP-1", parent: null, labels: { nodes: [{ name: "wayfinder:map" }] } },
        { identifier: "R-1", parent: { identifier: "MAP-1" }, labels: { nodes: [{ name: "wayfinder:research" }] } },
      ] } } } }), { status: 200 });
    }
    return new Response(JSON.stringify({ data: { issue: linearIssue(body.variables?.id ?? "MAP-1") } }), { status: 200 });
  }) as typeof fetch;

  const rpc: Record<string, (input: unknown) => Promise<unknown>> = {};
  const routes = new Map<string, Route>();
  const noop: any = new Proxy(function () {}, { get: (_t, k) => (k === "then" ? undefined : noop), apply: () => noop });
  const bb: any = new Proxy(
    {},
    {
      get(_t, k) {
        if (k === "pluginId") return "orchestrator";
        if (k === "settings")
          return {
            define: (schema: Record<string, { default: unknown }>) => {
              const v: any = Object.fromEntries(Object.entries(schema).map(([key, d]) => [key, d.default]));
              Object.assign(v, { batchInbox: false, stateDir: join(root, "state"), projectsDir: join(root, "projects"), memoryConfig: "", prPollMinutes: 0, dreamsEnabled: false, cloudConfigPath: join(root, "no-cloud.json"), linearApiKey: "lin_api_test" });
              return { get: async () => v, onChange: () => {} };
            },
          };
        if (k === "storage") return { database: () => Object.assign(raw, { name: file }), kv: noop };
        if (k === "rpc") return { register: (_c: unknown, handlers: typeof rpc) => Object.assign(rpc, handlers) };
        if (k === "http") return { route: (method: string, path: string, h: Route) => routes.set(`${method} ${path}`, h) };
        if (k === "server") return { loopbackBaseUrl: "http://127.0.0.1:9", experimental_appUrl: null };
        return noop;
      },
    },
  );
  await plugin(bb);
  const post = async (body: unknown) => {
    const origin = "http://127.0.0.1:9";
    const headers: Record<string, string> = { origin, "sec-fetch-site": "same-origin" };
    const route = routes.get(`POST ${WRITES.pathwaysDecision}`);
    assert.ok(route, "the plugin serves the decision write");
    const c = {
      req: { url: `${origin}/api/v1/plugins/orchestrator/http${WRITES.pathwaysDecision}`, header: (n: string) => headers[n.toLowerCase()], json: async () => body },
      json: (b: unknown, status = 200) => new Response(JSON.stringify(b), { status }),
    };
    return (await (await route(c)).json()) as { ok: boolean; result?: unknown; error?: { kind: string; message: string } };
  };

  const read = await rpc.pathways!({ slug: "otter", refresh: true });
  const view = pathwaysViewSchema.parse(read);
  assert.ok(view.map?.ahead?.some((r) => r.kind === "decision" && r.ticketId === "R-1"), "R-1 is a decision row");
  assert.doesNotMatch(JSON.stringify((read as { map: { ahead: unknown } }).map.ahead), /"draft"/, "no row hands the page a draft to file in bulk");
  const draft = view.map?.tickets.find((t) => t.identifier === "R-1")?.decisionDraft;
  assert.ok(draft, "R-1 opens the single-ticket decision editor");
  const body = { slug: "otter", ticketId: "R-1", question: draft.question, options: draft.options };
  const filed = () => engine.decisionByRequestKey("lead:otter", pathwaysDecisionKey("R-1", draft.question));
  return { engine, link, post, body, filed };
}

test("a decision filed from an open Pathways map is refused once the project is linked to another Linear project", async () => {
  const { link, post, body, filed } = await harness();

  link("proj-billing");
  const refused = await post(body);
  assert.equal(refused.ok, false, "a map read from the old Linear project files a card on the current project's lead");
  assert.equal(refused.error?.kind, "conflict");
  assert.equal(filed(), null);

  link("proj-vendors");
  const accepted = await post(body);
  assert.equal(accepted.ok, true, accepted.error?.message);
  assert.equal(filed()?.id, accepted.result);
});

test("the draft offers the options the ticket records, and the write refuses a ticket that got a waiting card after Pathways loaded", async () => {
  const { engine, post, body, filed } = await harness();
  assert.deepEqual(body.options, [{ label: "Statuspage", detail: "hosted, paid" }, { label: "Instatus", detail: "" }]);

  const lead = engine.agentByAddress("lead:otter")!;
  const manual = engine.ask(lead, { title: "Status vendor", question: "Statuspage or Instatus?", context: "Ticket: https://linear.app/test/issue/R-1", options: [{ label: "Statuspage" }, { label: "Instatus" }] });
  const refused = await post(body);
  assert.equal(refused.ok, false, "a second card for R-1 while the lead's card waits");
  assert.equal(refused.error?.kind, "conflict");
  assert.match(refused.error?.message ?? "", new RegExp(manual.id));
  assert.equal(filed(), null);
  assert.deepEqual(engine.projectDecisions("otter").map((d) => d.id), [manual.id]);
});
