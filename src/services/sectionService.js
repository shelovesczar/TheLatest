import { cacheManager } from "../utils/cacheManager";

// Curated content for a menu category or sub-page, from the sectionFeed
// function (netlify/functions/section-feed-core.cjs). The server already
// applies freshness, relevance and outlet-mix rules; this keeps a copy in the
// browser and falls back to it (re-checked for age) if a request fails.

const SECTION_FEED_ENDPOINT = "/.netlify/functions/sectionFeed";
const CACHE_PREFIX = "section_v1_";
const DAY_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 15000;

export const SECTION_CONTENT_TYPES = ["news", "opinions", "videos", "podcasts"];

const cacheKey = (slug, type) => `${CACHE_PREFIX}${slug}_${type}`;

const itemEpoch = (item = {}) => {
  const direct = Number(item.publishedAtEpoch);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const parsed = Date.parse(item.publishedAt || item.date || "");
  return Number.isFinite(parsed) ? parsed : 0;
};

const keepFresh = (payload) => {
  const maxAgeDays = Number(payload?.maxAgeDays) || 7;
  const now = Date.now();
  const data = (payload?.data || []).filter((item) => {
    const epoch = itemEpoch(item);
    return epoch > 0 && now - epoch <= maxAgeDays * DAY_MS;
  });
  return { ...payload, data };
};

// Shape items the way the existing section components expect.
const normalizeForType = (item, type) => {
  const base = {
    ...item,
    url: item.url || item.link,
    link: item.link || item.url,
    date: item.publishedAt || item.date,
    // Curated feeds carry the exact outlet/show/channel name; show that on
    // the card (see deriveMediaOutlet) instead of a guess from the link.
    ...(item.curatedSource && item.source ? { outlet: item.source } : {}),
  };
  if (type === "videos") {
    return {
      ...base,
      thumbnail: item.thumbnail || item.image,
      // The video card shows "<author> on YouTube"; the channel is the author.
      author: item.curatedSource ? item.source : item.author || item.source || "",
      type: "video",
    };
  }
  if (type === "podcasts") {
    return {
      ...base,
      thumbnail: item.thumbnail || item.image,
      hosts: item.hosts || item.author || item.source || "",
      type: "podcast",
    };
  }
  if (type === "opinions") {
    return { ...base, author: item.author || item.source || "Editorial" };
  }
  return base;
};

async function requestSection(slug, type) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const params = new URLSearchParams({ section: slug, type });
    const response = await fetch(`${SECTION_FEED_ENDPOINT}?${params}`, {
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`sectionFeed ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Items for one section and content type. Never throws: returns [] when
 * nothing is available, so one failing section can't blank the page.
 */
export async function fetchSectionFeed(slug, type = "news") {
  if (!slug || !SECTION_CONTENT_TYPES.includes(type)) return [];
  const key = cacheKey(slug, type);

  const cached = await cacheManager.get(key).catch(() => null);
  if (cached?.data?.length) {
    return keepFresh(cached).data.map((item) => normalizeForType(item, type));
  }

  try {
    const payload = await requestSection(slug, type);
    if (Array.isArray(payload?.data) && payload.data.length > 0) {
      await cacheManager.set(key, payload).catch(() => {});
    }
    return keepFresh(payload).data.map((item) => normalizeForType(item, type));
  } catch (error) {
    console.warn(`[sections] ${slug}/${type} unavailable:`, error.message);
    const stale = await cacheManager.getStale(key).catch(() => null);
    return stale ? keepFresh(stale).data.map((item) => normalizeForType(item, type)) : [];
  }
}
