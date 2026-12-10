import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h, useState } from "react";
import { flushSync } from "react-dom";
import { WRITES, type Card, type NeedsYou } from "../contract.ts";
import { actions, beginAction } from "../app/action-cache.ts";
import { useActionQuery } from "../app/action-query.ts";
import { PaneContext } from "../app/key-state.ts";
import { gate } from "../app/store.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";
import { installDom } from "./mini-dom.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const sdkApp = await import("./sdk-app-stub.ts");
Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });

const { CardView, cardActions } = await importTsx<typeof import("../app/needs-you.tsx")>("app/needs-you.tsx");
const { CosReplyBox } = await importTsx<typeof import("../app/alerts.tsx")>("app/alerts.tsx");

function sampleCard(rev = 2): Card {
  return {
    id: "ask-phone",
    rev,
    project: "alpha",
    asker: "lead:alpha",
    origin: "lead:alpha",
    title: "Pick an option",
    question: "Pick an option",
    context: "",
    options: [{ id: "1", label: "Proceed", detail: "", recommended: true }],
    allowText: true,
    askedAt: "2026-12-10T10:00:00.000Z",
    escalated: false,
    merge: false,
    deferredUntil: null,
    deferred: false,
    returnedAt: null,
    blocks: [],
    prs: [],
  };
}

test("a failed answer on the phone keeps its typed draft and its input", async (t) => {
  const dom = installDom({ coarsePointer: true });
  let finish!: (response: Response) => void;
  t.mock.method(globalThis, "fetch", () => new Promise<Response>((resolve) => { finish = resolve; }));
  try {
    const arming = { isArmed: () => true, check: () => true };
    const act = cardActions(arming, () => {});
    const card = sampleCard(2);
    const draw = (c = card, pane = "projects") =>
      h(PaneContext.Provider, { value: pane }, h(CardView, { card: c, list: "cards", presets: [], isArmed: true, act, mon: null }));

    const view = dom.mount(draw());
    const openOther = view.container.querySelector("[data-other-open]");
    assert.ok(openOther, "phone CardView starts with Other button");
    openOther.click();

    const textarea = view.container.querySelector("[data-note]");
    assert.ok(textarea, "Other opens the textarea");
    dom.setInputValue(textarea, "Meeting note on phone");

    const sendBtn = view.container.querySelector("[data-note-send]");
    assert.ok(sendBtn, "Send button present");
    sendBtn.click();

    // Re-render while write is in flight: CardView collapses to Sent and unmounts the textarea.
    view.rerender(draw());
    assert.match(view.container.textContent, /Sent/);
    assert.equal(Boolean(view.container.querySelector("[data-note]")), false);

    // Fail the write, then re-render CardView: draft and Other input must restore in the same pane & rev.
    finish(Response.json({ ok: false, error: { message: "Offline" } }));
    await new Promise((r) => setTimeout(r, 0));
    view.rerender(draw());

    const restored = view.container.querySelector("[data-note]");
    assert.ok(restored, "Other input must stay open after failure");
    assert.equal(restored.value, "Meeting note on phone");
    assert.match(view.container.textContent, /Retry/);

    // Different pane or revision does not inherit the draft.
    view.rerender(draw(sampleCard(3), "projects"));
    const rev3 = view.container.querySelector("[data-note]");
    assert.equal(Boolean(rev3), false, "new revision must not inherit old revision Other open state");
    assert.doesNotMatch(view.container.textContent, /Retry/);
  } finally {
    gate.lock = null;
    gate.error = null;
    await dom.cleanup();
  }
});

