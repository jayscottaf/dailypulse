import OpenAI from "openai";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { readerPreferences } from "@/db/schema";
import { logError } from "@/lib/errors";

export const TOP_NEWS_TOPICS = {
  finance: { label: "Finance", focus: "markets and the macro economy: stock market moves, the Federal Reserve and interest rates, inflation and jobs data, bonds and the dollar, and major earnings. Skip crypto promotion and personal-finance tips." },
  ai: { label: "AI", focus: "the AI industry: major model and product launches, moves by OpenAI, Anthropic, Google, Meta, xAI, Nvidia and similar companies, big funding deals, chips, and regulation." },
  tesla: { label: "Tesla", focus: "Tesla the company and its stock (TSLA price moves, deliveries, earnings, Elon Musk headlines that affect Tesla) and Tesla products (FSD releases, robotaxi, new vehicles, Optimus, major software updates)." },
} as const;
export type TopNewsTopic = keyof typeof TOP_NEWS_TOPICS;
export const topNewsTopicKeys = Object.keys(TOP_NEWS_TOPICS) as TopNewsTopic[];

const sourceSchema = z.object({ name: z.string().min(1), url: z.string().url() });
export const topNewsStorySchema = z.object({
  headline: z.string().min(1),
  summary: z.string().min(1),
  whyItMatters: z.string().default(""),
  buzz: z.string().default(""),
  sources: z.array(sourceSchema).min(1).max(4),
});
export type TopNewsStory = z.infer<typeof topNewsStorySchema>;

export const topNewsSchema = z.object({
  version: z.literal(1),
  provider: z.enum(["grok_feed", "xai", "openai"]),
  generatedAt: z.string(),
  topics: z.object({ finance: z.array(topNewsStorySchema), ai: z.array(topNewsStorySchema), tesla: z.array(topNewsStorySchema) }),
  failed: z.array(z.enum(["finance", "ai", "tesla"])).default([]),
  feedDate: z.string().optional(),
  stale: z.boolean().default(false),
});
export type TopNews = z.infer<typeof topNewsSchema>;

