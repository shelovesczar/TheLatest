import { useState, useEffect, useRef, useLayoutEffect } from 'react';
import { Link } from 'react-router-dom';
import { buildStoryHref } from '../../utils/storyRouting';
import './DateTicker.css';

/**
 * Apple News-style Date Display and News Ticker
 * Shows current date and scrolling breaking news
 */
const DateTicker = ({ breakingNews = [], sticky = true, label = 'BREAKING', showDate = true }) => {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [tickerDuration, setTickerDuration] = useState(70);
  const tickerWrapperRef = useRef(null);

  useEffect(() => {
    // Update date every minute
    const timer = setInterval(() => {
      setCurrentDate(new Date());
    }, 60000);

    return () => clearInterval(timer);
  }, []);

  const formatDate = (date) => {
    const options = { 
      weekday: 'long', 
      year: 'numeric', 
      month: 'long', 
      day: 'numeric' 
    };
    return date.toLocaleDateString('en-US', options);
  };

  // Default breaking news
  const defaultNews = [
    "Breaking: Markets reach all-time high",
    "Tech giants announce new AI partnership",
    "Climate summit reaches historic agreement",
    "Sports: Championship game tonight at 8PM ET"
  ];

  const newsItems = breakingNews.length > 0 ? breakingNews : defaultNews;

  useLayoutEffect(() => {
    const wrapper = tickerWrapperRef.current;
    if (!wrapper) return;

    const updateDuration = () => {
      const totalWidth = wrapper.scrollWidth;
      const loopDistance = totalWidth / 4;
      const pixelsPerSecond = 38;
      const nextDuration = loopDistance > 0 ? loopDistance / pixelsPerSecond : 70;
      setTickerDuration(Math.max(35, Math.min(nextDuration, 140)));
    };

    updateDuration();
    const rafId = window.requestAnimationFrame(updateDuration);
    window.addEventListener('resize', updateDuration);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', updateDuration);
    };
  }, [newsItems]);

  return (
    <div className={`date-ticker-container${sticky ? '' : ' is-static'}`}>
      {/* Date Display */}
      {showDate && (
        <div className="date-display">
          <span className="date-text">{formatDate(currentDate)}</span>
        </div>
      )}

      {/* Breaking News Ticker */}
      {newsItems.length > 0 && (
        <div className="news-ticker">
          <div className="ticker-label">
            <span className="ticker-dot"></span>
            {label}
          </div>
          <div className="ticker-content">
            <div
              ref={tickerWrapperRef}
              className="ticker-wrapper"
              style={{ animationDuration: `${tickerDuration}s` }}
            >
              {/* Quadruplicate for seamless loop — ensures content fills full viewport width */}
              {[0, 1, 2, 3].flatMap((copy) =>
                newsItems.map((item, index) => {
                  const title = typeof item === 'string' ? item : item?.title;
                  const article = typeof item === 'string' ? null : item;
                  const isDuplicate = copy > 0;
                  return (
                    <span
                      key={`${copy}-${index}`}
                      className="ticker-item"
                      aria-hidden={isDuplicate || undefined}
                    >
                      {article?.title ? (
                        <Link
                          to={buildStoryHref(article)}
                          state={{ article }}
                          className="ticker-link"
                          tabIndex={isDuplicate ? -1 : undefined}
                        >
                          {title}
                        </Link>
                      ) : (
                        title
                      )}
                    </span>
                  );
                }),
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DateTicker;
