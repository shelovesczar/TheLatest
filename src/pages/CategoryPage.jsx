import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import AISummary from '../components/sections/AISummary'
import TopStories from '../components/sections/TopStories'
import Opinions from '../components/sections/Opinions'
import SocialMedia from '../components/sections/SocialMedia'
import Videos from '../components/sections/Videos'
import Podcasts from '../components/sections/Podcasts'
import AdBreak from '../components/common/AdBreak'
import PageBackBar from '../components/common/PageBackBar'

import { fetchRSSNews, fetchOpinions, fetchVideos, fetchTrendingContent } from '../newsService'
import { getRandomTrendingPosts, getSectionSocialPosts } from '../socialMediaService'
import { fetchSectionFeed } from '../services/sectionService'
import { fetchStoryClusters } from '../services/clusterService'
import { isCompassHiddenForCategory } from '../utils/compassVisibility'
import { filterContentByCategory } from '../utils/categoryFiltering'
import { dedupeContentItems } from '../utils/contentDeduplication'
import { NAV_ITEMS } from '../utils/navigationConfig'
import './CategoryPage.css'

// Opinions, videos and podcasts each show this many items.
const SECTION_ITEM_COUNT = 6

function resolveCategoryFeed(category) {
  if (category === 'sports') return 'sports'
  if (category === 'business') return 'business'
  if (category === 'tech') return 'tech'
  if (category === 'business-tech') return 'tech'
  if (category === 'entertainment') return 'entertainment'
  if (category === 'lifestyle') return 'lifestyle'
  if (category === 'culture') return 'culture'
  return 'news'
}

