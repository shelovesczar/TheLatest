import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { SUMMARY_RAIL_PROMOS } from "./SummaryRailAd.promos";
import "./SummaryRailAd.css";

export const SUMMARY_RAIL_ROTATE_MS = 12000;

const prefersReducedMotion = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// Rotating first-party promo for the AI Daily Briefing's ad rail.
// Rotation pauses while the reader hovers or focuses it, while the tab is
// hidden, and never runs for reduced-motion users; the dots switch by hand.
const SummaryRailAd = ({
  density = "balanced",
  startIndex = 0,
  promos = SUMMARY_RAIL_PROMOS,
}) => {
  const count = promos.length;
  const [index, setIndex] = useState(() => ((startIndex % count) + count) % count);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused || count < 2 || prefersReducedMotion()) return undefined;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      setIndex((current) => (current + 1) % count);
    }, SUMMARY_RAIL_ROTATE_MS);
    return () => clearInterval(timer);
  }, [paused, count]);

  const promo = promos[index];
  const { Art } = promo;

  return (
    <div
      className={`sra sra--${promo.theme}`}
      data-density={density}
      data-promo={promo.id}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false);
      }}
    >
      <div className="sra-label-row">
        <span className="sra-label">Advertisement</span>
        {count > 1 ? (
          <div className="sra-dots" role="group" aria-label="Promotions">
            {promos.map((item, itemIndex) => (
              <button
                key={item.id}
                type="button"
                className="sra-dot"
                aria-label={`Show promotion ${itemIndex + 1} of ${count}`}
                aria-pressed={itemIndex === index}
                onClick={() => setIndex(itemIndex)}
              />
            ))}
          </div>
        ) : null}
      </div>

      <Link
        key={promo.id}
        to={promo.to}
        className="sra-link"
        aria-label={`THE LATEST: ${promo.line1} ${promo.line2} ${promo.cta}.`}
      >
        <span className="sra-art" aria-hidden="true">
          <svg viewBox="0 0 300 130" preserveAspectRatio="xMidYMid meet" fontFamily="Montserrat, Arial, sans-serif">
            <Art />
          </svg>
        </span>
        <span className="sra-body" aria-hidden="true">
          <span className="sra-wordmark">
            <span className="sra-wordmark-the">THE</span>
            <span className="sra-wordmark-latest">LATEST</span>
          </span>
          <span className="sra-tagline">
            <span className="sra-line1">{promo.line1}</span>
            <span className="sra-line2">{promo.line2}</span>
          </span>
          <span className="sra-copy">{promo.copy}</span>
          <span className="sra-cta">
            {promo.cta}
            <span className="sra-cta-arrow">→</span>
          </span>
        </span>
      </Link>
    </div>
  );
};

export default SummaryRailAd;
