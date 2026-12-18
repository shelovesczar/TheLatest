import { chromium } from "file:///C:/Users/free_/TheLatest/node_modules/playwright/index.mjs";
const browser = await chromium.launch();
for (const slug of ["family", "books", "football", "congress"]) {
  const page = await browser.newPage();
  let feed = null;
  page.on("response", async (r) => { if (r.url().includes("sectionFeed") && r.url().includes("type=news")) { try { const j = await r.json(); feed = j.count; } catch {} } });
  await page.goto(`https://the-latest-demo.netlify.app/topic/${slug}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForTimeout(12000);
  const stats = await page.locator(".topic-hero-stat-value").allTextContents().catch(() => []);
  const cards = await page.locator('[class*="top-stor"] a[href*="/story/"], [class*="top-stor"] h3').count().catch(() => -1);
  console.log(slug, "| sectionFeed news count:", feed, "| hero stats:", stats.join(","), "| story elements:", cards);
  await page.close();
}
await browser.close();
