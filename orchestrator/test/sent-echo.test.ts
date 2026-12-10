import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { createElement as h, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx, stubSdkApp } from "./tsx-render.ts";

after(cleanTsx);
stubSdkApp("test/sdk-app-stub.ts");

type Any = ComponentType<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Out = { ok: true; result?: unknown } | { ok: false; kind: string; message: string };
const dl = await importTsx<Record<string, unknown>>("app/direct-line.tsx");
const SentEcho = dl.SentEcho as Any;
const echoSending = dl.echoSending as (slug: string, text: string) => number;
const echoResult = dl.echoResult as (slug: string, send: number, text: string, out: Out | null, restore?: boolean) => void;
const echoDrop = dl.echoDrop as (slug: string) => void;
type View = { end: boolean; rows: { key: string; text: string }[] };
const echoLook = dl.echoLook as (known: Set<string> | null, owed: number, view: View, text: string) => { known: Set<string> | null; arrived: boolean };
const hasDraft = dl.hasDraft as (key: string) => boolean;
const echoIn = dl.echoIn as (entry: string, text: string) => boolean;
const view = (...texts: string[]): View => ({ end: true, rows: texts.map((text, i) => ({ key: `k${i}`, text })) });
const echoShows = dl.echoShows as (e: unknown, listed: { state: string } | null, view: "thread" | "log") => boolean;

const lead = { status: "running", threadId: "thr-lead" };
const project = (slug: string, messages: { id: string; state: string; text: string; at: number }[] = [], l: unknown = lead) =>
  ({ slug, lead: l, direct: { messages } });
const draw = (p: unknown) => renderToStaticMarkup(h(SentEcho, { project: p, cos: "CoS" }));
const hidden = (html: string) => /^<div[^>]*\shidden=""/.test(html);
// the element structure alone: a send may change text and attributes, never add or remove an element
const shape = (html: string) => html.replace(/>[^<]*</g, "><").replace(/\s[\w-]+="[^"]*"/g, "");

test("the echo is always mounted: before any send it is there, hidden, with the same elements a send fills in", () => {
  const idle = draw(project("idle"));
  assert.ok(hidden(idle), "nothing sent: nothing shows");
  echoSending("shape", "hello lead");
  const sending = draw(project("shape"));
  assert.ok(!hidden(sending), "the message shows the moment Send is pressed");
  assert.equal(shape(sending), shape(idle), "a send changes only text and attributes, so it costs no restyle of bb's page");
});

test("sending…, then queued, then the log's own word; gone once the message is closed", () => {
  const n = echoSending("alpha", "ship it");
  assert.match(draw(project("alpha")), /ship it[\s\S]*sending…/);
  echoResult("alpha", n, "ship it", { ok: true, result: "m1" });
  assert.match(draw(project("alpha")), /queued/, "accepted but not in the page's read yet");
  assert.match(draw(project("alpha", [{ id: "m1", state: "delivered", text: "ship it", at: 1 }])), /delivered/);
  assert.ok(hidden(draw(project("alpha", [{ id: "m1", state: "closed", text: "ship it", at: 1 }]))), "acked: the transcript has it");
});

test("with no live thread, the log lists the message itself, so the echo steps aside as soon as it is listed", () => {
  const n = echoSending("logonly", "note");
  echoResult("logonly", n, "note", { ok: true, result: "m2" });
  assert.ok(hidden(draw(project("logonly", [{ id: "m2", state: "queued", text: "note", at: 1 }], null))), "never a second copy");
});

test("a failed send says so and keeps the words on screen", () => {
  const n = echoSending("beta", "keep these words");
  echoResult("beta", n, "keep these words", { ok: false, kind: "other", message: "server said no" });
  const html = draw(project("beta"));
  assert.ok(!hidden(html));
  assert.match(html, /keep these words/);
  assert.match(html, /not sent: server said no/);
});

