// Plain CommonJS (this directory is "type": "commonjs") using Vitest's globals.
// axios.get is replaced on the shared module object before any feed loads, so
// no test touches the network.
const axios = require('axios');
const config = require('../social-feed-config.cjs');
const { _test, handler } = require('../fetchSocialFeeds.js');

const feeds = config.socialFeeds;
const categoriesOf = (list) => new Set(list.map((feed) => feed.category));

describe('social feed config', () => {
  it('has X, Instagram, TikTok and Bluesky accounts', () => {
    const platforms = new Set(feeds.map((feed) => feed.platform));
    ['X', 'Instagram', 'TikTok', 'Bluesky'].forEach((platform) =>
      expect(platforms.has(platform)).toBe(true),
    );
  });

  it('gives every site category its own accounts', () => {
    const categories = categoriesOf(feeds);
    ['news', 'politics', 'business', 'tech', 'sports', 'entertainment', 'lifestyle', 'culture'].forEach(
      (category) => expect(categories.has(category)).toBe(true),
    );
  });
});

describe('selectFeeds', () => {
  it('uses only the category’s own feeds on a category page', () => {
    expect([...categoriesOf(_test.selectFeeds(feeds, { category: 'sports' }))]).toEqual(['sports']);
  });

  it('gives Business & Tech both categories, and Politics politics plus news', () => {
    expect(categoriesOf(_test.selectFeeds(feeds, { category: 'business-tech' }))).toEqual(
      new Set(['business', 'tech']),
    );
    expect(categoriesOf(_test.selectFeeds(feeds, { category: 'politics' }))).toEqual(
      new Set(['politics', 'news']),
    );
  });

  it('samples every category on the homepage', () => {
    const selected = _test.selectFeeds(feeds, {});
    expect(categoriesOf(selected)).toEqual(categoriesOf(feeds));
    expect(new Set(selected.map((feed) => feed.platform)).size).toBeGreaterThanOrEqual(3);
  });
});

describe('isOnPlatform', () => {
  it('keeps posts whose link is on their platform', () => {
    expect(_test.isOnPlatform({ platform: 'X', url: 'https://x.com/CNN/status/1' })).toBe(true);
    expect(_test.isOnPlatform({ platform: 'Bluesky', url: 'https://bsky.app/profile/a/post/1' })).toBe(true);
  });

  it('drops a publisher article labeled as a social platform', () => {
    expect(_test.isOnPlatform({ platform: 'Instagram', url: 'https://www.billboard.com/music/x' })).toBe(false);
  });
});

describe('handler mixes outlets', () => {
  const originalGet = axios.get;
  afterAll(() => {
    axios.get = originalGet;
  });

  it('shows every outlet once before any outlet twice', async () => {
    const now = Date.now();
    axios.get = vi.fn(async (url) => {
      const feed = feeds.find((item) => item.url === url);
      const host = { X: 'x.com', Instagram: 'www.instagram.com', TikTok: 'www.tiktok.com', Facebook: 'www.facebook.com', Bluesky: 'bsky.app' }[feed.platform];
      const items = [0, 1, 2]
        .map((n) => `<item><title>${feed.source.replace(/&/g, "&amp;")} post ${n}</title><link>https://${host}/${encodeURIComponent(feed.source)}/${n}</link><pubDate>${new Date(now - n * 60000).toUTCString()}</pubDate><media:content medium="image" url="https://cdn.example.com/${n}.jpg"/></item>`)
        .join('');
      return { data: `<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>t</title>${items}</channel></rss>` };
    });

    const response = await handler({ queryStringParameters: { category: 'lifestyle', limit: '12' } });
    const posts = JSON.parse(response.body).data;
    const outlets = new Set(feeds.filter((feed) => feed.category === 'lifestyle').map((feed) => feed.source));
    // Every post comes from a lifestyle outlet, and no outlet repeats until
    // each one has appeared (or the page is full).
    const firstRound = posts.slice(0, Math.min(outlets.size, posts.length)).map((post) => post.source);
    expect(firstRound.every((source) => outlets.has(source))).toBe(true);
    expect(new Set(firstRound).size).toBe(firstRound.length);
    expect(posts.every((post) => post.category === 'lifestyle')).toBe(true);
    // A single <media:content> becomes the post's image.
    expect(posts.every((post) => /^https:\/\/cdn\.example\.com\//.test(post.image))).toBe(true);
  });
});
