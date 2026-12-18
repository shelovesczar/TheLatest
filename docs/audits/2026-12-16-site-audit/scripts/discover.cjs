// node discover.cjs <repo> candidates.json out.json
// Resolves podcasts (Apple search) and YouTube handles to feed URLs, then
// checks each feed with the site's own parser and English rule.
const path = require("path"), fs = require("fs");
const repo = process.argv[2];
const FN = path.join(repo, "netlify/functions");
const axiosMod = require(path.join(FN, "node_modules/axios")); const axios = axiosMod.default || axiosMod;
const Parser = require(path.join(FN, "node_modules/rss-parser"));
const { isEnglishText } = require(path.join(FN, "content-curation.cjs"));
const parser = new Parser({ timeout: 15000 });
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const get = (url) => axios.get(url, { timeout: 15000, responseType: "text", headers: { "User-Agent": UA, "Accept-Language": "en-US,en" }, maxRedirects: 5 });

async function resolve(c) {
  if (c.url) return c.url;
  if (c.yt) return `https://www.youtube.com/feeds/videos.xml?channel_id=${c.yt}`;
  if (c.handle) {
    const html = (await get(`https://www.youtube.com/${c.handle}`)).data;
    const id = (html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[\w-]{22})"/) || html.match(/"externalId":"(UC[\w-]{22})"/) || [])[1];
    if (!id) throw new Error("no channel id");
    return `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
  }
  if (c.podcast) {
    const r = JSON.parse((await get(`https://itunes.apple.com/search?media=podcast&limit=5&term=${encodeURIComponent(c.podcast)}`)).data);
    const want = c.podcast.toLowerCase().replace(/[^a-z0-9]/g, "");
    const hit = r.results.find((x) => (x.collectionName || "").toLowerCase().replace(/[^a-z0-9]/g, "").includes(want.slice(0, 12))) || r.results[0];
    if (!hit || !hit.feedUrl) throw new Error("no podcast match");
    c.matchedName = hit.collectionName;
    return hit.feedUrl;
  }
}

(async () => {
  const cands = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
  const out = [];
  for (const c of cands) {
    const row = { ...c };
    try {
      row.url = await resolve(c);
      const feed = await parser.parseString((await get(row.url)).data);
      const items = feed.items || [];
      const ages = items.map((i) => Date.parse(i.isoDate || i.pubDate || "")).filter(Number.isFinite).map((t) => (Date.now() - t) / 864e5);
      row.feedTitle = (feed.title || "").slice(0, 60);
      row.newestDays = ages.length ? +Math.min(...ages).toFixed(1) : null;
      row.last7 = ages.filter((a) => a <= 7).length;
      const titles = items.slice(0, 6).map((i) => i.title || "");
      row.englishShare = titles.length ? titles.filter((t) => isEnglishText(t)).length / titles.length : 0;
      row.sample = titles.slice(0, 3).map((t) => t.slice(0, 70));
      const limit = c.type === "podcasts" ? 10 : 7;
      row.ok = row.newestDays !== null && row.newestDays <= limit && row.englishShare >= 0.6;
    } catch (e) { row.ok = false; row.error = (e.response ? `HTTP ${e.response.status}` : e.message).slice(0, 80); }
    out.push(row);
    console.log(`${row.ok ? "OK  " : "FAIL"} ${c.slug.padEnd(14)} ${c.type.padEnd(8)} ${c.source.padEnd(32)} ${row.error || `${row.newestDays}d last7=${row.last7} en=${row.englishShare?.toFixed(2)} "${row.feedTitle}" | ${(row.sample || [])[0] || ""}`}`);
    await sleep(c.podcast || c.handle ? 1200 : 300);
  }
  fs.writeFileSync(process.argv[4], JSON.stringify(out, null, 1));
})();