test("a retry doesn't discard edits or attachments added after the failure (even across unmount/remount)", async (t) => {
  const dom = installDom();
  const revoked: string[] = [];
  let urlSeq = 0;
  t.mock.method(URL, "createObjectURL", () => `blob:test-${++urlSeq}`);
  t.mock.method(URL, "revokeObjectURL", (u: string) => { revoked.push(u); });
  const prevFileReader = (globalThis as Record<string, unknown>).FileReader;
  (globalThis as Record<string, unknown>).FileReader = class {
    result = "data:image/png;base64,AA==";
    onload: (() => void) | null = null;
    readAsDataURL() {
      queueMicrotask(() => this.onload?.());
    }
  };

  let attempt = 0;
  let finishWrite!: (res: Response) => void;
  const sentBodies: unknown[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init?: RequestInit) => {
    if (String(url).includes(WRITES.cosImage)) {
      return Promise.resolve(Response.json({ ok: true, result: `img-${++attempt}` }));
    }
    sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
    return new Promise<Response>((resolve) => { finishWrite = resolve; });
  });

  try {
    const about = "alarm:retry-unmount";
    const draw = () => h(CosReplyBox, { about, cosTitle: "CoS", after() {} });
    const view = dom.mount(draw());

    const field = view.container.querySelector("[data-reply-text]")!;
    dom.setInputValue(field, "Original");

    // Attach first image via hidden file input.
    const fileInput = view.container.querySelector('input[type="file"]')!;
    const file1 = new File(["a"], "one.png", { type: "image/png" });
    const inputPropsKey = Object.keys(fileInput).find((k) => k.startsWith("__reactProps$"))!;
    flushSync(() => {
      (fileInput as unknown as Record<string, { onChange?: (e: unknown) => void }>)[inputPropsKey]?.onChange?.({
        target: { files: [file1], value: "" },
      });
    });
    assert.equal(view.container.querySelectorAll("img").length, 1);

    // Click Reply: collapses to Sent while in flight.
    view.container.querySelector(`[data-reply-send="${about}"]`)!.click();
    assert.match(view.container.textContent, /Sent/);

    // Switch away to another alert while in flight (unmounts CosReplyBox!), then write fails.
    view.unmount();
    await new Promise((r) => setTimeout(r, 10));
    finishWrite(Response.json({ ok: false, error: { message: "Network down" } }));
    await new Promise((r) => setTimeout(r, 10));

    // Return to Alert A: fresh CosReplyBox mounts with Original + img1 + Retry.
    const remounted = dom.mount(draw());
    const liveField = remounted.container.querySelector("[data-reply-text]")!;
    assert.equal(liveField.value, "Original");
    assert.equal(remounted.container.querySelectorAll("img").length, 1);

    // Edit text and attach a second image before clicking Retry.
    dom.setInputValue(liveField, "Original plus");
    const fileInput2 = remounted.container.querySelector('input[type="file"]')!;
    const file2 = new File(["b"], "two.png", { type: "image/png" });
    const inputPropsKey2 = Object.keys(fileInput2).find((k) => k.startsWith("__reactProps$"))!;
    flushSync(() => {
      (fileInput2 as unknown as Record<string, { onChange?: (e: unknown) => void }>)[inputPropsKey2]?.onChange?.({
        target: { files: [file2], value: "" },
      });
    });
    assert.equal(remounted.container.querySelectorAll("img").length, 2);

    // Click Retry and resolve ok: true.
    const retryBtn = remounted.container.querySelectorAll("button").find((b) => b.textContent.trim() === "Retry")!;
    assert.ok(retryBtn, "Retry button rendered");
    retryBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    finishWrite(Response.json({ ok: true, result: { id: "m-1", threadId: "t-cos" } }));
    await new Promise((r) => setTimeout(r, 10));

    // Release settle hold and re-render live mounted box.
    gate.lock = null;
    remounted.rerender(draw());

    const afterField = remounted.container.querySelector("[data-reply-text]")!;
    assert.equal(afterField.value, " plus", "Retry must keep edits added after failure on the live remounted box");
    assert.equal(remounted.container.querySelectorAll("img").length, 1, "Retry must keep the second attachment and drop only the sent one");
    assert.deepEqual(revoked, ["blob:test-1"], "only the sent attachment URL is revoked");
  } finally {
    (globalThis as Record<string, unknown>).FileReader = prevFileReader;
    gate.lock = null;
    gate.error = null;
    await dom.cleanup();
  }
});

test("finished action patches are released once useActionQuery is disabled", async () => {
  const dom = installDom();
  try {
    let setEnabled!: (v: boolean) => void;
    function Harness() {
      const [enabled, set] = useState(true);
      setEnabled = set;
      useActionQuery(
        "projects",
        { data: [], isFetching: false, error: null, refetch: async () => {} },
        actions.projects,
        enabled,
      );
      return h("div", null, String(enabled));
    }
    const view = dom.mount(h(Harness));
    const action = beginAction(WRITES.answer, { id: "ask-disable", rev: 2 })!;
    actions.complete(action, 3);
    assert.equal(actions.affects("projects"), true);

    flushSync(() => setEnabled(false));
    assert.equal(actions.affects("projects"), false, "disabling useActionQuery releases finished patches");

    const next = beginAction(WRITES.answer, { id: "ask-after", rev: 0 })!;
    try {
      assert.equal(next.reads.has("projects"), false, "disabled query is not targeted by subsequent actions");
    } finally {
      actions.cancel(next);
    }
    view.unmount();
  } finally {
    await dom.cleanup();
  }
});
