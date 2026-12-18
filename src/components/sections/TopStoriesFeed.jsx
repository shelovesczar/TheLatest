import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowUpFromBracket,
  faArrowUpRightFromSquare,
  faBookmark as faBookmarkSolid,
  faChevronLeft,
  faChevronRight,
  faXmark,
} from "@fortawesome/free-solid-svg-icons";
import {
  faBookmark as faBookmarkRegular,
  faCompass,
} from "@fortawesome/free-regular-svg-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { getImageProps } from "../../utils/imageUtils";
import {
  isArticleSaved,
  recordHistory,
  saveArticle,
  unsaveArticle,
} from "../../utils/savedArticles";
import { buildStoryHref } from "../../utils/storyRouting";
import { getSourceProfile } from "../../utils/sourceProfiles";
import { deriveMediaOutlet } from "../../utils/sourceUtils";
import { resolvePublishedTimestamp } from "../../utils/dateUtils";
import {
  BIAS_FILTERS,
  decideCompassRating,
  getLeanLabel,
  getRatingTag,
  LEAN_SCALE,
  matchesBiasFilter,
  summarizeCoverage,
  toFivePointLean,
} from "../../utils/compassRating";
import {
  fetchCompassScores,
  getCachedCompassScore,
  hasRequestedCompassScore,
} from "../../services/compassService";
import {
  findRegistryRecord,
  getSourceRegistry,
  mergeSourceProfileWithRegistry,
} from "../../services/sourceRegistryService";
import "./TopStoriesFeed.css";

const PAGE_SIZE = 8;
const MIN_GROUP_SOURCES = 2;

const getStoryId = (story = {}) =>
  String(story.url || story.link || story.title || "").trim();

const getStoryTimeMs = (story) => {
  const parsed = Date.parse(resolvePublishedTimestamp(story) || "");
  return Number.isNaN(parsed) ? 0 : parsed;
};

