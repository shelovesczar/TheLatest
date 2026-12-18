// Audit: run our aggregator in-process and measure each page against Jeff's "good" test.
const path = require("path");
const repo = process.argv[2];
const { handler } = require(path.join(repo, "netlify/functions/rss-aggregator-impl.cjs"));

const call = async (qs) => {
  const res = await handler({ queryStringParameters: qs, httpMethod: "GET", headers: {} }, {});
  try {
    const body = JSON.parse(res.body);
    return Array.isArray(body) ? body : body.data || body.items || body.articles || [];
  } catch {
    return [];
  }
};

const now = Date.now();
const measure = (label, items, n = 10) => {
  const top = items.slice(0, n);
  const bySource = {};
  top.forEach((i) => { const s = i.source || "?"; bySource[s] = (bySource[s] || 0) + 1; });
  const ages = top.map((i) => {
    const t = Number(i.publishedAtEpoch) || Date.parse(i.publishedAt || i.pubDate || "");
    return Number.isFinite(t) && t > 0 ? (now - t) / 86400000 : null;
  });
  const known = ages.filter((a) => a !== null);
  const maxAge = known.length ? Math.max(...known) : null;
  const noImg = top.filter((i) => !i.image || /thum\.io/.test(i.image)).length;
  const thum = top.filter((i) => /thum\.io/.test(i.image || "")).length;
  const enc = top.filter((i) => /&#\d+;|&amp;|&quot;/.test(i.title || "")).length;
  const pct2f = top.filter((i) => /%2F/i.test(i.image || "")).length;
  const ad = top.filter((i) => /iplayer|at_campaign/i.test(i.link || i.url || "")).length;
  const sorted = Object.entries(bySource).sort((a, b) => b[1] - a[1]);
  return {
    label, n: top.length, outlets: sorted.length,
    topOutlet: sorted[0] ? `${sorted[0][0]} ${sorted[0][1]}` : "-",
    over3: sorted.filter(([, c]) => c > 3).map(([s, c]) => `${s}:${c}`).join(", "),
    maxAgeDays: maxAge === null ? "?" : maxAge.toFixed(1),
    noDate: ages.length - known.length,
    noImg, thum, enc, pct2f, ad,
    titles: top.map((i) => `${(i.source || "?").slice(0, 22)} | ${(i.title || "").slice(0, 80)}`),
  };
};

(async () => {
  const out = { categories: [], topics: [], opinions: [], podcasts: [], videos: [] };
  for (const c of ["news", "politics", "tech", "business", "sports", "entertainment", "lifestyle", "culture"]) {
    out.categories.push(measure(c, await call({ type: "news", category: c })));
  }
  for (const t of ["opinions", "podcasts", "videos"]) {
    out[t].push(measure(t, await call({ type: t }), 20));
  }
  const topics = JSON.parse(process.argv[3]);
  for (const [slug, q] of topics) {
    out.topics.push(measure(slug, await call({ search: q, strictSearch: "0", relaxSearchFallback: "1", minStrictResults: "4" })));
  }
  console.log(JSON.stringify(out, null, 1));
  process.exit(0);
})();
