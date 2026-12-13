import { describe, expect, it } from "vitest";
import { DEFAULT_FEED_DOC, easternToday, grokFeedDocId, isPaywalled, parseGrokFeed, parseStories, pickFeed } from "../src/lib/top-news";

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
  const doc = (date: string, finance = [item("Fed holds", "https://www.reuters.com/a")]) => `\uFEFF  {"date":"${date}","finance":${JSON.stringify(finance)},"ai":[${JSON.stringify(item("Paywalled only", "https://www.theverge.com/b"))}],"tesla":[${JSON.stringify(item("Robotaxi", "https://electrek.co/c"))}]}\n`;
  const lastGood = { date: "2026-12-12", topics: { finance: [], ai: [], tesla: [{ ...item("Old story", "https://electrek.co/old"), whyItMatters: "w", buzz: "b" }] } };

  it("parses the doc per topic, keeps up to five, and applies the paywall filter", () => {
    const many = Array.from({ length: 7 }, (_, index) => item(`Story ${index}`, `https://apnews.com/${index}`));
    const feed = parseGrokFeed(doc("2026-12-14", many));
    expect(feed?.date).toBe("2026-12-14");
    expect(feed?.topics.finance.map(story => story.headline)).toEqual(["Story 0", "Story 1", "Story 2", "Story 3", "Story 4"]);
    expect(feed?.topics.ai).toEqual([]);
    expect(feed?.topics.tesla[0].sources[0].url).toBe("https://electrek.co/c");
  });

  it("uses today's doc, otherwise the last good feed marked not updated", () => {
    const today = parseGrokFeed(doc("2026-12-14"));
    expect(pickFeed(today, "2026-12-14", lastGood)?.updated).toBe(true);
    expect(pickFeed(parseGrokFeed(doc("2026-12-13")), "2026-12-14", lastGood)).toEqual({ ...lastGood, updated: false });
    const empty = parseGrokFeed('{"date":"2026-12-14","finance":[],"ai":[],"tesla":[]}');
    expect(pickFeed(empty, "2026-12-14", lastGood)?.updated).toBe(false);
    expect(pickFeed(null, "2026-12-14", null)).toBeNull();
  });

  it("tolerates curly quotes, rejects a missing date, and uses Eastern time for today", () => {
    expect(parseGrokFeed(doc("2026-12-14").replace(/"/g, "\u201C"))?.topics.finance.length).toBe(1);
    expect(parseGrokFeed('{"finance":[]}')).toBeNull();
    expect(easternToday(new Date("2026-12-15T03:30:00Z"))).toBe("2026-12-14");
  });

  it("accepts a full Google Doc link or a bare id, defaulting to the shared doc", () => {
    const id = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
    expect(grokFeedDocId(`https://docs.google.com/document/d/${id}/edit?usp=sharing`)).toBe(id);
    expect(grokFeedDocId(id)).toBe(id);
    expect(grokFeedDocId()).toBe(DEFAULT_FEED_DOC);
  });
});
