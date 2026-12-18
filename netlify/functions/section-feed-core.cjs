// Builds the headlines, opinions, videos and podcasts for one section (a menu
// category or one of its sub-pages). See section-config.cjs for the sections.
//
// Where items come from, per section and content type:
//   1. The section's own curated feeds (section-sources.json). These are about
//      the topic by construction, so every item is kept.
//   2. The parent's feeds: its curated feeds plus the category catalog in
//      rss-aggregator-impl.cjs. Only items matching the section's keywords
//      are kept, so Basketball gets the NBA stories from the Sports feeds.
//   3. Opinions, videos and podcasts that still come up short borrow from the
//      parent section ("Sports" for Basketball) rather than show nothing or
//      something unrelated. Headlines never borrow: an off-topic headline is
//      worse than a shorter list.
// Every list then goes through content-curation.cjs (freshness, no promos,
// English, at most 3 of 10 from one outlet).
//
// Results are saved for every visitor: in memory for 15 minutes and in Netlify
// Blobs, where warmSections.cjs refreshes every section about once an hour.
// If a fresh fetch fails or times out, the last good copy is served instead
// (re-checked for freshness, so it never shows old items).

const aggregator = require("./rss-aggregator-impl.cjs");
const { getSection, listSections } = require("./section-config.cjs");
const {
  curateWithAgeFallback,
  isFresh,
  maxAgeDaysFor,
  buildKeywordMatcher,
  outletKey,
  diversifyByOutlet,
  DIVERSITY,
} = require("./content-curation.cjs");
const { getJson, setJson, isBlobConfigurationError } = require("./blobStore");

const TYPES = ["news", "opinions", "videos", "podcasts"];
const STORE_NAME = "section-feeds";

const MEMORY_TTL_MS = 15 * 60 * 1000;
const PERSISTED_FRESH_MS = 75 * 60 * 1000;
const PERSISTED_STALE_MS = 48 * 60 * 60 * 1000;
const FEED_CACHE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_DEADLINE_MS = 8000;
// A degraded build (see isDegraded) is only kept in memory this long.
const DEGRADED_TTL_MS = 2 * 60 * 1000;
// A new build with less than this share of the saved copy's items is degraded.
const KEEP_SAVED_SHARE = 0.6;
const ITEMS_PER_FEED = 15;

const LIMITS = { news: 20, opinions: 12, videos: 12, podcasts: 12 };
// How many items a thin section is topped up to from its parent.
const BORROW_TOP_UP = 6;
// A media section from fewer outlets than this borrows a few from its parent.
const MIN_OUTLETS = 3;
const BORROW_FOR_VARIETY = 3;
// On a sub-page, this many keyword-matching items is enough to drop the rest.
// Only headlines and opinions: a dedicated show's episode titles rarely name
// its topic ("Hans Zimmer - Dune" on a music show), so videos and podcasts
// from a page's own feeds are always kept.
const ON_TOPIC_ENOUGH = { news: 10, opinions: 6 };
// Below this many items, media sections borrow from the parent section.
const MIN_BEFORE_BORROWING = { opinions: 4, videos: 4, podcasts: 4 };

const memoryCache = new Map(); // `${slug}:${type}` -> { timestamp, payload }
const inFlightBuilds = new Map();
const feedCache = new Map(); // feed url -> { timestamp, items }
const inFlightFeeds = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));


function catalog(key) {
  const list = aggregator.RSS_FEEDS?.[key];
  return Array.isArray(list) ? list : [];
}

// The category catalogs a section's base key maps to, per content type, and
// whether each is dedicated to that category (kept whole) or general
// (filtered by the section's keywords).
function baseCatalogs(baseKey = "news", type = "news") {
  const isGeneralKey = (key) => ["news", "opinions", "videos", "podcasts"].includes(key);
  const pick = (dedicatedKey, generalKey) =>
    catalog(dedicatedKey).length ? dedicatedKey : generalKey;

  let key;
  if (type === "news") key = baseKey;
  else if (type === "opinions") key = pick(`${baseKey}Opinions`, "opinions");
  else if (type === "videos") key = pick(`${baseKey}Videos`, "videos");
  else key = "podcasts";

  const dedicated = baseKey === "news" || !isGeneralKey(key);
  return [{ key, feeds: catalog(key), dedicated }];
}

// How many sections list a feed URL among their own curated sources of a type.
let sharedFeedCounts = null;
function sharedFeedCount(type, url) {
  if (!sharedFeedCounts) {
    sharedFeedCounts = new Map();
    listSections().forEach((section) => {
      Object.entries(section.sources || {}).forEach(([feedType, feeds]) => {
        (feeds || []).forEach((feed) => {
          const key = `${feedType}|${feed.url}`;
          sharedFeedCounts.set(key, (sharedFeedCounts.get(key) || 0) + 1);
        });
      });
    });
  }
  return sharedFeedCounts.get(`${type}|${url}`) || 0;
}

