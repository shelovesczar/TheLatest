// Compare live site vs local build (functions proxied to live) on
// CLS and image bytes, for desktop and mobile viewports.
// usage: node speed-compare.mjs <repo-dir>
import { createRequire } from 'module';
const require = createRequire(`file:///${process.argv[2].replace(/\\/g, '/')}/package.json`);
const { chromium } = require('playwright');

const LIVE = 'https://the-latest-demo.netlify.app';
const LOCAL = 'http://localhost:4317';
const PAGES = ['/', '/category/sports', '/topic/congress'];
const VIEWPORTS = {
  desktop: { viewport: { width: 1350, height: 940 } },
  mobile: { viewport: { width: 412, height: 823 }, deviceScaleFactor: 1.75, isMobile: true, hasTouch: true },
};

async function measure(browser, base, path, vp) {
  const ctx = await browser.newContext(VIEWPORTS[vp]);
  const page = await ctx.newPage();
  if (base === LOCAL) {
    await page.route('**/.netlify/functions/**', async (route) => {
      const u = new URL(route.request().url());
      const resp = await route.fetch({ url: LIVE + u.pathname + u.search });
      await route.fulfill({ response: resp });
    });
  }
  let imgBytes = 0, imgCount = 0;
  page.on('response', async (r) => {
    if (r.request().resourceType() !== 'image') return;
    try { const b = await r.body(); imgBytes += b.length; imgCount++; } catch {}
  });
  await page.addInitScript(() => {
    window.__cls = 0; window.__lcp = 0;
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; })
      .observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => { const e = l.getEntries(); window.__lcp = e[e.length - 1].startTime; })
      .observe({ type: 'largest-contentful-paint', buffered: true });
  });
  await page.goto(base + path, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(12000);
  const r = await page.evaluate(() => ({ cls: window.__cls, lcp: window.__lcp,
    srcset: document.querySelectorAll('img[srcset]').length, imgs: document.images.length }));
  await ctx.close();
  return { ...r, imgKB: Math.round(imgBytes / 1024), imgCount };
}

const browser = await chromium.launch();
for (const vp of Object.keys(VIEWPORTS)) {
  for (const path of PAGES) {
    for (const [name, base] of [['live', LIVE], ['new ', LOCAL]]) {
      try {
        const m = await measure(browser, base, path, vp);
        console.log(`${vp.padEnd(7)} ${path.padEnd(17)} ${name}  CLS ${m.cls.toFixed(3)}  LCP ${Math.round(m.lcp)}ms  images ${m.imgCount} = ${m.imgKB}KB  srcset ${m.srcset}/${m.imgs}`);
      } catch (e) { console.log(`${vp} ${path} ${name} ERR ${e.message.slice(0, 100)}`); }
    }
  }
}
await browser.close();
