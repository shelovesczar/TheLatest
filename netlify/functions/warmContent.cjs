const { getJson, setJson, STORE_NAMES } = require("./blobStore");
const { jsonHeaders, requireAdminAccess } = require("./adminAccess");
const rssAggregator = require("./rss-aggregator.cjs");
// Same category-filtered story list the live summary uses, so the hourly
// placeholder is about the category, not the general headlines its feed
// carries at the top.
const {
  getLiveSummaryItems,
  writeSummaryAhead,
} = require("./sharedSummary.cjs");

const SUMMARY_TARGETS = [
  { category: "", label: "Top Stories", sourceCategory: null },
  { category: "politics", label: "Politics", sourceCategory: "politics" },
  { category: "tech", label: "Tech", sourceCategory: "tech" },
  { category: "business", label: "Business", sourceCategory: "business" },
  { category: "sports", label: "Sports", sourceCategory: "sports" },
  {
    category: "entertainment",
    label: "Entertainment",
    sourceCategory: "entertainment",
  },
  { category: "lifestyle", label: "Lifestyle", sourceCategory: "lifestyle" },
  { category: "culture", label: "Culture", sourceCategory: "culture" },
];

// All 11 feedKeys in RSS_FEEDS — previously only 7 were warmed hourly.
const WARM_FEED_KEYS = [
  "news",
  "politics",
  "opinions",
  "videos",
  "podcasts",
  "sports",
  "tech",
  "entertainment",
  "business",
  "lifestyle",
  "culture",
];

// warmContent is a plain synchronous scheduled function, not a -background
// function — a small bounded-concurrency pool keeps total wall time close to
// the slowest single item instead of the sum of all of them, while avoiding
// firing every category's fetches at once against upstream RSS hosts.
async function mapWithConcurrency(items, worker, concurrency = 4) {
  const results = new Array(items.length);
  let cursor = 0;

  async function runNext() {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index], index);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, runNext),
  );
  return results;
}