// Feed list for one section/type: [{ feed, keep: "all" | "match" }]
function planFeeds(section, type) {
  const plan = [];
  const seen = new Set();
  const add = (feed, keep, origin) => {
    if (!feed?.url || seen.has(feed.url)) return;
    seen.add(feed.url);
    plan.push({ feed, keep, origin });
  };

  // A curated feed marked "match": true mixes topics (Mediaite, Polygon), so
  // only its items that mention the section's keywords are kept.
  // A feed several pages share (NYT Politics on Congress, Elections and Polls)
  // is general, so on a sub-page it must match too, or every political
  // sub-page would lead with the same story.
  (section.sources?.[type] || []).forEach((feed) => {
    const general = Boolean(section.parent) && sharedFeedCount(type, feed.url) > 1;
    add({ ...feed, curated: true }, feed.match || general ? "match" : "all", "own");
  });

  const parent = section.parent ? getSection(section.parent) : null;
  // The shared opinion catalogs mix in recipes, listings and shopping posts.
  // Once a page (or its parent) has curated opinion feeds, use only those.
  const curatedOpinions =
    type === "opinions" &&
    ((section.sources?.opinions || []).length > 0 || (parent?.sources?.opinions || []).length > 0);
  if (curatedOpinions) {
    if (parent) {
      (parent.sources?.opinions || []).forEach((feed) => add({ ...feed, curated: true }, "match", "parent"));
    }
    return plan;
  }
  if (parent) {
    (parent.sources?.[type] || []).forEach((feed) => add({ ...feed, curated: true }, "match", "parent"));
    baseCatalogs(parent.baseKey, type).forEach(({ feeds }) =>
      feeds.forEach((feed) => add(feed, "match", "parent-catalog")),
    );
  } else {
    // Once a category has its own curated feeds of this type, the older shared
    // catalogs only top it up with on-topic items: the general video catalog,
    // for one, carries sports channels.
    const hasOwnCurated = (section.sources?.[type] || []).length >= 3;
    baseCatalogs(section.baseKey, type).forEach(({ feeds, dedicated }) =>
      feeds.forEach((feed) =>
        add(feed, dedicated && !hasOwnCurated ? "all" : "match", "catalog"),
      ),
    );
  }
  return plan;
}

async function loadFeed(feed, type) {
  const cached = feedCache.get(feed.url);
  if (cached && Date.now() - cached.timestamp < FEED_CACHE_TTL_MS) return cached.items;
  if (inFlightFeeds.has(feed.url)) return inFlightFeeds.get(feed.url);

  const request = aggregator
    .parseFeed(feed, { feedKey: `section-${type}`, maxItems: ITEMS_PER_FEED })
    .then((items) => {
      const normalized = (items || []).map((item) => ({
        ...item,
        // Curated feeds, and every video/podcast feed (one channel or show
        // per feed), name their outlet exactly: keep that name rather than a
        // hostname guess ("Latimes", "Youtube"). News catalogs can bundle
        // several outlets, so their per-item source is kept.
        ...((feed.curated || type !== "news") && feed.source
          ? { source: feed.source, curatedSource: true }
          : {}),
        ...(feed.lean ? { lean: feed.lean } : {}),
        contentType: type,
      }));
      if (normalized.length > 0 || !cached) {
        feedCache.set(feed.url, { timestamp: Date.now(), items: normalized });
      }
      return normalized.length > 0 ? normalized : cached?.items || [];
    })
    .catch(() => cached?.items || [])
    .finally(() => inFlightFeeds.delete(feed.url));

  inFlightFeeds.set(feed.url, request);
  return request;
}

const escapeForRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// An outlet's own name is not evidence that an item is about that outlet:
// "NPR News Now" would otherwise match the Media page's "npr" keyword on every
// hourly newscast. Strip the feed's name (and its first word) before matching.
function withoutOwnName(item, feed) {
  const names = new Set();
  [feed?.source, item?.source].forEach((name) => {
    const clean = String(name || "").trim();
    if (!clean) return;
    names.add(clean);
    const first = clean.split(/\s+/)[0];
    if (first.length >= 3) names.add(first);
    // "The Media Show (BBC)": the bracketed outlet is its own name too.
    const bracketed = clean.match(/\(([^)]+)\)/);
    if (bracketed) names.add(bracketed[1].trim());
  });
  if (!names.size) return item;
  const pattern = new RegExp(
    `(?<![\\w])(${[...names].sort((a, b) => b.length - a.length).map(escapeForRegex).join("|")})(?![\\w])`,
    "gi",
  );
  const strip = (value) => (typeof value === "string" ? value.replace(pattern, " ") : value);
  return {
    ...item,
    title: strip(item.title),
    description: strip(item.description),
    contentSnippet: strip(item.contentSnippet),
    content: strip(item.content),
  };
}

