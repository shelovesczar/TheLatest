import { useState, useEffect, useRef, useCallback } from "react";
import { useSearch } from "../context/SearchContext";
import { useParams } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faChevronLeft,
  faChevronRight,
} from "@fortawesome/free-solid-svg-icons";
import AdBreak from "../components/common/AdBreak";
import { fetchOpinions } from "../newsService";
import { searchRSSContent, fetchRSSOpinions } from "../rssService";
import { getImageProps } from "../utils/imageUtils";
import { getCategoryConfig } from "../utils/categoryConfig";
import { filterContentByCategory } from "../utils/categoryFiltering";
import { dedupeContentItems } from "../utils/contentDeduplication";
import { deriveMediaOutlet } from "../utils/sourceUtils";
import { matchesTopicQuery } from "../utils/topicFiltering";
import { getTopicPageConfig } from "../utils/navigationConfig";
import { formatDateOnly, resolvePublishedTimestamp } from "../utils/dateUtils";
import { resolveContentHref } from "../utils/storyRouting";
import { getGeneratedContentLabel } from "../utils/contentLabels";
import {
  getSourceProfile,
  getTrustDescriptorForProfile,
  TRUTH_SCORE_ENABLED,
} from "../utils/sourceProfiles";
import PageBackBar from "../components/common/PageBackBar";
import { isCompassHiddenForCategory } from "../utils/compassVisibility";
import "./AllNewsPage.css";

function toTextValue(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (Array.isArray(value))
    return value.map(toTextValue).filter(Boolean).join(", ");
  if (typeof value === "object" && typeof value._ === "string") return value._;
  return "";
}

const PERSPECTIVE_METHOD_LABELS = {
  "ai-headline": "AI estimate from headline and summary framing",
  "source-map": "Source map estimate from outlet profile",
  unclassified: "Compass reading not classified with enough confidence",
};

function resolveStoryPerspective(article = {}, fallbackProfile = null) {
  const explicitKey = String(article?.perspectiveKey || "")
    .trim()
    .toLowerCase();
  if (explicitKey && explicitKey !== "unknown") {
    return {
      key: explicitKey,
      label: String(article?.perspectiveLabel || "Unclassified").trim(),
      method: String(article?.perspectiveMethod || "source-map")
        .trim()
        .toLowerCase(),
    };
  }

  const profile = fallbackProfile || getSourceProfile(article);
  if (profile?.perspectiveKey && profile.perspectiveKey !== "unknown") {
    return {
      key: profile.perspectiveKey,
      label: profile.perspectiveLabel,
      method: "source-map",
    };
  }

  return null;
}

function enrichOpinionItem(item) {
  const sourceProfile = getSourceProfile(item);
  return {
    ...item,
    sourceProfile,
    sourceDisplayName:
      sourceProfile?.displayName || item?.source || "Opinion Desk",
    sourceFilterLabel:
      sourceProfile?.displayName || item?.source || "Opinion Desk",
    trust: getTrustDescriptorForProfile(sourceProfile),
    perspective: resolveStoryPerspective(item, sourceProfile),
  };
}

