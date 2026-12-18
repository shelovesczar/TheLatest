// Production audit: load each page in headless Chromium, scroll, wait, and
// record what every section actually renders, measured against Jeff's test.
import { createRequire } from "module";
import fs from "fs";
const require = createRequire(process.argv[2] + "/package.json");
const { chromium } = require("playwright");

const BASE = "https://the-latest-demo.netlify.app";
const OUT = process.argv[3];
const PASS = process.argv[4] || "1";
const CONCURRENCY = Number(process.argv[5] || 3);

const TOPICS = ["us-news","world-news","media-industry","trump","congress","supreme-court","elections","polls",
  "technology","ai","gadgets","cybersecurity","gaming","economy","markets","companies","ceos","deals",
  "football","soccer","basketball","baseball","tennis","golf","tv","movies","music","books","celebrities","streaming",
  "cars","travel","fashion","food-drink","home-garden","family"];
const CATS = ["top-stories","politics","tech","business","sports","entertainment","lifestyle"];
const PAGES = [["home", "/"], ...CATS.map((c) => [c, `/category/${c}`]), ...TOPICS.map((t) => [t, `/topic/${t}`])];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function auditPage(browser, [label, path]) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await ctx.newPage();
  const pool = new Map(); // normalized title -> item from API
  const failures = [];
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().slice(0, 60);

  page.on("response", async (res) => {
    const url = res.url();
    if (!url.includes("/.netlify/functions/")) return;
    const fn = url.split("/.netlify/functions/")[1].split("?")[0];
    if (res.status() >= 400) failures.push(`${res.status()} ${fn}`);
    if (!/rss-aggregator|fetchNews|generatedContent|sectionFeed/.test(fn)) return;
    try {
      const body = await res.json();
      const arr = Array.isArray(body) ? body : body.data || body.items || body.articles || [];
      arr.forEach((i) => i && i.title && pool.set(norm(i.title), i));
    } catch {}
  });
  page.on("requestfailed", (req) => {
    if (req.url().includes("/.netlify/functions/")) failures.push(`FAILED ${req.url().split("/.netlify/functions/")[1].split("?")[0]} ${req.failure()?.errorText}`);
  });

  const t0 = Date.now();
  let navError = null;
  try {
    await page.goto(BASE + path, { waitUntil: "domcontentloaded", timeout: 45000 });
  } catch (e) { navError = e.message.slice(0, 120); }

  // scroll to bottom in steps so lazy sections load, then wait 20s like Jeff
  for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 1200).catch(() => {}); await sleep(400); }
  await sleep(20000);
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 2000).catch(() => {}); await sleep(300); }
  await sleep(2000);

  await page.evaluate(() => document.querySelectorAll("img").forEach((i) => { i.loading = "eager"; if (i.dataset.src && !i.src) i.src = i.dataset.src; })).catch(() => {}); await sleep(4000);
  // collect first 10 headlines by paging the carousel (3 visible at a time)
  const headlines = [];
  const seen = new Set();
  const sbsMode = await page.$eval("#news .top-stories-toggle", (b) => b.innerText.includes("Back to Top Stories")).catch(() => false);
  if (sbsMode) { await page.click("#news .top-stories-toggle").catch(() => {}); await sleep(1500); }
  for (let step = 0; step < 14 && headlines.length < 10; step++) {
    const cards = await page.$$eval("#news .content-card, #news .tsf-card, #news article", (els) => els.map((el) => {
      const img = el.querySelector("img:not(.news-card-source-icon)");
      return {
        title: (el.querySelector(".card-headline-text, h3, h4")?.textContent || "").trim(),
        source: (el.querySelector(".card-source, .tsf-source-name, [class*=source]")?.textContent || "").trim(),
        date: (el.querySelector(".card-date, time")?.textContent || "").trim(),
        img: img ? { src: img.currentSrc || img.src, alt: img.alt, ok: img.complete && img.naturalWidth > 0, w: img.naturalWidth } : null,
      };
    })).catch(() => []);
    for (const c of cards) {
      if (!c.title || seen.has(c.title)) continue;
      seen.add(c.title); headlines.push(c);
    }
    const next = await page.$('#news button[aria-label="Next stories"]');
    if (!next) break;
    await next.click().catch(() => {}); await sleep(600); await page.evaluate(() => document.querySelectorAll("img").forEach((i) => { i.loading = "eager"; if (i.dataset.src && !i.src) i.src = i.dataset.src; })).catch(() => {}); await sleep(2500);
  }

  await page.evaluate(() => document.querySelectorAll("img").forEach((i) => { i.loading = "eager"; if (i.dataset.src && !i.src) i.src = i.dataset.src; })).catch(() => {}); await sleep(4000);
  const sections = await page.evaluate(() => {
    const get = (sel) => document.querySelector(sel);
    const text = (el) => (el?.innerText || "").trim();
    const cards = (root, cardSel, srcSel, dateSel, titleSel) => root ? [...root.querySelectorAll(cardSel)].map((el) => {
      const img = el.querySelector("img");
      return {
        source: text(el.querySelector(srcSel)), date: text(el.querySelector(dateSel)), title: text(el.querySelector(titleSel)).slice(0, 90),
        img: img ? { src: img.currentSrc || img.src, alt: img.alt, ok: img.complete && img.naturalWidth > 0 } : null,
      };
    }) : null;
    const summary = get(".summary-card");
    const body = document.body.innerText;
    const order = [...document.querySelectorAll(".summary-card, #news, #opinions, #social-media, #videos, #podcasts")].map((el) => el.id || "summary");
    return {
      order,
      summary: summary ? { text: text(summary.querySelector(".summary-copy, p")).slice(0, 220), provider: text(summary.querySelector(".summary-note-source, .summary-provider-badge + *")), update: text(summary.querySelector(".summary-update-label")) } : null,
      opinions: cards(get("#opinions"), ".opinion-card", ".card-source", ".card-date", ".card-headline-text"),
      social: cards(get("#social-media"), ".social-card", ".social-author", ".social-date", "p, .social-text, .social-content"),
      videos: cards(get("#videos"), ".video-card", ".card-source", ".card-date", ".card-headline-text"),
      podcasts: cards(get("#podcasts"), ".podcast-card", ".card-source", ".card-date", ".card-headline-text"),
      emptyStates: (body.match(/No [a-z ]+(available at this time|right now)\.?/gi) || []),
      loadingTexts: (body.match(/\bLoading[^\n]{0,40}/g) || []).slice(0, 5),
      blank: body.trim().length < 400,
      adCount: document.querySelectorAll("[class*=ad-break], [class*=house-ad]").length,
      allImgs: [...document.querySelectorAll("main img")].map((i) => ({ ok: i.complete && i.naturalWidth > 0, alt: i.alt, src: (i.currentSrc || i.src).slice(0, 160) })),
    };
  }).catch((e) => ({ error: e.message }));

  // attach API metadata (publish time, raw source, raw image) to headlines
  const now = Date.now();
  for (const h of headlines) {
    const m = pool.get(norm(h.title));
    if (m) {
      const t = Number(m.publishedAtEpoch) || Date.parse(m.publishedAt || m.pubDate || "");
      h.ageDays = Number.isFinite(t) ? +((now - t) / 864e5).toFixed(1) : null;
      h.apiSource = m.source; h.apiImage = (m.image || "").slice(0, 160); h.link = (m.link || m.url || "").slice(0, 160); h.type = m.type || m.contentType;
    }
  }
  await ctx.close();
  return { label, path, pass: PASS, sbsMode, ms: Date.now() - t0, navError, failures: [...new Set(failures)], headlines, ...sections };
}

const browser = await chromium.launch();
const results = [];
let cursor = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (cursor < PAGES.length) {
    const p = PAGES[cursor++];
    try { results.push(await auditPage(browser, p)); fs.writeFileSync(OUT, JSON.stringify(results, null, 1)); process.stderr.write(`ok ${p[0]}\n`); }
    catch (e) { results.push({ label: p[0], error: e.message }); process.stderr.write(`ERR ${p[0]} ${e.message}\n`); }
  }
}));
await browser.close();
fs.writeFileSync(OUT, JSON.stringify(results, null, 1));
