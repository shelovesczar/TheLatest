// Social accounts behind the Social Media section, one feed per account.
//
// Every feed is a real account on its platform, so a post labeled "Instagram"
// is an Instagram post. X, Instagram, TikTok and Facebook come through RSS.app
// (those platforms have no public feeds; the feeds live in the RSS.app
// account). RSS.app no longer creates new X feeds; existing ones still work.
// Bluesky publishes a free public RSS feed for every account at
// https://bsky.app/profile/<handle>/rss, so those need no account at all.
//
// Each feed belongs to one category. Category pages show their own feeds;
// the homepage takes a little from every category and platform. To add an
// account, add a line here with its platform, outlet name, category and feed
// URL. Extra feeds can also come from the SOCIAL_RSS_FEEDS environment
// variable (a JSON array of the same objects).

// Site categories → the feed categories they draw from.
const CATEGORY_FEEDS = {
  politics: ["politics", "news"],
  news: ["news", "politics"],
  "top-stories": ["news", "politics"],
  business: ["business"],
  tech: ["tech"],
  technology: ["tech"],
  "business-tech": ["business", "tech"],
  sports: ["sports"],
  entertainment: ["entertainment"],
  lifestyle: ["lifestyle"],
  culture: ["culture"],
};

// Words a search or topic page is matched against, per feed category.
const CATEGORY_TAGS = {
  politics: ["politics", "election", "congress", "senate", "white house", "policy", "campaign", "trump"],
  news: ["news", "breaking", "world", "us", "politics"],
  business: ["business", "markets", "economy", "stocks", "finance", "money"],
  tech: ["tech", "technology", "ai", "science", "space", "startups", "apps", "gadgets"],
  sports: ["sports", "nfl", "nba", "mlb", "nhl", "soccer", "football", "basketball", "baseball"],
  entertainment: ["entertainment", "movies", "tv", "hollywood", "music", "celebrities", "awards"],
  lifestyle: ["lifestyle", "food", "cooking", "travel", "health", "wellness", "fashion", "style"],
  culture: ["culture", "arts", "books", "literature", "ideas", "society", "art"],
};

