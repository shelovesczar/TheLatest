// Plain CommonJS (this directory is "type": "commonjs") using Vitest's
// injected globals. fetch is stubbed so perspective labelling never reaches
// the Anthropic API, even when a key is set locally.
const { _test } = require('../clusters.cjs');

const { headlineWords, headlineMatchPercent, clusterStories } = _test;

const match = (left, right) =>
  headlineMatchPercent(headlineWords(left), headlineWords(right));

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('headlineMatchPercent', () => {
  it('is 100% when every key word matches verbatim', () => {
    expect(
      match('Senate passes border security bill', 'Senate Passes Border Security Bill!'),
    ).toBe(100);
  });

  it('ignores filler words and word order', () => {
    expect(
      match('The Senate passes the border bill', 'Border bill passes Senate'),
    ).toBe(100);
  });

  it('is 50% when some key words match but not all', () => {
    expect(
      match('Senate passes border security bill', 'House rejects Senate border plan'),
    ).toBe(50);
  });

  it('needs verbatim words, so plural and singular differ', () => {
    expect(match('Senate vote', 'Senate votes')).toBe(50);
  });

  it('is 0% when no key words match', () => {
    expect(
      match('Senate passes border security bill', 'Lakers win in overtime thriller'),
    ).toBe(0);
  });

  it('is 0% when a headline has no key words', () => {
    expect(match('', 'Senate passes bill')).toBe(0);
  });
});

describe('clusterStories', () => {
  const story = (source, title, description = '') => ({
    source,
    title,
    description,
    url: `https://example.com/${source}/${encodeURIComponent(title)}`,
    publishedAt: new Date().toISOString(),
  });

  it('groups identical headlines as a 100% match', async () => {
    const clusters = await clusterStories([
      story('CNN', 'Senate passes border security bill'),
      story('Fox News', 'Senate passes border security bill'),
    ]);

    expect(clusters).toHaveLength(1);
    expect(clusters[0].matchPercent).toBe(100);
    expect(clusters[0].sources.map((item) => item.matchPercent)).toEqual([100, 100]);
  });

  it('groups partly matching headlines as a 50% match', async () => {
    const clusters = await clusterStories([
      story('CNN', 'Senate passes border security bill'),
      story('Fox News', 'Senate border bill heads to House'),
    ]);

    expect(clusters).toHaveLength(1);
    expect(clusters[0].matchPercent).toBe(50);
  });

  it('does not pair stories that share a single word', async () => {
    const clusters = await clusterStories([
      story('CNN', 'Trump signs climate order'),
      story('Fox News', 'Trump attends football game'),
    ]);

    expect(clusters).toHaveLength(0);
  });

  it('does not pair stories on filler words like "here\'s how"', async () => {
    const clusters = await clusterStories([
      story('CNN', "Robert De Niro hosts SNL this week. Here's how to watch"),
      story('Fox News', "The biggest meteor shower peaks Sunday. Here's how to see it"),
    ]);

    expect(clusters).toHaveLength(0);
  });

  it('compares with the lead story, so groups do not drift', async () => {
    const clusters = await clusterStories([
      story('CNN', 'Senate passes border security bill'),
      story('Fox News', 'Senate border bill heads to House'),
      // Shares two words with the second story but only one with the lead.
      story('Reuters', 'House heads into recess vote'),
    ]);

    expect(clusters).toHaveLength(1);
    expect(clusters[0].sources.map((item) => item.source).sort()).toEqual(['CNN', 'Fox News']);
  });
});
