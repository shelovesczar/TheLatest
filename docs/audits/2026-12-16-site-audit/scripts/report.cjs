// Score each audited page against Jeff's "good" test.
const fs = require("fs");
const files = process.argv.slice(2);
const SECTIONS = ["summary", "news", "opinions", "social-media", "videos", "podcasts"];

for (const f of files) {
  const rows = JSON.parse(fs.readFileSync(f, "utf8"));
  console.log(`\n######## ${f}`);
  console.log("page            hl out topOutlet(of10)          maxAge  badImg thum audio  op so vi po  order  issues");
  const agg = { blank: [], empty: {}, failures: {}, old: [], cap: [], fewOutlets: [], thin: [], order: [], badImg: 0, imgs: 0, noAlt: 0, ad: [], pct2f: 0, entities: [] };
  for (const p of rows) {
    if (p.error) { console.log(p.label, "ERROR", p.error); continue; }
    const hl = p.headlines.slice(0, 10);
    const src = {};
    hl.forEach((h) => { const s = h.apiSource || h.source || "?"; src[s] = (src[s] || 0) + 1; });
    const sorted = Object.entries(src).sort((a, b) => b[1] - a[1]);
    const ages = hl.map((h) => h.ageDays).filter((a) => typeof a === "number");
    const maxAge = ages.length ? Math.max(...ages) : null;
    const bad = hl.filter((h) => !h.img || !h.img.ok).length;
    const thum = hl.filter((h) => /thum\.io/.test(h.img?.src || h.apiImage || "")).length;
    const audio = hl.filter((h) => /podtrac|\.mp3|simplecast|byspotify/.test(h.apiImage || h.img?.src || "")).length;
    const orderOk = SECTIONS.every((s, i) => p.order?.[i] === s);
    const issues = [];
    if (p.blank) { issues.push("BLANK"); agg.blank.push(p.label); }
    if (p.navError) issues.push("NAV:" + p.navError);
    if (p.emptyStates?.length) { issues.push("empty:" + p.emptyStates.map((e) => e.replace(/No | available at this time\.?/g, "")).join("/")); p.emptyStates.forEach((e) => (agg.empty[e] = [...(agg.empty[e] || []), p.label])); }
    if (p.loadingTexts?.length) issues.push("loading");
    if (p.failures?.length) { issues.push("fail:" + p.failures.join(",")); p.failures.forEach((x) => (agg.failures[x] = [...(agg.failures[x] || []), p.label])); }
    if (hl.length < 10) agg.thin.push(`${p.label}(${hl.length})`);
    if (sorted.length < 4) agg.fewOutlets.push(`${p.label}(${sorted.length})`);
    if (sorted[0] && sorted[0][1] > 3) agg.cap.push(`${p.label}: ${sorted[0][0]} ${sorted[0][1]}/${hl.length}`);
    if (maxAge !== null && maxAge > 3) agg.old.push(`${p.label}: ${maxAge.toFixed(0)}d (${hl.filter((h) => h.ageDays > 3).map((h) => `${h.apiSource} ${h.ageDays.toFixed(0)}d`).join(", ")})`);
    if (!orderOk) agg.order.push(`${p.label}: ${p.order?.join(">")}`);
    (p.allImgs || []).forEach((i) => { agg.imgs++; if (!i.ok) agg.badImg++; if (!i.alt) agg.noAlt++; if (/%2F/.test(i.src)) agg.pct2f++; });
    hl.forEach((h) => { if (/&#\d+;|&amp;|&quot;/.test(h.title)) agg.entities.push(`${p.label}: ${h.title}`); if (/iplayer|BBC_Trailer/i.test(h.link || "")) agg.ad.push(`${p.label}: ${h.title}`); });
    const n = (k) => String(p[k]?.length ?? "-").padStart(2);
    console.log(
      p.label.padEnd(15), String(hl.length).padStart(2), String(sorted.length).padStart(3),
      (sorted[0] ? `${sorted[0][0]} ${sorted[0][1]}` : "-").slice(0, 26).padEnd(26),
      (maxAge === null ? "?" : maxAge.toFixed(1)).padStart(6), String(bad).padStart(6), String(thum).padStart(4), String(audio).padStart(5),
      n("opinions"), n("social"), n("videos"), n("podcasts"), orderOk ? " ok   " : " DIFF ", issues.join("; "),
    );
  }
  console.log("\n-- blank pages:", agg.blank.join(", ") || "none");
  console.log("-- empty sections:"); Object.entries(agg.empty).forEach(([k, v]) => console.log(`   ${k}: ${v.join(", ")}`));
  console.log("-- function errors:"); Object.entries(agg.failures).forEach(([k, v]) => console.log(`   ${k}: ${v.join(", ")}`));
  console.log("-- fewer than 10 headlines:", agg.thin.join(", ") || "none");
  console.log("-- fewer than 4 outlets:", agg.fewOutlets.join(", ") || "none");
  console.log("-- one outlet >3 of 10:"); agg.cap.forEach((x) => console.log("   " + x));
  console.log("-- headlines older than 3 days:"); agg.old.forEach((x) => console.log("   " + x));
  console.log("-- section order differs:"); agg.order.forEach((x) => console.log("   " + x));
  console.log(`-- all images: ${agg.badImg}/${agg.imgs} not loaded; ${agg.noAlt} empty alt; ${agg.pct2f} %2F urls`);
  console.log("-- HTML entities in titles:", agg.entities.length ? agg.entities : "none");
  console.log("-- ad/promo links:", agg.ad.length ? agg.ad : "none");
}
