// Patches netlify/functions/fetchSocialFeeds.js (CRLF file) for section-aware posts.
const fs = require("fs");
const file = process.argv[2];
const original = fs.readFileSync(file, "utf8");
let s = original.replace(/\r\n/g, "\n");

const must = (from, to) => {
  if (!s.includes(from)) throw new Error("Missing anchor: " + from.slice(0, 80));
  s = s.replace(from, to);
};

must(`const {
  socialFeeds: localSocialFeeds = [],
  CATEGORY_FEEDS = {},
} = require("./social-feed-config.cjs");`, `const {
  socialFeeds: localSocialFeeds = [],
  CATEGORY_FEEDS = {},
  SOCIAL_CATEGORY_FOR_BASE = {},
} = require("./social-feed-config.cjs");
const { getSection } = require("./section-config.cjs");
const {
  buildKeywordMatcher,
  isEnglishText,
  maxAgeDaysFor,
  DAY_MS,
} = require("./content-curation.cjs");`);

must(`  // Every outlet gets one post before any outlet gets a second. Outlets take
  // turns by platform, and on the homepage or a two-category page by
  // category as well, so the section is a mix rather than one feed's run.
  const outlets = new Map();
  posts.forEach((post) => {
    const key = \`\${post.platform}|\${post.source}\`;
    if (!outlets.has(key)) outlets.set(key, []);
    outlets.get(key).push(post);
  });
  let outletOrder = interleaveBy([...outlets.values()], (group) => group[0].platform);
  const feedCategories = resolveFeedCategories(category);
  if (!topic && (!feedCategories || feedCategories.length > 1)) {
    outletOrder = interleaveBy(outletOrder, (group) => group[0].category);
  }
  const mixed = [];
  while (outletOrder.some((group) => group.length > 0)) {
    outletOrder.forEach((group) => {
      if (group.length > 0) mixed.push(group.shift());
    });
  }
  return mixed.slice(0, maxItems);
};`, `  const feedCategories = resolveFeedCategories(category);
  return mixOutlets(posts, {
    byCategory: !topic && (!feedCategories || feedCategories.length > 1),
  }).slice(0, maxItems);
};

// Every outlet gets one post before any outlet gets a second. Outlets take
// turns by platform, and on the homepage or a two-category page by category
// as well, so the section is a mix rather than one feed's run.
const mixOutlets = (posts = [], { byCategory = false } = {}) => {
  const outlets = new Map();
  posts.forEach((post) => {
    const key = \`\${post.platform}|\${post.source}\`;
    if (!outlets.has(key)) outlets.set(key, []);
    outlets.get(key).push(post);
  });
  let outletOrder = interleaveBy([...outlets.values()], (group) => group[0].platform);
  if (byCategory) {
    outletOrder = interleaveBy(outletOrder, (group) => group[0].category);
  }
  const mixed = [];
  while (outletOrder.some((group) => group.length > 0)) {
    outletOrder.forEach((group) => {
      if (group.length > 0) mixed.push(group.shift());
    });
  }
  return mixed;
};

const MIN_SECTION_POSTS = 3;
const SECTION_DEDICATED_FEEDS = 12;
const SECTION_POOL_FEEDS = 10;

/**
 * Posts for a menu page (section-config.cjs). The page's own curated
 * accounts come first and are always about the topic. A sub-page then adds
 * posts from its category's accounts that mention the topic's keywords. Posts
 * must be in English and recent (3 days, 7 for slow topics). Only if that
 * still leaves fewer than three posts does a sub-page fall back to its parent
 * page's posts — never to unrelated accounts.
 */
const buildSectionPosts = async (section, allFeeds, maxItems, depth = 0) => {
  const dedicated = allFeeds.filter((feed) => (feed.sections || []).includes(section.slug));
  const socialCategory = SOCIAL_CATEGORY_FOR_BASE[section.baseKey] || "news";
  const poolCategories = resolveFeedCategories(socialCategory) || [socialCategory];
  const dedicatedUrls = new Set(dedicated.map((feed) => feed.url));
  const pool = allFeeds.filter(
    (feed) =>
      poolCategories.includes(String(feed.category || "").toLowerCase()) &&
      !dedicatedUrls.has(feed.url),
  );
  const chosenDedicated = interleaveBy(rotate(dedicated, hourBucket()), (feed) => feed.platform).slice(
    0,
    SECTION_DEDICATED_FEEDS,
  );
  const chosenPool = interleaveBy(rotate(pool, hourBucket()), (feed) => feed.platform).slice(
    0,
    SECTION_POOL_FEEDS,
  );

  const [ownSettled, poolSettled] = await Promise.all([
    Promise.allSettled(chosenDedicated.map(loadFeedItems)),
    Promise.allSettled(chosenPool.map(loadFeedItems)),
  ]);
  const flatten = (settled) =>
    settled
      .filter((result) => result.status === "fulfilled")
      .flatMap((result) => result.value || []);

  const matches = buildKeywordMatcher(section.keywords);
  const isCategoryPage = !section.parent;
  const maxAgeMs = maxAgeDaysFor("social", Boolean(section.slow)) * DAY_MS;
  const now = Date.now();
  const usable = (post) =>
    post.publishedAtEpoch &&
    now - post.publishedAtEpoch <= maxAgeMs &&
    isEnglishText(\`\${post.title || ""} \${post.content || ""}\`);

  const own = flatten(ownSettled).filter(usable);
  const related = flatten(poolSettled).filter(
    (post) =>
      usable(post) &&
      (isCategoryPage || matches({ title: post.title, description: post.content })),
  );

  let posts = mixOutlets(uniqueByUrl([...own, ...related]).sort(byNewest));
  if (posts.length < MIN_SECTION_POSTS && section.parent && depth === 0) {
    const parent = getSection(section.parent);
    if (parent) {
      const parentPosts = await buildSectionPosts(parent, allFeeds, maxItems, depth + 1);
      posts = uniqueByUrl([...posts, ...parentPosts]);
    }
  }
  return posts.slice(0, maxItems);
};`);

