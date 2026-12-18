// Plain CommonJS (this directory is "type": "commonjs") using Vitest's globals.
const { _test } = require('../sharedSummary.cjs');

describe('resolveSummaryCategory', () => {
  it('shares the homepage summary for Top Stories', () => {
    expect(_test.resolveSummaryCategory('top-stories')).toBe('');
    expect(_test.resolveSummaryCategory('general')).toBe('');
  });

  it('keeps Tech and Business as separate summaries', () => {
    expect(_test.resolveSummaryCategory('tech')).toBe('tech');
    expect(_test.resolveSummaryCategory('business')).toBe('business');
    expect(_test.resolveSummaryCategory('Culture')).toBe('culture');
  });
});

describe('summary history', () => {
  const now = Date.parse('2026-12-13T12:00:00.000Z');
  const entry = (hoursAgo, headline = `Headline ${hoursAgo}`) => ({
    headline,
    summary: `Summary for ${headline}`,
    timestamp: new Date(now - hoursAgo * 3600 * 1000).toISOString(),
  });

  it('stores history next to the summary, per page', () => {
    expect(_test.buildHistoryKey('', 'tech')).toBe('summary-history/tech/general');
    expect(_test.buildHistoryKey('', '')).toBe('summary-history/general/general');
  });

  it('adds the newest summary first', () => {
    const merged = _test.mergeHistoryEntries([entry(1), entry(2)], entry(0), now);
    expect(merged.map((item) => item.headline)).toEqual(['Headline 0', 'Headline 1', 'Headline 2']);
  });

  it('drops summaries older than 7 days', () => {
    const merged = _test.mergeHistoryEntries([entry(1), entry(24 * 7 + 1)], entry(0), now);
    expect(merged).toHaveLength(2);
  });

  it('skips a summary identical to the newest one', () => {
    const latest = entry(1, 'Same story');
    const merged = _test.mergeHistoryEntries([latest], { ...latest, timestamp: new Date(now).toISOString() }, now);
    expect(merged).toHaveLength(1);
  });

  it('keeps at most one week of hourly summaries', () => {
    const many = Array.from({ length: 200 }, (_, index) => entry(index * 0.5 + 1));
    expect(_test.mergeHistoryEntries(many, entry(0), now)).toHaveLength(168);
  });
});

describe('sub-page summaries', () => {
  // A category request for a menu page must build both the Claude prompt and
  // the editorial fallback; this broke on the live site on 12/17/2026.
  const { buildSummaryPrompt, buildEditorialSummaryFromItems, sectionLabel } = _test;
  const items = [{ title: 'House votes to override the veto', source: 'The Hill', link: 'https://thehill.com/a' }];

  it('names menu pages by their menu label', () => {
    expect(sectionLabel('food-drink')).toBe('Food & Drink');
    expect(sectionLabel('congress')).toBe('Congress');
    expect(sectionLabel('not-a-menu-page')).toBe('Not A Menu Page');
  });

  it('builds the prompt and the fallback for a sub-page', () => {
    expect(JSON.stringify(buildSummaryPrompt('', 'food-drink', items))).toContain('Food & Drink');
    expect(JSON.stringify(buildEditorialSummaryFromItems({ category: 'congress' }, items))).toContain('House votes');
  });
});
