import { describe, expect, it } from "vitest";
import { grokFeedDocId, isPaywalled, parseGrokFeed, parseStories } from "../src/lib/top-news";

const item = (headline: string, ...urls: string[]) => ({ headline, summary: "s", whyItMatters: "w", buzz: "b", sources: urls.map(url => ({ name: "Outlet", url })) });

describe("paywalled sources", () => {
  it("flags subscription sites, subdomains and CNBC Pro, but not free outlets", () => {
    for (const url of ["https://www.theverge.com/a", "https://www.bloomberg.com/news/x", "https://markets.ft.com/y", "https://www.cnbc.com/pro/z", "not a url"]) expect(isPaywalled(url)).toBe(true);
    for (const url of ["https://www.reuters.com/a", "https://www.cnbc.com/2026/12/13/x.html", "https://electrek.co/b", "https://techcrunch.com/c", "https://apnews.com/d"]) expect(isPaywalled(url)).toBe(false);
  });

  it("strips paywalled links, drops stories left with none, and backfills to three", () => {
    const stories = parseStories(JSON.stringify({ stories: [
      item("Only paywalled", "https://www.wsj.com/a", "https://www.theverge.com/b"),
      item("Mixed", "https://www.bloomberg.com/c", "https://www.reuters.com/c"),
      item("Free one", "https://apnews.com/d"),
      item("Free two", "https://techcrunch.com/e"),
      item("Free three", "https://electrek.co/f"),
    ] }));
    expect(stories.map(story => story.headline)).toEqual(["Mixed", "Free one", "Free two"]);
    expect(stories[0].sources.map(source => source.url)).toEqual(["https://www.reuters.com/c"]);
  });
});

describe("Grok feed doc", () => {
  const doc = (date: string) => `﻿{"date":"${date}","finance":[${JSON.stringify(item("Fed holds", "https://www.reuters.com/a"))}],"ai":[${JSON.stringify(item("Paywalled only", "https://www.theverge.com/b"))}],"tesla":[${JSON.stringify(item("Robotaxi", "https://electrek.co/c"))}]}`;

  it("reads today's doc per topic and applies the paywall filter", () => {
    const feed = parseGrokFeed(doc("2026-12-14"), "2026-12-14");
    expect(feed?.finance?.map(story => story.headline)).toEqual(["Fed holds"]);
    expect(feed?.ai).toEqual([]);
    expect(feed?.tesla?.[0].sources[0].url).toBe("https://electrek.co/c");
  });

  it("ignores a stale doc and tolerates curly quotes from Google Docs", () => {
    expect(parseGrokFeed(doc("2026-12-13"), "2026-12-14")).toBeNull();
    const curly = doc("2026-12-14").replace(/"/g, "“");
    expect(parseGrokFeed(curly, "2026-12-14")?.finance?.length).toBe(1);
  });

  it("accepts a full Google Doc link or a bare id", () => {
    const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
    expect(grokFeedDocId(`https://docs.google.com/document/d/${id}/edit?usp=sharing`)).toBe(id);
    expect(grokFeedDocId(id)).toBe(id);
    expect(grokFeedDocId("")).toBeNull();
  });
});
