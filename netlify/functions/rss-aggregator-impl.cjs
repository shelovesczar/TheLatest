const Parser = require("rss-parser");
const axios = require("axios");
const path = require("path");
const { pathToFileURL } = require("url");
const { enforceRateLimit } = require("./rateLimit");
const {
  STORE_NAMES,
  getJson,
  getJsonWithMetadata,
  setJson,
  listJson,
} = require("./blobStore");
const { buildFeedRequestHeaders } = require("./feedRequestHeaders");
const parser = new Parser({
  timeout: 5000, // 5 seconds — fail fast on slow feeds
  customFields: {
    item: [
      ["media:content", "media"],
      ["media:thumbnail", "thumbnail"],
      ["media:group", "mediaGroup"],
      ["itunes:image", "itunesImage"],
      ["image", "imageField"],
      ["description", "description"],
      ["content:encoded", "contentEncoded"],
    ],
  },
});

// In-memory cache (lasts for function lifetime)
let cache = {
  news: { data: null, timestamp: 0 },
  opinions: { data: null, timestamp: 0 },
  videos: { data: null, timestamp: 0 },
  podcasts: { data: null, timestamp: 0 },
  sports: { data: null, timestamp: 0 },
  tech: { data: null, timestamp: 0 },
  entertainment: { data: null, timestamp: 0 },
  business: { data: null, timestamp: 0 },
  lifestyle: { data: null, timestamp: 0 },
  culture: { data: null, timestamp: 0 },
};

// Tracks rotation offsets per feed key so non-priority feeds cycle over time.
let feedRotationOffsets = new Map();

let articleImageCache = new Map();
let feedFailureCache = new Map();
let sourceOverrideCache = {
  map: null,
  expiresAt: 0,
};
let sourceProfileModuleCache = {
  module: null,
  expiresAt: 0,
};
let externalFeedCatalogCache = {
  groups: new Map(),
  expiresAt: 0,
};

const CACHE_DURATION = 30 * 60 * 1000; // 30 minutes — fewer cold fetches
const SEARCH_CACHE_DURATION = 5 * 60 * 1000; // 5 minutes — search should refresh faster than section feeds
const MAX_ITEMS_PER_FEED = 15; // only grab top 15 per feed for speed
const MAX_FEEDS_PER_REQUEST = 6; // default cap parallel feeds to avoid slow stragglers
const MAX_FEEDS_BY_KEY = {
  // news/opinions/politics: raised above their current high-priority feed
  // counts (7/6/7) so selectFeedsForRequest always has rotating slots left
  // over instead of hitting the highPriorityFeeds.length >= maxFeeds bailout,
  // which was returning the same fixed source list on every request.
  // news: 12 leaves 5 rotating slots beside its 7 high-priority feeds.
  news: 12,
  politics: 9,
  opinions: 8,
  videos: 10,
  podcasts: 8,
  sports: 8,
  tech: 8,
  entertainment: 8,
  business: 8,
  lifestyle: 8,
  culture: 8,
};
const PRIORITY_FEED_MIN_ITEMS = 24; // high-priority feeds pull more items
const ARTICLE_IMAGE_CACHE_DURATION = 6 * 60 * 60 * 1000; // 6 hours
// Only the background warm path (runCategoryWarmFetch) calls
// enrichItemsWithArticleImages — the live request path (exports.handler via
// fetchFeeds) never does, so this bound only affects the hourly cron's
// wall-clock time, never a real visitor's page load.
const MAX_IMAGE_ENRICH_ITEMS = 10;
const IMAGE_ENRICH_CONCURRENCY = 5;
const PERMANENT_FEED_FAILURE_TTL = 6 * 60 * 60 * 1000; // 6 hours
const TRANSIENT_FEED_FAILURE_TTL = 30 * 60 * 1000; // 30 minutes
const SNAPSHOT_STALE_DURATION = 24 * 60 * 60 * 1000; // 24 hours
const SOURCE_OVERRIDE_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const SOURCE_PROFILE_MODULE_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const EXTERNAL_FEED_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const DEFAULT_FEED_TIMEOUT_MS = 7000;
const HIGH_PRIORITY_FEED_TIMEOUT_MS = 9000;
// Upper bound on a fresh fetch when no persisted snapshot exists yet (e.g. a
// fresh Blobs store). Leaves headroom for snapshot persistence and callers
// like sharedSummary/clusters that do more work after this returns.
const NO_SNAPSHOT_FETCH_DEADLINE_MS = 12000;
const inFlightFetches = new Map();
// Topic searches live-fetch at most this many empty buckets, in this order.
const SEARCH_LIVE_TOPUP_PRIORITY = [
  "news",
  "politics",
  "opinions",
  "business",
  "tech",
  "sports",
  "entertainment",
];
const SEARCH_MAX_LIVE_TOPUP_BUCKETS = 3;
const SEARCH_TOPUP_MIN_CACHED_ITEMS = 150;
// Every category needs this same stale-snapshot escape hatch, not just the
// four that originally had it — without it, a slow/hanging feed anywhere in
// a category's catalog runs out the full per-request wait instead of falling
// back to a snapshot that's already sitting in Blobs from the hourly warm
// cron, and the request eventually dies to the platform's hard function
// timeout instead of degrading gracefully.
const SOFT_TIMEOUT_BY_FEED_KEY = {
  news: 7000,
  politics: 7000,
  opinions: 5500,
  podcasts: 6500,
  videos: 7000,
  sports: 7000,
  tech: 7000,
  entertainment: 7000,
  business: 7000,
  lifestyle: 7000,
  culture: 7000,
};

const LOW_PRIORITY_FEED = "low";

// Warm-path-only persisted index tuning (does not affect live browsing/search caps above).
const WARM_ROTATION_WINDOW_MS = 60 * 60 * 1000; // 1 hour — matches the warmContent cron cadence
const WARM_SNAPSHOT_MAX_AGE_MS = 48 * 60 * 60 * 1000; // drop persisted items older than this
const WARM_SNAPSHOT_MAX_ITEMS = 350; // cap persisted snapshot size per category
// Extended-tier feeds the warm cron pulls per run, on top of the core feeds.
// Off the request path, so it can be well above the live cap: with ~30
// extended news feeds this refreshes every outlet every 3-4 hours, not ~17.
const WARM_EXTENDED_FEEDS_PER_RUN = 10;

