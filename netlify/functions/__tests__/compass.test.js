// Plain CommonJS using Vitest's injected globals. blobStore is patched before
// compass.cjs (and rateLimit.js) require it, so these tests never touch the
// real Netlify Blobs store, and the Claude client is replaced with a fake so
// no request leaves the machine.
const blobStore = require('../blobStore');

const originalGetJson = blobStore.getJson;
const originalSetJson = blobStore.setJson;
const blobData = new Map();

blobStore.getJson = vi.fn(async (store, key) => blobData.get(`${store}:${key}`) ?? null);
blobStore.setJson = vi.fn(async (store, key, value) => {
  blobData.set(`${store}:${key}`, value);
});

const compass = require('../compass.cjs');

const originalApiKey = process.env.ANTHROPIC_API_KEY;
let createCalls;

function fakeClient(ratings, stopReason = 'end_turn') {
  return () => ({
    messages: {
      create: vi.fn(async (params) => {
        createCalls.push(params);
        return {
          stop_reason: stopReason,
          content: [
            { type: 'thinking', thinking: '', signature: 'sig' },
            { type: 'text', text: JSON.stringify({ ratings }) },
          ],
        };
      }),
    },
  });
}

function buildEvent(items, ip = '10.0.0.1') {
  return {
    httpMethod: 'POST',
    headers: { 'x-nf-client-connection-ip': ip },
    body: JSON.stringify({ items }),
  };
}

const story = (n, extra = {}) => ({
  id: `https://example.com/story-${n}`,
  title: `Headline number ${n}`,
  excerpt: 'Short summary.',
  source: 'Example News',
  outletLean: 'center',
  ...extra,
});

beforeEach(() => {
  blobData.clear();
  createCalls = [];
  process.env.ANTHROPIC_API_KEY = 'test-key';
});

afterAll(() => {
  blobStore.getJson = originalGetJson;
  blobStore.setJson = originalSetJson;
  if (originalApiKey === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = originalApiKey;
});

describe('compass request handling', () => {
  it('rejects non-POST requests', async () => {
    const response = await compass.handler({ httpMethod: 'GET', headers: {} });
    expect(response.statusCode).toBe(405);
  });

  it('caps a batch at 40 stories and drops duplicates', () => {
    const items = Array.from({ length: 50 }, (_, i) => story(i));
    items.push(story(1));
    expect(compass.normalizeItems(items)).toHaveLength(40);
  });

  it('ignores an outlet lean that is not on the scale', () => {
    const [item] = compass.normalizeItems([story(1, { outletLean: 'far-out' })]);
    expect(item.outletLean).toBe('unknown');
  });

  it('marks feed text as untrusted data in the prompt', () => {
    const prompt = compass.buildCompassPrompt(compass.normalizeItems([story(1)]));
    expect(prompt).toMatch(/untrusted data/);
    expect(prompt).toMatch(/do not judge whether the story is true/i);
  });
});

describe('compass scoring', () => {
  it('scores uncached stories in one call with Haiku 5.5 at low effort', async () => {
    compass.setClientFactoryForTests(
      fakeClient([
        { ref: 's1', lean: 'lean_left', confidence: 'medium', why: 'Leads with advocates.' },
        { ref: 's2', lean: 'unknown', confidence: 'low', why: 'Sports result.' },
      ]),
    );

    const response = await compass.handler(buildEvent([story(1), story(2)]));
    const body = JSON.parse(response.body);

    expect(response.statusCode).toBe(200);
    expect(createCalls).toHaveLength(1);
    expect(createCalls[0].model).toBe('claude-haiku-5-5');
    expect(createCalls[0].output_config.effort).toBe('low');
    expect(createCalls[0].output_config.format.type).toBe('json_schema');
    expect(body.scores[story(1).id]).toEqual({
      lean: 'lean_left',
      confidence: 'medium',
      why: 'Leads with advocates.',
      flagged: false,
    });
  });

  it('serves repeat requests from the cache without calling Claude', async () => {
    compass.setClientFactoryForTests(
      fakeClient([{ ref: 's1', lean: 'center', confidence: 'high', why: 'Neutral.' }]),
    );
    await compass.handler(buildEvent([story(1)]));
    await compass.handler(buildEvent([story(1)]));
    expect(createCalls).toHaveLength(1);
  });

  it('flags a 2+ step disagreement and adds it to the review queue', async () => {
    compass.setClientFactoryForTests(
      fakeClient([{ ref: 's1', lean: 'right', confidence: 'high', why: 'Strong framing.' }]),
    );

    const response = await compass.handler(
      buildEvent([story(1, { outletLean: 'lean_left' })]),
    );
    const body = JSON.parse(response.body);

    expect(body.scores[story(1).id].flagged).toBe(true);
    const reviewEntries = [...blobData.keys()].filter((key) =>
      key.startsWith(`${blobStore.STORE_NAMES.compassReview}:`),
    );
    expect(reviewEntries).toHaveLength(1);
    expect(blobData.get(reviewEntries[0])).toMatchObject({
      outletLean: 'lean_left',
      aiLean: 'right',
      status: 'open',
    });
  });

  it('returns no score when Claude refuses', async () => {
    compass.setClientFactoryForTests(
      fakeClient([{ ref: 's1', lean: 'left', confidence: 'high', why: 'x' }], 'refusal'),
    );
    const body = JSON.parse((await compass.handler(buildEvent([story(1)]))).body);
    expect(body.scores).toEqual({});
  });

  it('coerces anything off-schema to a safe, low-confidence value', () => {
    expect(compass.sanitizeRating({ lean: 'extreme', confidence: 'certain' })).toEqual({
      lean: 'unknown',
      confidence: 'low',
      why: '',
    });
  });
});
