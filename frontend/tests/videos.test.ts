import { describe, expect, it } from "vitest";
import type { HowToVideo } from "../src/api";
import { bigCount, liked, sortVideos, videoLength, videoMeta } from "../src/lib/videos";

const video = (id: string, over: Partial<HowToVideo> = {}): HowToVideo => ({
  id, title: id, channel: "Chan", seconds: 120, views: 50_000, likes: 1_000, published: "2024-01-01T00:00:00Z", ...over,
});

describe("how-to videos", () => {
  const list = [
    video("a", { views: 5_000_000, likes: 50_000, seconds: 600, published: "2019-01-01T00:00:00Z" }),
    video("b", { views: 200_000, likes: 10_000, seconds: 300, published: "2025-06-01T00:00:00Z" }),
    video("c", { views: 900, likes: 300, seconds: 40 }),
    video("d", { views: 80_000, likes: null, seconds: 90 }),
    video("e"),
    video("f", { seconds: 61 }),
  ];

  it("Top keeps YouTube's best-match order and shows five", () => {
    expect(sortVideos(list, "top").map((v) => v.id)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("Rating ranks share liked, only past 10K views; hidden likes go last", () => {
    expect(liked(list[2])).toBe(-1);
    expect(liked(list[3])).toBe(-1);
    expect(sortVideos(list, "rating").map((v) => v.id).slice(0, 4)).toEqual(["b", "e", "f", "a"]);
  });

  it("Views, Short and New", () => {
    expect(sortVideos(list, "views")[0].id).toBe("a");
    expect(sortVideos(list, "short").map((v) => v.id)).toEqual(["c", "f", "d", "e", "b"]);
    expect(sortVideos(list, "new")[0].id).toBe("b");
  });

  it("reads counts, lengths and the line under the title", () => {
    expect(bigCount(5_323_187)).toBe("5.3M");
    expect(bigCount(42_110)).toBe("42K");
    expect(bigCount(1_234)).toBe("1.2K");
    expect(bigCount(980)).toBe("980");
    expect(videoLength(245)).toBe("4:05");
    expect(videoLength(3723)).toBe("1:02:03");
    expect(videoMeta(list[1], "top")).toBe("Chan · 200K views · 10K likes");
    expect(videoMeta(list[1], "rating")).toBe("Chan · 200K views · 5.0% liked");
    expect(videoMeta(list[1], "new")).toBe("Chan · 200K views · 2025");
    expect(videoMeta(list[3], "top")).toBe("Chan · 80K views");
  });
});
