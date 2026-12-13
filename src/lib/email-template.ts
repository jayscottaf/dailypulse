import { EVIDENCE_LABELS } from "@/lib/content-kind";
import type { DailyReport } from "@/db/schema";
import { appBaseUrl, emailFrom, emailTo } from "@/lib/config";
import { briefStories, parseBriefing, safeSourceUrl, TOPICS, type Story } from "@/lib/stories";
import { formatReportDate } from "@/lib/slug";
import { parseTopNews, TOP_NEWS_TOPICS, topNewsCount, topNewsTopicKeys, type TopNewsStory, type TopNewsTopic } from "@/lib/top-news";

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = "#111827";
const BODY = "#374151";
const MUTED = "#6b7280";
const RULE = "#e5e7eb";
const GOLD = "#f5b301";
const TOPIC_STYLE: Record<TopNewsTopic, { color: string; tint: string }> = {
  finance: { color: "#047857", tint: "#ecfdf5" },
  ai: { color: "#6d28d9", tint: "#f5f3ff" },
  tesla: { color: "#dc2626", tint: "#fef2f2" },
};

function link(url: string, label: string, color: string) {
  return `<a href="${escapeHtml(url)}" style="color:${color};text-decoration:underline">${escapeHtml(label)}</a>`;
}

function sectionBand(label: string, color: string, id?: string) {
  return `<tr><td style="padding:30px 28px 6px"${id ? ` id="${id}"` : ""}><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="border-left:4px solid ${color};padding:2px 0 2px 12px;font-family:${FONT};font-size:13px;font-weight:700;letter-spacing:2px;color:${color}">${escapeHtml(label.toUpperCase())}</td></tr></table></td></tr>`;
}

function newsStoryRow(story: TopNewsStory, index: number, topic: TopNewsTopic, first: boolean) {
  const { color, tint } = TOPIC_STYLE[topic];
  const sources = story.sources.flatMap(source => { const url = safeSourceUrl(source.url); return url ? [link(url, source.name, color)] : []; });
  const lead = safeSourceUrl(story.sources[0]?.url ?? "");
  const headline = lead ? `<a href="${escapeHtml(lead)}" style="color:${INK};text-decoration:none">${escapeHtml(story.headline)}</a>` : escapeHtml(story.headline);
  return `<tr><td style="padding:${first ? "12px" : "18px"} 28px 18px;${first ? "" : `border-top:1px solid ${RULE};`}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="44" valign="top" style="padding-top:2px"><div style="width:30px;height:30px;border-radius:15px;background:${color};color:#ffffff;font-family:${FONT};font-size:15px;font-weight:700;line-height:30px;text-align:center">${index + 1}</div></td>
<td valign="top" style="font-family:${FONT}">
<p style="margin:0;font-size:18px;line-height:1.35;font-weight:700;color:${INK}">${headline}</p>
${story.buzz ? `<p style="margin:6px 0 0;font-size:12px;font-weight:600;color:${color}">${escapeHtml(story.buzz)}</p>` : ""}
<p style="margin:10px 0 0;font-size:15px;line-height:1.6;color:${BODY}">${escapeHtml(story.summary)}</p>
${story.whyItMatters ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px"><tr><td style="background:${tint};border-radius:8px;padding:10px 14px;font-size:14px;line-height:1.55;color:${INK}"><strong style="color:${color}">Why it matters:</strong> ${escapeHtml(story.whyItMatters)}</td></tr></table>` : ""}
${sources.length ? `<p style="margin:10px 0 0;font-size:13px;line-height:1.5;color:${MUTED}">${sources.join(" &middot; ")}</p>` : ""}
</td></tr></table></td></tr>`;
}

function channelStoryRow(story: Story, first: boolean) {
  const links = story.sources.flatMap(source => { const url = safeSourceUrl(source.url); return url ? [link(url, source.name, "#4b5563")] : []; });
  return `<tr><td style="padding:${first ? "10px" : "14px"} 28px 14px;${first ? "" : `border-top:1px solid ${RULE};`}font-family:${FONT}">
