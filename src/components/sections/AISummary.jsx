import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSearch } from "../../context/SearchContext";
import {
  generateAISummary,
  getCachedSummary,
  cacheSummary,
  getSharedSummary,
  getSummaryHistory,
  persistSharedSummary,
} from "../../services/aiService";
import SummaryRailAd from "./SummaryRailAd";
import { SUMMARY_RAIL_PROMOS } from "./SummaryRailAd.promos";
import { isCompassHiddenForCategory } from "../../utils/compassVisibility";
import "./AISummary.css";

const SUMMARY_CACHE_VERSION = "v6";
const HISTORY_PAGE_SIZE = 12;

// "Today, 3:00 PM", "Yesterday, 9:00 AM" or "Mon, Dec 8, 3:00 PM".
const formatBriefingTime = (timestamp, now = new Date()) => {
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return "";
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const startOfDay = (value) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const daysAgo = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  if (daysAgo === 0) return `Today, ${time}`;
  if (daysAgo === 1) return `Yesterday, ${time}`;
  const day = date.toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  return `${day}, ${time}`;
};
// Different pages open on different promos (stable per category), so a reader
// moving between sections doesn't see the same one first everywhere.
const getRailStartIndex = (category = "") =>
  Array.from(String(category || "home")).reduce(
    (total, char) => total + char.charCodeAt(0),
    0,
  );

// The Compass is switched off on non-political categories, so don't advertise it there.
const getRailPromos = (category = "") =>
  isCompassHiddenForCategory(category)
    ? SUMMARY_RAIL_PROMOS.filter((promo) => promo.id !== "compass")
    : SUMMARY_RAIL_PROMOS;

const getSummaryAdDensity = (height = 0) => {
  if (height >= 440) return "expanded";
  if (height >= 320) return "balanced";
  return "compact";
};

const buildCompactSummaryText = (
  text = "",
  maxSentences = 2,
  maxChars = 460,
) => {
  const normalized = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return "";

  // Split on sentence-ending punctuation only when it's followed by
  // whitespace and the start of a new sentence — a bare match on [.!?] would
  // also break on decimal points (e.g. "$17.1 billion"), silently truncating
  // everything after the decimal and losing real content.
  const sentences = normalized
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'])/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
  if (sentences.length === 0) sentences.push(normalized);
  const shortened = sentences.slice(0, maxSentences).join(" ");

  if (shortened.length <= maxChars) return shortened;

  const clipped = shortened.slice(0, maxChars).trim();
  const lastSpace = clipped.lastIndexOf(" ");
  const safeClip =
    lastSpace > maxChars * 0.65 ? clipped.slice(0, lastSpace) : clipped;
  return `${safeClip.replace(/[,:;-]+$/, "")}...`;
};

const getDynamicSummaryLineHeight = (textLength = 0) => {
  if (textLength > 360) return "1.42";
  if (textLength > 220) return "1.46";
  return "1.5";
};

const formatSourceList = (sources = []) => {
  if (sources.length === 0) return "";
  if (sources.length === 1) return sources[0];
  if (sources.length === 2) return `${sources[0]} and ${sources[1]}`;
  return `${sources.slice(0, -1).join(", ")}, and ${sources[sources.length - 1]}`;
};

const buildSummaryNote = (summaryData) => {
  const sources = Array.isArray(summaryData?.sources)
    ? summaryData.sources.filter(Boolean).slice(0, 4)
    : [summaryData?.source].filter(Boolean);

  if (sources.length === 0) {
    return {
      prefix: "Briefing based on current reporting signals.",
      sourcesText: "",
      suffix: " Verify fast-moving details with primary reporting.",
    };
  }

  return {
    prefix: "Briefing based on reporting signals from ",
    sourcesText: formatSourceList(sources),
    suffix: ".",
  };
};

