// Every page on the site that has the six-part layout (AI summary, headlines,
// opinions, social, videos, podcasts) is a "section": the seven menu
// categories plus each of their sub-pages. This file says, for each one:
//
// - parent:   the section it belongs to. A sub-page draws on its parent's
//             feeds, keeping only items that match its keywords, and borrows
//             the parent's opinions/videos/podcasts when its own run short.
// - baseKey:  the RSS_FEEDS catalog in rss-aggregator-impl.cjs the section's
//             category already uses (news, politics, sports, ...).
// - keywords: words that mark an item as being about this section. Matched as
//             whole words against the title and description.
// - slow:     topics that publish less often keep headlines and opinions for
//             7 days instead of 3.
//
// The curated per-section sources (news, opinions, videos, podcasts, social)
// live in section-sources.json, so editors can add a feed without touching
// code. Each source there was checked to be live, English and on-topic.

const SOURCES = require("./section-sources.json");

const CATEGORY_SECTIONS = [
  { slug: "top-stories", label: "Top Stories", baseKey: "news", keywords: [] },
  { slug: "politics", label: "Politics", baseKey: "politics", keywords: ["politics", "political", "white house", "congress", "senate", "house of representatives", "president", "election", "campaign", "supreme court", "governor", "legislation", "republican", "republicans", "democrat", "democrats", "gop", "administration", "trump", "vote", "voters"] },
  { slug: "tech", label: "Tech", baseKey: "tech", keywords: ["technology", "tech", "software", "hardware", "ai", "artificial intelligence", "startup", "apple", "google", "microsoft", "meta", "amazon", "nvidia", "openai", "smartphone", "app", "apps", "chip", "chips", "cybersecurity", "internet"] },
  { slug: "business", label: "Business", baseKey: "business", keywords: ["business", "economy", "economic", "markets", "stocks", "stock market", "earnings", "ceo", "company", "companies", "merger", "acquisition", "inflation", "federal reserve", "fed", "jobs report", "wall street", "investors", "revenue", "profit", "tariff", "tariffs", "ipo"] },
  { slug: "sports", label: "Sports", baseKey: "sports", keywords: ["nfl", "nba", "mlb", "nhl", "mls", "wnba", "ncaa", "football", "basketball", "baseball", "soccer", "hockey", "tennis", "golf", "olympics", "premier league", "champions league", "playoffs", "super bowl", "world cup", "coach", "quarterback"] },
  { slug: "entertainment", label: "Entertainment", baseKey: "entertainment", keywords: ["movie", "movies", "film", "films", "tv", "television", "series", "streaming", "netflix", "music", "album", "song", "concert", "tour", "celebrity", "actor", "actress", "hollywood", "box office", "oscars", "emmys", "grammys", "trailer", "premiere"] },
  { slug: "lifestyle", label: "Lifestyle", baseKey: "lifestyle", slow: true, keywords: ["health", "wellness", "fitness", "travel", "food", "recipe", "restaurant", "fashion", "style", "home", "garden", "parenting", "family", "cars", "relationships", "sleep", "nutrition"] },
  { slug: "culture", label: "Culture", baseKey: "culture", slow: true, keywords: ["books", "novel", "author", "art", "museum", "exhibition", "theater", "theatre", "poetry", "culture", "literature", "artist", "gallery"] },
];

