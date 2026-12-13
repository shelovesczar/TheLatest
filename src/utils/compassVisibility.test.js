import { describe, expect, it } from "vitest";
import { isCompassHiddenForCategory } from "./compassVisibility";

describe("isCompassHiddenForCategory", () => {
  it.each(["sports", "tech", "business", "business-tech", "entertainment", "lifestyle", "Sports"])(
    "hides the Compass on %s",
    (category) => expect(isCompassHiddenForCategory(category)).toBe(true),
  );

  it.each(["politics", "top-stories", "culture", "", undefined, null])(
    "keeps the Compass on %s",
    (category) => expect(isCompassHiddenForCategory(category)).toBe(false),
  );
});
