import { chromium } from "file:///C:/Users/free_/TheLatest/node_modules/playwright/index.mjs";
const browser = await chromium.launch();
const page = await browser.newPage();
let failed = 0, loads = 0;
await page.route(/assets\/CategoryPage-.*\.js$/, (route) => {
  if (failed === 0) { failed++; return route.fulfill({ status: 404, contentType: "text/html", body: "<!doctype html>" }); }
  return route.continue();
});
page.on("load", () => loads++);
await page.goto("http://localhost:4317/", { waitUntil: "networkidle" });
const before = loads;
await page.evaluate(() => { history.pushState({}, "", "/category/sports"); dispatchEvent(new PopStateEvent("popstate")); });
await page.waitForTimeout(8000);
const h1 = await page.locator("h1").first().textContent().catch(() => null);
console.log(JSON.stringify({ chunkFailures: failed, reloads: loads - before, url: page.url(), h1 }));
await browser.close();
