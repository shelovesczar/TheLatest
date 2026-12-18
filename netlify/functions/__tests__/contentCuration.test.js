// Plain CommonJS (this directory is "type": "commonjs") using Vitest's globals.
const {
  curateItems,
  curateWithAgeFallback,
  diversifyByOutlet,
  isEnglishText,
  isPromo,
  outletKey,
  buildKeywordMatcher,
  maxAgeDaysFor,
} = require('../content-curation.cjs');

const HOUR = 60 * 60 * 1000;
const item = (outlet, hoursAgo, title = `${outlet} story ${hoursAgo}`) => ({
  title,
  link: `https://www.${outlet}.com/story-${hoursAgo}-${Math.random().toString(36).slice(2, 7)}`,
  source: outlet,
  publishedAtEpoch: Date.now() - hoursAgo * HOUR,
});

describe('freshness', () => {
  it('keeps headlines for 3 days, or 7 on slow topics', () => {
    expect(maxAgeDaysFor('news', false)).toBe(3);
    expect(maxAgeDaysFor('news', true)).toBe(7);
    const list = [item('a', 2), item('b', 80), item('c', 150)];
    expect(curateItems(list, { type: 'news' }).map((i) => i.source)).toEqual(['a']);
    expect(curateItems(list, { type: 'news', slow: true }).map((i) => i.source)).toEqual(['a', 'b', 'c']);
  });

  it('never shows anything older than 7 days, and drops undated items', () => {
    const old = item('cleaningtheglass', 24 * 1890);
    const undated = { title: 'No date here at all', link: 'https://x.com/a', source: 'x' };
    expect(curateItems([old, undated, item('a', 1)], { type: 'podcasts' })).toHaveLength(1);
  });
});

describe('outlet mix', () => {
  it('allows at most 3 of any 10 headlines from one outlet', () => {
    const list = [
      ...Array.from({ length: 8 }, (_, i) => item('nypost', i)),
      ...['cnn', 'npr', 'fox', 'bbc', 'axios', 'pbs', 'time'].map((o, i) => item(o, 10 + i)),
    ];
    const top10 = curateItems(list, { type: 'news' }).slice(0, 10);
    const nypost = top10.filter((i) => outletKey(i) === 'nypost.com').length;
    expect(top10).toHaveLength(10);
    expect(nypost).toBeLessThanOrEqual(3);
  });

  it('drops extra headlines rather than break the cap when only one outlet is left', () => {
    const list = Array.from({ length: 10 }, (_, i) => item('motherly', i));
    expect(curateItems(list, { type: 'news' })).toHaveLength(3);
  });

  it('still fills video/podcast sections from a single channel', () => {
    const list = Array.from({ length: 6 }, (_, i) => item('one', i));
    expect(diversifyByOutlet(list, { window: 6, maxPerOutlet: 2, overflow: 'append' })).toHaveLength(6);
  });

  it('treats section feeds of one outlet as one outlet, and YouTube by channel', () => {
    expect(outletKey({ link: 'https://rss.nytimes.com/x' })).toBe('nytimes.com');
    expect(outletKey({ link: 'https://www.nytimes.com/2026/politics/x' })).toBe('nytimes.com');
    expect(outletKey({ link: 'https://www.bbc.co.uk/news/x' })).toBe('bbc.co.uk');
    expect(outletKey({ link: 'https://www.youtube.com/watch?v=1', source: 'NBA' })).not.toBe(
      outletKey({ link: 'https://www.youtube.com/watch?v=2', source: 'ESPN' }),
    );
  });
});

describe('promos and language', () => {
  it('skips iPlayer trailers and shopping/credit-card posts, keeps normal BBC links', () => {
    expect(isPromo({ title: 'First look at the new drama', link: 'https://www.bbc.co.uk/iplayer/x?at_campaign=BBC_Trailer' })).toBe(true);
    expect(isPromo({ title: 'The best credit cards for travel', link: 'https://x.com/a' })).toBe(true);
    expect(isPromo({ title: 'Ceasefire talks resume in Cairo', link: 'https://www.bbc.co.uk/news/articles/abc?at_medium=RSS&at_campaign=rss' })).toBe(false);
  });

  it('keeps English and drops Greek and German posts', () => {
    expect(isEnglishText('Doncic’s record night leads the Lakers past Minnesota')).toBe(true);
    expect(isEnglishText('Η Ελλάδα κέρδισε τον αγώνα')).toBe(false);
    expect(isEnglishText('Die Bayern gewinnen das Spiel und sind nicht zu stoppen')).toBe(false);
    expect(isEnglishText('Die Hard is the best Christmas movie')).toBe(true);
  });
});

describe('keyword matching', () => {
  const congress = buildKeywordMatcher(['congress', 'senate', 'legislation', 'committee']);

  it('matches whole words in the title', () => {
    expect(congress({ title: 'Senate passes defense bill' })).toBe(true);
    expect(buildKeywordMatcher(['nba'])({ title: 'Snbase raises funding' })).toBe(false);
  });

  it('needs two different keywords when only the description mentions the topic', () => {
    expect(congress({ title: 'Call centre doom loop', description: 'A committee said...' })).toBe(false);
    expect(congress({ title: 'Budget fight', description: 'The committee sent the legislation on' })).toBe(true);
  });

  it('can match on titles only (podcast rundowns)', () => {
    const food = buildKeywordMatcher(['food', 'restaurant'], { titleOnly: true });
    expect(food({ title: 'Serbia in mourning', description: 'Also: food prices and a restaurant' })).toBe(false);
  });
});

describe('podcast age rule', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const episode = (n, days) => ({
    title: `Episode number ${n} of the show`,
    link: `https://show${n}.example/ep`,
    source: `Show ${n}`,
    publishedAtEpoch: Date.now() - days * DAY,
  });

  it('keeps only the last 3 days when that leaves enough episodes', () => {
    const items = [1, 2, 3, 4].map((n) => episode(n, 1)).concat(episode(5, 5));
    const result = curateWithAgeFallback(items, { type: 'podcasts' });
    expect(result.maxAgeDays).toBe(3);
    expect(result.items).toHaveLength(4);
  });

  it('extends to 7 days rather than show fewer than 4 episodes', () => {
    const items = [episode(1, 1), episode(2, 5), episode(3, 6), episode(4, 9)];
    const result = curateWithAgeFallback(items, { type: 'podcasts' });
    expect(result.maxAgeDays).toBe(7);
    expect(result.items.map((i) => i.source)).toEqual(['Show 1', 'Show 2', 'Show 3']);
  });

  it('never extends headlines', () => {
    const result = curateWithAgeFallback([episode(1, 5)], { type: 'news' });
    expect(result.maxAgeDays).toBe(3);
    expect(result.items).toHaveLength(0);
  });
});
