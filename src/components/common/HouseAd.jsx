import { Link } from "react-router-dom";

// Phone layout is CSS-only (see AdBreak.css, max-width: 640px): the 970x90 art is
// cropped to its first `mobileWidth` units (wordmark + tagline) and a full-width
// CTA bar is shown underneath, so the promo keeps a readable, tappable call to
// action instead of scaling the whole banner down to unreadable text.
const HouseAd = ({ ad }) => {
  const mobileWidth = ad.mobileWidth || 970;
  const style = {
    "--house-ad-mobile-ratio": `${mobileWidth} / 90`,
    "--house-ad-mobile-scale": (970 / mobileWidth).toFixed(4),
    "--house-ad-cta-bg": ad.mobileCta?.bg || "#1d2d50",
    "--house-ad-cta-fg": ad.mobileCta?.fg || "#ffffff",
  };

  return (
    <Link
      to={ad.to}
      className="house-ad"
      aria-label={ad.label}
      data-house-ad={ad.id}
      style={style}
    >
      <span className="house-ad-art" aria-hidden="true">
        <span
          className="house-ad-art-inner"
          dangerouslySetInnerHTML={{ __html: ad.svg }}
        />
      </span>
      {ad.cta ? (
        <span className="house-ad-cta" aria-hidden="true">
          {ad.cta}
          <span className="house-ad-cta-arrow">→</span>
        </span>
      ) : null}
    </Link>
  );
};

export default HouseAd;
