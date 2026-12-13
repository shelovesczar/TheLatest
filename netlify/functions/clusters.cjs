/* global require, exports */
const rssAggregator = require("./rss-aggregator.cjs");
const { labelStoryPerspective } = require("./perspective.cjs");

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "about",
  "after",
  "before",
  "their",
  "there",
  "have",
  "has",
  "had",
  "were",
  "was",
  "will",
  "would",
  "could",
  "should",
  "over",
  "under",
  "between",
  "amid",
  "amidst",
  "through",
  "across",
  "what",
  "when",
  "where",
  "which",
  "while",
  "news",
  "latest",
  "says",
  "say",
  "said",
  "just",
  "more",
  "than",
  "them",
  "they",
  "your",
  "onto",
  "still",
  "also",
]);

const MIN_PERSPECTIVE_CLUSTER_SOURCES = 2;

// ── Headline match (Compass side-by-side) ───────────────────────────────────
// Every story is compared with its group's lead headline, word for word:
//   100% — both headlines use exactly the same key words
//    50% — some key words match, but not all
//     0% — no key words match
// Key words are the headline's words, lowercased, without punctuation and
// without filler words ("the", "says", …). Words must match verbatim: no
// stemming, so "vote" and "votes" are different words.
const MATCH_FULL = 100;
const MATCH_PARTIAL = 50;
const MATCH_NONE = 0;
// Short words that say nothing about which story a headline is about. Headline
// matching keeps 3-letter words (so "Fed", "NBA" and "war" count), so these
// are dropped on top of STOP_WORDS.
const HEADLINE_FILLER_WORDS = new Set([
  "how", "why", "who", "whom", "whose", "here", "heres", "now", "new", "not",
  "but", "can", "may", "all", "any", "out", "off", "its", "our", "you",
  "yours", "she", "her", "hers", "his", "him", "himself", "herself", "are",
  "been", "being", "did", "does", "doing", "get", "gets", "got", "one",
  "two", "too", "very", "some", "most", "much", "many", "other", "only",
  "first", "last", "next", "back", "make", "makes", "made", "take", "takes",
  "know", "need", "want", "watch", "live", "updates", "update", "breaking",
  "exclusive", "report", "reports", "according", "year", "years", "week",
  "today", "tonight", "day", "days", "people", "man", "woman", "moment",
  "time", "way", "like", "big", "top", "these", "those", "then", "because",
  "per", "via", "vs", "against", "says", "told", "tells", "calls", "call",
]);
// A 50% match on a word or two ("Trump", "deal") is not enough to put two
// stories side by side. Shared headline words must cover at least a quarter
// of the shorter headline, and there must be three of them, or two plus
// overlapping words in the two stories' summaries.
const MIN_SHARED_HEADLINE_WORDS = 3;
const MIN_SHARED_HEADLINE_WORDS_WITH_BODY = 2;
const MIN_SHARED_BODY_WORDS = 2;
const MIN_SHARED_HEADLINE_RATIO = 0.25;

function jsonHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Content-Type": "application/json",
  };
}

