import type { Decision, Opt } from "./model.ts";
import { PR_URL_RE } from "./open-prs.ts";
import { askContextWithoutTimeout } from "./rules.ts";

/** How far back a change note can cover a card. */
export const MOOT_WINDOW_MS = 24 * 3_600_000;
/** How many content words a card and a note must share. */
export const MOOT_MIN_SHARED = 2;

// Words that say what kind of work it is, not which work: every card has some.
const STOP = new Set(
  (
    "the and for with that this then than into from your you can are was were has have had not but all any our its it's should would could will " +
    "make made now one two get got let lets use new also only just more less what when which who how why yes off out per via onto over under " +
    "start thread threads review reviews read-only codex posting nothing plan build fix fixes dev open merge merged prs small release files view"
  ).split(" "),
);

/** A text's content words: lower case, 3+ characters, versions and PR numbers kept whole. */
export function contentWords(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[a-z0-9][a-z0-9./-]*[a-z0-9]/g) ?? []).filter((w) => w.length >= 3 && !STOP.has(w)));
}

/** The words two texts share, in the first one's order. */
export function sharedWords(a: string, b: string): string[] {
  const bw = contentWords(b);
  return [...contentWords(a)].filter((w) => bw.has(w));
}
const labelOf = (o: Opt) => o.label.replace(/\s*\(recommended\)\s*$/i, "").trim();
const mergeOption = (o: Opt) => /^(?:merge(?: (?:it|now|the pr))?|(?:do not|don't) merge|wait|hold|skip)$/i.test(labelOf(o)) && !o.detail?.trim();

const reviewOption = (o: Opt) => /^(?:approve|request changes|wait|hold|skip)$/i.test(labelOf(o)) && !o.detail?.trim();

export function openPrDependency(d: Decision, projectRepo: () => string | null = () => null): string | null {
  const o = d.orchestrator;
  if ((d.state !== "open" && d.state !== "asked") || o.at_level === "lead" || o.scope || o.scoping_done ||
    o.owner_blocker || o.rule_proposal || o.board_review || d.merged.length) return null;
  const { request: r, ask } = d;
  const [block, ...extra] = r.blocks ?? [];
  if (block?.kind !== "pr" || block.note?.trim() || extra.length) return null;
  const url = block.url.trim().replace(/\/+$/, "");
  if (!PR_URL_RE.test(url)) return null;
  const repoUrl = url.replace(/\/pull\/\d+$/, "");
  const repo = url.split("/").slice(3, 5).join("/");
  const number = url.split("/").at(-1)!;
  const action = /^(?:approve|review)\b/i.test(r.question) ? "review" : "merge";
  const target = new RegExp(`^(?:${action === "review" ? "approve|review" : "merge"}) (?:pr )?(.+?)(?: now)?[?]$`, "i");
  const namesTarget = (title: string, question: string) => {
    const values = [title, question].map((s) => target.exec(s.replaceAll("`", "").trim())?.[1]?.toLowerCase());
    const qualified = [`${repo.toLowerCase()} #${number}`, `${repo.toLowerCase()}#${number}`];
    if (!values.every((value) => value === url.toLowerCase() || value === `#${number}` || (value && qualified.includes(value)))) return false;
    const remote = projectRepo()?.toLowerCase();
    if (values.includes(`#${number}`) && remote !== repoUrl.toLowerCase()) return false;
    if (values.includes(url.toLowerCase())) return true;
    if (values.some((value) => value && qualified.includes(value))) {
      const host = (value: string) => value.split("/")[2];
      return !!remote && host(repoUrl.toLowerCase()) === host(remote);
    }
    return remote === repoUrl.toLowerCase();
  };
  if (!namesTarget(r.title, r.question) || (ask && !namesTarget(ask.title, ask.question))) return null;
  const shownContext = askContextWithoutTimeout(d);
  if (d.kind !== "question" || r.context?.trim() || shownContext?.trim() || (o.action === "merge" && action !== "merge")) return null;
  const fits = action === "merge" ? mergeOption : reviewOption;
  const affirmative = action === "merge" ? /^merge\b/i : /^(?:approve|request changes)$/i;
  const depends = (options: Opt[]) => options.every(fits) && options.some((option) => affirmative.test(labelOf(option)));
  return depends(r.options) && (!ask || depends(ask.options)) ? url : null;
}
