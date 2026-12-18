// GET /.netlify/functions/sectionFeed?section=<slug>&type=<news|opinions|videos|podcasts>
// The curated content for one menu category or sub-page. See
// section-feed-core.cjs for how it is assembled and saved.

const { enforceRateLimit } = require("./rateLimit");
const { getSectionFeed, TYPES } = require("./section-feed-core.cjs");
const { getSection } = require("./section-config.cjs");

const headers = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type",
  // Same content for every visitor; let the CDN hold it briefly.
  "Cache-Control": "public, max-age=120, stale-while-revalidate=600",
};

exports.handler = async (event = {}) => {
  if (event.httpMethod === "OPTIONS") return { statusCode: 200, headers, body: "" };

  const rateLimit = await enforceRateLimit(event, {
    scope: "section-feed",
    maxRequests: 120,
    windowMs: 60 * 1000,
  });
  if (!rateLimit.allowed) {
    return {
      statusCode: 429,
      headers: { ...headers, ...rateLimit.headers },
      body: JSON.stringify({ error: "Rate limit exceeded" }),
    };
  }

  const { section = "", type = "news", limit = "" } = event.queryStringParameters || {};
  const resolved = getSection(section);
  if (!resolved) {
    return { statusCode: 404, headers, body: JSON.stringify({ error: `Unknown section "${section}"` }) };
  }
  if (!TYPES.includes(type)) {
    return { statusCode: 400, headers, body: JSON.stringify({ error: `Unknown type "${type}"` }) };
  }

  try {
    const payload = await getSectionFeed(resolved.slug, type);
    const max = Math.max(1, Math.min(parseInt(limit, 10) || payload.data.length || 1, 30));
    const data = (payload.data || []).slice(0, max);
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ ...payload, data, count: data.length }),
    };
  } catch (error) {
    console.error("[sectionFeed] error:", error);
    return { statusCode: 500, headers, body: JSON.stringify({ error: "Failed to load section" }) };
  }
};
