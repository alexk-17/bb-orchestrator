import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { flushSync } from "react-dom";
import { installDom } from "./mini-dom.ts";
import { importTsx, cleanTsx, stubSdkApp } from "./tsx-render.ts";
import { stubComposers } from "./sdk-app-stub.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const { ScopeEditor } = await importTsx<typeof import("../app/scope-proposal.tsx")>("app/scope-proposal.tsx");
const proposal = { project: "Example", choices: ["Baseline", "Candidate"], cases: 80 };

test("the button appends a reviewable draft to the matching composer only", t => {
  const dom = installDom();
  t.after(() => { dom.cleanup(); stubComposers.length = 0; });
  const calls: unknown[] = [];
  stubComposers.push(
    { scope: { kind: "thread", threadId: "other" } },
    { scope: { kind: "queued-message", threadId: "this" } },
    { scope: { kind: "thread", threadId: "this" }, insert: (...args: unknown[]) => calls.push(...args), focus: () => calls.push("focus") },
  );
  const view = dom.mount(h(ScopeEditor, { proposal, threadId: "this" }));
  assert.equal(calls.length, 0);
  const button = view.container.querySelector("[data-scope-draft]");
  assert.ok(button);
  flushSync(() => button.click());
  assert.match(String(calls[0]), /160 total/);
  assert.deepEqual(calls.slice(1), [{ at: "end", block: true }, "focus"]);
  stubComposers.push({ scope: { kind: "thread", threadId: "this" } });
  view.rerender(h(ScopeEditor, { proposal, threadId: "this" }));
  assert.equal(view.container.querySelector("[data-scope-draft]"), null);
});