const stripInternal = (item) => {
  const { _feedUrl, ...rest } = item || {};
  return rest;
};

async function collectItems(section, type, deadlineMs) {
  const plan = planFeeds(section, type);
  const matches = buildKeywordMatcher(section.keywords, {
    titleOnly: type === "videos" || type === "podcasts",
  });
  const results = await Promise.all(
    plan.map(({ feed, keep, origin }) =>
      Promise.race([loadFeed(feed, type), sleep(deadlineMs).then(() => null)]).then((items) => ({
        items: items || [],
        feed,
        keep,
        origin,
        timedOut: items === null,
      })),
    ),
  );

  const kept = [];
  const stats = { feeds: plan.length, timedOut: 0, own: 0, matched: 0 };
  results.forEach(({ items, feed, keep, origin, timedOut }) => {
    if (timedOut) stats.timedOut += 1;
    items.forEach((item) => {
      const onTopic = matches(withoutOwnName(item, feed));
      if (keep === "all" || onTopic) {
        kept.push({
          ...stripInternal(item),
          relevance: origin === "own" ? "own" : "matched",
          _onTopic: onTopic,
        });
        if (origin === "own") stats.own += 1;
        else stats.matched += 1;
      }
    });
  });
  return { items: aggregator.dedupeItems(kept), stats };
}

async function buildSection(section, type, { deadlineMs = DEFAULT_DEADLINE_MS } = {}) {
  const { items, stats } = await collectItems(section, type, deadlineMs);
  // A sub-page's own feeds still carry the odd off-topic item (Semafor's world
  // news on the Trump page). When enough items mention the topic, keep only
  // those; otherwise keep everything rather than leave the section thin.
  const onTopic = items.filter((item) => item._onTopic);
  const pool =
    section.parent && ON_TOPIC_ENOUGH[type] && onTopic.length >= ON_TOPIC_ENOUGH[type] ? onTopic : items;
  const result = curateWithAgeFallback(
    pool.map(({ _onTopic, ...item }) => item),
    { type, slow: Boolean(section.slow), limit: LIMITS[type] },
  );
  let curated = result.items;

  // A media section borrows from its parent page when it is short (fewer
  // than MIN_BEFORE_BORROWING items) or one-note (fewer than MIN_OUTLETS
  // outlets). Parent items that mention this page's topic go first, and each
  // borrowed item comes from an outlet the section does not have yet.
  const minimum = MIN_BEFORE_BORROWING[type];
  const outletCount = new Set(curated.map(outletKey)).size;
  const short = minimum && curated.length < minimum;
  const oneNote = minimum && curated.length > 0 && outletCount < MIN_OUTLETS;
  if ((short || oneNote) && section.parent) {
    const parentPayload = await getSectionFeed(section.parent, type, { deadlineMs });
    const matches = buildKeywordMatcher(section.keywords, {
      titleOnly: type === "videos" || type === "podcasts",
    });
    const have = new Set(curated.map((item) => item.link || item.url));
    const candidates = (parentPayload.data || []).filter((item) => !have.has(item.link || item.url));
    const ordered = [...candidates.filter(matches), ...candidates.filter((item) => !matches(item))];
    const added = [];
    const outlets = new Set(curated.map(outletKey));
    if (short) {
      // Top up to a short row rather than filling the section with the
      // parent's items, so a thin page still reads as its own topic.
      const target = Math.max(BORROW_TOP_UP, curated.length);
      added.push(...ordered.slice(0, Math.max(0, target - curated.length)));
    } else {
      for (const item of ordered) {
        if (outlets.size >= MIN_OUTLETS + 1 || added.length >= BORROW_FOR_VARIETY) break;
        const key = outletKey(item);
        if (outlets.has(key)) continue;
        outlets.add(key);
        added.push(item);
      }
    }
    const marked = added.map((item) => ({ ...item, borrowedFrom: section.parent }));
    // Own items lead; the outlet cap then interleaves the borrowed ones.
    curated = diversifyByOutlet([...curated, ...marked], DIVERSITY[type] || DIVERSITY.news).slice(
      0,
      LIMITS[type],
    );
    stats.borrowed = marked.length;
  }

  return {
    section: section.slug,
    label: section.label,
    type,
    // The limit actually used: podcasts can extend past 3 days (AGE_FALLBACK).
    maxAgeDays: result.maxAgeDays,
    data: curated,
    count: curated.length,
    timestamp: new Date().toISOString(),
    stats,
  };
}