function CategoryPage({ category }) {
  const [categoryNews, setCategoryNews] = useState([])
  const [loading, setLoading] = useState(true)
  const [activeStory, setActiveStory] = useState(0)
  const [opinions, setOpinions] = useState([])
  const [videos, setVideos] = useState([])
  const [podcasts, setPodcasts] = useState([])
  const [socialPosts, setSocialPosts] = useState([])
  const [storyClusters, setStoryClusters] = useState([])
  const [loadingOpinions, setLoadingOpinions] = useState(true)
  const [loadingVideos, setLoadingVideos] = useState(true)
  const [loadingPodcasts, setLoadingPodcasts] = useState(true)
  const [loadingSocial, setLoadingSocial] = useState(true)
  const isPoliticalCategory = category === 'politics'
  const showCompass = !isCompassHiddenForCategory(category)

  const categoryConfig = {
    'politics': {
      title: 'Politics',
      description: 'The White House, Congress, courts, elections, and the political stories driving the cycle.',
      aiPrompt: 'politics news and analysis',
      image: 'https://images.unsplash.com/photo-1529107386315-e1a2ed48a620?w=800&h=500&fit=crop',
      keywords: ['politics', 'president', 'white house', 'congress', 'senate', 'election', 'campaign', 'supreme court', 'trump', 'biden'],
      sources: ['Associated Press', 'Reuters', 'CNN', 'BBC News', 'Politico', 'The Hill']
    },
    'top-stories': {
      title: 'Top Stories',
      description: 'Breaking news and trending stories from around the world.',
      aiPrompt: 'today\'s top breaking news and trending stories',
      image: 'https://images.unsplash.com/photo-1504711434969-e33886168f5c?w=800&h=500&fit=crop',
      keywords: ['trump', 'president', 'election', 'congress', 'senate', 'breaking', 'urgent'],
      sources: ['Associated Press', 'Reuters', 'CNN', 'BBC News', 'The Guardian', 'NPR']
    },
    'entertainment': {
      title: 'Entertainment',
      description: 'Movies, music, celebrities, and pop culture.',
      aiPrompt: 'entertainment and pop culture news',
      image: 'https://images.unsplash.com/photo-1478720568477-152d9b164e26?w=800&h=500&fit=crop',
      keywords: [
        // Awards & Events
        'emmy', 'emmys', 'oscar', 'oscars', 'academy awards', 'golden globe', 'golden globes', 'grammy', 'grammys', 
        'tony', 'tonys', 'sag awards', 'bafta', 'cannes', 'sundance', 'film festival', 'award', 'awards', 'nomination',
        // Movies & Film
        'movie', 'movies', 'film', 'cinema', 'box office', 'premiere', 'trailer', 'director', 'actor', 'actress',
        'hollywood', 'marvel', 'disney', 'warner', 'paramount', 'universal', 'blockbuster', 'screenplay',
        // TV & Streaming
        'television', 'tv show', 'series', 'netflix', 'hbo', 'amazon prime', 'apple tv', 'hulu', 'disney+',
        'streaming', 'episode', 'season', 'finale', 'streaming wars', 'binge', 'show',
        // Music
        'music', 'album', 'song', 'concert', 'tour', 'billboard', 'spotify', 'artist', 'band', 'musician',
        'taylor swift', 'beyonce', 'drake', 'adele', 'bad bunny', 'debut', 'chart', 'hit', 'single',
        // Celebrities & Pop Culture
        'celebrity', 'celebrities', 'star', 'fame', 'red carpet', 'paparazzi', 'scandal', 'gossip',
        'kim kardashian', 'kanye', 'selena gomez', 'dwayne johnson', 'tom cruise', 'jennifer lawrence',
        // Industry
        'entertainment', 'pop culture', 'culture', 'viral', 'trending', 'meme', 'influencer', 'social media',
        'tiktok', 'instagram', 'youtube', 'podcast', 'interview', 'exclusive'
      ],
      sources: ['Variety', 'Entertainment Weekly', 'Hollywood Reporter', 'Rolling Stone', 'Billboard', 'E! News']
    },
    'sports': {
      title: 'Sports',
      description: 'Scores, highlights, and sports news from around the globe.',
      aiPrompt: 'sports news and highlights',
      image: 'https://images.unsplash.com/photo-1461896836934-ffe607ba8211?w=800&h=500&fit=crop',
      keywords: [
        // Major Leagues
        'nfl', 'football', 'super bowl', 'quarterback', 'touchdown', 'nba', 'basketball', 'playoff', 'finals',
        'mlb', 'baseball', 'world series', 'nhl', 'hockey', 'stanley cup', 'mls', 'soccer', 'world cup',
        // Teams & Players
        'team', 'player', 'athlete', 'championship', 'game', 'match', 'score', 'win', 'loss', 'trade',
        'lebron', 'mahomes', 'messi', 'ronaldo', 'mbappe', 'curry', 'brady', 'coach', 'draft', 'rookie',
        // Events & Competitions
        'olympics', 'olympic', 'tournament', 'league', 'division', 'conference', 'season', 'preseason',
        'postseason', 'bowl game', 'march madness', 'ncaa', 'college football', 'college basketball',
        // Other Sports
        'tennis', 'golf', 'pga', 'boxing', 'ufc', 'mma', 'wrestling', 'motorsport', 'f1', 'nascar',
        'track and field', 'swimming', 'gymnastics', 'cricket', 'rugby', 'volleyball',
        // General
        'sports', 'athletic', 'competition', 'victory', 'defeat', 'highlight', 'injury', 'record',
        'stats', 'statistics', 'mvp', 'all-star', 'hall of fame', 'retire', 'comeback'
      ],
      sources: ['ESPN', 'Sports Illustrated', 'The Athletic', 'NBC Sports', 'Fox Sports', 'Bleacher Report']
    },
    'business-tech': {
      title: 'Business & Tech',
      description: 'Latest updates in business, technology, and innovation.',
      aiPrompt: 'business and technology news',
      image: 'https://images.unsplash.com/photo-1451187580459-43490279c0fa?w=800&h=500&fit=crop',
      keywords: [
        // Technology
        'tech', 'technology', 'ai', 'artificial intelligence', 'machine learning', 'chatgpt', 'openai',
        'apple', 'google', 'microsoft', 'meta', 'facebook', 'amazon', 'tesla', 'spacex', 'nvidia',
        'iphone', 'android', 'ios', 'software', 'hardware', 'chip', 'semiconductor', 'cloud',
        'cybersecurity', 'hacking', 'data breach', 'privacy', 'encryption', 'blockchain', 'crypto',
        // Startups & Innovation
        'startup', 'unicorn', 'venture capital', 'vc', 'funding', 'investment', 'ipo', 'innovation',
        'silicon valley', 'tech hub', 'entrepreneur', 'founder', 'ceo', 'disruption', 'saas',
        // Business & Finance
        'business', 'economy', 'finance', 'market', 'stock', 'stocks', 'wall street', 'nasdaq', 'dow',
        'trading', 'investor', 'earnings', 'revenue', 'profit', 'loss', 'merger', 'acquisition',
        'bankruptcy', 'layoff', 'hiring', 'jobs', 'employment', 'unemployment', 'recession', 'inflation',
        // Crypto & Digital
        'bitcoin', 'ethereum', 'cryptocurrency', 'nft', 'web3', 'defi', 'digital currency', 'crypto market',
        // Industry
        'retail', 'e-commerce', 'supply chain', 'manufacturing', 'automotive', 'energy', 'banking',
        'real estate', 'pharmaceutical', 'healthcare tech', 'fintech', 'edtech'
      ],
      sources: ['TechCrunch', 'The Verge', 'Bloomberg', 'CNBC', 'Wall Street Journal', 'Financial Times']
    },
    'tech': {
      title: 'Tech',
      description: 'AI, startups, cybersecurity, devices, and the platforms moving the industry.',
      aiPrompt: 'technology, AI, and startup news',
      image: 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=800&h=500&fit=crop',
      keywords: ['technology', 'ai', 'software', 'startup', 'cybersecurity', 'cloud', 'gadgets'],
      sources: ['The Verge', 'TechCrunch', 'Wired', 'MIT Technology Review', 'Ars Technica', 'Bloomberg Tech']
    },
    'business': {
      title: 'Business',
      description: 'Markets, the economy, dealmaking, and the companies setting the pace.',
      aiPrompt: 'business, markets, and finance news',
      image: 'https://images.unsplash.com/photo-1520607162513-77705c0f0d4a?w=800&h=500&fit=crop',
      keywords: ['business', 'markets', 'economy', 'stocks', 'earnings', 'ceo', 'merger'],
      sources: ['Bloomberg', 'CNBC', 'Wall Street Journal', 'Financial Times', 'Reuters', 'Fortune']
    },
    'lifestyle': {
      title: 'Lifestyle',
      description: 'Health, wellness, travel, and lifestyle trends.',
      aiPrompt: 'lifestyle, health, and wellness news',
      image: 'https://images.unsplash.com/photo-1506126613408-eca07ce68773?w=800&h=500&fit=crop',
      keywords: [
        // Health & Wellness
        'health', 'wellness', 'fitness', 'exercise', 'workout', 'gym', 'yoga', 'pilates', 'meditation',
        'mental health', 'therapy', 'mindfulness', 'stress', 'anxiety', 'sleep', 'nutrition', 'diet',
        'weight loss', 'healthy eating', 'organic', 'supplements', 'vitamins', 'medical', 'doctor',
        // Travel
        'travel', 'vacation', 'trip', 'destination', 'tourism', 'hotel', 'resort', 'airline', 'flight',
        'cruise', 'adventure', 'backpacking', 'beach', 'mountain', 'city break', 'wanderlust', 'explore',
        'airbnb', 'booking', 'travel tips', 'passport', 'visa', 'international',
        // Food & Dining
        'food', 'recipe', 'cooking', 'chef', 'restaurant', 'dining', 'cuisine', 'culinary', 'meal prep',
        'vegan', 'vegetarian', 'keto', 'paleo', 'gluten free', 'ingredient', 'baking', 'dessert',
        'wine', 'cocktail', 'coffee', 'foodie', 'michelin', 'food trends',
        // Fashion & Beauty
        'fashion', 'style', 'outfit', 'designer', 'runway', 'fashion week', 'beauty', 'makeup', 'skincare',
        'cosmetics', 'hair', 'salon', 'trending styles', 'wardrobe', 'accessories', 'jewelry',
        // Home & Design
        'home', 'interior design', 'decor', 'furniture', 'renovation', 'diy', 'gardening', 'organization',
        'minimalism', 'hygge', 'home improvement', 'real estate', 'apartment', 'house',
        // Lifestyle General
        'lifestyle', 'self care', 'personal development', 'productivity', 'habits', 'routine', 'balance',
        'work-life balance', 'relationships', 'dating', 'parenting', 'family', 'pets'
      ],
      sources: ['Health.com', 'WebMD', 'Travel + Leisure', 'Bon Appétit', 'Vogue', 'GQ']
    },
    'culture': {
      title: 'Culture',
      description: 'Arts, culture, society, and human interest stories.',
      aiPrompt: 'culture and arts news',
      image: 'https://images.unsplash.com/photo-1460661419201-fd4cecdf8a8b?w=800&h=500&fit=crop',
      keywords: [
        // Arts
        'art', 'artist', 'painting', 'sculpture', 'exhibition', 'gallery', 'museum', 'curator', 'collection',
        'contemporary art', 'modern art', 'installation', 'visual arts', 'street art', 'graffiti',
        'photography', 'photographer', 'photo', 'portrait', 'landscape photography',
        // Literature & Books
        'books', 'book', 'literature', 'author', 'writer', 'novel', 'fiction', 'non-fiction', 'poetry',
        'bestseller', 'publishing', 'publisher', 'literary', 'reading', 'library', 'bookshelf',
        'pulitzer', 'booker', 'national book award', 'memoir', 'biography',
        // Performance & Theatre
        'theatre', 'theater', 'play', 'broadway', 'west end', 'performance', 'dance', 'ballet', 'opera',
        'symphony', 'orchestra', 'classical music', 'jazz', 'performing arts',
        // Architecture & Design
        'architecture', 'architect', 'building', 'design', 'urban design', 'sustainable design',
        'landmark', 'historic', 'preservation', 'heritage', 'unesco',
        // Society & Culture
        'culture', 'cultural', 'society', 'social', 'community', 'tradition', 'heritage', 'identity',
        'diversity', 'inclusion', 'equality', 'human rights', 'activism', 'movement', 'protest',
        'generation', 'millennials', 'gen z', 'trends', 'phenomenon',
        // History & Education
        'history', 'historical', 'ancient', 'archaeology', 'discovery', 'excavation', 'artifact',
        'education', 'university', 'college', 'academic', 'research', 'study', 'science',
        // Philosophy & Ideas
        'philosophy', 'intellectual', 'essay', 'debate', 'discourse', 'ideology', 'theory',
        'psychology', 'sociology', 'anthropology', 'ethics', 'morality'
      ],
      sources: ['The New Yorker', 'The Atlantic', 'Smithsonian', 'Artsy', 'Hyperallergic', 'Literary Hub']
    }
  }

  const config = categoryConfig[category] || categoryConfig['top-stories']
  const categoryPath = `/category/${category}`
  const categoryNavGroup = NAV_ITEMS.find((item) =>
    Array.isArray(item.matchPaths) && item.matchPaths.includes(categoryPath)
  ) || null
  const categoryNavItems = Array.isArray(categoryNavGroup?.items) ? categoryNavGroup.items : []
  const categorySectionLabel = categoryNavGroup?.label || config.title
  const totalStoryCount = categoryNews.length + opinions.length + videos.length + podcasts.length

  useEffect(() => {
    let ignore = false

    // Each section shows as soon as its own data arrives, instead of every
    // section waiting for the slowest request (often podcasts, which sit at the
    // bottom of the page). Politics top stories still wait for the Compass
    // clusters, so the side-by-side view doesn't swap in after cards appear.
    const loadCategoryContent = () => {
      setLoading(true)
      setLoadingOpinions(true)
      setLoadingVideos(true)
      setLoadingPodcasts(true)
      setLoadingSocial(true)
      setStoryClusters([])
      setActiveStory(0)

      const rssCategory = resolveCategoryFeed(category)
      const isScopedCategory = Boolean(category && category !== 'top-stories')
      const keepInCategory = (items) => (
        isScopedCategory
          ? filterContentByCategory(items, category, 1, { strict: true })
          : items
      )
      // The category's own feed already fills a section of 6 in most cases;
      // only then is the general feed skipped (see newsService isEnough).
      const fetchOptions = isScopedCategory
        ? { isEnough: (items) => keepInCategory(items).length >= SECTION_ITEM_COUNT }
        : {}

      console.log(`[CategoryPage] Loading ${category} → RSS category: ${rssCategory}`)

      const settle = (promise, label, onDone) =>
        Promise.resolve(promise).then(
          (value) => {
            if (!ignore) onDone(value)
          },
          (error) => {
            if (ignore) return
            console.error(`[CategoryPage] ${label} fetch failed:`, error?.message || error)
            onDone(null)
          }
        )

      const toSection = (value, count) =>
        dedupeContentItems(keepInCategory(Array.isArray(value) ? value : [])).slice(0, count)

      // Headlines come from the category's curated section feed: on-topic,
      // no more than 3 of 10 from one outlet. The older feed plus the strict
      // client keyword filter is only a fallback, because that filter let one
      // outlet take over (Fast Company had 10 of 10 on Business, 12/17/2026).
      const newsPromise = fetchSectionFeed(category || 'top-stories', 'news').then((items) =>
        items.length >= SECTION_ITEM_COUNT
          ? { curated: true, items }
          : Promise.resolve(fetchRSSNews(rssCategory)).then((fallback) => ({ curated: false, items: fallback }))
      )
      const clusterPromise = isPoliticalCategory
        ? fetchStoryClusters({ type: 'news', category: 'politics', limit: 8 })
        : Promise.resolve([])

      settle(
        Promise.allSettled([newsPromise, clusterPromise]),
        'News',
        ([newsResult, clusterResult]) => {
          if (newsResult.status === 'rejected') {
            console.error('[CategoryPage] RSS fetch failed:', newsResult.reason?.message || newsResult.reason)
          }
          if (clusterResult.status === 'rejected') {
            console.error('[CategoryPage] Cluster fetch failed:', clusterResult.reason?.message || clusterResult.reason)
          }
          const news = newsResult.status === 'fulfilled' ? newsResult.value : { curated: false, items: [] }
          setCategoryNews(
            news.curated
              ? dedupeContentItems(news.items).slice(0, 15)
              : toSection(news.items, 15)
          )
          setStoryClusters(
            clusterResult.status === 'fulfilled' && Array.isArray(clusterResult.value)
              ? clusterResult.value
              : []
          )
          setLoading(false)
        }
      )

      // Opinions, videos, podcasts and social come from the category's curated
      // section feed (fresh, on-topic, mixed outlets). The older fetchers are
      // only a fallback for when that comes back empty.
      const sectionSlug = category || 'top-stories'
      const curatedOr = (type, fallback) =>
        fetchSectionFeed(sectionSlug, type).then((items) =>
          items.length > 0 ? items : Promise.resolve(fallback()).then((value) => toSection(value, SECTION_ITEM_COUNT))
        )

      settle(curatedOr('opinions', () => fetchOpinions(rssCategory, '', fetchOptions)), 'Opinion', (value) => {
        setOpinions(dedupeContentItems(value || []).slice(0, SECTION_ITEM_COUNT))
        setLoadingOpinions(false)
      })

      settle(curatedOr('videos', () => fetchVideos(rssCategory, '', fetchOptions)), 'Video', (value) => {
        setVideos(dedupeContentItems(value || []).slice(0, SECTION_ITEM_COUNT))
        setLoadingVideos(false)
      })

      settle(curatedOr('podcasts', () => fetchTrendingContent(rssCategory, '', fetchOptions)), 'Podcast', (value) => {
        setPodcasts(dedupeContentItems(value || []).slice(0, SECTION_ITEM_COUNT))
        setLoadingPodcasts(false)
      })

      settle(
        getSectionSocialPosts(sectionSlug, 6).then((posts) =>
          posts.length > 0 ? posts : getRandomTrendingPosts(6, '', category)
        ),
        'Social',
        (value) => {
          setSocialPosts(Array.isArray(value) ? value : [])
          setLoadingSocial(false)
        }
      )
    }

    loadCategoryContent()
    return () => {
      ignore = true
    }
  }, [category, config.title, isPoliticalCategory])

  return (
    <main className="main-content category-page">
      <PageBackBar
        shellClassName="topic-page-shell"
        fallbackTo="/news"
        breadcrumbs={[
          { label: 'Home', to: '/' },
          { label: config.title }
        ]}
        meta={`${totalStoryCount} pieces across all sections`}
      />

      <div className="category-hero">
        <div className="topic-page-shell category-hero-inner">
          <div className="category-hero-copy">
            <div className="category-hero-eyebrow">{categorySectionLabel} coverage</div>
            <h1 className="category-title">{config.title}</h1>
            <p className="category-description">{config.description}</p>

            {categoryNavItems.length > 0 && (
              <div className="category-mobile-subnav" aria-label={`${categorySectionLabel} topics`}>
                <Link to={categoryPath} className="category-mobile-subnav-link active">
                  Overview
                </Link>
                {categoryNavItems.map((item) => (
                  <Link key={item.slug} to={item.target} className="category-mobile-subnav-link">
                    {item.label}
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="page-body category-page-body">
        <AISummary 
          category={category}
          description={`AI-generated summary of ${config.aiPrompt}.`}
          categoryImage={config.image}
          categoryTitle={config.title}
          ignoreTopic={true}
        />

        <TopStories 
          topStories={categoryNews} 
          loading={loading}
          activeStory={activeStory}
          setActiveStory={setActiveStory}
          categoryTitle={config.title}
          categorySources={config.sources}
          categoryPath={`/category/${category}/all-news`}
          defaultPerspectiveView={isPoliticalCategory}
          showPerspectiveToggle={isPoliticalCategory}
          sideBySideClusters={isPoliticalCategory ? storyClusters : []}
          showCompassRatings={showCompass}
        />

        <AdBreak slot="home-feed-inline" houseAd="saves-time" />

        <Opinions
          opinions={opinions}
          loadingOpinions={loadingOpinions}
          categoryPath={`/category/${category}/all-opinions`}
        />

        <AdBreak slot="section-break" houseAd="flow" />

        <SocialMedia
          socialPosts={socialPosts}
          loadingSocial={loadingSocial}
        />

        <AdBreak slot="section-break" houseAd="all-angles" />

        <Videos
          videos={videos}
          loadingVideos={loadingVideos}
          categoryPath={`/category/${category}/all-videos`}
        />

        <AdBreak slot="section-break" houseAd="heard" />

        <Podcasts 
          podcasts={podcasts}
          loadingPodcasts={loadingPodcasts}
          categoryPath={`/category/${category}/all-podcasts`}
        />

        <AdBreak slot="section-break" houseAd={category === 'sports' ? 'sports' : 'follow'} />
      </div>
    </main>
  )
}

export default CategoryPage
