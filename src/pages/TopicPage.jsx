import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import AISummary from '../components/sections/AISummary'
import TopStories from '../components/sections/TopStories'
import Opinions from '../components/sections/Opinions'
import SocialMedia from '../components/sections/SocialMedia'
import Videos from '../components/sections/Videos'
import Podcasts from '../components/sections/Podcasts'
import AdBreak from '../components/common/AdBreak'
import PageBackBar from '../components/common/PageBackBar'
import { searchRSSContent } from '../rssService'
import { fetchSectionFeed } from '../services/sectionService'
import { getCachedSocialPosts, getSectionSocialPosts } from '../socialMediaService'
import { fetchStoryClusters } from '../services/clusterService'
import { dedupeContentItems } from '../utils/contentDeduplication'
import { filterItemsByTopic } from '../utils/topicFiltering'
import { getTopicPageConfig, getTopicSectionLabel } from '../utils/navigationConfig'
import './CategoryPage.css'

function TopicPage() {
  const { topicSlug } = useParams()
  const config = getTopicPageConfig(topicSlug)
  const sectionLabel = getTopicSectionLabel(topicSlug)
  const isPerspectiveEligibleTopic = sectionLabel === 'Politics' || topicSlug === 'us-news'
  const [topicNews, setTopicNews] = useState([])
  const [opinions, setOpinions] = useState([])
  const [videos, setVideos] = useState([])
  const [podcasts, setPodcasts] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadingOpinions, setLoadingOpinions] = useState(true)
  const [loadingVideos, setLoadingVideos] = useState(true)
  const [loadingPodcasts, setLoadingPodcasts] = useState(true)
  const [socialPosts, setSocialPosts] = useState([])
  const [storyClusters, setStoryClusters] = useState([])
  const [loadingSocial, setLoadingSocial] = useState(true)
  const [activeStory, setActiveStory] = useState(0)

  useEffect(() => {
    if (!config) {
      setTopicNews([])
      setOpinions([])
      setVideos([])
      setPodcasts([])
      setStoryClusters([])
      setLoading(false)
      setLoadingOpinions(false)
      setLoadingVideos(false)
      setLoadingPodcasts(false)
      setLoadingSocial(false)
      return
    }

    let ignore = false

    // Every section loads on its own from the curated section feeds
    // (sectionService / netlify/functions/section-feed-core.cjs), so one slow
    // or failed request never blanks or delays the rest of the page.
    const loadTopicContent = () => {
      setLoading(true)
      setLoadingOpinions(true)
      setLoadingVideos(true)
      setLoadingPodcasts(true)
      setLoadingSocial(true)

      const feedCategory = config.feedCategory || 'news'
      const topicQuery = config.query || config.title

      const cachedSocial = getCachedSocialPosts(`section:${topicSlug}`, 12, false)
      if (cachedSocial && cachedSocial.length > 0) {
        setSocialPosts(cachedSocial.slice(0, 6))
        setLoadingSocial(false)
      }

      const settle = (promise, apply, setLoadingFlag) =>
        promise
          .then((value) => { if (!ignore) apply(value) })
          .catch((error) => console.error(`Topic page section failed (${topicSlug}):`, error))
          .finally(() => { if (!ignore) setLoadingFlag(false) })

      // Headlines: the topic's curated feed. Only if that returns nothing at
      // all, fall back to a site search for the topic (also server-curated).
      settle(
        fetchSectionFeed(topicSlug, 'news').then(async (items) => {
          if (items.length > 0) return items
          const searched = await searchRSSContent(topicQuery, {
            preferFresh: true,
            strictSearch: true,
            relaxSearchFallback: false,
            minStrictResults: 4
          }).catch(() => [])
          return filterItemsByTopic(searched || [], topicQuery)
        }),
        (items) => setTopicNews(dedupeContentItems(items).slice(0, 15)),
        setLoading
      )
      settle(fetchSectionFeed(topicSlug, 'opinions'), (items) => setOpinions(items.slice(0, 6)), setLoadingOpinions)
      settle(fetchSectionFeed(topicSlug, 'videos'), (items) => setVideos(items.slice(0, 6)), setLoadingVideos)
      settle(fetchSectionFeed(topicSlug, 'podcasts'), (items) => setPodcasts(items.slice(0, 6)), setLoadingPodcasts)
      settle(getSectionSocialPosts(topicSlug, 6), (items) => setSocialPosts(items.slice(0, 6)), setLoadingSocial)

      if (isPerspectiveEligibleTopic) {
        fetchStoryClusters({ type: 'news', category: feedCategory, search: topicQuery, limit: 8 })
          .then((clusters) => { if (!ignore) setStoryClusters(Array.isArray(clusters) ? clusters : []) })
          .catch(() => { if (!ignore) setStoryClusters([]) })
      } else {
        setStoryClusters([])
      }
    }

    loadTopicContent()
    return () => { ignore = true }
  }, [config, topicSlug, isPerspectiveEligibleTopic])

  const sourceCount = useMemo(() => {
    const sources = [
      ...topicNews,
      ...opinions,
      ...videos,
      ...podcasts
    ].map((item) => String(item?.source || item?.author || '').trim()).filter(Boolean)

    return new Set(sources).size
  }, [opinions, podcasts, topicNews, videos])

  if (!config) {
    return (
      <main className="main-content category-page">
        <div className="category-hero">
          <h1 className="category-title">Topic Not Found</h1>
          <p className="category-description">This nav topic does not have a page definition yet.</p>
        </div>
      </main>
    )
  }

  const topicBasePath = `/topic/${topicSlug}`
  const totalStoryCount = topicNews.length + opinions.length + videos.length + podcasts.length

  const tabItems = [
    { label: 'All', href: '#topic-top' },
    { label: 'AI', href: '#summary' },
    { label: isPerspectiveEligibleTopic ? 'Side by Side' : 'Top Stories', href: '#news' },
    { label: 'Opinions', href: '#opinions' },
    { label: 'Social', href: '#social-media' },
    { label: 'Videos', href: '#videos' },
    { label: 'Podcasts', href: '#podcasts' }
  ]

  const sectionHref = sectionLabel === 'News' ? '/category/top-stories' : `/category/${sectionLabel.toLowerCase()}`

  return (
    <main className="main-content category-page topic-page" id="topic-top">
      <PageBackBar
        shellClassName="topic-page-shell"
        fallbackTo={sectionHref}
        breadcrumbs={[
          { label: 'Home', to: '/' },
          { label: sectionLabel, to: sectionHref },
          { label: config.title }
        ]}
        meta={`${totalStoryCount} pieces across all sections`}
      />

      <section className="topic-hero-shell">
        <div className="topic-page-shell topic-hero-inner-shell">
          <div className="topic-hero-copy">
            <div className="topic-hero-breadcrumb">Home • {sectionLabel} • {config.title}</div>
            <h1 className="topic-hero-title">{config.title}</h1>
            <p className="topic-hero-subtitle">{config.subtitle}</p>
            <div className="topic-hero-stats">
              <div className="topic-hero-stat">
                <span className="topic-hero-stat-value">{topicNews.length || 0}</span>
                <span className="topic-hero-stat-label">Stories</span>
              </div>
              <div className="topic-hero-stat">
                <span className="topic-hero-stat-value">{sourceCount || 0}</span>
                <span className="topic-hero-stat-label">Sources</span>
              </div>
              <div className="topic-hero-stat">
                <span className="topic-hero-stat-value">{socialPosts.length || 0}</span>
                <span className="topic-hero-stat-label">Social</span>
              </div>
              <div className="topic-hero-stat">
                <span className="topic-hero-stat-value">{podcasts.length || 0}</span>
                <span className="topic-hero-stat-label">Podcasts</span>
              </div>
            </div>
          </div>

          <div className="topic-hero-image-wrap">
            <img src={config.image} alt={config.title} className="topic-hero-image" />
          </div>
        </div>
      </section>

      <div className="topic-page-tabs">
        <div className="topic-page-shell topic-page-tabs-inner">
          {tabItems.map((item) => (
            <a key={item.label} href={item.href} className="topic-page-tab-pill">{item.label}</a>
          ))}
        </div>
      </div>

      <div className="page-body category-page-body topic-page-body">
        <AISummary
          category={topicSlug}
          description={`AI-generated summary of the latest coverage around ${config.title}.`}
          categoryImage={config.image}
          categoryTitle={config.title}
          ignoreTopic={true}
        />

        <TopStories
          topStories={topicNews}
          loading={loading}
          activeStory={activeStory}
          setActiveStory={setActiveStory}
          categoryTitle={config.title}
          categoryPath={`${topicBasePath}/all-news`}
          defaultPerspectiveView={isPerspectiveEligibleTopic}
          showPerspectiveToggle={isPerspectiveEligibleTopic}
          sideBySideClusters={isPerspectiveEligibleTopic ? storyClusters : []}
          sideBySideTitle="Top Stories - Side by Side"
          seeMoreLabel={`See all ${config.title} stories →`}
        />

        <AdBreak slot="home-feed-inline" houseAd="saves-time" />

        <Opinions
          opinions={opinions}
          loadingOpinions={loadingOpinions}
          categoryPath={`${topicBasePath}/all-opinions`}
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
          categoryPath={`${topicBasePath}/all-videos`}
        />

        <AdBreak slot="section-break" houseAd="heard" />

        <Podcasts
          podcasts={podcasts}
          loadingPodcasts={loadingPodcasts}
          categoryPath={`${topicBasePath}/all-podcasts`}
        />

        <AdBreak slot="section-break" houseAd="follow" />
      </div>
    </main>
  )
}

export default TopicPage