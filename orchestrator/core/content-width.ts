// The contentWidth setting: how wide the page's centred columns may grow. Each column keeps its own cap by default
// (Projects 1000 px, Scope 800 px, Deliverables 768 px, chat 760 px); a value here replaces all of them with one width.

/** Narrower than this a column is unreadable; a px value below it is ignored. */
export const MIN_PX = 320;
/** A px value above this is junk (no screen is that wide). */
export const MAX_PX = 10000;
/** A percentage below this is ignored: a column a tenth of the pane is never what was meant. */
export const MIN_PCT = 10;

/**
 * The setting as a CSS max-width, or "" for each column's own cap.
 * Empty or `default`: "". `full`, `none` or `100%`: "100%". `N%` (10 to 100): "N%". `N` or `Npx` (320 to 10000): "Npx".
 * Anything else is ignored ("").
 */
export function contentWidth(raw: string | undefined): string {
  const v = (raw ?? "").trim().toLowerCase();
  if (!v || v === "default") return "";
  if (v === "full" || v === "none") return "100%";
  const pct = /^(\d+(?:\.\d+)?)\s*%$/.exec(v);
  if (pct) {
    const n = Number(pct[1]);
    return n >= MIN_PCT && n <= 100 ? `${n}%` : "";
  }
  const px = /^(\d+(?:\.\d+)?)\s*(?:px)?$/.exec(v);
  if (px) {
    const n = Number(px[1]);
    return n >= MIN_PX && n <= MAX_PX ? `${Math.round(n)}px` : "";
  }
  return "";
}

/** The page root's custom property; each capped column reads it with its own cap as the fallback. */
export const CONTENT_WIDTH_VAR = "--orch-content-max";

/** `var(--orch-content-max, <fallback>)`: a column's max-width under the setting; a number is px. */
export const capped = (fallback: number | string) => `var(${CONTENT_WIDTH_VAR}, ${typeof fallback === "number" ? `${fallback}px` : fallback})`;

/** The root's style for the setting: the custom property when set, nothing otherwise. */
export function contentWidthStyle(value: string | undefined): Record<string, string> | undefined {
  return value ? { [CONTENT_WIDTH_VAR]: value } : undefined;
}
