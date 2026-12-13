// Categories where the Compass (Left / Center / Right lean pills and the
// side-by-side comparison) is turned off: their coverage isn't political, so
// a political lean label is noise there. Topic pages and search are unaffected.
export const COMPASS_HIDDEN_CATEGORIES = new Set([
  "sports",
  "tech",
  "business",
  "business-tech",
  "entertainment",
  "lifestyle",
]);

export const isCompassHiddenForCategory = (category = "") =>
  COMPASS_HIDDEN_CATEGORIES.has(String(category || "").trim().toLowerCase());
