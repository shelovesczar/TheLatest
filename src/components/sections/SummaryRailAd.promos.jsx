/* eslint-disable react-refresh/only-export-components -- data module: the promo list and the small illustration components it references. */
// First-party promos for the AI Daily Briefing's ad rail (300px wide, as tall as
// the briefing card). Same visual language as the house banners in
// src/assets/ads: THE | LATEST wordmark, two-line tagline, navy/blue palette,
// Montserrat, small looping illustration.
//
// Copy rule: only claim what the feature actually does today. No invented
// numbers, ratings or testimonials.
//
// Each illustration is drawn in a 300x130 box. Animation classes are prefixed
// `sra-` and stop under prefers-reduced-motion (see SummaryRailAd.css).

const LEANS = [
  { label: "LEFT", color: "#2563b8", y: 22 },
  { label: "CENTER", color: "#6b4fa0", y: 65 },
  { label: "RIGHT", color: "#c8413a", y: 108 },
];

const CompassArt = () => (
  <>
    <g fill="none" strokeWidth="6" strokeLinecap="round">
      {LEANS.map(({ color, y }) => (
        <path key={color} d={`M92 ${y} C 150 ${y}, 160 65, 206 65`} stroke={color} />
      ))}
    </g>
    <g fill="none" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round">
      {LEANS.map(({ color, y }) => (
        <path key={color} className="sra-flow" d={`M92 ${y} C 150 ${y}, 160 65, 206 65`} />
      ))}
    </g>
    {LEANS.map(({ label, color, y }) => (
      <g key={label}>
        <rect x="14" y={y - 13} width="78" height="26" rx="13" fill={color} />
        <text
          x="53"
          y={y + 4.5}
          textAnchor="middle"
          fontWeight="800"
          fontSize="11"
          letterSpacing="1.5"
          fill="#ffffff"
        >
          {label}
        </text>
      </g>
    ))}
    <g className="sra-pulse">
      <circle cx="226" cy="65" r="25" fill="#1d2d50" />
      <circle cx="226" cy="65" r="21" fill="#6b4fa0" />
      <path d="M226 65 L226 44 A21 21 0 0 1 244.19 75.5 Z" fill="#2563b8" />
      <path d="M226 65 L244.19 75.5 A21 21 0 0 1 207.81 75.5 Z" fill="#c8413a" />
      <circle cx="226" cy="65" r="11" fill="#1d2d50" />
    </g>
    <text x="226" y="112" textAnchor="middle" fontWeight="800" fontSize="10" letterSpacing="2.5" fill="#9fc3ec">
      ONE STORY
    </text>
  </>
);

const FOLLOW_CHIPS = [
  { label: "AI", y: 14, delay: "" },
  { label: "ELECTIONS", y: 52, delay: "b" },
  { label: "CLIMATE", y: 90, delay: "c" },
];

const FollowArt = () => (
  <>
    <g fill="none" stroke="#3d78bd" strokeWidth="5" strokeLinecap="round">
      <path d="M140 27 C 168 27, 172 65, 196 65" />
      <path d="M140 65 L 196 65" />
      <path d="M140 103 C 168 103, 172 65, 196 65" />
    </g>
    <g fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round">
      <path className="sra-flow" d="M140 27 C 168 27, 172 65, 196 65" />
      <path className="sra-flow" d="M140 65 L 196 65" />
      <path className="sra-flow" d="M140 103 C 168 103, 172 65, 196 65" />
    </g>
    {FOLLOW_CHIPS.map(({ label, y, delay }) => (
      <g key={label}>
        <rect x="14" y={y} width="126" height="26" rx="13" fill="#ffffff" stroke="#3d78bd" strokeWidth="2" />
        <text x="27" y={y + 17.5} fontWeight="800" fontSize="11" letterSpacing="1.5" fill="#1d2d50">
          {label}
        </text>
        <circle cx="124" cy={y + 13} r="9" fill="#3d78bd" />
        <path d={`M119.5 ${y + 13} H128.5 M124 ${y + 8.5} V${y + 17.5}`} stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
        <g className={`sra-check ${delay}`}>
          <circle cx="124" cy={y + 13} r="9" fill="#1d2d50" />
          <path
            d={`M119.5 ${y + 13.5} L122.8 ${y + 16.8} L128.6 ${y + 9.8}`}
            fill="none"
            stroke="#ffffff"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </g>
    ))}
    <rect x="198" y="14" width="88" height="102" rx="8" fill="#ffffff" stroke="#1d2d50" strokeWidth="2" />
    <path d="M198 22 a8 8 0 0 1 8 -8 h72 a8 8 0 0 1 8 8 v16 h-88 z" fill="#1d2d50" />
    <text x="209" y="31" fontWeight="700" fontSize="8.5" letterSpacing="1.8" fill="#ffffff">
      YOUR FEED
    </text>
    <g fill="#3d78bd">
      <rect className="sra-line" x="209" y="52" width="66" height="7" rx="3.5" />
      <rect className="sra-line b" x="209" y="70" width="52" height="7" rx="3.5" />
      <rect className="sra-line c" x="209" y="88" width="60" height="7" rx="3.5" />
    </g>
  </>
);

