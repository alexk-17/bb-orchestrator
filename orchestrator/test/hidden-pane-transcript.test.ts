import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");

type Any = ComponentType<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const { PaneLayout } = await importTsx<Record<string, Any>>("app/panes.tsx");
const { CosChat } = await importTsx<Record<string, Any>>("app/cos-chat.tsx");
const { ThreadBox } = await importTsx<Record<string, Any>>("app/direct-line.tsx");
const { TooltipProvider } = await importTsx<Record<string, Any>>("app/ui/tooltip.tsx");

const pane = (id: string, view: string) => ({ kind: "pane", id, route: { view, path: [], params: {} } });
const layout = (focus: string) => ({ v: 2, focus, root: { kind: "split", id: "s", dir: "row", sizes: [0.5, 0.5], children: [pane("p-chat", "chat"), pane("p-lead", "projects")] } });
const agents = [{ address: "cos", threadId: "thr-cos" }];

function draw(solo: boolean, focus: string): string {
  const noop = () => {};
  return renderToStaticMarkup(
    h(TooltipProvider!, null,
      h(PaneLayout!, {
        layout: layout(focus),
        solo,
        title: (r: { view: string }) => r.view,
        render: ({ route }: { route: { view: string } }) => (route.view === "chat" ? h(CosChat!, { agents, width: 390 }) : h(ThreadBox!, { threadId: "thr-lead", label: "lead:alpha" })),
        fill: (v: string) => v === "chat",
        onFocus: noop, onClose: noop, onSplit: noop, icon: () => null, onView: noop, onSizes: noop, onDock: noop, canDock: () => true,
      })),
  );
}
const transcripts = (html: string) => [...html.matchAll(/data-stub-thread-chat="([^"]+)"/g)].map((m) => m[1]);

test("solo: only the focused pane draws its transcript; the hidden one holds none", () => {
  assert.deepEqual(transcripts(draw(true, "p-chat")), ["thr-cos"], "the CoS chat shows, the lead's thread in the hidden pane is gone");
  assert.deepEqual(transcripts(draw(true, "p-lead")), ["thr-lead"], "switching panes swaps which transcript is mounted");
  assert.doesNotMatch(draw(true, "p-chat"), /data-thread-box/, "the hidden ThreadBox drops its box and stick-bottom with it");
});

test("desktop, both panes drawn: both transcripts stay mounted", () => {
  assert.deepEqual(transcripts(draw(false, "p-chat")).sort(), ["thr-cos", "thr-lead"]);
});

test("a transcript outside any pane still draws", () => {
  assert.match(renderToStaticMarkup(h(CosChat!, { agents, width: 390 })), /data-stub-thread-chat="thr-cos"/);
});
