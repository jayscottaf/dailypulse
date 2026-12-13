import { afterEach, describe, expect, it, vi } from "vitest";
import { buildEmailPayload } from "../src/lib/email-template";
import { buildBriefing } from "../src/lib/briefing";
import { sourceChecksIncomplete } from "../src/lib/source-health";
import { report, source, summary, video } from "./fixtures";

afterEach(() => vi.unstubAllEnvs());
function ready() { const v = video(); return buildBriefing([{ video: v, source, summary: summary(v) }]); }

describe("useful briefing emails", () => {
  it("uses the selected stories verbatim, preserving uncertainty, with HTML and text source links", () => {
    vi.stubEnv("APP_BASE_URL", "https://daily.example.com");
    const briefing = ready();
    const payload = buildEmailPayload(report({ structuredJson: briefing, fullMarkdown: "- Unrelated money bullet\n- Another money bullet" }));
    expect(payload.sendable).toBe(true);
    expect(payload.subject).toContain(briefing.stories[0].headline);
    expect(payload.text).toContain(briefing.stories[0].summary);
    expect(payload.html).toContain("may help draft documents; results are preliminary.");
    expect(payload.text).toContain(video().url);
    expect(payload.html).toContain(`href="${video().url}"`);
    expect(payload.text).not.toContain("Unrelated money bullet");
    expect(payload.text).toContain("https://daily.example.com/feed");
  });

  it("escapes source content and excludes unsafe links", () => {
    const briefing = ready();
    briefing.stories[0].headline = '<img src=x onerror="alert(1)">';
    briefing.stories[0].summary = 'A <script>alert(1)</script> & "quote"';
    briefing.stories[0].sources[0].url = "javascript:alert(1)";
    const payload = buildEmailPayload(report({ structuredJson: briefing }));
    expect(payload.html).not.toContain("<script>");
    expect(payload.html).not.toContain("<img");
    expect(payload.html).toContain("&lt;script&gt;");
    expect(payload.html).not.toContain('href="javascript:');
    expect(payload.text).not.toContain("javascript:");
  });

  it("skips empty, metadata-only, and previously covered briefings", () => {
    const v = video({ transcriptStatus: "unavailable", transcriptText: null });
    const cases = [buildBriefing([]), buildBriefing([{video: v, source, summary: null}]), { ...ready(), briefStoryIds: [] }];
    for (const briefing of cases) expect(buildEmailPayload(report({ structuredJson: briefing })).sendable).toBe(false);
    const seen = ready(); seen.stories[0].novelty = "seen";
    expect(buildEmailPayload(report({structuredJson: seen})).sendable).toBe(false);
  });

  it("separates incomplete source checks from news", () => {
    const payload = buildEmailPayload(report({ structuredJson: { ...ready(), status: "source_error" } }));
    expect(payload.kind).toBe("notice");
    expect(payload.subject).toContain("service notice");
    expect(payload.text).toContain("on hold");
    expect(payload.text).not.toContain(summary().conciseSummary);
  });

  it("treats stale, partial, running and absent ingestion as incomplete", () => {
    const now = new Date("2026-09-17T12:00:00Z");
    expect(sourceChecksIncomplete({ status: "success", finishedAt: now }, now)).toBe(false);
    for (const status of ["running", "partial", "error"]) expect(sourceChecksIncomplete({status, finishedAt: now}, now)).toBe(true);
    expect(sourceChecksIncomplete(null, now)).toBe(true);
    expect(sourceChecksIncomplete({status:"success", finishedAt: new Date("2026-09-16T09:00:00Z")}, now)).toBe(true);
  });
});

describe("top news newsletter", () => {
  const story = (headline: string) => ({ headline, summary: `${headline} summary.`, whyItMatters: `${headline} matters.`, buzz: "Trending on X", sources: [{ name: "Reuters", url: `https://www.reuters.com/${encodeURIComponent(headline)}` }] });
  const topNews = (overrides: Record<string, unknown> = {}) => ({ version: 1, provider: "xai", generatedAt: "2026-12-13T13:00:00Z", topics: { finance: [story("Fed holds rates"), story("Stocks rally")], ai: [story("New model launch")], tesla: [] }, failed: ["tesla"], ...overrides });

  it("leads with top news by topic, adds channel stories after, and notes a missing topic", () => {
    vi.stubEnv("APP_BASE_URL", "https://daily.example.com");
    const briefing = ready();
    const payload = buildEmailPayload(report({ structuredJson: { ...briefing, topNews: topNews() } }));
    expect(payload.sendable).toBe(true);
    expect(payload.subject).toBe("Daily Pulse: Fed holds rates");
    expect(payload.html.indexOf("FINANCE")).toBeLessThan(payload.html.indexOf("FROM YOUR CHANNELS"));
    expect(payload.html).toContain("Why it matters:");
    expect(payload.html).toContain('href="https://www.reuters.com/New%20model%20launch"');
    expect(payload.html).toContain("Couldn't load today's Tesla stories.");
    expect(payload.text).toContain("2. Stocks rally");
    expect(payload.text).toContain(briefing.stories[0].headline);
  });

  it("still sends top news when channel checks failed, and escapes model output", () => {
    const news = topNews({ topics: { finance: [{ ...story('<script>x</script>'), sources: [{ name: "Bad", url: "javascript:alert(1)" }, { name: "AP", url: "https://apnews.com/a" }] }], ai: [], tesla: [] }, failed: [] });
    const payload = buildEmailPayload(report({ structuredJson: { ...ready(), status: "source_error", topNews: news } }));
    expect(payload.kind).toBe("briefing");
    expect(payload.html).not.toContain("<script>");
    expect(payload.html).not.toContain('href="javascript:');
    expect(payload.html).not.toContain("FROM YOUR CHANNELS");
  });

  it("ignores malformed top news and falls back to channel behavior", () => {
    const payload = buildEmailPayload(report({ structuredJson: { ...ready(), status: "source_error", topNews: { version: 1, topics: "nope" } } }));
    expect(payload.kind).toBe("notice");
  });
});

describe("stale feed note", () => {
  it("flags top news carried over from an earlier day", () => {
    const news = { version: 1, provider: "grok_feed", generatedAt: "2026-12-14T13:00:00Z", feedDate: "2026-12-12", stale: true, failed: [], topics: { finance: [{ headline: "Old", summary: "s", whyItMatters: "", buzz: "", sources: [{ name: "AP", url: "https://apnews.com/a" }] }], ai: [], tesla: [] } };
    const payload = buildEmailPayload(report({ structuredJson: { ...ready(), topNews: news } }));
    expect(payload.html).toContain("Not updated yet. These are the most recent top stories, from December 12, 2026.");
    expect(payload.text).toContain("Not updated yet");
  });
});