must(`  const {
    topic = "",
    limit = "12",
    category = "",
  } = event.queryStringParameters || {};
  const maxItems = Math.max(1, Math.min(parseInt(limit, 10) || 12, 30));
  const allFeeds = getConfiguredFeeds();`, `  const {
    topic = "",
    limit = "12",
    category = "",
    section: sectionSlug = "",
  } = event.queryStringParameters || {};
  const maxItems = Math.max(1, Math.min(parseInt(limit, 10) || 12, 30));
  const allFeeds = getConfiguredFeeds();

  // Menu pages ask by section: curated, on-topic accounts (buildSectionPosts).
  const section = sectionSlug ? getSection(sectionSlug) : null;
  if (section) {
    const sectionKey = \`section::\${section.slug}::\${maxItems}\`;
    const cachedSection = socialCache.get(sectionKey);
    const respondCached = (extra = {}) =>
      jsonResponse(200, { data: cachedSection.data, cached: true, section: section.slug, ...extra });
    if (
      cachedSection &&
      Date.now() - cachedSection.timestamp < CACHE_DURATION &&
      cachedSection.data.length > 0
    ) {
      return respondCached();
    }
    try {
      const posts = await buildSectionPosts(section, allFeeds, maxItems);
      if (posts.length > 0) {
        socialCache.set(sectionKey, { timestamp: Date.now(), data: posts });
      } else if (cachedSection?.data?.length) {
        return respondCached({ stale: true });
      }
      return jsonResponse(200, {
        data: posts,
        section: section.slug,
        platforms: [...new Set(posts.map((post) => post.platform))],
      });
    } catch (error) {
      console.error("[SocialFeeds] Section error:", error.message);
      if (cachedSection?.data?.length) return respondCached({ stale: true });
      return jsonResponse(500, {
        error: "Failed to fetch social feeds",
        message: error.message,
      });
    }
  }`);

must(
  "exports._test = { selectFeeds, interleaveBy, isOnPlatform, buildPosts };",
  "exports._test = {\n  selectFeeds,\n  interleaveBy,\n  isOnPlatform,\n  buildPosts,\n  buildSectionPosts,\n};",
);

const crlf = /\r\n/.test(original);
fs.writeFileSync(file, crlf ? s.replace(/\n/g, "\r\n") : s);
console.log("patched", file, crlf ? "(CRLF kept)" : "(LF)");
