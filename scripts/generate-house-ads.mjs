#!/usr/bin/env node
/* global document -- used inside page.evaluate callbacks, which run in the browser */
/**
 * Generates the Flow-style house ads in src/assets/ads.
 *
 *   npm run ads:generate            # regenerate every ad below
 *   npm run ads:generate -- follow  # regenerate only the ads with these ids
 *
 * Every ad shares one layout, ported from the "Animated flow into one story" design
 * (Flow.dc.html): art is drawn at 1940x180 design pixels and scaled by 0.5 into the
 * 970x90 slot. Frame, wordmark, two-line tagline and CTA button are fixed; each ad
 * supplies its theme, copy, CSS animations and the illustration between tagline and CTA.
 *
 * Text is set in Montserrat, so widths are measured in headless Chromium (Playwright)
 * with the real font loaded. The CTA is sized to its label and right-aligned, and the
 * illustration is centered in the space that is left.
 *
 * To add an ad:
 *   1. Add an entry to ADS (copy one of the existing ones):
 *      - id / file: the house-ad id and the SVG file name in src/assets/ads
 *      - theme:     "light" or "dark" (see THEMES)
 *      - l1 / l2:   the two tagline lines after the THE LATEST wordmark (keep each under
 *                   about 22 characters: the run warns when a line crowds the illustration)
 *      - cta:       button label, in capitals
 *      - W:         illustration width in design px (about 500-540 fits)
 *      - css:       its animations. Prefix every class and keyframe name (ad9-...):
 *                   the SVGs are inlined into one page and share one CSS scope. Include
 *                   a prefers-reduced-motion block that stops them.
 *      - art(m):    SVG markup for the illustration, in local coordinates (0..W wide,
 *                   0..172 tall, vertical center 86). m holds text widths, see MEASURE.
 *   2. Run the script. It writes the SVG, prints the mobileWidth to use and saves a
 *      preview PNG of every generated ad.
 *   3. Register it in src/components/common/HouseAd.ads.js (id, to, label, svg import, cta,
 *      mobileCta colours from its theme,
 *      mobileWidth), then pin it to a placement with <AdBreak houseAd="..." />.
 *
 * The site loads Montserrat 700/800/900 in index.html; without it the ads fall back
 * to Arial.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "src", "assets", "ads");
const PREVIEW = path.join(tmpdir(), "the-latest-house-ads-preview.png");
const FONT_CSS =
  "https://fonts.googleapis.com/css2?family=Montserrat:wght@700;800;900&display=swap";

const THEMES = {
  light: { bg: "#f2f6fd", frame: "#1d2d50", theBg: "#1d2d50", theFg: "#ffffff", l1: "#1d2d50", l2: "#3d78bd", ctaBg: "#1d2d50", ctaFg: "#ffffff" },
  dark: { bg: "#1d2d50", frame: "#3d78bd", theBg: "#f2f6fd", theFg: "#1d2d50", l1: "#ffffff", l2: "#9fc3ec", ctaBg: "#ffffff", ctaFg: "#1d2d50" },
};

// Text widths the illustrations need for centering, exposed to art() as m[key].
const MEASURE = {
  myteams: ["MY TEAMS", "font-weight:700;font-size:13px;letter-spacing:3px"],
  "chip:X": ["X", "font-weight:800;font-size:14px;letter-spacing:2px"],
  "chip:INSTAGRAM": ["INSTAGRAM", "font-weight:800;font-size:14px;letter-spacing:2px"],
  "chip:TIKTOK": ["TIKTOK", "font-weight:800;font-size:14px;letter-spacing:2px"],
  "chip:REDDIT": ["REDDIT", "font-weight:800;font-size:14px;letter-spacing:2px"],
};

const starPath = (cx, cy, R, r) => {
  let d = "";
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r : R;
    d += (i ? "L" : "M") + (cx + rr * Math.cos(a)).toFixed(2) + " " + (cy + rr * Math.sin(a)).toFixed(2) + " ";
  }
  return d + "Z";
};

const ADS = [
  {
    id: "follow",
    file: "the-latest-ad-5-follow.svg",
    theme: "light",
    l1: "curates what",
    l2: "you follow.",
    cta: "START FOLLOWING",
    W: 510,
    css: `.ad5-flow{stroke-dasharray:2 22;animation:ad5-flow 1.1s linear infinite}@keyframes ad5-flow{to{stroke-dashoffset:-48}}
.ad5-check{opacity:0;animation:ad5-check 4.5s ease-in-out infinite}.ad5-check.b{animation-delay:.6s}.ad5-check.c{animation-delay:1.2s}
@keyframes ad5-check{0%,8%{opacity:0}16%,80%{opacity:1}92%,100%{opacity:0}}
.ad5-line{animation:ad5-line 4.5s ease-in-out infinite;fill-opacity:.35}.ad5-line.b{animation-delay:.6s}.ad5-line.c{animation-delay:1.2s}
@keyframes ad5-line{0%,20%{fill-opacity:.35}35%,80%{fill-opacity:1}95%,100%{fill-opacity:.35}}
@media (prefers-reduced-motion: reduce){.ad5-flow,.ad5-check,.ad5-line{animation:none}.ad5-check{opacity:1}.ad5-line{fill-opacity:1}}`,
    art: () => {
      const chips = [["AI", 16, ""], ["ELECTIONS", 68, "b"], ["CLIMATE", 120, "c"]]
        .map(([t, y, k]) => `
      <rect x="0" y="${y}" width="184" height="36" rx="18" fill="#ffffff" stroke="#3d78bd" stroke-width="2.5"/>
      <text x="18" y="${y + 23.5}" font-weight="800" font-size="15" letter-spacing="2" fill="#1d2d50">${t}</text>
      <circle cx="162" cy="${y + 18}" r="12" fill="#3d78bd"/>
      <path d="M156 ${y + 18} H168 M162 ${y + 12} V${y + 24}" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>
      <g class="ad5-check ${k}"><circle cx="162" cy="${y + 18}" r="12" fill="#1d2d50"/>
      <path d="M156 ${y + 18.5} L160.5 ${y + 23} L168.5 ${y + 13.5}" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></g>`)
        .join("");
      const paths = ["M192 34 C 272 34, 282 86, 352 86", "M192 86 L 352 86", "M192 138 C 272 138, 282 86, 352 86"];
      return `<g fill="none" stroke="#3d78bd" stroke-width="7" stroke-linecap="round">${paths.map((d) => `<path d="${d}"/>`).join("")}</g>
      <g fill="none" stroke="#ffffff" stroke-width="3" stroke-linecap="round">${paths.map((d) => `<path class="ad5-flow" d="${d}"/>`).join("")}</g>
      ${chips}
      <rect x="356" y="22" width="154" height="128" rx="10" fill="#ffffff" stroke="#1d2d50" stroke-width="3"/>
      <path d="M356 32 a10 10 0 0 1 10 -10 h134 a10 10 0 0 1 10 10 v24 h-154 z" fill="#1d2d50"/>
      <text x="372" y="45" font-weight="700" font-size="13" letter-spacing="3" fill="#ffffff">YOUR FEED</text>
      <g fill="#3d78bd"><rect class="ad5-line" x="372" y="72" width="122" height="10" rx="5"/><rect class="ad5-line b" x="372" y="96" width="98" height="10" rx="5"/><rect class="ad5-line c" x="372" y="120" width="112" height="10" rx="5"/></g>`;
    },
  },
  {
    id: "saved",
    file: "the-latest-ad-6-saved.svg",
    theme: "dark",
    l1: "keeps every story",
    l2: "you save.",
    cta: "SEE SAVED",
    W: 540,
    css: `.ad6-drop{animation:ad6-drop 3.6s cubic-bezier(.3,1.4,.5,1) infinite}
@keyframes ad6-drop{0%{transform:translateY(-34px);opacity:0}18%{opacity:1}30%,85%{transform:translateY(0);opacity:1}100%{transform:translateY(0);opacity:0}}
.ad6-glow{animation:ad6-glow 3.6s ease-in-out infinite}@keyframes ad6-glow{0%,25%{stroke-opacity:0}35%,85%{stroke-opacity:1}100%{stroke-opacity:0}}
.ad6-caret{animation:ad6-caret 1s steps(1) infinite}@keyframes ad6-caret{50%{opacity:0}}
@media (prefers-reduced-motion: reduce){.ad6-drop,.ad6-glow,.ad6-caret{animation:none}}`,
    art: () => {
      const card = (x, hi) => `<rect x="${x}" y="24" width="108" height="124" rx="8" fill="${hi ? "#f2f6fd" : "#2a4272"}" stroke="#3d78bd" stroke-width="2"/>
      <rect x="${x + 14}" y="40" width="80" height="34" rx="4" fill="${hi ? "#9fc3ec" : "#3d78bd"}" fill-opacity="${hi ? 1 : 0.55}"/>
      <rect x="${x + 14}" y="86" width="78" height="8" rx="4" fill="${hi ? "#1d2d50" : "#9fc3ec"}" fill-opacity="${hi ? 1 : 0.5}"/>
      <rect x="${x + 14}" y="104" width="60" height="8" rx="4" fill="${hi ? "#1d2d50" : "#9fc3ec"}" fill-opacity="${hi ? 1 : 0.5}"/>
      <rect x="${x + 14}" y="122" width="70" height="8" rx="4" fill="${hi ? "#1d2d50" : "#9fc3ec"}" fill-opacity="${hi ? 1 : 0.5}"/>`;
      return `${card(0)}${card(248)}${card(124, true)}
      <rect class="ad6-glow" x="120" y="20" width="116" height="132" rx="11" fill="none" stroke="#9fc3ec" stroke-width="3"/>
      <g class="ad6-drop"><path d="M196 14 H222 V52 L209 41 L196 52 Z" fill="#3d78bd" stroke="#f2f6fd" stroke-width="2.5" stroke-linejoin="round"/></g>
      <rect x="384" y="66" width="156" height="40" rx="20" fill="none" stroke="#9fc3ec" stroke-width="2.5"/>
      <circle cx="406" cy="84" r="7" fill="none" stroke="#ffffff" stroke-width="2.6"/><path d="M411 89 L416 94" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>
      <text x="426" y="91" font-weight="700" font-size="13" letter-spacing="2" fill="#ffffff">ARCHIVE</text>
      <rect class="ad6-caret" x="510" y="76" width="2.5" height="18" fill="#9fc3ec"/>`;
    },
  },
  {
    id: "social",
    file: "the-latest-ad-7-social.svg",
    theme: "light",
    l1: "tracks what's",
    l2: "trending on social.",
    cta: "SEE TRENDING",
    W: 540,
    css: `.ad7-trend{stroke-dasharray:1 1;animation:ad7-draw 3.4s ease-out infinite}
@keyframes ad7-draw{0%{stroke-dashoffset:1}55%,100%{stroke-dashoffset:0}}
.ad7-dot{transform-box:fill-box;transform-origin:center;animation:ad7-dot 3.4s ease-out infinite}
@keyframes ad7-dot{0%,50%{transform:scale(0)}60%{transform:scale(1.3)}70%,90%{transform:scale(1)}100%{transform:scale(0)}}
.ad7-chip{animation:ad7-chip 3.4s ease-in-out infinite}.ad7-chip.b{animation-delay:.25s}.ad7-chip.c{animation-delay:.5s}.ad7-chip.d{animation-delay:.75s}
@keyframes ad7-chip{0%,100%{fill:#1d2d50}15%{fill:#3d78bd}30%{fill:#1d2d50}}
@media (prefers-reduced-motion: reduce){.ad7-trend,.ad7-dot,.ad7-chip{animation:none}}`,
    art: (m) => {
      // Platform names as plain text labels; no logos.
      const chips = [["X", 0, 40, ""], ["INSTAGRAM", 150, 40, "b"], ["TIKTOK", 0, 96, "c"], ["REDDIT", 150, 96, "d"]]
        .map(([t, x, y, k]) => `
      <rect class="ad7-chip ${k}" x="${x}" y="${y}" width="140" height="36" rx="18" fill="#1d2d50"/>
      <text x="${(x + 70 - m["chip:" + t] / 2 + 1).toFixed(2)}" y="${y + 23.5}" font-weight="800" font-size="14" letter-spacing="2" fill="#ffffff">${t}</text>`)
        .join("");
      return `${chips}
      <path d="M320 146 H540" stroke="#b9c9e2" stroke-width="2"/>
      <text x="320" y="30" font-weight="700" font-size="13" letter-spacing="3" fill="#1d2d50">TRENDING</text>
      <path class="ad7-trend" pathLength="1" d="M324 132 L360 114 L394 122 L430 92 L464 100 L498 64 L526 46" fill="none" stroke="#3d78bd" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
      <g class="ad7-dot"><circle cx="526" cy="46" r="11" fill="#1d2d50"/><path d="M521 49 L526 42 L531 49" fill="none" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>`;
    },
  },
  {
    id: "sports",
    file: "the-latest-ad-8-sports.svg",
    theme: "dark",
    l1: "puts your teams",
    l2: "front and center.",
    cta: "PICK YOUR TEAMS",
    W: 520,
    css: `.ad8-x{animation:ad8-x 2.6s ease-in-out infinite alternate}@keyframes ad8-x{from{transform:translateX(0)}to{transform:translateX(270px)}}
.ad8-y{animation:ad8-y 1.3s ease-in-out infinite alternate}@keyframes ad8-y{from{transform:translateY(24px)}to{transform:translateY(-24px)}}
.ad8-star{transform-box:fill-box;transform-origin:center;animation:ad8-star 2.2s ease-in-out infinite}@keyframes ad8-star{0%,100%{transform:scale(1)}50%{transform:scale(1.1)}}
@media (prefers-reduced-motion: reduce){.ad8-x,.ad8-y,.ad8-star{animation:none}}`,
    art: (m) => `<rect x="0" y="22" width="340" height="128" rx="12" fill="#23375f" stroke="#9fc3ec" stroke-width="3"/>
      <g fill="none" stroke="#9fc3ec" stroke-width="2.5" stroke-opacity=".7"><path d="M170 22 V150"/><circle cx="170" cy="86" r="26"/>
      <path d="M0 56 H30 V116 H0"/><path d="M340 56 H310 V116 H340"/></g>
      <g class="ad8-x"><g class="ad8-y"><circle cx="35" cy="86" r="11" fill="#ffffff"/><circle cx="35" cy="86" r="4" fill="#3d78bd"/></g></g>
      <g class="ad8-star"><circle cx="446" cy="72" r="38" fill="#3d78bd"/><path d="${starPath(446, 72, 22, 9.5)}" fill="#ffffff"/></g>
      <text x="${(446 - m.myteams / 2 + 1.5).toFixed(2)}" y="142" font-weight="700" font-size="13" letter-spacing="3" fill="#ffffff">MY TEAMS</text>`,
  },
];

const escapeText = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/'/g, "&#39;");

// Fixed layout, in design px (measured from Flow.dc.html).
const TAG_X = 469.48; // tagline start
const ART_MIN_X = 941; // illustration never starts left of this
const CTA_RIGHT = 1900; // CTA right edge

const buildSvg = (ad, widths) => {
  const t = THEMES[ad.theme];
  const ctaW = 26 + widths.cta + 12 + 26 + 26; // padding, label, gap, arrow, padding
  const ctaX = CTA_RIGHT - ctaW;
  const tagEnd = TAG_X + Math.max(widths.l1, widths.l2);
  const lo = Math.max(ART_MIN_X, tagEnd + 60);
  const hi = ctaX - 40;
  const artX = lo + Math.max(0, (hi - lo - ad.W) / 2);
  const ax = ctaX + 26 + widths.cta + 12; // arrow box left (26x18, centered on y 86)

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="970" height="90" viewBox="0 0 970 90" role="img" aria-label="${escapeText(`THE LATEST ${ad.l1} ${ad.l2}`)}">
  <!-- Flow-style house ad: drawn at 1940x180 design pixels and scaled by 0.5.
       Generated by scripts/generate-house-ads.mjs; edit the spec there, not this file. -->
  <style>
    ${ad.css.split("\n").join("\n    ")}
  </style>
  <g transform="scale(0.5)" font-family="Montserrat, Arial, sans-serif">
    <rect width="1940" height="180" fill="${t.bg}"/>
    <rect width="16" height="180" fill="${t.frame}"/>
    <rect y="172" width="1940" height="8" fill="${t.frame}"/>
    <g font-weight="900" font-size="54" letter-spacing="-1">
      <rect x="60" y="48" width="140.08" height="76" fill="${t.theBg}"/>
      <rect x="200.08" y="48" width="239.41" height="76" fill="#3d78bd"/>
      <text x="74" y="105" fill="${t.theFg}">THE</text>
      <text x="214.08" y="105" fill="#ffffff">LATEST</text>
    </g>
    <g font-weight="800" font-size="34">
      <text x="${TAG_X}" y="76" fill="${t.l1}">${escapeText(ad.l1)}</text>
      <text x="${TAG_X}" y="120" fill="${t.l2}">${escapeText(ad.l2)}</text>
    </g>
    <g transform="translate(${artX.toFixed(2)} 0)">${ad.art(widths.m)}
    </g>
    <rect x="${ctaX.toFixed(2)}" y="51" width="${ctaW.toFixed(2)}" height="70" fill="${t.ctaBg}"/>
    <text x="${(ctaX + 26).toFixed(2)}" y="93.5" font-weight="800" font-size="22" letter-spacing="2" fill="${t.ctaFg}">${escapeText(ad.cta)}</text>
    <path d="M${(ax + 2).toFixed(2)} 86 H${(ax + 22).toFixed(2)} M${(ax + 15).toFixed(2)} 79 L${(ax + 23).toFixed(2)} 86 L${(ax + 15).toFixed(2)} 93" fill="none" stroke="${t.ctaFg}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
</svg>
`;

  const warnings = [];
  if (tagEnd + 60 > ART_MIN_X + 40) warnings.push("tagline is long and pushes the illustration right");
  if (lo + ad.W > hi) warnings.push(`illustration (W=${ad.W}) overlaps the CTA by ${Math.ceil(lo + ad.W - hi)}px`);

  return { svg, mobileWidth: Math.ceil((tagEnd + 55) / 2), warnings };
};

const loadPlaywright = async () => {
  try {
    return await import("playwright");
  } catch {
    console.error("Playwright is missing. Run `npm install`, then `npx playwright install chromium` if no browser is installed.");
    process.exit(1);
  }
};

const main = async () => {
  const only = process.argv.slice(2);
  const unknown = only.filter((id) => !ADS.some((ad) => ad.id === id));
  if (unknown.length) {
    console.error(`Unknown ad id(s): ${unknown.join(", ")}. Known: ${ADS.map((ad) => ad.id).join(", ")}`);
    process.exit(1);
  }
  const ads = only.length ? ADS.filter((ad) => only.includes(ad.id)) : ADS;

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`<link href="${FONT_CSS}" rel="stylesheet"><body style="font-family:Montserrat">x</body>`);
    await page.evaluate(() =>
      Promise.all(["800 34px Montserrat", "700 13px Montserrat", "800 22px Montserrat", "800 14px Montserrat", "900 54px Montserrat"].map((f) => document.fonts.load(f))),
    );
    if (!(await page.evaluate(() => document.fonts.check("800 34px Montserrat")))) {
      throw new Error("Montserrat did not load from Google Fonts; widths would be wrong. Check the network connection.");
    }

    const measure = (text, css) =>
      page.evaluate(([value, style]) => {
        const span = document.createElement("span");
        span.style.cssText = `font-family:Montserrat;white-space:pre;${style}`;
        span.textContent = value;
        document.body.appendChild(span);
        const width = span.getBoundingClientRect().width;
        span.remove();
        return width;
      }, [text, css]);

    const m = {};
    for (const [key, [text, css]] of Object.entries(MEASURE)) m[key] = await measure(text, css);

    mkdirSync(OUT_DIR, { recursive: true });
    for (const ad of ads) {
      const widths = {
        l1: await measure(ad.l1, "font-weight:800;font-size:34px"),
        l2: await measure(ad.l2, "font-weight:800;font-size:34px"),
        cta: await measure(ad.cta, "font-weight:800;font-size:22px;letter-spacing:2px"),
        m,
      };
      const { svg, mobileWidth, warnings } = buildSvg(ad, widths);
      writeFileSync(path.join(OUT_DIR, ad.file), svg);
      console.log(`${ad.id.padEnd(8)} src/assets/ads/${ad.file}  mobileWidth: ${mobileWidth}`);
      for (const warning of warnings) console.warn(`  ! ${warning}`);
    }

    // Preview sheet at 2x, animations paused partway through so moving parts show.
    const sheet = ads
      .map((ad) => readFileSync(path.join(OUT_DIR, ad.file), "utf8").replace('width="970" height="90"', 'width="1940" height="180"'))
      .join('<div style="height:16px"></div>');
    await page.setViewportSize({ width: 1960, height: 400 });
    await page.setContent(
      `<link href="${FONT_CSS}" rel="stylesheet"><style>body{margin:10px;background:#ddd}*{animation-delay:-1.9s!important;animation-play-state:paused!important}</style>${sheet}`,
    );
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
    await page.screenshot({ path: PREVIEW, fullPage: true });
    console.log(`\nPreview: ${PREVIEW}`);
  } finally {
    await browser.close();
  }
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