const TOPIC_SECTIONS = [
  // News
  { slug: "us-news", label: "U.S. News", parent: "top-stories", keywords: ["u.s.", "united states", "american", "americans", "federal", "white house", "congress", "senate", "supreme court", "governor", "nationwide", "fbi", "doj", "pentagon", "washington"] },
  { slug: "world-news", label: "World", parent: "top-stories", keywords: ["world", "international", "global", "ukraine", "russia", "china", "israel", "gaza", "iran", "europe", "european union", "nato", "united nations", "middle east", "africa", "asia", "latin america", "diplomacy", "foreign minister", "prime minister"] },
  { slug: "media-industry", label: "The Media", parent: "top-stories", slow: true, keywords: ["journalism", "journalist", "journalists", "newsroom", "newspaper", "newspapers", "media company", "media industry", "broadcast", "broadcaster", "cable news", "anchor", "press freedom", "publisher", "editor", "podcast industry", "creator economy", "streaming deal", "layoffs at", "cnn", "fox news", "msnbc", "ms now", "new york times", "washington post", "nbc news", "cbs news", "abc news"] },

  // Politics
  { slug: "trump", label: "Trump", parent: "politics", keywords: ["trump", "trump's", "donald trump", "white house", "maga", "mar-a-lago", "vance", "jd vance"] },
  { slug: "congress", label: "Congress", parent: "politics", keywords: ["congress", "congressional", "senate", "senator", "senators", "house of representatives", "house speaker", "speaker johnson", "lawmakers", "legislation", "filibuster", "appropriations", "shutdown", "caucus", "committee", "thune", "schumer", "jeffries", "capitol hill"] },
  { slug: "supreme-court", label: "Supreme Court", parent: "politics", keywords: ["supreme court", "scotus", "justices", "chief justice", "justice thomas", "justice jackson", "justice barrett", "chief justice roberts", "ruling", "oral argument", "oral arguments", "certiorari", "constitutional", "federal judge", "appeals court", "court ruled", "alito", "kavanaugh", "gorsuch", "sotomayor", "kagan"] },
  { slug: "elections", label: "Elections", parent: "politics", keywords: ["election", "elections", "midterm", "midterms", "primary", "primaries", "ballot", "ballots", "voters", "voting", "turnout", "campaign", "candidate", "candidates", "redistricting", "gerrymander", "special election", "runoff", "electoral"] },
  { slug: "polls", label: "Polls", parent: "politics", slow: true, keywords: ["poll", "polls", "polling", "pollster", "survey", "approval rating", "approval", "favorability", "gallup", "pew", "yougov", "quinnipiac", "margin of error", "voters say", "percent of"] },

  // Tech
  { slug: "technology", label: "Tech News", parent: "tech", keywords: ["big tech", "antitrust", "regulation", "regulators", "ftc", "platform", "platforms", "social media", "apple", "google", "meta", "amazon", "microsoft", "tiktok", "privacy", "tech policy", "silicon valley", "layoffs"] },
  { slug: "ai", label: "AI", parent: "tech", keywords: ["ai", "a.i.", "artificial intelligence", "openai", "chatgpt", "anthropic", "claude", "gemini", "llm", "llms", "large language model", "machine learning", "generative", "chatbot", "deepmind", "nvidia", "copilot", "agentic", "ai agents"] },
  { slug: "gadgets", label: "Gadgets", parent: "tech", keywords: ["iphone", "ipad", "pixel", "galaxy", "android", "smartphone", "phone", "laptop", "macbook", "tablet", "headphones", "earbuds", "airpods", "smartwatch", "wearable", "camera", "tv", "gadget", "gadgets", "hands-on", "console"] },
  { slug: "cybersecurity", label: "Cybersecurity", parent: "tech", keywords: ["cybersecurity", "cyber", "hack", "hacked", "hacker", "hackers", "breach", "data breach", "ransomware", "malware", "phishing", "vulnerability", "zero-day", "exploit", "cyberattack", "security flaw", "patch", "infosec", "spyware"] },
  { slug: "gaming", label: "Gaming", parent: "tech", keywords: ["gaming", "video game", "video games", "playstation", "ps5", "xbox", "nintendo", "switch 2", "steam", "esports", "gamer", "gamers", "game studio", "dlc", "rpg"] },

  // Business
  { slug: "economy", label: "Economy", parent: "business", keywords: ["economy", "economic", "economists", "inflation", "cpi", "gdp", "recession", "federal reserve", "fed", "interest rates", "rate cut", "jobs report", "unemployment", "labor market", "consumer spending", "tariff", "tariffs", "trade deficit", "treasury"] },
  { slug: "markets", label: "Markets", parent: "business", keywords: ["stocks", "stock", "stock market", "s&p 500", "dow", "nasdaq", "wall street", "investors", "bonds", "treasury yields", "yields", "oil prices", "gold", "bitcoin", "shares", "rally", "selloff", "futures", "earnings"] },
  { slug: "companies", label: "Companies", parent: "business", keywords: ["company", "companies", "corporate", "earnings", "quarterly", "revenue", "profit", "layoffs", "shares", "retailer", "automaker", "brand", "firm", "startup", "strategy", "chief executive"] },
  { slug: "ceos", label: "CEOs", parent: "business", keywords: ["ceo", "ceos", "chief executive", "executive", "executives", "founder", "chairman", "chair", "leadership", "succession", "steps down", "resigns", "appointed", "board", "c-suite", "boss"] },
  { slug: "deals", label: "Deals", parent: "business", keywords: ["deals", "merger", "mergers", "acquisition", "acquisitions", "acquire", "acquires", "buyout", "takeover", "ipo", "private equity", "venture capital", "funding round", "valuation", "spac", "m&a"] },

  // Sports
  { slug: "football", label: "Football", parent: "sports", keywords: ["nfl", "football", "college football", "quarterback", "touchdown", "super bowl", "cfp", "chiefs", "eagles", "cowboys", "49ers", "bills", "ravens", "packers", "lions", "heisman", "big ten", "wide receiver"] },
  { slug: "soccer", label: "Soccer", parent: "sports", keywords: ["soccer", "premier league", "champions league", "la liga", "serie a", "bundesliga", "mls", "uefa", "fifa", "world cup", "arsenal", "liverpool", "manchester united", "manchester city", "chelsea", "real madrid", "barcelona", "messi", "usmnt", "uswnt", "nwsl"] },
  { slug: "basketball", label: "Basketball", parent: "sports", keywords: ["nba", "wnba", "basketball", "college basketball", "march madness", "lakers", "celtics", "knicks", "warriors", "nuggets", "lebron", "doncic", "jokic", "giannis", "curry", "point guard", "three-pointer", "ncaa tournament"] },
  { slug: "baseball", label: "Baseball", parent: "sports", keywords: ["mlb", "baseball", "world series", "pitcher", "pitching", "home run", "yankees", "dodgers", "mets", "red sox", "cubs", "hot stove", "ohtani", "spring training", "shortstop", "inning"] },
  { slug: "tennis", label: "Tennis", parent: "sports", slow: true, keywords: ["tennis", "atp", "wta", "grand slam", "australian open", "wimbledon", "us open tennis", "french open", "roland garros", "sinner", "alcaraz", "djokovic", "sabalenka", "swiatek", "gauff", "davis cup", "billie jean king cup"] },
  { slug: "golf", label: "Golf", parent: "sports", slow: true, keywords: ["golf", "pga", "pga tour", "liv golf", "lpga", "masters", "ryder cup", "scheffler", "mcilroy", "dechambeau", "koepka", "golfer", "golfers", "birdie", "tour championship", "dp world tour"] },

  // Entertainment
  { slug: "tv", label: "TV", parent: "entertainment", keywords: ["tv", "television", "tv series", "episode", "finale", "showrunner", "sitcom", "drama series", "hbo", "netflix series", "late-night", "late night", "renewed", "canceled", "ratings", "emmys"] },
  { slug: "movies", label: "Movies", parent: "entertainment", keywords: ["movie", "movies", "film", "films", "box office", "director", "trailer", "sequel", "oscars", "oscar", "golden globes", "premiere", "studio", "cinema", "theaters", "marvel", "pixar"] },
  { slug: "music", label: "Music", parent: "entertainment", keywords: ["music", "album", "albums", "song", "songs", "single", "singer", "rapper", "band", "tour", "concert", "grammys", "grammy", "billboard", "chart", "spotify", "festival", "musician"] },
  { slug: "books", label: "Books", parent: "culture", slow: true, keywords: ["book", "books", "novel", "novels", "author", "authors", "writer", "memoir", "publishing", "publisher", "bestseller", "literary", "fiction", "nonfiction", "poetry", "booker", "pulitzer", "library"] },
  { slug: "celebrities", label: "Celebrities", parent: "entertainment", keywords: ["celebrity", "celebrities", "actor", "actress", "singer", "red carpet", "dating", "married", "divorce", "engaged", "split", "kardashian", "taylor swift", "rep for"] },
  { slug: "streaming", label: "Streaming", parent: "entertainment", keywords: ["streaming", "streamer", "streamers", "netflix", "disney+", "hbo max", "prime video", "hulu", "peacock", "paramount+", "apple tv", "subscribers", "subscription", "youtube tv"] },

  // Lifestyle
  { slug: "cars", label: "Cars", parent: "lifestyle", slow: true, keywords: ["car", "cars", "auto", "automaker", "automotive", "ev", "evs", "electric vehicle", "electric vehicles", "tesla", "ford", "toyota", "gm", "honda", "hybrid", "suv", "truck", "pickup", "sedan", "dealership", "test drive", "horsepower"] },
  { slug: "travel", label: "Travel", parent: "lifestyle", slow: true, keywords: ["travel", "traveler", "travelers", "trip", "vacation", "destination", "destinations", "hotel", "hotels", "resort", "airline", "airlines", "flight", "flights", "airport", "cruise", "passport", "tourism", "tourists", "itinerary"] },
  { slug: "fashion", label: "Fashion", parent: "lifestyle", slow: true, keywords: ["fashion", "designer", "designers", "runway", "fashion week", "couture", "outfit", "wardrobe", "luxury", "met gala", "vogue", "chanel", "gucci", "dior", "sneakers", "menswear", "womenswear"] },
  { slug: "food-drink", label: "Food & Drink", parent: "lifestyle", slow: true, keywords: ["food", "restaurant", "restaurants", "chef", "chefs", "recipe", "recipes", "cooking", "dish", "menu", "dining", "cuisine", "wine", "cocktail", "beer", "coffee", "baking", "michelin", "eat", "drinks"] },
  { slug: "home-garden", label: "Home & Garden", parent: "lifestyle", slow: true, keywords: ["interior", "interiors", "interior design", "decor", "renovation", "remodel", "kitchen", "bathroom", "furniture", "garden", "gardening", "plants", "backyard", "diy", "apartment", "real estate", "architecture"] },
  { slug: "family", label: "Family", parent: "lifestyle", slow: true, keywords: ["parent", "parents", "parenting", "mom", "moms", "dad", "dads", "kids", "children", "child", "toddler", "baby", "teen", "teens", "family", "families", "school", "pregnancy", "childcare"] },
];

