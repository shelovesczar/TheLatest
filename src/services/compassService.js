const COMPASS_ENDPOINT = '/.netlify/functions/compass'
const MAX_BATCH = 40

// Scores already returned this session, keyed by story id. Stories the server
// could not score are remembered too, so they are not re-requested on every
// render; they simply fall back to our source list or "Not rated".
const scoreCache = new Map()

export function getCachedCompassScore(id) {
  return scoreCache.get(id) || undefined
}

export function hasRequestedCompassScore(id) {
  return scoreCache.has(id)
}

// items: [{ id, title, excerpt, source, outletLean }]
// Resolves to { [id]: score } for every id the server scored.
export async function fetchCompassScores(items = []) {
  const pending = items.filter((item) => item?.id && !scoreCache.has(item.id))
  const results = {}

  for (let start = 0; start < pending.length; start += MAX_BATCH) {
    const batch = pending.slice(start, start + MAX_BATCH)
    const response = await fetch(COMPASS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: batch })
    })
    const payload = await response.json().catch(() => ({}))

    if (!response.ok) {
      throw new Error(payload?.error || 'Unable to load Compass ratings.')
    }

    const scores = payload?.scores || {}
    for (const item of batch) {
      scoreCache.set(item.id, scores[item.id] || null)
      if (scores[item.id]) results[item.id] = scores[item.id]
    }
  }

  return results
}
