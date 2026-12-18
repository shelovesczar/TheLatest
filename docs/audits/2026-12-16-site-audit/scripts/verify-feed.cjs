// Verify RSS/Atom feeds: reachable, parseable, fresh, English.
// Usage: node verify-feed.cjs <url> [<url> ...]
// Prints one JSON line per URL.
const path = require("path");
const FN = "C:/Users/free_/TheLatest/netlify/functions/node_modules/";
const axiosMod = require(FN + "axios"); const axios = axiosMod.default || axiosMod;
const Parser = require(FN + "rss-parser");
const parser = new Parser({ timeout: 15000 });

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const asciiRatio = (s) => (s.length ? [...s].filter((c) => c.charCodeAt(0) < 128).length / s.length : 1);
const ENGLISH_HINTS = /\b(the|and|of|to|in|for|is|on|with|at|from|how|why|what|new|after|over)\b/gi;

async function verify(url) {
  const out = { url, ok: false };
  try {
    const res = await axios.get(url, { timeout: 15000, responseType: "text", headers: { "User-Agent": UA, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*" }, maxRedirects: 5 });
    out.status = res.status;
    const feed = await parser.parseString(res.data);
    const items = feed.items || [];
    const now = Date.now();
    const ages = items.map((i) => Date.parse(i.isoDate || i.pubDate || "")).filter(Number.isFinite).map((t) => (now - t) / 864e5);
    const titles = items.slice(0, 8).map((i) => (i.title || i.contentSnippet || i.content || "").replace(/\s+/g, " ").trim());
    const text = titles.join(" ");
    out.feedTitle = (feed.title || "").trim().slice(0, 80);
    out.items = items.length;
    out.newestDays = ages.length ? +Math.min(...ages).toFixed(1) : null;
    out.itemsLast7d = ages.filter((a) => a <= 7).length;
    out.english = asciiRatio(text) > 0.9 && (text.match(ENGLISH_HINTS) || []).length >= Math.min(3, titles.length);
    out.hasAudio = items.some((i) => i.enclosure && /audio/.test(i.enclosure.type || "") );
    out.sample = titles.slice(0, 4).map((t) => t.slice(0, 90));
    out.ok = items.length > 0 && out.newestDays !== null && out.newestDays <= 7 && out.english;
  } catch (e) {
    out.error = (e.response ? `HTTP ${e.response.status}` : e.message).slice(0, 120);
  }
  return out;
}

(async () => {
  const urls = process.argv.slice(2);
  const results = await Promise.all(urls.map(verify));
  results.forEach((r) => console.log(JSON.stringify(r)));
})();