export function parseTopNews(value: unknown): TopNews | null {
  const parsed = topNewsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function topNewsCount(news: TopNews | null) {
  return news ? topNewsTopicKeys.reduce((total, topic) => total + news.topics[topic].length, 0) : 0;
}

// Subscription or hard-metered sites whose links are useless without an account.
const PAYWALLED_HOSTS = [
  "bloomberg.com", "wsj.com", "ft.com", "barrons.com", "nytimes.com", "washingtonpost.com", "economist.com",
  "theinformation.com", "theverge.com", "wired.com", "theatlantic.com", "businessinsider.com", "fortune.com",
  "seekingalpha.com", "marketwatch.com", "investors.com", "thetimes.co.uk", "telegraph.co.uk", "newyorker.com",
  "semafor.com", "puck.news", "stratechery.com", "fool.com",
];
const PAYWALLED_PATHS = [/^(www\.)?cnbc\.com\/pro\//];
const FREE_OUTLETS = "Reuters, AP, CNBC (not CNBC Pro), Yahoo Finance, CNN Business, BBC, The Guardian, Axios, TechCrunch, Ars Technica, Engadget, VentureBeat, Electrek, Teslarati, InsideEVs, Not a Tesla App, or the company's own announcement";

export function isPaywalled(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    return PAYWALLED_HOSTS.some(blocked => host === blocked || host.endsWith(`.${blocked}`)) || PAYWALLED_PATHS.some(pattern => pattern.test(url.hostname.toLowerCase() + url.pathname));
  } catch { return true; }
}

// Hobby functions get 60 seconds in total and report generation runs alongside
// this, so each topic gets one bounded attempt rather than retries.
const CALL_TIMEOUT_MS = 42_000;

function prompt(topic: TopNewsTopic, date: string) {
  const { label, focus } = TOP_NEWS_TOPICS[topic];
  return {
    system: "You are a news editor building a morning briefing. You only report events that real news outlets have covered. You never give investment advice.",
    user: `Today is ${date}. Find the 5 most talked-about ${label} stories of the last 24 hours. Scope: ${focus}

How to pick them:
- Use X (Twitter) search to see which stories are getting the most discussion right now.
- Rank them from most to least discussed.
- Confirm every story with at least one reputable news outlet that is free to read, and link to that coverage. Good free outlets: ${FREE_OUTLETS}.
- Never link to paywalled sites such as Bloomberg, WSJ, Financial Times, Barron's, The New York Times, The Verge, Business Insider, The Information, Seeking Alpha or MarketWatch.
- If a story broke on a paywalled site, search for a free version before giving up on it: the same article republished on Yahoo Finance, MSN or BNN Bloomberg, the original Reuters or AP wire story, or a free outlet's report on the same event. Drop the story only if no free coverage exists.
- Drop rumors no outlet has reported. Each story must be a distinct event.

Reply with JSON only, no prose, in exactly this shape:
{"stories":[{"headline":"under 90 characters","summary":"2 plain sentences on what happened","whyItMatters":"1 sentence on why it matters","buzz":"under 60 characters on how much it is being discussed, e.g. 'Top trending finance topic on X'","sources":[{"name":"Outlet name","url":"https://..."}]}]}`,
  };
}

// Tolerates code fences, surrounding prose, a byte-order mark, and the curly
// quotes a Google Doc can introduce.
function extractJson(text: string): Record<string, unknown> {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)?.[1];
  const candidate = fenced ?? trimmed.slice(trimmed.indexOf("{"), trimmed.lastIndexOf("}") + 1);
  try { return JSON.parse(candidate); } catch { return JSON.parse(candidate.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'")); }
}

function storiesFrom(items: unknown, limit = 3): TopNewsStory[] {
  const seen = new Set<string>();
  return (Array.isArray(items) ? items : []).flatMap(item => {
    const record = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const sources = (Array.isArray(record.sources) ? record.sources : []).flatMap(source => {
      const parsed = sourceSchema.safeParse(source);
      return parsed.success && /^https?:$/.test(new URL(parsed.data.url).protocol) && !isPaywalled(parsed.data.url) ? [parsed.data] : [];
    }).slice(0, 4);
    const story = topNewsStorySchema.safeParse({ ...record, sources });
    if (!story.success) return [];
    const key = story.data.headline.toLowerCase();
    if (seen.has(key)) return [];
    seen.add(key);
    return [story.data];
  }).slice(0, limit);
}

export function parseStories(text: string): TopNewsStory[] {
  return storiesFrom(extractJson(text).stories);
}

// An assistant fully rewrites this public Google Doc around 6:30am ET with
// {"date","finance","ai","tesla"}; GROK_FEED_DOC can point somewhere else.
export const DEFAULT_FEED_DOC = "1UCy4yu8LZBAkvh33e0YPyRbgwhgVHNXze2eQc8p6PIY";
export const FEED_STORY_LIMIT = 5;
export type FeedTopics = Record<TopNewsTopic, TopNewsStory[]>;
export type GrokFeed = { date: string; topics: FeedTopics; updated: boolean };

export function grokFeedDocId(value = process.env.GROK_FEED_DOC || DEFAULT_FEED_DOC) {
  return value.match(/\/d\/([\w-]{20,})/)?.[1] ?? (/^[\w-]{20,}$/.test(value.trim()) ? value.trim() : null);
}

export function easternToday(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function parseGrokFeed(text: string): { date: string; topics: FeedTopics } | null {
  const raw = extractJson(text);
  if (typeof raw.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date)) return null;
  return { date: raw.date, topics: Object.fromEntries(topNewsTopicKeys.map(topic => [topic, storiesFrom(raw[topic], FEED_STORY_LIMIT)])) as FeedTopics };
}

export function feedStoryCount(topics: FeedTopics) {
  return topNewsTopicKeys.reduce((total, topic) => total + topics[topic].length, 0);
}

// Today's doc wins only if it has at least one story; otherwise fall back to
// the last good feed, marked as not updated.
export function pickFeed(parsed: { date: string; topics: FeedTopics } | null, today: string, lastGood: { date: string; topics: FeedTopics } | null): GrokFeed | null {
  if (parsed && parsed.date === today && feedStoryCount(parsed.topics)) return { ...parsed, updated: true };
  return lastGood ? { ...lastGood, updated: false } : null;
}

const LAST_GOOD_ID = "grok_feed:last_good";

async function readLastGood() {
  const [row] = await getDb().select().from(readerPreferences).where(eq(readerPreferences.id, LAST_GOOD_ID)).limit(1);
  const settings = row?.settings as { date?: unknown; topics?: unknown } | undefined;
  if (typeof settings?.date !== "string" || !settings.topics || typeof settings.topics !== "object") return null;
  const topics = settings.topics as Record<string, unknown>;
  return { date: settings.date, topics: Object.fromEntries(topNewsTopicKeys.map(topic => [topic, storiesFrom(topics[topic], FEED_STORY_LIMIT)])) as FeedTopics };
}

// Fetched server-side: the export URL redirects and doesn't allow browser CORS.
// Never cached: Next's time-based revalidation is stale-while-revalidate, so the
// first read each morning (the 8am report) got the previous day's copy.
async function fetchFeedDoc(id: string) {
  const response = await fetch(`https://docs.google.com/document/d/${id}/export?format=txt`, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`Google Doc export returned ${response.status}. Is it shared as "Anyone with the link can view"?`);
  return response.text();
}

export async function loadGrokFeed(today = easternToday()): Promise<GrokFeed | null> {
  const id = grokFeedDocId();
  let parsed: { date: string; topics: FeedTopics } | null = null;
  if (id) {
    try {
      parsed = parseGrokFeed(await fetchFeedDoc(id));
      if (!parsed) throw new Error("The feed doc's JSON has no valid date.");
    } catch (error) {
      await logError("top news feed doc", error, { today });
    }
  }
  const fresh = pickFeed(parsed, today, null);
  if (fresh) {
    const settings = { date: fresh.date, topics: fresh.topics };
    await getDb().insert(readerPreferences).values({ id: LAST_GOOD_ID, settings }).onConflictDoUpdate({ target: readerPreferences.id, set: { settings } }).catch(error => logError("top news feed save", error, { today }));
    return fresh;
  }
  return pickFeed(null, today, await readLastGood().catch(() => null));
}

function responseText(data: { output_text?: string; output?: { type?: string; content?: { type?: string; text?: string }[] }[] }) {
  if (data.output_text) return data.output_text;
  return (data.output ?? []).flatMap(item => item.type === "message" ? (item.content ?? []).flatMap(part => part.type === "output_text" && part.text ? [part.text] : []) : []).join("\n");
}

function shiftDate(date: string, days: number) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

async function viaXai(topic: TopNewsTopic, date: string) {
  const { system, user } = prompt(topic, date);
  const response = await fetch("https://api.x.ai/v1/responses", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.XAI_API_KEY}` },
    body: JSON.stringify({
      model: process.env.XAI_MODEL || "grok-4.3",
      input: [{ role: "system", content: system }, { role: "user", content: user }],
      tools: [
        { type: "x_search", from_date: shiftDate(date, -1), to_date: shiftDate(date, 1) },
        // The API accepts at most five excluded domains; the rest are filtered after the fact.
        { type: "web_search", filters: { excluded_domains: ["wsj.com", "bloomberg.com", "ft.com", "theverge.com", "barrons.com"] } },
      ],
    }),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`xAI ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return parseStories(responseText(await response.json()));
}

let openai: OpenAI | null = null;
async function viaOpenAI(topic: TopNewsTopic, date: string) {
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not configured.");
  openai ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY, timeout: CALL_TIMEOUT_MS, maxRetries: 0 });
  const { system, user } = prompt(topic, date);
  const response = await openai.responses.create({
    model: process.env.OPENAI_SEARCH_MODEL || process.env.OPENAI_MODEL || "gpt-4.1-mini",
    input: [{ role: "system", content: system }, { role: "user", content: user }],
    tools: [{ type: "web_search" }],
  });
  return parseStories(response.output_text);
}

