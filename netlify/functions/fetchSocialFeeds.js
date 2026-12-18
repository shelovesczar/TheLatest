const Parser = require("rss-parser");
const axios = require("axios");
const {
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
} = require("./content-curation.cjs");
const { buildFeedRequestHeaders } = require("./feedRequestHeaders");

const parser = new Parser({
  timeout: 20000,
  customFields: {
    item: [
      ["media:content", "mediaContent"],
      ["media:thumbnail", "mediaThumbnail"],
      ["itunes:image", "itunesImage"],
      ["dc:creator", "dcCreator"],
      ["content:encoded", "contentEncoded"],
      ["description", "description"],
    ],
  },
});

const CACHE_DURATION = 15 * 60 * 1000;
const RSSHUB_BASE_URL = process.env.RSSHUB_BASE_URL || "https://rsshub.app";
let socialCache = new Map();
// Parsed items per feed URL, shared by every request on this instance so the
// homepage and category pages don't download the same feed twice.
const FEED_CACHE_DURATION = 10 * 60 * 1000;
const feedItemCache = new Map();
const inFlightFeeds = new Map();
// How many feeds one request downloads, and posts kept per feed.
const MAX_FEEDS_PER_REQUEST = 16;
const HOMEPAGE_FEEDS_PER_CATEGORY = 2;
const POSTS_PER_FEED = 8;
const MAX_POST_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// A post is only shown under a platform's name when its link is on that
// platform, so a publisher article can never appear labeled "Instagram".
const PLATFORM_HOSTS = {
  X: ["x.com", "twitter.com"],
  Instagram: ["instagram.com"],
  TikTok: ["tiktok.com"],
  Facebook: ["facebook.com", "fb.watch"],
  Bluesky: ["bsky.app"],
  Threads: ["threads.net", "threads.com"],
  Reddit: ["reddit.com"],
};

const TOPIC_EXPANSIONS = {
  politics: [
    "politics",
    "election",
    "congress",
    "senate",
    "policy",
    "government",
    "trump",
    "biden",
    "white house",
  ],
  business: [
    "business",
    "market",
    "stocks",
    "economy",
    "finance",
    "wall street",
  ],
  tech: [
    "tech",
    "technology",
    "ai",
    "artificial intelligence",
    "startup",
    "software",
    "apple",
    "google",
    "microsoft",
    "crypto",
    "bitcoin",
  ],
  entertainment: [
    "entertainment",
    "movie",
    "film",
    "hollywood",
    "music",
    "celebrity",
    "oscars",
    "grammy",
  ],
  sports: [
    "sports",
    "nfl",
    "nba",
    "mlb",
    "soccer",
    "football",
    "fifa",
    "olympics",
  ],
  world: [
    "world",
    "international",
    "global",
    "iran",
    "israel",
    "ukraine",
    "middle east",
    "strait",
    "hormuz",
  ],
  culture: ["culture", "lifestyle", "fashion", "health", "travel"],
};

const MAX_TOPIC_MATCH_FEEDS = 6;

const tokenize = (value = "") =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 2);

const damerauLevenshteinDistance = (a = "", b = "") => {
  const source = String(a);
  const target = String(b);
  const sourceLength = source.length;
  const targetLength = target.length;

  if (!sourceLength) return targetLength;
  if (!targetLength) return sourceLength;

  const matrix = Array.from({ length: sourceLength + 1 }, () =>
    new Array(targetLength + 1).fill(0),
  );
  for (let i = 0; i <= sourceLength; i += 1) matrix[i][0] = i;
  for (let j = 0; j <= targetLength; j += 1) matrix[0][j] = j;

  for (let i = 1; i <= sourceLength; i += 1) {
    for (let j = 1; j <= targetLength; j += 1) {
      const cost = source[i - 1] === target[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost,
      );

      if (
        i > 1 &&
        j > 1 &&
        source[i - 1] === target[j - 2] &&
        source[i - 2] === target[j - 1]
      ) {
        matrix[i][j] = Math.min(matrix[i][j], matrix[i - 2][j - 2] + 1);
      }
    }
  }

  return matrix[sourceLength][targetLength];
};