function AISummary({
  category = "general",
  description,
  categoryTitle,
  ignoreTopic = false,
  onSummaryDataChange = null,
  layout = "default",
}) {
  const { topic, hasActiveTopic } = useSearch();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [summaryData, setSummaryData] = useState(null);
  const [adDensity, setAdDensity] = useState("balanced");
  const summaryCardRef = useRef(null);
  const historyPanelId = useId();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyEntries, setHistoryEntries] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyVisibleCount, setHistoryVisibleCount] = useState(HISTORY_PAGE_SIZE);
  const [expandedBriefing, setExpandedBriefing] = useState(null);

  // Determine if we should use topic or category
  const useTopicFilter = !ignoreTopic && hasActiveTopic;

  useEffect(() => {
    const node = summaryCardRef.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;

    const observer = new ResizeObserver((entries) => {
      const nextHeight =
        entries[0]?.contentRect?.height ||
        node.getBoundingClientRect().height ||
        0;
      setAdDensity(getSummaryAdDensity(nextHeight));
    });

    observer.observe(node);
    setAdDensity(getSummaryAdDensity(node.getBoundingClientRect().height || 0));

    return () => observer.disconnect();
  }, [summaryData, description, topic, category]);

  const buildSummaryCacheKey = useCallback((searchTopic, contextCategory) => {
    const scopedKey =
      contextCategory && searchTopic
        ? `${searchTopic}_${contextCategory}`
        : searchTopic || contextCategory || "";
    return `${SUMMARY_CACHE_VERSION}_${scopedKey}`;
  }, []);

  const refreshSummary = useCallback(
    async ({ force = false } = {}) => {
      setIsRefreshing(true);
      try {
        const searchTopic = useTopicFilter ? topic : "";
        const contextCategory =
          category && category !== "general" ? category : null;
        const summaryRequest = {
          topic: searchTopic,
          category: contextCategory,
          enforceCategory: Boolean(contextCategory),
        };

        const shared = await getSharedSummary(summaryRequest, {
          refresh: force,
        });
        if (shared && (!shared.isFallback || shared.refreshing)) {
          setSummaryData(shared);
          return;
        }

        if (!force) {
          const refreshedShared = await getSharedSummary(summaryRequest, {
            refresh: true,
          });
          if (
            refreshedShared &&
            (!refreshedShared.isFallback || refreshedShared.refreshing)
          ) {
            setSummaryData(refreshedShared);
            return;
          }
        }

        const result = await generateAISummary(summaryRequest);

        if (result) {
          setSummaryData(result);

          if (!result.isFallback && !result.modelFree) {
            const cacheKey = buildSummaryCacheKey(searchTopic, contextCategory);
            const summaryPayload = {
              ...result,
              scopeCategory: contextCategory || null,
            };

            cacheSummary(cacheKey, summaryPayload);
            await persistSharedSummary(summaryRequest, summaryPayload);
          }
        }
      } catch (error) {
        console.error("Error refreshing AI summary:", error);
      } finally {
        setIsRefreshing(false);
      }
    },
    [buildSummaryCacheKey, category, topic, useTopicFilter],
  );

  const loadSummary = useCallback(async () => {
    const searchTopic = useTopicFilter ? topic : "";
    const contextCategory =
      category && category !== "general" ? category : null;
    const summaryRequest = {
      topic: searchTopic,
      category: contextCategory,
      enforceCategory: Boolean(contextCategory),
    };

    // Create cache key that includes both topic and category
    const cacheKey = buildSummaryCacheKey(searchTopic, contextCategory);

    // Try to get cached summary first
    const cached = getCachedSummary(cacheKey);
    const cacheMatchesScope =
      !contextCategory || cached?.scopeCategory === contextCategory;
    const hasStrongCachedSummary =
      cached && !cached.isFallback && !cached.modelFree && cacheMatchesScope;

    if (hasStrongCachedSummary) {
      setSummaryData(cached);
    }

    const shared = await getSharedSummary(summaryRequest);
    if (shared && (!shared.isFallback || shared.refreshing)) {
      setSummaryData(shared);

      if (!shared.isFallback) {
        cacheSummary(cacheKey, {
          ...shared,
          scopeCategory: contextCategory || null,
        });
      }
      return;
    }

    if (hasStrongCachedSummary) {
      return;
    }

    await refreshSummary({ force: true });
  }, [buildSummaryCacheKey, category, refreshSummary, topic, useTopicFilter]);

  useEffect(() => {
    const interval = setInterval(
      () => {
        refreshSummary();
      },
      60 * 60 * 1000,
    );

    return () => clearInterval(interval);
  }, [refreshSummary]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (typeof onSummaryDataChange === "function") {
      onSummaryDataChange(summaryData);
    }
  }, [onSummaryDataChange, summaryData]);

  const handleRefresh = () => {
    refreshSummary({ force: true });
  };

  // Earlier briefings load only when the reader opens them, so they add
  // nothing to page load. A new page or topic starts closed again.
  useEffect(() => {
    setHistoryOpen(false);
    setHistoryEntries(null);
    setExpandedBriefing(null);
    setHistoryVisibleCount(HISTORY_PAGE_SIZE);
  }, [category, topic, useTopicFilter]);

  const toggleHistory = async () => {
    const opening = !historyOpen;
    setHistoryOpen(opening);
    if (!opening || historyEntries !== null || historyLoading) return;

    setHistoryLoading(true);
    const contextCategory = category && category !== "general" ? category : null;
    const entries = await getSummaryHistory({
      topic: useTopicFilter ? topic : "",
      category: contextCategory,
    });
    setHistoryEntries(entries);
    setHistoryLoading(false);
  };

  // The briefing on screen is usually the newest saved one; list the rest.
  const earlierBriefings = (historyEntries || []).filter(
    (entry) =>
      !(
        entry.headline === summaryData?.headline &&
        entry.summary === summaryData?.summary
      ),
  );

  const formatCategoryLabel = () => {
    const label = categoryTitle || category || "general";
    return String(label).replace(/-/g, " ").trim();
  };

  const getHeadline = () => {
    if (summaryData?.headline) {
      return summaryData.headline;
    }

    if (useTopicFilter) {
      return `${topic}: Latest Developments`;
    }

    return category === "general"
      ? "Today's Top Stories: Quick Brief"
      : `Latest ${formatCategoryLabel()} Brief`;
  };

  const getCoverageUrl = () => {
    const candidate = String(summaryData?.url || "").trim();
    if (!candidate) return "/all-news";
    if (/^https?:\/\//i.test(candidate)) return candidate;
    return "/all-news";
  };

  const coverageUrl = getCoverageUrl();
  const isExternalCoverage = /^https?:\/\//i.test(coverageUrl);
  const summaryBodyText = useMemo(
    () =>
      buildCompactSummaryText(
        summaryData?.summary || description || "Loading AI summary...",
        3,
        600,
      ),
    [description, summaryData?.summary],
  );
  const summaryLineHeight = useMemo(
    () => getDynamicSummaryLineHeight(summaryBodyText.length),
    [summaryBodyText],
  );
  const providerLabel = summaryData?.provider || "AI Summary";
  const providerDisplay = providerLabel.startsWith("Claude")
    ? "Claude by Anthropic"
    : providerLabel;
  const briefingLabel = useTopicFilter
    ? topic.toUpperCase()
    : category === "general"
      ? "TOP STORIES"
      : formatCategoryLabel().toUpperCase();
  const leadInLabel = useTopicFilter
    ? `${topic}:`
    : category === "general"
      ? "Today's Top Stories: "
      : `Today's ${formatCategoryLabel()}`;
  const noteLabel = buildSummaryNote(summaryData);
  const updateLabel = isRefreshing
    ? "Refreshing briefing..."
    : summaryData?.isFallback
      ? "Cached briefing"
      : "Updates every hour";

  return (
    <section
      className={`section ai-summary-section ai-summary-section--${layout}`}
    >
      <div className="summary-layout">
        <article className="summary-card" ref={summaryCardRef}>
          <div className="summary-body">
            <div className="summary-kicker-row">
              <div className="summary-kicker-badge">C</div>
              <div className="summary-kicker-text">
                AI DAILY BRIEFING — {briefingLabel}
              </div>
              <div className="summary-kicker-rule" aria-hidden="true"></div>
            </div>

            <h3 className="summary-headline">{getHeadline()}</h3>

            {summaryData ? (
              <p
                className="summary-copy"
                style={{ "--summary-line-height": summaryLineHeight }}
              >
                <span className="summary-lead">{leadInLabel}</span>
                {summaryBodyText}
              </p>
            ) : (
              <div className="summary-loading" role="status" aria-live="polite">
                <span className="summary-spinner" aria-hidden="true"></span>
                <span className="summary-loading-text">
                  Generating today&apos;s briefing…
                </span>
              </div>
            )}

            <div className="summary-note">
              {noteLabel.prefix}
              {noteLabel.sourcesText && (
                <span className="summary-note-source">
                  {noteLabel.sourcesText}
                </span>
              )}
              {noteLabel.suffix}
            </div>

            <div className="summary-footer">
              <a
                href={coverageUrl}
                target={isExternalCoverage ? "_blank" : undefined}
                rel={isExternalCoverage ? "noopener noreferrer" : undefined}
                className="summary-provider"
              >
                <span className="summary-provider-label">
                  Summary generated by
                </span>
                <span className="summary-provider-badge">C</span>
                <span className="summary-provider-name">{providerDisplay}</span>
              </a>

              <div className="summary-footer-actions">
                <span className="summary-update-label">{updateLabel}</span>
                <button
                  type="button"
                  className="summary-refresh summary-history-button"
                  onClick={toggleHistory}
                  aria-expanded={historyOpen}
                  aria-controls={historyPanelId}
                >
                  {historyOpen ? "Hide earlier briefings" : "Earlier briefings"}
                </button>
                <button
                  className="summary-refresh"
                  onClick={handleRefresh}
                  disabled={isRefreshing}
                >
                  {isRefreshing ? (
                    <>
                      <span
                        className="summary-refresh-spinner"
                        aria-hidden="true"
                      ></span>
                      Refreshing...
                    </>
                  ) : (
                    "Refresh"
                  )}
                </button>
              </div>
            </div>

            {historyOpen && (
              <div className="summary-history" id={historyPanelId}>
                {historyLoading ? (
                  <p className="summary-history-empty" role="status">
                    Loading earlier briefings…
                  </p>
                ) : earlierBriefings.length === 0 ? (
                  <p className="summary-history-empty">
                    No earlier briefings yet. A new one is saved every hour and
                    kept for 7 days.
                  </p>
                ) : (
                  <>
                    <ol className="summary-history-list">
                      {earlierBriefings
                        .slice(0, historyVisibleCount)
                        .map((entry) => {
                          const isExpanded = expandedBriefing === entry.timestamp;
                          return (
                            <li key={entry.timestamp} className="summary-history-item">
                              <button
                                type="button"
                                className="summary-history-toggle"
                                aria-expanded={isExpanded}
                                onClick={() =>
                                  setExpandedBriefing(isExpanded ? null : entry.timestamp)
                                }
                              >
                                <time
                                  className="summary-history-time"
                                  dateTime={entry.timestamp}
                                >
                                  {formatBriefingTime(entry.timestamp)}
                                </time>
                                <span className="summary-history-headline">
                                  {entry.headline}
                                </span>
                              </button>
                              {isExpanded && (
                                <p className="summary-history-copy">{entry.summary}</p>
                              )}
                            </li>
                          );
                        })}
                    </ol>
                    {earlierBriefings.length > historyVisibleCount && (
                      <button
                        type="button"
                        className="summary-refresh summary-history-more"
                        onClick={() =>
                          setHistoryVisibleCount((count) => count + HISTORY_PAGE_SIZE * 2)
                        }
                      >
                        Show older briefings
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </article>

        <div className="summary-ad-rail">
          <SummaryRailAd
            key={category || "home"}
            density={adDensity}
            startIndex={getRailStartIndex(category)}
            promos={getRailPromos(category)}
          />
        </div>
      </div>
    </section>
  );
}

export default AISummary;
