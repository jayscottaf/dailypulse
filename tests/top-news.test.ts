import { describe, expect, it } from "vitest";
import { isPaywalled, parseStories } from "../src/lib/top-news";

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