<p style="margin:0 0 4px;font-size:12px;color:${MUTED}">${escapeHtml(TOPICS[story.topic])} &middot; ${story.novelty === "updated" ? "Updated" : "New"} &middot; ${EVIDENCE_LABELS[story.evidence]}</p>
<p style="margin:0;font-size:16px;line-height:1.4;font-weight:600;color:${INK}">${escapeHtml(story.headline)}</p>
<p style="margin:6px 0 0;font-size:14px;line-height:1.6;color:${BODY}">${escapeHtml(story.summary)}</p>
${links.length ? `<p style="margin:6px 0 0;font-size:13px;color:${MUTED}">${links.join(" &middot; ")}</p>` : ""}
</td></tr>`;
}

export function buildEmailPayload(report: DailyReport) {
  const structured = (report.structuredJson ?? {}) as Record<string, unknown>;
  const topNews = parseTopNews(structured.topNews);
  const newsCount = topNewsCount(topNews);
  const briefing = parseBriefing(structured);
  const channelStories = briefing?.status === "ready" ? briefStories(briefing) : [];
  const kind = newsCount ? "briefing" : briefing?.status === "source_error" ? "notice" : channelStories.length ? "briefing" : "skip";
  const reason = !briefing && !newsCount ? "This archived report needs regeneration before it can be emailed." : kind === "skip" ? briefing?.message ?? "" : "";
  const baseUrl = safeSourceUrl(appBaseUrl())?.replace(/\/$/, "") ?? "http://localhost:3000";
  const reportUrl = `${baseUrl}/daily-pulse/${encodeURIComponent(report.slug)}`;
  const date = formatReportDate(report.date);
  const weekday = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(new Date(`${report.date}T12:00:00Z`));
  const leadNews = topNews ? topNewsTopicKeys.map(topic => topNews.topics[topic][0]).find(Boolean) : undefined;
  const leadHeadline = (leadNews?.headline ?? channelStories[0]?.headline ?? "").replace(/[\r\n]+/g, " ").slice(0, 100);
  const subject = kind === "notice" ? "Daily Pulse service notice: source checks need attention" : kind === "briefing" ? `Daily Pulse: ${leadHeadline}` : "Daily Pulse: no briefing email today";
  const storyTotal = newsCount + channelStories.length;
  const preheader = kind === "notice" ? "Today's briefing is on hold while source checks are incomplete." : newsCount ? `Top ${newsCount} stories in finance, AI and Tesla · ${date}` : `${storyTotal} stories · ${date}`;
  const notice = "Source checks did not complete successfully or are out of date. Today's news email is on hold so missing updates are not mistaken for a quiet day. Check Pipeline & delivery for details.";
  const minutes = Math.max(2, Math.round(storyTotal * 0.4));

  const rows: string[] = [];
  const text: string[] = [`DAILY PULSE · ${weekday}, ${date}`];
  if (kind === "briefing" && topNews && newsCount) {
    const present = topNewsTopicKeys.filter(topic => topNews.topics[topic].length);
    const staleNote = topNews.stale && topNews.feedDate ? `Not updated yet. These are the most recent top stories, from ${formatReportDate(topNews.feedDate)}.` : "";
    if (staleNote) text.push(staleNote);
    rows.push(`<tr><td style="padding:22px 28px;background:#f9fafb;border-bottom:1px solid ${RULE};font-family:${FONT}"><p style="margin:0 0 10px;font-size:12px;font-weight:700;letter-spacing:2px;color:${MUTED}">IN TODAY'S PULSE</p>${staleNote ? `<p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:#92400e;background:#fef3c7;border-radius:6px;padding:8px 12px">${escapeHtml(staleNote)}</p>` : ""}${present.map(topic => `<p style="margin:0 0 7px;font-size:14px;line-height:1.45;color:${BODY}"><span style="display:inline-block;width:8px;height:8px;border-radius:4px;background:${TOPIC_STYLE[topic].color};margin-right:8px"></span><strong style="color:${INK}">${TOP_NEWS_TOPICS[topic].label}:</strong> ${escapeHtml(topNews.topics[topic][0].headline)}</p>`).join("")}</td></tr>`);
    for (const topic of present) {
      rows.push(sectionBand(TOP_NEWS_TOPICS[topic].label, TOPIC_STYLE[topic].color, topic));
      topNews.topics[topic].forEach((story, index) => rows.push(newsStoryRow(story, index, topic, index === 0)));
      text.push(`== ${TOP_NEWS_TOPICS[topic].label.toUpperCase()} ==`, ...topNews.topics[topic].map((story, index) => [`${index + 1}. ${story.headline}`, story.buzz, story.summary, story.whyItMatters && `Why it matters: ${story.whyItMatters}`, ...story.sources.flatMap(source => safeSourceUrl(source.url) ? [`${source.name}: ${safeSourceUrl(source.url)}`] : [])].filter(Boolean).join("\n")));
    }
    const missing = topNews.failed.filter(topic => !topNews.topics[topic].length);
    if (missing.length) rows.push(`<tr><td style="padding:14px 28px 0;font-family:${FONT};font-size:13px;color:${MUTED}">Couldn't load today's ${missing.map(topic => TOP_NEWS_TOPICS[topic].label).join(" and ")} stories.</td></tr>`);
  }
  if (kind === "briefing" && channelStories.length) {
    rows.push(sectionBand("From your channels", "#4b5563"));
    if (briefing?.message) rows.push(`<tr><td style="padding:4px 28px 0;font-family:${FONT};font-size:13px;line-height:1.55;color:${MUTED}">${escapeHtml(briefing.message)}</td></tr>`);
    channelStories.forEach((story, index) => rows.push(channelStoryRow(story, index === 0)));
    text.push("== FROM YOUR CHANNELS ==", ...(briefing?.message ? [briefing.message] : []), ...channelStories.map(story => `${TOPICS[story.topic]} · ${story.novelty === "updated" ? "Updated" : "New"} · ${EVIDENCE_LABELS[story.evidence]}\n${story.headline}\n${story.summary}\n${story.sources.flatMap(source => safeSourceUrl(source.url) ? [`${source.name}: ${safeSourceUrl(source.url)}`] : []).join("\n")}`));
  }
  if (kind !== "briefing") {
    rows.push(`<tr><td style="padding:28px;font-family:${FONT};font-size:16px;line-height:1.65;color:${BODY}">${escapeHtml(kind === "notice" ? notice : reason)}</td></tr>`);
    text.push(kind === "notice" ? notice : reason);
  }

  const ctaUrl = kind === "notice" ? `${baseUrl}/admin` : reportUrl;
  const ctaLabel = kind === "notice" ? "Check pipeline & delivery" : "Open today's full report";
  const headline = kind === "notice" ? "Your briefing is on hold." : kind === "skip" ? "You're caught up." : `${weekday}, ${date}`;
  const subline = kind === "briefing" ? `${storyTotal} ${storyTotal === 1 ? "story" : "stories"} &middot; about ${minutes} minutes` : escapeHtml(date);
  text.push(`${ctaLabel}: ${ctaUrl}`, `Explore your feed: ${baseUrl}/feed`, `Reading preferences: ${baseUrl}/settings`);

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef0f3;color:${INK}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0f3"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:${INK};padding:28px 28px 26px;font-family:${FONT}">
<p style="margin:0 0 14px;font-size:13px;font-weight:800;letter-spacing:3px;color:${GOLD}">DAILY PULSE${kind === "notice" ? " &middot; SERVICE NOTICE" : ""}</p>
<h1 style="margin:0;font-size:28px;line-height:1.25;font-weight:700;color:#ffffff">${escapeHtml(headline)}</h1>
<p style="margin:8px 0 0;font-size:14px;line-height:1.5;color:#9ca3af">${subline}</p>
</td></tr>
${rows.join("\n")}
<tr><td align="center" style="padding:32px 28px 12px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:${INK};border-radius:8px"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:13px 26px;font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none">${ctaLabel} &rarr;</a></td></tr></table></td></tr>
<tr><td align="center" style="padding:6px 28px 28px;font-family:${FONT};font-size:13px;color:${MUTED}"><a href="${escapeHtml(`${baseUrl}/feed`)}" style="color:${MUTED}">Explore your feed</a> &middot; <a href="${escapeHtml(`${baseUrl}/settings`)}" style="color:${MUTED}">Preferences</a></td></tr>
</table>
<p style="max-width:600px;margin:16px auto 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${MUTED};text-align:center">Top stories are picked by how much they're being discussed on X and confirmed with news coverage. Summaries are AI-generated and keep the source's caveats; check the links before acting on anything. Not investment advice.</p>
</td></tr></table></body></html>`;

  return { from: emailFrom(), to: emailTo(), subject, html, text: text.join("\n\n"), reportUrl, kind, reason, sendable: kind !== "skip" };
}
