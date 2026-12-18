// node check-catalog.cjs <repo> out.json : checks every RSS_FEEDS URL once.
const path = require("path"), fs = require("fs");
const FN = path.join(process.argv[2], "netlify/functions");
const { RSS_FEEDS } = require(path.join(FN, "rss-aggregator-impl.cjs"));
const axiosMod = require(path.join(FN, "node_modules/axios")); const axios = axiosMod.default || axiosMod;
const Parser = require(path.join(FN, "node_modules/rss-parser")); const parser = new Parser({ timeout: 15000 });
const UA = "Mozilla/5.0 (compatible; TheLatestBot/1.0; +https://the-latest-demo.netlify.app)";
const byUrl = new Map();
for (const [key, feeds] of Object.entries(RSS_FEEDS)) for (const f of feeds || []) {
  if (!f?.url) continue; const e = byUrl.get(f.url) || { url: f.url, source: f.source, keys: [] }; e.keys.push(key); byUrl.set(f.url, e);
}
const list = [...byUrl.values()];
async function check(e) {
  try {
    const res = await axios.get(e.url, { timeout: 15000, responseType: "text", headers: { "User-Agent": UA }, maxRedirects: 5 });
    const feed = await parser.parseString(res.data);
    const ages = (feed.items || []).map((i) => Date.parse(i.isoDate || i.pubDate || "")).filter(Number.isFinite).map((t) => (Date.now() - t) / 864e5);
    e.items = (feed.items || []).length; e.newestDays = ages.length ? +Math.min(...ages).toFixed(1) : null;
    e.status = e.items === 0 ? "empty" : e.newestDays === null ? "undated" : e.newestDays > 30 ? "stale" : "ok";
  } catch (err) { e.status = "error"; e.error = (err.response ? `HTTP ${err.response.status}` : err.message).slice(0, 60); }
}
(async () => {
  for (let i = 0; i < list.length; i += 12) await Promise.all(list.slice(i, i + 12).map(check));
  fs.writeFileSync(process.argv[3], JSON.stringify(list, null, 1));
  const counts = list.reduce((m, e) => ((m[e.status] = (m[e.status] || 0) + 1), m), {});
  console.log("feeds", list.length, JSON.stringify(counts));
  for (const e of list.filter((e) => e.status !== "ok")) console.log(e.status.padEnd(7), (e.error || `${e.newestDays}d`).padEnd(22), e.source, "|", e.keys.join(","), "|", e.url);
})();