const socialFeeds = [
    // X (via RSS.app)
    { platform: "X", source: "Reuters", category: "news", url: "https://rss.app/feeds/WaxFzJ1PIpMGDNSf.xml" },
    { platform: "X", source: "CNN", category: "news", url: "https://rss.app/feeds/WKZX4WvcmZysO2fE.xml" },
    { platform: "X", source: "CBS News", category: "news", url: "https://rss.app/feeds/hkhLSj44JkbNEQuT.xml" },
    { platform: "X", source: "Los Angeles Times", category: "news", url: "https://rss.app/feeds/CCB8DHO9j6gdi3m1.xml" },
    { platform: "X", source: "Al Jazeera English", category: "news", url: "https://rss.app/feeds/9wu6A6s1B6AfFkJj.xml" },
    { platform: "X", source: "CNBC", category: "business", url: "https://rss.app/feeds/KJOrQ3BWP4NET0mH.xml" },
    { platform: "X", source: "ESPN", category: "sports", url: "https://rss.app/feeds/2rxXh585t8CkVggx.xml" },
    { platform: "X", source: "Variety", category: "entertainment", url: "https://rss.app/feeds/M7TEY7qH6mMQu2kx.xml" },
    { platform: "X", source: "The Hollywood Reporter", category: "entertainment", url: "https://rss.app/feeds/GPBk9YEjVdT5mJFw.xml" },

    // Instagram (via RSS.app)
    { platform: "Instagram", source: "The New York Times", category: "news", url: "https://rss.app/feeds/ilowgNb99IYeba0b.xml" },
    { platform: "Instagram", source: "CNN", category: "news", url: "https://rss.app/feeds/PbeuRfYUvcbs6dkr.xml" },
    { platform: "Instagram", source: "NBC News", category: "news", url: "https://rss.app/feeds/x4IoT5tIZyr6b4A7.xml" },
    { platform: "Instagram", source: "CBS News", category: "news", url: "https://rss.app/feeds/8671k5nmepOn1QVm.xml" },
    { platform: "Instagram", source: "Reuters", category: "news", url: "https://rss.app/feeds/6LHirjBhXXuOhQaA.xml" },
    { platform: "Instagram", source: "Los Angeles Times", category: "news", url: "https://rss.app/feeds/lZ4TnWjDN1eB5Wae.xml" },
    { platform: "Instagram", source: "Al Jazeera English", category: "news", url: "https://rss.app/feeds/V6DaFnSEXbQRLdyS.xml" },
    { platform: "Instagram", source: "The Guardian", category: "news", url: "https://rss.app/feeds/xrDd8vH3F0pmTKDl.xml" },
    { platform: "Instagram", source: "The Wall Street Journal", category: "business", url: "https://rss.app/feeds/NsP3dxPtHEP6Zp9m.xml" },
    { platform: "Instagram", source: "CNN Business", category: "business", url: "https://rss.app/feeds/tlxpsQ2v9Xc55PUk.xml" },
    { platform: "Instagram", source: "Bloomberg", category: "business", url: "https://rss.app/feeds/MsdexNOtgyRlg08a.xml" },
    { platform: "Instagram", source: "NASA", category: "tech", url: "https://rss.app/feeds/5FzZyXn6cuCjsjNg.xml" },
    { platform: "Instagram", source: "National Geographic", category: "lifestyle", url: "https://rss.app/feeds/tB1JJD6XlhewPCLC.xml" },
    { platform: "Instagram", source: "Variety", category: "entertainment", url: "https://rss.app/feeds/xbY47drqOOXO7WYl.xml" },
    { platform: "Instagram", source: "The Hollywood Reporter", category: "entertainment", url: "https://rss.app/feeds/Xg8DMibCeJAjiJno.xml" },
    { platform: "Instagram", source: "ESPN", category: "sports", url: "https://rss.app/feeds/ZWev5pwauUqMSfI8.xml" },
    { platform: "Instagram", source: "FOX Sports", category: "sports", url: "https://rss.app/feeds/smvSoY2FWEsvLZQ4.xml" },
    { platform: "Instagram", source: "Sports Illustrated", category: "sports", url: "https://rss.app/feeds/yLSPtZxrZY1eHmdp.xml" },

    // TikTok (via RSS.app)
    { platform: "TikTok", source: "The Washington Post", category: "politics", url: "https://rss.app/feeds/3fsmUg4rXlIRpxrZ.xml" },

    { platform: "TikTok", source: "NBC News", category: "news", url: "https://rss.app/feeds/J2o3JFwgqthLTTdx.xml" },
    { platform: "TikTok", source: "CNBC", category: "business", url: "https://rss.app/feeds/ngpXaram0Bhm84yc.xml" },
    { platform: "TikTok", source: "The Verge", category: "tech", url: "https://rss.app/feeds/TJWjoZl8zHmoFg0j.xml" },
    { platform: "TikTok", source: "ESPN", category: "sports", url: "https://rss.app/feeds/XVpHlgdKymNfkJ8U.xml" },
    { platform: "TikTok", source: "Billboard", category: "entertainment", url: "https://rss.app/feeds/ljNxeP6dPd5h0Rdx.xml" },

    // Facebook (via RSS.app)
    { platform: "Facebook", source: "NBC News", category: "news", url: "https://rss.app/feeds/25e3q0Ed0Qbdarlx.xml" },
    { platform: "Facebook", source: "CBS News", category: "news", url: "https://rss.app/feeds/OdY4Pf2V21iAdsy9.xml" },
    { platform: "Facebook", source: "CNBC", category: "business", url: "https://rss.app/feeds/J30Ibdlc9tBrnW6B.xml" },
    { platform: "Facebook", source: "TechCrunch", category: "tech", url: "https://rss.app/feeds/KgthPZDoRmuDQahd.xml" },
    { platform: "Facebook", source: "ESPN", category: "sports", url: "https://rss.app/feeds/wlTutygKYJMLT8HF.xml" },
    { platform: "Facebook", source: "Variety", category: "entertainment", url: "https://rss.app/feeds/SBulHVOMZjCjpJc3.xml" },
    { platform: "Facebook", source: "Food Network", category: "lifestyle", url: "https://rss.app/feeds/vflkid0srQ0iDGzT.xml" },
    { platform: "Facebook", source: "The New Yorker", category: "culture", url: "https://rss.app/feeds/iV11Go7EJRpC2Rh8.xml" },
    // Bluesky (public RSS, no account needed)
    { platform: "Bluesky", source: "Politico", category: "politics", url: "https://bsky.app/profile/politico.com/rss" },
    { platform: "Bluesky", source: "The Hill", category: "politics", url: "https://bsky.app/profile/thehill.com/rss" },
    { platform: "Bluesky", source: "Axios", category: "politics", url: "https://bsky.app/profile/axios.com/rss" },
    { platform: "Bluesky", source: "ProPublica", category: "politics", url: "https://bsky.app/profile/propublica.org/rss" },
    { platform: "Bluesky", source: "AP News", category: "news", url: "https://bsky.app/profile/apnews.com/rss" },
    { platform: "Bluesky", source: "NPR", category: "news", url: "https://bsky.app/profile/npr.org/rss" },
    { platform: "Bluesky", source: "The New York Times", category: "news", url: "https://bsky.app/profile/nytimes.com/rss" },
    { platform: "Bluesky", source: "The Washington Post", category: "news", url: "https://bsky.app/profile/washingtonpost.com/rss" },
    { platform: "Bluesky", source: "Reuters", category: "news", url: "https://bsky.app/profile/reuters.com/rss" },
    { platform: "Bluesky", source: "NBC News", category: "news", url: "https://bsky.app/profile/nbcnews.com/rss" },
    { platform: "Bluesky", source: "The Guardian", category: "news", url: "https://bsky.app/profile/theguardian.com/rss" },
    { platform: "Bluesky", source: "The Wall Street Journal", category: "business", url: "https://bsky.app/profile/wsj.com/rss" },
    { platform: "Bluesky", source: "Bloomberg", category: "business", url: "https://bsky.app/profile/bloomberg.com/rss" },
    { platform: "Bluesky", source: "CNBC", category: "business", url: "https://bsky.app/profile/cnbc.com/rss" },
    { platform: "Bluesky", source: "The Economist", category: "business", url: "https://bsky.app/profile/economist.com/rss" },
    { platform: "Bluesky", source: "Fortune", category: "business", url: "https://bsky.app/profile/fortune.com/rss" },
    { platform: "Bluesky", source: "Business Insider", category: "business", url: "https://bsky.app/profile/businessinsider.com/rss" },
    { platform: "Bluesky", source: "Marketplace", category: "business", url: "https://bsky.app/profile/marketplace.org/rss" },
    { platform: "Bluesky", source: "The Verge", category: "tech", url: "https://bsky.app/profile/theverge.com/rss" },
    { platform: "Bluesky", source: "TechCrunch", category: "tech", url: "https://bsky.app/profile/techcrunch.com/rss" },
    { platform: "Bluesky", source: "WIRED", category: "tech", url: "https://bsky.app/profile/wired.com/rss" },
    { platform: "Bluesky", source: "Ars Technica", category: "tech", url: "https://bsky.app/profile/arstechnica.com/rss" },
    { platform: "Bluesky", source: "Engadget", category: "tech", url: "https://bsky.app/profile/engadget.com/rss" },
    { platform: "Bluesky", source: "MIT Technology Review", category: "tech", url: "https://bsky.app/profile/technologyreview.com/rss" },
    { platform: "Bluesky", source: "404 Media", category: "tech", url: "https://bsky.app/profile/404media.co/rss" },
    { platform: "Bluesky", source: "The Athletic", category: "sports", url: "https://bsky.app/profile/theathletic.com/rss" },
    { platform: "Bluesky", source: "Defector", category: "sports", url: "https://bsky.app/profile/defector.com/rss" },
    { platform: "Bluesky", source: "NBA", category: "sports", url: "https://bsky.app/profile/nba.com/rss" },
    { platform: "Bluesky", source: "The Hollywood Reporter", category: "entertainment", url: "https://bsky.app/profile/thr.com/rss" },
    { platform: "Bluesky", source: "Deadline", category: "entertainment", url: "https://bsky.app/profile/deadline.com/rss" },
    { platform: "Bluesky", source: "Vulture", category: "entertainment", url: "https://bsky.app/profile/vulture.com/rss" },
    { platform: "Bluesky", source: "Entertainment Weekly", category: "entertainment", url: "https://bsky.app/profile/ew.com/rss" },
    { platform: "Bluesky", source: "Billboard", category: "entertainment", url: "https://bsky.app/profile/billboard.com/rss" },
    { platform: "Bluesky", source: "Rolling Stone", category: "entertainment", url: "https://bsky.app/profile/rollingstone.com/rss" },
    { platform: "Bluesky", source: "The A.V. Club", category: "entertainment", url: "https://bsky.app/profile/avclub.com/rss" },
    { platform: "Bluesky", source: "EatingWell", category: "lifestyle", url: "https://bsky.app/profile/eatingwell.com/rss" },
    { platform: "Bluesky", source: "Food & Wine", category: "lifestyle", url: "https://bsky.app/profile/foodandwine.com/rss" },
    { platform: "Bluesky", source: "The Cut", category: "lifestyle", url: "https://bsky.app/profile/thecut.com/rss" },
    { platform: "Bluesky", source: "Grub Street", category: "lifestyle", url: "https://bsky.app/profile/grubstreet.com/rss" },
    { platform: "Bluesky", source: "The New Yorker", category: "culture", url: "https://bsky.app/profile/newyorker.com/rss" },
    { platform: "Bluesky", source: "The Atlantic", category: "culture", url: "https://bsky.app/profile/theatlantic.com/rss" },
    { platform: "Bluesky", source: "The New York Review of Books", category: "culture", url: "https://bsky.app/profile/nybooks.com/rss" },
    { platform: "Bluesky", source: "Hyperallergic", category: "culture", url: "https://bsky.app/profile/hyperallergic.com/rss" },
    { platform: "Bluesky", source: "Artforum", category: "culture", url: "https://bsky.app/profile/artforum.com/rss" },
];