test("a stale outcome never overwrites a newer send's echo", () => {
  const first = echoSending("gamma", "first");
  echoSending("gamma", "second");
  echoResult("gamma", first, "first", { ok: false, kind: "other", message: "late failure" });
  const html = draw(project("gamma"));
  assert.match(html, /second[\s\S]*sending…/);
  assert.doesNotMatch(html, /late failure/);
});

test("⌘K's send opens the sheet at once, marks the lead's replies seen only once the message is through, and a failure puts the words back", () => {
  const src = readFileSync("app/tell-lead.tsx", "utf8");
  const send = src.slice(src.indexOf("const sendLead"), src.indexOf("const sendCos"));
  assert.ok(send.indexOf("onTalk(slug, false)") >= 0 && send.indexOf("onTalk(slug, false)") < send.indexOf("write("), "the sheet opens with the POST in flight, not after it returns");
  assert.doesNotMatch(send, /markSeen\(/, "markSeen is a locked write: before the message it would lock it out, after it the message's lock refuses it");
  const after = send.slice(send.indexOf("write("));
  assert.match(after, /\.then\(\(res\) => \{[\s\S]*if \(res\?\.ok && p\) void markSeenAfterSend\(p, after\)/, "the replies the owner had are still marked seen, after a send that went through");
  assert.match(send, /const sent = echoSending\(slug, text\)/);
  assert.match(send, /echoResult\(slug, sent, text, res, true\)/, "restore: the typed words survive a failed send");
});

test("the read mark after a send neither waits for the page's write lock nor takes it, so it is never lost and never refuses a message", async () => {
  const markSeen = dl.markSeen as (p: unknown, refetch: () => void) => void;
  const markSeenAfterSend = dl.markSeenAfterSend as (p: unknown, refetch: () => void) => Promise<void>;
  const real = globalThis.fetch;
  const posts: string[] = [];
  const answer: (() => void)[] = [];
  globalThis.fetch = ((url: string | URL | Request) => {
    posts.push(String(url));
    return new Promise<Response>((res) => answer.push(() => res(new Response(JSON.stringify({ ok: true }), { status: 200 }))));
  }) as typeof fetch;
  const unread = { slug: "seen", direct: { messages: [{ id: "m1", unread: true, answeredAt: 42 }] } };
  let refetched = 0;
  try {
    const mark = markSeenAfterSend(unread, () => refetched++);
    markSeen(unread, () => {});
    assert.equal(posts.length, 2, "a locked write right after the mark still goes out: the mark took no lock");
    void markSeenAfterSend(unread, () => refetched++);
    assert.equal(posts.length, 3, "with a locked write in flight the mark still goes out: it doesn't wait for the lock");
    assert.ok(posts.every((u) => u.endsWith("/projects/message-seen")));
    for (const a of answer.splice(0)) a();
    await mark;
    assert.ok(refetched >= 1, "a mark that went through refreshes the page, so the unread dot clears");
  } finally {
    for (const a of answer.splice(0)) a();
    globalThis.fetch = real;
  }
});

test("an entry holds the sent words as the transcript draws them, markdown marks and spacing aside", () => {
  assert.equal(echoIn("you: ship it", "ship it"), true);
  assert.equal(echoIn("Please ship it now", "Please **ship** it `now`"), true, "the rendered entry has no ** or backticks");
  assert.equal(echoIn("Please ship it now", "Please\n\nship it   now"), true, "line breaks render as spaces");
  assert.equal(echoIn("lead: ok", "ship it"), false);
  assert.equal(echoIn("anything", "   "), false);
});

test("the echo stays until the real entry is there, never beside it", () => {
  const e = (x: object = {}) => ({ send: 1, text: "t", id: "m1", failed: null, arrived: false, known: null, owed: 0, ...x });
  assert.equal(echoShows(e({ id: null }), null, "thread"), true, "sending");
  assert.equal(echoShows(e(), { state: "queued" }, "thread"), true, "queued: the lead's session has not read it, so the transcript lacks it");
  assert.equal(echoShows(e(), { state: "delivered" }, "thread"), true, "delivered, until the transcript match (or the grace) says it is there");
  assert.equal(echoShows(e({ arrived: true }), { state: "delivered" }, "thread"), false);
  assert.equal(echoShows(e(), { state: "closed" }, "thread"), false);
  assert.equal(echoShows(e(), { state: "queued" }, "log"), false, "the log lists it itself");
  assert.equal(echoShows(e({ id: null, failed: "no" }), null, "log"), true, "a failure keeps its words wherever it is");
  assert.equal(echoShows(null, null, "thread"), false);
});

test("only the docked sheet's composer echoes: a send elsewhere never leaves an echo for the sheet to show later", () => {
  const rail = readFileSync("app/projects-rail.tsx", "utf8");
  assert.equal((rail.match(/<SentEcho /g) ?? []).length, 1);
  const echoing: string[] = [];
  for (const f of readdirSync("app").filter((f) => f.endsWith(".tsx"))) {
    const src = readFileSync(`app/${f}`, "utf8");
    for (const m of src.matchAll(/<Composer\b/g)) {
      const el = src.slice(m.index, src.indexOf("/>", m.index));
      if (/\secho(?![\w-])(?!=\{false\})/.test(el)) echoing.push(f);
    }
  }
  assert.deepEqual(echoing, ["projects-rail.tsx"], "the docked sheet's Composer, and no other, opts in");
});

test("the sent words are found in a long entry, and however long the transcript is", () => {
  const history = Array.from({ length: 30 }, (_, i) => `An earlier exchange about the release plan, number ${i}.`);
  let look = echoLook(null, 0, view(...history), "ship it");
  look = echoLook(look.known, 0, view(...history, "you: ship it"), "ship it");
  assert.equal(look.arrived, true, "the new entry at the bottom of a long transcript counts");
  const long = "Please ship the release once CI is green, then tell me which checks were flaky and why they were.";
  assert.equal(echoIn(`you: ${long.slice(0, 80)}…`, long), true, "a long message the transcript cuts short still counts");
});

test("a failed ⌘K send keeps its words and its failure after the sheet closed mid-send", () => {
  const n = echoSending("delta", "fix the deploy");
  echoDrop("delta");
  assert.ok(hidden(draw(project("delta"))), "closing the sheet drops a pending echo");
  assert.equal(hasDraft("delta"), false);
  echoResult("delta", n, "fix the deploy", { ok: false, kind: "other", message: "timed out" }, true);
  assert.equal(hasDraft("delta"), true, "the words are back in the lead's draft");
  const html = draw(project("delta"));
  assert.ok(!hidden(html), "reopening the sheet shows the failure");
  assert.match(html, /fix the deploy[\s\S]*not sent: timed out/);
  echoDrop("delta");
  assert.match(draw(project("delta")), /not sent: timed out/, "a failure stays until the next send");
  echoSending("delta", "again");
  assert.doesNotMatch(draw(project("delta")), /timed out/);
});

test("a send that closed with the sheet and went through leaves nothing behind", () => {
  const n = echoSending("epsilon", "ok then");
  echoDrop("epsilon");
  echoResult("epsilon", n, "ok then", { ok: true, result: "m9" }, true);
  assert.ok(hidden(draw(project("epsilon"))));
  assert.equal(hasDraft("epsilon"), false);
});

test("an old copy of the words coming into view is not the new entry", () => {
  const old = view("The alpha lead's own thread.", "you: ship it", "lead: done");
  let look = echoLook(null, 0, { end: false, rows: [] }, "ship it");
  assert.deepEqual(look, { known: null, arrived: false }, "no baseline while the history is loading");
  look = echoLook(null, 0, { end: false, rows: old.rows.slice(0, 1) }, "ship it");
  assert.equal(look.known, null, "nor while the window sits above the end: the old copy below it isn't drawn yet");
  look = echoLook(look.known, 0, old, "ship it");
  assert.equal(look.arrived, false, "the old copy is in the baseline");
  assert.equal(echoLook(look.known, 0, { end: false, rows: [{ key: "up", text: "you: ship it" }] }, "ship it").arrived, false, "an old row scrolled into view higher up isn't looked at");
  assert.equal(echoLook(look.known, 0, view("you: ship it", "lead: done"), "ship it").arrived, false, "the same rows again, the window moved: no arrival");
  assert.equal(echoLook(look.known, 0, { end: true, rows: [...old.rows, { key: "new", text: "you: ship it" }] }, "ship it").arrived, true);
  const src = readFileSync("app/direct-line.tsx", "utf8");
  const body = src.slice(src.indexOf("export function SentEcho"), src.indexOf("const RESEND"));
  assert.match(body, /echoLook\(cur\.known, cur\.owed, transcriptView\(box\)/);
  assert.match(body, /if \(!watching \|\| !accepted/, "and only once the server took the message: it can't be in the transcript before");
  const tv = src.slice(src.indexOf("function transcriptView"), src.indexOf("// the transcript normally replaces the echo"));
  assert.match(tv, /last\.hasAttribute\("data-timeline-window-spacer"\)\) return \{ end: false/, "an end spacer means the last rows aren't drawn");
  assert.match(tv, /getAttribute\("data-timeline-window-key"\)/, "rows are told apart by the timeline's own keys");
});

test("the same words sent twice: the first send's entry landing doesn't clear the second's echo", () => {
  echoSending("theta", "go");
  const second = echoSending("theta", "go");
  assert.match(draw(project("theta")), /sending…/);
  const base = view("lead: earlier");
  let look = echoLook(null, 1, base, "go");
  look = echoLook(look.known, 1, { end: true, rows: [...base.rows, { key: "n1", text: "you: go" }] }, "go");
  assert.equal(look.arrived, false, "one entry: the first send's");
  look = echoLook(look.known, 1, { end: true, rows: [...base.rows, { key: "n1", text: "you: go" }, { key: "n2", text: "you: go" }] }, "go");
  assert.equal(look.arrived, true, "the second entry is this send's");
  const src = readFileSync("app/direct-line.tsx", "utf8");
  assert.match(src, /const owed = prev && !prev\.arrived && !prev\.failed && echoNorm\(prev\.text\) === echoNorm\(text\) \? prev\.owed \+ 1 : 0;/);
  assert.ok(second > 0);
});

test("a failure shows even when an old copy already passed for the arrival", () => {
  assert.equal(echoShows({ send: 1, text: "t", id: null, failed: "no", arrived: true, known: new Set(), owed: 0 }, null, "thread"), true);
  const n = echoSending("zeta", "ship it");
  echoResult("zeta", n, "ship it", { ok: false, kind: "other", message: "refused" });
  assert.match(draw(project("zeta")), /not sent: refused/);
});

test("each send has its own echo: an earlier identical send's outcome never settles a later one", () => {
  const first = echoSending("eta", "go");
  const second = echoSending("eta", "go");
  echoResult("eta", first, "go", { ok: true, result: "m1" });
  const html = draw(project("eta", [{ id: "m1", state: "closed", text: "go", at: 1 }]));
  assert.ok(!hidden(html), "the second send is still on its way");
  assert.match(html, /sending…/);
  echoResult("eta", second, "go", { ok: true, result: "m2" });
  assert.match(draw(project("eta")), /queued/);
});

test("a double press or a held Enter sends once: the guards read the live write lock and skip key repeats", () => {
  const dlSrc = readFileSync("app/direct-line.tsx", "utf8");
  const send = dlSrc.slice(dlSrc.indexOf("const send = async"), dlSrc.indexOf("const left = MAX"));
  assert.match(send, /if \(unavailable \|\| busy \|\| gate\.lock \|\|/, "the busy prop lags a render behind the lock");
  const composer = dlSrc.slice(dlSrc.indexOf("export function Composer"));
  assert.equal((composer.match(/if \(!e\.repeat\) void send\(\)/g) ?? []).length, 2, "both fields ignore a held key");
  const tl = readFileSync("app/tell-lead.tsx", "utf8");
  assert.match(tl, /if \(!target \|\| !trimmed \|\| busy \|\| gate\.lock\) return;/);
  assert.match(tl, /if \(!e\.repeat\) submit\(\)/);
});
