import type { Decision, Opt, Rule } from "./model.ts";

const LOCAL_PLAN_WORDS = new Set(
  ("a all an and another as at both by do each first for from in no not of on one only or the then this three to two with without " +
    "analyze analysis begin build case cases check checks code compare comparison describe design details diff discuss docs documentation " +
    "codex done draft error errors evidence failure failures file files findings fix fixture fixtures goal go hold inspect inspection investigate " +
    "investigation investigations issue issues large local locally log logs medium model notes patch plan proceed read readme regression regressions report " +
    "reproduce reproduction results review run sandbox size sketch skip small source start steps summarize test tests testing thread threads title " +
    "trace unit verify wait work worktree yes").split(" "),
);
const NEGATIVE_CHOICE = /\b(?:no|not|never|neither|nor|without|avoid|refrain|skip|decline|refuse|reject|withhold|hold|wait|stop|defer|postpone|delay|cancel|pause|private|unpublished)\b|n['’]t\b/i;
const PLAN_RULE_LIMIT = /\b(?:only|except|unless|if|when(?:ever)?|for|limited|subject to|provided|where|until|before|after|excluding|restricted|but|never|not)\b/i;
const PLAN_RULE_GRANT = /^(?:(?:thread[ -]start )?plan cards? from (?:any|all) leads?|all (?:thread[ -]start )?plans?(?: cards?)?)\s*[:—–-]\s*(?:(?:the )?(?:cos|chief of staff) (?:settles them with|uses)|settle(?: them)? with|use) the go option(?:; ([\p{L}\p{M} .'-]+) doesn['’]t approve thread starts)?[.]?$/iu;
const PLAN_GO = /^(?:go|yes|start|begin|proceed|run)\b/i;
const DETAIL_QUALIFIER = /\b(?:only|except|unless|instead)\b/i;
const CONTEXT_CHOICE = /^(?:yes|ok|approve|go(?: ahead)?|proceed|continue|do it|agree|accept|follow|use it)[.!]?$/i;
const CONTEXT_REFERENCE = /\b(?:recommend\w*|(?:this|that|the) (?:approach|option|plan|proposal|suggestion|method|strategy)|as (?:described|proposed|listed|written)|above|in context)\b/i;

export const TIMEOUT_PLAN_SOURCE = "settled by rule on timeout";

export function broadTimeoutPlanRule(rule: Rule, owner: string): boolean {
  if (rule.project !== null || rule.kinds.length !== 1 || rule.kinds[0] !== "plan" || rule.match || PLAN_RULE_LIMIT.test(rule.text)) return false;
  const grant = PLAN_RULE_GRANT.exec(rule.text);
  if (!grant) return false;
  const subject = grant[1]?.toLowerCase();
  return !subject || subject === "the owner" || subject === owner.toLowerCase();
}

export function timeoutPlanTextSafe(...fields: string[]): boolean {
  const text = fields.join("\n").toLowerCase();
  return /^[a-z0-9\s.,:;?!-]*$/.test(text) &&
    (text.match(/[a-z0-9]+/g) ?? []).every((word) => /^\d+$/.test(word) || LOCAL_PLAN_WORDS.has(word));
}

function textFields(value: unknown): string[] {
  if (typeof value === "string") return [value];
  return value && typeof value === "object" ? Object.values(value).flatMap(textFields) : [];
}

export function timeoutPlanGo(d: Decision): Opt | null {
  const o = d.orchestrator;
  const p = o.plan;
  if (d.kind !== "plan" || o.action || o.scope || o.scoping_done || o.owner_blocker || !p) return null;
  if (d.request.by.role !== "lead" || d.request.by.address !== o.origin || o.asker !== o.origin) return null;
  if (!Number.isInteger(p.threads) || p.threads < 1 || p.threads > 10) return null;
  const r = d.request;
  const go = r.options.find((opt) => opt.id === p.go && opt.go === true);
  if (!go || r.options.filter((opt) => opt.go).length !== 1) return null;
  if (!PLAN_GO.test(go.label) || NEGATIVE_CHOICE.test(go.label) || NEGATIVE_CHOICE.test(go.detail)) return null;
  const blocks = r.blocks ?? [];
  if (blocks.some((b) => b.kind === "login" || b.kind === "command")) return null;
  return timeoutPlanTextSafe(r.title, r.question, r.context,
    ...r.options.flatMap((option) => [option.label, option.detail]), ...textFields(blocks)) ? go : null;
}

/** What a rule matches: who asks, the words its title and question must hold, and the option that is its answer. */
export interface RuleMatch {
  /** Addresses whose cards it covers (the card's origin or asker); a trailing * matches a prefix ("thread:alpha:*"). */
  from: string[];
  /** Every one must appear as a word in the card's title or question; a trailing * matches a word's start ("recreat*"). */
  words: string[];
  /** None may appear anywhere on the card (title, question, context, any option). */
  without: string[];
  /** The card's dedupe key must start with this, when set. */
  key_prefix: string | null;
  /** The answer: the one option whose label holds all these words. No such option, or two: no match. */
  option: string[];
  /**
   * The stop words this rule lets through, each in one field only: those that stood in that field on one of its
   * evidence cards the owner answered ("billed" in an option's detail). Never in the label of the option it picks. Set by the engine from the evidence, never
   * by the CoS. Absent on a rule made before 2026-11-16's whole-card check: nothing is let through.
   */
  allow?: Allowed[];
}

/** Where on a card a word stands. Options count as one field each for labels and details, whichever option it is. */
export type Field = "title" | "question" | "context" | "label" | "detail";
export interface Allowed {
  word: string;
  field: Field;
}

/** The words in each field of what the asker wrote. */
export function fieldWords(d: Decision): Record<Field, string[]> {
  return cardFieldWords(d.request);
}

function cardFieldWords(r: Pick<Decision["request"], "title" | "question" | "context" | "options">): Record<Field, string[]> {
  return {
    title: words(r.title),
    question: words(r.question),
    context: words(r.context ?? ""),
    label: words(r.options.map((o) => o.label).join(" ")),
    detail: words(r.options.map((o) => o.detail ?? "").join(" ")),
  };
}

const FIELDS: Field[] = ["title", "question", "context", "label", "detail"];

/** The stop words the owner saw in a field of an evidence card and answered anyway: each passes in that field only. */
export function allowFrom(evidence: readonly Decision[]): Allowed[] {
  const each = evidence.map((d) => {
    const original = fieldWords(d);
    const shown = cardFieldWords(d.ask ?? d.request);
    return Object.fromEntries(FIELDS.map((field) => [field, original[field].filter((word) => shown[field].includes(word))])) as Record<Field, string[]>;
  });
  return NEVER_WORDS.filter((w) => !NEVER_EXEMPT.includes(w)).flatMap((word) => FIELDS
    .filter((field) => each.some((fields) => hit(fields[field], word)))
    .map((field) => ({ word, field })));
}

/**
 * Words that keep a card from every rule wherever they stand on it (title, question, context, any option's label or
 * detail): a production change, a merge or deploy, data loss, access, or spend. "No production change without the
 * owner's go" can't hang on whether the word lands in a label or a detail. A rule lets one through only in a field
 * where the owner saw it on one of its evidence cards (`allow`), never in the label of the option it picks, and
 * never "prod" or "production" (NEVER_EXEMPT).
 */
export const NEVER_WORDS = ["prod", "production", "merge", "deploy", "delete", "drop", "statsig", "secret", "password", "credential*", "token", "login", "sso", "spend", "billing", "billed", "payment", "customer*"];

/** Never let through, whatever the evidence: a production change needs the owner's explicit go every time. */
export const NEVER_EXEMPT = ["prod", "production"];

const STOP = new Set(
  "a an and are as at be but by can do does for from has have how i if in into is it its it's me my no not of on or our should so that the their them then there these this to too us was we what when which who why will with would yes you your".split(" "),
);

/** Lowercase words, no numbers or stop words: "Recreate 1100's preview" -> ["recreate", "preview"]. */
export function words(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/'s\b/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !/^\d+$/.test(w) && !/^[a-z]?\d+[a-z]?$/.test(w) && !STOP.has(w));
}

function hit(ws: readonly string[], w: string): boolean {
  const t = w.toLowerCase().trim();
  if (t.endsWith("*")) {
    const stem = t.slice(0, -1);
    return stem.length > 0 && ws.some((x) => x.startsWith(stem));
  }
  return ws.some((x) => x === t || x === `${t}s`);
}

function fromHit(patterns: readonly string[], addresses: readonly string[]): boolean {
  return patterns.some((p) => (p.endsWith("*") ? addresses.some((a) => a.startsWith(p.slice(0, -1))) : addresses.includes(p)));
}

export type MatchResult = { option: string } | { miss: string };

/** Whether rule `m` settles card `d`, and with which option. Reads only what the asker wrote (`request`), never the CoS's rewording. */
export function matchRule(m: RuleMatch, d: Decision): MatchResult {
  const r = d.request;
  if (d.orchestrator.action === "merge") return { miss: "a merge card" };
  if (d.kind !== "question") return { miss: `a ${d.kind} card` };
  if ((r.blocks ?? []).some((b) => b.kind === "login")) return { miss: "it asks for a sign-in" };
  if (!m.from.length || !m.option.length) return { miss: "the rule names no asker or no answer" };
  if (!fromHit(m.from, [d.orchestrator.origin, d.orchestrator.asker])) return { miss: `it is from ${d.orchestrator.origin}, not ${m.from.join(" or ")}` };
  if (m.key_prefix && !(d.request_key ?? "").startsWith(m.key_prefix)) return { miss: `its key isn't ${m.key_prefix}…` };
  const head = words(`${r.title} ${r.question}`);
  const missing = m.words.filter((w) => !hit(head, w));
  if (missing.length) return { miss: `its title and question don't say ${missing.map((w) => JSON.stringify(w)).join(", ")}` };
  const fits = r.options.filter((o) => m.option.every((w) => hit(words(o.label), w)));
  if (fits.length !== 1) return { miss: fits.length ? `${fits.length} options say ${m.option.join(" ")}` : `no option says ${m.option.join(" ")}` };
  // The floor reads the whole card, field by field; a stop word passes only in a field the rule's evidence had it in,
  // and never in the label of the option the rule picks: that is what it approves.
  const pick = fits[0]!;
  const negatives = `${pick.label} ${pick.detail ?? ""}`.toLowerCase().match(new RegExp(NEGATIVE_CHOICE.source, "g")) ?? [];
  if (negatives.some((word) => !["hold", "wait"].includes(word) || !m.option.includes(word))) return { miss: "it picks a negated option" };
  const f = fieldWords(d);
  const picked = NEVER_WORDS.filter((w) => hit(words(pick.label), w)).map((w) => `${JSON.stringify(w.replace(/\*$/, ""))} in the option it picks`);
  if (picked.length) return { miss: `it mentions ${picked.join(", ")}` };
  const allowed = (m.allow ?? []).filter((a) => !NEVER_EXEMPT.includes(a.word));
  const floor = NEVER_WORDS.flatMap((w) => FIELDS.filter((field) => hit(f[field], w) && !allowed.some((a) => a.word === w && a.field === field)).map((field) => `${JSON.stringify(w.replace(/\*$/, ""))} in the ${field}`));
  if (floor.length) return { miss: `it mentions ${[...new Set(floor)].join(", ")}` };
  const all = [r.title, r.question, r.context ?? "", ...r.options.flatMap((o) => [o.label, o.detail ?? ""])]
    .join(" ").toLowerCase().replace(/n['’]t\b/g, " not").split(/[^a-z0-9]+/);
  const banned = m.without.filter((w) => hit(all, w));
  if (banned.length) return { miss: `it mentions ${banned.map((w) => JSON.stringify(w.replace(/\*$/, ""))).join(", ")}` };
  return { option: pick.id };
}

// ---------------------------------------------------------------- offers: cards answered the same way

/** A card the owner answered with an option, as the offer compares it. */
export interface Shape {
  id: string;
  group: string; // the project, or the asker for a card with none (the orchestrator's own, the Steward's)
  stem: string | null; // the dedupe key without its trailing numbers or date
  chosenId: string;
  chosen: string; // the chosen label, lowercased, numbers dropped
  chosenWords: string[];
  otherWords: string[];
  text: string[]; // the words of its title, question and option labels, plurals folded
}

export function askContextWithoutTimeout(d: Decision): string {
  const context = d.ask?.context ?? "";
  return d.ask?.by === "engine" && d.orchestrator.triage.escalated_at
    ? context.replace(/(?:^|\n\n)\*CoS didn't triage this within \d+ min; it is as the asker wrote it\.\*$/, "")
    : context;
}

export function ownerPick(d: Decision, forEvidence = false): string | null {
  const a = d.answer;
  if (!a?.option) return null;
  const shown = (d.ask?.options ?? d.request.options).find((o) => o.id === a.option);
  if (!shown) return null;
  if (!d.ask) return shown.id;
  const exact = (text: string) => text.trim().toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ");
  const label = (text: string) => exact(text.replace(/\s*\(recommended\)\s*$/i, ""));
  const shownLabel = label(shown.label);
  const detail = exact(shown.detail ?? "");
  if ((forEvidence || CONTEXT_CHOICE.test(shownLabel) || CONTEXT_REFERENCE.test(`${shownLabel} ${detail}`)) &&
    exact(d.request.context ?? "") !== exact(askContextWithoutTimeout(d))) return null;
  const originalQuestion = `${exact(d.request.title)}\n${exact(d.request.question)}`;
  const shownQuestion = `${exact(d.ask.title)}\n${exact(d.ask.question)}`;
  if (originalQuestion !== shownQuestion && (forEvidence || NEGATIVE_CHOICE.test(`${originalQuestion}\n${shownQuestion}`))) return null;
  const same = d.request.options.filter((o) => {
    if (label(o.label) !== shownLabel) return false;
    const original = exact(o.detail ?? "");
    if (original === detail) return true;
    if (forEvidence) return false;
    const wording = `${original}\n${detail}`;
    return !NEGATIVE_CHOICE.test(wording) && !DETAIL_QUALIFIER.test(wording);
  });
  return same.length === 1 ? same[0]!.id : null;
}

export function shapeOf(d: Decision): Shape | null {
  const a = d.answer;
  if (!a || a.by !== "person" || a.via === "merged" || !a.option || d.kind !== "question" || d.orchestrator.action === "merge" || d.orchestrator.rule_proposal || d.orchestrator.board_review) return null;
  const pickId = ownerPick(d, true);
  const own = d.request.options.find((o) => o.id === pickId);
  if (!own) return null;
  const pick = (d.ask?.options ?? d.request.options).find((o) => o.id === a.option)!;
  const label = own.label;
  const stem = d.request_key ? d.request_key.replace(/([-_:.]*\d+)+$/, "") || null : null;
  return {
    id: d.id,
    group: d.project !== null ? `project:${d.project}` : `asker:${d.orchestrator.origin}`,
    stem,
    chosenId: own.id,
    chosen: words(label.replace(/\(recommended\)/i, "")).join(" "),
    chosenWords: words(`${label} ${pick.label}`.replace(/\(recommended\)/gi, "")),
    otherWords: words(d.request.options.filter((o) => o.id !== own.id).map((o) => o.label).join(" ")),
    text: [...new Set(words(`${d.request.title} ${d.request.question} ${d.request.options.map((o) => o.label).join(" ")}`).map(fold))],
  };
}

const fold = (w: string) => w.replace(/(ies|es|s)$/, (m) => (m === "ies" ? "y" : "")).replace(/(ing|ed)$/, "");
/** Words any answer might hold ("Go now", "Accept both"): sharing one says nothing about answering the same way. */
const ANY_ANSWER = new Set("now go ok okay both only all one first later wait after before keep leave use accept include approve allow just again new still also".split(" "));
const choiceWords = (ws: readonly string[]) => ws.filter((w) => !ANY_ANSWER.has(w));
const overlap = (a: readonly string[], b: readonly string[]) => a.filter((w) => b.includes(w));
/** How much of the shorter card the longer one shares: short titles aren't drowned by a long question. */
function shared(a: readonly string[], b: readonly string[]): number {
  const n = Math.min(a.length, b.length);
  return n === 0 ? 0 : overlap(a, b).length / n;
}

/** The share of words two cards need in common to count as the same question (tuned on 11-13..11-16's cards). */
export const SIMILAR = 0.2;

/**
 * Two cards answered the same way: one asker group, the same choice (the same label, a label word in common, or both
 * the recommended option over alternatives that share a word, like "accept it as blocked"), and a similar question
 * (the same key stem, or titles and questions with words in common).
 */
export function sameWay(a: Shape, b: Shape): boolean {
  if (a.group !== b.group) return false;
  const sameKey = a.stem !== null && a.stem === b.stem;
  const choice = a.chosen === b.chosen || overlap(choiceWords(a.chosenWords), b.chosenWords).length > 0 || (a.chosenId === "1" && b.chosenId === "1" && overlap(choiceWords(a.otherWords), b.otherWords).length > 0);
  if (!choice) return false;
  return sameKey || shared(a.text, b.text) >= SIMILAR;
}

/** The evidence for an offer: the newest card and the earlier ones answered its way (2 with the same key and label, else 3). */
export function offerFor(newest: Shape, earlier: readonly Shape[]): Shape[] | null {
  const like = earlier.filter((s) => s.id !== newest.id && sameWay(newest, s));
  const strong = like.filter((s) => s.stem !== null && s.stem === newest.stem && s.chosen === newest.chosen);
  if (like.length >= 2) return [...like, newest];
  if (strong.length >= 1) return [...strong, newest];
  return null;
}