// Words too common on their own to say what a story is about: a curated list
// may suggest them, but they are never matched bare. Phrases that contain them
// ("justice thomas", "free agency") still work.
const AMBIGUOUS_KEYWORDS = new Set([
  "us", "state", "bill", "deal", "deals", "bid", "raises", "x", "data", "earnings", "review",
  "justice", "thomas", "barrett", "jackson", "roberts", "constitutional", "ruling",
  "playoff", "sec", "game", "games", "trailer", "series", "season", "star", "stars", "interview",
  "max", "brand", "model", "collection", "style", "home", "house", "network", "free agent",
  "news", "today", "live", "report", "update", "new", "show", "week", "people",
]);

const mergeSources = (section) => {
  const curated = SOURCES[section.slug] || {};
  const own = (section.keywords || []).map((k) => String(k).toLowerCase().trim());
  const suggested = (curated.keywords || [])
    .map((k) => String(k).toLowerCase().trim())
    .filter((k) => k && !AMBIGUOUS_KEYWORDS.has(k));
  const keywords = [...new Set([...own, ...suggested].filter(Boolean))];
  return {
    ...section,
    keywords,
    sources: {
      news: curated.news || [],
      opinions: curated.opinions || [],
      videos: curated.videos || [],
      podcasts: curated.podcasts || [],
      social: curated.social || [],
    },
  };
};

const SECTIONS = Object.fromEntries(
  [...CATEGORY_SECTIONS, ...TOPIC_SECTIONS].map((section) => {
    const merged = mergeSources(section);
    return [section.slug, merged];
  }),
);

// Sub-pages inherit their parent's base catalog.
Object.values(SECTIONS).forEach((section) => {
  if (!section.baseKey && section.parent) {
    section.baseKey = SECTIONS[section.parent]?.baseKey || "news";
  }
});

// Aliases the site uses for the same pages.
const ALIASES = { news: "top-stories", general: "top-stories", "": "top-stories", "business-tech": "tech" };

const getSection = (slug = "") => {
  const key = String(slug || "").trim().toLowerCase();
  return SECTIONS[ALIASES[key] ?? key] || null;
};

const listSections = () => Object.values(SECTIONS);

module.exports = { SECTIONS, getSection, listSections };