// Never throws. The shared Grok feed doc (or its last good copy, flagged as
// stale) is the source; live search runs only if no good feed has ever loaded.
export async function fetchTopNews(date: string): Promise<TopNews> {
  const feed = await loadGrokFeed().catch(() => null);
  if (feed) {
    const topics = Object.fromEntries(topNewsTopicKeys.map(topic => [topic, feed.topics[topic].slice(0, 3)])) as TopNews["topics"];
    return { version: 1, provider: "grok_feed", generatedAt: new Date().toISOString(), topics, failed: [], feedDate: feed.date, stale: !feed.updated };
  }
  const fallback = process.env.XAI_API_KEY ? "xai" : "openai";
  const topics = { finance: [], ai: [], tesla: [] } as TopNews["topics"];
  const failed: TopNewsTopic[] = [];
  const results = await Promise.allSettled(topNewsTopicKeys.map(topic => (fallback === "xai" ? viaXai : viaOpenAI)(topic, date)));
  await Promise.all(results.map(async (result, index) => {
    const topic = topNewsTopicKeys[index];
    if (result.status === "fulfilled" && result.value.length) topics[topic] = result.value;
    else {
      failed.push(topic);
      await logError(`top news (${fallback}, ${topic})`, result.status === "rejected" ? result.reason : new Error("No stories returned."), { date });
    }
  }));
  return { version: 1, provider: fallback, generatedAt: new Date().toISOString(), topics, failed, stale: false };
}
