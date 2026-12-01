// How-to videos on an exercise's card (README → Exercise library → How-to videos): the sorts, and how a video's line
// reads. The server keeps up to six per exercise from YouTube; the card shows the first five of the sort picked.
import type { HowToVideo } from "../api";

export const VIDEOS_SHOWN = 5;

export type VideoSort = "top" | "rating" | "views" | "short" | "new";

/** Likes per view, counted only once a video has 10K views, so a handful of likes can't top it. Hidden likes: -1. */
export function liked(video: HowToVideo): number {
  return video.likes != null && video.views >= 10_000 ? video.likes / video.views : -1;
}

/**
 * Top is YouTube's best match for the exercise's name, as the server keeps them. The rest: share of views liked,
 * views, shortest, newest. Ties keep the best-match order.
 */
export const VIDEO_SORTS: { id: VideoSort; label: string; by: ((a: HowToVideo, b: HowToVideo) => number) | null }[] = [
  { id: "top", label: "Top", by: null },
  { id: "rating", label: "Rating", by: (a, b) => liked(b) - liked(a) },
  { id: "views", label: "Views", by: (a, b) => b.views - a.views },
  { id: "short", label: "Short", by: (a, b) => a.seconds - b.seconds },
  { id: "new", label: "New", by: (a, b) => b.published.localeCompare(a.published) },
];

export function sortVideos(videos: HowToVideo[], sort: VideoSort): HowToVideo[] {
  const by = VIDEO_SORTS.find((entry) => entry.id === sort)?.by;
  return (by ? [...videos].sort(by) : [...videos]).slice(0, VIDEOS_SHOWN);
}

/** 5.3M, 42K, 1.2K, 980. */
export function bigCount(n: number): string {
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}K`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

/** 4:05, 1:02:03. */
export function videoLength(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** The line under a video's title: channel, views, then what the sort is about (share liked, year, or likes). */
export function videoMeta(video: HowToVideo, sort: VideoSort): string {
  const parts = [video.channel, `${bigCount(video.views)} views`];
  if (sort === "rating" && liked(video) >= 0) parts.push(`${(liked(video) * 100).toFixed(1)}% liked`);
  else if (sort === "new") parts.push(video.published.slice(0, 4));
  else if (video.likes != null) parts.push(`${bigCount(video.likes)} likes`);
  return parts.join(" · ");
}

export const videoThumb = (id: string) => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`;
export const videoEmbed = (id: string) => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&playsinline=1&rel=0`;
export const videoPage = (id: string) => `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
