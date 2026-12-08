import assert from "node:assert/strict";
import { after, test } from "node:test";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as sdkApp from "./sdk-app-stub.ts";
import { ownerQueue, projectReviews } from "../app/owner-queue.ts";
import type { Deliverables, Projects } from "../contract.ts";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");

test("the lead acknowledgement separates the timing from the note", async () => {
  const { Trail } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
  const entry = {
    id: "reply-1",
    at: 1000,
    text: "Please reserve the library.",
    delivery: "delivered",
    ackAt: 2000,
    note: "Booking confirmed.",
    next: null,
    steer: false,
    copied: false,
  };
  const markup = renderToStaticMarkup(createElement(Trail, { entry, now: entry.ackAt }));
  assert.ok(markup.includes("after you sent it\u3000Booking confirmed."), markup);
});

test("Projects keeps reply and option controls on a common right edge at both pointer sizes", async () => {
  const { OwnerReply } = await importTsx<typeof import("../app/owner-reply.tsx")>("app/owner-reply.tsx");
  const props = {
    label: "Reply", value: "", setValue() {}, maxLength: 4000, disabled: false, armed: true,
    send() {}, actions: createElement("button", null, "Other action"),
  };
  for (const sendLast of [false, true]) {
    const html = renderToStaticMarkup(createElement(OwnerReply, { ...props, sendLast }));
    const labels = Array.from(html.matchAll(/<button[^>]*>([^<]+)<\/button>/g), m => m[1]);
    assert.deepEqual(labels, sendLast ? ["Other action", "Send"] : ["Send", "Other action"]);
  }
  const source = readFileSync(new URL("../app/move-projects.tsx", import.meta.url), "utf8");
  assert.match(source, /<OwnerReply\s[^>]*?label="Reply to the status ask"[\s\S]*?\bsendLast\b/);
  const buttons = source.match(/<div className="move-buttons">\s*\{canSend([\s\S]*?)<\/div>/)?.[1] ?? "";
  assert.match(buttons, /variant=\{o === options\[0\] \? "default" : "outline"\}/);
  assert.doesNotMatch(source, /\.move-buttons[^{]*\{[^}]*\border\s*:/);
  assert.match(source, /\.move-row>\.move-actions\{[^}]*align-items:flex-end/);
  assert.match(source, /\.move-buttons,[^{]+\{[^}]*justify-content:flex-end/);
  assert.match(source, /\.move-list \[data-slot=button\]\{[^}]*min-height:28px/);
  assert.match(source, /@media\(pointer:coarse\)[^\n]*\bbutton\b[^{}]*\{min-height:44px/);
});

test("Projects keeps coarse-pointer reply fields at 16px to avoid focus zoom", () => {
  const source = readFileSync(new URL("../app/move-projects.tsx", import.meta.url), "utf8");
  assert.match(source, /@media\(pointer:fine\)\{\.move-row>\.move-actions>\.owner-reply textarea,\.move-body>\.k-composer textarea\{font-size:14px\}\}/);
  assert.match(source, /@media\(pointer:coarse\)[^\n]*\.move-list :is\(input,textarea\)\{font-size:16px\}/);
});

test("reviews without an active row render in Other asks and do not increase the Needs you count", async (t) => {
  Object.assign(globalThis, { __bbPluginRuntime: { pluginSdkApp: sdkApp } });
  t.after(() => { Reflect.deleteProperty(globalThis, "__bbPluginRuntime"); });
  const { MoveProjects } = await importTsx<typeof import("../app/move-projects.tsx")>("app/move-projects.tsx");
  const archived: Projects[number] = {
    slug: "past", archivedAt: 1, priority: "normal", heldAt: null, lead: null, threads: 0, openPlans: 0, status: null, monType: null,
  };
  const proofs: Deliverables = [null, archived.slug].map((project, index) => ({
    project, id: `review-${index}`, title: `Review ${index}`, lead: "cos", leadMon: null, state: "review", summary: "",
    rev: 1, createdAt: 1, updatedAt: 2, revisions: [], feedback: [], withdrawn: null, next: null,
  }));
  const html = renderToStaticMarkup(createElement(MoveProjects, {
    projects: [archived], reviews: projectReviews(proofs), queue: ownerQueue(undefined), now: 2, cos: "CoS",
    picked: null, after() {}, openProject() {}, onPick() {},
  }));
  assert.match(html, /0 need you · 0 projects/);
  const section = html.match(/<h2>Your move · Other asks<\/h2>([\s\S]*?)<\/section>/)?.[1] ?? "";
  for (const proof of proofs) assert.ok(section.includes(`data-card="${proof.id}"`), proof.title);
});