const TOPIC_EXPANSIONS = {
  politics: [
    "politics",
    "election",
    "congress",
    "senate",
    "policy",
    "government",
    "white-house",
  ],
  business: [
    "business",
    "finance",
    "economy",
    "markets",
    "stocks",
    "wall-street",
  ],
  tech: [
    "tech",
    "technology",
    "ai",
    "artificial-intelligence",
    "software",
    "startups",
    "crypto",
  ],
  entertainment: [
    "entertainment",
    "movies",
    "film",
    "tv",
    "music",
    "hollywood",
    "awards",
    "celebrities",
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
  lifestyle: ["lifestyle", "health", "wellness", "travel", "food", "style"],
  culture: ["culture", "books", "arts", "ideas", "society", "fashion"],
  world: [
    "world",
    "international",
    "global",
    "geopolitics",
    "ukraine",
    "israel",
    "middle-east",
  ],
};

const FALLBACK_IMAGE_URLS = new Set([
  "https://images.unsplash.com/photo-1478737270239-2f02b77fc618?w=1600&q=85",
  "https://images.unsplash.com/photo-1586339949216-35c2747e98f8?w=1600&q=85",
  "https://images.unsplash.com/photo-1560169897-fc0cdbdfa4d5?w=1600&q=85",
  "https://images.unsplash.com/photo-1495020689067-958852a7765e?w=1600&q=85",
]);

function normalizeKeyPart(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

function stableHash(value = "") {
  const source = String(value || "");
  let hash = 0;
  for (let index = 0; index < source.length; index += 1) {
    hash = (Math.imul(31, hash) + source.charCodeAt(index)) | 0;
  }
  return String(Math.abs(hash));
}

function buildManagedSourceId(feedKey = "news", feed = {}) {
  return `${normalizeKeyPart(feedKey) || "news"}:${stableHash(`${String(feed?.source || "").trim()}|${String(feed?.url || "").trim()}`)}`;
}

function buildManagedSourceKey(sourceId = "") {
  return `sources/${String(sourceId || "").trim()}`;
}

function normalizePublishedAt(value) {
  const plain = toPlainText(value).trim();
  if (!plain) return "";

  const parsed = new Date(plain);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString();
  }

  return "";
}

function toPublishedAtEpoch(value) {
  const normalized = normalizePublishedAt(value);
  if (!normalized) return 0;
  const epoch = Date.parse(normalized);
  return Number.isNaN(epoch) ? 0 : epoch;
}

function buildSourceSlug(value = "") {
  return normalizeKeyPart(value) || "unknown-source";
}

function normalizeDynamicFeed(feedKey = "news", feed = {}) {
  if (!feed || typeof feed !== "object") return null;

  const provider = String(feed.provider || "rss")
    .trim()
    .toLowerCase();
  const source = String(feed.source || "").trim();
  const url = String(feed.url || "").trim();

  if (!source) return null;
  if (provider === "rss" && !url) return null;

  return {
    ...feed,
    feedKey,
    provider,
    source,
    url:
      url ||
      (provider === "newsapi"
        ? "https://newsapi.org"
        : provider === "gnews"
          ? "https://gnews.io"
          : ""),
    priority: String(feed.priority || "normal").trim() || "normal",
    category: String(feed.category || feedKey || "news").trim(),
    tags: Array.isArray(feed.tags)
      ? feed.tags.map((tag) => String(tag).trim()).filter(Boolean)
      : [],
    maxItems: Number.isFinite(feed.maxItems) ? feed.maxItems : undefined,
    disabled: feed.disabled === true,
  };
}

function parseGroupedFeedConfig(rawValue = "") {
  if (!rawValue) return new Map();

  try {
    const parsed = JSON.parse(rawValue);
    const grouped = new Map();

    const pushFeed = (feedKey, feed) => {
      const normalized = normalizeDynamicFeed(feedKey, feed);
      if (!normalized) return;
      const bucket = grouped.get(feedKey) || [];
      bucket.push(normalized);
      grouped.set(feedKey, bucket);
    };

    if (Array.isArray(parsed)) {
      parsed.forEach((feed) => {
        const feedKey = normalizeKeyPart(feed?.feedKey || "news") || "news";
        pushFeed(feedKey, feed);
      });
    } else if (parsed && typeof parsed === "object") {
      Object.entries(parsed).forEach(([feedKey, feeds]) => {
        if (!Array.isArray(feeds)) return;
        feeds.forEach((feed) =>
          pushFeed(normalizeKeyPart(feedKey) || "news", feed),
        );
      });
    }

    return grouped;
  } catch (error) {
    console.warn("[RSS] Failed to parse grouped feed config:", error.message);
    return new Map();
  }
}

function mergeGroupedFeeds(...groups) {
  const merged = new Map();

  groups.forEach((group) => {
    if (!(group instanceof Map)) return;
    group.forEach((feeds, feedKey) => {
      const bucket = merged.get(feedKey) || [];
      bucket.push(...feeds);
      merged.set(feedKey, bucket);
    });
  });

  return merged;
}

function getExternalFeedCatalog() {
  if (
    externalFeedCatalogCache.groups &&
    Date.now() < externalFeedCatalogCache.expiresAt
  ) {
    return externalFeedCatalogCache.groups;
  }

  const additionalFeeds = parseGroupedFeedConfig(
    process.env.ADDITIONAL_RSS_FEEDS,
  );
  const providerFeeds = parseGroupedFeedConfig(
    process.env.EXTERNAL_NEWS_PROVIDERS,
  );
  const merged = mergeGroupedFeeds(additionalFeeds, providerFeeds);

  externalFeedCatalogCache = {
    groups: merged,
    expiresAt: Date.now() + EXTERNAL_FEED_CACHE_TTL,
  };

  return merged;
}

function getConfiguredFeedCatalog(feedKey = "news") {
  const staticFeeds = Array.isArray(RSS_FEEDS[feedKey])
    ? RSS_FEEDS[feedKey]
    : [];
  const dynamicFeeds = getExternalFeedCatalog().get(feedKey) || [];
  const seen = new Set();

  return [...staticFeeds, ...dynamicFeeds].filter((feed) => {
    if (!feed) return false;
    const key = `${String(feed.provider || "rss")
      .trim()
      .toLowerCase()}|${String(feed.url || "")
      .trim()
      .toLowerCase()}|${String(feed.source || "")
      .trim()
      .toLowerCase()}`;
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function getSourceOverrideMap() {
  if (sourceOverrideCache.map && Date.now() < sourceOverrideCache.expiresAt) {
    return sourceOverrideCache.map;
  }

  try {
    const { blobs } = await listJson(STORE_NAMES.sources, {
      prefix: "sources/",
    });
    const entries = await Promise.all(
      blobs.map(async (blob) => {
        const item = await getJson(STORE_NAMES.sources, blob.key);
        return item ? [item.id, item] : null;
      }),
    );

    const nextMap = new Map(entries.filter(Boolean));
    sourceOverrideCache = {
      map: nextMap,
      expiresAt: Date.now() + SOURCE_OVERRIDE_CACHE_TTL,
    };
    return nextMap;
  } catch (error) {
    console.warn("[SOURCES] Failed to read source overrides:", error.message);
    return new Map();
  }
}

async function getSourceProfileModule() {
  if (
    sourceProfileModuleCache.module !== null &&
    Date.now() < sourceProfileModuleCache.expiresAt
  ) {
    return sourceProfileModuleCache.module;
  }

  try {
    const moduleUrl = pathToFileURL(
      path.resolve(__dirname, "../../src/utils/sourceProfiles.js"),
    ).href;
    const module = await import(moduleUrl);
    sourceProfileModuleCache = {
      module,
      expiresAt: Date.now() + SOURCE_PROFILE_MODULE_CACHE_TTL,
    };
    return module;
  } catch (error) {
    sourceProfileModuleCache = {
      module: false,
      expiresAt: Date.now() + SOURCE_PROFILE_MODULE_CACHE_TTL,
    };
    console.warn(
      "[SOURCES] Failed to load frontend source profiles for governance seeding:",
      error.message,
    );
    return null;
  }
}

function findSeededSourceProfile(sourceProfileModule, sourceName = "") {
  if (!sourceProfileModule?.SOURCE_REGISTRY?.length) {
    return null;
  }

  const normalizedName = String(sourceName || "")
    .trim()
    .toLowerCase();
  if (!normalizedName) {
    return null;
  }

  return (
    sourceProfileModule.SOURCE_REGISTRY.find((profile) => {
      const names = Array.isArray(profile?.names) ? profile.names : [];
      return [profile?.displayName, ...names].filter(Boolean).some(
        (candidate) =>
          String(candidate || "")
            .trim()
            .toLowerCase() === normalizedName,
      );
    }) || null
  );
}

function resolveSeededTrustScore(sourceProfileModule, seededProfile = null) {
  if (!seededProfile || !sourceProfileModule?.getTrustDescriptorForProfile) {
    return null;
  }

  const trust = sourceProfileModule.getTrustDescriptorForProfile(seededProfile);
  return Number.isFinite(Number(trust?.score)) ? Number(trust.score) : null;
}

async function buildManagedSourceRecord(
  feedKey = "news",
  feed = {},
  override = null,
) {
  const id = buildManagedSourceId(feedKey, feed);
  const sourceProfileModule = await getSourceProfileModule();
  const seededProfile = findSeededSourceProfile(
    sourceProfileModule,
    String(feed?.source || "").trim(),
  );
  const seededTrustScore = resolveSeededTrustScore(
    sourceProfileModule,
    seededProfile,
  );

  return {
    id,
    feedKey,
    source: String(feed?.source || "").trim() || "Unknown Source",
    url: String(feed?.url || "").trim(),
    priority: String(feed?.priority || "").trim() || "normal",
    provider: String(feed?.provider || "rss").trim() || "rss",
    category: String(feed?.category || "").trim() || feedKey,
    tags: Array.isArray(feed?.tags) ? feed.tags : [],
    maxItems: Number(feed?.maxItems || 0) || null,
    disabled: feed?.disabled === true,
    active: override?.active !== false,
    updatedAt: override?.updatedAt || null,
    ownershipName:
      override?.ownershipName || seededProfile?.ownershipName || null,
    ownershipType:
      override?.ownershipType || seededProfile?.ownershipType || null,
    ownershipSummary:
      override?.ownershipSummary || seededProfile?.ownershipSummary || null,
    fundingModel: override?.fundingModel || seededProfile?.fundingModel || null,
    perspectiveKey:
      override?.perspectiveKey || seededProfile?.perspectiveKey || null,
    perspectiveLabel:
      override?.perspectiveLabel || seededProfile?.perspectiveLabel || null,
    factualityLabel:
      override?.factualityLabel || seededProfile?.factualityLabel || null,
    methodologyNote:
      override?.methodologyNote || seededProfile?.methodologyNote || null,
    trustScore: Number.isFinite(Number(override?.trustScore))
      ? Number(override.trustScore)
      : seededTrustScore,
    notes: override?.notes || null,
  };
}

async function getManagedSources(feedKeys = Object.keys(RSS_FEEDS)) {
  const overrideMap = await getSourceOverrideMap();
  const groups = await Promise.all(
    feedKeys.map(async (feedKey) =>
      Promise.all(
        getConfiguredFeedCatalog(feedKey)
          .filter((feed) => feed?.disabled !== true)
          .map((feed) =>
            buildManagedSourceRecord(
              feedKey,
              feed,
              overrideMap.get(buildManagedSourceId(feedKey, feed)) || null,
            ),
          ),
      ),
    ),
  );

  return groups.flat();
}

async function getEffectiveFeedList(feedKey = "news", feedList = []) {
  const overrideMap = await getSourceOverrideMap();
  return (Array.isArray(feedList) ? feedList : []).filter((feed) => {
    if (feed?.disabled === true) {
      return false;
    }

    const sourceId = buildManagedSourceId(feedKey, feed);
    const override = overrideMap.get(sourceId);
    return override?.active !== false;
  });
}

function mapNewsApiCategory(category = "") {
  const normalized = normalizeKeyPart(category);
  if (normalized === "tech") return "technology";
  if (normalized === "lifestyle" || normalized === "culture") return "general";
  if (normalized === "politics") return "general";
  return normalized || "general";
}

function buildProviderQuery(feedConfig = {}, options = {}) {
  const context = options.contextRelevance || {};
  return String(
    context.search ||
      feedConfig.defaultQuery ||
      context.category ||
      feedConfig.category ||
      options.feedKey ||
      "news",
  ).trim();
}

function normalizeProviderItems(items = [], feedConfig = {}, options = {}) {
  const sourceId = buildManagedSourceId(options.feedKey || "news", feedConfig);
  const sourceKey = buildManagedSourceKey(sourceId);

  return (Array.isArray(items) ? items : []).map((item) => ({
    ...item,
    sourceId,
    sourceKey,
    sourceSlug: buildSourceSlug(item.source || feedConfig.source),
    canonicalUrl:
      normalizeUrl(item.canonicalUrl || item.url || item.link) || "",
    publishedAt: normalizePublishedAt(item.publishedAt || item.timestamp),
    publishedAtEpoch: toPublishedAtEpoch(item.publishedAt || item.timestamp),
    _feedUrl: feedConfig.url,
  }));
}

async function parseNewsApiFeed(feedConfig = {}, options = {}) {
  const apiKey = String(process.env.NEWS_API_KEY || "").trim();
  if (!apiKey) return [];

  const requestedMaxItems = options.maxItems ?? MAX_ITEMS_PER_FEED;
  const query = buildProviderQuery(feedConfig, options);
  const category = mapNewsApiCategory(
    (options.contextRelevance || {}).category ||
      feedConfig.category ||
      options.feedKey,
  );
  const useSearch = Boolean(
    (options.contextRelevance || {}).search || feedConfig.defaultQuery,
  );
  const endpoint = useSearch
    ? "https://newsapi.org/v2/everything"
    : "https://newsapi.org/v2/top-headlines";
  const params = useSearch
    ? {
        apiKey,
        q: query,
        language: feedConfig.language || "en",
        sortBy: "publishedAt",
        pageSize: requestedMaxItems,
      }
    : {
        apiKey,
        category,
        language: feedConfig.language || "en",
        country: feedConfig.country || "us",
        pageSize: requestedMaxItems,
      };

  const response = await axios.get(endpoint, {
    timeout: resolveFeedTimeout(feedConfig),
    params,
  });

  return normalizeProviderItems(
    (response?.data?.articles || []).map((item) => ({
      title: stripHtml(item?.title || "Untitled"),
      description: stripHtml(item?.description || ""),
      content: stripHtml(item?.content || item?.description || ""),
      url: toPlainText(item?.url),
      link: toPlainText(item?.url),
      canonicalUrl: normalizeUrl(item?.url) || "",
      image: toPlainText(item?.urlToImage),
      source: toPlainText(item?.source?.name || feedConfig.source),
      author: toPlainText(item?.author),
      publishedAt: normalizePublishedAt(item?.publishedAt),
      category:
        toPlainText(feedConfig.category || options.feedKey || "News") || "News",
    })),
    feedConfig,
    options,
  );
}

async function parseGNewsFeed(feedConfig = {}, options = {}) {
  const apiKey = String(process.env.GNEWS_API_KEY || "").trim();
  if (!apiKey) return [];

  const requestedMaxItems = options.maxItems ?? MAX_ITEMS_PER_FEED;
  const query = buildProviderQuery(feedConfig, options);
  const response = await axios.get(
    String(feedConfig.endpoint || "https://gnews.io/api/v4/search"),
    {
      timeout: resolveFeedTimeout(feedConfig),
      params: {
        token: apiKey,
        q: query,
        lang: feedConfig.language || "en",
        country: feedConfig.country || "us",
        max: requestedMaxItems,
      },
    },
  );

  return normalizeProviderItems(
    (response?.data?.articles || []).map((item) => ({
      title: stripHtml(item?.title || "Untitled"),
      description: stripHtml(item?.description || ""),
      content: stripHtml(item?.content || item?.description || ""),
      url: toPlainText(item?.url),
      link: toPlainText(item?.url),
      canonicalUrl: normalizeUrl(item?.url) || "",
      image: toPlainText(item?.image),
      source: toPlainText(item?.source?.name || feedConfig.source),
      author: toPlainText(item?.source?.name || feedConfig.source),
      publishedAt: normalizePublishedAt(item?.publishedAt),
      category:
        toPlainText(feedConfig.category || options.feedKey || "News") || "News",
    })),
    feedConfig,
    options,
  );
}

function buildSnapshotKey(cacheKey) {
  return `snapshots/${normalizeKeyPart(cacheKey) || "news"}`;
}

function buildSearchCacheKey(searchTerm = "", options = {}) {
  const mode = options.strictSearch ? "strict" : "relaxed";
  const fallback = options.allowRelaxedFallback ? "fallback" : "no-fallback";
  const minResults = Number(options.strictMinimum || 6) || 6;
  return `search:${normalizeKeyPart(searchTerm) || "all"}:${mode}:${fallback}:${minResults}`;
}

function normalizeRequestCategory(category = "") {
  const normalized = toLowerSearchText(category).trim();
  return normalized && normalized !== "news" ? normalized : "";
}

function buildTopicContextTokens(category = "", searchTerm = "") {
  const source = `${category || ""} ${searchTerm || ""}`;
  const normalized = toLowerSearchText(source)
    .split(/\s+/)
    .filter((token) => token.length >= 2);

  const expanded = new Set(normalized);
  Object.entries(TOPIC_EXPANSIONS).forEach(([topicKey, keywords]) => {
    const matched = [topicKey, ...keywords].some(
      (keyword) =>
        normalized.includes(keyword) ||
        normalized.some(
          (token) => keyword.includes(token) || token.includes(keyword),
        ),
    );

    if (matched) {
      expanded.add(topicKey);
      keywords.forEach((keyword) => expanded.add(keyword));
    }
  });

  return Array.from(expanded);
}

function scoreFeedContext(feed = {}, context = {}) {
  const tokens = buildTopicContextTokens(context.category, context.search);
  if (tokens.length === 0) return 0;

  const tagSet = new Set(
    Array.isArray(feed?.tags)
      ? feed.tags.map((tag) => toLowerSearchText(tag).trim()).filter(Boolean)
      : [],
  );
  const searchable = toLowerSearchText(
    [
      feed?.source,
      feed?.category,
      ...(Array.isArray(feed?.tags) ? feed.tags : []),
    ]
      .filter(Boolean)
      .join(" "),
  );

  let score = 0;
  tokens.forEach((token) => {
    if (!token) return;
    if (tagSet.has(token)) {
      score += 3;
      return;
    }

    if (searchable.includes(token)) {
      score += 1;
    }
  });

  return score;
}

function prioritizeFeedsForContext(
  feedKey = "news",
  feedList = [],
  context = {},
) {
  if (feedKey !== "podcasts") {
    return feedList;
  }

  const scoredFeeds = (Array.isArray(feedList) ? feedList : []).map(
    (feed, index) => ({
      feed,
      index,
      score: scoreFeedContext(feed, context),
    }),
  );

  if (!scoredFeeds.some((entry) => entry.score > 0)) {
    return feedList;
  }

  return scoredFeeds
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .map((entry) => entry.feed);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildFeedHealthKey(feedConfig = {}) {
  return `feeds/${stableHash(feedConfig.url || feedConfig.source || "feed")}`;
}

function resolveFeedTimeout(feedConfig = {}) {
  if (Number.isFinite(feedConfig?.timeoutMs) && feedConfig.timeoutMs > 0) {
    return feedConfig.timeoutMs;
  }

  return feedConfig?.priority === "high"
    ? HIGH_PRIORITY_FEED_TIMEOUT_MS
    : DEFAULT_FEED_TIMEOUT_MS;
}

function isFreshTimestamp(timestamp, maxAge = CACHE_DURATION) {
  const parsed = Date.parse(timestamp || "");
  if (Number.isNaN(parsed)) return false;
  return Date.now() - parsed < maxAge;
}

async function getPersistedSnapshot(cacheKey, maxAge = CACHE_DURATION) {
  try {
    const snapshot = await getJsonWithMetadata(
      STORE_NAMES.articles,
      buildSnapshotKey(cacheKey),
    );
    if (!snapshot || !snapshot.data) return null;
    if (!isFreshTimestamp(snapshot.data.timestamp, maxAge)) return null;
    return snapshot.data;
  } catch (error) {
    console.warn(
      `[SNAPSHOT] Failed to read persisted snapshot for ${cacheKey}:`,
      error.message,
    );
    return null;
  }
}

async function persistSnapshot(cacheKey, items = [], context = {}) {
  if (!Array.isArray(items) || items.length === 0) return;

  const payload = {
    cacheKey,
    items,
    count: items.length,
    timestamp: new Date().toISOString(),
    context,
  };

  try {
    await setJson(STORE_NAMES.articles, buildSnapshotKey(cacheKey), payload, {
      metadata: {
        cacheKey,
        type: String(context.type || "").slice(0, 40),
        category: String(context.category || "").slice(0, 40),
        updatedAt: payload.timestamp,
      },
    });
  } catch (error) {
    console.warn(
      `[SNAPSHOT] Failed to persist snapshot for ${cacheKey}:`,
      error.message,
    );
  }
}

function chunkFeedList(list = [], size) {
  if (!Array.isArray(list) || list.length === 0) return [[]];
  if (!Number.isFinite(size) || size <= 0) return [list];

  const chunks = [];
  for (let i = 0; i < list.length; i += size) {
    chunks.push(list.slice(i, i + size));
  }
  return chunks;
}

// Merge freshly-fetched items into a category's existing persisted snapshot,
// then prune by recency/count as an explicit second pass — dedupeItems/mergeItems
// picks survivors by content quality, not recency, so pruning can't be left to it.
function mergeAndPruneSnapshotItems(existingItems = [], freshItems = [], options = {}) {
  const maxAge = options.maxAge ?? WARM_SNAPSHOT_MAX_AGE_MS;
  const maxItems = options.maxItems ?? WARM_SNAPSHOT_MAX_ITEMS;

  const merged = dedupeItems([
    ...(Array.isArray(existingItems) ? existingItems : []),
    ...(Array.isArray(freshItems) ? freshItems : []),
  ]);

  const now = Date.now();
  const recent = merged.filter((item) => {
    const publishedAt =
      Number(item.publishedAtEpoch) || toPublishedAtEpoch(item.publishedAt);
    return publishedAt > 0 && now - publishedAt <= maxAge;
  });

  return recent
    .sort((a, b) => (Number(b.publishedAtEpoch) || 0) - (Number(a.publishedAtEpoch) || 0))
    .slice(0, maxItems);
}

// Warm-only fetch: always includes a category's high-priority ("core") feeds,
// plus a rotating chunk of the remaining ("extended") registry feeds picked
// deterministically from wall-clock time — no persisted cursor needed, so it's
// immune to cold starts and overlapping cron invocations. Results are merged
// into (not overwritten onto) the category's persisted Blobs snapshot, which
// search reads as a fallback when its own in-memory cache is cold (see below).
// The live user-request path (exports.handler) never calls this — zero impact
// on browsing/search latency.
async function runCategoryWarmFetch(feedKey) {
  const fullCatalog = await getEffectiveFeedList(
    feedKey,
    prependBundleFeed(getConfiguredFeedCatalog(feedKey), feedKey),
  );

  if (fullCatalog.length === 0) {
    return { feedKey, fetched: 0, total: 0, chunkIndex: 0, chunkCount: 0 };
  }

  const coreFeeds = fullCatalog.filter((feed) => feed?.priority === "high");
  const extendedFeeds = fullCatalog.filter((feed) => feed?.priority !== "high");

  // Rotate through the extended tier in chunks rather than fetching all of it
  // every hour; never smaller than the live request's rotating slots.
  const targetTotal = getMaxFeedsForKey(feedKey);
  const chunkSize = Math.max(
    targetTotal - coreFeeds.length,
    WARM_EXTENDED_FEEDS_PER_RUN,
  );
  const chunks = chunkFeedList(extendedFeeds, chunkSize);
  const chunkIndex = Math.floor(Date.now() / WARM_ROTATION_WINDOW_MS) % chunks.length;
  const extendedSlice = chunks[chunkIndex] || [];

  const feedsToFetch = [...coreFeeds, ...extendedSlice];
  if (feedsToFetch.length === 0) {
    return { feedKey, fetched: 0, total: 0, chunkIndex, chunkCount: chunks.length };
  }

  const freshItems = await fetchFeeds(feedsToFetch, {
    feedKey,
    maxFeeds: feedsToFetch.length, // exact-length list — selectFeedsForRequest passes it through unmodified
    disableRotation: true, // this function drives its own rotation; don't also advance the live-request offset
  });

  // Real per-article image scraping only ever runs here, off the hourly warm
  // cron — never a live visitor's request. If it fails for any reason, fall
  // back to the un-enriched items rather than losing this category's warm
  // cycle entirely.
  let enrichedFreshItems = freshItems;
  try {
    enrichedFreshItems = await enrichItemsWithArticleImages(freshItems);
  } catch (error) {
    console.warn(
      `Article image enrichment failed for ${feedKey}:`,
      error?.message || error,
    );
  }

  const existingSnapshot = await getPersistedSnapshot(
    feedKey,
    WARM_SNAPSHOT_MAX_AGE_MS,
  );
  const mergedItems = mergeAndPruneSnapshotItems(
    existingSnapshot?.items || [],
    enrichedFreshItems,
  );

  await persistSnapshot(feedKey, mergedItems, {
    type: "warm",
    category: feedKey,
    chunkIndex,
    chunkCount: chunks.length,
    coreCount: coreFeeds.length,
    extendedFetched: extendedSlice.length,
  });

  return {
    feedKey,
    fetched: feedsToFetch.length,
    total: mergedItems.length,
    chunkIndex,
    chunkCount: chunks.length,
  };
}

async function recordFeedHealth(feedConfig = {}, update = {}) {
  if (!feedConfig?.url) return;

  const key = buildFeedHealthKey(feedConfig);

  try {
    const existing = await getJson(STORE_NAMES.feeds, key);
    const nextValue = {
      feedKey: key,
      url: feedConfig.url,
      source: feedConfig.source || "Unknown Source",
      status: update.status || existing?.status || "unknown",
      lastHttpStatus: update.httpStatus ?? existing?.lastHttpStatus ?? null,
      lastMessage: update.message || existing?.lastMessage || "",
      itemCount: Number(update.itemCount ?? existing?.itemCount ?? 0),
      successCount:
        Number(existing?.successCount || 0) +
        (update.status === "healthy" ? 1 : 0),
      failureCount:
        Number(existing?.failureCount || 0) +
        (update.status === "failed" ? 1 : 0),
      lastSuccessAt:
        update.status === "healthy"
          ? new Date().toISOString()
          : existing?.lastSuccessAt || null,
      lastFailureAt:
        update.status === "failed"
          ? new Date().toISOString()
          : existing?.lastFailureAt || null,
      updatedAt: new Date().toISOString(),
    };

    await setJson(STORE_NAMES.feeds, key, nextValue, {
      metadata: {
        status: nextValue.status,
        source: String(nextValue.source || "").slice(0, 80),
        updatedAt: nextValue.updatedAt,
      },
    });
  } catch (error) {
    console.warn(
      `[FEEDS] Failed to persist feed health for ${feedConfig.source || feedConfig.url}:`,
      error.message,
    );
  }
}

function toPlainText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);

  if (Array.isArray(value)) {
    return value.map(toPlainText).filter(Boolean).join(" ");
  }

  if (typeof value === "object") {
    const preferredKeys = [
      "_",
      "name",
      "term",
      "label",
      "title",
      "text",
      "value",
    ];
    for (const key of preferredKeys) {
      if (key in value) {
        const textValue = toPlainText(value[key]);
        if (textValue) return textValue;
      }
    }

    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }

  return "";
}

function toLowerSearchText(value) {
  return toPlainText(value).toLowerCase();
}

function tokenizeSearchText(value) {
  return toLowerSearchText(value)
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 2);
}

function damerauLevenshteinDistance(a = "", b = "") {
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
}

function tokenMatches(queryToken, candidateToken) {
  if (!queryToken || !candidateToken) return false;
  if (queryToken === candidateToken) return true;
  if (
    candidateToken.startsWith(queryToken) ||
    queryToken.startsWith(candidateToken)
  )
    return true;

  const minLength = Math.min(queryToken.length, candidateToken.length);
  if (minLength < 5) return false;
  // Edit distance is at least the length difference — skip the O(n·m) matrix
  // for pairs that can't be within one edit (most of them).
  if (Math.abs(queryToken.length - candidateToken.length) > 1) return false;

  // Allow lightweight typo tolerance for longer words: e.g., "meixco" -> "mexico"
  return damerauLevenshteinDistance(queryToken, candidateToken) <= 1;
}

function countTokenHits(fieldTokens = [], queryTokens = []) {
  let score = 0;
  const matchedQueryTokens = new Set();

  queryTokens.forEach((queryToken) => {
    for (const candidateToken of fieldTokens) {
      if (!tokenMatches(queryToken, candidateToken)) continue;

      matchedQueryTokens.add(queryToken);
      score += queryToken === candidateToken ? 1 : 0.65;
      break;
    }
  });

  return { score, matchedCount: matchedQueryTokens.size };
}

function evaluateSearchRelevance(item = {}, query = "", options = {}) {
  const queryTokens = tokenizeSearchText(query);
  if (queryTokens.length === 0) {
    return {
      isMatch: true,
      score: 0,
      rationale: { title: 0, body: 0, meta: 0, matchedQueryTokens: 0 },
    };
  }

  const strictMode = Boolean(options.strictMode);

  const titleTokens = tokenizeSearchText(item.title);
  const descriptionTokens = tokenizeSearchText(item.description);
  const contentTokens = tokenizeSearchText(item.content);
  const metaTokens = tokenizeSearchText(
    `${item.source || ""} ${item.category || ""} ${(item.tags || []).join(" ")}`,
  );

  const titleHits = countTokenHits(titleTokens, queryTokens);
  const descriptionHits = countTokenHits(descriptionTokens, queryTokens);
  const contentHits = countTokenHits(contentTokens, queryTokens);
  const metaHits = countTokenHits(metaTokens, queryTokens);

  const bodyScore = descriptionHits.score + contentHits.score * 0.8;
  const weightedScore =
    titleHits.score * 7 + bodyScore * 4 + metaHits.score * 1.5;

  const matchedQueryTokens = new Set([
    ...queryTokens.filter((token) =>
      titleTokens.some((candidate) => tokenMatches(token, candidate)),
    ),
    ...queryTokens.filter((token) =>
      descriptionTokens.some((candidate) => tokenMatches(token, candidate)),
    ),
    ...queryTokens.filter((token) =>
      contentTokens.some((candidate) => tokenMatches(token, candidate)),
    ),
    ...queryTokens.filter((token) =>
      metaTokens.some((candidate) => tokenMatches(token, candidate)),
    ),
  ]);

  const coverageRequired = strictMode
    ? queryTokens.length === 1
      ? 1
      : Math.ceil(queryTokens.length * 0.7)
    : queryTokens.length === 1
      ? 1
      : Math.ceil(queryTokens.length * 0.6);
  const hasEnoughCoverage = matchedQueryTokens.size >= coverageRequired;

  // Enforce substance: in strict mode reject title-only weak matches for single-word queries.
  const hasBodySupport = bodyScore >= 0.8;
  const singleWordTitleOnly =
    strictMode &&
    queryTokens.length === 1 &&
    titleHits.score > 0 &&
    !hasBodySupport &&
    metaHits.score === 0;
  const passesThreshold = weightedScore >= (strictMode ? 9.5 : 7.5);

  const isMatch = hasEnoughCoverage && passesThreshold && !singleWordTitleOnly;

  return {
    isMatch,
    score: Number(weightedScore.toFixed(2)),
    rationale: {
      mode: strictMode ? "strict" : "relaxed",
      title: Number(titleHits.score.toFixed(2)),
      body: Number(bodyScore.toFixed(2)),
      meta: Number(metaHits.score.toFixed(2)),
      matchedQueryTokens: matchedQueryTokens.size,
    },
  };
}

function normalizeTitle(value) {
  return toLowerSearchText(value)
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(value) {
  const raw = toPlainText(value).trim();
  if (!raw) return "";

  try {
    const parsed = new URL(raw);
    parsed.hash = "";

    const trackingParams = [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "fbclid",
      "gclid",
      "mc_cid",
      "mc_eid",
      "guccounter",
      "cmpid",
      "ocid",
      "ref",
      "ref_src",
      "ref_url",
      "source",
      "spm",
      "igshid",
    ];

    trackingParams.forEach((param) => parsed.searchParams.delete(param));

    const normalizedPath = parsed.pathname.replace(/\/+$/, "");
    const normalizedSearch = parsed.searchParams.toString();
    const searchSuffix = normalizedSearch ? `?${normalizedSearch}` : "";

    return `${parsed.origin}${normalizedPath}${searchSuffix}`;
  } catch {
    return raw.split("#")[0];
  }
}

function isFallbackImage(imageUrl) {
  return FALLBACK_IMAGE_URLS.has(toPlainText(imageUrl));
}

// A thum.io URL is a live-rendered screenshot placeholder, not a real
// per-article photo — treat it the same as "needs enrichment" so the warm
// path has a chance to replace it with a scraped og:image.
function isThumbnailPreviewImage(imageUrl) {
  return toPlainText(imageUrl).includes("image.thum.io");
}

function getArticlePreviewImage(articleUrl) {
  const normalizedUrl = normalizeUrl(articleUrl);
  if (!normalizedUrl || !/^https?:\/\//i.test(normalizedUrl)) return null;
  return `https://image.thum.io/get/width/1200/noanimate/${encodeURIComponent(normalizedUrl)}`;
}

function toInt(value) {
  const parsed = parseInt(String(value || "").trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function getImageDimensionHints(url = "") {
  const normalized = toPlainText(url).trim();
  const hints = { width: 0, height: 0 };
  if (!normalized) return hints;

  const sizeSuffixMatch = normalized.match(
    /[-_](\d{2,4})x(\d{2,4})(?=\.(?:jpg|jpeg|png|webp|avif|gif))/i,
  );
  if (sizeSuffixMatch) {
    hints.width = toInt(sizeSuffixMatch[1]);
    hints.height = toInt(sizeSuffixMatch[2]);
  }

  try {
    const parsed = new URL(normalized);
    const widthParam =
      parsed.searchParams.get("width") ||
      parsed.searchParams.get("w") ||
      parsed.searchParams.get("max_width") ||
      parsed.searchParams.get("imgw");
    const heightParam =
      parsed.searchParams.get("height") ||
      parsed.searchParams.get("h") ||
      parsed.searchParams.get("max_height") ||
      parsed.searchParams.get("imgh");
    const resizeParam =
      parsed.searchParams.get("resize") || parsed.searchParams.get("size");

    hints.width = hints.width || toInt(widthParam);
    hints.height = hints.height || toInt(heightParam);

    if (resizeParam && (!hints.width || !hints.height)) {
      const resizeMatch = String(resizeParam).match(/(\d{2,4})[^\d]+(\d{2,4})/);
      if (resizeMatch) {
        hints.width = hints.width || toInt(resizeMatch[1]);
        hints.height = hints.height || toInt(resizeMatch[2]);
      }
    }
  } catch {
    // noop
  }

  return hints;
}

function enhanceImageUrl(rawUrl = "") {
  const normalized = toPlainText(rawUrl).trim();
  if (!normalized) return normalized;

  let upgraded = normalized.replace(
    /[-_](\d{2,4})x(\d{2,4})(?=\.(?:jpg|jpeg|png|webp|avif|gif))/i,
    "",
  );

  try {
    const parsed = new URL(upgraded);
    const widthKeys = ["w", "width", "max_width", "imgw"];
    const heightKeys = ["h", "height", "max_height", "imgh"];

    widthKeys.forEach((key) => {
      const current = toInt(parsed.searchParams.get(key));
      if (current > 0 && current < 900) {
        parsed.searchParams.set(key, "1400");
      }
    });

    heightKeys.forEach((key) => {
      const current = toInt(parsed.searchParams.get(key));
      if (current > 0 && current < 550) {
        parsed.searchParams.set(key, "900");
      }
    });

    const quality = toInt(
      parsed.searchParams.get("q") || parsed.searchParams.get("quality"),
    );
    if (quality > 0 && quality < 75) {
      if (parsed.searchParams.has("q")) parsed.searchParams.set("q", "85");
      if (parsed.searchParams.has("quality"))
        parsed.searchParams.set("quality", "85");
    }

    upgraded = parsed.toString();
  } catch {
    // noop
  }

  upgraded = upgraded
    .replace(/=s(\d{2,4})(?:-[\w-]+)?(?=$|&|\?)/i, "=s1600")
    .replace(/\/thumb\//i, "/");

  return upgraded;
}

function scoreImageCandidate(url = "") {
  const normalized = toPlainText(url).trim();
  if (!normalized || !isValidImageUrl(normalized)) return -1000;

  const lower = normalized.toLowerCase();
  const { width, height } = getImageDimensionHints(normalized);
  let score = 0;

  if (width >= 1400) score += 12;
  else if (width >= 1000) score += 8;
  else if (width >= 700) score += 4;
  else if (width > 0 && width < 500) score -= 8;

  if (height >= 800) score += 6;
  else if (height > 0 && height < 350) score -= 5;

  if (width > 0 && height > 0) {
    const area = width * height;
    if (area >= 800000) score += 6;
    else if (area < 180000) score -= 6;
  }

  if (/maxres|original|orig|2048|1600|full|large/i.test(lower)) score += 5;
  if (/thumb|thumbnail|small|avatar|icon|sprite/i.test(lower)) score -= 7;
  if (/\.(jpg|jpeg|png|webp|avif)(\?|$)/i.test(lower)) score += 1;

  return score;
}

function pickBestImageCandidate(candidates = []) {
  const unique = [];
  const seen = new Set();

  candidates.forEach((candidate) => {
    const enhanced = enhanceImageUrl(candidate);
    if (!enhanced || seen.has(enhanced)) return;
    seen.add(enhanced);
    unique.push(enhanced);
  });

  const scored = unique
    .map((url) => ({ url, score: scoreImageCandidate(url) }))
    .filter((entry) => entry.score > -900)
    .sort((a, b) => b.score - a.score);

  return scored[0]?.url || null;
}

function getDedupKey(item = {}) {
  const normalizedUrl = normalizeUrl(item.url || item.link);
  if (normalizedUrl) return `url:${normalizedUrl}`;

  const normalizedHeadline = normalizeTitle(item.title);
  const normalizedSource = normalizeTitle(item.source);
  return `title:${normalizedSource}|${normalizedHeadline}`;
}

function scoreItemQuality(item = {}) {
  let score = 0;

  if (normalizeUrl(item.url || item.link)) score += 6;
  if (toPlainText(item.description).length >= 80) score += 4;
  if (toPlainText(item.content).length >= 150) score += 4;

  const image = toPlainText(item.image);
  if (image) {
    score += isFallbackImage(image) ? 1 : 8;
  }

  const publishedAt =
    Number(item.publishedAtEpoch) || toPublishedAtEpoch(item.publishedAt);
  if (publishedAt > 0) {
    score += 2;
  }

  return score;
}

function mergeItems(primary = {}, secondary = {}) {
  const primaryScore = scoreItemQuality(primary);
  const secondaryScore = scoreItemQuality(secondary);
  const best = primaryScore >= secondaryScore ? primary : secondary;
  const other = best === primary ? secondary : primary;

  return {
    ...other,
    ...best,
    url: normalizeUrl(best.url || best.link || other.url || other.link),
    link: normalizeUrl(best.link || best.url || other.link || other.url),
    canonicalUrl:
      normalizeUrl(
        best.canonicalUrl ||
          best.url ||
          best.link ||
          other.canonicalUrl ||
          other.url ||
          other.link,
      ) || "",
    title: toPlainText(best.title || other.title),
    description: toPlainText(best.description || other.description),
    content: toPlainText(best.content || other.content),
    source: toPlainText(best.source || other.source),
    sourceId: toPlainText(best.sourceId || other.sourceId),
    sourceKey: toPlainText(best.sourceKey || other.sourceKey),
    sourceSlug: toPlainText(best.sourceSlug || other.sourceSlug),
    category: toPlainText(best.category || other.category) || "News",
    image: toPlainText(best.image || other.image),
    publishedAt: normalizePublishedAt(best.publishedAt || other.publishedAt),
    publishedAtEpoch: Math.max(
      Number(best.publishedAtEpoch) || toPublishedAtEpoch(best.publishedAt),
      Number(other.publishedAtEpoch) || toPublishedAtEpoch(other.publishedAt),
    ),
  };
}

function dedupeItems(items = []) {
  const dedupeMap = new Map();

  items.forEach((item) => {
    if (!item) return;

    const normalizedItem = {
      ...item,
      url: normalizeUrl(item.url || item.link),
      link: normalizeUrl(item.link || item.url),
      canonicalUrl:
        normalizeUrl(item.canonicalUrl || item.url || item.link) || "",
      title: toPlainText(item.title),
      description: toPlainText(item.description),
      content: toPlainText(item.content),
      source: toPlainText(item.source),
      sourceId: toPlainText(item.sourceId),
      sourceKey: toPlainText(item.sourceKey),
      sourceSlug: toPlainText(item.sourceSlug) || buildSourceSlug(item.source),
      category: toPlainText(item.category) || "News",
      image: toPlainText(item.image),
      publishedAt: normalizePublishedAt(item.publishedAt),
      publishedAtEpoch:
        Number(item.publishedAtEpoch) || toPublishedAtEpoch(item.publishedAt),
    };

    const dedupeKey = getDedupKey(normalizedItem);
    if (!dedupeMap.has(dedupeKey)) {
      dedupeMap.set(dedupeKey, normalizedItem);
      return;
    }

    const merged = mergeItems(dedupeMap.get(dedupeKey), normalizedItem);
    dedupeMap.set(dedupeKey, merged);
  });

  return Array.from(dedupeMap.values());
}

function pruneArticleImageCache() {
  const now = Date.now();
  for (const [key, value] of articleImageCache.entries()) {
    if (!value || now - value.timestamp > ARTICLE_IMAGE_CACHE_DURATION) {
      articleImageCache.delete(key);
    }
  }
}

function readCachedArticleImage(url) {
  const cached = articleImageCache.get(url);
  if (!cached) return undefined;

  if (Date.now() - cached.timestamp > ARTICLE_IMAGE_CACHE_DURATION) {
    articleImageCache.delete(url);
    return undefined;
  }

  return cached.image;
}

function cacheArticleImage(url, image) {
  articleImageCache.set(url, { image: image || "", timestamp: Date.now() });
}

function pruneFeedFailureCache() {
  const now = Date.now();
  for (const [key, value] of feedFailureCache.entries()) {
    if (!value || now >= value.expiresAt) {
      feedFailureCache.delete(key);
    }
  }
}

function getFeedFailureStatus(error) {
  const directStatus =
    error?.statusCode || error?.status || error?.response?.status;
  if (directStatus) return Number(directStatus);

  const message = toPlainText(error?.message);
  const match = message.match(/status code\s+(\d{3})/i);
  return match ? Number(match[1]) : null;
}

function shouldCacheFeedFailure(status, error) {
  if ([401, 403, 404, 406].includes(status)) {
    return { shouldCache: true, ttl: PERMANENT_FEED_FAILURE_TTL };
  }

  const message = toPlainText(error?.message).toLowerCase();
  if (message.includes("enotfound") || message.includes("eai_again")) {
    return { shouldCache: true, ttl: TRANSIENT_FEED_FAILURE_TTL };
  }

  return { shouldCache: false, ttl: 0 };
}

function shouldSkipFeed(feedUrl) {
  pruneFeedFailureCache();
  const cachedFailure = feedFailureCache.get(feedUrl);
  if (!cachedFailure) return false;
  return Date.now() < cachedFailure.expiresAt;
}

function cacheFeedFailure(feedUrl, error) {
  const status = getFeedFailureStatus(error);
  const { shouldCache, ttl } = shouldCacheFeedFailure(status, error);
  if (!shouldCache) return;

  feedFailureCache.set(feedUrl, {
    status,
    message: toPlainText(error?.message),
    expiresAt: Date.now() + ttl,
  });
}

function extractMetaImageCandidates(html = "") {
  const candidates = [];
  const add = (value) => {
    const normalized = toPlainText(value).trim();
    if (!normalized) return;
    if (!candidates.includes(normalized)) candidates.push(normalized);
  };

  const patterns = [
    /<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["'][^>]*>/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::secure_url)?["'][^>]*>/gi,
    /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["'][^>]*>/gi,
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image(?::src)?["'][^>]*>/gi,
    /<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["'][^>]*>/gi,
    /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']image_src["'][^>]*>/gi,
  ];

  patterns.forEach((pattern) => {
    let match;
    while ((match = pattern.exec(html)) !== null) {
      add(match[1]);
    }
  });

  return candidates;
}

async function fetchArticleImage(articleUrl) {
  const normalizedUrl = normalizeUrl(articleUrl);
  if (!normalizedUrl || !/^https?:\/\//i.test(normalizedUrl)) return null;

  const cachedImage = readCachedArticleImage(normalizedUrl);
  if (cachedImage !== undefined) return cachedImage || null;

  try {
    const response = await axios.get(normalizedUrl, {
      timeout: 3500,
      maxRedirects: 5,
      responseType: "text",
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
    });

    const html = toPlainText(response.data);
    const metaCandidates = extractMetaImageCandidates(html).map((candidate) => {
      try {
        return new URL(candidate, normalizedUrl).toString();
      } catch {
        return candidate;
      }
    });

    const bestImage = pickBestImageCandidate(metaCandidates);
    const resolvedImage = bestImage || getArticlePreviewImage(normalizedUrl);
    cacheArticleImage(normalizedUrl, resolvedImage || null);
    return resolvedImage || null;
  } catch {
    const previewImage = getArticlePreviewImage(normalizedUrl);
    cacheArticleImage(normalizedUrl, previewImage || null);
    return previewImage || null;
  }
}

function shouldEnrichImage(item = {}) {
  const image = toPlainText(item.image);
  if (!image) return true;
  if (!isValidImageUrl(image)) return true;
  if (isFallbackImage(image)) return true;
  if (isThumbnailPreviewImage(image)) return true;
  return false;
}

// Scrapes each candidate article's page for a real og:image — real network
// fetches per item, so this must only ever run from the background warm
// path (runCategoryWarmFetch), never from the live request path.
async function enrichItemsWithArticleImages(items = []) {
  if (!Array.isArray(items) || items.length === 0) return [];

  pruneArticleImageCache();

  const enriched = [...items];
  const indicesToEnrich = [];

  for (let index = 0; index < enriched.length; index += 1) {
    if (indicesToEnrich.length >= MAX_IMAGE_ENRICH_ITEMS) break;

    const item = enriched[index];
    if (!item || !shouldEnrichImage(item)) continue;

    const articleUrl = normalizeUrl(item.url || item.link);
    if (!articleUrl) continue;

    indicesToEnrich.push(index);
  }

  if (indicesToEnrich.length === 0) {
    return enriched;
  }

  for (
    let start = 0;
    start < indicesToEnrich.length;
    start += IMAGE_ENRICH_CONCURRENCY
  ) {
    const chunk = indicesToEnrich.slice(
      start,
      start + IMAGE_ENRICH_CONCURRENCY,
    );
    await Promise.all(
      chunk.map(async (index) => {
        const item = enriched[index];
        const articleUrl = normalizeUrl(item.url || item.link);
        if (!articleUrl) return;

        const articleImage = await fetchArticleImage(articleUrl);
        if (articleImage && isValidImageUrl(articleImage)) {
          enriched[index] = {
            ...item,
            image: articleImage,
          };
        }
      }),
    );
  }

  return enriched;
}

// Filter Configuration - Add domains or keywords to exclude
const FILTER_CONFIG = {
  // Domains to exclude (exact match or contains)
  excludeDomains: [
    "example-spam-site.com",
    "unwanted-domain.com",
    // Add more domains here
  ],

  // Keywords to exclude from titles or descriptions
  excludeKeywords: [
    "sponsored",
    "advertisement",
    "promoted content",
    "press release",
    // Add more keywords here
  ],

  // Minimum title length (to filter out spam/short titles)
  minTitleLength: 20,

  // Exclude articles with these patterns in URLs
  excludeUrlPatterns: [/\/ads?\//i, /\/sponsored\//i, /\/promotion\//i],
};

// Helper to strip HTML tags and decode entities
function stripHtml(html) {
  const normalizedHtml = toPlainText(html);
  if (!normalizedHtml) return "";

  // Remove HTML tags
  let text = normalizedHtml.replace(/<[^>]*>/g, " ");

  // Decode common HTML entities
  const entities = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&nbsp;": " ",
    "&#x27;": "'",
    "&#x2F;": "/",
    "&mdash;": "-",
    "&ndash;": "-",
    "&hellip;": "...",
    "&rsquo;": "'",
    "&lsquo;": "'",
    "&rdquo;": '"',
    "&ldquo;": '"',
  };

  Object.keys(entities).forEach((entity) => {
    text = text.replace(new RegExp(entity, "g"), entities[entity]);
  });

  // Handle numeric entities
  text = text.replace(/&#(\d+);/g, (match, dec) => String.fromCharCode(dec));
  text = text.replace(/&#x([0-9a-f]+);/gi, (match, hex) =>
    String.fromCharCode(parseInt(hex, 16)),
  );

  // Clean up whitespace
  text = text.replace(/\s+/g, " ").trim();

  return text;
}

// Filter function to exclude unwanted articles
function shouldFilterOut(item) {
  const title = toLowerSearchText(item.title);
  const description = toLowerSearchText(item.description);
  const link = toLowerSearchText(item.link);

  // Check title length
  if (title.length < FILTER_CONFIG.minTitleLength) {
    return true;
  }

  // Check for excluded domains
  for (const domain of FILTER_CONFIG.excludeDomains) {
    if (link.includes(domain.toLowerCase())) {
      console.log(`Filtered out: ${item.title} (excluded domain: ${domain})`);
      return true;
    }
  }

  // Check for excluded keywords
  for (const keyword of FILTER_CONFIG.excludeKeywords) {
    const keywordLower = keyword.toLowerCase();
    if (title.includes(keywordLower) || description.includes(keywordLower)) {
      console.log(`Filtered out: ${item.title} (keyword: ${keyword})`);
      return true;
    }
  }

  // Check for excluded URL patterns
  for (const pattern of FILTER_CONFIG.excludeUrlPatterns) {
    if (pattern.test(link)) {
      console.log(`Filtered out: ${item.title} (URL pattern: ${pattern})`);
      return true;
    }
  }

  return false;
}

// RSS Feed Sources
const RSS_FEEDS = {
  news: [
    // Major News Networks
    {
      url: "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml",
      source: "New York Times",
      priority: "high",
    },
    {
      url: "https://feeds.bbci.co.uk/news/rss.xml",
      source: "BBC News",
      priority: "high",
    },
    {
      url: "https://www.theguardian.com/world/rss",
      source: "The Guardian",
      priority: "high",
    },
    { url: "http://rss.cnn.com/rss/cnn_topstories.rss", source: "CNN" },
    // Feeds omitted as dead as of 2026-11-11 (they only burned rotation slots):
    // Reuters (feeds.reuters.com no longer resolves), Associated Press (403),
    // Politico (403), Newsweek (406), USA Today (404), The Star Malaysia (404),
    // HuffPost front-page (200 but zero items). Registry profiles stay for
    // classification; re-add a feed here once a working path is found.
    {
      url: "https://feeds.npr.org/1001/rss.xml",
      source: "NPR",
      priority: "high",
    },
    { url: "https://www.semafor.com/rss.xml", source: "Semafor" },
    {
      url: "https://feeds.washingtonpost.com/rss/national",
      source: "Washington Post",
      priority: "low",
    },
    {
      url: "https://www.latimes.com/world-nation/rss2.0.xml",
      source: "LA Times",
    },
    {
      url: "http://feeds.foxnews.com/foxnews/latest",
      source: "Fox News",
      priority: "high",
    },
    // MSNBC rebranded to MS NOW in Nov 2025 after spinning off from
    // NBCUniversal into Versant Media Group; feed URL and registry entry use
    // the current name.
    { url: "https://www.ms.now/feed", source: "MS NOW" },
    // Timed out repeatedly in local verification; kept low-priority so the
    // aggregator's rotation/backoff absorbs it if it's actually flaky.
    {
      url: "https://www.newsmax.com/rss/Newsfront/16/",
      source: "Newsmax",
      priority: "low",
    },
    {
      url: "https://www.pbs.org/newshour/feeds/rss/headlines",
      source: "PBS NewsHour",
    },
    { url: "https://www.axios.com/feeds/feed.rss", source: "Axios" },
    {
      url: "https://www.dailywire.com/feeds/rss.xml",
      source: "The Daily Wire",
      priority: "high",
    },
    { url: "https://www.motherjones.com/feed/", source: "Mother Jones" },
    { url: "https://time.com/feed/", source: "Time" },
    { url: "https://news.yahoo.com/rss/", source: "Yahoo News" },
    // Chicago Tribune has no verified working public RSS feed as of
    // 2026-08-26 — every feed path returns 403 (bot-protection WAF).
    // Registry profile exists for classification; feed omitted until a
    // working path is found.
    {
      url: "https://rss.nytimes.com/services/xml/rss/nyt/US.xml",
      source: "New York Times US",
    },
    {
      url: "https://www.theguardian.com/us-news/rss",
      source: "The Guardian US",
    },

    // International News Sources (Global Expansion)
    { url: "https://feeds.bbci.co.uk/news/world/rss.xml", source: "BBC World" },
    { url: "https://www.aljazeera.com/xml/rss/all.xml", source: "Al Jazeera" },
    { url: "https://rss.dw.com/xml/rss-en-all", source: "Deutsche Welle" },
    { url: "https://www.france24.com/en/rss", source: "France 24" },
    {
      url: "https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml",
      source: "Channel NewsAsia",
    },
    {
      url: "https://www.scmp.com/rss/91/feed",
      source: "South China Morning Post",
    },
    {
      url: "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
      source: "Times of India",
    },
    {
      url: "https://www.abc.net.au/news/feed/51120/rss.xml",
      source: "ABC News Australia",
    },
    { url: "https://www.cbc.ca/cmlink/rss-topstories", source: "CBC News" },

    // Additional US News
    {
      url: "https://feeds.nbcnews.com/nbcnews/public/news",
      source: "NBC News",
    },
    { url: "https://feeds.abcnews.com/abcnews/topstories", source: "ABC News" },
    { url: "https://www.cbsnews.com/latest/rss/main", source: "CBS News" },
    {
      url: "https://nypost.com/feed/",
      source: "New York Post",
      priority: "high",
    },

    // RSS APP feeds (for more niche topics)
    { url: "https://rss.app/feeds/tTWnpqRL1kY8uxZD.xml", source: "CNN" },
    // Bundle feed is prepended automatically by prependBundleFeed() at position 1
  ],
  politics: [
    {
      url: "https://www.politico.com/rss/politicopicks.xml",
      source: "Politico",
      priority: "high",
    },
    { url: "https://thehill.com/feed/", source: "The Hill", priority: "high" },
    {
      url: "https://rss.nytimes.com/services/xml/rss/nyt/Politics.xml",
      source: "New York Times Politics",
      priority: "high",
    },
    {
      url: "https://www.theguardian.com/us-news/us-politics/rss",
      source: "The Guardian Politics",
      priority: "high",
    },
    {
      url: "https://feeds.washingtonpost.com/rss/politics",
      source: "Washington Post Politics",
      priority: "low",
    },
    {
      url: "http://rss.cnn.com/rss/cnn_allpolitics.rss",
      source: "CNN Politics",
    },
    {
      url: "http://feeds.foxnews.com/foxnews/politics",
      source: "Fox News Politics",
      priority: "high",
    },
    {
      url: "https://www.nationalreview.com/feed/",
      source: "National Review",
      priority: "high",
    },
    {
      url: "https://www.dailywire.com/feeds/rss.xml",
      source: "The Daily Wire",
      priority: "high",
    },
    { url: "https://www.npr.org/rss/rss.php?id=1014", source: "NPR Politics" },
    {
      url: "https://feeds.bbci.co.uk/news/politics/rss.xml",
      source: "BBC Politics",
    },
    { url: "https://rss.app/feeds/tTWnpqRL1kY8uxZD.xml", source: "CNN" },
  ],
  opinions: [
    {
      url: "https://rss.nytimes.com/services/xml/rss/nyt/Opinion.xml",
      source: "New York Times Opinion",
      priority: "high",
    },
    {
      url: "https://www.theguardian.com/uk/commentisfree/rss",
      source: "The Guardian Opinion",
      priority: "high",
    },
    {
      url: "https://www.theguardian.com/us/commentisfree/rss",
      source: "The Guardian US Opinion",
      priority: "high",
    },
    {
      url: "https://www.latimes.com/opinion/rss2.0.xml",
      source: "LA Times Opinion",
    },
    {
      url: "https://feeds.washingtonpost.com/rss/opinions",
      source: "Washington Post Opinion",
      priority: "low",
    },
    { url: "https://thehill.com/opinion/feed/", source: "The Hill Opinion" },
    {
      url: "https://www.nationalreview.com/feed/",
      source: "National Review",
      priority: "high",
    },
    { url: "https://reason.com/feed/", source: "Reason" },
    { url: "https://www.commentary.org/feed/", source: "Commentary" },
    {
      url: "https://www.theatlantic.com/feed/channel/ideas/",
      source: "The Atlantic Ideas",
    },
    {
      url: "https://www.theatlantic.com/feed/channel/politics/",
      source: "The Atlantic Politics",
    },
    { url: "https://slate.com/feeds/all.rss", source: "Slate" },
    { url: "https://www.vox.com/rss/index.xml", source: "Vox" },
    {
      url: "https://www.theamericanconservative.com/feed/",
      source: "The American Conservative",
      priority: "high",
    },
    {
      url: "https://feeds.a.dj.com/rss/RSSOpinion.xml",
      source: "WSJ Opinion",
      priority: "high",
    },
    // RSS APP feeds (for more niche topics)
    {
      url: "https://rss.app/feeds/wGtHhwQaOwup8JQs.xml",
      source: "New York Post",
    },
    // Bundle feed is prepended automatically by prependBundleFeed() at position 1
  ],
  videos: [
    // Video-focused feeds
    {
      url: "https://rss.app/feeds/_D52QE16IQULFQQkk.xml",
      source: "Custom Video Feed",
      priority: "high",
      maxItems: 30,
    },
    // Major News Networks
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCeY0bbntWzzVIaj2z3QigXg",
      source: "NBC News",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC52X5wxOL_s5yw0dQk7NtgA",
      source: "Associated Press Video",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCupvZG-dwjc-b5gqpDpMLEA",
      source: "CNN",
      disabled: true,
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UChqUTb1LzRh2qiKI7O-g1vQ",
      source: "New York Times",
      disabled: true,
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCH5YX9AEe82R-yz-EHqnVUA",
      source: "BBC News",
      disabled: true,
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCoHnyF6otAH6D45KKcspd3g",
      source: "Reuters TV",
      disabled: true,
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCXMCrsqgcQIBN4UYnIZ51uA",
      source: "Fox News",
      disabled: true,
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCBi2mrWuNuyYy4tbNP5qpFQ",
      source: "ABC News",
      disabled: true,
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCYzhQ58Uw0aHAW2J1qHBVLQ",
      source: "CBS News",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCQjzHeHnrz8ItchyNuSXe2A",
      source: "AP News",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCAl6sMQK7UGrN-_XNR5Faqg",
      source: "The Guardian",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCs7lxVk-yCAJta1j6_byrPw",
      source: "Washington Post",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCNLeXyNOC_-maxChBQOUQpQ",
      source: "Al Jazeera English",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCA5YwsTYQONMNp9ZNVUamcA",
      source: "PBS",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCaLlzGqiREWo1HWcxZ0-9Vg",
      source: "MS NOW",
    },
  ],
  podcasts: [
    // Podcast-focused feeds (kept separate from videos to avoid overlap)
    {
      url: "https://feeds.npr.org/510318/podcast.xml",
      source: "NPR Up First",
      tags: ["news", "politics", "world", "daily"],
    },
    {
      url: "https://podcasts.files.bbci.co.uk/p02nq0gn.rss",
      source: "BBC Global News Podcast",
      tags: ["news", "world", "international", "daily"],
    },
    // Additional Podcast Feeds
    {
      url: "https://feeds.publicradio.org/public_feeds/marketplace/rss/rss.xml",
      source: "Marketplace",
      tags: ["business", "economy", "finance", "markets"],
    },
    {
      url: "https://feeds.publicradio.org/public_feeds/marketplace-tech/rss/rss.xml",
      source: "Marketplace Tech",
      tags: ["tech", "business", "ai", "innovation"],
    },
    {
      url: "https://feeds.npr.org/432398906/podcast.xml",
      source: "TED Radio Hour",
      disabled: true,
      tags: ["culture", "ideas", "innovation", "science"],
    },
    {
      url: "https://www.thisamericanlife.org/podcast/feed.chtbl.com/thisamericanlife.rss",
      source: "This American Life",
      disabled: true,
      tags: ["culture", "society", "stories"],
    },
    {
      url: "https://feeds.megaphone.fm/ADL2638872911",
      source: "Freakonomics Radio",
      tags: ["business", "economy", "society"],
    },
    {
      url: "https://feeds.npr.org/510282/podcast.xml",
      source: "Pop Culture Happy Hour",
      tags: ["entertainment", "culture", "movies", "tv", "music"],
    },
    {
      url: "https://feeds.megaphone.fm/WSJ2920671661",
      source: "The Journal",
      tags: ["business", "markets", "economy", "daily"],
    },
    {
      url: "https://feeds.megaphone.fm/the-world",
      source: "The World",
      tags: ["world", "international", "geopolitics"],
    },
    {
      url: "https://feeds.npr.org/510019/podcast.xml",
      source: "Morning Edition",
      tags: ["news", "politics", "business", "world"],
    },
    {
      url: "https://feeds.npr.org/510355/podcast.xml",
      source: "All Things Considered",
      tags: ["news", "politics", "business", "world"],
    },
    {
      url: "https://feeds.npr.org/510202/podcast.xml",
      source: "Weekend Edition Saturday",
      tags: ["news", "culture", "world"],
    },
    {
      url: "https://feeds.npr.org/510200/podcast.xml",
      source: "Weekend Edition Sunday",
      tags: ["news", "culture", "world"],
    },
    {
      url: "https://feeds.npr.org/510307/podcast.xml",
      source: "Fresh Air",
      tags: ["culture", "entertainment", "books", "music"],
    },
    {
      url: "https://www.economist.com/podcasts/the-intelligence-rss",
      source: "The Intelligence - Economist",
      tags: ["world", "business", "politics", "economy"],
    },
    {
      url: "https://podcasts.voanews.com/podcast/in-the-news/",
      source: "VOA In The News",
      tags: ["world", "politics", "international"],
    },
    {
      url: "https://feeds.megaphone.fm/DW7903283160",
      source: "Deutsche Welle - Global 3000",
      tags: ["world", "climate", "development", "culture"],
    },
    {
      url: "https://feeds.simplecast.com/1w6sy0bJ",
      source: "Post Reports",
      tags: ["politics", "world", "daily"],
    },
    {
      url: "https://feeds.megaphone.fm/VMP5705694065",
      source: "Vox Conversations",
      tags: ["politics", "culture", "tech", "ideas"],
    },
    {
      url: "https://feeds.megaphone.fm/ESP9794874487",
      source: "The Ezra Klein Show",
      tags: ["politics", "culture", "ideas", "policy"],
    },
    {
      url: "https://feeds.acast.com/public/shows/the-daily-zeitgeist",
      source: "The Daily Zeitgeist",
      tags: ["culture", "entertainment", "politics", "music"],
    },
    {
      url: "https://feeds.megaphone.fm/fivethirtyeightpolitics",
      source: "FiveThirtyEight Politics",
      tags: ["politics", "elections", "policy", "data"],
    },
    {
      url: "https://feeds.megaphone.fm/slatepoliticalgabfest",
      source: "Slate Political Gabfest",
      tags: ["politics", "elections", "policy", "government"],
    },
  ],
  sports: [
    // Priority Sports Feed - Featured
    {
      url: "https://rss.app/feeds/_O0XVRIWKtus1tywc.xml",
      source: "Sports RSS Bundle",
      priority: "high",
      maxItems: 30,
    },

    // Major Sports Networks
    { url: "https://www.espn.com/espn/rss/news", source: "ESPN" },
    {
      url: "https://www.si.com/rss/si_topstories.rss",
      source: "Sports Illustrated",
    },
    { url: "https://www.cbssports.com/rss/headlines", source: "CBS Sports" },
    { url: "https://www.skysports.com/rss/12040", source: "Sky Sports" },
    {
      url: "https://www.latimes.com/sports/rss2.0.xml",
      source: "LA Times Sports",
    },
    { url: "https://www.espn.com/espn/rss/nfl/news", source: "ESPN NFL" },
    { url: "https://www.espn.com/espn/rss/nba/news", source: "ESPN NBA" },
    { url: "https://www.espn.com/espn/rss/mlb/news", source: "ESPN MLB" },
    { url: "https://www.espn.com/espn/rss/soccer/news", source: "ESPN Soccer" },
    {
      url: "https://www.theguardian.com/sport/rss",
      source: "The Guardian Sports",
    },
    {
      url: "https://www.nytimes.com/svc/collections/v1/publish/https://www.nytimes.com/section/sports/rss.xml",
      source: "NYT Sports",
    },

    // Additional Sports Sources
    { url: "https://sports.yahoo.com/rss/", source: "Yahoo Sports" },
    {
      url: "https://bleacherreport.com/articles/feed",
      source: "Bleacher Report",
    },
    { url: "https://www.foxsports.com/rss", source: "Fox Sports" },
    {
      url: "https://www.nbcsports.com/profootballtalk.rss",
      source: "ProFootballTalk",
    },
    { url: "https://www.espn.com/espn/rss/nhl/news", source: "ESPN NHL" },
    { url: "https://www.espn.com/espn/rss/golf/news", source: "ESPN Golf" },
    { url: "https://www.espn.com/espn/rss/tennis/news", source: "ESPN Tennis" },

    // RSS APP feeds
    {
      url: "https://rss.app/feeds/wGtHhwQaOwup8JQs.xml",
      source: "New York Post",
    },
  ],
  // Dedicated opinions/commentary and video sources for sports — same
  // "<category>Opinions" / "<category>Videos" convention as entertainment
  // above; the handler picks these up automatically, no code change needed.
  sportsOpinions: [
    { url: "https://awfulannouncing.com/feed", source: "Awful Announcing" },
    { url: "https://www.sbnation.com/rss/index.xml", source: "SB Nation" },
    {
      url: "https://www.theplayerstribune.com/feed",
      source: "The Players' Tribune",
    },
    { url: "https://fansided.com/feed/", source: "FanSided" },
    { url: "https://thecomeback.com/feed", source: "The Comeback" },
    { url: "https://thebiglead.com/feed", source: "The Big Lead" },
    { url: "https://www.on3.com/feed/", source: "On3" },
  ],
  sportsVideos: [
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCiWLfSweyRNmLpgEHekhoAg",
      source: "ESPN",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC9-OpMMVoNP5o10_Iyq7Ndw",
      source: "Bleacher Report",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCTU_wC79Dgi9rh4e9-baTqA",
      source: "Sky Sports",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCDVYQ4Zhbm3S2dlz7P1GBDg",
      source: "NFL",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCwNqHDsnBCKT-olwJwIFyfg",
      source: "Fox Sports",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCja8sZ2T4ylIqjggA1Zuukg",
      source: "CBS Sports",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCWJ2lWNubArHWmf3FIHbfcQ",
      source: "NBA",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCifWD4FBa4eaKK7HLF0PlTA",
      source: "Barstool Sports",
    },
  ],
  tech: [
    // Major Tech Publications
    { url: "https://techcrunch.com/feed/", source: "TechCrunch" },
    { url: "https://www.theverge.com/rss/index.xml", source: "The Verge" },
    { url: "https://www.wired.com/feed/rss", source: "Wired" },
    { url: "https://www.engadget.com/rss.xml", source: "Engadget" },
    { url: "https://arstechnica.com/feed/", source: "Ars Technica" },
    { url: "https://www.cnet.com/rss/news/", source: "CNET" },
    {
      url: "https://www.theverge.com/tech/rss/index.xml",
      source: "The Verge Tech",
    },
    {
      url: "https://www.theatlantic.com/feed/channel/technology/",
      source: "The Atlantic Tech",
    },
    { url: "https://www.vox.com/rss/recode/index.xml", source: "Recode" },
    {
      url: "https://www.theguardian.com/technology/rss",
      source: "The Guardian Tech",
    },
    {
      url: "https://www.nytimes.com/svc/collections/v1/publish/https://www.nytimes.com/section/technology/rss.xml",
      source: "NYT Technology",
    },
    { url: "https://www.techradar.com/rss", source: "TechRadar" },
    { url: "https://www.zdnet.com/news/rss.xml", source: "ZDNet" },
    // RSS APP feeds
    {
      url: "https://rss.app/feeds/wGtHhwQaOwup8JQs.xml",
      source: "New York Post",
    },
  ],
  // Dedicated opinions/commentary and video sources for tech — same
  // "<category>Opinions" / "<category>Videos" convention as entertainment
  // above; the handler picks these up automatically, no code change needed.
  techOpinions: [
    { url: "https://stratechery.com/feed/", source: "Stratechery" },
    {
      url: "https://daringfireball.net/feeds/main",
      source: "Daring Fireball",
    },
    { url: "https://www.platformer.news/rss/", source: "Platformer" },
    {
      url: "https://www.ben-evans.com/benedictevans?format=rss",
      source: "Benedict Evans",
    },
    { url: "https://pluralistic.net/feed/", source: "Pluralistic" },
    { url: "https://www.techdirt.com/feed/", source: "Techdirt" },
    {
      url: "https://9to5mac.com/guides/opinion/feed/",
      source: "9to5Mac Opinion",
    },
    {
      url: "https://thezvi.substack.com/feed",
      source: "Don't Worry About the Vase",
    },
  ],
  techVideos: [
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCBJycsmduvYEL83R_U4JriQ",
      source: "MKBHD",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCXuqSBlHAE6Xw-yeJA0Tunw",
      source: "Linus Tech Tips",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCddiUEpeqJcYeBxX1IVBKvQ",
      source: "The Verge",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCVYamHliCI9rw1tHR1xbkfw",
      source: "Dave2D",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCMiJRAwDNSNzuYeN2uWa0pA",
      source: "Mrwhosetheboss",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCeeFfhMcJa1kjtfZAGskOCA",
      source: "TechLinked",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCCjyq_K1Xwfg8Lndy7lKMpA",
      source: "TechCrunch",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCbfYPyITQ-7l4upoX8nvctg",
      source: "Two Minute Papers",
    },
  ],
  entertainment: [
    // Priority Entertainment Feed - Featured
    {
      url: "https://rss.app/feeds/_D360VlaVzhpeXSVR.xml",
      source: "Entertainment RSS Bundle",
      priority: "high",
      maxItems: 30,
    },

    // Entertainment Publications
    { url: "https://variety.com/feed/", source: "Variety" },
    { url: "https://ew.com/feed/", source: "Entertainment Weekly" },
    {
      url: "https://www.hollywoodreporter.com/feed/",
      source: "Hollywood Reporter",
    },
    { url: "https://deadline.com/feed/", source: "Deadline" },
    {
      url: "https://www.latimes.com/entertainment-arts/rss2.0.xml",
      source: "LA Times Entertainment",
    },
    {
      url: "https://www.theguardian.com/film/rss",
      source: "The Guardian Film",
    },
    {
      url: "https://www.theguardian.com/tv-and-radio/rss",
      source: "The Guardian TV",
    },
    {
      url: "https://www.theguardian.com/music/rss",
      source: "The Guardian Music",
    },
    { url: "https://www.rollingstone.com/feed/", source: "Rolling Stone" },
    { url: "https://pitchfork.com/rss/news/", source: "Pitchfork" },
    { url: "https://consequence.net/feed/", source: "Consequence" },
    {
      url: "https://www.nytimes.com/svc/collections/v1/publish/https://www.nytimes.com/section/arts/rss.xml",
      source: "NYT Arts",
    },

    // Additional Entertainment Sources
    { url: "https://www.billboard.com/feed/", source: "Billboard" },
    { url: "https://www.thewrap.com/feed/", source: "TheWrap" },
    { url: "https://www.indiewire.com/feed/", source: "IndieWire" },
    { url: "https://www.avclub.com/rss", source: "The A.V. Club" },
    { url: "https://www.nme.com/feed", source: "NME" },
    {
      url: "https://www.metacritic.com/rss/movies",
      source: "Metacritic Movies",
    },

    // RSS APP feeds
    { url: "https://rss.app/feeds/NqNqG0vL6EpyGww2.xml", source: "PJ Media" },
  ],
  // Dedicated opinions/commentary sources for entertainment & music, so an
  // opinions request for this category doesn't just re-fetch the general
  // news catalog above. Naming convention is "<category>Opinions" /
  // "<category>Videos" — the handler (see the dedicated-catalog check near
  // the category branching below) picks up any category that has one of
  // these keys automatically, so another category (sports, tech, business,
  // lifestyle, culture) gets the same treatment the moment a real,
  // verified feed list is added here under its own "<category>Opinions" or
  // "<category>Videos" key — no code changes required.
  entertainmentOpinions: [
    { url: "https://www.stereogum.com/feed/", source: "Stereogum" },
    { url: "https://uproxx.com/feed/", source: "Uproxx" },
    { url: "https://spinmagazine.com/feed/", source: "SPIN" },
    { url: "https://www.slantmagazine.com/feed/", source: "Slant Magazine" },
    { url: "https://lwlies.com/feed/", source: "Little White Lies" },
    {
      url: "https://www.pastemagazine.com/music/feed",
      source: "Paste Music",
    },
    { url: "https://www.goldderby.com/feed/", source: "Gold Derby" },
    { url: "https://theplaylist.net/feed/", source: "The Playlist" },
    {
      url: "https://americansongwriter.com/feed/",
      source: "American Songwriter",
    },
    {
      url: "https://www.undertheradarmag.com/rss",
      source: "Under the Radar",
    },
    {
      url: "https://www.thedailybeast.com/arc/outboundfeeds/rss/category/entertainment/?outputType=xml",
      source: "The Daily Beast Entertainment",
    },
    { url: "http://feeds.feedburner.com/nymag/vulture", source: "Vulture" },
    {
      url: "https://www.theatlantic.com/feed/channel/culture/",
      source: "The Atlantic Culture",
    },
    {
      url: "https://www.newyorker.com/feed/culture",
      source: "The New Yorker Culture",
    },
  ],
  // Dedicated video sources for entertainment & music — see the note above
  // entertainmentOpinions for how the handler picks this catalog up.
  // Channel IDs resolved from each channel's real @handle page and fetched
  // directly to confirm a working feed with current entries; Entertainment
  // Weekly's channel resolved but returned zero video entries and was
  // dropped rather than shipped as a dead source.
  entertainmentVideos: [
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCgRQHK8Ttr1j9xCEpCAlgbQ",
      source: "Variety",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC-JblcinswY50lrUdSaRNEg",
      source: "Rolling Stone",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCsVcseUYbYjldc-XgcsiEbg",
      source: "Billboard",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC7kI8WjpCfFoMSNDuRh_4lA",
      source: "Pitchfork",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCiTFwf4VFGMyfg3cQlXP9JQ",
      source: "NME",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCGJouxzoMeY1XyekAwzn8sg",
      source: "Complex Music",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC0fTbhgouDMneMzSluKaXAA",
      source: "Deadline",
    },
  ],
  business: [
    // Business & Finance
    {
      url: "https://feeds.bloomberg.com/markets/news.rss",
      source: "Bloomberg",
    },
    { url: "https://www.fastcompany.com/latest/rss", source: "Fast Company" },
    { url: "https://www.economist.com/rss", source: "The Economist" },
    { url: "https://www.ft.com/?format=rss", source: "Financial Times" },
    {
      url: "https://www.wsj.com/xml/rss/3_7014.xml",
      source: "Wall Street Journal",
    },
    { url: "https://fortune.com/feed/", source: "Fortune" },
    { url: "https://www.forbes.com/business/feed/", source: "Forbes Business" },
    {
      url: "https://feeds.marketwatch.com/marketwatch/topstories",
      source: "MarketWatch",
    },
    {
      url: "https://www.theguardian.com/business/rss",
      source: "The Guardian Business",
    },
    {
      url: "https://www.nytimes.com/svc/collections/v1/publish/https://www.nytimes.com/section/business/rss.xml",
      source: "NYT Business",
    },
    {
      url: "https://www.latimes.com/business/rss2.0.xml",
      source: "LA Times Business",
    },
  ],
  // Dedicated opinions/commentary and video sources for business — same
  // "<category>Opinions" / "<category>Videos" convention as entertainment
  // above; the handler picks these up automatically, no code change needed.
  businessOpinions: [
    {
      url: "https://www.project-syndicate.org/rss",
      source: "Project Syndicate",
    },
    {
      url: "https://marginalrevolution.com/feed",
      source: "Marginal Revolution",
    },
    {
      url: "https://theconversation.com/us/business/articles.atom",
      source: "The Conversation Business",
    },
    {
      url: "https://knowledge.wharton.upenn.edu/feed/",
      source: "Knowledge@Wharton",
    },
    { url: "https://www.entrepreneur.com/latest.rss", source: "Entrepreneur" },
    { url: "https://www.fool.com/feeds/index.aspx", source: "The Motley Fool" },
    { url: "https://stratechery.com/feed/", source: "Stratechery" },
  ],
  businessVideos: [
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCIALMKvObZNtJ6AmdCLP7Lg",
      source: "Bloomberg Television",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCrp_UI8XtuYfpiqluWLD7Lw",
      source: "CNBC Television",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCEAZeUIeJs0IjQiqTCdVSIg",
      source: "Yahoo Finance",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCK7tptUDHh-RYDsdxO1-5QQ",
      source: "WSJ",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCmh7afBz-uWwOSSNTqUBAhg",
      source: "Forbes",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCWo4IA01TXzBeGJJKWHOG9g",
      source: "Harvard Business Review",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCcyq283he07B7_KUX07mmtA",
      source: "Business Insider",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCyaN6mg5u8Cjy2ZI4ikWaug",
      source: "My First Million",
    },
  ],
  lifestyle: [
    // Priority Lifestyle Feed - Featured
    {
      url: "https://rss.app/feeds/_z0pmqqR3Yi6s5A5e.xml",
      source: "Lifestyle RSS Bundle",
      priority: "high",
      maxItems: 30,
    },

    // Health & Wellness
    { url: "https://www.self.com/feed/rss", source: "SELF" },
    {
      url: "https://www.sciencedaily.com/rss/health_medicine.xml",
      source: "ScienceDaily Health",
    },
    {
      url: "https://www.webmd.com/rss/rss.aspx?RSSSource=RSS_PUBLIC",
      source: "WebMD",
    },
    {
      url: "https://www.betternutrition.com/feed/",
      source: "Better Nutrition",
    },
    { url: "https://www.yogajournal.com/feed/", source: "Yoga Journal" },
    { url: "https://www.menshealth.com/rss/all.xml/", source: "Men's Health" },
    {
      url: "https://www.womenshealthmag.com/rss/all.xml/",
      source: "Women's Health",
    },
    // Travel
    {
      url: "https://www.outsideonline.com/feed/?scope=anon",
      source: "Outside",
    },
    {
      url: "https://www.cntraveler.com/feed/rss",
      source: "Condé Nast Traveler",
    },
    { url: "https://www.treehugger.com/rss", source: "Treehugger" },
    {
      url: "https://www.nationalgeographic.com/travel/rss/",
      source: "National Geographic Travel",
    },
    // Food & Cooking
    { url: "https://www.bonappetit.com/feed/rss", source: "Bon Appétit" },
    {
      url: "https://www.foodnetwork.com/feeds/all-recipes.rss",
      source: "Food Network",
    },
    { url: "https://www.thekitchn.com/main.rss", source: "The Kitchn" },
    { url: "https://www.eater.com/rss/index.xml", source: "Eater" },
    // Fashion & Style
    { url: "https://www.vogue.com/feed/rss", source: "Vogue" },
    { url: "https://www.gq.com/feed/rss", source: "GQ" },
    { url: "https://www.elle.com/rss/all.xml/", source: "Elle" },
    // Home & Design
    {
      url: "https://www.architecturaldigest.com/feed/rss",
      source: "Architectural Digest",
    },
    { url: "https://www.hgtv.com/feeds/all-shows.rss", source: "HGTV" },
    {
      url: "https://www.apartmenttherapy.com/main.rss",
      source: "Apartment Therapy",
    },
    // Lifestyle General
    {
      url: "https://www.theguardian.com/lifeandstyle/rss",
      source: "The Guardian Lifestyle",
    },
    {
      url: "https://www.nytimes.com/svc/collections/v1/publish/https://www.nytimes.com/section/well/rss.xml",
      source: "NYT Well",
    },
    {
      url: "https://www.latimes.com/lifestyle/rss2.0.xml",
      source: "LA Times Lifestyle",
    },
  ],
  // Dedicated opinions/commentary and video sources for lifestyle — same
  // "<category>Opinions" / "<category>Videos" convention as entertainment
  // above; the handler picks these up automatically, no code change needed.
  lifestyleOpinions: [
    { url: "https://cupofjo.com/feed/", source: "Cup of Jo" },
    { url: "https://www.nomadicmatt.com/feed/", source: "Nomadic Matt" },
    { url: "https://skift.com/feed/", source: "Skift" },
    { url: "https://www.domino.com/feed/", source: "Domino" },
    {
      url: "https://www.gottman.com/blog/feed/",
      source: "The Gottman Institute",
    },
    {
      url: "https://fashionista.com/.rss/feed/28e21eb8-20ac-4617-a448-e845081591ca.xml",
      source: "Fashionista",
    },
    { url: "https://robbreport.com/feed/", source: "Robb Report" },
    { url: "https://www.tastingtable.com/feed/", source: "Tasting Table" },
  ],
  lifestyleVideos: [
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCFKE7WVJfvaHW5q283SxchA",
      source: "Yoga With Adriene",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCxAB39SRMVabVZEOKTo6iVA",
      source: "mindbodygreen",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCchgIh8Tc4sTmBfnMQ5pDdg",
      source: "Rick Steves' Europe",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCneNuMawbfqgXCew2EdZMcQ",
      source: "Kara and Nate",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCJFp8uSYCjXOMnkUyb3CQ3Q",
      source: "Tasty",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC0k238zFx-Z8xFH0sxCrPJg",
      source: "Architectural Digest",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCRXiA3h1no_PFkb1JCP0yMA",
      source: "Vogue",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC7IcJI8PUf5Z3zKxnZvTBog",
      source: "The School of Life",
    },
  ],
  culture: [
    // Arts & Culture
    { url: "https://www.newyorker.com/feed/culture", source: "The New Yorker" },
    { url: "https://www.theatlantic.com/feed/all/", source: "The Atlantic" },
    {
      url: "https://www.smithsonianmag.com/rss/latest_articles/",
      source: "Smithsonian Magazine",
    },
    { url: "https://hyperallergic.com/feed/", source: "Hyperallergic" },
    { url: "https://www.artnews.com/feed/", source: "ARTnews" },
    {
      url: "https://www.theguardian.com/culture/rss",
      source: "The Guardian Culture",
    },
    {
      url: "https://www.theguardian.com/books/rss",
      source: "The Guardian Books",
    },
    {
      url: "https://www.nytimes.com/svc/collections/v1/publish/https://www.nytimes.com/section/books/rss.xml",
      source: "NYT Books",
    },
    { url: "https://lithub.com/feed/", source: "Literary Hub" },
    { url: "https://www.npr.org/rss/rss.php?id=1008", source: "NPR Books" },
    {
      url: "https://www.atlasobscura.com/feeds/latest",
      source: "Atlas Obscura",
    },
    {
      url: "https://www.latimes.com/entertainment-arts/books/rss2.0.xml",
      source: "LA Times Books",
    },
  ],
  // Dedicated opinions/commentary and video sources for culture — same
  // "<category>Opinions" / "<category>Videos" convention as entertainment
  // above; the handler picks these up automatically, no code change needed.
  cultureOpinions: [
    { url: "https://aeon.co/feed.rss", source: "Aeon" },
    { url: "https://psyche.co/feed.rss", source: "Psyche" },
    {
      url: "https://www.theparisreview.org/blog/feed/",
      source: "The Paris Review",
    },
    {
      url: "https://www.lrb.co.uk/feeds/rss",
      source: "London Review of Books",
    },
    { url: "https://www.publicbooks.org/feed/", source: "Public Books" },
    { url: "https://www.artforum.com/feed/", source: "Artforum" },
    { url: "https://www.tcj.com/feed/", source: "The Comics Journal" },
    {
      url: "https://www.honest-broker.com/feed",
      source: "The Honest Broker",
    },
  ],
  cultureVideos: [
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC2isDei-lrNSrgGYE4Np3PA",
      source: "Tate",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCpYHEAhSUx1hBn2SkvXvTrg",
      source: "NOWNESS",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCH-nCEzazXpn6q4iCapzl9Q",
      source: "Getty Museum",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC6Z_Gbfo7xwSMs6Ahkv-m3Q",
      source: "Art21",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC9CswYtb5rL31CHwyVoyJvQ",
      source: "MoMA",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC7IcJI8PUf5Z3zKxnZvTBog",
      source: "The School of Life",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UC2PA-AKmVpU6NKCGtZq_rKQ",
      source: "Philosophy Tube",
    },
    {
      url: "https://www.youtube.com/feeds/videos.xml?channel_id=UCUwZOEPg3MrcM5gE4Lbkr-A",
      source: "Poetry Foundation",
    },
  ],
};

const RSS_APP_BUNDLE_FEED_URL =
  process.env.RSS_APP_BUNDLE_FEED_URL ||
  "https://rss.app/feeds/_iIjbt3XTnFFpU0Cv.xml";
const RSS_APP_BUNDLE_SOURCE =
  process.env.RSS_APP_BUNDLE_SOURCE || "The Latest Bundle";
const BUNDLE_ELIGIBLE_FEED_KEYS = new Set([
  // Keep the global bundle on generic feed groups only.
  // Category groups with dedicated bundles (e.g. sports/entertainment/lifestyle)
  // should not get this extra prepend to avoid timeout-heavy duplication.
  "opinions",
  "videos",
  "podcasts",
  "politics",
  "tech",
  "business",
  "culture",
]);

function prependBundleFeed(feedList = [], feedKey = "news") {
  if (!RSS_APP_BUNDLE_FEED_URL || !BUNDLE_ELIGIBLE_FEED_KEYS.has(feedKey)) {
    return feedList;
  }

  const bundleUrl = String(RSS_APP_BUNDLE_FEED_URL).trim().toLowerCase();
  const alreadyIncluded = feedList.some(
    (feed) =>
      String(feed?.url || "")
        .trim()
        .toLowerCase() === bundleUrl,
  );
  if (alreadyIncluded) {
    return feedList;
  }

  return [
    {
      url: RSS_APP_BUNDLE_FEED_URL,
      source: RSS_APP_BUNDLE_SOURCE,
      priority: "high",
      maxItems: 24,
    },
    ...feedList,
  ];
}

// Helper to extract image from RSS item
function extractImage(item) {
  let imageUrl = null;

  const candidateUrls = [];
  const addCandidate = (value) => {
    const normalized = toPlainText(value).trim();
    if (!normalized) return;
    if (!candidateUrls.includes(normalized)) {
      candidateUrls.push(normalized);
    }
  };

  const addFromObject = (obj) => {
    if (!obj) return;
    if (Array.isArray(obj)) {
      obj.forEach(addFromObject);
      return;
    }
    if (typeof obj === "string") {
      addCandidate(obj);
      return;
    }
    if (typeof obj !== "object") return;

    addCandidate(obj.url);
    addCandidate(obj.href);
    addCandidate(obj.src);
    if (obj.$ && typeof obj.$ === "object") {
      addCandidate(obj.$.url);
      addCandidate(obj.$.href);
      addCandidate(obj.$.src);
    }
  };

  // Special handling for YouTube videos - extract video ID and construct thumbnail URL
  const linkField = item.link || item.url || item.id;
  if (linkField) {
    // Handle both youtube.com and youtu.be formats, plus RSS guid formats
    const youtubeMatch = linkField.match(
      /(?:youtube\.com\/watch\?.*v=([^&?/]+)|youtu\.be\/([^&?/]+)|yt\.googleapis\.com\/v\/([^&?/?]+))/,
    );
    if (
      youtubeMatch &&
      (youtubeMatch[1] || youtubeMatch[2] || youtubeMatch[3])
    ) {
      const videoId = youtubeMatch[1] || youtubeMatch[2] || youtubeMatch[3];
      // Use high quality thumbnail (maxresdefault), fall back to mq quality if not available
      return `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
    }
  }

  // Check for YouTube media:content thumbnails
  if (item["media:content"]) {
    const mediaItems = Array.isArray(item["media:content"])
      ? item["media:content"]
      : [item["media:content"]];
    for (const media of mediaItems) {
      if (media.$ && media.$.url && media.$.url.includes("youtube.com")) {
        const youtubeMatch = media.$.url.match(
          /(?:youtube\.com\/v\/|yt\.googleapis\.com\/v\/)([^&?/?]+)/,
        );
        if (youtubeMatch && youtubeMatch[1]) {
          return `https://i.ytimg.com/vi/${youtubeMatch[1]}/maxresdefault.jpg`;
        }
      }
    }
  }

  // Check iTunes podcast image (common in podcast feeds) - multiple property name variations
  if (item.itunes && item.itunes.image) {
    if (typeof item.itunes.image === "string") return item.itunes.image;
    if (item.itunes.image.$ && item.itunes.image.$.href)
      return item.itunes.image.$.href;
    if (item.itunes.image._ && item.itunes.image._) return item.itunes.image._;
  }

  // Direct iTunes namespace variations
  if (typeof item["itunes:image"] === "string") {
    return item["itunes:image"];
  } else if (item["itunes:image"] && typeof item["itunes:image"] === "object") {
    if (item["itunes:image"].$ && item["itunes:image"].$.href) {
      return item["itunes:image"].$.href;
    }
    addFromObject(item["itunes:image"]);
  }

  // Check image element within itunes namespace
  if (item["itunes:image-href"]) {
    const imageUrl = toPlainText(item["itunes:image-href"]);
    if (isValidImageUrl(imageUrl)) return imageUrl;
  }

  if (item.imageField) {
    addFromObject(item.imageField);
  }

  if (item.image) {
    addFromObject(item.image);
  }

  if (item.media) {
    addFromObject(item.media);
  }

  if (item.thumbnail) {
    addFromObject(item.thumbnail);
  }

  if (item.enclosures) {
    addFromObject(item.enclosures);
  }

  if (item["im:image"]) {
    addFromObject(item["im:image"]);
  }

  // Priority 1: media:content with high resolution (usually best quality for news articles)
  if (item["media:content"]) {
    if (Array.isArray(item["media:content"])) {
      // Sort by width to get highest resolution first
      const sortedMedia = item["media:content"]
        .filter((m) => m.$ && m.$.url && m.$.medium !== "video")
        .sort((a, b) => {
          const widthA = parseInt(a.$.width) || 0;
          const widthB = parseInt(b.$.width) || 0;
          return widthB - widthA;
        });

      if (sortedMedia.length > 0) {
        const bestImage = sortedMedia[0];
        const width = parseInt(bestImage.$.width) || 0;
        // Only use if width is reasonable (prefer images >= 700px, but accept unknowns)
        if (width >= 700 || width === 0) {
          imageUrl = bestImage.$.url;
          if (isValidImageUrl(imageUrl)) return enhanceImageUrl(imageUrl);
        }
      }

      // Fallback to first media:content
      if (item["media:content"][0] && item["media:content"][0].$.url) {
        imageUrl = item["media:content"][0].$.url;
        if (isValidImageUrl(imageUrl)) return imageUrl;
      }
    } else if (item["media:content"].$ && item["media:content"].$.url) {
      imageUrl = item["media:content"].$.url;
      if (isValidImageUrl(imageUrl)) return imageUrl;
    }
  }

  // Priority 2: enclosure (common for high quality images)
  if (item.enclosure) {
    if (item.enclosure.url) {
      imageUrl = item.enclosure.url;
      if (isValidImageUrl(imageUrl)) return imageUrl;
    }
    if (Array.isArray(item.enclosure)) {
      const imageEnclosure = item.enclosure.find(
        (e) => e.type && e.type.startsWith("image/"),
      );
      if (imageEnclosure && imageEnclosure.url) {
        imageUrl = imageEnclosure.url;
        if (isValidImageUrl(imageUrl)) return imageUrl;
      }
      // If no image type, use first enclosure
      if (item.enclosure[0] && item.enclosure[0].url) {
        imageUrl = item.enclosure[0].url;
        if (isValidImageUrl(imageUrl)) return imageUrl;
      }
    }
  }

  // Priority 3: media:thumbnail (check dimensions to avoid small thumbnails)
  if (item["media:thumbnail"]) {
    if (Array.isArray(item["media:thumbnail"])) {
      // Find largest thumbnail
      const sortedThumbs = item["media:thumbnail"]
        .filter((t) => t.$ && t.$.url)
        .sort((a, b) => {
          const widthA = parseInt(a.$.width) || 0;
          const widthB = parseInt(b.$.width) || 0;
          return widthB - widthA;
        });

      if (sortedThumbs.length > 0) {
        const bestThumb = sortedThumbs[0];
        const width = parseInt(bestThumb.$.width) || 0;
        // Prefer thumbnails >= 700px wide
        if (width >= 700 || width === 0) {
          imageUrl = bestThumb.$.url;
          if (isValidImageUrl(imageUrl)) return enhanceImageUrl(imageUrl);
        }
      }
    } else if (item["media:thumbnail"].$ && item["media:thumbnail"].$.url) {
      imageUrl = item["media:thumbnail"].$.url;
      if (isValidImageUrl(imageUrl)) return imageUrl;
    }
  }

  // Check media:group (nested media fields)
  if (item["media:group"]) {
    if (item["media:group"]["media:content"]) {
      const content = item["media:group"]["media:content"];
      if (content.$ && content.$.url) {
        imageUrl = content.$.url;
        if (isValidImageUrl(imageUrl)) return imageUrl;
      }
      if (Array.isArray(content) && content[0] && content[0].$.url) {
        imageUrl = content[0].$.url;
        if (isValidImageUrl(imageUrl)) return imageUrl;
      }
    }
    if (item["media:group"]["media:thumbnail"]) {
      const thumbnail = item["media:group"]["media:thumbnail"];
      if (thumbnail.$ && thumbnail.$.url) {
        imageUrl = thumbnail.$.url;
        if (isValidImageUrl(imageUrl)) return imageUrl;
      }
      if (Array.isArray(thumbnail) && thumbnail[0] && thumbnail[0].$.url) {
        imageUrl = thumbnail[0].$.url;
        if (isValidImageUrl(imageUrl)) return imageUrl;
      }
    }
  }

  if (item.mediaGroup) {
    addFromObject(item.mediaGroup);
  }

  // Legacy fields
  if (item.media && item.media.$) {
    imageUrl = item.media.$.url;
    if (isValidImageUrl(imageUrl)) return imageUrl;
  }
  if (item.thumbnail && item.thumbnail.$) {
    imageUrl = item.thumbnail.$.url;
    if (isValidImageUrl(imageUrl)) return imageUrl;
  }

  for (const candidateUrl of candidateUrls) {
    if (isValidImageUrl(candidateUrl)) return enhanceImageUrl(candidateUrl);
  }

  // Try to extract from content/description HTML
  const content = item.contentEncoded || item.content || item.description || "";
  if (content) {
    // Look for img tags
    const imgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/gi;
    let match;
    const imgUrls = [];

    while ((match = imgRegex.exec(content)) !== null) {
      const url = match[1];
      // Capture all image candidates and keep width hints only for ordering.
      const imgTag = match[0];
      const widthMatch = imgTag.match(/width=["']?(\d+)/i);
      const width = widthMatch ? parseInt(widthMatch[1]) : 0;
      imgUrls.push({ url, width });
    }

    const srcsetRegex = /srcset=["']([^"']+)["']/gi;
    while ((match = srcsetRegex.exec(content)) !== null) {
      const srcset = match[1];
      srcset
        .split(",")
        .map((part) => part.trim().split(/\s+/)[0])
        .filter(Boolean)
        .forEach((url) => imgUrls.push({ url, width: 0 }));
    }

    // Sort by width and return largest
    if (imgUrls.length > 0) {
      imgUrls.sort((a, b) => b.width - a.width);
      const bestCandidate = pickBestImageCandidate(
        imgUrls.map((entry) => entry.url),
      );
      if (bestCandidate && isValidImageUrl(bestCandidate)) return bestCandidate;
    }
  }

  // Category-specific fallback images for better UX
  const title = toLowerSearchText(item.title);
  const description = toLowerSearchText(item.description);

  // Log which items are falling back to splash images (for debugging)
  if (
    item.source &&
    (item.source.includes("YouTube") ||
      item.source.includes("News") ||
      item.source.includes("Podcast"))
  ) {
    console.log(
      `[Image Fallback] ${item.source}: "${toPlainText(item.title).substring(0, 50)}..."`,
    );
  }

  const articlePreviewImage = getArticlePreviewImage(item.link || item.url);
  if (articlePreviewImage) {
    return articlePreviewImage;
  }

  if (title.includes("podcast") || description.includes("podcast")) {
    return "https://images.unsplash.com/photo-1478737270239-2f02b77fc618?w=1600&q=85"; // Podcast microphone
  }

  if (title.includes("opinion") || title.includes("editorial")) {
    return "https://images.unsplash.com/photo-1586339949216-35c2747e98f8?w=1600&q=85"; // Opinion/writing
  }

  if (title.includes("video") || description.includes("video")) {
    return "https://images.unsplash.com/photo-1560169897-fc0cdbdfa4d5?w=1600&q=85"; // Video
  }

  // Default fallback image
  return "https://images.unsplash.com/photo-1495020689067-958852a7765e?w=1600&q=85";
}

// Helper function to validate image URLs
function isValidImageUrl(url) {
  if (!url || typeof url !== "string") return false;

  // Keep validation permissive: only ensure we have a non-empty URL string.
  if (url.trim().length === 0) return false;

  return true;
}

function extractAuthor(item) {
  if (item.creator) return toPlainText(item.creator); // dc:creator
  if (item.author) return toPlainText(item.author); // author field
  return "";
}

// Helper to extract the actual source from RSS item (for bundled feeds)
function extractSource(item, defaultSource) {
  // Check for source in custom fields
  if (item.source && item.source.title) return toPlainText(item.source.title);
  if (item.source && typeof item.source === "string")
    return toPlainText(item.source);

  // Try to extract from link domain
  if (item.link) {
    try {
      const url = new URL(item.link);
      const domain = url.hostname.replace("www.", "");

      // Map common domains to readable names
      const domainMap = {
        "nytimes.com": "New York Times",
        "theguardian.com": "The Guardian",
        "bbc.com": "BBC News",
        "bbc.co.uk": "BBC News",
        "cnn.com": "CNN",
        "reuters.com": "Reuters",
        "apnews.com": "Associated Press",
        "washingtonpost.com": "Washington Post",
        "wsj.com": "Wall Street Journal",
        "foxnews.com": "Fox News",
        "nbcnews.com": "NBC News",
        "abcnews.go.com": "ABC News",
        "cbsnews.com": "CBS News",
        "npr.org": "NPR",
        "politico.com": "Politico",
        "bloomberg.com": "Bloomberg",
        "cnbc.com": "CNBC",
        "techcrunch.com": "TechCrunch",
        "theverge.com": "The Verge",
        "wired.com": "Wired",
        "arstechnica.com": "Ars Technica",
        "engadget.com": "Engadget",
        "variety.com": "Variety",
        "hollywoodreporter.com": "Hollywood Reporter",
        "deadline.com": "Deadline",
        "espn.com": "ESPN",
        "si.com": "Sports Illustrated",
        "cbssports.com": "CBS Sports",
        "nypost.com": "New York Post",
        "aljazeera.com": "Al Jazeera",
        "dw.com": "Deutsche Welle",
        "france24.com": "France 24",
        "channelnewsasia.com": "Channel NewsAsia",
        "scmp.com": "South China Morning Post",
        "timesofindia.indiatimes.com": "Times of India",
        "thestar.com.my": "The Star Malaysia",
        "abc.net.au": "ABC News Australia",
        "cbc.ca": "CBC News",
        "usatoday.com": "USA Today",
      };

      // Return mapped name or capitalize domain
      if (domainMap[domain]) return domainMap[domain];

      // Capitalize first letter of domain name
      const baseDomain = domain.split(".")[0];
      return baseDomain.charAt(0).toUpperCase() + baseDomain.slice(1);
    } catch (_error) {
      // If URL parsing fails, use default
    }
  }

  // Fall back to provided source
  return toPlainText(defaultSource);
}

// ── Opinion classifier ──────────────────────────────────────────────────────
// Used to separate bundle-feed items between Top Stories (news) and Opinions.
const OPINION_URL_MARKERS = [
  "/opinion",
  "/commentary",
  "/editorial",
  "/column",
  "/op-ed",
  "/perspective",
  "/analysis",
  "/viewpoint",
  "/debate",
];
const OPINION_CATEGORY_WORDS = [
  "opinion",
  "commentary",
  "editorial",
  "column",
  "op-ed",
  "perspective",
  "analysis",
  "viewpoint",
  "debate",
  "comment",
];
const OPINION_TITLE_PREFIXES = [
  "opinion:",
  "op-ed:",
  "editorial:",
  "analysis:",
  "perspective:",
  "column:",
];
const OPINION_SOURCE_SUFFIXES = [" opinion", " editorial", " commentary"];

function classifyAsOpinion(item) {
  const url = toLowerSearchText(item.url || item.link);
  const category = toLowerSearchText(item.category);
  const title = toLowerSearchText(item.title);
  const source = toLowerSearchText(item.source);

  if (OPINION_URL_MARKERS.some((p) => url.includes(p))) return true;
  if (OPINION_CATEGORY_WORDS.some((w) => category.includes(w))) return true;
  if (OPINION_TITLE_PREFIXES.some((p) => title.startsWith(p))) return true;
  if (OPINION_SOURCE_SUFFIXES.some((s) => source.endsWith(s))) return true;
  return false;
}

// Parse a single RSS feed
async function parseFeed(feedConfig, options = {}) {
  if (feedConfig?.provider === "newsapi") {
    return parseNewsApiFeed(feedConfig, options);
  }

  if (feedConfig?.provider === "gnews") {
    return parseGNewsFeed(feedConfig, options);
  }

  if (shouldSkipFeed(feedConfig.url)) {
    return [];
  }

  try {
    const resolvedTimeout = resolveFeedTimeout(feedConfig);
    const requestTimeout =
      Number.isFinite(options?.feedTimeoutMs) && options.feedTimeoutMs > 0
        ? Math.min(resolvedTimeout, options.feedTimeoutMs)
        : resolvedTimeout;

    const response = await axios.get(feedConfig.url, {
      timeout: requestTimeout,
      responseType: "text",
      headers: buildFeedRequestHeaders(feedConfig.url),
    });
    const feed = await parser.parseString(response.data);
    const requestedMaxItems = options.maxItems ?? MAX_ITEMS_PER_FEED;
    const feedSpecificMax = Number.isFinite(feedConfig?.maxItems)
      ? feedConfig.maxItems
      : 0;
    const priorityFloor =
      feedConfig?.priority === "high" ? PRIORITY_FEED_MIN_ITEMS : 0;
    const maxItems = Math.max(
      requestedMaxItems,
      feedSpecificMax,
      priorityFloor,
    );
    const rawItems = Array.isArray(feed.items)
      ? feed.items.slice(0, maxItems)
      : [];
    const filteredItems = rawItems
      .filter((item) => !shouldFilterOut(item)) // Apply filtering
      .map((item) => ({
        sourceId: buildManagedSourceId(options.feedKey || "news", feedConfig),
        sourceKey: buildManagedSourceKey(
          buildManagedSourceId(options.feedKey || "news", feedConfig),
        ),
        sourceSlug: buildSourceSlug(extractSource(item, feedConfig.source)),
        title: stripHtml(item.title || "Untitled"), // Strip HTML from title
        description: stripHtml(item.contentSnippet || item.description || ""), // Strip HTML from description
        content: stripHtml(
          item.content || item.contentEncoded || item.description || "",
        ), // Strip HTML from content
        url: toPlainText(item.link), // Use 'url' instead of 'link' for consistency with components
        link: toPlainText(item.link), // Keep 'link' for backward compatibility
        canonicalUrl: normalizeUrl(item.link) || "",
        image: extractImage(item),
        source: extractSource(item, feedConfig.source), // Outlet / publisher source
        author: extractAuthor(item),
        publishedAt: normalizePublishedAt(item.pubDate || item.isoDate),
        publishedAtEpoch: toPublishedAtEpoch(item.pubDate || item.isoDate),
        category:
          toPlainText(item.categories ? item.categories[0] : "News") || "News",
        _feedUrl: feedConfig.url, // internal: used for bundle classification; stripped before response
      }));

    await recordFeedHealth(feedConfig, {
      status: "healthy",
      httpStatus: 200,
      itemCount: filteredItems.length,
      message: "",
    });

    console.log(
      `${feedConfig.source}: ${rawItems.length} sampled, ${filteredItems.length} after filtering`,
    );
    return filteredItems;
  } catch (error) {
    cacheFeedFailure(feedConfig.url, error);

    const status = getFeedFailureStatus(error);
    await recordFeedHealth(feedConfig, {
      status: "failed",
      httpStatus: status,
      itemCount: 0,
      message: toPlainText(error?.message),
    });
    const prefix =
      status && [401, 403, 404, 406].includes(status)
        ? "Skipped feed"
        : "Error parsing feed";
    console.warn(`${prefix} ${feedConfig.source}:`, error.message);
    return [];
  }
}

function selectFeedsForRequest(feedList = [], options = {}) {
  const maxFeeds = options.maxFeeds ?? MAX_FEEDS_PER_REQUEST;
  if (!Array.isArray(feedList) || feedList.length === 0 || maxFeeds <= 0)
    return [];

  const highPriorityFeeds = feedList.filter(
    (feed) => feed?.priority === "high",
  );
  const standardFeeds = feedList.filter(
    (feed) => feed?.priority !== "high" && feed?.priority !== LOW_PRIORITY_FEED,
  );
  const lowPriorityFeeds = feedList.filter(
    (feed) => feed?.priority === LOW_PRIORITY_FEED,
  );

  if (highPriorityFeeds.length >= maxFeeds) {
    return highPriorityFeeds.slice(0, maxFeeds);
  }

  const remainingSlots = maxFeeds - highPriorityFeeds.length;
  const rotatableFeeds = [...standardFeeds, ...lowPriorityFeeds];
  if (rotatableFeeds.length <= remainingSlots) {
    return [...highPriorityFeeds, ...rotatableFeeds];
  }

  if (
    options.contextRelevance &&
    String(options.feedKey || "") === "podcasts"
  ) {
    return [...highPriorityFeeds, ...rotatableFeeds.slice(0, remainingSlots)];
  }

  const feedKey = String(options.feedKey || "default");
  const currentOffset = feedRotationOffsets.get(feedKey) || 0;
  const rotatedStandardFeeds = [
    ...rotatableFeeds.slice(currentOffset),
    ...rotatableFeeds.slice(0, currentOffset),
  ];
  const selectedStandardFeeds = rotatedStandardFeeds.slice(0, remainingSlots);

  if (!options.disableRotation) {
    const nextOffset =
      (currentOffset + selectedStandardFeeds.length) % rotatableFeeds.length;
    feedRotationOffsets.set(feedKey, nextOffset);
  }

  return [...highPriorityFeeds, ...selectedStandardFeeds];
}

// A dedicated "<category>Opinions" / "<category>Videos" feed key (see the
// RSS_FEEDS entries and the handler's dedicated-catalog check) has no
// per-key config of its own — fall back to whatever its base category
// ("entertainmentOpinions" -> "entertainment") already has configured, so
// adding a new dedicated catalog automatically inherits the same feed-count
// cap and soft-timeout protection instead of silently losing both.
function getBaseFeedKey(feedKey = "") {
  return String(feedKey || "").replace(/(Opinions|Videos)$/, "") || feedKey;
}

function getMaxFeedsForKey(feedKey = "news") {
  if (MAX_FEEDS_BY_KEY[feedKey] !== undefined) return MAX_FEEDS_BY_KEY[feedKey];
  return MAX_FEEDS_BY_KEY[getBaseFeedKey(feedKey)] || MAX_FEEDS_PER_REQUEST;
}

function getSoftTimeoutForFeedKey(feedKey = "news") {
  if (SOFT_TIMEOUT_BY_FEED_KEY[feedKey] !== undefined) {
    return SOFT_TIMEOUT_BY_FEED_KEY[feedKey];
  }
  return SOFT_TIMEOUT_BY_FEED_KEY[getBaseFeedKey(feedKey)] || 0;
}

// Fetch multiple feeds in parallel, capped at MAX_FEEDS_PER_REQUEST to keep response fast
async function fetchFeeds(feedList, options = {}) {
  const limited = selectFeedsForRequest(feedList, options);
  console.log(
    `Starting to fetch ${limited.length} RSS feeds (${feedList.length} configured, ${limited.filter((f) => f?.priority === "high").length} priority)...`,
  );

  // With a deadline, a feed that hasn't answered in time contributes nothing
  // instead of holding the whole request open — the rest still return.
  const deadlineMs = Number(options.deadlineMs) || 0;
  const skippedForDeadline = [];
  const feedPromises = limited.map((feed) => {
    const feedPromise = parseFeed(feed, options);
    if (!deadlineMs) return feedPromise;
    return Promise.race([
      feedPromise,
      sleep(deadlineMs).then(() => {
        skippedForDeadline.push(feed?.source || feed?.url);
        return [];
      }),
    ]);
  });
  const results = await Promise.allSettled(feedPromises);

  if (skippedForDeadline.length > 0) {
    console.warn(
      `[RSS] ${skippedForDeadline.length} feed(s) skipped after ${deadlineMs}ms deadline: ${skippedForDeadline.join(", ")}`,
    );
  }

  const successful = results.filter(
    (r) => r.status === "fulfilled" && r.value.length > 0,
  ).length;
  const failed = results.filter(
    (r) =>
      r.status === "rejected" ||
      (r.status === "fulfilled" && r.value.length === 0),
  ).length;
  console.log(
    `RSS Fetch complete: ${successful} successful, ${failed} failed/empty`,
  );

  const allItems = results
    .filter((result) => result.status === "fulfilled")
    .flatMap((result) => result.value);

  const deduped = dedupeItems(allItems).sort(
    (a, b) =>
      (Number(b.publishedAtEpoch) || toPublishedAtEpoch(b.publishedAt)) -
      (Number(a.publishedAtEpoch) || toPublishedAtEpoch(a.publishedAt)),
  );

  // Skip article image enrichment — feed metadata already provides images and enrichment
  // fetches each article page which is the main source of latency.
  console.log(
    `Deduped ${allItems.length} → ${deduped.length} items; skipping image enrichment for speed.`,
  );
  return deduped;
}

function buildSourceBreakdown(items = [], maxSources = 12) {
  const counts = new Map();

  items.forEach((item) => {
    const source = toPlainText(item?.source) || "Unknown Source";
    counts.set(source, (counts.get(source) || 0) + 1);
  });

  const topSources = Array.from(counts.entries())
    .map(([source, count]) => ({ source, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, maxSources);

  return {
    totalItems: items.length,
    uniqueSources: counts.size,
    topSources,
  };
}

function logSourceBreakdown(label, items = []) {
  const stats = buildSourceBreakdown(items, 8);
  console.log(
    `[SOURCE STATS] ${label}: ${stats.totalItems} items across ${stats.uniqueSources} sources`,
  );
  if (stats.topSources.length > 0) {
    console.log(
      `[SOURCE STATS] ${label} top sources: ${stats.topSources.map((s) => `${s.source} (${s.count})`).join(", ")}`,
    );
  }
  return stats;
}

// Check if cache is valid
function isCacheValid(cacheKey) {
  const cached = cache[cacheKey];
  if (!cached) return false; // Cache key doesn't exist yet
  if (Date.now() - cached.timestamp >= CACHE_DURATION) return false;

  // Do not treat empty arrays as valid cache; allow immediate refetch.
  if (Array.isArray(cached.data)) {
    return cached.data.length > 0;
  }

  return Boolean(cached.data);
}

exports.handler = async (event, _context) => {
  const {
    type = "news",
    category,
    search,
    sourceStats,
    strictSearch = "0",
    relaxSearchFallback = "1",
    minStrictResults = "6",
  } = event.queryStringParameters || {};
  const normalizedCategory = normalizeRequestCategory(category);
  const includeSourceStats = ["1", "true", "yes"].includes(
    String(sourceStats || "").toLowerCase(),
  );
  const useStrictSearch = ["1", "true", "yes"].includes(
    String(strictSearch || "").toLowerCase(),
  );
  const allowRelaxedFallback = ["1", "true", "yes"].includes(
    String(relaxSearchFallback || "").toLowerCase(),
  );
  const strictMinimum = Math.max(
    1,
    Math.min(parseInt(minStrictResults, 10) || 6, 20),
  );
  let cacheKey = normalizedCategory ? `${type}_${normalizedCategory}` : type;

  // Set CORS headers
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Content-Type": "application/json",
    // Read-only, non-personalized responses — allow the CDN/browser to serve a
    // short-lived cached copy instead of round-tripping the function every time.
    // netlify.toml's blanket no-cache rule for /.netlify/functions/* is overridden
    // by this response header on a per-function basis (auth/authStore are untouched).
    "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
  };

  // Handle preflight
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers, body: "" };
  }

  const rateLimit = await enforceRateLimit(event, {
    scope: "rss-aggregator",
    maxRequests: search && search.trim().length > 0 ? 25 : 90,
    windowMs: 60 * 1000,
    keySuffix:
      search && search.trim().length > 0 ? "search" : String(type || "news"),
  });

  if (!rateLimit.allowed) {
    return {
      statusCode: 429,
      headers: { ...headers, ...rateLimit.headers },
      body: JSON.stringify({ error: "Rate limit exceeded" }),
    };
  }

  try {
    let data;

    // SEARCH FUNCTIONALITY - Cache-first, future-proof search across ALL RSS feeds
    // Automatically includes any new categories/feeds added to RSS_FEEDS
    if (search && search.trim().length > 0) {
      const searchTerm = toLowerSearchText(search).trim();
      const searchCacheKey = buildSearchCacheKey(searchTerm, {
        strictSearch: useStrictSearch,
        allowRelaxedFallback,
        strictMinimum,
      });
      console.log(`[SEARCH] Searching for: "${searchTerm}"`);

      const inMemorySearchCache = cache[searchCacheKey];
      if (inMemorySearchCache && isCacheValid(searchCacheKey)) {
        const statsPayload = includeSourceStats
          ? { sourceStats: buildSourceBreakdown(inMemorySearchCache.data) }
          : {};
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            data: inMemorySearchCache.data,
            cached: true,
            timestamp: inMemorySearchCache.timestamp,
            count: inMemorySearchCache.data.length,
            searchTerm,
            searchMode:
              inMemorySearchCache.searchMode ||
              (useStrictSearch ? "strict" : "relaxed"),
            strictSearchEnabled: useStrictSearch,
            minStrictResults: strictMinimum,
            ...statsPayload,
          }),
        };
      }

      const persistedSearchSnapshot = await getPersistedSnapshot(
        searchCacheKey,
        SEARCH_CACHE_DURATION,
      );
      if (persistedSearchSnapshot?.items?.length > 0) {
        cache[searchCacheKey] = {
          data: persistedSearchSnapshot.items,
          timestamp:
            Date.parse(persistedSearchSnapshot.timestamp) || Date.now(),
          searchMode:
            persistedSearchSnapshot.context?.searchMode ||
            (useStrictSearch ? "strict" : "relaxed"),
        };

        const statsPayload = includeSourceStats
          ? { sourceStats: buildSourceBreakdown(persistedSearchSnapshot.items) }
          : {};
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            data: persistedSearchSnapshot.items,
            cached: true,
            timestamp:
              Date.parse(persistedSearchSnapshot.timestamp) || Date.now(),
            count: persistedSearchSnapshot.items.length,
            searchTerm,
            searchMode:
              persistedSearchSnapshot.context?.searchMode ||
              (useStrictSearch ? "strict" : "relaxed"),
            strictSearchEnabled: useStrictSearch,
            minStrictResults: strictMinimum,
            ...statsPayload,
          }),
        };
      }

      // ── Step 1: Collect all cached data (instant, no network) ──────────────
      const allData = [];
      const staleCacheKeys = [];
      const emptyCacheKeys = [];
      const searchBuckets = Array.from(
        new Set([
          ...Object.keys(cache),
          ...Object.keys(RSS_FEEDS),
          ...Array.from(getExternalFeedCatalog().keys()),
        ]),
      );

      let persistedFallbackHits = 0;
      const bucketResults = await Promise.all(
        searchBuckets.map(async (key) => {
          if (!getConfiguredFeedCatalog(key).length && !cache[key]) return null;
          const cachedBucket = cache[key];

          if (
            cachedBucket &&
            cachedBucket.data &&
            Array.isArray(cachedBucket.data)
          ) {
            // stale but still usable — also queued for a live top-up below
            return { key, items: cachedBucket.data, stale: !isCacheValid(key) };
          }

          // In-memory cache is cold (e.g. a fresh lambda instance) — fall back
          // to the persisted, warm-job-rotated snapshot for this category
          // instead of treating it as empty. Still queued for a live top-up,
          // since a persisted snapshot can be up to 24h old.
          const persisted = await getPersistedSnapshot(
            key,
            SNAPSHOT_STALE_DURATION,
          );
          if (persisted?.items?.length) {
            cache[key] = {
              data: persisted.items,
              timestamp: Date.parse(persisted.timestamp) || Date.now(),
            };
            persistedFallbackHits += 1;
            return { key, items: persisted.items, stale: true };
          }

          return { key, items: null, stale: true };
        }),
      );

      bucketResults.forEach((result) => {
        if (!result) return;
        if (Array.isArray(result.items)) allData.push(...result.items);
        if (result.stale) staleCacheKeys.push(result.key);
        if (!result.items?.length) emptyCacheKeys.push(result.key);
      });
      console.log(
        `[SEARCH] ${allData.length} items in cache (${persistedFallbackHits} from persisted snapshots); ${staleCacheKeys.length} stale/empty buckets across ${searchBuckets.length} feed groups`,
      );

      // ── Step 2: Live top-up only for a few core categories with no data ───
      // Stale-but-present buckets are searched as-is: the hourly warm cron
      // keeps them fresh enough. Topping up every stale bucket launched ~180
      // feed fetches per search; they all blew their budget, returned nothing,
      // and kept running in the background, pushing concurrent searches
      // (sharedSummary, clusters, the page itself) past the 30s hard limit.
      // Skipped entirely when the saved pool is already large enough to search.
      const liveTopUpKeys =
        allData.length >= SEARCH_TOPUP_MIN_CACHED_ITEMS
          ? []
          : SEARCH_LIVE_TOPUP_PRIORITY.filter((key) =>
              emptyCacheKeys.includes(key),
            ).slice(0, SEARCH_MAX_LIVE_TOPUP_BUCKETS);
      if (liveTopUpKeys.length > 0) {
        // Tightly limited sources per category specifically for search-triggered fetches
        const SEARCH_SOURCES_LIMIT = 8; // keep search freshening under serverless time budgets
        const SEARCH_VIDEO_SOURCES_LIMIT = 10;
        const GLOBAL_SEARCH_TIMEOUT = 8500; // keep below common function hard limits

        const fetchCategoryWithTimeout = async (catKey) => {
          try {
            const configuredFeeds = prependBundleFeed(
              getConfiguredFeedCatalog(catKey),
              catKey,
            );
            const feedList = await getEffectiveFeedList(
              catKey,
              configuredFeeds,
            );
            const prioritizedFeedList = prioritizeFeedsForContext(
              catKey,
              feedList,
              {
                category: catKey,
                search,
              },
            );
            const sourceLimit =
              catKey === "videos"
                ? SEARCH_VIDEO_SOURCES_LIMIT
                : SEARCH_SOURCES_LIMIT;
            const sourcesToFetch = prioritizedFeedList.slice(0, sourceLimit);
            if (sourcesToFetch.length === 0) return [];
            console.log(
              `[SEARCH] Fetching stale/empty category "${catKey}": ${sourcesToFetch.length} sources`,
            );

            const feedTimeoutMs = catKey === "videos" ? 3200 : 2500;
            const perCategoryTimeout = new Promise((_, reject) =>
              setTimeout(
                () => reject(new Error(`Timeout: ${catKey}`)),
                catKey === "videos" ? 5500 : 4500,
              ),
            );
            return await Promise.race([
              fetchFeeds(sourcesToFetch, {
                feedKey: catKey,
                maxFeeds: sourceLimit,
                maxItems: catKey === "videos" ? 18 : 24,
                feedTimeoutMs,
                // Keep the feeds that answered in time instead of losing the
                // whole category to one slow source.
                deadlineMs: feedTimeoutMs,
                contextRelevance: {
                  category: catKey,
                  search,
                },
              }),
              perCategoryTimeout,
            ]);
          } catch (err) {
            console.warn(`[SEARCH] Skipped "${catKey}": ${err.message}`);
            return [];
          }
        };

        try {
          // Global race: either all stale categories finish or we cut off at 7.5s
          const globalTimeout = new Promise((resolve) =>
            setTimeout(() => {
              console.warn(
                "[SEARCH] Global timeout hit — using partial results",
              );
              resolve([]);
            }, GLOBAL_SEARCH_TIMEOUT),
          );

          const fetchAll = Promise.all(
            liveTopUpKeys.map(fetchCategoryWithTimeout),
          ).then((results) => results.flat());

          const freshData = await Promise.race([fetchAll, globalTimeout]);
          console.log(
            `[SEARCH] Fetched ${freshData.length} fresh articles from stale categories`,
          );

          // Merge fresh + cached, dedup with URL/title heuristics
          const mergedItems = dedupeItems([...allData, ...freshData]);
          allData.length = 0;
          allData.push(...mergedItems);
        } catch (err) {
          console.error(
            "[SEARCH] Unexpected error during stale-fetch:",
            err.message,
          );
          // allData still has whatever was cached — safe to continue
        }
      }

      console.log(
        `[SEARCH] Total ${allData.length} unique items available for search`,
      );

      const strictResults = dedupeItems(allData)
        .map((item) => {
          const relevance = evaluateSearchRelevance(item, searchTerm, {
            strictMode: useStrictSearch,
          });
          return {
            ...item,
            relevanceScore: relevance.score,
            relevanceRationale: relevance.rationale,
            _isRelevant: relevance.isMatch,
          };
        })
        .filter((item) => item._isRelevant)
        .sort((a, b) => b.relevanceScore - a.relevanceScore)
        .map(({ _isRelevant, ...rest }) => rest);

      let scoredResults = strictResults;
      let searchModeUsed = useStrictSearch ? "strict" : "relaxed";

      if (
        useStrictSearch &&
        allowRelaxedFallback &&
        strictResults.length < strictMinimum
      ) {
        const relaxedResults = dedupeItems(allData)
          .map((item) => {
            const relevance = evaluateSearchRelevance(item, searchTerm, {
              strictMode: false,
            });
            return {
              ...item,
              relevanceScore: relevance.score,
              relevanceRationale: relevance.rationale,
              _isRelevant: relevance.isMatch,
            };
          })
          .filter((item) => item._isRelevant)
          .sort((a, b) => b.relevanceScore - a.relevanceScore)
          .map(({ _isRelevant, ...rest }) => rest);

        scoredResults = relaxedResults;
        searchModeUsed = "relaxed-fallback";
        console.log(
          `[SEARCH] Strict mode yielded ${strictResults.length} (<${strictMinimum}), switched to relaxed fallback: ${relaxedResults.length}`,
        );
      }

      console.log(`[SEARCH] Relevant matches: ${scoredResults.length}`);

      if (scoredResults.length > 0) {
        const sampleMatches = scoredResults.slice(0, 3).map((r) => ({
          title: r.title?.substring(0, 60),
          source: r.source,
          relevanceScore: r.relevanceScore,
          rationale: r.relevanceRationale,
        }));
        console.log(
          "[SEARCH] Top ranked sample:",
          JSON.stringify(sampleMatches),
        );
      }

      console.log(
        `[SEARCH] Found ${scoredResults.length} results for "${searchTerm}"`,
      );
      if (scoredResults.length > 0) {
        logSourceBreakdown(`search:${searchTerm}`, scoredResults);
      }

      cache[searchCacheKey] = {
        data: scoredResults,
        timestamp: Date.now(),
        searchMode: searchModeUsed,
      };

      await persistSnapshot(searchCacheKey, scoredResults, {
        type: "search",
        category: searchTerm,
        searchMode: searchModeUsed,
        strictSearchEnabled: useStrictSearch,
        minStrictResults: strictMinimum,
      });

      const statsPayload = includeSourceStats
        ? { sourceStats: buildSourceBreakdown(scoredResults) }
        : {};

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          data: scoredResults,
          cached: false,
          timestamp: Date.now(),
          count: scoredResults.length,
          searchTerm,
          searchMode: searchModeUsed,
          strictSearchEnabled: useStrictSearch,
          minStrictResults: strictMinimum,
          ...statsPayload,
        }),
      };
    }

    // Check cache first (non-search requests)
    if (isCacheValid(cacheKey)) {
      console.log(`Returning cached data for ${cacheKey}`);
      const cachedData = cache[cacheKey].data;
      const statsPayload = includeSourceStats
        ? { sourceStats: buildSourceBreakdown(cachedData || []) }
        : {};
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          data: cachedData,
          cached: true,
          timestamp: cache[cacheKey].timestamp,
          ...statsPayload,
        }),
      };
    }

    const persistedSnapshot = await getPersistedSnapshot(
      cacheKey,
      CACHE_DURATION,
    );
    if (persistedSnapshot?.items?.length) {
      console.log(`Returning persisted snapshot for ${cacheKey}`);
      cache[cacheKey] = {
        data: persistedSnapshot.items,
        timestamp: Date.parse(persistedSnapshot.timestamp) || Date.now(),
      };
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          data: persistedSnapshot.items,
          cached: true,
          persisted: true,
          timestamp: persistedSnapshot.timestamp,
          count: persistedSnapshot.count || persistedSnapshot.items.length,
          ...(includeSourceStats
            ? { sourceStats: buildSourceBreakdown(persistedSnapshot.items) }
            : {}),
        }),
      };
    }

    const staleSnapshot = search
      ? null
      : await getPersistedSnapshot(cacheKey, SNAPSHOT_STALE_DURATION);

    // Determine which feeds to fetch
    let activeFeedKey = getConfiguredFeedCatalog(type).length ? type : "news";
    let feedsToFetch = await getEffectiveFeedList(
      activeFeedKey,
      prependBundleFeed(
        getConfiguredFeedCatalog(activeFeedKey).length
          ? getConfiguredFeedCatalog(activeFeedKey)
          : getConfiguredFeedCatalog("news"),
        activeFeedKey,
      ),
    );

    if (type === "podcasts") {
      activeFeedKey = "podcasts";
      feedsToFetch = await getEffectiveFeedList(
        activeFeedKey,
        prependBundleFeed(getConfiguredFeedCatalog("podcasts"), activeFeedKey),
      );
      feedsToFetch = prioritizeFeedsForContext(activeFeedKey, feedsToFetch, {
        category: normalizedCategory,
        search,
      });
      console.log(
        `Fetching PODCASTS${normalizedCategory ? ` (${normalizedCategory})` : ""}:`,
        feedsToFetch.length,
        "sources",
      );
    } else if (normalizedCategory) {
      // If category specified, fetch relevant feeds for non-podcast types.
      const cat = normalizedCategory;

      if (cat === "sports") {
        activeFeedKey = "sports";
        feedsToFetch = await getEffectiveFeedList(
          activeFeedKey,
          prependBundleFeed(getConfiguredFeedCatalog("sports"), activeFeedKey),
        );
        console.log(`Fetching SPORTS ${type}:`, feedsToFetch.length, "sources");
      } else if (cat === "politics") {
        activeFeedKey = "politics";
        feedsToFetch = await getEffectiveFeedList(
          activeFeedKey,
          prependBundleFeed(
            getConfiguredFeedCatalog("politics"),
            activeFeedKey,
          ),
        );
        console.log(
          `Fetching POLITICS ${type}:`,
          feedsToFetch.length,
          "sources",
        );
      } else if (
        cat === "tech" ||
        cat === "technology" ||
        cat === "business-tech"
      ) {
        activeFeedKey = "tech";
        feedsToFetch = await getEffectiveFeedList(
          activeFeedKey,
          prependBundleFeed(getConfiguredFeedCatalog("tech"), activeFeedKey),
        );
        console.log(`Fetching TECH ${type}:`, feedsToFetch.length, "sources");
      } else if (cat === "business" || cat === "finance") {
        activeFeedKey = "business";
        feedsToFetch = await getEffectiveFeedList(
          activeFeedKey,
          prependBundleFeed(
            getConfiguredFeedCatalog("business"),
            activeFeedKey,
          ),
        );
        console.log(
          `Fetching BUSINESS ${type}:`,
          feedsToFetch.length,
          "sources",
        );
      } else if (cat === "entertainment") {
        activeFeedKey = "entertainment";
        feedsToFetch = await getEffectiveFeedList(
          activeFeedKey,
          prependBundleFeed(
            getConfiguredFeedCatalog("entertainment"),
            activeFeedKey,
          ),
        );
        console.log(
          `Fetching ENTERTAINMENT ${type}:`,
          feedsToFetch.length,
          "sources",
        );
      } else if (cat === "lifestyle") {
        activeFeedKey = "lifestyle";
        feedsToFetch = await getEffectiveFeedList(
          activeFeedKey,
          prependBundleFeed(
            getConfiguredFeedCatalog("lifestyle"),
            activeFeedKey,
          ),
        );
        console.log(
          `Fetching LIFESTYLE ${type}:`,
          feedsToFetch.length,
          "sources",
        );
      } else if (cat === "culture") {
        activeFeedKey = "culture";
        feedsToFetch = await getEffectiveFeedList(
          activeFeedKey,
          prependBundleFeed(getConfiguredFeedCatalog("culture"), activeFeedKey),
        );
        console.log(
          `Fetching CULTURE ${type}:`,
          feedsToFetch.length,
          "sources",
        );
      } else {
        // For unknown categories, keep the default feeds for the type
        console.log(
          `Fetching ${type.toUpperCase()} feeds (default):`,
          feedsToFetch.length,
          "sources",
        );
      }
    }

    // If a dedicated "<category>Opinions" / "<category>Videos" catalog
    // exists in RSS_FEEDS, use it instead of reusing the category's general
    // news catalog above. This is generic by construction: any category
    // picks up dedicated coverage automatically the moment a matching
    // "<category>Opinions" or "<category>Videos" key is added to RSS_FEEDS —
    // no branching logic needs to change to extend this to another category.
    if (type === "opinions" || type === "videos") {
      const dedicatedKey = `${activeFeedKey}${type === "opinions" ? "Opinions" : "Videos"}`;
      const dedicatedCatalog = getConfiguredFeedCatalog(dedicatedKey);
      if (dedicatedCatalog.length > 0) {
        activeFeedKey = dedicatedKey;
        feedsToFetch = await getEffectiveFeedList(
          dedicatedKey,
          prependBundleFeed(dedicatedCatalog, dedicatedKey),
        );
        console.log(
          `Using dedicated ${dedicatedKey} catalog:`,
          feedsToFetch.length,
          "sources",
        );
      }
    }

    feedsToFetch = prioritizeFeedsForContext(activeFeedKey, feedsToFetch, {
      category: normalizedCategory,
      search,
    });

    // Fetch fresh data
    const softTimeoutMs = staleSnapshot?.items?.length
      ? getSoftTimeoutForFeedKey(activeFeedKey)
      : 0;

    // Concurrent requests for the same non-search feed share one fetch instead
    // of each refetching every source in parallel. With no snapshot to fall
    // back on, cap the per-feed wait so the request finishes well inside the
    // platform's hard function timeout.
    const inFlightKey = search ? null : cacheKey;
    let fetchPromise = inFlightKey ? inFlightFetches.get(inFlightKey) : null;
    if (fetchPromise) {
      console.log(`Joining in-flight fetch for ${cacheKey}`);
    } else {
      console.log(`Fetching fresh data for ${cacheKey}`);
      fetchPromise = fetchFeeds(feedsToFetch, {
        feedKey: activeFeedKey,
        maxFeeds: getMaxFeedsForKey(activeFeedKey),
        contextRelevance: {
          category: normalizedCategory,
          search,
        },
        deadlineMs: softTimeoutMs > 0 ? 0 : NO_SNAPSHOT_FETCH_DEADLINE_MS,
      });
      if (inFlightKey) {
        inFlightFetches.set(inFlightKey, fetchPromise);
        fetchPromise
          .finally(() => inFlightFetches.delete(inFlightKey))
          .catch(() => {});
      }
    }

    if (softTimeoutMs > 0) {
      const timedFetch = await Promise.race([
        fetchPromise
          .then((freshData) => ({ kind: "fresh", data: freshData }))
          .catch((fetchError) => ({ kind: "error", error: fetchError })),
        sleep(softTimeoutMs).then(() => ({ kind: "stale" })),
      ]);

      if (timedFetch.kind === "fresh") {
        data = timedFetch.data;
      } else if (timedFetch.kind === "error") {
        throw timedFetch.error;
      } else {
        console.warn(
          `[RSS] Soft timeout hit for ${cacheKey} after ${softTimeoutMs}ms; returning stale snapshot`,
        );
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            data: staleSnapshot.items,
            cached: true,
            persisted: true,
            stale: true,
            softTimeout: true,
            timestamp: staleSnapshot.timestamp,
            count: staleSnapshot.count || staleSnapshot.items.length,
            ...(includeSourceStats
              ? { sourceStats: buildSourceBreakdown(staleSnapshot.items) }
              : {}),
          }),
        };
      }
    } else {
      data = await fetchPromise;
    }

    // ── Bundle-feed classification ────────────────────────────────────────────
    // Items fetched from the bundle feed are mixed content (news + opinions).
    // For `news` requests  : keep only non-opinion bundle items (→ Top Stories).
    // For `opinions` requests: keep only opinion-classified bundle items.
    // Items from dedicated non-bundle feeds always pass through unchanged.
    const bundleUrlNorm = (RSS_APP_BUNDLE_FEED_URL || "").trim().toLowerCase();
    if (bundleUrlNorm) {
      if (activeFeedKey === "news") {
        data = data.filter((item) => {
          if ((item._feedUrl || "").trim().toLowerCase() !== bundleUrlNorm)
            return true;
          return !classifyAsOpinion(item);
        });
        console.log(
          `[BUNDLE] news: ${data.length} items after removing opinion-classified bundle entries`,
        );
      } else if (activeFeedKey === "opinions") {
        data = data.filter((item) => {
          if ((item._feedUrl || "").trim().toLowerCase() !== bundleUrlNorm)
            return true;
          return classifyAsOpinion(item);
        });
        console.log(
          `[BUNDLE] opinions: ${data.length} items after keeping only opinion-classified bundle entries`,
        );
      }
    }
    // Strip internal tracking field before caching / responding
    data = data.map(({ _feedUrl, ...rest }) => rest);

    logSourceBreakdown(cacheKey, data);

    // Update cache
    cache[cacheKey] = {
      data,
      timestamp: Date.now(),
    };

    // Merge into the persisted snapshot rather than overwriting it: a live
    // request only fetches a capped subset of the catalog, and overwriting
    // threw away the extended-tier outlets the hourly warm cron had merged in.
    // Uses the warm job's own age/size bounds — tighter limits here trimmed
    // the cron's snapshot back down on every visitor refresh between runs.
    if (staleSnapshot?.items?.length) {
      data = mergeAndPruneSnapshotItems(staleSnapshot.items, data);
      cache[cacheKey] = { data, timestamp: Date.now() };
    }

    await persistSnapshot(cacheKey, data, {
      type,
      category: normalizedCategory || "",
      feedKey: activeFeedKey,
    });

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        data,
        cached: false,
        timestamp: Date.now(),
        count: data.length,
        ...(includeSourceStats
          ? { sourceStats: buildSourceBreakdown(data) }
          : {}),
      }),
    };
  } catch (error) {
    console.error("RSS Aggregator Error:", error);
    console.error("Error stack:", error.stack);
    console.error("Error details:", {
      message: error.message,
      name: error.name,
      type: event.queryStringParameters?.type,
      search: event.queryStringParameters?.search,
    });

    if (!search) {
      const staleSnapshot = await getPersistedSnapshot(
        cacheKey,
        SNAPSHOT_STALE_DURATION,
      );
      if (staleSnapshot?.items?.length) {
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            data: staleSnapshot.items,
            cached: true,
            persisted: true,
            stale: true,
            timestamp: staleSnapshot.timestamp,
            count: staleSnapshot.count || staleSnapshot.items.length,
          }),
        };
      }
    }

    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({
        error: "Failed to fetch RSS feeds",
        message: error.message,
        details:
          process.env.NODE_ENV === "development" ? error.stack : undefined,
      }),
    };
  }
};

exports.RSS_FEEDS = RSS_FEEDS;
exports.buildManagedSourceId = buildManagedSourceId;
exports.buildManagedSourceKey = buildManagedSourceKey;
exports.getManagedSources = getManagedSources;
exports.getEffectiveFeedList = getEffectiveFeedList;
exports.runCategoryWarmFetch = runCategoryWarmFetch;
