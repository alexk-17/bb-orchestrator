const COLOR_FUNCTIONS = new Set(["rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color", "color-mix", "light-dark"]);
const CSS_WIDE = new Set(["inherit", "initial", "unset", "revert", "revert-layer"]);

// Inline background-color input: CSS.supports() passes inherit and var()/env()/attr(), which paint other than the colour named.
export function pageBackground(raw: string | undefined): string {
  const v = (raw ?? "").trim();
  if (!v) return "";
  if (v.toLowerCase() === "theme") return "var(--background)";
  if (v.length > 200 || !/^[#a-zA-Z0-9 .,%()/-]+$/.test(v) || CSS_WIDE.has(v.toLowerCase())) return "";
  for (const [, name] of v.matchAll(/([a-zA-Z-]*)\s*\(/g)) if (!COLOR_FUNCTIONS.has(name!.toLowerCase())) return "";
  return v;
}

export function pageBackgroundStyle(value: string | undefined, supports: (property: string, value: string) => boolean): { backgroundColor: string } | undefined {
  if (!value) return undefined;
  if (value === "var(--background)" || supports("color", value)) return { backgroundColor: value };
  return undefined;
}
