import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const { OwnerActionCode, openAcceptedOwnerLink } = await importTsx<typeof import("../app/owner-actions.tsx")>("app/owner-actions.tsx");

test("link navigation waits for acceptance and closes the blank tab on a conflict", async () => {
  const url = "https://example.com/preview";
  for (const canReserve of [true, false]) {
    for (const ok of [true, false]) {
      const calls: string[] = [];
      let accept!: (result: { ok: boolean }) => void;
      const response = new Promise<{ ok: boolean }>((resolve) => { accept = resolve; });
      const tab = {
        opener: {},
        closed: false,
        close: () => calls.push("close"),
        location: { replace: (destination: string) => calls.push("tab " + destination) },
      };
      const activation = openAcceptedOwnerLink(url, () => response, (destination) => { calls.push("bb " + destination); }, () => {
        calls.push("reserve");
        return canReserve ? tab as unknown as Window : null;
      });
      assert.deepEqual([...calls], ["reserve"]);
      if (canReserve) assert.equal(tab.opener, null);
      accept({ ok });
      await activation;
      const result = ok ? [(canReserve ? "tab " : "bb ") + url] : canReserve ? ["close"] : [];
      assert.deepEqual(calls, ["reserve", ...result]);
    }
  }
});

test("the command block renders every character as escaped text", () => {
  const command = " printf '%s' '<sample>& café \\ proof' ";
  const props = { command, copied: false, onCopy: () => {} };
  for (const interactive of [true, false]) {
    const html = renderToStaticMarkup(h(OwnerActionCode, { ...props, interactive }));
    assert.match(html, /whitespace-pre-wrap/);
    assert.equal(html.match(/<code[^>]*>(.*?)<\/code>/)?.[1], " printf &#x27;%s&#x27; &#x27;&lt;sample&gt;&amp; café \\ proof&#x27; ");
  }
});
