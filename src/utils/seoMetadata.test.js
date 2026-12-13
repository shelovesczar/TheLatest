import { describe, expect, it } from "vitest";
import { buildRouteMetadata } from "./seoMetadata.js";
import { getIndexableRoutes } from "./siteRoutes.js";

const BASE = "https://thelatest.news";
const meta = (pathname, search = "") =>
  buildRouteMetadata({ pathname, search }, { baseUrl: BASE });

describe("buildRouteMetadata", () => {
  it("drops tracking and filter params from canonical URLs", () => {
    expect(meta("/news", "?utm_source=x&page=2").canonicalUrl).toBe(`${BASE}/news`);
    expect(meta("/", "?ref=ad").canonicalUrl).toBe(`${BASE}/`);
  });

  it("keeps the query on story URLs, which carry the story itself", () => {
    expect(meta("/story/abc", "?title=Hello").canonicalUrl).toBe(`${BASE}/story/abc?title=Hello`);
  });

  it("marks unknown routes as a noindex 404 instead of the homepage", () => {
    const result = meta("/no-such-page");
    expect(result.robots).toBe("noindex,follow");
    expect(result.title).toMatch(/Page Not Found/);
    expect(meta("/news/extra").robots).toBe("noindex,follow");
  });

  it("noindexes unknown category and topic slugs", () => {
    expect(meta("/category/not-a-category/all-news").robots).toBe("noindex,follow");
    expect(meta("/topic/not-a-topic").robots).toBe("noindex,follow");
    expect(meta("/category/politics").robots).toBe("index,follow");
  });

  it("gives The Compass and source profiles their own titles", () => {
    expect(meta("/compass").title).toMatch(/^The Compass/);
    expect(meta("/compass").robots).toBe("index,follow");
    expect(meta("/sources/associated-press").title).toMatch(/^Associated Press: Source Profile/);
  });

  it("keeps the reset-password page out of the index", () => {
    expect(meta("/reset-password").robots).toBe("noindex,nofollow");
  });

  it("indexes every route the sitemap lists, each with a unique title", () => {
    const routes = getIndexableRoutes();
    const titles = new Map();
    for (const route of routes) {
      const result = meta(route);
      expect(result.robots, route).toBe("index,follow");
      expect(result.description.length, route).toBeGreaterThanOrEqual(70);
      titles.set(result.title, [...(titles.get(result.title) || []), route]);
    }
    const duplicates = [...titles.entries()].filter(([, list]) => list.length > 1);
    expect(duplicates).toEqual([]);
  });
});
