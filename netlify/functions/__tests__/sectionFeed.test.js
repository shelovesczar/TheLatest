// Plain CommonJS (this directory is "type": "commonjs") using Vitest's globals.
const aggregator = require('../rss-aggregator-impl.cjs');
const { getSection, listSections } = require('../section-config.cjs');
const { planFeeds, _test } = require('../section-feed-core.cjs');

const HOUR = 60 * 60 * 1000;

describe('section config', () => {
  it('covers every menu category and sub-page', () => {
    const slugs = listSections().map((s) => s.slug);
    ['top-stories', 'politics', 'tech', 'business', 'sports', 'entertainment', 'lifestyle'].forEach((slug) =>
      expect(slugs).toContain(slug),
    );
    ['congress', 'basketball', 'food-drink', 'ai', 'books', 'deals'].forEach((slug) => expect(slugs).toContain(slug));
  });

  it('gives sub-pages a parent and inherits its catalog', () => {
    expect(getSection('basketball').parent).toBe('sports');
    expect(getSection('basketball').baseKey).toBe('sports');
    expect(getSection('books').parent).toBe('culture');
    expect(getSection('news').slug).toBe('top-stories');
  });
});

describe('feed planning', () => {
  it('keeps every item from a sub-page’s own feeds and filters its parent’s', () => {
    const section = {
      ...getSection('basketball'),
      sources: { news: [{ source: 'Own NBA Feed', url: 'https://example.com/nba.xml' }] },
    };
    const plan = planFeeds(section, 'news');
    expect(plan[0]).toMatchObject({ keep: 'all', origin: 'own' });
    expect(plan.slice(1).every((entry) => entry.keep === 'match')).toBe(true);
  });

  it('filters general catalogs by keywords on category pages', () => {
    // Sports' own curated podcasts are kept whole; the shared catalog behind
    // them must match Sports keywords.
    const plan = planFeeds(getSection('sports'), 'podcasts');
    const catalog = plan.filter((entry) => entry.origin === 'catalog');
    expect(catalog.length).toBeGreaterThan(0);
    expect(catalog.every((entry) => entry.keep === 'match')).toBe(true);
  });
});