function normalizePart(value = "") {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function buildSummaryKey(topic = "", category = "") {
  const normalizedTopic = normalizePart(topic) || "general";
  const normalizedCategory = normalizePart(category) || "general";
  return `summary/${normalizedCategory}/${normalizedTopic}`;
}

// sharedSummary.js writes real Claude-backed summaries to this exact same
// Blobs key/store — this hourly job's plain-template fallback must never
// clobber a still-fresh real summary, or the AI Daily Briefing can get stuck
// showing this fallback text indefinitely (each overwrite resets the
// freshness window sharedSummary.js checks before deciding to call Claude).
// A real summary written in the last 20 minutes (someone pressed Refresh, or
// a visitor's page wrote one) is kept; anything older is rewritten each hour.
const SUMMARY_FRESHNESS_MS = 20 * 60 * 1000;
// Scheduled functions are stopped at 30 seconds. Claude calls get whatever is
// left of a 26-second budget (at least 5s), so the run always finishes.
const WARM_BUDGET_MS = 26 * 1000;
const MIN_CLAUDE_TIMEOUT_MS = 5 * 1000;
const MAX_CLAUDE_TIMEOUT_MS = 20 * 1000;
// If Claude fails, a real summary up to 6 hours old beats the placeholder.
const KEEP_REAL_SUMMARY_MS = 6 * 60 * 60 * 1000;

function isRealSummaryStillFresh(existing, maxAgeMs = SUMMARY_FRESHNESS_MS) {
  if (!existing || !existing.timestamp) return false;
  if (existing.isFallback === true) return false;
  if (String(existing.provider || "").toLowerCase().includes("editorial")) {
    return false;
  }

  const parsed = Date.parse(existing.timestamp);
  if (Number.isNaN(parsed)) return false;
  return Date.now() - parsed < maxAgeMs;
}

function extractTopItems(items = [], limit = 4) {
  return Array.isArray(items) ? items.filter(Boolean).slice(0, limit) : [];
}

function buildSummaryText(items = [], label = "Top Stories") {
  const topItems = extractTopItems(items, 4);
  if (topItems.length === 0) {
    return `${label} coverage is being refreshed now. Check back shortly for the latest editorial summary.`;
  }

  const lead = topItems[0];
  const followUps = topItems.slice(1, 4);
  const paragraphOne = `${lead.title} leads the latest ${label.toLowerCase()} cycle, with ${lead.source || "major outlets"} driving fresh coverage and new angles.`;
  const paragraphTwo =
    followUps.length > 0
      ? `Also developing: ${followUps.map((item) => item.title).join(" ")}.`
      : `Editors are tracking additional developments across ${label.toLowerCase()} coverage as the story set evolves.`;

  return `${paragraphOne}\n\n${paragraphTwo}`;
}

async function warmSummaries() {
  const deadline = Date.now() + WARM_BUDGET_MS;
  await mapWithConcurrency(
    SUMMARY_TARGETS,
    async (target) => {
      const key = buildSummaryKey("", target.category);
      const existing = await getJson("shared-ai-summaries", key);
      if (isRealSummaryStillFresh(existing)) {
        return; // don't stomp a summary that was just written
      }

      // Claude writes the summary now, so visitors never wait on it. This also
      // saves it to the page's "Earlier briefings" history.
      const timeoutMs = Math.min(
        MAX_CLAUDE_TIMEOUT_MS,
        Math.max(MIN_CLAUDE_TIMEOUT_MS, deadline - Date.now()),
      );
      const written = await writeSummaryAhead(
        { category: target.category },
        { timeoutMs },
      ).catch((error) => {
        console.warn(
          `[warmContent] Claude summary failed for ${target.label}:`,
          error?.message || error,
        );
        return null;
      });
      if (written) return;

      // Claude unavailable: keep a recent real summary rather than replacing it
      // with the placeholder below.
      if (isRealSummaryStillFresh(existing, KEEP_REAL_SUMMARY_MS)) {
        return;
      }

      const items = await getLiveSummaryItems({
        category: target.sourceCategory || "",
      });
      const timestamp = new Date().toISOString();
      const summaryData = {
        summary: buildSummaryText(items, target.label),
        headline: `${target.label}: Editor's Brief`,
        provider: "Editorial Cache",
        timestamp,
        url: target.category
          ? `/category/${target.category}`
          : "/category/top-stories",
      };

      await setJson(
        "shared-ai-summaries",
        key,
        summaryData,
        {
          metadata: {
            category: normalizePart(target.category) || "general",
            provider: "Editorial Cache",
            warmedAt: timestamp,
          },
        },
      );
    },
    SUMMARY_TARGETS.length,
  );
}

async function runWarmContent() {
  const [categoryResults] = await Promise.all([
    mapWithConcurrency(
      WARM_FEED_KEYS,
      (feedKey) => rssAggregator.runCategoryWarmFetch(feedKey),
      4,
    ),
    warmSummaries(),
  ]);

  return {
    warmed: true,
    timestamp: new Date().toISOString(),
    categories: categoryResults,
  };
}

exports.runWarmContent = runWarmContent;
exports.runWarmSummaries = warmSummaries;

// Netlify's scheduler calls this with no user session, so the admin check
// alone rejected every hourly run (401) and nothing was ever warmed. Scheduled
// invocations are identified by the header Netlify sends with them; anything
// else still needs an admin. The header can be spoofed if the URL is
// reachable, so scheduled runs are also throttled to one per window.
const SCHEDULED_RUN_KEY = "warm-content/last-scheduled-run";
const MIN_SCHEDULED_INTERVAL_MS = 20 * 60 * 1000;

function isScheduledInvocation(event = {}) {
  const headers = event.headers || {};
  const nfEvent = Object.keys(headers).find(
    (name) => name.toLowerCase() === "x-nf-event",
  );
  return nfEvent ? String(headers[nfEvent]).toLowerCase() === "schedule" : false;
}

async function claimScheduledRun() {
  const last = await getJson(STORE_NAMES.rateLimits, SCHEDULED_RUN_KEY).catch(
    () => null,
  );
  const lastRunAt = Date.parse(last?.timestamp || "");
  if (
    !Number.isNaN(lastRunAt) &&
    Date.now() - lastRunAt < MIN_SCHEDULED_INTERVAL_MS
  ) {
    return false;
  }

  await setJson(STORE_NAMES.rateLimits, SCHEDULED_RUN_KEY, {
    timestamp: new Date().toISOString(),
  });
  return true;
}

exports.handler = async (event) => {
  if (isScheduledInvocation(event)) {
    if (!(await claimScheduledRun())) {
      console.log("[warmContent] Skipped: a scheduled run happened recently");
      return {
        statusCode: 200,
        headers: jsonHeaders(),
        body: JSON.stringify({ warmed: false, skipped: "recent-run" }),
      };
    }
  } else {
    const access = await requireAdminAccess(event || {});
    if (access.response) {
      return access.response;
    }
  }

  const payload = await runWarmContent();
  console.log(
    `[warmContent] Warmed ${payload.categories.length} categories: ` +
      payload.categories
        .map((result) => `${result.feedKey}=${result.total}`)
        .join(", "),
  );

  return {
    statusCode: 200,
    headers: jsonHeaders(),
    body: JSON.stringify(payload),
  };
};