const savedCard = (x, highlighted) => (
  <g key={x}>
    <rect x={x} y="22" width="70" height="92" rx="7" fill={highlighted ? "#f2f6fd" : "#2a4272"} stroke="#3d78bd" strokeWidth="2" />
    <rect x={x + 9} y="34" width="52" height="24" rx="3" fill={highlighted ? "#9fc3ec" : "#3d78bd"} fillOpacity={highlighted ? 1 : 0.55} />
    {[68, 80, 92].map((y, index) => (
      <rect
        key={y}
        x={x + 9}
        y={y}
        width={[50, 38, 44][index]}
        height="6"
        rx="3"
        fill={highlighted ? "#1d2d50" : "#9fc3ec"}
        fillOpacity={highlighted ? 1 : 0.5}
      />
    ))}
  </g>
);

const SavedArt = () => (
  <>
    {savedCard(28, false)}
    {savedCard(202, false)}
    {savedCard(115, true)}
    <rect className="sra-glow" x="111" y="18" width="78" height="100" rx="10" fill="none" stroke="#9fc3ec" strokeWidth="2.5" />
    <g className="sra-drop">
      <path d="M163 10 H181 V38 L172 30 L163 38 Z" fill="#3d78bd" stroke="#f2f6fd" strokeWidth="2" strokeLinejoin="round" />
    </g>
  </>
);

const WAVE = [14, 30, 52, 34, 64, 40, 24, 46, 58, 30, 18, 38, 26, 14];

const ListenArt = () => (
  <>
    <g fill="#3d78bd">
      {WAVE.map((height, index) => (
        <rect
          key={index}
          className="sra-bar"
          style={{ animationDelay: `${(index % 5) * -0.18}s` }}
          x={98 + index * 13}
          y={65 - height / 2}
          width="7"
          height={height}
          rx="3.5"
        />
      ))}
    </g>
    <g className="sra-pulse">
      <circle cx="52" cy="65" r="34" fill="#1d2d50" />
      <path d="M44 48 L66 65 L44 82 Z" fill="#ffffff" />
    </g>
    <g fontWeight="800" fontSize="9" letterSpacing="2" fill="#1d2d50">
      <text x="98" y="122">READ · WATCH · LISTEN</text>
    </g>
  </>
);

export const SUMMARY_RAIL_PROMOS = [
  {
    id: "compass",
    theme: "dark",
    to: "/compass",
    line1: "See every side",
    line2: "of the story.",
    copy: "The Compass tags each story Left, Center or Right and lines up how outlets across the spectrum cover it.",
    cta: "Open The Compass",
    Art: CompassArt,
    artLabel: "Left, center and right coverage flowing into one story",
  },
  {
    id: "follow",
    theme: "light",
    to: "/following",
    line1: "Make the news",
    line2: "yours.",
    copy: "Follow the topics, sources and categories you care about. Sign in to keep them synced.",
    cta: "Start Following",
    Art: FollowArt,
    artLabel: "Followed topics feeding into your feed",
  },
  {
    id: "saved",
    theme: "dark",
    to: "/saved",
    line1: "Save it now.",
    line2: "Read it later.",
    copy: "Save any story in one tap. Your saved stories and reading history stay searchable in one place.",
    cta: "See Saved",
    Art: SavedArt,
    artLabel: "A story being bookmarked",
  },
  {
    id: "listen",
    theme: "light",
    to: "/podcasts",
    line1: "Read it, watch it,",
    line2: "hear it.",
    copy: "Videos and podcasts from leading newsrooms, right alongside the stories they cover.",
    cta: "Tune In",
    Art: ListenArt,
    artLabel: "A play button and an audio waveform",
  },
];
