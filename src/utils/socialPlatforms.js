import {
  faBluesky,
  faFacebook,
  faInstagram,
  faReddit,
  faThreads,
  faTiktok,
  faXTwitter,
} from "@fortawesome/free-brands-svg-icons";
import { faShareNodes } from "@fortawesome/free-solid-svg-icons";

// Icon for each platform the social feed carries (see social-feed-config.cjs).
const PLATFORM_ICONS = {
  X: faXTwitter,
  Instagram: faInstagram,
  TikTok: faTiktok,
  Facebook: faFacebook,
  Bluesky: faBluesky,
  Threads: faThreads,
  Reddit: faReddit,
};

export const getPlatformIcon = (platform = "") =>
  PLATFORM_ICONS[platform] || faShareNodes;
