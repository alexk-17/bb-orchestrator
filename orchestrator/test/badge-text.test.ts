// Badge words sit optically centred only when their text is in a span trimmed to cap height; a bare text run can't be trimmed.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { cleanTsx, importTsx } from "./tsx-render.ts";
after(cleanTsx);

test("a badge puts each run of bare text in one trimmed span and leaves elements alone", async () => {
  const { Badge } = await importTsx<typeof import("../app/ui/badge.tsx")>("app/ui/badge.tsx");
  const html = renderToStaticMarkup(h(Badge, null, h("span", { className: "dot" }), 3, " new"));
  assert.match(html, /\[&amp;&gt;span\]:\[text-box:trim-both_cap_alphabetic\]/, "the badge trims its span children to cap height");
  assert.match(html, /\[&amp;&gt;span\]:overflow-x-clip \[&amp;&gt;span\]:overflow-y-visible/, "a truncating span keeps its descenders once its box is trimmed");
  assert.match(html, /<span class="dot"><\/span><span>3 new<\/span><\/span>$/, "the count and its word stay one run in one span, after the dot");
  assert.doesNotMatch(html, /pt-\[2px\]/, "no one-sided padding: the trimmed text centres itself");
  const child = renderToStaticMarkup(h(Badge, { asChild: true }, h("a", { href: "#x" }, "open")));
  assert.match(child, /^<a [^>]*href="#x"[^>]*>open<\/a>$/, "asChild passes its element through unwrapped");
});