function formatRelativeTime(story, now) {
  const timestamp = getStoryTimeMs(story);
  if (!timestamp) return "";
  const minutes = Math.floor((now - timestamp) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

function getStoryExcerpt(story = {}) {
  const text = String(story.description || story.content || "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length > 220 ? `${text.slice(0, 220).trim()}…` : text;
}

function getInitials(name = "") {
  const words = String(name).replace(/^the\s+/i, "").split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0]?.slice(0, 2) || "?")
    .toUpperCase();
}

// Clusters become Side-by-Side groups; every remaining top story is a single.
// Newest activity first, like a timeline.
function buildFeedItems(topStories = [], storyClusters = []) {
  const items = [];
  const claimed = new Set();

  for (const cluster of Array.isArray(storyClusters) ? storyClusters : []) {
    const seenOutlets = new Set();
    const stories = (Array.isArray(cluster?.sources) ? cluster.sources : []).filter(
      (story) => {
        const id = getStoryId(story);
        const outlet = deriveMediaOutlet(story);
        if (!id || claimed.has(id) || seenOutlets.has(outlet)) return false;
        seenOutlets.add(outlet);
        return true;
      },
    );
    if (stories.length < MIN_GROUP_SOURCES) continue;
    stories.forEach((story) => claimed.add(getStoryId(story)));
    items.push({ key: `group-${cluster.id || getStoryId(stories[0])}`, stories });
  }

  for (const story of Array.isArray(topStories) ? topStories : []) {
    const id = getStoryId(story);
    if (!id || claimed.has(id)) continue;
    claimed.add(id);
    items.push({ key: `story-${id}`, stories: [story] });
  }

  const latest = (item) => Math.max(...item.stories.map(getStoryTimeMs));
  return spreadOutlets(items.sort((a, b) => latest(b) - latest(a)));
}

// Keeps the timeline roughly newest-first while stopping one high-volume
// outlet from stacking up: a single story is held back if its outlet already
// appeared within the last OUTLET_SPREAD_GAP singles. Side-by-Side groups
// span several outlets, so they are never held back and don't count.
const OUTLET_SPREAD_GAP = 3;

function spreadOutlets(items) {
  const pending = [...items];
  const result = [];
  const recentOutlets = [];
  const outletOf = (item) =>
    item.stories.length === 1 ? deriveMediaOutlet(item.stories[0]) : null;

  while (pending.length > 0) {
    let index = pending.findIndex((item) => {
      const outlet = outletOf(item);
      return !outlet || !recentOutlets.includes(outlet);
    });
    if (index < 0) index = 0;

    const [next] = pending.splice(index, 1);
    result.push(next);
    const outlet = outletOf(next);
    if (outlet) {
      recentOutlets.push(outlet);
      if (recentOutlets.length > OUTLET_SPREAD_GAP) recentOutlets.shift();
    }
  }

  return result;
}

function LeanMeter({ stories, activeIndex, getRating, isPending, profileHref }) {
  const active = getRating(stories[activeIndex]);
  const activePending = isPending(stories[activeIndex]);
  const isGroup = stories.length > 1;
  const activeColor = active.status === "rated" ? LEAN_SCALE[active.lean].color : undefined;

  return (
    <div className="tsf-meter">
      <div className="tsf-meter-row">
        <div className="tsf-meter-track-wrap">
          <div className="tsf-meter-track" role="img" aria-label={`Compass rating: ${getLeanLabel(active.lean)}`}>
            {stories.map((story, index) => {
              const rating = getRating(story);
              if (rating.status !== "rated") return null;
              if (!isGroup && index !== activeIndex) return null;
              const scale = LEAN_SCALE[rating.lean];
              return (
                <span
                  key={getStoryId(story)}
                  className={`tsf-meter-dot${index === activeIndex ? " is-active" : ""}`}
                  style={{ left: `${scale.position}%`, borderColor: scale.color }}
                />
              );
            })}
          </div>
          <div className="tsf-meter-scale" aria-hidden="true">
            <span>Left</span>
            <span>Center</span>
            <span>Right</span>
          </div>
        </div>
        <span className="tsf-meter-label" style={{ color: activeColor }}>
          {activePending && active.status !== "rated"
            ? "Analyzing…"
            : getLeanLabel(active.lean)}
        </span>
      </div>

      <div className="tsf-meter-method">
        <span className="tsf-meter-method-label">How we rated this:</span>{" "}
        <Link to={profileHref} className="tsf-meter-method-link">
          {getRatingTag(active)}
        </Link>
      </div>

      {activePending ? (
        <p className="tsf-meter-why tsf-meter-why--loading">
          <span className="tsf-spinner" aria-hidden="true" /> The Compass is
          analyzing this story…
        </p>
      ) : active.why ? (
        <p className="tsf-meter-why">“{active.why}”</p>
      ) : null}
    </div>
  );
}

// `stories` is the full group, even when filters hide some outlets, so the
// spread and gap describe the real coverage rather than the filtered view.
function CoverageSnapshot({ stories, activeId, onSelect, getRating }) {
  const [open, setOpen] = useState(false);
  const ratings = stories.map(getRating);
  const summary = summarizeCoverage(ratings);

  return (
    <div className="tsf-coverage">
      <div className="tsf-coverage-summary">
        <span className="tsf-coverage-spread">{summary.spread}</span>
        {summary.gap ? <span className="tsf-coverage-gap">{summary.gap}</span> : null}
        <button
          type="button"
          className="tsf-coverage-toggle"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Hide comparison" : "Compare coverage"}
        </button>
      </div>
      {open ? (
        <ul className="tsf-coverage-list">
          {stories.map((story, index) => {
            const rating = ratings[index];
            const id = getStoryId(story);
            const selectable = onSelect(id, { dryRun: true });
            return (
              <li key={id}>
                <button
                  type="button"
                  className={`tsf-coverage-row${id === activeId ? " is-active" : ""}`}
                  onClick={() => onSelect(id)}
                  disabled={!selectable}
                  title={selectable ? undefined : "Hidden by your current filters"}
                >
                  <span className="tsf-coverage-outlet">{deriveMediaOutlet(story)}</span>
                  <span
                    className="tsf-coverage-lean"
                    style={{ color: rating.status === "rated" ? LEAN_SCALE[rating.lean].color : undefined }}
                  >
                    {getLeanLabel(rating.lean)}
                  </span>
                  <span className="tsf-coverage-headline">{story.title}</span>
                  <span className="tsf-coverage-method">{getRatingTag(rating)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function FeedItem({
  item,
  now,
  compassOn,
  getRating,
  isPending,
  getProfile,
  onSourceSelect,
  onOpen,
  onToast,
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [savedOverride, setSavedOverride] = useState(null);
  const index = Math.min(activeIndex, item.stories.length - 1);
  const story = item.stories[index];
  const storyId = getStoryId(story);
  const isGroup = item.stories.length > 1;
  const outlet = deriveMediaOutlet(story);
  const profile = getProfile(story);
  const relativeTime = formatRelativeTime(story, now);
  const excerpt = getStoryExcerpt(story);
  const headlineId = `tsf-${item.key}`.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 120);
  const saved =
    savedOverride?.id === storyId ? savedOverride.value : isArticleSaved(story);

  const step = (delta) =>
    setActiveIndex((current) => (current + delta + item.stories.length) % item.stories.length);

  const selectById = (id, { dryRun = false } = {}) => {
    const target = item.stories.findIndex((source) => getStoryId(source) === id);
    if (target !== -1 && !dryRun) setActiveIndex(target);
    return target !== -1;
  };

  const toggleSave = () => {
    if (saved) unsaveArticle(story);
    else saveArticle(story);
    setSavedOverride({ id: storyId, value: !saved });
    onToast(saved ? "Removed from saved" : "Story saved");
  };

  const share = async () => {
    const url = new URL(buildStoryHref(story), window.location.origin).toString();
    try {
      if (navigator.share) {
        await navigator.share({ title: story.title, url });
      } else {
        await navigator.clipboard.writeText(url);
        onToast("Link copied");
      }
    } catch {
      // Share sheet dismissed or clipboard unavailable — nothing to do.
    }
  };

  return (
    <article
      className={`tsf-item${isGroup ? " tsf-item--group" : ""}`}
      aria-labelledby={headlineId}
    >
      {isGroup ? (
        <div className="tsf-group-bar">
          <span className="tsf-badge">◨ Side-by-Side · {item.stories.length} sources</span>
        </div>
      ) : null}

      {compassOn ? (
        <LeanMeter
          stories={item.stories}
          activeIndex={index}
          getRating={getRating}
          isPending={isPending}
          profileHref={profile.href}
        />
      ) : null}

      {isGroup ? (
        <div className="tsf-source-nav">
          <button type="button" className="tsf-source-arrow" onClick={() => step(-1)} aria-label="Previous source">
            <FontAwesomeIcon icon={faChevronLeft} />
          </button>
          <div className="tsf-source-tabs" role="group" aria-label="Outlets covering this story">
            {item.stories.map((source, sourceIndex) => (
              <button
                key={getStoryId(source)}
                type="button"
                aria-pressed={sourceIndex === index}
                className={`tsf-source-tab${sourceIndex === index ? " is-active" : ""}`}
                onClick={() => setActiveIndex(sourceIndex)}
              >
                {deriveMediaOutlet(source)}
              </button>
            ))}
          </div>
          <button type="button" className="tsf-source-arrow" onClick={() => step(1)} aria-label="Next source">
            <FontAwesomeIcon icon={faChevronRight} />
          </button>
          <span className="tsf-source-counter">
            {index + 1}/{item.stories.length}
          </span>
        </div>
      ) : null}

      <div className="tsf-story">
        <div className="tsf-avatar" aria-hidden="true">
          {getInitials(outlet)}
        </div>
        <div className={`tsf-story-body${story.image ? " has-media" : ""}`}>
          <div className="tsf-meta">
            <button
              type="button"
              className="tsf-outlet"
              onClick={() => onSourceSelect(outlet)}
              title={`Show only ${outlet}`}
            >
              {outlet}
            </button>
            {relativeTime ? (
              <>
                <span aria-hidden="true"> · </span>
                <time dateTime={resolvePublishedTimestamp(story)}>{relativeTime}</time>
              </>
            ) : null}
          </div>
          <h3 className="tsf-headline" id={headlineId}>
            <a
              href={buildStoryHref(story)}
              onClick={(event) => {
                event.preventDefault();
                onOpen(story);
              }}
            >
              {story.title}
            </a>
          </h3>
          {excerpt ? <p className="tsf-excerpt">{excerpt}</p> : null}
          {story.image ? (
            <div className="tsf-media">
              <img {...getImageProps(story.image, story.title, "news", { sizes: "160px" })} />
            </div>
          ) : null}
          <div className="tsf-actions">
            <button type="button" className="tsf-action" onClick={() => onOpen(story)}>
              <FontAwesomeIcon icon={faArrowUpRightFromSquare} /> Read
            </button>
            <button
              type="button"
              className="tsf-action"
              aria-pressed={saved}
              onClick={toggleSave}
            >
              <FontAwesomeIcon icon={saved ? faBookmarkSolid : faBookmarkRegular} />{" "}
              {saved ? "Saved" : "Save"}
            </button>
            <button type="button" className="tsf-action" onClick={share}>
              <FontAwesomeIcon icon={faArrowUpFromBracket} /> Share
            </button>
          </div>
        </div>
      </div>

      {compassOn && (item.allStories || item.stories).length > 1 ? (
        <CoverageSnapshot
          stories={item.allStories || item.stories}
          activeId={storyId}
          onSelect={selectById}
          getRating={getRating}
        />
      ) : null}
    </article>
  );
}

function TopStoriesFeed({
  loading,
  topStories = [],
  storyClusters = [],
  title = "Top Stories",
  seeMoreLabel = "See all news →",
  seeMorePath = "/all-news",
}) {
  const navigate = useNavigate();
  const [compassOn, setCompassOn] = useState(false);
  const [biasFilter, setBiasFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("");
  const [shown, setShown] = useState(PAGE_SIZE);
  const [scores, setScores] = useState({});
  const [failedIds, setFailedIds] = useState(() => new Set());
  const [compassError, setCompassError] = useState("");
  const inFlightRef = useRef(new Set());
  const [registryRecords, setRegistryRecords] = useState([]);
  const [now, setNow] = useState(() => Date.now());
  const [toastMessage, setToastMessage] = useState("");
  const listRef = useRef(null);
  const focusIndexRef = useRef(null);
  const toastTimerRef = useRef(null);

  useEffect(() => {
    let active = true;
    getSourceRegistry()
      .then((records) => active && setRegistryRecords(records))
      .catch(() => active && setRegistryRecords([]));
    return () => {
      active = false;
    };
  }, []);

  // Keep "5m" style timestamps current.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimerRef.current), []);

  const showToast = useCallback((message) => {
    setToastMessage(message);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMessage(""), 1800);
  }, []);

  const getProfile = useCallback(
    (story) => {
      const base = getSourceProfile(story);
      return mergeSourceProfileWithRegistry(base, findRegistryRecord(registryRecords, base));
    },
    [registryRecords],
  );

  const getRating = useCallback(
    (story) =>
      decideCompassRating({
        score: scores[getStoryId(story)] || getCachedCompassScore(getStoryId(story)),
        outlet: { lean: toFivePointLean(getProfile(story)) },
      }),
    [getProfile, scores],
  );

  // A story is "being analyzed" until the server has answered for it (with or
  // without a score) or the request failed.
  const isPending = useCallback(
    (story) => {
      const id = getStoryId(story);
      return compassOn && !hasRequestedCompassScore(id) && !failedIds.has(id);
    },
    [compassOn, failedIds],
  );

  const feedItems = useMemo(
    () => buildFeedItems(topStories, storyClusters),
    [topStories, storyClusters],
  );

  const outlets = useMemo(
    () =>
      [...new Set(feedItems.flatMap((item) => item.stories.map(deriveMediaOutlet)))]
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b)),
    [feedItems],
  );

  const filteredItems = useMemo(() => {
    const activeBias = compassOn ? biasFilter : "all";
    if (!sourceFilter && activeBias === "all") return feedItems;
    return feedItems
      .map((item) => ({
        ...item,
        allStories: item.stories,
        stories: item.stories.filter(
          (story) =>
            (!sourceFilter || deriveMediaOutlet(story) === sourceFilter) &&
            matchesBiasFilter(getRating(story), activeBias),
        ),
      }))
      .filter((item) => item.stories.length > 0);
  }, [biasFilter, compassOn, feedItems, getRating, sourceFilter]);

  const visibleItems = filteredItems.slice(0, shown);
  const remaining = filteredItems.length - visibleItems.length;

  // Score the stories on screen once the Compass is on. With a bias filter
  // active, score the whole feed so filtering has ratings to work with.
  const scoringItems = compassOn ? (biasFilter === "all" ? visibleItems : feedItems) : [];
  const unscoredStories = scoringItems
    .flatMap((item) => item.allStories || item.stories)
    .filter(isPending);
  const unscoredKey = unscoredStories.map(getStoryId).join("|");

  useEffect(() => {
    const batch = unscoredStories
      .filter((story) => !inFlightRef.current.has(getStoryId(story)))
      .map((story) => ({
        id: getStoryId(story),
        title: story.title,
        excerpt: getStoryExcerpt(story),
        source: deriveMediaOutlet(story),
        outletLean: toFivePointLean(getProfile(story)),
      }));
    if (batch.length === 0) return;
    const ids = batch.map((item) => item.id);
    ids.forEach((id) => inFlightRef.current.add(id));

    fetchCompassScores(batch)
      .then((result) => {
        setScores((current) => ({ ...current, ...result }));
        setCompassError("");
      })
      .catch(() => {
        // Don't retry in a loop; these stories keep our source-list rating.
        setFailedIds((current) => new Set([...current, ...ids]));
        setCompassError(
          "The Compass couldn't analyze some stories right now. Showing ratings from our source list.",
        );
      })
      .finally(() => ids.forEach((id) => inFlightRef.current.delete(id)));
    // unscoredKey captures the batch; depending on the array itself would
    // re-run on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unscoredKey]);

  // Move focus to the first newly revealed story after "Show more".
  useEffect(() => {
    if (focusIndexRef.current === null) return;
    const target = listRef.current?.children[focusIndexRef.current];
    focusIndexRef.current = null;
    const heading = target?.querySelector(".tsf-headline a");
    heading?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [shown]);

  const resetPaging = () => setShown(PAGE_SIZE);

  const openStory = useCallback(
    (story) => {
      recordHistory(story);
      navigate(buildStoryHref(story), { state: { article: story } });
    },
    [navigate],
  );

  const hasFilters = Boolean(sourceFilter) || (compassOn && biasFilter !== "all");

  return (
    <section id="news" className="section top-stories-section tsf-section">
      <div className="section-hdr top-stories-hdr">
        <h2>{title}</h2>
      </div>

      <div className="tsf-window">
        <div className="tsf-header">
          <div className="tsf-compass-banner">
            <FontAwesomeIcon icon={faCompass} className="tsf-compass-icon" />
            <span className="tsf-compass-text">
              Concerned about media bias? Try The Compass.
            </span>
            <span className="tsf-switch-wrap">
              <span className={`tsf-switch-side${compassOn ? "" : " is-on"}`} aria-hidden="true">
                Off
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={compassOn}
                aria-label="The Compass: show the political-lean meter on stories"
                className={`tsf-switch${compassOn ? " is-on" : ""}`}
                onClick={() => {
                  setCompassOn((value) => !value);
                  resetPaging();
                }}
              >
                <span className="tsf-switch-knob" />
              </button>
              <span className={`tsf-switch-side${compassOn ? " is-on" : ""}`} aria-hidden="true">
                On
              </span>
            </span>
          </div>

          <div className="tsf-filters">
            {compassOn ? (
              <div className="tsf-filter-group" role="group" aria-label="Filter by lean">
                {BIAS_FILTERS.map((filter) => (
                  <button
                    key={filter.key}
                    type="button"
                    aria-pressed={biasFilter === filter.key}
                    className={`tsf-chip${biasFilter === filter.key ? ` is-active tsf-chip--${filter.key}` : ""}`}
                    onClick={() => {
                      setBiasFilter(filter.key);
                      resetPaging();
                    }}
                  >
                    {filter.label}
                  </button>
                ))}
              </div>
            ) : null}
            <label className="tsf-filter-group tsf-source-filter">
              <span className="tsf-filter-label">Source</span>
              <select
                value={sourceFilter}
                onChange={(event) => {
                  setSourceFilter(event.target.value);
                  resetPaging();
                }}
              >
                <option value="">All sources</option>
                {outlets.map((outlet) => (
                  <option key={outlet} value={outlet}>
                    {outlet}
                  </option>
                ))}
              </select>
            </label>
            {hasFilters ? (
              <button
                type="button"
                className="tsf-clear"
                onClick={() => {
                  setSourceFilter("");
                  setBiasFilter("all");
                  resetPaging();
                }}
              >
                <FontAwesomeIcon icon={faXmark} /> Clear filters
              </button>
            ) : null}
          </div>
          {compassOn && compassError ? (
            <p className="tsf-compass-note" role="status">{compassError}</p>
          ) : null}
        </div>

        {loading ? (
          <div className="loading-container">
            <p className="loading-text">Loading top stories...</p>
          </div>
        ) : visibleItems.length === 0 ? (
          <p className="no-content tsf-empty">
            {hasFilters
              ? unscoredStories.length > 0
                ? "The Compass is still rating stories…"
                : "No stories match these filters."
              : "No stories available at this time."}
          </p>
        ) : (
          <div
            className="tsf-list"
            role="feed"
            aria-busy={unscoredStories.length > 0}
            aria-label={title}
            ref={listRef}
          >
            {visibleItems.map((item) => (
              <FeedItem
                key={item.key}
                item={item}
                now={now}
                compassOn={compassOn}
                getRating={getRating}
                isPending={isPending}
                getProfile={getProfile}
                onSourceSelect={(outlet) => {
                  setSourceFilter(outlet);
                  resetPaging();
                }}
                onOpen={openStory}
                onToast={showToast}
              />
            ))}
          </div>
        )}

        {!loading && filteredItems.length > 0 ? (
          <div className="tsf-more">
            {remaining > 0 ? (
              <button
                type="button"
                className="tsf-more-btn"
                onClick={() => {
                  focusIndexRef.current = visibleItems.length;
                  setShown((value) => value + PAGE_SIZE);
                }}
              >
                Show {Math.min(remaining, PAGE_SIZE)} more{" "}
                {Math.min(remaining, PAGE_SIZE) === 1 ? "story" : "stories"}
              </button>
            ) : (
              <p className="tsf-end-note">You’re all caught up.</p>
            )}
          </div>
        ) : null}
      </div>

      <div className="section-see-more-row">
        <Link to={seeMorePath} className="see-more">
          {seeMoreLabel}
        </Link>
      </div>

      <div className={`tsf-toast${toastMessage ? " is-visible" : ""}`} role="status" aria-live="polite">
        {toastMessage}
      </div>
    </section>
  );
}

export default TopStoriesFeed;
