// The pageBackground setting: what fills the page behind the cards. Empty keeps today's see-through page (bb's
// ambient background shows behind it); "theme" is bb's own background colour; anything else is one CSS colour.
// The value goes into a style attribute, so only a plain colour gets through: no url(), no ; or braces, no quotes.

/** The CSS background for a pageBackground setting, or "" for the see-through page (empty or not a plain colour) */
export function pageBackground(raw: string | undefined): string {
  const v = (raw ?? "").trim();
  if (!v) return "";
  if (v.toLowerCase() === "theme") return "var(--background)";
  if (v.length > 64 || !/^[#a-zA-Z0-9 .,%()/-]+$/.test(v) || /url\s*\(/i.test(v)) return "";
  return v;
}
