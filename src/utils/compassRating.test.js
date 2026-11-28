import { describe, expect, it } from "vitest";
import {
  decideCompassRating,
  getRatingTag,
  isDisagreement,
  matchesBiasFilter,
  RATING_METHODS,
  summarizeCoverage,
  toFivePointLean,
} from "./compassRating";

describe("toFivePointLean", () => {
  it("maps the registry's 3-point keys onto the 5-point scale", () => {
    expect(toFivePointLean({ perspectiveKey: "left" })).toBe("lean_left");
    expect(toFivePointLean({ perspectiveKey: "center" })).toBe("center");
    expect(toFivePointLean({ perspectiveKey: "right" })).toBe("lean_right");
    expect(toFivePointLean({ perspectiveKey: "unknown" })).toBe("unknown");
  });

  it("prefers an editor-reviewed leanKey", () => {
    expect(toFivePointLean({ perspectiveKey: "left", leanKey: "left" })).toBe(
      "left",
    );
  });
});

describe("decideCompassRating safeguards", () => {
  it("shows a medium or high confidence AI estimate", () => {
    const rating = decideCompassRating({
      score: { lean: "lean_right", confidence: "medium", why: "Framing." },
      outlet: { lean: "center" },
    });
    expect(rating).toMatchObject({
      status: "rated",
      lean: "lean_right",
      method: RATING_METHODS.AI_STORY,
      why: "Framing.",
    });
  });

  it("never places a low-confidence AI estimate on the meter", () => {
    const unmapped = decideCompassRating({
      score: { lean: "right", confidence: "low", why: "Weak signal." },
      outlet: { lean: "unknown" },
    });
    expect(unmapped.status).toBe("not-rated");

    const mapped = decideCompassRating({
      score: { lean: "right", confidence: "low", why: "Weak signal." },
      outlet: { lean: "center" },
    });
    expect(mapped).toMatchObject({
      lean: "center",
      method: RATING_METHODS.SOURCE_LIST,
      why: "",
    });
  });

  it("holds back an AI estimate that disagrees with the outlet by 2+ steps", () => {
    expect(isDisagreement("right", "lean_left")).toBe(true);
    expect(isDisagreement("lean_right", "center")).toBe(false);

    const rating = decideCompassRating({
      score: { lean: "right", confidence: "high", why: "Strong framing." },
      outlet: { lean: "lean_left" },
    });
    expect(rating).toMatchObject({
      lean: "lean_left",
      method: RATING_METHODS.SOURCE_LIST,
      why: "",
    });
  });

  it("honours a server-side review flag even without an outlet rating", () => {
    const rating = decideCompassRating({
      score: { lean: "left", confidence: "high", why: "x", flagged: true },
      outlet: { lean: "unknown" },
    });
    expect(rating.status).toBe("not-rated");
  });

  it("falls back to our source list while the AI estimate is pending", () => {
    expect(
      decideCompassRating({ score: undefined, outlet: { lean: "center" } }),
    ).toMatchObject({ method: RATING_METHODS.SOURCE_LIST, lean: "center" });
  });
});

describe("getRatingTag", () => {
  it("derives the tag from the recorded method only", () => {
    expect(
      getRatingTag({ method: RATING_METHODS.AI_STORY, confidence: "high" }),
    ).toBe("AI estimate · high confidence");
    expect(getRatingTag({ method: RATING_METHODS.SOURCE_LIST })).toBe(
      "From our source list · outlet rating",
    );
    expect(getRatingTag({ method: RATING_METHODS.NONE })).toBe("Not rated");
  });

  it("can never label an AI estimate as coming from our source list", () => {
    const scores = ["left", "lean_left", "center", "lean_right", "right"].flatMap(
      (lean) =>
        ["low", "medium", "high"].flatMap((confidence) =>
          [true, false].map((flagged) => ({ lean, confidence, flagged })),
        ),
    );
    for (const score of scores) {
      for (const outletLean of ["unknown", "center", "lean_left"]) {
        const rating = decideCompassRating({
          score,
          outlet: { lean: outletLean },
        });
        const tag = getRatingTag(rating);
        if (rating.method === RATING_METHODS.AI_STORY) {
          expect(tag).toMatch(/^AI estimate/);
        }
        if (tag.startsWith("From our source list")) {
          expect(rating.lean).toBe(outletLean);
          expect(rating.why).toBe("");
        }
      }
    }
  });

  it("never claims a rating is verified or fact-checked", () => {
    const tags = [
      getRatingTag({ method: RATING_METHODS.AI_STORY, confidence: "high" }),
      getRatingTag({ method: RATING_METHODS.AI_STORY, confidence: "medium" }),
      getRatingTag({ method: RATING_METHODS.SOURCE_LIST }),
      getRatingTag({ method: RATING_METHODS.NONE }),
    ];
    for (const tag of tags) {
      expect(tag).not.toMatch(/verif|fact|true|truth|accura/i);
    }
  });
});

describe("matchesBiasFilter", () => {
  it("groups the 5-point scale into Liberal / Centrist / Conservative", () => {
    const rated = (lean) => ({ status: "rated", lean });
    expect(matchesBiasFilter(rated("lean_left"), "liberal")).toBe(true);
    expect(matchesBiasFilter(rated("center"), "liberal")).toBe(false);
    expect(matchesBiasFilter(rated("right"), "conservative")).toBe(true);
    expect(matchesBiasFilter({ status: "not-rated" }, "centrist")).toBe(false);
    expect(matchesBiasFilter({ status: "not-rated" }, "all")).toBe(true);
  });
});

describe("summarizeCoverage", () => {
  const rated = (lean) => ({ status: "rated", lean });

  it("counts outlets by side and flags a missing side", () => {
    const summary = summarizeCoverage([
      rated("left"),
      rated("lean_left"),
      rated("center"),
      { status: "not-rated" },
    ]);
    expect(summary.spread).toBe("4 outlets: 2 Left · 1 Center · 1 not rated");
    expect(summary.gap).toBe("No right-leaning outlets in this coverage yet");
  });

  it("calls out one-sided coverage", () => {
    expect(summarizeCoverage([rated("right"), rated("lean_right")]).gap).toBe(
      "Only right-leaning outlets are covering this so far",
    );
  });

  it("does not claim a gap from a single rated outlet", () => {
    expect(
      summarizeCoverage([rated("center"), { status: "not-rated" }]).gap,
    ).toBe("");
  });
});
