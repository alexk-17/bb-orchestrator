// Who the orchestrator works for, in words. The ownerName setting names the person; without it, text an agent reads
// says "the owner" and text on the person's own screens says "you". No bb or zod import, so node --test checks it.

export type OwnerWords = {
  /** Mid-sentence: the set name or "the owner". Possessive: `${name}'s`. */
  name: string;
  /** At the start of a sentence: the set name or "The owner". */
  Name: string;
};

/** The owner as agents read it: the set name, else "the owner". */
export function ownerWords(ownerName: string | null | undefined): OwnerWords {
  const n = ownerName?.trim();
  return n ? { name: n, Name: n } : { name: "the owner", Name: "The owner" };
}

/** The owner as the person's own screens show it: the set name, else "you" ("You" at the start of a sentence). */
export function ownerOnScreen(ownerName: string | null | undefined): OwnerWords {
  const n = ownerName?.trim();
  return n ? { name: n, Name: n } : { name: "you", Name: "You" };
}

/** The CoS's display name: the cosTitle setting, else "Chief of Staff". */
export const cosTitleOf = (cosTitle: string | null | undefined): string => cosTitle?.trim() || "Chief of Staff";

const COS_ROLE_WORDS = new Set([
  "cos",
  "chief",
  "chief of staff",
  "steward",
  "coordinator",
  "director",
  "manager",
  "lead",
  "orchestrator",
  "dispatcher",
  "assistant",
  "secretary",
  "aide",
  "officer",
  "boss",
  "captain",
  "commander",
  "general",
  "chancellor",
  "head",
  "vp",
]);

function isCosRole(name: string): boolean {
  if (/^the\s+/i.test(name)) return true;
  const lower = name.toLowerCase();
  if (/^(?:my|our|your)\s+/i.test(lower)) return false;
  return COS_ROLE_WORDS.has(lower) || /^(?:chief|head|director|lead|vp)\s+of\s+/i.test(lower);
}

/** Mid-sentence reference: "the CoS" for a role word, the bare name for a name. */
export function cosRef(cosTitle: string | null | undefined): string {
  const name = cosTitleOf(cosTitle);
  if (/^the\s+/i.test(name)) return name;
  return isCosRole(name) ? `the ${name}` : name;
}

/** Pre-noun modifier: "a CoS" / "an Assistant" for a role word, "Ada's" for a name. */
export function cosModifier(cosTitle: string | null | undefined): string {
  const name = cosTitleOf(cosTitle);
  if (isCosRole(name)) {
    const bare = name.replace(/^the\s+/i, "");
    return `${/^[aeiou]/i.test(bare) ? "an" : "a"} ${bare}`;
  }
  return `${name}'s`;
}

/** Plain text for single-line rows: removes markdown formatting and unmatched markers without touching snake_case or math. */
export function stripMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/```+/g, "")
    .replace(/`([^`\n]*)`/g, "$1")
    .replace(/\*\*([^*\n]+?)\*\*/g, "$1")
    .replace(/(^|[^\w])__([^_\n]+?)__(?=[^\w]|$)/g, "$1$2")
    .replace(/~~([^~\n]+?)~~/g, "$1")
    .replace(/(^|[^\w*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?=[^\w*]|$)/g, "$1$2")
    .replace(/(^|[^\w_])_([^\s_](?:[^_\n]*?[^\s_])?)_(?=[^\w_]|$)/g, "$1$2")
    .replace(/\*\*|~~|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
