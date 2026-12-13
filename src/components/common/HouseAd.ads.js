import savesTimeSvg from "../../assets/ads/the-latest-ad-1-saves-time.svg?raw";
import flowSvg from "../../assets/ads/the-latest-ad-2-flow.svg?raw";
import allAnglesSvg from "../../assets/ads/the-latest-ad-3-all-angles.svg?raw";
import heardSvg from "../../assets/ads/the-latest-ad-4-heard.svg?raw";
import followSvg from "../../assets/ads/the-latest-ad-5-follow.svg?raw";
import savedSvg from "../../assets/ads/the-latest-ad-6-saved.svg?raw";
import socialSvg from "../../assets/ads/the-latest-ad-7-social.svg?raw";
import sportsSvg from "../../assets/ads/the-latest-ad-8-sports.svg?raw";

// First-party promos for The Latest. The SVG files in src/assets/ads are the
// source of truth: they are inlined (not <img>) so their CSS animations run and
// the whole banner can sit inside a router link.
// Phones (<=640px) get a stacked layout instead of the full banner, which would
// scale down to unreadable text: mobileWidth crops the 970x90 artwork to the
// wordmark + tagline, and a full-width bar below shows `cta` in the mobileCta
// colours (matching the banner's own CTA button).
export const HOUSE_ADS = [
  {
    id: "saves-time",
    to: "/news",
    label: "THE LATEST saves you time. Get caught up.",
    svg: savesTimeSvg,
    mobileWidth: 520,
    cta: "GET CAUGHT UP",
    mobileCta: { bg: "#ffffff", fg: "#1d2d50" },
  },
  {
    // Port of the "Animated flow into one story" design (Flow.dc.html).
    // Its mobile crop stops after the tagline, before the flow diagram.
    id: "flow",
    to: "/compass",
    label: "THE LATEST shows the same story from all angles. Compare now.",
    svg: flowSvg,
    mobileWidth: 460,
    cta: "COMPARE NOW",
    mobileCta: { bg: "#1d2d50", fg: "#ffffff" },
  },
  {
    id: "all-angles",
    to: "/compass",
    label: "THE LATEST shows the same story from all angles. Compare now.",
    svg: allAnglesSvg,
    mobileWidth: 515,
    cta: "COMPARE NOW",
    mobileCta: { bg: "#1d2d50", fg: "#ffffff" },
  },
  {
    id: "heard",
    to: "/podcasts",
    label: "Heard THE LATEST? Read, watch, listen. Tune in.",
    svg: heardSvg,
    mobileWidth: 620,
    cta: "TUNE IN",
    mobileCta: { bg: "#ffffff", fg: "#1d2d50" },
  },
  // Flow-style promos (Montserrat, 1940x180 art scaled to 970x90), one per site feature.
  // mobileWidth crops each to the wordmark + tagline.
  {
    id: "follow",
    to: "/following",
    label: "THE LATEST curates what you follow. Start following.",
    svg: followSvg,
    mobileWidth: 381,
    cta: "START FOLLOWING",
    mobileCta: { bg: "#1d2d50", fg: "#ffffff" },
  },
  {
    id: "saved",
    to: "/saved",
    label: "THE LATEST keeps every story you save. See saved.",
    svg: savedSvg,
    mobileWidth: 423,
    cta: "SEE SAVED",
    mobileCta: { bg: "#ffffff", fg: "#1d2d50" },
  },
  {
    id: "social",
    to: "/social",
    label: "THE LATEST tracks what's trending on social. See trending.",
    svg: socialSvg,
    mobileWidth: 432,
    cta: "SEE TRENDING",
    mobileCta: { bg: "#1d2d50", fg: "#ffffff" },
  },
  {
    id: "sports",
    to: "/sports",
    label: "THE LATEST puts your teams front and center. Pick your teams.",
    svg: sportsSvg,
    mobileWidth: 416,
    cta: "PICK YOUR TEAMS",
    mobileCta: { bg: "#ffffff", fg: "#1d2d50" },
  },
];

const HOUSE_ADS_BY_ID = Object.fromEntries(HOUSE_ADS.map((ad) => [ad.id, ad]));

// Placements pick a fixed promo by id; unknown or missing ids fall back to the first.
export const getHouseAd = (id) => HOUSE_ADS_BY_ID[id] || HOUSE_ADS[0];
