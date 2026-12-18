// Rules every list of headlines, opinions, videos and podcasts passes through
// before a visitor sees it. They implement the editorial "good page" test:
//
// - Current: headlines and opinions at most 3 days old (7 for slow topics such
//   as Books); videos and podcasts at most 7 days. Undated items are dropped,
//   because their age can't be shown or checked.
// - Mixed: no outlet supplies more than 3 of any 10 headlines in a row (2 of
//   any 6 for the media sections, which show six cards).
// - Clean: no ads, promos, shopping/affiliate posts or non-English items.

const DAY_MS = 24 * 60 * 60 * 1000;

const MAX_AGE_DAYS = {
  news: { normal: 3, slow: 7 },
  opinions: { normal: 3, slow: 7 },
  videos: { normal: 7, slow: 7 },
  // Jeff's rule: podcasts older than 3 days (7 for slow topics) are dropped,
  // unless that leaves fewer than AGE_FALLBACK.minItems (see below).
  podcasts: { normal: 3, slow: 7 },
  social: { normal: 3, slow: 7 },
  search: { normal: 7, slow: 7 },
};

// Weekly shows mean some pages have no episode from the last 3 days. Rather
// than show an empty Podcasts section, such a page extends to 7 days.
const AGE_FALLBACK = {
  podcasts: { minItems: 4, maxAgeDays: 7 },
};

const DIVERSITY = {
  news: { window: 10, maxPerOutlet: 3, overflow: "drop" },
  search: { window: 10, maxPerOutlet: 3, overflow: "drop" },
  opinions: { window: 6, maxPerOutlet: 2, overflow: "append" },
  videos: { window: 6, maxPerOutlet: 2, overflow: "append" },
  podcasts: { window: 6, maxPerOutlet: 2, overflow: "append" },
};

// Links that are promotions rather than journalism: BBC iPlayer trailers,
// sponsored/partner content, and tracking from ad campaigns.
const PROMO_LINK_PATTERN =
  /iplayer|at_campaign=bbc_trailer|[?&]at_campaign=(?!rss)|\/sponsored(?:-content)?\/|\/sponsor-content\/|\/partner-content\/|\/paid-post|\/brandvoice\/|\/brand-studio\/|\/advertorial|\/coupons?\/|\/shopping\//i;

const PROMO_TITLE_PATTERN =
  /^(sponsored|advertisement|promoted|paid content)\b|\b(sponsored content|promo code|coupon code|best deals? (?:on|of|for)|deal alert|on sale now|\d+% off|best credit cards?|credit card offer|sign-?up bonus|cyber monday deals?|black friday deals?|best bets?|bonus bets?|sportsbook (?:promo|bonus|code)|betting (?:promo|bonus|code)|odds,? picks|picks,? odds|odds and picks|picks and odds|bet \$\d+|daily horoscope|your horoscope|horoscopes? for)\b/i;

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Whole-word keyword match. "nba" matches "NBA Finals" but not "Snbase";
// phrases such as "supreme court" match as phrases. An item is on-topic when
// its title has a keyword, or (unless titleOnly) its description has at least
// two different keywords — one passing mention in a long summary isn't enough.
// Use titleOnly for podcasts and videos, whose descriptions are rundowns of
// many unrelated stories. No keywords means everything matches.
function buildKeywordMatcher(keywords = [], { titleOnly = false } = {}) {
  const terms = keywords.map((k) => String(k).toLowerCase().trim()).filter(Boolean);
  if (terms.length === 0) return () => true;
  const source = `(^|[^a-z0-9])(${terms.map(escapeRegex).join("|")})(?=$|[^a-z0-9])`;
  const single = new RegExp(source, "i");
  return (item = {}) => {
    if (single.test(String(item.title || ""))) return true;
    if (titleOnly) return false;
    const description = String(item.description || item.content || "").slice(0, 600);
    const distinct = new Set();
    const all = new RegExp(source, "gi");
    let match;
    while ((match = all.exec(description)) !== null) {
      distinct.add(match[2].toLowerCase());
      if (distinct.size >= 2) return true;
    }
    return false;
  };
}

const toText = (value) => (value === null || value === undefined ? "" : String(value));