const tokenMatches = (queryToken, candidateToken) => {
  if (!queryToken || !candidateToken) return false;
  if (queryToken === candidateToken) return true;
  if (
    candidateToken.startsWith(queryToken) ||
    queryToken.startsWith(candidateToken)
  )
    return true;
  if (Math.min(queryToken.length, candidateToken.length) < 5) return false;
  return damerauLevenshteinDistance(queryToken, candidateToken) <= 1;
};

const countHits = (fieldTokens = [], queryTokens = []) => {
  let score = 0;
  let matched = 0;

  queryTokens.forEach((queryToken) => {
    for (const candidateToken of fieldTokens) {
      if (!tokenMatches(queryToken, candidateToken)) continue;
      matched += 1;
      score += queryToken === candidateToken ? 1 : 0.65;
      break;
    }
  });

  return { score, matched };
};

const stripHtml = (value = "") =>
  String(value)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const parseEnvFeeds = () => {
  try {
    const raw = process.env.SOCIAL_RSS_FEEDS;
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error(
      "[SocialFeeds] Invalid SOCIAL_RSS_FEEDS JSON:",
      error.message,
    );
    return [];
  }
};

const uniqueFeeds = (feeds = []) => {
  const seen = new Set();

  return (Array.isArray(feeds) ? feeds : []).filter((feed) => {
    if (!feed || typeof feed !== "object") return false;

    const key = String(
      feed?.url || feed?.fallbackUrl || feed?.route || feed?.source || "",
    )
      .trim()
      .toLowerCase();

    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const normalizeRoute = (route = "") => {
  const value = String(route || "").trim();
  if (!value) return null;
  return value.startsWith("/") ? value : `/${value}`;
};

const normalizePublishedAt = (value = "") => {
  const text = stripHtml(value || "").trim();
  if (!text) return "";

  const parsed = new Date(text);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }

  return "";
};

const toPublishedAtEpoch = (value = "") => {
  const normalized = normalizePublishedAt(value);
  if (!normalized) return 0;
  const epoch = Date.parse(normalized);
  return Number.isNaN(epoch) ? 0 : epoch;
};

const normalizeKeyPart = (value = "") =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);

const stableHash = (value = "") => {
  const source = String(value || "");
  let hash = 0;
  for (let index = 0; index < source.length; index += 1) {
    hash = (Math.imul(31, hash) + source.charCodeAt(index)) | 0;
  }
  return String(Math.abs(hash));
};

const buildManagedSourceId = (feed = {}) =>
  `social:${stableHash(`${String(feed?.source || "").trim()}|${String(feed?.url || "").trim()}|${String(feed?.platform || "").trim()}`)}`;

const buildManagedSourceKey = (sourceId = "") =>
  `sources/${String(sourceId || "").trim()}`;

const resolveFeedUrl = (feed) => {
  if (feed?.url && /^https?:\/\//i.test(feed.url)) return feed.url;
  const route = normalizeRoute(feed?.route);
  if (!route) return null;
  return `${RSSHUB_BASE_URL.replace(/\/$/, "")}${route}`;
};

const resolveFallbackUrl = (feed) => {
  if (feed?.fallbackUrl && /^https?:\/\//i.test(feed.fallbackUrl))
    return feed.fallbackUrl;
  return null;
};

const getConfiguredFeeds = () => {
  const envFeeds = parseEnvFeeds();
  const feedList = uniqueFeeds([...localSocialFeeds, ...envFeeds]);

  return feedList
    .map((feed) => {
      const resolvedUrl = resolveFeedUrl(feed);
      const fallbackUrl = resolveFallbackUrl(feed);
      if (!resolvedUrl && !fallbackUrl) return null;

      return {
        ...feed,
        url: resolvedUrl,
        fallbackUrl,
        tags: Array.isArray(feed?.tags)
          ? feed.tags.map((tag) => String(tag).toLowerCase())
          : [],
      };
    })
    .filter(Boolean);
};

const hostOf = (url = "") => {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

const isOnPlatform = (post = {}) => {
  const hosts = PLATFORM_HOSTS[post.platform];
  if (!hosts) return true; // e.g. Hacker News from SOCIAL_RSS_FEEDS
  const host = hostOf(post.url);
  return hosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
};

// Round-robin across groups so no platform, outlet or category takes over a
// section. Groups are ordered by their newest post; each group is in the
// order given.
const interleaveBy = (items = [], keyFor) => {
  const groups = new Map();
  items.forEach((item) => {
    const key = keyFor(item);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  });
  const queues = [...groups.values()];
  const result = [];
  while (queues.some((queue) => queue.length > 0)) {
    queues.forEach((queue) => {
      if (queue.length > 0) result.push(queue.shift());
    });
  }
  return result;
};

const byNewest = (left, right) =>
  (Number(right.publishedAtEpoch) || 0) - (Number(left.publishedAtEpoch) || 0);

// Changes every hour, so the homepage's sample of feeds rotates over the day.
const hourBucket = () => Math.floor(Date.now() / (60 * 60 * 1000));

const rotate = (list = [], offset = 0) => {
  if (list.length === 0) return list;
  const start = ((offset % list.length) + list.length) % list.length;
  return [...list.slice(start), ...list.slice(0, start)];
};

const resolveFeedCategories = (category = "") => {
  const normalized = String(category || "").trim().toLowerCase();
  if (!normalized || normalized === "general" || normalized === "all") return null;
  return CATEGORY_FEEDS[normalized] || [normalized];
};

/**
 * Which feeds a request downloads:
 * - A category page: that category's feeds (Politics also gets general news,
 *   Business & Tech gets both), alternating platforms so X, Instagram,
 *   TikTok and Bluesky all appear.
 * - A topic or search: the feeds whose category matches the topic.
 * - The homepage (neither): a couple of feeds from every category, on
 *   different platforms, rotating each hour.
 */
const selectFeeds = (allFeeds = [], { topic = "", category = "" } = {}) => {
  const offset = hourBucket();
  const feedCategories = resolveFeedCategories(category);

  if (feedCategories) {
    const inCategory = allFeeds.filter((feed) =>
      feedCategories.includes(String(feed.category || "").toLowerCase()),
    );
    if (inCategory.length > 0) {
      // Alternate categories (Business & Tech), then platforms.
      const mixed = interleaveBy(
        interleaveBy(rotate(inCategory, offset), (feed) => feed.category),
        (feed) => feed.platform,
      );
      return mixed.slice(0, MAX_FEEDS_PER_REQUEST);
    }
  }

  const query = String(topic || "").trim();
  if (query) {
    const relevant = allFeeds
      .map((feed) => ({ feed, score: scoreFeedRelevance(feed, query) }))
      .filter((entry) => entry.score > 0)
      .sort((left, right) => right.score - left.score)
      .map((entry) => entry.feed);
    if (relevant.length > 0) {
      return interleaveBy(relevant, (feed) => feed.platform).slice(
        0,
        MAX_FEEDS_PER_REQUEST,
      );
    }
  }

  // Homepage: from each category, its feeds alternating platforms, rotated.
  const byCategory = new Map();
  allFeeds.forEach((feed) => {
    const key = String(feed.category || "news").toLowerCase();
    if (!byCategory.has(key)) byCategory.set(key, []);
    byCategory.get(key).push(feed);
  });
  const sample = [];
  byCategory.forEach((feeds) => {
    const mixed = interleaveBy(rotate(feeds, offset), (feed) => feed.platform);
    sample.push(...mixed.slice(0, HOMEPAGE_FEEDS_PER_CATEGORY));
  });
  return sample;
};

const loadFeedItems = async (feed) => {
  const cached = feedItemCache.get(feed.url);
  if (cached && Date.now() - cached.timestamp < FEED_CACHE_DURATION) {
    return cached.items;
  }
  if (inFlightFeeds.has(feed.url)) return inFlightFeeds.get(feed.url);

  const request = (async () => {
    try {
      const response = await axios.get(feed.url, {
        timeout: 10000,
        responseType: "text",
        headers: buildFeedRequestHeaders(feed.url),
      });
      const parsed = await parser.parseString(response.data);
      const items = (Array.isArray(parsed?.items) ? parsed.items : [])
        .slice(0, POSTS_PER_FEED)
        .map((item) => normalizeFeedItem(item, feed))
        .filter(isOnPlatform);
      feedItemCache.set(feed.url, { timestamp: Date.now(), items });
      return items;
    } catch (error) {
      console.warn(`[SocialFeeds] Failed feed ${feed.platform} ${feed.source}: ${error.message}`);
      return cached?.items || [];
    } finally {
      inFlightFeeds.delete(feed.url);
    }
  })();
  inFlightFeeds.set(feed.url, request);
  return request;
};

const getImageFromItem = (item) => {
  // rss-parser gives one <media:content> as an object and several as a list.
  const mediaContent = Array.isArray(item?.mediaContent)
    ? item.mediaContent[0]
    : item?.mediaContent;
  if (mediaContent?.$?.url) return mediaContent.$.url;
  if (item?.mediaThumbnail?.$?.url) return item.mediaThumbnail.$.url;
  if (typeof item?.itunesImage === "string") return item.itunesImage;
  if (item?.enclosure?.url) return item.enclosure.url;
  if (typeof item?.image === "string") return item.image;
  return null;
};

// The outlet's name (e.g. "CNN"); RSS.app's creator field is just the handle.
const getAuthorFromItem = (item, feed) =>
  stripHtml(
    feed?.source ||
      item?.creator ||
      item?.dcCreator ||
      item?.author ||
      feed?.platform ||
      "Social",
  );

const normalizeFeedItem = (item, feed) => {
  const title = stripHtml(item?.title || "");
  const body = stripHtml(
    item?.contentSnippet ||
      item?.content ||
      item?.contentEncoded ||
      item?.description ||
      "",
  );
  const content = body || title;

  return {
    platform: feed?.platform || "Social",
    author: getAuthorFromItem(item, feed),
    source: feed?.source || feed?.platform || "Social",
    sourceId: buildManagedSourceId(feed),
    sourceKey: buildManagedSourceKey(buildManagedSourceId(feed)),
    sourceSlug:
      normalizeKeyPart(feed?.source || feed?.platform || "Social") || "social",
    category: feed?.category || "social",
    tags: feed?.tags || [],
    content,
    title,
    url: item?.link || item?.guid || feed?.url,
    canonicalUrl: item?.link || item?.guid || feed?.url,
    timestamp: normalizePublishedAt(item?.isoDate || item?.pubDate || null),
    publishedAt: normalizePublishedAt(item?.isoDate || item?.pubDate || null),
    publishedAtEpoch: toPublishedAtEpoch(
      item?.isoDate || item?.pubDate || null,
    ),
    image: getImageFromItem(item),
    engagement: "",
    html: null,
  };
};

const expandTopicQuery = (topic) => {
  const query = String(topic || "")
    .trim()
    .toLowerCase();
  if (!query) return new Set();

  const expanded = new Set([query]);
  Object.values(TOPIC_EXPANSIONS).forEach((keywords) => {
    if (
      keywords.some(
        (keyword) => query.includes(keyword) || keyword.includes(query),
      )
    ) {
      keywords.forEach((keyword) => expanded.add(keyword));
    }
  });

  return expanded;
};

const scoreFeedRelevance = (feed = {}, topic = "") => {
  const query = String(topic || "")
    .trim()
    .toLowerCase();
  if (!query) return 0;

  const expanded = Array.from(expandTopicQuery(query));
  if (expanded.length === 0) return 0;

  const tagSet = new Set(
    Array.isArray(feed?.tags)
      ? feed.tags.map((tag) => String(tag).toLowerCase())
      : [],
  );
  const sourceText = [feed?.source, feed?.category, feed?.platform]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  let score = 0;
  expanded.forEach((keyword) => {
    if (!keyword) return;
    if (tagSet.has(keyword)) {
      score += 3;
      return;
    }

    if (sourceText.includes(keyword)) {
      score += 1;
    }
  });

  return score;
};

const matchesTopic = (post, topic) => {
  const query = String(topic || "")
    .trim()
    .toLowerCase();
  if (!query) return true;

  const expanded = Array.from(expandTopicQuery(query));
  const queryTokens = tokenize(expanded.join(" "));

  const titleHits = countHits(tokenize(post?.title || ""), queryTokens);
  const bodyHits = countHits(tokenize(`${post?.content || ""}`), queryTokens);
  const metaHits = countHits(
    tokenize(
      `${post?.author || ""} ${post?.source || ""} ${post?.category || ""} ${(post?.tags || []).join(" ")}`,
    ),
    queryTokens,
  );

  const weightedScore =
    titleHits.score * 6 + bodyHits.score * 4 + metaHits.score * 1.5;
  const hasCoverage =
    titleHits.matched + bodyHits.matched + metaHits.matched >=
    Math.max(1, Math.ceil(tokenize(query).length * 0.6));
  const titleOnlyWeakMatch =
    titleHits.score > 0 && bodyHits.score === 0 && metaHits.score === 0;

  return hasCoverage && weightedScore >= 6 && !titleOnlyWeakMatch;
};

const uniqueByUrl = (items) => {
  const seen = new Set();
  return items.filter((item) => {
    const key = String(item?.url || item?.title || "").toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const cacheKeyFor = (topic, limit, feedCount, category = "") =>
  `${String(topic || "")
    .trim()
    .toLowerCase()}::${limit}::${feedCount}::${String(category || "")
    .trim()
    .toLowerCase()}`;

const jsonResponse = (statusCode, body) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
  },
  body: JSON.stringify(body),
});

const buildPosts = async (feeds, { topic = "", category = "", maxItems = 12 } = {}) => {
  const settled = await Promise.allSettled(feeds.map(loadFeedItems));
  const now = Date.now();
  const posts = uniqueByUrl(
    settled
      .filter((result) => result.status === "fulfilled")
      .flatMap((result) => result.value || []),
  )
    .filter((post) => !post.publishedAtEpoch || now - post.publishedAtEpoch <= MAX_POST_AGE_MS)
    .filter((post) => matchesTopic(post, topic))
    .sort(byNewest);

  const feedCategories = resolveFeedCategories(category);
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
    const key = `${post.platform}|${post.source}`;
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
  // A sub-page keeps only pool posts that mention its topic, so it searches a
  // wider slice of the category's accounts to find enough of them.
  const chosenPool = interleaveBy(rotate(pool, hourBucket()), (feed) => feed.platform).slice(
    0,
    section.parent ? SECTION_POOL_FEEDS * 2 : SECTION_POOL_FEEDS,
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
    isEnglishText(`${post.title || ""} ${post.content || ""}`);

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
      // Parent posts that mention this topic come first. Others only fill the
      // row up to the minimum, so Golf never fills up with NBA posts.
      const parentPosts = await buildSectionPosts(parent, allFeeds, maxItems, depth + 1);
      const onTopic = parentPosts.filter((post) => matches({ title: post.title, description: post.content }));
      posts = uniqueByUrl([...posts, ...onTopic]);
      if (posts.length < MIN_SECTION_POSTS) {
        const offTopic = parentPosts.filter((post) => !onTopic.includes(post));
        posts = uniqueByUrl([...posts, ...offTopic]).slice(0, MIN_SECTION_POSTS);
      }
    }
  }
  return posts.slice(0, maxItems);
};

exports.handler = async (event) => {
  const {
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
    const sectionKey = `section::${section.slug}::${maxItems}`;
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
  }
  const activeFeeds = selectFeeds(allFeeds, { topic, category });

  const cacheKey = cacheKeyFor(topic, maxItems, activeFeeds.length, category);
  const cached = socialCache.get(cacheKey);
  if (
    cached &&
    Date.now() - cached.timestamp < CACHE_DURATION &&
    Array.isArray(cached.data) &&
    cached.data.length > 0
  ) {
    return jsonResponse(200, {
      data: cached.data,
      cached: true,
      configuredFeeds: allFeeds.length,
      activeFeeds: activeFeeds.length,
    });
  }

  if (activeFeeds.length === 0) {
    return jsonResponse(200, {
      data: [],
      configuredFeeds: allFeeds.length,
      warning: "No social feeds configured. Check social-feed-config.cjs.",
    });
  }

  try {
    let posts = await buildPosts(activeFeeds, { topic, category, maxItems });

    // A narrow topic with no matching posts falls back to its category mix.
    if (posts.length === 0 && topic && category) {
      posts = await buildPosts(selectFeeds(allFeeds, { category }), {
        category,
        maxItems,
      });
    }

    if (posts.length > 0) {
      socialCache.set(cacheKey, { timestamp: Date.now(), data: posts });
    }

    return jsonResponse(200, {
      data: posts,
      configuredFeeds: allFeeds.length,
      activeFeeds: activeFeeds.length,
      platforms: [...new Set(posts.map((post) => post.platform))],
    });
  } catch (error) {
    console.error("[SocialFeeds] Error:", error.message);
    return jsonResponse(500, {
      error: "Failed to fetch social feeds",
      message: error.message,
    });
  }
};

exports._test = {
  selectFeeds,
  interleaveBy,
  isOnPlatform,
  buildPosts,
  buildSectionPosts,
};