function normalizeText(value = "") {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(value = "") {
  return normalizeText(value)
    .split(" ")
    .filter((token) => token.length >= 4 && !STOP_WORDS.has(token));
}

function headlineWords(title = "") {
  return new Set(
    normalizeText(title)
      .split(" ")
      .filter(
        (word) =>
          word.length >= 3 &&
          !STOP_WORDS.has(word) &&
          !HEADLINE_FILLER_WORDS.has(word),
      ),
  );
}

function countShared(left = new Set(), right = new Set()) {
  let shared = 0;
  left.forEach((word) => {
    if (right.has(word)) shared += 1;
  });
  return shared;
}

// The 100 / 50 / 0 tier for two headlines' key-word sets.
function headlineMatchPercent(left = new Set(), right = new Set()) {
  if (left.size === 0 || right.size === 0) return MATCH_NONE;
  const shared = countShared(left, right);
  if (shared === 0) return MATCH_NONE;
  if (shared === left.size && shared === right.size) return MATCH_FULL;
  return MATCH_PARTIAL;
}

// How well a story fits a group, measured against the group's lead story
// only, so a group's word pool can't grow until unrelated stories match it.
// bodyWords are summary words that are not already in the story's headline.
function scoreAgainstSeed(cluster = {}, words = new Set(), bodyWords = new Set()) {
  const sharedHeadline = countShared(words, cluster.seedWords);
  const sharedBody = countShared(bodyWords, cluster.seedBodyWords);
  const matchPercent = headlineMatchPercent(words, cluster.seedWords);
  const shorter = Math.min(words.size, cluster.seedWords.size) || 1;
  const coversEnough = sharedHeadline / shorter >= MIN_SHARED_HEADLINE_RATIO;
  const eligible =
    matchPercent === MATCH_FULL ||
    (coversEnough &&
      (sharedHeadline >= MIN_SHARED_HEADLINE_WORDS ||
        (sharedHeadline >= MIN_SHARED_HEADLINE_WORDS_WITH_BODY &&
          sharedBody >= MIN_SHARED_BODY_WORDS)));
  return { eligible, matchPercent, sharedHeadline, sharedBody };
}

function isBetterScore(next, current) {
  if (!current) return true;
  if (next.matchPercent !== current.matchPercent)
    return next.matchPercent > current.matchPercent;
  if (next.sharedHeadline !== current.sharedHeadline)
    return next.sharedHeadline > current.sharedHeadline;
  return next.sharedBody > current.sharedBody;
}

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

function buildClusterIdentity(story = {}, tokens = []) {
  const canonical = normalizeText(
    story.canonicalUrl || story.url || story.link || "",
  );
  const titleKey = tokenize(story.title || "")
    .slice(0, 6)
    .join("-");
  const dateBucket = String(story.publishedAt || story.date || "").slice(0, 10);
  const tokenKey = tokens.slice(0, 6).join("|");
  const hash = stableHash(
    `${canonical || titleKey || "coverage"}|${dateBucket}|${tokenKey}`,
  );

  return {
    clusterId: `cluster-${hash}`,
    clusterKey: normalizeKeyPart(titleKey || hash) || `cluster-${hash}`,
  };
}

function getMinutesAgo(item = {}) {
  const stamp =
    item.publishedAt || item.date || item.pubDate || item.isoDate || "";
  const parsed = Date.parse(stamp);
  if (Number.isNaN(parsed)) return 9999;
  return Math.max(0, Math.round((Date.now() - parsed) / 60000));
}

function upsertTokenCounts(counts = new Map(), tokens = []) {
  tokens.forEach((token) => {
    counts.set(token, (counts.get(token) || 0) + 1);
  });
  return counts;
}

function buildClusterTopic(cluster = {}) {
  if (cluster.seed?.title) return cluster.seed.title;

  const terms = Array.from(cluster.tokenCounts?.entries?.() || [])
    .sort((left, right) => right[1] - left[1])
    .slice(0, 3)
    .map(([token]) => token.charAt(0).toUpperCase() + token.slice(1));

  return terms.length > 0 ? terms.join(" · ") : "Coverage cluster";
}

function summarizePerspectiveSources(sources = []) {
  const summary = {
    totalSources: Array.isArray(sources) ? sources.length : 0,
    unclassifiedSources: 0,
    classifiedSources: 0,
    methods: {},
    confidence: {},
  };

  (Array.isArray(sources) ? sources : []).forEach((story) => {
    const key = String(story?.perspectiveKey || "unknown")
      .trim()
      .toLowerCase();
    const method = String(story?.perspectiveMethod || "unclassified")
      .trim()
      .toLowerCase();
    const confidence = String(story?.perspectiveConfidence || "low")
      .trim()
      .toLowerCase();

    if (key === "unknown") {
      summary.unclassifiedSources += 1;
    } else {
      summary.classifiedSources += 1;
    }

    summary.methods[method] = (summary.methods[method] || 0) + 1;
    summary.confidence[confidence] = (summary.confidence[confidence] || 0) + 1;
  });

  return summary;
}

// A group is a 100% match only when every story's headline matches the lead
// headline word for word; otherwise it is a 50% match.
function clusterMatchPercent(stories = []) {
  const others = stories.filter((story) => !story.matchAnchor);
  if (others.length === 0) return MATCH_NONE;
  return others.every((story) => story.matchPercent === MATCH_FULL)
    ? MATCH_FULL
    : MATCH_PARTIAL;
}

async function clusterStories(items = [], limit = 8) {
  const stories = Array.isArray(items) ? items.filter(Boolean) : [];
  const clusters = [];

  stories.forEach((story) => {
    const titleTokens = tokenize(story.title || "");
    const bodyTokens = tokenize(
      `${story.description || ""} ${story.content || ""}`,
    );
    const combinedTokens = Array.from(
      new Set([...titleTokens, ...bodyTokens]),
    ).slice(0, 12);
    if (combinedTokens.length === 0) return;

    const words = headlineWords(story.title || "");
    const bodyWords = new Set(
      bodyTokens.filter((token) => !words.has(token)),
    );

    let bestCluster = null;
    let bestScore = null;
    clusters.forEach((cluster) => {
      const score = scoreAgainstSeed(cluster, words, bodyWords);
      if (score.eligible && isBetterScore(score, bestScore)) {
        bestScore = score;
        bestCluster = cluster;
      }
    });

    const sourceName =
      String(story.source || "Unknown Source").trim() || "Unknown Source";
    const sourceKey = String(story.sourceId || sourceName)
      .trim()
      .toLowerCase();

    if (!bestCluster) {
      const identity = buildClusterIdentity(story, combinedTokens);
      clusters.push({
        id: identity.clusterId,
        key: identity.clusterKey,
        seed: story,
        seedWords: words,
        seedBodyWords: bodyWords,
        tokenCounts: upsertTokenCounts(new Map(), combinedTokens),
        // The lead story is the reference every other story is scored
        // against, so it is a 100% match with itself.
        stories: [{ ...story, matchPercent: MATCH_FULL, matchAnchor: true }],
        sourceKeys: new Set([sourceKey]),
        latestMinutesAgo: getMinutesAgo(story),
      });
      return;
    }

    if (!bestCluster.sourceKeys.has(sourceKey)) {
      bestCluster.stories.push({
        ...story,
        matchPercent: bestScore.matchPercent,
        matchAnchor: false,
      });
      bestCluster.sourceKeys.add(sourceKey);
    }

    upsertTokenCounts(bestCluster.tokenCounts, combinedTokens);
    bestCluster.latestMinutesAgo = Math.min(
      bestCluster.latestMinutesAgo,
      getMinutesAgo(story),
    );
  });

  const ranked = clusters
    .map((cluster, index) => ({
      id: cluster.id || `cluster-${index + 1}`,
      clusterKey: cluster.key || `cluster-${index + 1}`,
      topic: buildClusterTopic(cluster),
      minutesAgo: cluster.latestMinutesAgo,
      sourceCount: cluster.sourceKeys.size,
      articleCount: cluster.stories.length,
      matchPercent: clusterMatchPercent(cluster.stories),
      sources: cluster.stories
        .sort((left, right) => getMinutesAgo(left) - getMinutesAgo(right))
        .slice(0, 6),
    }))
    .filter((cluster) => cluster.sources.length > 0)
    .sort((left, right) => {
      if (right.sourceCount !== left.sourceCount)
        return right.sourceCount - left.sourceCount;
      if (right.matchPercent !== left.matchPercent)
        return right.matchPercent - left.matchPercent;
      return left.minutesAgo - right.minutesAgo;
    })
    .slice(0, limit);

  const annotatedClusters = await Promise.all(
    ranked.map(async (cluster) => {
      const annotatedSources = await Promise.all(
        cluster.sources.map(async (story) => {
          const perspective = await labelStoryPerspective({
            headline: story.title || "",
            description: `${story.description || ""} ${story.content || ""}`,
            source: story.source || "",
          });

          return {
            ...story,
            perspectiveKey: perspective.key,
            perspectiveLabel: perspective.label,
            perspectiveStyle: perspective.sourceStyle,
            perspectiveMethod: perspective.method,
            perspectiveConfidence: perspective.confidence,
            perspectiveRationale: perspective.rationale,
            perspectiveEstimated: perspective.isEstimated,
          };
        }),
      );

      return {
        ...cluster,
        sources: annotatedSources.map((story) => ({
          ...story,
          clusterId: cluster.id,
          clusterKey: cluster.clusterKey,
        })),
        comparisonEligible:
          cluster.sourceCount >= MIN_PERSPECTIVE_CLUSTER_SOURCES &&
          annotatedSources.length >= MIN_PERSPECTIVE_CLUSTER_SOURCES,
        perspectiveHealth: summarizePerspectiveSources(annotatedSources),
      };
    }),
  );

  return annotatedClusters.filter((cluster) => cluster.comparisonEligible);
}

exports._test = {
  headlineWords,
  headlineMatchPercent,
  clusterStories,
};

exports.handler = async (event) => {
  const headers = jsonHeaders();

  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 200, headers, body: "" };
  }

  if (event.httpMethod !== "GET") {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: "Method not allowed." }),
    };
  }

  try {
    const {
      type = "news",
      category = "",
      search = "",
      limit = "8",
    } = event.queryStringParameters || {};
    const maxClusters = Math.max(1, Math.min(parseInt(limit, 10) || 8, 12));

    const response = await rssAggregator.handler(
      {
        httpMethod: "GET",
        queryStringParameters: {
          type,
          ...(category ? { category } : {}),
          ...(search
            ? {
                search,
                strictSearch: "0",
                relaxSearchFallback: "1",
                minStrictResults: "4",
              }
            : {}),
        },
      },
      {},
    );

    const payload = JSON.parse(response.body || "{}");
    const items = Array.isArray(payload.data) ? payload.data : [];
    const clusters = await clusterStories(items, maxClusters);

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        clusters,
        count: clusters.length,
        totalStories: items.length,
        minPerspectiveSources: MIN_PERSPECTIVE_CLUSTER_SOURCES,
        type,
        category,
        search,
      }),
    };
  } catch (error) {
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: error.message || "Unknown error" }),
    };
  }
};
