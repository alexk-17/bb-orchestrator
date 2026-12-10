import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { Engine } from "../core/engine.ts";
import { ownerActions } from "../core/owner-actions.ts";
import { after, test } from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";

stubSdkApp("test/sdk-app-stub.ts");
after(cleanTsx);
const { OwnerActionList, OwnerActionRow, OwnerActionCode, openAcceptedOwnerLink } = await importTsx<typeof import("../app/owner-actions.tsx")>("app/owner-actions.tsx");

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

test("malformed action details and dates survive a sweep and render as plain text beside healthy rows", () => {
  const db = new DatabaseSync(":memory:");
  const e = new Engine(db, { now: Date.now, deliver: async () => ({ delivery: "sent" }), mirror() {}, changed() {}, log() {} });
  for (const [id, action] of [["broken", "{invalid"], ["obsolete", '{"kind":"interactive"}'], ["healthy", '{"kind":"link","url":"https://example.org/"}']]) {
    db.prepare("INSERT INTO owner_actions(id,project,key,title,actor,updated,requested_at,due_at,action,upgrade_recheck) VALUES (?,'demo',?,?,'owner',1,1,1,?,1)").run(id, id, id, action);
  }
  db.exec("UPDATE owner_actions SET requested_at=9e18, due_at=9e18 WHERE id='broken'");
  e.tick();
  e.tick();
  assert.deepEqual(e.items(30).filter(i => i.kind === "message").map(i => i.ref).sort(), ["broken", "healthy", "obsolete"]);
  const actions = ownerActions(db);
  const html = renderToStaticMarkup(h(OwnerActionList, { actions, check: () => true, isArmed: () => true, refetch() {} }));
  assert.equal(html.match(/Action details unavailable/g)?.length, 2);
  const open = renderToStaticMarkup(h(OwnerActionRow, { step: true, row: actions.find(a => a.id === "broken")!, now: 1, moved() {}, check: () => true, isArmed: () => true, refetch() {} }));
  assert.match(open, /Deadline unavailable/, "the due date shows once the action is open");
  assert.equal(html.match(/I’ll do it/g)?.length, 1);
  assert.match(html, /healthy/);
});

test("the action reply aligns with the content column and centers a single line at both target sizes", () => {
  const row = { id: "a", project: "demo", key: "preview", title: "Preview", url: null, state: "requested", actor: "owner", note: "", rev: 1, updated: 1 } as const;
  const html = renderToStaticMarkup(h(OwnerActionRow, { step: true, row, now: 1, moved() {}, check: () => true, isArmed: () => true, refetch() {} }));
  assert.match(readFileSync(new URL("../app/owner-actions.tsx", import.meta.url), "utf8"), /<div className="pb-2 pl-6" onFocus=[^\n]*\n\s*<OwnerReply /, "an open row's reply sits in the content column");
  const field = html.match(/<textarea[^>]*class="([^"]+)"/)?.[1]?.split(" ") ?? [];
  for (const token of ["leading-[22px]", "min-h-8", "py-1", "placeholder-shown:h-auto", "[@media(pointer:coarse)]:min-h-11", "[@media(pointer:coarse)]:py-2.5"]) {
    assert.ok(field.includes(token), token);
  }
});