const cacheKey = (slug, type) => `${slug}:${type}`;
const blobKey = (slug, type) => `sections/${slug}/${type}`;

async function readPersisted(slug, type) {
  try {
    return await getJson(STORE_NAME, blobKey(slug, type));
  } catch (error) {
    if (!isBlobConfigurationError(error)) console.warn("[sectionFeed] read failed:", error.message);
    return null;
  }
}

async function writePersisted(slug, type, payload) {
  try {
    await setJson(STORE_NAME, blobKey(slug, type), payload);
  } catch (error) {
    if (!isBlobConfigurationError(error)) console.warn("[sectionFeed] write failed:", error.message);
  }
}

// A saved copy is re-checked before serving so an old snapshot can't bring
// back items that have since aged past the limit.
function refreshSaved(payload, section) {
  if (!payload) return null;
  const maxAge = payload.maxAgeDays || maxAgeDaysFor(payload.type, Boolean(section.slow));
  const data = (payload.data || []).filter((item) => isFresh(item, maxAge));
  return { ...payload, data, count: data.length };
}

const ageMs = (payload) => Date.now() - (Date.parse(payload?.timestamp || "") || 0);

/**
 * The served payload for one section and content type.
 * options.forceRefresh: rebuild even if a saved copy is fresh (warm job).
 */
function isDegraded(built, saved) {
  const { feeds = 0, timedOut = 0 } = built.stats || {};
  if (feeds > 0 && timedOut > feeds / 2) return true;
  if (saved && saved.count > 0 && built.count < Math.ceil(saved.count * KEEP_SAVED_SHARE)) return true;
  return false;
}

async function getSectionFeed(slug, type, options = {}) {
  const section = getSection(slug);
  if (!section) return { section: slug, type, data: [], count: 0, error: "unknown-section" };
  if (!TYPES.includes(type)) return { section: slug, type, data: [], count: 0, error: "unknown-type" };

  const key = cacheKey(section.slug, type);
  const { forceRefresh = false, deadlineMs = DEFAULT_DEADLINE_MS } = options;

  if (!forceRefresh) {
    const memory = memoryCache.get(key);
    const memoryTtl = memory?.payload?.degraded ? DEGRADED_TTL_MS : MEMORY_TTL_MS;
    if (memory && Date.now() - memory.timestamp < memoryTtl) {
      return { ...refreshSaved(memory.payload, section), cached: true };
    }
  }

  if (inFlightBuilds.has(key)) return inFlightBuilds.get(key);

  const work = (async () => {
    const saved = await readPersisted(section.slug, type);
    // A degraded copy (most feeds timed out) is served but never counts as
    // fresh, so the next request or warm-up rebuilds it.
    if (
      !forceRefresh &&
      saved &&
      !saved.degraded &&
      ageMs(saved) < PERSISTED_FRESH_MS &&
      (saved.data || []).length > 0
    ) {
      memoryCache.set(key, { timestamp: Date.now(), payload: saved });
      return { ...refreshSaved(saved, section), cached: true, persisted: true };
    }

    let built = null;
    try {
      built = await buildSection(section, type, { deadlineMs });
    } catch (error) {
      console.warn(`[sectionFeed] build failed for ${key}:`, error.message);
    }

    const savedUsable = saved && ageMs(saved) < PERSISTED_STALE_MS ? refreshSaved(saved, section) : null;

    // Keep the saved copy if the new build is degraded: most of its feeds
    // timed out, or it has much less than the saved copy. The last good copy
    // beats a half-empty section (12/17/2026: Books and Football were
    // replaced by 2-3 item builds when 13 of 15 and 24 of 28 feeds timed out).
    if (built && built.count > 0) {
      built.degraded = isDegraded(built, savedUsable);
      if (!built.degraded || !savedUsable || savedUsable.count === 0) {
        memoryCache.set(key, { timestamp: Date.now(), payload: built });
        await writePersisted(section.slug, type, built);
        return built;
      }
    }
    if (savedUsable && savedUsable.count > 0) {
      memoryCache.set(key, { timestamp: Date.now(), payload: saved });
      return { ...savedUsable, stale: true };
    }
    return built || { section: section.slug, type, data: [], count: 0, timestamp: new Date().toISOString() };
  })().finally(() => inFlightBuilds.delete(key));

  inFlightBuilds.set(key, work);
  return work;
}

module.exports = {
  TYPES,
  getSectionFeed,
  buildKeywordMatcher,
  planFeeds,
  _test: { buildSection, refreshSaved, baseCatalogs, memoryCache, feedCache, isDegraded },
};