function AllOpinionsPage({ category = null }) {
  const { categoryName, topicSlug } = useParams();
  const { topic, hasActiveTopic } = useSearch();
  const [opinions, setOpinions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedSource, setSelectedSource] = useState("ALL");
  const [visibleCount, setVisibleCount] = useState(8);
  const LOAD_MORE_SIZE = 8;
  const sourceTickerRef = useRef(null);

  const truncateText = (text, maxLength) => {
    if (!text) return "";
    if (text.length <= maxLength) return text;
    return `${text.substring(0, maxLength).trim()}...`;
  };

  const topicConfig = getTopicPageConfig(topicSlug);
  const activeTopicQuery =
    topicConfig?.query || (hasActiveTopic ? topic : null);
  const showCompass = !isCompassHiddenForCategory(categoryName || category);
  const filterContext =
    categoryName || category || topicConfig?.slug || activeTopicQuery;
  const categoryConfig = topicConfig
    ? {
        title: topicConfig.title,
        newsTitle: `${topicConfig.title} Opinions`,
        subtitle: topicConfig.subtitle,
        image: topicConfig.image,
      }
    : getCategoryConfig(filterContext);

  const loadOpinions = useCallback(async () => {
    setLoading(true);
    try {
      const normalizeOpinionItem = (item) => ({
        ...item,
        title: toTextValue(item?.title),
        description: toTextValue(item?.description),
        content: toTextValue(item?.content),
        type: toTextValue(item?.type),
        author: toTextValue(item?.author),
        source:
          deriveMediaOutlet({
            source: toTextValue(item?.source),
            url: toTextValue(item?.link || item?.url),
          }) || "Opinion Desk",
        category: toTextValue(item?.category),
        publishedAt: resolvePublishedTimestamp(item),
        link: toTextValue(item?.link || item?.url),
        image: toTextValue(item?.image) || toTextValue(item?.thumbnail),
      });

      if (activeTopicQuery && activeTopicQuery.trim().length > 0) {
        const searchResults = await searchRSSContent(activeTopicQuery);
        const normalizedResults = (
          Array.isArray(searchResults) ? searchResults : []
        ).map(normalizeOpinionItem);
        let topicOpinions = dedupeContentItems(
          normalizedResults.filter((item) => {
            const typeText = toTextValue(item?.type).toLowerCase();
            const categoryText = toTextValue(item?.category).toLowerCase();
            const sourceText = toTextValue(item?.source).toLowerCase();
            return (
              typeText === "opinion" ||
              categoryText.includes("opinion") ||
              categoryText.includes("commentary") ||
              categoryText.includes("editorial") ||
              sourceText.includes("opinion")
            );
          }),
        );

        const MIN_TOPIC_OPINIONS = 20;
        if (topicOpinions.length < MIN_TOPIC_OPINIONS) {
          const opinionsPool = await fetchRSSOpinions();
          const supplemental = (Array.isArray(opinionsPool) ? opinionsPool : [])
            .map(normalizeOpinionItem)
            .filter((item) => matchesTopicQuery(item, activeTopicQuery));
          topicOpinions = dedupeContentItems([
            ...topicOpinions,
            ...supplemental,
          ]);
        }

        if (topicOpinions.length < MIN_TOPIC_OPINIONS) {
          const generatedFallback = await fetchOpinions(null, activeTopicQuery);
          topicOpinions = dedupeContentItems([
            ...topicOpinions,
            ...(Array.isArray(generatedFallback) ? generatedFallback : []).map(
              normalizeOpinionItem,
            ),
          ]);
        }

        setOpinions(dedupeContentItems(topicOpinions).map(enrichOpinionItem));
      } else {
        const opinionsData = await fetchOpinions(filterContext);
        const normalizedOpinions = (
          Array.isArray(opinionsData) ? opinionsData : []
        ).map(normalizeOpinionItem);

        let filtered = normalizedOpinions;
        if (filterContext) {
          filtered = filterContentByCategory(
            normalizedOpinions,
            filterContext,
            1,
            { strict: true },
          );
        }

        setOpinions(dedupeContentItems(filtered).map(enrichOpinionItem));
      }
    } catch (error) {
      console.error("Error loading opinions:", error);
      setOpinions([]);
    } finally {
      setLoading(false);
    }
  }, [activeTopicQuery, filterContext]);

  useEffect(() => {
    loadOpinions();
  }, [loadOpinions]);

  useEffect(() => {
    if (
      selectedSource !== "ALL" &&
      !opinions.some((item) => item.sourceFilterLabel === selectedSource)
    ) {
      setSelectedSource("ALL");
    }
  }, [opinions, selectedSource]);

  const sourceCounts = opinions.reduce((accumulator, item) => {
    const key = item.sourceFilterLabel;
    if (!key) return accumulator;
    accumulator[key] = (accumulator[key] || 0) + 1;
    return accumulator;
  }, {});
  const sourceEntries = Object.entries(sourceCounts).sort((left, right) => {
    if (right[1] !== left[1]) return right[1] - left[1];
    return left[0].localeCompare(right[0]);
  });
  const filteredOpinions =
    selectedSource === "ALL"
      ? opinions
      : opinions.filter((item) => item.sourceFilterLabel === selectedSource);

  const handleSourceClick = (source) => {
    setSelectedSource(source);
    setVisibleCount(8);
  };

  const scrollTickerLeft = () => {
    sourceTickerRef.current?.scrollBy({ left: -240, behavior: "smooth" });
  };

  const scrollTickerRight = () => {
    sourceTickerRef.current?.scrollBy({ left: 240, behavior: "smooth" });
  };

  const leadStory = filteredOpinions[0];
  const leadStoryHref = leadStory ? resolveContentHref(leadStory) : "";
  const featuredStories = filteredOpinions.slice(1, 4);
  const latestStoriesAll = filteredOpinions.slice(4);
  const latestStories = latestStoriesAll.slice(0, visibleCount);
  const hasMore = visibleCount < latestStoriesAll.length;
  const remaining = latestStoriesAll.length - visibleCount;
  const quickUpdates = filteredOpinions.slice(0, 8);
  const topicRoute = topicSlug ? `/topic/${topicSlug}` : "";
  const categoryRoute =
    categoryName || category ? `/category/${categoryName || category}` : "";
  const fallbackTo = topicRoute || categoryRoute || "/opinions";
  const breadcrumbs = [
    { label: "Home", to: "/" },
    topicRoute
      ? { label: categoryConfig.title, to: topicRoute }
      : categoryRoute
        ? { label: categoryConfig.title, to: categoryRoute }
        : { label: "Opinions", to: "/opinions" },
    { label: "All Opinions" },
  ];

  return (
    <div className="all-news-page">
      <PageBackBar
        shellClassName="all-news-hero-inner"
        fallbackTo={fallbackTo}
        breadcrumbs={breadcrumbs}
        meta={`${filteredOpinions.length} opinions in this feed`}
      />

      <div className="all-news-hero">
        <div className="all-news-hero-inner">
          <h1 className="all-news-title">
            Top {categoryConfig.title} Opinions
          </h1>
          <p className="all-news-subtitle">Select Source(s)</p>
          <div className="all-news-hero-stats">
            <div className="hero-stat">
              <span className="hero-stat-value">{filteredOpinions.length}</span>
              <span className="hero-stat-label">Opinions</span>
            </div>
            <div className="hero-stat">
              <span className="hero-stat-value">{sourceEntries.length}</span>
              <span className="hero-stat-label">Voices</span>
            </div>
            <div className="hero-stat">
              <span className="hero-stat-value">
                {selectedSource === "ALL" ? "All" : selectedSource}
              </span>
              <span className="hero-stat-label">Feed</span>
            </div>
          </div>
        </div>
      </div>

      <div className="source-filter-container">
        <div className="source-filter-header">
          <h2 className="source-filter-title">Author / Source Ticker</h2>
          <span className="source-filter-count">
            {selectedSource === "ALL"
              ? `${sourceEntries.length} source families active across ${opinions.length} opinions`
              : `${filteredOpinions.length} opinions from ${selectedSource}`}
          </span>
        </div>
        <div className="source-ticker-row">
          <button
            className="slider-btn ticker-btn"
            onClick={scrollTickerLeft}
            aria-label="Scroll sources left"
          >
            <FontAwesomeIcon icon={faChevronLeft} />
          </button>
          <div className="source-pills" ref={sourceTickerRef}>
            <button
              className={`source-pill ${selectedSource === "ALL" ? "active" : ""}`}
              onClick={() => handleSourceClick("ALL")}
            >
              All sources
              <span className="source-pill-count">{opinions.length}</span>
            </button>
            {sourceEntries.map(([source, count]) => (
              <button
                key={source}
                className={`source-pill ${selectedSource === source ? "active" : ""}`}
                onClick={() => handleSourceClick(source)}
                title={`${count} opinion${count === 1 ? "" : "s"} from ${source}`}
              >
                {source}
                <span className="source-pill-count">{count}</span>
              </button>
            ))}
          </div>
          <button
            className="slider-btn ticker-btn"
            onClick={scrollTickerRight}
            aria-label="Scroll sources right"
          >
            <FontAwesomeIcon icon={faChevronRight} />
          </button>
        </div>
      </div>

      <div className="all-news-content">
        {loading ? (
          <div className="loading-state">Loading opinions...</div>
        ) : filteredOpinions.length === 0 ? (
          <div className="no-results">
            <p>
              No opinion pieces found
              {filterContext ? ` for "${filterContext}"` : ""}.
            </p>
          </div>
        ) : (
          <>
            <section className="all-news-top-grid">
              {leadStory && (
                <article className="lead-story-card">
                  {leadStory.image && (
                    <a
                      href={leadStoryHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="lead-story-image"
                    >
                      <img
                        {...getImageProps(
                          leadStory.image,
                          leadStory.title,
                          "opinions",
                        )}
                      />
                    </a>
                  )}
                  <div className="lead-story-content">
                    <div className="news-card-meta lead-story-meta">
                      <span className="news-card-source">
                        {leadStory.author ||
                          leadStory.category ||
                          leadStory.sourceDisplayName}
                      </span>
                      {getGeneratedContentLabel(leadStory) && (
                        <span className="news-card-time">
                          {getGeneratedContentLabel(leadStory)}
                        </span>
                      )}
                      {leadStory.publishedAt && (
                        <span className="news-card-time">
                          {formatDateOnly(leadStory.publishedAt)}
                        </span>
                      )}
                    </div>
                    <div className="story-context-row">
                      <span className="story-context-source">
                        {leadStory.sourceDisplayName}
                      </span>
                      {showCompass && leadStory.perspective ? (
                        <span
                          className={`story-perspective-pill story-perspective-pill--${leadStory.perspective.key}`}
                          title={
                            PERSPECTIVE_METHOD_LABELS[
                              leadStory.perspective.method
                            ] || PERSPECTIVE_METHOD_LABELS["source-map"]
                          }
                        >
                          {leadStory.perspective.label}
                        </span>
                      ) : null}
                      {TRUTH_SCORE_ENABLED && (
                        <span
                          className={`story-trust-pill story-trust-pill--${leadStory.trust.band}`}
                          title={leadStory.trust.rationale}
                        >
                          {leadStory.trust.shortLabel}
                        </span>
                      )}
                    </div>
                    <a
                      href={leadStoryHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="lead-story-headline-link"
                    >
                      <h2 className="lead-story-headline">{leadStory.title}</h2>
                    </a>
                    <p className="lead-story-description">
                      {truncateText(
                        leadStory.description || leadStory.content || "",
                        260,
                      )}
                    </p>
                    <div className="lead-story-footer">
                      <span className="lead-story-source">
                        By {leadStory.author || leadStory.source}
                      </span>
                      <a
                        href={leadStoryHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="read-more-link"
                      >
                        Read opinion →
                      </a>
                    </div>
                  </div>
                </article>
              )}

              <aside className="all-news-ad-panel" aria-label="Advertisement">
                <AdBreak
                  slot="article-sidebar"
                  campaignIndex={1}
                  variationKey="all-opinions-top"
                />
              </aside>
            </section>

            {featuredStories.length > 0 && (
              <section className="secondary-stories-grid">
                {featuredStories.map((item, index) => (
                  <article
                    key={`${item.link || item.title}-${index}`}
                    className="secondary-story-card"
                  >
                    {item.image && (
                      <a
                        href={resolveContentHref(item)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="secondary-story-image"
                      >
                        <img
                          {...getImageProps(item.image, item.title, "opinions")}
                        />
                      </a>
                    )}
                    <div className="secondary-story-content">
                      <div className="news-card-meta">
                        <span className="news-card-source">
                          {item.author || item.sourceDisplayName}
                        </span>
                        {getGeneratedContentLabel(item) && (
                          <span className="news-card-time">
                            {getGeneratedContentLabel(item)}
                          </span>
                        )}
                        {item.publishedAt && (
                          <span className="news-card-time">
                            {formatDateOnly(item.publishedAt)}
                          </span>
                        )}
                      </div>
                      <div className="story-context-row">
                        <span className="story-context-source">
                          {item.sourceDisplayName}
                        </span>
                        {showCompass && item.perspective ? (
                          <span
                            className={`story-perspective-pill story-perspective-pill--${item.perspective.key}`}
                            title={
                              PERSPECTIVE_METHOD_LABELS[
                                item.perspective.method
                              ] || PERSPECTIVE_METHOD_LABELS["source-map"]
                            }
                          >
                            {item.perspective.label}
                          </span>
                        ) : null}
                        {TRUTH_SCORE_ENABLED && (
                          <span
                            className={`story-trust-pill story-trust-pill--${item.trust.band}`}
                            title={item.trust.rationale}
                          >
                            {item.trust.shortLabel}
                          </span>
                        )}
                      </div>
                      <a
                        href={resolveContentHref(item)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="secondary-story-link"
                      >
                        <h3 className="secondary-story-headline">
                          {item.title}
                        </h3>
                      </a>
                    </div>
                  </article>
                ))}
              </section>
            )}

            <section className="latest-news-layout">
              <div className="latest-news-column">
                <div className="panel-header latest-news-header">
                  <span className="panel-kicker">Live Commentary</span>
                  <h2 className="panel-title">Latest Opinions</h2>
                </div>

                <div className="latest-news-list">
                  {(latestStories.length > 0
                    ? latestStories
                    : filteredOpinions.slice(1)
                  ).map((item, index) => {
                    const isLast =
                      index === latestStories.length - 1 && hasMore;
                    const href = resolveContentHref(item);
                    return (
                      <article
                        key={`${item.link || item.title}-${index}`}
                        className={`latest-story-card${isLast ? " latest-story-card--fade" : ""}`}
                      >
                        {item.image && (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="latest-story-image"
                          >
                            <img
                              {...getImageProps(
                                item.image,
                                item.title,
                                "opinions",
                              )}
                            />
                          </a>
                        )}
                        <div className="latest-story-content">
                          <div className="news-card-meta">
                            <span className="news-card-source">
                              {item.author || item.sourceDisplayName}
                            </span>
                            {getGeneratedContentLabel(item) && (
                              <span className="news-card-time">
                                {getGeneratedContentLabel(item)}
                              </span>
                            )}
                            {item.publishedAt && (
                              <span className="news-card-time">
                                {formatDateOnly(item.publishedAt)}
                              </span>
                            )}
                          </div>
                          <div className="story-context-row">
                            <span className="story-context-source">
                              {item.sourceDisplayName}
                            </span>
                            {showCompass && item.perspective ? (
                              <span
                                className={`story-perspective-pill story-perspective-pill--${item.perspective.key}`}
                                title={
                                  PERSPECTIVE_METHOD_LABELS[
                                    item.perspective.method
                                  ] || PERSPECTIVE_METHOD_LABELS["source-map"]
                                }
                              >
                                {item.perspective.label}
                              </span>
                            ) : null}
                            {TRUTH_SCORE_ENABLED && (
                              <span
                                className={`story-trust-pill story-trust-pill--${item.trust.band}`}
                                title={item.trust.rationale}
                              >
                                {item.trust.shortLabel}
                              </span>
                            )}
                          </div>
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="latest-story-link"
                          >
                            <h3 className="latest-story-headline">
                              {item.title}
                            </h3>
                          </a>
                          {item.description && (
                            <p className="latest-story-description">
                              {truncateText(item.description, 180)}
                            </p>
                          )}
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="read-more-link"
                          >
                            Continue reading →
                          </a>
                        </div>
                      </article>
                    );
                  })}
                </div>

                {hasMore && (
                  <div className="load-more-container">
                    <button
                      className="load-more-btn"
                      onClick={() => setVisibleCount((c) => c + LOAD_MORE_SIZE)}
                    >
                      Show {Math.min(remaining, LOAD_MORE_SIZE)} more
                      <span className="load-more-total">
                        ({remaining} remaining)
                      </span>
                    </button>
                  </div>
                )}
              </div>

              <aside className="quick-updates-panel">
                <div className="panel-header">
                  <span className="panel-kicker">Opinion Wire</span>
                  <h2 className="panel-title">Quick Takes</h2>
                </div>

                <div className="quick-updates-list">
                  {quickUpdates.map((item, index) => (
                    <a
                      key={`${item.link || item.title}-quick-${index}`}
                      href={item.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="quick-update-item"
                    >
                      <span className="quick-update-source">
                        {item.author || item.sourceDisplayName}
                      </span>
                      <div className="quick-update-context">
                        {showCompass && item.perspective ? (
                          <span
                            className={`story-perspective-pill story-perspective-pill--${item.perspective.key}`}
                            title={
                              PERSPECTIVE_METHOD_LABELS[
                                item.perspective.method
                              ] || PERSPECTIVE_METHOD_LABELS["source-map"]
                            }
                          >
                            {item.perspective.label}
                          </span>
                        ) : null}
                        {TRUTH_SCORE_ENABLED && (
                          <span
                            className={`story-trust-pill story-trust-pill--${item.trust.band}`}
                            title={item.trust.rationale}
                          >
                            {item.trust.shortLabel}
                          </span>
                        )}
                      </div>
                      <h3 className="quick-update-headline">
                        {truncateText(item.title, 88)}
                      </h3>
                      {item.publishedAt && (
                        <span className="quick-update-time">
                          {formatDateOnly(item.publishedAt)}
                        </span>
                      )}
                    </a>
                  ))}
                </div>
              </aside>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

export default AllOpinionsPage;
