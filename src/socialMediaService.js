import axios from 'axios'

const SOCIAL_FEEDS_API = '/.netlify/functions/fetchSocialFeeds'
const CACHE_PREFIX = 'social_rss_posts_v2_' // v2: real accounts, one category each
const FRESH_CACHE_DURATION = 15 * 60 * 1000
const STALE_CACHE_DURATION = 24 * 60 * 60 * 1000
let socialFeedsAvailable = true

const stripHtml = (value = '') => String(value).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

const normalizeSocialPost = (post = {}) => ({
  ...post,
  title: stripHtml(post.title || ''),
  content: stripHtml(post.content || post.description || post.title || ''),
  author: stripHtml(post.author || post.source || 'Social'),
  source: stripHtml(post.source || post.platform || 'Social'),
  engagement: typeof post.engagement === 'string' ? stripHtml(post.engagement) : (post.engagement || ''),
  html: null
})

const normalizeSocialPosts = (posts = []) =>
  Array.isArray(posts) ? posts.filter(Boolean).map(normalizeSocialPost) : []

const shouldDisableSocialFeeds = (error) => {
  const code = error?.code
  const status = error?.response?.status
  return code === 'ERR_NETWORK' || code === 'ECONNABORTED' || status === 404 || status === 502 || status === 503 || status === 504
}

// The server already orders posts so outlets, platforms and (on the homepage)
// categories take turns. Rotating the list keeps that mix while showing a
// different starting post on each visit; a random shuffle would undo it.
const rotateStart = (items = []) => {
  if (items.length < 2) return [...items]
  const start = Math.floor(Math.random() * items.length)
  return [...items.slice(start), ...items.slice(0, start)]
}

const getCacheKey = (topic = '', limit = 12, category = '') =>
  `${CACHE_PREFIX}${(topic || 'all').toLowerCase()}_${(category || 'all').toLowerCase()}_${limit}`

export const getCachedSocialPosts = (topic = '', limit = 12, allowStale = false, category = '') => {
  const cacheKey = getCacheKey(topic, limit, category)
  const cached = localStorage.getItem(cacheKey)

  if (!cached) return null

  try {
    const data = JSON.parse(cached)
    const age = Date.now() - data.timestamp
    const maxAge = allowStale ? STALE_CACHE_DURATION : FRESH_CACHE_DURATION

    if (age <= maxAge) {
      const normalizedPosts = normalizeSocialPosts(data.posts)

      if (JSON.stringify(normalizedPosts) !== JSON.stringify(data.posts || [])) {
        cacheSocialPosts(topic, limit, normalizedPosts, category)
      }

      return normalizedPosts
    }
  } catch (error) {
    console.error('Error reading cached social posts:', error)
  }

  return null
}

export const cacheSocialPosts = (topic = '', limit = 12, posts = [], category = '') => {
  const cacheKey = getCacheKey(topic, limit, category)
  const normalizedPosts = normalizeSocialPosts(posts)

  try {
    localStorage.setItem(cacheKey, JSON.stringify({
      posts: normalizedPosts,
      timestamp: Date.now()
    }))
  } catch (error) {
    console.error('Error caching social posts:', error)
  }
}

export const fetchSocialFeedPosts = async (topic = '', limit = 12, category = '') => {
  if (!socialFeedsAvailable) {
    return []
  }

  try {
    const response = await axios.get(SOCIAL_FEEDS_API, {
      params: {
        topic: topic || undefined,
        limit,
        category: category || undefined
      },
      timeout: 25000
    })

    return normalizeSocialPosts(response?.data?.data || [])
  } catch (error) {
    if (shouldDisableSocialFeeds(error)) {
      socialFeedsAvailable = false
      console.warn(`[Social] Social feeds unavailable (${error?.code || 'request-failed'}). Falling back to cache.`)
      return []
    }

    throw error
  }
}

/**
 * Social posts for a menu category or sub-page. The server picks the page's
 * own curated accounts, then on-topic posts from its category, in English and
 * recent (netlify/functions/fetchSocialFeeds.js, buildSectionPosts). Never
 * broadens to unrelated accounts. Falls back to the browser's last copy.
 */
export const getSectionSocialPosts = async (sectionSlug, count = 6) => {
  if (!sectionSlug) return []
  const cacheTopic = `section:${sectionSlug}`
  const fetchSize = Math.max(count, 12)
  const freshCached = getCachedSocialPosts(cacheTopic, fetchSize, false)
  if (freshCached && freshCached.length > 0) {
    return freshCached.slice(0, count)
  }

  if (socialFeedsAvailable) {
    try {
      const response = await axios.get(SOCIAL_FEEDS_API, {
        params: { section: sectionSlug, limit: fetchSize },
        timeout: 25000
      })
      const posts = normalizeSocialPosts(response?.data?.data || [])
      if (posts.length > 0) {
        cacheSocialPosts(cacheTopic, fetchSize, posts)
        return posts.slice(0, count)
      }
    } catch (error) {
      if (shouldDisableSocialFeeds(error)) socialFeedsAvailable = false
      console.warn(`[Social] Section posts unavailable for ${sectionSlug}: ${error?.message || 'request failed'}`)
    }
  }

  const staleCached = getCachedSocialPosts(cacheTopic, fetchSize, true)
  return staleCached ? staleCached.slice(0, count) : []
}

export const getRandomTrendingPosts = async (count = 6, topic = '', category = '') => {
  // Posts are cached under the size they were fetched at (at least 12).
  const fetchSize = Math.max(count, 12)
  const freshCached = getCachedSocialPosts(topic, fetchSize, false, category)
  if (freshCached && freshCached.length > 0) {
    return rotateStart(freshCached).slice(0, count)
  }

  try {
    let posts = await fetchSocialFeedPosts(topic, Math.max(count, 12), category)

    // If a topic-specific social query is sparse, broaden to all configured feeds.
    if (topic && posts.length < Math.min(count, 3)) {
      const broaderPosts = await fetchSocialFeedPosts('', Math.max(count, 12), category)
      posts = broaderPosts.length > 0 ? broaderPosts : posts
    }

    if (posts.length > 0) {
      cacheSocialPosts(topic, Math.max(count, 12), posts, category)
      return rotateStart(posts).slice(0, count)
    }
  } catch (error) {
    console.warn(`[Social] Error getting social RSS posts: ${error?.message || 'Unknown error'}`)
  }

  const staleCached = getCachedSocialPosts(topic, Math.max(count, 12), true, category)
  if (staleCached && staleCached.length > 0) {
    return rotateStart(staleCached).slice(0, count)
  }

  if (topic) {
    const staleBroad = getCachedSocialPosts('', Math.max(count, 12), true, category)
    if (staleBroad && staleBroad.length > 0) {
      return rotateStart(staleBroad).slice(0, count)
    }
  }

  return []
}
