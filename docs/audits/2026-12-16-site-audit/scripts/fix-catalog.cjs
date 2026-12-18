// node fix-catalog.cjs <repo> catalog-check.json : replace or remove dead RSS_FEEDS entries.
const fs = require("fs"), path = require("path");
const repo = process.argv[2];
const file = path.join(repo, "netlify/functions/rss-aggregator-impl.cjs");
const checks = JSON.parse(fs.readFileSync(process.argv[3], "utf8"));
const sources = JSON.parse(fs.readFileSync(path.join(repo, "netlify/functions/section-sources.json"), "utf8"));
const norm = (s) => String(s || "").toLowerCase().replace(/\(.*?\)/g, "").replace(/[^a-z0-9]/g, "");
const curatedByType = {};
for (const sec of Object.values(sources)) for (const [type, feeds] of Object.entries(sec)) if (Array.isArray(feeds)) for (const f of feeds) {
  if (!f.url) continue; (curatedByType[type] = curatedByType[type] || new Map()).set(norm(f.source), f.url);
}
const typeOf = (keys) => keys.some((k) => /videos/i.test(k)) ? "videos" : keys.some((k) => /podcast/i.test(k)) ? "podcasts" : keys.some((k) => /opinion/i.test(k)) ? "opinions" : "news";
const permanent = (e) => e.status === "empty" || (e.status === "stale" && e.newestDays > 60) ||
  (e.status === "error" && /HTTP (40[134]|410)|redirects|Non-whitespace|Invalid character/.test(e.error || ""));
let src = fs.readFileSync(file, "utf8"); const crlf = src.includes("\r\n"); src = src.replace(/\r\n/g, "\n");
const replaced = [], removed = [];
for (const e of checks.filter(permanent)) {
  const replacement = curatedByType[typeOf(e.keys)]?.get(norm(e.source));
  const quoted = JSON.stringify(e.url);
  if (!src.includes(quoted)) { console.log("not found", e.url); continue; }
  if (replacement && replacement !== e.url && !src.includes(JSON.stringify(replacement))) {
    src = src.split(quoted).join(JSON.stringify(replacement)); replaced.push(`${e.source}: ${e.url} -> ${replacement}`); continue;
  }
  // Remove every object literal { ... url: "<url>" ... } (one per occurrence).
  let idx;
  while ((idx = src.indexOf(quoted)) !== -1) {
    const open = src.lastIndexOf("{", idx), close = src.indexOf("}", idx);
    let start = src.lastIndexOf("\n", open) + 1, end = close + 1;
    if (src[end] === ",") end += 1;
    if (src[end] === "\n") end += 1;
    const block = src.slice(start, end);
    if (block.split("{").length !== 2) throw new Error("unexpected block for " + e.url + "\n" + block);
    src = src.slice(0, start) + src.slice(end);
  }
  removed.push(`${e.source} (${e.keys.join(",")}): ${e.error || e.status + " " + e.newestDays + "d"}`);
}
fs.writeFileSync(file, crlf ? src.replace(/\n/g, "\r\n") : src);
console.log("REPLACED", replaced.length); replaced.forEach((r) => console.log("  " + r));
console.log("REMOVED", removed.length); removed.forEach((r) => console.log("  " + r));
