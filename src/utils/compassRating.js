// The Compass rating rules for the Home feed.
//
// Everything a reader sees about a story's lean is decided here, so the
// safeguards live in one place and are covered by compassRating.test.js:
//   1. The "How we rated this" tag is derived only from the method recorded
//      on the rating — it is never free text, so an AI estimate can never be
//      labelled as coming from our source list.
//   2. Low-confidence AI estimates are never placed on the meter.
//   3. AI estimates flagged by the server (they disagree with the outlet's
//      curated lean by two or more steps) are held back for review and the
//      outlet-level rating from our source list is shown instead.
//
// Wording rule (per Jeff Hall, 2026-08-26 truth-score decision): describe how
// a rating was made, never claim it is "verified" or "fact-checked".

export const LEAN_KEYS = ["left", "lean_left", "center", "lean_right", "right"];

export const LEAN_SCALE = {
  left: { label: "Left", position: 8, color: "#1d4ed8", step: 0 },
  lean_left: { label: "Lean Left", position: 30, color: "#3b82f6", step: 1 },
  center: { label: "Center", position: 50, color: "#6b7280", step: 2 },
  lean_right: { label: "Lean Right", position: 70, color: "#ef4444", step: 3 },
  right: { label: "Right", position: 92, color: "#b91c1c", step: 4 },
};

export const RATING_METHODS = {
  AI_STORY: "ai-story",
  SOURCE_LIST: "source-list",
  NONE: "none",
};

// Minimum distance (in scale steps) between an AI story estimate and the
// outlet's curated lean before the estimate is held back for review.
export const DISAGREEMENT_STEPS = 2;

export const BIAS_FILTERS = [
  { key: "all", label: "All", leans: null },
  { key: "liberal", label: "Liberal", leans: ["left", "lean_left"] },
  { key: "centrist", label: "Centrist", leans: ["center"] },
  { key: "conservative", label: "Conservative", leans: ["lean_right", "right"] },
];

const SHOWABLE_AI_CONFIDENCE = new Set(["medium", "high"]);

export function isLeanKey(value) {
  return LEAN_KEYS.includes(value);
}

// The curated registry still uses the original 3-point keys, where "left"
// and "right" mean Left-Center / Right-Center. A profile can opt into the
// full scale with an explicit `leanKey` once an editor has reviewed it.
export function toFivePointLean(profile = {}) {
  const explicit = String(profile?.leanKey || "").trim().toLowerCase();
  if (isLeanKey(explicit)) return explicit;

  const legacy = String(profile?.perspectiveKey || "").trim().toLowerCase();
  if (legacy === "left") return "lean_left";
  if (legacy === "right") return "lean_right";
  if (legacy === "center") return "center";
  return "unknown";
}

export function leanDistance(a, b) {
  if (!isLeanKey(a) || !isLeanKey(b)) return 0;
  return Math.abs(LEAN_SCALE[a].step - LEAN_SCALE[b].step);
}

export function isDisagreement(aiLean, outletLean) {
  return leanDistance(aiLean, outletLean) >= DISAGREEMENT_STEPS;
}

// score:  the server's AI estimate for this story, or undefined while pending
//         ({ lean, confidence, why, flagged })
// outlet: { lean } from our curated source list ("unknown" if unmapped)
export function decideCompassRating({ score, outlet } = {}) {
  const outletLean = isLeanKey(outlet?.lean) ? outlet.lean : "unknown";
  const aiUsable =
    score &&
    !score.flagged &&
    isLeanKey(score.lean) &&
    SHOWABLE_AI_CONFIDENCE.has(score.confidence) &&
    !(outletLean !== "unknown" && isDisagreement(score.lean, outletLean));

  if (aiUsable) {
    return {
      status: "rated",
      lean: score.lean,
      method: RATING_METHODS.AI_STORY,
      confidence: score.confidence,
      why: String(score.why || "").trim(),
    };
  }

  if (outletLean !== "unknown") {
    return {
      status: "rated",
      lean: outletLean,
      method: RATING_METHODS.SOURCE_LIST,
      confidence: null,
      why: "",
    };
  }

  return {
    status: "not-rated",
    lean: null,
    method: RATING_METHODS.NONE,
    confidence: null,
    why: "",
  };
}

export function getRatingTag(rating = {}) {
  switch (rating.method) {
    case RATING_METHODS.AI_STORY:
      return `AI estimate · ${rating.confidence === "high" ? "high" : "medium"} confidence`;
    case RATING_METHODS.SOURCE_LIST:
      return "From our source list · outlet rating";
    default:
      return "Not rated";
  }
}

export function getLeanLabel(lean) {
  return LEAN_SCALE[lean]?.label || "Not rated";
}

export function matchesBiasFilter(rating, filterKey = "all") {
  const filter = BIAS_FILTERS.find((item) => item.key === filterKey);
  if (!filter || !filter.leans) return true;
  return rating?.status === "rated" && filter.leans.includes(rating.lean);
}

const SIDES = [
  { key: "left", label: "Left", leans: ["left", "lean_left"], gapLabel: "left-leaning" },
  { key: "center", label: "Center", leans: ["center"], gapLabel: "center" },
  { key: "right", label: "Right", leans: ["lean_right", "right"], gapLabel: "right-leaning" },
];

// ratings: one decided rating per outlet in a coverage group.
// Returns the spread line and, when the group is rated well enough to say so,
// which side of the spectrum is missing from the coverage.
export function summarizeCoverage(ratings = []) {
  const counts = { left: 0, center: 0, right: 0, unrated: 0 };
  for (const rating of ratings) {
    const side = SIDES.find(
      (item) => rating?.status === "rated" && item.leans.includes(rating.lean),
    );
    counts[side ? side.key : "unrated"] += 1;
  }

  const total = ratings.length;
  const parts = SIDES.filter((side) => counts[side.key] > 0).map(
    (side) => `${counts[side.key]} ${side.label}`,
  );
  if (counts.unrated > 0) parts.push(`${counts.unrated} not rated`);

  // Only call out a gap when at least two outlets are rated — one rating is
  // not enough to say a side is "missing".
  const rated = total - counts.unrated;
  const missing =
    rated >= 2 ? SIDES.filter((side) => counts[side.key] === 0) : [];
  const gap =
    missing.length === 1
      ? `No ${missing[0].gapLabel} outlets in this coverage yet`
      : missing.length === 2
        ? `Only ${SIDES.find((side) => counts[side.key] > 0).gapLabel} outlets are covering this so far`
        : "";

  return {
    counts,
    total,
    spread: `${total} ${total === 1 ? "outlet" : "outlets"}: ${parts.join(" · ")}`,
    gap,
  };
}