describe('building a section', () => {
  afterEach(() => vi.restoreAllMocks());

  it('drops off-topic parent items and old items, and names curated outlets', async () => {
    const now = Date.now();
    vi.spyOn(aggregator, 'parseFeed').mockImplementation(async (feed) => {
      if (feed.url === 'https://example.com/own.xml') {
        return [{ title: 'Any title from the own feed', link: 'https://own.example/a', source: 'Ownexample', publishedAtEpoch: now - HOUR }];
      }
      return [
        { title: 'Lakers beat the Nuggets in the NBA', link: 'https://p.example/1', source: 'P', publishedAtEpoch: now - 2 * HOUR },
        { title: 'Chiefs clinch the division', link: 'https://p.example/2', source: 'P', publishedAtEpoch: now - 2 * HOUR },
        { title: 'NBA story from 2020', link: 'https://p.example/3', source: 'P', publishedAtEpoch: now - 2000 * 24 * HOUR },
      ];
    });
    const section = {
      ...getSection('basketball'),
      sources: { ...getSection('basketball').sources, news: [{ source: 'Own Feed', url: 'https://example.com/own.xml' }] },
    };
    const payload = await _test.buildSection(section, 'news', { deadlineMs: 2000 });
    const titles = payload.data.map((i) => i.title);
    expect(titles).toContain('Any title from the own feed');
    expect(titles).toContain('Lakers beat the Nuggets in the NBA');
    expect(titles).not.toContain('Chiefs clinch the division');
    expect(titles).not.toContain('NBA story from 2020');
    expect(payload.data.find((i) => i.link === 'https://own.example/a').source).toBe('Own Feed');
    expect(payload.maxAgeDays).toBe(3);
  });

  it('does not count an outlet naming itself as a topic match', async () => {
    const now = Date.now();
    vi.spyOn(aggregator, 'parseFeed').mockImplementation(async (feed) => [
      // Curated feeds report the feed's own name as the source, as in production.
      { title: `${feed.source} headlines at 1am`, link: `${feed.url}/1`, source: feed.source, publishedAtEpoch: now - HOUR },
      { title: `${feed.source} announces newsroom layoffs`, link: `${feed.url}/2`, source: feed.source, publishedAtEpoch: now - HOUR },
    ]);
    const section = {
      ...getSection('media-industry'),
      sources: { podcasts: [] },
    };
    const payload = await _test.buildSection(section, 'podcasts', { deadlineMs: 2000 });
    const titles = payload.data.filter((i) => !i.borrowedFrom).map((i) => i.title);
    expect(titles.some((t) => t.endsWith('headlines at 1am'))).toBe(false);
    expect(titles.some((t) => t.endsWith('announces newsroom layoffs'))).toBe(true);
  });

  it('keeps only on-topic items on a sub-page once there are enough of them', async () => {
    const now = Date.now();
    vi.spyOn(aggregator, 'parseFeed').mockImplementation(async (feed) => {
      if (feed.url !== 'https://example.com/trump.xml') return [];
      return [
        ...Array.from({ length: 10 }, (_, n) => ({
          title: `Trump signs order number ${n}`,
          link: `https://t.example/${n}`,
          source: `Outlet${n}`,
          publishedAtEpoch: now - HOUR,
        })),
        // Newest item, so it would lead the page if it were not filtered out.
        { title: 'Radiation levels recorded near a mine', link: 'https://t.example/off', source: 'Outlet0', publishedAtEpoch: now - 60 * 1000 },
      ];
    });
    const section = { ...getSection('trump'), sources: { news: [{ source: 'Own', url: 'https://example.com/trump.xml' }] } };
    const payload = await _test.buildSection(section, 'news', { deadlineMs: 2000 });
    const titles = payload.data.map((i) => i.title);
    expect(titles.length).toBeGreaterThan(0);
    expect(titles.every((t) => t.startsWith('Trump signs order'))).toBe(true);
  });

  it('makes a feed shared by several pages match keywords on a sub-page', () => {
    const shared = listSections()
      .filter((s) => s.parent)
      .flatMap((s) => (s.sources.news || []).map((f) => ({ slug: s.slug, url: f.url })));
    const counts = shared.reduce((m, { url }) => m.set(url, (m.get(url) || 0) + 1), new Map());
    const pick = shared.find(({ url }) => counts.get(url) > 1);
    if (!pick) return; // nothing shared in the current curation
    const entry = planFeeds(getSection(pick.slug), 'news').find((e) => e.feed.url === pick.url);
    expect(entry.keep).toBe('match');
  });

  it('keeps short episode titles from a page’s own show', async () => {
    const now = Date.now();
    vi.spyOn(aggregator, 'parseFeed').mockImplementation(async (feed) =>
      feed.url === 'https://example.com/show.xml'
        ? [{ title: 'Hans Zimmer - Dune', link: 'https://show.example/1', publishedAtEpoch: now - HOUR }]
        : [],
    );
    const section = { ...getSection('music'), sources: { podcasts: [{ source: 'Song Show', url: 'https://example.com/show.xml' }] } };
    const payload = await _test.buildSection(section, 'podcasts', { deadlineMs: 2000 });
    expect(payload.data.map((i) => i.title)).toContain('Hans Zimmer - Dune');
  });

  it('borrows from other outlets when a sub-page’s section is one-note', async () => {
    const now = Date.now();
    vi.spyOn(aggregator, 'parseFeed').mockImplementation(async (feed) => {
      if (feed.url === 'https://example.com/one.xml') {
        return Array.from({ length: 8 }, (_, n) => ({
          title: `Poll shows voters shifting, part ${n}`,
          link: `https://one.example/${n}`,
          publishedAtEpoch: now - HOUR,
        }));
      }
      // Other outlets' columns don't mention polls, so Polls only gets them by borrowing.
      return [{ title: `Weekly column from ${feed.source}`, link: `${feed.url}/1`, publishedAtEpoch: now - 2 * HOUR }];
    });
    const section = { ...getSection('polls'), sources: { opinions: [{ source: 'Only Outlet', url: 'https://example.com/one.xml' }] } };
    const payload = await _test.buildSection(section, 'opinions', { deadlineMs: 2000 });
    const own = payload.data.filter((i) => !i.borrowedFrom);
    const borrowed = payload.data.filter((i) => i.borrowedFrom === 'politics');
    expect(own.length).toBeGreaterThan(0);
    expect(borrowed.length).toBeGreaterThan(0);
    expect(new Set(borrowed.map((i) => i.source)).has('Only Outlet')).toBe(false);
  });

  it('re-checks a saved copy so it never serves items past the age limit', () => {
    const saved = {
      type: 'news',
      data: [
        { title: 'fresh', publishedAtEpoch: Date.now() - HOUR },
        { title: 'stale', publishedAtEpoch: Date.now() - 5 * 24 * HOUR },
      ],
    };
    const result = _test.refreshSaved(saved, getSection('basketball'));
    expect(result.data.map((i) => i.title)).toEqual(['fresh']);
  });
});

describe('degraded builds', () => {
  const { isDegraded } = _test;
  it('flags a build where most feeds timed out', () => {
    expect(isDegraded({ count: 3, stats: { feeds: 28, timedOut: 24 } }, null)).toBe(true);
  });
  it('flags a build much thinner than the saved copy', () => {
    expect(isDegraded({ count: 5, stats: { feeds: 20, timedOut: 0 } }, { count: 20 })).toBe(true);
  });
  it('accepts a normal build', () => {
    expect(isDegraded({ count: 18, stats: { feeds: 20, timedOut: 2 } }, { count: 20 })).toBe(false);
  });
});