function itemEpoch(item = {}) {
  const direct = Number(item.publishedAtEpoch);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const parsed = Date.parse(item.publishedAt || item.pubDate || item.isoDate || item.date || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

function maxAgeDaysFor(type = "news", slow = false) {
  const rule = MAX_AGE_DAYS[type] || MAX_AGE_DAYS.news;
  return slow ? rule.slow : rule.normal;
}

function isFresh(item, maxAgeDays, now = Date.now()) {
  const epoch = itemEpoch(item);
  if (!epoch) return false;
  // Allow a little clock skew for items stamped slightly in the future.
  return epoch <= now + 60 * 60 * 1000 && now - epoch <= maxAgeDays * DAY_MS;
}

function isPromo(item = {}) {
  const link = toText(item.link || item.url);
  const title = toText(item.title);
  return PROMO_LINK_PATTERN.test(link) || PROMO_TITLE_PATTERN.test(title);
}

// Titles in English are overwhelmingly ASCII letters. Curly quotes, dashes
// and accented names are fine; Greek, Cyrillic, CJK etc. are not.
// Latin-script languages pass the letter test, so also compare common
// function words: German, Spanish, French, Italian and Portuguese text uses
// these constantly and English almost never does.
const ENGLISH_WORDS = new Set(["the", "and", "of", "to", "in", "is", "for", "on", "with", "at", "from", "this", "that", "it", "as", "was", "are", "be", "by", "an", "after", "how", "why", "what", "who", "new", "his", "her", "their", "has", "have", "will", "you", "your", "our", "we"]);
const OTHER_WORDS = new Set(["der", "die", "das", "und", "ist", "nicht", "ein", "eine", "mit", "auf", "für", "den", "dem", "von", "zu", "el", "los", "las", "que", "por", "para", "una", "con", "del", "es", "les", "des", "est", "pas", "dans", "une", "pour", "sur", "avec", "il", "della", "che", "di", "gli", "non", "não", "com", "uma", "os", "às", "ao", "nos"]);

function isEnglishText(text = "") {
  const raw = toText(text);
  const letters = raw.replace(/[\s\d\p{P}\p{S}]/gu, "");
  if (letters.length < 6) return true;
  const latin = letters.replace(/[^a-zA-ZÀ-ɏ]/g, "").length;
  if (latin / letters.length < 0.9) return false;

  const words = raw.toLowerCase().match(/[a-zÀ-ɏ]+/g) || [];
  let english = 0;
  let other = 0;
  words.forEach((word) => {
    if (ENGLISH_WORDS.has(word)) english += 1;
    else if (OTHER_WORDS.has(word)) other += 1;
  });
  return !(other >= 2 && other > english);
}

const SECOND_LEVEL_SUFFIXES = new Set(["co", "com", "org", "net", "gov", "ac", "edu"]);

// The outlet behind an item, so "New York Times US" and "New York Times
// Politics" count as one outlet. Uses the article's registrable domain, and
// the source name when there is no usable link.
function outletKey(item = {}) {
  const link = toText(item.link || item.url);
  try {
    const host = new URL(link).hostname.toLowerCase().replace(/^www\./, "");
    if (/(^|\.)youtube\.com$|(^|\.)youtu\.be$/.test(host)) {
      // Every video is on YouTube; the channel is the outlet.
      return `yt:${toText(item.source || item.author).toLowerCase()}`;
    }
    const parts = host.split(".");
    if (parts.length >= 3 && parts[parts.length - 1].length === 2 && SECOND_LEVEL_SUFFIXES.has(parts[parts.length - 2])) {
      return parts.slice(-3).join(".");
    }
    return parts.slice(-2).join(".");
  } catch {
    return toText(item.source).toLowerCase().replace(/\s+(us|politics|opinion|world|news|sports|tech)$/i, "").trim() || "unknown";
  }
}

// Reorders a newest-first list so that within every run of `window` items no
// outlet appears more than `maxPerOutlet` times, staying as close to
// newest-first as the cap allows.
//
// When the only items left are from outlets already at the cap, `overflow`
// decides what happens: "drop" ends the list there (headlines: a shorter list
// beats one outlet dominating), "append" adds them at the end anyway (videos
// and podcasts: a topic with few channels should still fill its cards).
function diversifyByOutlet(items = [], { window = 10, maxPerOutlet = 3, overflow = "drop" } = {}) {
  const pending = [...items];
  const result = [];
  while (pending.length > 0) {
    const windowStart = Math.floor(result.length / window) * window;
    const counts = new Map();
    for (let i = windowStart; i < result.length; i += 1) {
      const key = outletKey(result[i]);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const index = pending.findIndex((item) => (counts.get(outletKey(item)) || 0) < maxPerOutlet);
    if (index === -1) {
      if (overflow === "append") result.push(...pending);
      break;
    }
    result.push(pending.splice(index, 1)[0]);
  }
  return result;
}

/**
 * Applies the full curation pass to a list.
 * @param {Array} items       newest-first or unsorted items
 * @param {Object} options    { type, slow, limit, requireEnglish, skipFreshness }
 */
// The same story or episode often arrives from two feeds with different
// punctuation (straight vs curly quotes). Keep the newest copy of each title.
function firstOfEachTitle() {
  const seen = new Set();
  return (item) => {
    const key = toText(item.title).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  };
}

function curateItems(items = [], options = {}) {
  return curateWithAgeFallback(items, options).items;
}

// Like curateItems, but also reports the age limit it used, which may be the
// extended one from AGE_FALLBACK.
function curateWithAgeFallback(items = [], options = {}) {
  const { type = "news", slow = false } = options;
  const preferred = options.maxAgeDays || maxAgeDaysFor(type, slow);
  const first = curateAtAge(items, options, preferred);
  const fallback = AGE_FALLBACK[type];
  if (!options.maxAgeDays && fallback && first.length < fallback.minItems && fallback.maxAgeDays > preferred) {
    return { items: curateAtAge(items, options, fallback.maxAgeDays), maxAgeDays: fallback.maxAgeDays };
  }
  return { items: first, maxAgeDays: preferred };
}

function curateAtAge(items, options, maxAge) {
  const { type = "news", limit = 0, requireEnglish = true, skipFreshness = false } = options;
  const now = Date.now();
  const kept = (Array.isArray(items) ? items : [])
    .filter(Boolean)
    .filter((item) => toText(item.title).trim().length > 0)
    .filter((item) => skipFreshness || isFresh(item, maxAge, now))
    .filter((item) => !isPromo(item))
    .filter((item) => !requireEnglish || isEnglishText(item.title))
    .sort((a, b) => itemEpoch(b) - itemEpoch(a))
    .filter(firstOfEachTitle());

  const diversity = DIVERSITY[type] || DIVERSITY.news;
  const mixed = diversifyByOutlet(kept, diversity);
  return limit > 0 ? mixed.slice(0, limit) : mixed;
}

module.exports = {
  DAY_MS,
  AGE_FALLBACK,
  curateWithAgeFallback,
  MAX_AGE_DAYS,
  DIVERSITY,
  itemEpoch,
  maxAgeDaysFor,
  isFresh,
  isPromo,
  isEnglishText,
  outletKey,
  diversifyByOutlet,
  curateItems,
  buildKeywordMatcher,
};
