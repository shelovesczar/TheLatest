// node merge-curation.cjs <repoDir> : merges curation-*.json into section-sources.json
const fs = require("fs"), path = require("path");
const repo = process.argv[2];
const out = {}; const report = [];
const files = fs.readdirSync(__dirname).filter(f => /^curation-.*\.json$/.test(f)).sort();
// Feeds the curators flagged as mixing topics: keep only keyword matches.
const MATCH_ONLY = { "media-industry": [/mediaite/i, /hollywood reporter/i, /puck/i], gaming: [/polygon/i, /kotaku/i], ceos: [/^fortune$/i, /^inc\.?$/i, /business insider/i, /wsj us business/i, /fox business/i, /stratechery/i, /capital matters/i], deals: [/^bloomberg$/i, /dealbook/i], companies: [/business insider/i, /^fortune$/i, /fox business/i, /stratechery/i, /capital matters/i], cars: [/electrek/i], "home-garden": [/apartment therapy/i] };
// Mixed-topic feeds that need the keyword filter whatever their type.
const MATCH_ANY_TYPE = {
  entertainment: [/^people/i, /vanity fair/i, /fresh air/i, /kimmel/i, /fallon/i],
  celebrities: [/^people/i, /vanity fair/i, /kimmel/i, /fallon/i],
  music: [/variety music/i, /fresh air/i],
  tv: [/vulture/i, /kimmel/i, /fallon/i, /fresh air/i],
  movies: [/fresh air/i, /vanity fair/i],
  streaming: [/decoder/i],
  books: [/fresh air/i],
  basketball: [/defector/i],
  football: [/fox (sports )?nfl/i, /defector/i],
  sports: [],
};
const TYPES = ["news","opinions","videos","podcasts","social"];
for (const f of files) {
  const j = JSON.parse(fs.readFileSync(path.join(__dirname, f), "utf8"));
  for (const [slug, s] of Object.entries(j)) {
    if (slug.startsWith("_")) continue;
    const entry = out[slug] || { keywords: [] };
    entry.keywords = [...new Set([...(entry.keywords||[]), ...(s.keywords||[]).map(k => String(k).toLowerCase().trim()).filter(Boolean)])];
    for (const t of TYPES) {
      const seen = new Set((entry[t]||[]).map(x => x.url));
      entry[t] = [...(entry[t]||[])];
      for (const x of s[t] || []) {
        if (!x || !x.url || seen.has(x.url)) continue; seen.add(x.url);
        const clean = { source: String(x.source || "").replace(/\s*\(cap \d+\)\s*/i, " ").trim(), url: x.url };
        if (x.lean) clean.lean = x.lean;
        if (x.platform) clean.platform = x.platform;
        if (x.match || ((t === "news" || t === "opinions") && (MATCH_ONLY[slug] || []).some(r => r.test(x.source || ""))) || (MATCH_ANY_TYPE[slug] || []).some(r => r.test(x.source || ""))) clean.match = true;
        entry[t].push(clean);
      }
    }
    out[slug] = entry;
    report.push([f, slug, ...TYPES.map(t => entry[t].length)].join("\t"));
  }
}
// Culture (the Books parent) had no curator: it shares Entertainment's podcasts.
if (!out.culture && out.entertainment) {
  out.culture = { keywords: [], news: [], opinions: [], videos: [], podcasts: out.entertainment.podcasts.map(x => ({ ...x })), social: [] };
}
const { SECTIONS } = require(path.join(repo, "netlify/functions/section-config.cjs"));
const known = new Set(Array.isArray(SECTIONS) ? SECTIONS.map(s => s.slug) : Object.keys(SECTIONS));
const unknown = Object.keys(out).filter(s => !known.has(s));
if (unknown.length) console.log("UNKNOWN slugs:", unknown);
fs.writeFileSync(path.join(repo, "netlify/functions/section-sources.json"), JSON.stringify(out, null, 2) + "\n");
console.log("file\tslug\t" + TYPES.join("\t")); console.log(report.join("\n"));
console.log("missing:", [...known].filter(s => !out[s]).join(","));