// Accounts curated for a specific menu page (section-sources.json, e.g. NBA
// reporters for Basketball). Each is tagged with the sections it belongs to;
// a sub-page shows its own accounts' posts first, then posts from its
// category's accounts that mention the topic. An account already listed above
// just gains the section tag.
const { listSections } = require("./section-config.cjs");

// Section base catalogs → the social categories above.
const SOCIAL_CATEGORY_FOR_BASE = {
  news: "news",
  politics: "politics",
  tech: "tech",
  business: "business",
  sports: "sports",
  entertainment: "entertainment",
  lifestyle: "lifestyle",
  culture: "culture",
};

const withSectionFeeds = (feeds = []) => {
  const byUrl = new Map(feeds.map((feed) => [feed.url, { ...feed, sections: [...(feed.sections || [])] }]));
  listSections().forEach((section) => {
    const category = SOCIAL_CATEGORY_FOR_BASE[section.baseKey] || "news";
    (section.sources?.social || []).forEach((entry) => {
      if (!entry?.url) return;
      const existing = byUrl.get(entry.url);
      if (existing) {
        if (!existing.sections.includes(section.slug)) existing.sections.push(section.slug);
        return;
      }
      byUrl.set(entry.url, {
        platform: entry.platform || "Bluesky",
        source: entry.source,
        category,
        url: entry.url,
        sections: [section.slug],
        ...(entry.lean ? { lean: entry.lean } : {}),
      });
    });
  });
  return [...byUrl.values()];
};

module.exports = {
  CATEGORY_FEEDS,
  CATEGORY_TAGS,
  SOCIAL_CATEGORY_FOR_BASE,
  socialFeeds: withSectionFeeds(socialFeeds).map((feed) => ({
    ...feed,
    tags: CATEGORY_TAGS[feed.category] || [],
  })),
};
